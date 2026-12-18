import { canvas2dCurrentCanvasOf } from "@gausszhou/j2me";
import { applyRenderFilter, type RenderFilter } from "./renderFilter.ts";
import {
  createGlProgram,
  GLSL1_FRAGMENT_PRECISION,
  type AnyGl,
  type GlAttribBinding,
} from "./glShaders.ts";
import type { RendererMode } from "./rendererMode.ts";

/** 渲染目标的最小像素源（RGBA，行优先）。 */
export interface PixelSurface {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  /**
   * GPU 直接合成时的透明叠加层：像素由 CPU 2D 绘制写入，优先上传像素本身，
   * 不能复用可能已陈旧的隐藏 Canvas2D。
   */
  readonly overlay?: boolean;
  /** 可选：不触发隐藏 Canvas2D 回读的原始像素缓冲读取（Surface 提供）。 */
  peekPixels?(): Uint8ClampedArray;
}

export type PresenterKind = "webgl2" | "webgl" | "2d";
/** `auto` / 旧版 `webgl` 依次尝试 WebGL2 → WebGL1 → 2D；显式版本只探测对应上下文。 */
export type RendererPreference = "auto" | "webgl" | "webgl1" | "webgl2" | "2d";

/** 把持久化的渲染器设置映射为呈现器偏好。 */
export function presenterPreferenceForRendererMode(mode: RendererMode): RendererPreference {
  return mode === "canvas2d" ? "2d" : mode;
}

/** 由 M3G GPU 后端持有的场景纹理；与呈现器共享 WebGL 上下文时可直接合成。 */
export interface GpuTextureFrame {
  readonly gl: AnyGl;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  /**
   * FBO 纹理行方向与呈现器默认采样方向相反时置真（例如 Micro3D 的 GL
   * 投影把屏幕顶行写到 framebuffer 末行）：合成 shader 翻转 base 的 V。
   */
  readonly flipY?: boolean;
}

export interface CapturedFrame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

/**
 * 呈现器的只读性能观测：整帧读回与纹理上传的次数/字节。
 * 用于 WebGL1/WebGL2 路径对比，不参与渲染逻辑。
 */
export interface FramePresenterStats {
  readonly readPixelsCalls: number;
  readonly readPixelsBytes: number;
  readonly textureUploads: number;
  readonly textureUploadBytes: number;
}

/** 把核心 Surface 呈现到一块 canvas 上的宿主侧呈现器。 */
export interface FramePresenter {
  readonly kind: PresenterKind;
  /** 呈现目标；OS 模式把它交给 zrender 作为应用帧源。 */
  readonly canvas: HTMLCanvasElement;
  /** WebGL 呈现器共享的 GL 上下文（WebGL1 或 WebGL2）；2D 呈现器没有。 */
  readonly gl?: AnyGl;
  /** 共享上下文版本：WebGL2 为 true，WebGL1 为 false。 */
  readonly webgl2?: boolean;
  present(surface: PixelSurface, filter: RenderFilter, gpuFrame?: GpuTextureFrame | null): void;
  /** 按需读回当前画面（截图 / e2e 探针），热路径不使用。 */
  capture?(): CapturedFrame | null;
  /** 只读性能观测；2D 呈现器可不提供。 */
  getStats?(): FramePresenterStats | null;
  dispose(): void;
}

/** 解析 `?renderer=` 参数；未知值回落到 Canvas2D 默认。 */
export function resolveRendererPreference(raw: string | null | undefined): RendererPreference {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "auto") return "auto";
  // `?renderer=webgl` 保留旧版语义：依次探测 WebGL2 与 WebGL1。
  if (value === "webgl") return "webgl";
  if (value === "webgl1") return "webgl1";
  if (value === "webgl2") return "webgl2";
  return "2d";
}

/**
 * 2D fallback：保持逐像素结果与原先完全一致。
 *
 * 无滤镜时直接把 `surface.pixels` 交给 ImageData（不再复制 300 KB）；
 * 只有 LCD 滤镜需要一份副本来避免修改核心 Surface。
 */
