import { applyRenderFilter, type RenderFilter } from "./renderFilter.ts";

/** 渲染目标的最小像素源（RGBA，行优先）。 */
export interface PixelSurface {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

export type PresenterKind = "webgl2" | "webgl" | "2d";
export type RendererPreference = "auto" | "webgl" | "2d";

/** 由 M3G GPU 后端持有的场景纹理；与呈现器共享 WebGL 上下文时可直接合成。 */
export interface GpuTextureFrame {
  readonly gl: WebGL2RenderingContext;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

export interface CapturedFrame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

/** 把核心 Surface 呈现到一块 canvas 上的宿主侧呈现器。 */
export interface FramePresenter {
  readonly kind: PresenterKind;
  /** 呈现目标；OS 模式把它交给 zrender 作为应用帧源。 */
  readonly canvas: HTMLCanvasElement;
  /** WebGL2 呈现器暴露上下文，供 M3G 后端共享纹理避免整帧回读。 */
  readonly webgl2Context?: WebGL2RenderingContext;
  present(surface: PixelSurface, filter: RenderFilter, gpuFrame?: GpuTextureFrame | null): void;
  /** 按需读回当前画面（截图 / e2e 探针），热路径不使用。 */
  capture?(): CapturedFrame | null;
  dispose(): void;
}

/** 解析 `?renderer=` 参数；未知值回落到 Canvas2D 默认。 */
export function resolveRendererPreference(raw: string | null | undefined): RendererPreference {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "2d" || value === "canvas2d" || value === "canvas") return "2d";
  if (value === "webgl" || value === "webgl2" || value === "webgl1") return "webgl";
  if (value === "auto") return "auto";
  return "2d";
}

export function readRendererPreference(): RendererPreference {
  if (typeof window === "undefined") return "auto";
  return resolveRendererPreference(new URLSearchParams(window.location.search).get("renderer"));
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

  present(surface: PixelSurface, filter: RenderFilter, _gpuFrame?: GpuTextureFrame | null): void {
    if (this.disposed) return;
    const { width, height, pixels: source } = surface;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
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

type AnyGl = WebGLRenderingContext | WebGL2RenderingContext;

function createShader(gl: AnyGl, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("WebGL 创建 shader 失败");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "未知错误";
    gl.deleteShader(shader);
    throw new Error(`WebGL shader 编译失败：${log}`);
  }
  return shader;
}

function createProgram(gl: AnyGl, vertexSource: string, fragmentSource: string): WebGLProgram {
  const vertex = createShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = createShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    throw new Error("WebGL 创建 program 失败");
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "未知错误";
    gl.deleteProgram(program);
    throw new Error(`WebGL program 链接失败：${log}`);
  }
  return program;
}

function shaderSources(webgl2: boolean): { vertex: string; fragment: string } {
  const filterBody = `
    vec4 color = textureColor;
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
    fragment: `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uTexture;
uniform vec2 uSize;
uniform int uFilter;
void main() {
  vec4 textureColor = texture2D(uTexture, vUv);
  ${filterBody}
  gl_FragColor = color;
}`,
  };
}

function compositeFragmentShader(): string {
  return `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uOverlay;
uniform vec2 uSize;
uniform int uFilter;
out vec4 outColor;
void main() {
  vec4 base = texture(uBase, vUv);
  vec4 overlay = texture(uOverlay, vUv);
  vec3 rgb = overlay.rgb * overlay.a + base.rgb * (1.0 - overlay.a);
  vec4 color = vec4(rgb, 1.0);
  if (uFilter == 1) {
    vec2 pixel = floor(vUv * uSize);
    float fx = mod(pixel.x, 2.0);
    float fy = mod(pixel.y, 2.0);
    float factor = 1.0;
    if (fx > 0.5 || fy > 0.5) {
      factor = (fx > 0.5 && fy > 0.5) ? 0.7225 : 0.85;
    }
    vec3 rounded = floor(color.rgb * factor * 255.0 + 0.5) / 255.0;
    color = vec4(rounded, 1.0);
  }
  outColor = color;
}`;
}

/**
 * WebGL2 / WebGL1 呈现器：直接上传 RGBA 像素，滤镜在 fragment shader 中完成。
 *
 * 纹理行 0 对应核心 Surface 的 y=0；顶点把 uv.y 翻转，使顶行显示在屏幕顶部。
 */
class WebGlFramePresenter implements FramePresenter {
  readonly kind: PresenterKind;
  readonly canvas: HTMLCanvasElement;
  readonly webgl2Context?: WebGL2RenderingContext;
  private readonly gl: AnyGl;
  private readonly webgl2: boolean;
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
  private textureWidth = 0;
  private textureHeight = 0;
  private lost = false;
  private disposed = false;
  private lastSurface: PixelSurface | undefined;
  private lastFilter: RenderFilter = "none";
  private lastGpuFrame: GpuTextureFrame | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    gl: AnyGl,
    webgl2: boolean,
    kind: PresenterKind,
  ) {
    this.canvas = canvas;
    this.gl = gl;
    this.webgl2 = webgl2;
    this.webgl2Context = webgl2 ? (gl as WebGL2RenderingContext) : undefined;
    this.kind = kind;
    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.lost = true;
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
    this.program = createProgram(gl, sources.vertex, sources.fragment);
    this.positionLocation = gl.getAttribLocation(this.program, "aPosition");
    this.texCoordLocation = gl.getAttribLocation(this.program, "aTexCoord");
    this.textureUniform = gl.getUniformLocation(this.program, "uTexture");
    this.sizeUniform = gl.getUniformLocation(this.program, "uSize");
    this.filterUniform = gl.getUniformLocation(this.program, "uFilter");

    if (this.webgl2) {
      const gl2 = gl as WebGL2RenderingContext;
      this.compositeProgram = createProgram(gl2, sources.vertex, compositeFragmentShader());
      this.compositePositionLocation = gl2.getAttribLocation(this.compositeProgram, "aPosition");
      this.compositeTexCoordLocation = gl2.getAttribLocation(this.compositeProgram, "aTexCoord");
      this.compositeBaseUniform = gl2.getUniformLocation(this.compositeProgram, "uBase");
      this.compositeOverlayUniform = gl2.getUniformLocation(this.compositeProgram, "uOverlay");
      this.compositeSizeUniform = gl2.getUniformLocation(this.compositeProgram, "uSize");
      this.compositeFilterUniform = gl2.getUniformLocation(this.compositeProgram, "uFilter");
    }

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
    const { width, height, pixels } = surface;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    if (this.webgl2) {
      // 与 M3G 后端共享上下文时，对方会留下自己的 GL 状态，这里显式复位。
      (gl as WebGL2RenderingContext).bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);

    const view = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (this.textureWidth !== width || this.textureHeight !== height) {
      if (this.webgl2) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          (gl as WebGL2RenderingContext).RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          view,
        );
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          view,
        );
      }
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

    const stride = 4 * Float32Array.BYTES_PER_ELEMENT;
    const useComposite = Boolean(
      this.webgl2 &&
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
    const pixels = new Uint8ClampedArray(width * height * 4);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) {
      const src = (height - 1 - y) * rowBytes;
      pixels.set(raw.subarray(src, src + rowBytes), y * rowBytes);
    }
    return { width, height, pixels };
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
 * 默认走 Canvas2D；显式 `auto` 依次尝试 WebGL2 → WebGL1 → 2D，`2d` 强制走 2D。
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
    try {
      const gl2 = canvas.getContext("webgl2", attributes) as WebGL2RenderingContext | null;
      if (gl2) {
        return new WebGlFramePresenter(canvas, gl2, true, "webgl2");
      }
      const gl1 = canvas.getContext("webgl", attributes) as WebGLRenderingContext | null;
      if (gl1) {
        return new WebGlFramePresenter(canvas, gl1, false, "webgl");
      }
    } catch (error) {
      console.warn("[j2me] WebGL 初始化失败，回退 2D canvas", error);
    }
  }
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("无法获取 canvas 2D 上下文");
  }
  return new Canvas2dPresenter(canvas, context);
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
