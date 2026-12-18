import {
  markPixelBufferDirty,
  type M3dBackendClip,
  type M3dBackendPrimitive,
  type M3dBackendSurface,
  type M3dBackendTexture,
  type M3dBackendVertex,
  type M3dRenderBackend,
  type M3dRenderFrame,
} from "@gausszhou/j2me";
import type { FramePresenter, GpuTextureFrame } from "./presenter.ts";
import {
  createGlCapabilities,
  createGlProgram,
  GLSL1_FRAGMENT_PRECISION,
  glslAttributeDecl as attributeDecl,
  glslFragmentInputDecl as fragmentInputDecl,
  glslVaryingDecl as varyingDecl,
  isWebGL2Context,
  type AnyGl,
  type GlAttribBinding,
  type GlCapabilities,
  type GlVertexArrayHandle,
} from "./glShaders.ts";
import type { RendererMode } from "./rendererMode.ts";

export type M3dBackendPreference = "auto" | "webgl" | "software";

export function resolveM3dBackendPreference(
  raw: string | null | undefined,
): M3dBackendPreference {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "software" || value === "off" || value === "none") return "software";
  if (
    value === "webgl" ||
    value === "webgl2" ||
    value === "gles2" ||
    value === "gpu" ||
    value === "on"
  ) {
    return "webgl";
  }
  return "auto";
}

export function readM3dBackendPreference(): M3dBackendPreference {
  if (typeof window === "undefined") return "auto";
  return resolveM3dBackendPreference(new URLSearchParams(window.location.search).get("m3d"));
}

export interface M3dBackendStats {
  frames: number;
  drawCalls: number;
  primitives: number;
  readPixelsCalls: number;
  readPixelsBytes: number;
  textureUploads: number;
  textureUploadBytes: number;
}

function vertexShaderSource(webgl2: boolean): string {
  return `${webgl2 ? "#version 300 es\n" : ""}${attributeDecl(webgl2, 0, "vec3", "aPos")}
${attributeDecl(webgl2, 1, "vec2", "aUv")}
${attributeDecl(webgl2, 2, "vec3", "aColor")}
${attributeDecl(webgl2, 3, "float", "aShade")}
${attributeDecl(webgl2, 4, "vec3", "aNormal")}
${attributeDecl(webgl2, 5, "vec3", "aBary")}
uniform vec2 uSize;
uniform vec2 uZRange;
${varyingDecl(webgl2, "vec2", "vUv")}
${varyingDecl(webgl2, "vec3", "vColor")}
${varyingDecl(webgl2, "float", "vShade")}
${varyingDecl(webgl2, "vec3", "vNormal")}
${varyingDecl(webgl2, "vec3", "vBary")}
void main() {
  float ndcX = (aPos.x / uSize.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (aPos.y / uSize.y) * 2.0;
  float depth = (aPos.z - uZRange.x) / max(1e-6, uZRange.y - uZRange.x);
  gl_Position = vec4(ndcX, ndcY, depth * 2.0 - 1.0, 1.0);
  gl_PointSize = 1.0;
  vUv = aUv;
  vColor = aColor;
  vShade = aShade;
  vNormal = aNormal;
  vBary = aBary;
}`;
}