class Canvas2dPresenter implements FramePresenter {
  readonly kind = "2d" as const;
  readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
    this.canvas = canvas;
    this.context = context;
  }

  present(surface: PixelSurface, filter: RenderFilter, gpuFrame?: GpuTextureFrame | null): void {
    if (this.disposed) return;
    const { width, height } = surface;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    // 浏览器 Canvas2D 后端把 2D 绘制留在隐藏 canvas 上：隐藏 canvas 仍是最新
    // 权威源时直接一次 drawImage 到可见 canvas；CPU 像素被外部直接写入
    // （pixelsDirty）时直接用原始像素 putImageData，避免先上传隐藏 canvas
    // 再 drawImage 的二次搬运。LCD 滤镜或 GPU 叠加帧才需要 CPU 副本。
    if (filter === "none" && !gpuFrame) {
      const hidden = canvas2dCurrentCanvasOf(surface) as CanvasImageSource | null;
      if (hidden) {
        this.context.imageSmoothingEnabled = false;
        this.context.globalCompositeOperation = "copy";
        this.context.drawImage(hidden, 0, 0);
        this.context.globalCompositeOperation = "source-over";
        return;
      }
      const data = rawPixelsOf(surface) as Uint8ClampedArray<ArrayBuffer>;
      this.context.putImageData(new ImageData(data, width, height), 0, 0);
      return;
    }
    const source = surface.overlay || gpuFrame ? rawPixelsOf(surface) : surface.pixels;
    let pixels: Uint8ClampedArray<ArrayBufferLike> = source;
    if (filter === "lcd") {
      pixels = new Uint8ClampedArray(source);
      applyRenderFilter(pixels, width, height, filter);
    }
    // 核心 Surface 始终由普通 ArrayBuffer 分配；DOM 类型只接受 ArrayBuffer 泛型。
    const data = pixels as Uint8ClampedArray<ArrayBuffer>;
    this.context.putImageData(new ImageData(data, width, height), 0, 0);
  }

  dispose(): void {
    this.disposed = true;
  }
}

/** 不经隐藏 Canvas2D 回读的原始像素缓冲；overlay 或 pixelsDirty 时它是权威源。 */
function rawPixelsOf(surface: PixelSurface): Uint8ClampedArray {
  return surface.peekPixels ? surface.peekPixels() : surface.pixels;
}

function lcdFilterSource(): string {
  return `
    if (uFilter == 1) {
      vec2 pixel = floor(vUv * uSize);
      float fx = mod(pixel.x, 2.0);
      float fy = mod(pixel.y, 2.0);
      float factor = 1.0;
      if (fx > 0.5 || fy > 0.5) {
        factor = (fx > 0.5 && fy > 0.5) ? 0.7225 : 0.85;
      }
      vec3 rounded = floor(color.rgb * factor * 255.0 + 0.5) / 255.0;
      color = vec4(rounded, color.a);
    }
  `;
}