function fragmentShaderSource(webgl2: boolean): string {
  const header = webgl2
    ? "#version 300 es\nprecision highp float;"
    : GLSL1_FRAGMENT_PRECISION;
  const outputDecl = webgl2 ? "out vec4 outColor;" : "";
  const assignOutput = webgl2
    ? "outColor = vec4(color, 1.0);"
    : "gl_FragColor = vec4(color, 1.0);";
  // WebGL1 没有 texelFetch：按最近邻纹理把整数格坐标归一化到 (cell + 0.5) / size。
  const sphereSample = webgl2
    ? `vec2 coord = vec2((n.x * 0.5 + 0.5) * uSphereSize.x, (0.5 - n.y * 0.5) * uSphereSize.y);
    ivec2 cell = clamp(
      ivec2(floor(coord)),
      ivec2(0),
      ivec2(max(0, int(uSphereSize.x) - 1), max(0, int(uSphereSize.y) - 1))
    );
    vec4 sampleColor = texelFetch(uSphere, cell, 0);`
    : `vec2 coord = vec2((n.x * 0.5 + 0.5) * uSphereSize.x, (0.5 - n.y * 0.5) * uSphereSize.y);
    vec2 cell = clamp(floor(coord), vec2(0.0, 0.0), max(uSphereSize - 1.0, vec2(0.0, 0.0)));
    vec4 sampleColor = texture2D(uSphere, (cell + 0.5) / max(uSphereSize, vec2(1.0, 1.0)));`;
  const textureSample = webgl2
    ? `ivec2 cell = clamp(
      ivec2(floor(vUv)),
      ivec2(0),
      ivec2(max(0, int(uTextureSize.x) - 1), max(0, int(uTextureSize.y) - 1))
    );
    vec4 sampleColor = texelFetch(uTexture, cell, 0);`
    : `vec2 cell = clamp(floor(vUv), vec2(0.0, 0.0), max(uTextureSize - 1.0, vec2(0.0, 0.0)));
    vec4 sampleColor = texture2D(uTexture, (cell + 0.5) / max(uTextureSize, vec2(1.0, 1.0)));`;
  return `${header}
${fragmentInputDecl(webgl2, "vec2", "vUv")}
${fragmentInputDecl(webgl2, "vec3", "vColor")}
${fragmentInputDecl(webgl2, "float", "vShade")}
${fragmentInputDecl(webgl2, "vec3", "vNormal")}
${fragmentInputDecl(webgl2, "vec3", "vBary")}
uniform sampler2D uTexture;
uniform sampler2D uSphere;
uniform int uHasTexture;
uniform int uHasSphere;
uniform int uColorKey;
uniform int uSkipEdge;
uniform int uHasClip;
uniform vec4 uClip;
uniform vec2 uTargetSize;
uniform vec2 uTextureSize;
uniform vec2 uSphereSize;
${outputDecl}

bool keyed(vec4 color) {
  return color.a <= 0.0 || (color.r == 1.0 && color.g == 0.0 && color.b == 1.0);
}

void main() {
  if (uHasClip == 1) {
    float px = floor(gl_FragCoord.x);
    float py = floor(uTargetSize.y - gl_FragCoord.y);
    if (px < uClip.x || px > uClip.z || py < uClip.y || py > uClip.w) {
      discard;
    }
  }
  if (uSkipEdge == 1 && vBary.z <= 1e-6) discard;
  vec3 color = vColor;
  if (uHasSphere == 1) {
    vec3 n = normalize(vNormal);
    ${sphereSample}
    if (uColorKey == 1 && keyed(sampleColor)) discard;
    color *= sampleColor.rgb;
  } else if (uHasTexture == 1) {
    ${textureSample}
    if (uColorKey == 1 && keyed(sampleColor)) discard;
    color = mix(color, sampleColor.rgb, sampleColor.a);
  }
  color *= vShade;
  ${assignOutput}
}`;
}

function backgroundVertexShaderSource(webgl2: boolean): string {
  return `${webgl2 ? "#version 300 es\n" : ""}${attributeDecl(webgl2, 0, "vec2", "aPos")}
${attributeDecl(webgl2, 1, "vec2", "aUv")}
${varyingDecl(webgl2, "vec2", "vUv")}
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  vUv = aUv;
}`;
}

function backgroundFragmentShaderSource(webgl2: boolean): string {
  if (webgl2) {
    return `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBackground;
out vec4 outColor;
void main() {
  outColor = texture(uBackground, vUv);
}`;
  }
  return `${GLSL1_FRAGMENT_PRECISION}
varying vec2 vUv;
uniform sampler2D uBackground;
void main() {
  gl_FragColor = texture2D(uBackground, vUv);
}`;
}

const MAIN_ATTRIB_BINDINGS: readonly GlAttribBinding[] = [
  { location: 0, name: "aPos" },
  { location: 1, name: "aUv" },
  { location: 2, name: "aColor" },
  { location: 3, name: "aShade" },
  { location: 4, name: "aNormal" },
  { location: 5, name: "aBary" },
];

const BACKGROUND_ATTRIB_BINDINGS: readonly GlAttribBinding[] = [
  { location: 0, name: "aPos" },
  { location: 1, name: "aUv" },
];

const VERTEX_STRIDE_FLOATS = 15;
const VERTEX_STRIDE_BYTES = VERTEX_STRIDE_FLOATS * Float32Array.BYTES_PER_ELEMENT;

interface BatchState {
  readonly mode: number;
  readonly blendMode: number;
  readonly colorKey: number;
  readonly skipEdge: number;
  readonly texture: M3dBackendTexture | null;
  readonly sphere: M3dBackendTexture | null;
  readonly clip: M3dBackendClip | null;
}

function sameClip(a: M3dBackendClip | null, b: M3dBackendClip | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;
}

function sameState(a: BatchState | null, b: BatchState): boolean {
  if (!a) return false;
  return (
    a.mode === b.mode &&
    a.blendMode === b.blendMode &&
    a.colorKey === b.colorKey &&
    a.skipEdge === b.skipEdge &&
    a.texture === b.texture &&
    a.sphere === b.sphere &&
    sameClip(a.clip, b.clip)
  );
}

function toBytes(pixels: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

interface RenderTargetFrame {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
  readonly depthBuffer: WebGLRenderbuffer;
  readonly width: number;
  readonly height: number;
}

/** 浏览器 WebGL1 / WebGL2（GLES2 语义）Micro3D 光栅化后端。 */
export class WebGlM3dBackend implements WebM3dRenderBackend {
  readonly kind: string;
  private readonly canvas: HTMLCanvasElement;
  private readonly ownsCanvas: boolean;
  private readonly sharedGl: AnyGl | null;
  private readonly gl: AnyGl;
  private readonly caps: GlCapabilities;
  private readonly mainProgram: WebGLProgram;
  private readonly backgroundProgram: WebGLProgram;
  private readonly vertexBuffer: WebGLBuffer;
  private readonly backgroundBuffer: WebGLBuffer;
  private readonly vao: GlVertexArrayHandle | null;
  private readonly backgroundTexture: WebGLTexture;
  private readonly dummyTexture: WebGLTexture;
  private readonly textures = new WeakMap<object, { texture: WebGLTexture; width: number; height: number }>();
  private readonly uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private readonly stats: M3dBackendStats = {
    frames: 0,
    drawCalls: 0,
    primitives: 0,
    readPixelsCalls: 0,
    readPixelsBytes: 0,
    textureUploads: 0,
    textureUploadBytes: 0,
  };
  /** 直接合成：目标像素缓冲 -> 持久 FBO 纹理，presenter 直接采样不再回读。 */
  private readonly surfaceFrames = new Map<Uint8ClampedArray, RenderTargetFrame>();
  private readonly overlaySurfaces = new Map<Uint8ClampedArray, M3dBackendSurface>();
  private scratchFrame: RenderTargetFrame | null = null;
  private readback = new Uint8Array(0);
  private backgroundWidth = 0;
  private backgroundHeight = 0;
  private disposed = false;
  private lost = false;
  private readonly onContextLost: (event: Event) => void;

  constructor(canvas: HTMLCanvasElement, gl: AnyGl, caps: GlCapabilities, shared = false) {
    this.canvas = canvas;
    this.gl = gl;
    this.caps = caps;
    this.kind = caps.webgl2 ? "webgl2" : "webgl";
    this.ownsCanvas = !shared;
    this.sharedGl = shared ? gl : null;
    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.lost = true;
      // 上下文丢失后纹理/FBO 全失效；清掉叠加标记，后续帧改走软件回落。
      for (const surface of this.overlaySurfaces.values()) {
        surface.overlay = false;
        if (surface.overlayDirty !== undefined) surface.overlayDirty = false;
        if (surface.overlayEmpty !== undefined) surface.overlayEmpty = true;
      }
      this.overlaySurfaces.clear();
      this.surfaceFrames.clear();
      this.scratchFrame = null;
    };
    if (typeof canvas.addEventListener === "function") {
      canvas.addEventListener("webglcontextlost", this.onContextLost);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

    const webgl2 = caps.webgl2;
    this.mainProgram = createGlProgram(
      gl,
      vertexShaderSource(webgl2),
      fragmentShaderSource(webgl2),
      "M3D WebGL",
      MAIN_ATTRIB_BINDINGS,
    );
    this.backgroundProgram = createGlProgram(
      gl,
      backgroundVertexShaderSource(webgl2),
      backgroundFragmentShaderSource(webgl2),
      "M3D background",
      BACKGROUND_ATTRIB_BINDINGS,
    );
    const vbo = gl.createBuffer();
    if (!vbo) throw new Error("M3D WebGL 创建顶点缓冲失败");
    this.vertexBuffer = vbo;
    const bgVbo = gl.createBuffer();
    if (!bgVbo) throw new Error("M3D WebGL 创建背景缓冲失败");
    this.backgroundBuffer = bgVbo;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.backgroundBuffer);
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
    // WebGL2 用原生 VAO，WebGL1 用 OES_vertex_array_object；都没有时每次绘制重新配置属性。
    this.vao = caps.createVertexArray();
    this.backgroundTexture = this.createTexture();
    this.dummyTexture = this.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      caps.colorInternalFormat,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255]),
    );
  }

  private createTexture(): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error("M3D WebGL 创建纹理失败");
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private createTargetFrame(width: number, height: number): RenderTargetFrame {
    const gl = this.gl;
    const texture = this.createTexture();
    const framebuffer = gl.createFramebuffer();
    const depthBuffer = gl.createRenderbuffer();
    if (!framebuffer || !depthBuffer) {
      gl.deleteTexture(texture);
      throw new Error("M3D WebGL 创建离屏目标失败");
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      this.caps.colorInternalFormat,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
    gl.renderbufferStorage(
      gl.RENDERBUFFER,
      this.caps.depthRenderbufferFormat,
      width,
      height,
    );
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteRenderbuffer(depthBuffer);
      gl.deleteTexture(texture);
      throw new Error(`M3D WebGL FBO 不完整：0x${status.toString(16)}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer, depthBuffer, width, height };
  }

  private deleteTargetFrame(frame: RenderTargetFrame): void {
    const gl = this.gl;
    if (this.lost) return;
    gl.deleteFramebuffer(frame.framebuffer);
    gl.deleteTexture(frame.texture);
    gl.deleteRenderbuffer(frame.depthBuffer);
  }

  private textureFor(source: M3dBackendTexture): { texture: WebGLTexture; width: number; height: number } {
    const key = source as object;
    let entry = this.textures.get(key);
    if (!entry) {
      const texture = this.createTexture();
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        this.caps.colorInternalFormat,
        source.width,
        source.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        toBytes(source.pixels),
      );
      this.stats.textureUploads += 1;
      this.stats.textureUploadBytes += source.width * source.height * 4;
      entry = { texture, width: source.width, height: source.height };
      this.textures.set(key, entry);
    }
    return entry;
  }

  private uniform(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let byProgram = this.uniformCache.get(program);
    if (!byProgram) {
      byProgram = new Map();
      this.uniformCache.set(program, byProgram);
    }
    if (!byProgram.has(name)) {
      byProgram.set(name, this.gl.getUniformLocation(program, name));
    }
    return byProgram.get(name) ?? null;
  }

  private appendVertex(
    out: number[],
    vertex: M3dBackendVertex,
    bary0: number,
    bary1: number,
    bary2: number,
  ): void {
    out.push(
      vertex.x,
      vertex.y,
      vertex.z,
      vertex.u,
      vertex.v,
      ((vertex.tint >>> 16) & 0xff) / 255,
      ((vertex.tint >>> 8) & 0xff) / 255,
      (vertex.tint & 0xff) / 255,
      vertex.shade,
      vertex.nx,
      vertex.ny,
      vertex.nz,
      bary0,
      bary1,
      bary2,
    );
  }

  private flushBatch(state: BatchState, vertices: number[], width: number, height: number, zMin: number, zSpan: number): void {
    if (vertices.length === 0) return;
    const gl = this.gl;
    gl.useProgram(this.mainProgram);
    if (this.vao) this.caps.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
    const stride = VERTEX_STRIDE_BYTES;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 5 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 8 * 4);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, stride, 9 * 4);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 3, gl.FLOAT, false, stride, 12 * 4);

    gl.uniform2f(this.uniform(this.mainProgram, "uSize"), width, height);
    gl.uniform2f(this.uniform(this.mainProgram, "uZRange"), zMin, zMin + zSpan);
    gl.uniform2f(this.uniform(this.mainProgram, "uTargetSize"), width, height);
    gl.uniform1i(this.uniform(this.mainProgram, "uColorKey"), state.colorKey);
    gl.uniform1i(this.uniform(this.mainProgram, "uSkipEdge"), state.skipEdge);
    if (state.clip) {
      gl.uniform1i(this.uniform(this.mainProgram, "uHasClip"), 1);
      gl.uniform4f(
        this.uniform(this.mainProgram, "uClip"),
        state.clip.x1,
        state.clip.y1,
        state.clip.x2,
        state.clip.y2,
      );
    } else {
      gl.uniform1i(this.uniform(this.mainProgram, "uHasClip"), 0);
    }

    gl.uniform1i(this.uniform(this.mainProgram, "uTexture"), 0);
    gl.uniform1i(this.uniform(this.mainProgram, "uSphere"), 1);
    const sphereEntry = state.sphere ? this.textureFor(state.sphere) : null;
    if (sphereEntry) {
      gl.uniform1i(this.uniform(this.mainProgram, "uHasSphere"), 1);
      gl.uniform1i(this.uniform(this.mainProgram, "uHasTexture"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sphereEntry.texture);
      gl.uniform2f(this.uniform(this.mainProgram, "uSphereSize"), sphereEntry.width, sphereEntry.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
      gl.uniform2f(this.uniform(this.mainProgram, "uTextureSize"), 1, 1);
    } else if (state.texture) {
      const textureEntry = this.textureFor(state.texture);
      gl.uniform1i(this.uniform(this.mainProgram, "uHasSphere"), 0);
      gl.uniform1i(this.uniform(this.mainProgram, "uHasTexture"), 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textureEntry.texture);
      gl.uniform2f(this.uniform(this.mainProgram, "uTextureSize"), textureEntry.width, textureEntry.height);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
      gl.uniform2f(this.uniform(this.mainProgram, "uSphereSize"), 1, 1);
      gl.activeTexture(gl.TEXTURE0);
    } else {
      gl.uniform1i(this.uniform(this.mainProgram, "uHasSphere"), 0);
      gl.uniform1i(this.uniform(this.mainProgram, "uHasTexture"), 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
      gl.uniform2f(this.uniform(this.mainProgram, "uTextureSize"), 1, 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
      gl.uniform2f(this.uniform(this.mainProgram, "uSphereSize"), 1, 1);
      gl.activeTexture(gl.TEXTURE0);
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    switch (state.blendMode) {
      case 1:
        gl.enable(gl.BLEND);
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
        gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.CONSTANT_ALPHA, gl.ONE, gl.ZERO);
        gl.blendColor(0, 0, 0, 0.5);
        break;
      case 2:
        gl.enable(gl.BLEND);
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ZERO);
        break;
      case 3:
        gl.enable(gl.BLEND);
        gl.blendEquationSeparate(gl.FUNC_REVERSE_SUBTRACT, gl.FUNC_ADD);
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ZERO);
        break;
      default:
        gl.disable(gl.BLEND);
        break;
    }
    gl.drawArrays(state.mode, 0, vertices.length / VERTEX_STRIDE_FLOATS);
    this.stats.drawCalls += 1;
    this.stats.primitives += state.mode === gl.TRIANGLES
      ? vertices.length / VERTEX_STRIDE_FLOATS / 3
      : state.mode === gl.LINES
        ? vertices.length / VERTEX_STRIDE_FLOATS / 2
        : vertices.length / VERTEX_STRIDE_FLOATS;
  }

  private stateFor(primitive: M3dBackendPrimitive): BatchState {
    const material = primitive.material;
    if (primitive.kind === "triangle") {
      return {
        mode: this.gl.TRIANGLES,
        blendMode: (material & 0x60) >> 5,
        colorKey: (material & 0x10) !== 0 ? 1 : 0,
        skipEdge: primitive.skipThirdEdge ? 1 : 0,
        texture: primitive.sphere ? null : primitive.texture,
        sphere: primitive.sphere,
        clip: primitive.clip,
      };
    }
    return {
      mode: primitive.kind === "line" ? this.gl.LINES : this.gl.POINTS,
      blendMode: (material & 0x60) >> 5,
      colorKey: 0,
      skipEdge: 0,
      texture: null,
      sphere: null,
      clip: primitive.clip,
    };
  }

  private appendPrimitive(out: number[], primitive: M3dBackendPrimitive): void {
    if (primitive.kind === "triangle") {
      this.appendVertex(out, primitive.a, 1, 0, 0);
      this.appendVertex(out, primitive.b, 0, 1, 0);
      this.appendVertex(out, primitive.c, 0, 0, 1);
    } else if (primitive.kind === "line") {
      this.appendVertex(out, primitive.a, 0, 0, 0);
      this.appendVertex(out, primitive.b, 0, 0, 0);
    } else {
      this.appendVertex(out, primitive.a, 0, 0, 0);
    }
  }

  /** 把当前像素上传到 backgroundTexture（RGBA/RGBA8，必要时重建存储）。 */
  private uploadBackground(pixels: Uint8ClampedArray, width: number, height: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backgroundTexture);
    if (this.backgroundWidth !== width || this.backgroundHeight !== height) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        this.caps.colorInternalFormat,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        toBytes(pixels),
      );
      this.backgroundWidth = width;
      this.backgroundHeight = height;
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
        toBytes(pixels),
      );
    }
    this.stats.textureUploads += 1;
    this.stats.textureUploadBytes += width * height * 4;
  }

  /** 全屏绘制 backgroundTexture；调用方决定是否开启混合。 */
  private drawBackgroundQuad(): void {
    const gl = this.gl;
    gl.useProgram(this.backgroundProgram);
    if (this.vao) {
      this.caps.bindVertexArray(this.vao);
    } else {
      // 无 VAO 回退时属性数组是全局状态：关闭主程序额外启用的 2..5。
      gl.disableVertexAttribArray(2);
      gl.disableVertexAttribArray(3);
      gl.disableVertexAttribArray(4);
      gl.disableVertexAttribArray(5);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.backgroundBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 4 * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 4 * 4, 2 * 4);
    gl.uniform1i(this.uniform(this.backgroundProgram, "uBackground"), 0);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthMask(true);
  }

  private drawPrimitives(
    primitives: readonly M3dBackendPrimitive[],
    width: number,
    height: number,
  ): void {
    let zMin = Number.POSITIVE_INFINITY;
    let zMax = Number.NEGATIVE_INFINITY;
    for (const primitive of primitives) {
      if (primitive.kind === "triangle") {
        zMin = Math.min(zMin, primitive.a.z, primitive.b.z, primitive.c.z);
        zMax = Math.max(zMax, primitive.a.z, primitive.b.z, primitive.c.z);
      } else if (primitive.kind === "line") {
        zMin = Math.min(zMin, primitive.a.z, primitive.b.z);
        zMax = Math.max(zMax, primitive.a.z, primitive.b.z);
      } else {
        zMin = Math.min(zMin, primitive.a.z);
        zMax = Math.max(zMax, primitive.a.z);
      }
    }
    if (!Number.isFinite(zMin)) {
      zMin = 0;
      zMax = 1;
    }
    const zSpan = Math.max(1e-6, zMax - zMin);

    let currentState: BatchState | null = null;
    let batch: number[] = [];
    for (const primitive of primitives) {
      const state = this.stateFor(primitive);
      if (!sameState(currentState, state)) {
        if (currentState) this.flushBatch(currentState, batch, width, height, zMin, zSpan);
        batch = [];
        currentState = state;
      }
      this.appendPrimitive(batch, primitive);
    }
    if (currentState) this.flushBatch(currentState, batch, width, height, zMin, zSpan);
    if (this.vao) this.caps.bindVertexArray(null);
  }

  renderFrame(frame: M3dRenderFrame): boolean {
    if (this.disposed || this.lost) return false;
    const { width, height, surface } = frame.target;
    if (width <= 0 || height <= 0) return false;
    if (this.sharedGl && surface && typeof surface.overlay === "boolean") {
      return this.renderFrameDirect(frame, surface);
    }
    return this.renderFrameWithReadback(frame);
  }

  /** 共享呈现器上下文：渲染到持久 FBO 纹理，不回读像素。 */
  private renderFrameDirect(frame: M3dRenderFrame, surface: M3dBackendSurface): boolean {
    const gl = this.gl;
    const { width, height, pixels } = frame.target;
    let target = this.surfaceFrames.get(pixels);
    const hadFrame = target !== undefined && target.width === width && target.height === height;
    if (!hadFrame) {
      if (target) this.deleteTargetFrame(target);
      target = this.createTargetFrame(width, height);
      this.surfaceFrames.set(pixels, target);
    }
    const targetFrame = target!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFrame.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);

    if (!hadFrame) {
      // 首帧：Surface 现有像素作为 2D 背景/叠加层底图。
      gl.disable(gl.BLEND);
      gl.clearDepth(1);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.uploadBackground(pixels, width, height);
      this.drawBackgroundQuad();
    } else if (surface.overlay && surface.overlayDirty !== false) {
      // 直接合成后若 CPU 2D 又画了叠加层，先把叠加层按 source-over 合入 GPU 底图；
      // 下次 3D 图元才能按绘制顺序盖在旧叠加层之上。
      this.uploadBackground(pixels, width, height);
      gl.enable(gl.BLEND);
      gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.drawBackgroundQuad();
      gl.disable(gl.BLEND);
    }

    // 每次 drawFigure/drawCommandList 都从新深度缓冲开始，与软件光栅一致。
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.drawPrimitives(frame.primitives, width, height);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (this.vao) this.caps.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);

    // Surface.pixels 只保留后续 CPU 2D 叠加层；3D 底图留在 FBO 纹理里。
    pixels.fill(0);
    surface.overlay = true;
    if (surface.overlayDirty !== undefined) surface.overlayDirty = false;
    if (surface.overlayEmpty !== undefined) surface.overlayEmpty = true;
    if (surface.overlayRevision !== undefined) surface.overlayRevision += 1;
    this.overlaySurfaces.set(pixels, surface);
    this.stats.frames += 1;
    return true;
  }

  /** 独立上下文/非 Surface 目标：保持原有整帧读回像素路径。 */
  private renderFrameWithReadback(frame: M3dRenderFrame): boolean {
    const gl = this.gl;
    const { width, height, pixels } = frame.target;
    if (!this.sharedGl) {
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      if (
        !this.scratchFrame ||
        this.scratchFrame.width !== width ||
        this.scratchFrame.height !== height
      ) {
        if (this.scratchFrame) this.deleteTargetFrame(this.scratchFrame);
        this.scratchFrame = this.createTargetFrame(width, height);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratchFrame.framebuffer);
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clearDepth(1);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.uploadBackground(pixels, width, height);
    this.drawBackgroundQuad();
    gl.depthMask(true);
    this.drawPrimitives(frame.primitives, width, height);

    const bytes = width * height * 4;
    if (this.readback.length !== bytes) this.readback = new Uint8Array(bytes);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.readback);
    this.stats.readPixelsCalls += 1;
    this.stats.readPixelsBytes += bytes;
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) {
      const source = (height - 1 - y) * rowBytes;
      pixels.set(this.readback.subarray(source, source + rowBytes), y * rowBytes);
    }
    if (this.sharedGl) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (this.vao) this.caps.bindVertexArray(null);
    }
    this.stats.frames += 1;
    return true;
  }

  /** 把直接合成的 GPU 底图 + CPU 叠加层按呈现器同一公式回写到 pixels。 */
  private flattenFrame(
    frame: RenderTargetFrame,
    pixels: Uint8ClampedArray,
    surface: M3dBackendSurface | undefined,
  ): void {
    const gl = this.gl;
    const { width, height } = frame;
    const bytes = width * height * 4;
    if (this.readback.length !== bytes) this.readback = new Uint8Array(bytes);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame.framebuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.readback);
    this.stats.readPixelsCalls += 1;
    this.stats.readPixelsBytes += bytes;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const rowBytes = width * 4;
    const blendOverlay = surface?.overlayDirty !== false;
    for (let y = 0; y < height; y += 1) {
      const baseRow = (height - 1 - y) * rowBytes;
      const overlayRow = y * rowBytes;
      for (let x = 0; x < rowBytes; x += 4) {
        const base = baseRow + x;
        const target = overlayRow + x;
        let red = this.readback[base] ?? 0;
        let green = this.readback[base + 1] ?? 0;
        let blue = this.readback[base + 2] ?? 0;
        if (blendOverlay) {
          const alpha = (pixels[target + 3] ?? 0) / 255;
          if (alpha > 0) {
            red = Math.round((pixels[target] ?? 0) * alpha + red * (1 - alpha));
            green = Math.round((pixels[target + 1] ?? 0) * alpha + green * (1 - alpha));
            blue = Math.round((pixels[target + 2] ?? 0) * alpha + blue * (1 - alpha));
          }
        }
        pixels[target] = red;
        pixels[target + 1] = green;
        pixels[target + 2] = blue;
        pixels[target + 3] = 255;
      }
    }
  }

  private clearOverlayFor(pixels: Uint8ClampedArray): void {
    const surface = this.overlaySurfaces.get(pixels);
    if (!surface) return;
    surface.overlay = false;
    if (surface.overlayDirty !== undefined) surface.overlayDirty = false;
    if (surface.overlayEmpty !== undefined) surface.overlayEmpty = true;
    this.overlaySurfaces.delete(pixels);
  }

  releaseGpuFrame(pixels: Uint8ClampedArray): void {
    const frame = this.surfaceFrames.get(pixels);
    const surface = this.overlaySurfaces.get(pixels);
    if (frame) {
      if (!this.disposed && !this.lost) this.flattenFrame(frame, pixels, surface);
      this.surfaceFrames.delete(pixels);
      this.deleteTargetFrame(frame);
    }
    if (surface) {
      surface.overlay = false;
      if (surface.overlayDirty !== undefined) surface.overlayDirty = false;
      if (surface.overlayEmpty !== undefined) surface.overlayEmpty = true;
      markPixelBufferDirty(surface);
    }
    this.overlaySurfaces.delete(pixels);
  }

  invalidateGpuFrame(pixels: Uint8ClampedArray): void {
    const frame = this.surfaceFrames.get(pixels);
    if (frame) {
      this.surfaceFrames.delete(pixels);
      this.deleteTargetFrame(frame);
    }
    this.clearOverlayFor(pixels);
  }

  transferGpuFrame(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: M3dBackendSurface,
  ): void {
    if (sourcePixels === targetPixels) return;
    const frame = this.surfaceFrames.get(sourcePixels);
    const sourceSurface = this.overlaySurfaces.get(sourcePixels);
    if (!frame) {
      this.invalidateGpuFrame(targetPixels);
      this.clearOverlayFor(sourcePixels);
      return;
    }
    const existing = this.surfaceFrames.get(targetPixels);
    if (existing && existing !== frame) this.deleteTargetFrame(existing);
    this.surfaceFrames.delete(sourcePixels);
    this.surfaceFrames.set(targetPixels, frame);
    const overlayDirty = sourceSurface?.overlayDirty === true;
    const overlayEmpty = sourceSurface?.overlayEmpty === true;
    if (sourceSurface) {
      sourceSurface.overlay = false;
      if (sourceSurface.overlayDirty !== undefined) sourceSurface.overlayDirty = false;
      if (sourceSurface.overlayEmpty !== undefined) sourceSurface.overlayEmpty = true;
    }
    this.overlaySurfaces.delete(sourcePixels);
    if (targetSurface) {
      targetSurface.overlay = true;
      if (targetSurface.overlayDirty !== undefined) targetSurface.overlayDirty = overlayDirty;
      if (targetSurface.overlayEmpty !== undefined) targetSurface.overlayEmpty = overlayEmpty;
      if (targetSurface.overlayRevision !== undefined) targetSurface.overlayRevision += 1;
      this.overlaySurfaces.set(targetPixels, targetSurface);
    }
  }

  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null {
    if (this.disposed || this.lost || !this.sharedGl) return null;
    const frame = this.surfaceFrames.get(pixels);
    if (!frame) return null;
    return {
      gl: this.sharedGl,
      texture: frame.texture,
      width: frame.width,
      height: frame.height,
      flipY: true,
    };
  }

  getStats(): M3dBackendStats {
    return { ...this.stats };
  }

  dispose(): void {
    if (this.disposed) return;
    // 切换渲染器/释放宿主前把直接合成画面回写到 CPU 像素，避免切回 2D 空白。
    if (!this.lost) {
      for (const [pixels, frame] of this.surfaceFrames) {
        const surface = this.overlaySurfaces.get(pixels);
        this.flattenFrame(frame, pixels, surface);
        if (surface) {
          surface.overlay = false;
          if (surface.overlayDirty !== undefined) surface.overlayDirty = false;
          if (surface.overlayEmpty !== undefined) surface.overlayEmpty = true;
          markPixelBufferDirty(surface);
        }
      }
    }
    this.disposed = true;
    if (typeof this.canvas.removeEventListener === "function") {
      this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    }
    if (!this.lost) {
      for (const frame of this.surfaceFrames.values()) this.deleteTargetFrame(frame);
      if (this.scratchFrame) this.deleteTargetFrame(this.scratchFrame);
    }
    this.surfaceFrames.clear();
    this.overlaySurfaces.clear();
    this.scratchFrame = null;
    if (this.lost) return;
    const gl = this.gl;
    gl.deleteProgram(this.mainProgram);
    gl.deleteProgram(this.backgroundProgram);
    gl.deleteBuffer(this.vertexBuffer);
    gl.deleteBuffer(this.backgroundBuffer);
    this.caps.deleteVertexArray(this.vao);
    gl.deleteTexture(this.backgroundTexture);
    gl.deleteTexture(this.dummyTexture);
    if (this.ownsCanvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
  }
}

export interface WebM3dRenderBackend extends M3dRenderBackend {
  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null;
  getStats?(): M3dBackendStats | null;
}

/** 可在运行时替换底层实现的后端槽：渲染器切换时共享/独立上下文即时切换。 */
export interface WebM3dBackendSlot extends WebM3dRenderBackend {
  readonly active: WebM3dRenderBackend | null;
  set(backend: WebM3dRenderBackend | null): void;
}

export function createM3dBackendSlot(): WebM3dBackendSlot {
  let current: WebM3dRenderBackend | null = null;
  let disposed = false;
  return {
    get kind() {
      return current?.kind ?? "none";
    },
    get active() {
      return current;
    },
    set(backend) {
      if (disposed) {
        backend?.dispose();
        return;
      }
      const previous = current;
      current = backend;
      previous?.dispose();
    },
    renderFrame(frame) {
      return current?.renderFrame(frame) ?? false;
    },
    releaseGpuFrame(pixels) {
      current?.releaseGpuFrame?.(pixels);
    },
    transferGpuFrame(source, target, targetSurface) {
      current?.transferGpuFrame?.(source, target, targetSurface);
    },
    invalidateGpuFrame(pixels) {
      current?.invalidateGpuFrame?.(pixels);
    },
    getCompositedFrame(pixels) {
      return current?.getCompositedFrame(pixels) ?? null;
    },
    getStats() {
      return current?.getStats?.() ?? null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const previous = current;
      current = null;
      previous?.dispose();
    },
  };
}

/**
 * 按呈现器同步 Micro3D 后端：
 * - 显式 `?m3d=software` 关闭；
 * - 呈现器为 WebGL1/WebGL2 时共享其上下文，直接 FBO 合成不回读像素；
 * - 仅 Canvas2D 呈现器保留独立隐藏 WebGL2 上下文 + 读回像素；WebGL1 呈现器
 *   没有可用的共享上下文时直接关闭（不再另开隐藏 WebGL2），由软件回落。
 */
export function syncM3dBackend(
  slot: WebM3dBackendSlot,
  presenter: FramePresenter | null,
  rendererMode?: RendererMode,
): void {
  const preference = readM3dBackendPreference();
  if (preference === "software") {
    slot.set(null);
    return;
  }
  if (presenter?.gl) {
    slot.set(
      createM3dWebGlBackend(preference, {
        gl: presenter.gl,
        webgl2: presenter.webgl2 === true,
      }),
    );
    return;
  }
  if (rendererMode === "webgl1" || rendererMode === "webgl2") {
    slot.set(null);
    return;
  }
  slot.set(createM3dWebGlBackend(preference));
}

/** 创建可选的 Micro3D WebGL 后端；无 DOM、无 WebGL 或显式关闭时返回 null。 */
export function createM3dWebGlBackend(
  preference: M3dBackendPreference = "auto",
  shared?: { gl: AnyGl; webgl2?: boolean },
): WebGlM3dBackend | null {
  if (preference === "software") return null;
  let ownedCanvas: HTMLCanvasElement | null = null;
  let gl: AnyGl | null = shared?.gl ?? null;
  if (!gl) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    }) as WebGL2RenderingContext | null;
    if (!gl) return null;
    ownedCanvas = canvas;
  }
  const webgl2 = shared ? (shared.webgl2 ?? isWebGL2Context(gl)) : true;
  try {
    if (preference === "auto") {
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
      if (/swiftshader|llvmpipe|software/i.test(renderer)) {
        // 共享上下文属于呈现器，不能在这里丢；仅丢弃我们自建的隐藏上下文。
        if (ownedCanvas) gl.getExtension("WEBGL_lose_context")?.loseContext();
        return null;
      }
    }
    const canvas = ownedCanvas ?? (gl.canvas as HTMLCanvasElement | null);
    if (!canvas) return null;
    const caps = createGlCapabilities(gl, webgl2);
    return new WebGlM3dBackend(canvas, gl, caps, ownedCanvas === null);
  } catch (error) {
    console.warn("[m3d] 无法初始化 WebGL 后端，使用软件光栅器", error);
    if (ownedCanvas) gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
}