function shaderSources(webgl2: boolean): { vertex: string; fragment: string } {
  const filterBody = lcdFilterSource();
  if (webgl2) {
    return {
      vertex: `#version 300 es
in vec2 aPosition;
in vec2 aTexCoord;
out vec2 vUv;
void main() {
  vUv = aTexCoord;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`,
      fragment: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTexture;
uniform vec2 uSize;
uniform int uFilter;
out vec4 outColor;
void main() {
  vec4 textureColor = texture(uTexture, vUv);
  vec4 color = textureColor;
  ${filterBody}
  outColor = color;
}`,
    };
  }
  return {
    vertex: `attribute vec2 aPosition;
attribute vec2 aTexCoord;
varying vec2 vUv;
void main() {
  vUv = aTexCoord;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`,
    fragment: `${GLSL1_FRAGMENT_PRECISION}
varying vec2 vUv;
uniform sampler2D uTexture;
uniform vec2 uSize;
uniform int uFilter;
void main() {
  vec4 textureColor = texture2D(uTexture, vUv);
  vec4 color = textureColor;
  ${filterBody}
  gl_FragColor = color;
}`,
  };
}

function compositeFragmentShader(webgl2: boolean): string {
  const filterBody = lcdFilterSource();
  if (webgl2) {
    return `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uOverlay;
uniform vec2 uSize;
uniform int uFilter;
uniform int uFlipBaseY;
out vec4 outColor;
void main() {
  vec2 baseUv = uFlipBaseY == 1 ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  vec4 base = texture(uBase, baseUv);
  vec4 overlay = texture(uOverlay, vUv);
  vec3 rgb = overlay.rgb * overlay.a + base.rgb * (1.0 - overlay.a);
  vec4 color = vec4(rgb, 1.0);
  ${filterBody}
  outColor = color;
}`;
  }
  return `${GLSL1_FRAGMENT_PRECISION}
varying vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uOverlay;
uniform vec2 uSize;
uniform int uFilter;
uniform int uFlipBaseY;
void main() {
  vec2 baseUv = uFlipBaseY == 1 ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  vec4 base = texture2D(uBase, baseUv);
  vec4 overlay = texture2D(uOverlay, vUv);
  vec3 rgb = overlay.rgb * overlay.a + base.rgb * (1.0 - overlay.a);
  vec4 color = vec4(rgb, 1.0);
  ${filterBody}
  gl_FragColor = color;
}`;
}

const PRESENTER_ATTRIB_BINDINGS: readonly GlAttribBinding[] = [
  { location: 0, name: "aPosition" },
  { location: 1, name: "aTexCoord" },
];

/**
 * WebGL2 / WebGL1 呈现器：直接上传 RGBA 像素，滤镜在 fragment shader 中完成。
 *
 * 纹理行 0 对应核心 Surface 的 y=0；顶点把 uv.y 翻转，使顶行显示在屏幕顶部。
 */
class WebGlFramePresenter implements FramePresenter {
  readonly kind: PresenterKind;
  readonly canvas: HTMLCanvasElement;
  readonly gl: AnyGl;
  readonly webgl2: boolean;
  private readonly onContextLost: (event: Event) => void;
  private readonly onContextRestored: () => void;

  private program!: WebGLProgram;
  private vertexBuffer!: WebGLBuffer;
  private texture!: WebGLTexture;
  private positionLocation = -1;
  private texCoordLocation = -1;
  private textureUniform: WebGLUniformLocation | null = null;
  private sizeUniform: WebGLUniformLocation | null = null;
  private filterUniform: WebGLUniformLocation | null = null;
  private compositeProgram: WebGLProgram | null = null;
  private compositePositionLocation = -1;
  private compositeTexCoordLocation = -1;
  private compositeBaseUniform: WebGLUniformLocation | null = null;
  private compositeOverlayUniform: WebGLUniformLocation | null = null;
  private compositeSizeUniform: WebGLUniformLocation | null = null;
  private compositeFilterUniform: WebGLUniformLocation | null = null;
  private compositeFlipUniform: WebGLUniformLocation | null = null;
  private textureWidth = 0;
  private textureHeight = 0;
  private lost = false;
  private disposed = false;
  private lastSurface: PixelSurface | undefined;
  private lastFilter: RenderFilter = "none";
  private lastGpuFrame: GpuTextureFrame | null = null;
  private stats = {
    readPixelsCalls: 0,
    readPixelsBytes: 0,
    textureUploads: 0,
    textureUploadBytes: 0,
  };

  constructor(
    canvas: HTMLCanvasElement,
    gl: AnyGl,
    webgl2: boolean,
    kind: PresenterKind,
  ) {
    this.canvas = canvas;
    this.gl = gl;
    this.webgl2 = webgl2;
    this.kind = kind;
    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.lost = true;
      // 共享上下文的 M3G 场景纹理在丢失后已失效，恢复时不能再重放旧帧。
      this.lastGpuFrame = null;
    };
    this.onContextRestored = () => {
      if (this.disposed) return;
      this.initResources();
      this.lost = false;
      // context 恢复后重放最后一帧，避免停在黑屏等下一次 repaint。
      if (this.lastSurface) this.present(this.lastSurface, this.lastFilter, this.lastGpuFrame);
    };
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.initResources();
  }

  private initResources(): void {
    const gl = this.gl;
    const sources = shaderSources(this.webgl2);
    this.program = createGlProgram(
      gl,
      sources.vertex,
      sources.fragment,
      "WebGL",
      PRESENTER_ATTRIB_BINDINGS,
    );
    this.positionLocation = gl.getAttribLocation(this.program, "aPosition");
    this.texCoordLocation = gl.getAttribLocation(this.program, "aTexCoord");
    this.textureUniform = gl.getUniformLocation(this.program, "uTexture");
    this.sizeUniform = gl.getUniformLocation(this.program, "uSize");
    this.filterUniform = gl.getUniformLocation(this.program, "uFilter");

    // WebGL1 与 WebGL2 都支持共享 GPU 纹理的合成 shader（GLSL ES 1.00 变体）。
    this.compositeProgram = createGlProgram(
      gl,
      sources.vertex,
      compositeFragmentShader(this.webgl2),
      "WebGL composite",
      PRESENTER_ATTRIB_BINDINGS,
    );
    this.compositePositionLocation = gl.getAttribLocation(this.compositeProgram, "aPosition");
    this.compositeTexCoordLocation = gl.getAttribLocation(this.compositeProgram, "aTexCoord");
    this.compositeBaseUniform = gl.getUniformLocation(this.compositeProgram, "uBase");
    this.compositeOverlayUniform = gl.getUniformLocation(this.compositeProgram, "uOverlay");
    this.compositeSizeUniform = gl.getUniformLocation(this.compositeProgram, "uSize");
    this.compositeFilterUniform = gl.getUniformLocation(this.compositeProgram, "uFilter");
    this.compositeFlipUniform = gl.getUniformLocation(this.compositeProgram, "uFlipBaseY");

    const buffer = gl.createBuffer();
    if (!buffer) throw new Error("WebGL 创建顶点缓冲失败");
    this.vertexBuffer = buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    // 两个三角形组成的 quad：position.xy + uv.xy；uv.y 翻转使源 y=0 在顶部。
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 1,
        1, -1, 1, 1,
        -1, 1, 0, 0,
        1, 1, 1, 0,
      ]),
      gl.STATIC_DRAW,
    );

    const texture = gl.createTexture();
    if (!texture) throw new Error("WebGL 创建纹理失败");
    this.texture = texture;
    this.textureWidth = 0;
    this.textureHeight = 0;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DITHER);
  }

  present(surface: PixelSurface, filter: RenderFilter, gpuFrame?: GpuTextureFrame | null): void {
    if (this.disposed) return;
    this.lastSurface = surface;
    this.lastFilter = filter;
    this.lastGpuFrame = gpuFrame ?? null;
    if (this.lost) return;

    const gl = this.gl;
    const { width, height } = surface;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    // 与 M3G/Micro3D 后端共享上下文时，对方会留下自己的 FBO/状态，这里显式复位。
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);

    // 2D 绘制实际落在隐藏 Canvas2D 上且其内容仍是最新权威源时，直接把它作为
    // 纹理源上传，避免先 surface.pixels 触发 getImageData 整帧回读再上传。
    // 外部直接写入像素（pixelsDirty，例如软件 M3G 整屏渲染）或 overlay（直接
    // 合成的 CPU 叠加层）直接读取原始像素缓冲，不经过隐藏 canvas 的
    // putImageData → 纹理上传二次搬运。
    const hiddenCanvas = !surface.overlay
      ? (canvas2dCurrentCanvasOf(surface) as HTMLCanvasElement | null)
      : null;
    const internalFormat = this.webgl2
      ? (gl as WebGL2RenderingContext).RGBA8
      : gl.RGBA;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (hiddenCanvas) {
      if (this.textureWidth !== width || this.textureHeight !== height) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          internalFormat,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          hiddenCanvas,
        );
        this.textureWidth = width;
        this.textureHeight = height;
      } else {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          hiddenCanvas,
        );
      }
    } else {
      const pixels = rawPixelsOf(surface);
      const view = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      if (this.textureWidth !== width || this.textureHeight !== height) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          internalFormat,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          view,
        );
        this.textureWidth = width;
        this.textureHeight = height;
      } else {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          width,
          height,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          view,
        );
      }
    }
    this.stats.textureUploads += 1;
    this.stats.textureUploadBytes += width * height * 4;

    const stride = 4 * Float32Array.BYTES_PER_ELEMENT;
    const useComposite = Boolean(
      gpuFrame &&
        gpuFrame.gl === gl &&
        gpuFrame.width === width &&
        gpuFrame.height === height &&
        this.compositeProgram,
    );
    if (useComposite && gpuFrame && this.compositeProgram) {
      gl.useProgram(this.compositeProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.enableVertexAttribArray(this.compositePositionLocation);
      gl.vertexAttribPointer(this.compositePositionLocation, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.compositeTexCoordLocation);
      gl.vertexAttribPointer(
        this.compositeTexCoordLocation,
        2,
        gl.FLOAT,
        false,
        stride,
        2 * Float32Array.BYTES_PER_ELEMENT,
      );
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, gpuFrame.texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.uniform1i(this.compositeBaseUniform, 1);
      gl.uniform1i(this.compositeOverlayUniform, 0);
      gl.uniform2f(this.compositeSizeUniform, width, height);
      gl.uniform1i(this.compositeFilterUniform, filter === "lcd" ? 1 : 0);
      gl.uniform1i(this.compositeFlipUniform, gpuFrame.flipY ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      return;
    }

    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.enableVertexAttribArray(this.positionLocation);
    gl.vertexAttribPointer(this.positionLocation, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.texCoordLocation);
    gl.vertexAttribPointer(
      this.texCoordLocation,
      2,
      gl.FLOAT,
      false,
      stride,
      2 * Float32Array.BYTES_PER_ELEMENT,
    );
    gl.uniform1i(this.textureUniform, 0);
    gl.uniform2f(this.sizeUniform, width, height);
    gl.uniform1i(this.filterUniform, filter === "lcd" ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  capture(): CapturedFrame | null {
    if (this.disposed || this.lost || !this.lastSurface) return null;
    const gl = this.gl;
    // preserveDrawingBuffer=false 时缓冲可能在合成后清空：先立即重放最后一帧。
    this.present(this.lastSurface, this.lastFilter, this.lastGpuFrame);
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (width <= 0 || height <= 0) return null;
    const raw = new Uint8Array(width * height * 4);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    this.stats.readPixelsCalls += 1;
    this.stats.readPixelsBytes += raw.byteLength;
    const pixels = new Uint8ClampedArray(width * height * 4);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) {
      const src = (height - 1 - y) * rowBytes;
      pixels.set(raw.subarray(src, src + rowBytes), y * rowBytes);
    }
    return { width, height, pixels };
  }

  getStats(): FramePresenterStats {
    return { ...this.stats };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    if (this.lost) return;
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
    if (this.program) gl.deleteProgram(this.program);
    if (this.compositeProgram) gl.deleteProgram(this.compositeProgram);
  }
}

/**
 * 在给定 canvas 上创建呈现器。
 *
 * 默认走 Canvas2D；显式 `auto` / 旧版 `webgl` 依次尝试 WebGL2 → WebGL1 → 2D，
 * `webgl2` / `webgl1` 只探测对应版本并在不可用时回落 2D，`2d` 强制走 2D。
 * 注意同一个 canvas 一旦拿到 WebGL context，就不能再切回 2D。
 */
export function createFramePresenter(
  canvas: HTMLCanvasElement,
  preference: RendererPreference = "2d",
): FramePresenter {
  if (preference !== "2d") {
    const attributes: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    };
    const candidates: ReadonlyArray<"webgl2" | "webgl"> =
      preference === "webgl1"
        ? ["webgl"]
        : preference === "webgl2"
          ? ["webgl2"]
          : ["webgl2", "webgl"];
    try {
      for (const contextId of candidates) {
        const gl =
          contextId === "webgl2"
            ? canvas.getContext("webgl2", attributes)
            : canvas.getContext("webgl", attributes);
        if (gl) {
          const webgl2 = contextId === "webgl2";
          return new WebGlFramePresenter(canvas, gl, webgl2, webgl2 ? "webgl2" : "webgl");
        }
      }
    } catch (error) {
      console.warn("[j2me] WebGL 初始化失败，回退 2D canvas", error);
    }
  }
  const context = canvas.getContext("2d");
  if (context) return new Canvas2dPresenter(canvas, context);
  // WebGL 上下文已经绑定到这块 canvas，无法再切回 2D：换一块新 canvas 回落，
  // 由调用方改用呈现器暴露的 canvas（`presenter.canvas`）。
  const documentRef = canvas.ownerDocument ?? (typeof document === "undefined" ? null : document);
  if (!documentRef) {
    throw new Error("无法获取 canvas 2D 上下文");
  }
  const fallback = documentRef.createElement("canvas");
  const fallbackContext = fallback.getContext("2d");
  if (!fallbackContext) {
    throw new Error("无法获取 canvas 2D 上下文");
  }
  return new Canvas2dPresenter(fallback, fallbackContext);
}

/**
 * 创建由调用方持有的离屏 canvas + 呈现器（OS 模式把它的 canvas 交给 zrender）。
 */
export function createOffscreenPresenter(
  preference: RendererPreference = "2d",
): FramePresenter {
  const canvas = document.createElement("canvas");
  return createFramePresenter(canvas, preference);
}
