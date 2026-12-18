import {
  prepareM3gBackendDraw,
  prepareM3gBackendGeometry,
  prepareM3gBackendLighting,
  prepareM3gBackendTextures,
  type M3gRenderBackend,
  type M3gRenderFrame,
  type M3gBackendLightingData,
  type TextureUnitInfo,
  type Surface,
} from "@gausszhou/j2me";
import type { FramePresenter, GpuTextureFrame } from "./presenter.ts";
import type { RendererMode } from "./rendererMode.ts";
import { createGlProgram } from "./glShaders.ts";

export type M3gBackendPreference = "auto" | "webgl" | "software";

export function resolveM3gBackendPreference(
  raw: string | null | undefined,
): M3gBackendPreference {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "software" || value === "off" || value === "none") return "software";
  if (value === "webgl" || value === "webgl2" || value === "gpu" || value === "on") return "webgl";
  return "auto";
}

export function readM3gBackendPreference(): M3gBackendPreference {
  if (typeof window === "undefined") return "auto";
  return resolveM3gBackendPreference(new URLSearchParams(window.location.search).get("m3g"));
}

interface TextureCacheEntry {
  readonly texture: WebGLTexture;
  width: number;
  height: number;
  revision: number;
  filter: number;
  wrapS: number;
  wrapT: number;
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec4 aClip;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec2 aUv0;
layout(location = 3) in vec2 aUv1;
uniform vec4 uViewport;
uniform vec2 uTargetSize;
uniform vec2 uDepth;
out vec4 vColor;
out vec2 vUv0;
out vec2 vUv1;
out float vDistance;
void main() {
  float w = aClip.w;
  float ax = 2.0 * (uViewport.x + 0.5 * uViewport.z) / uTargetSize.x - 1.0;
  float bx = uViewport.z / uTargetSize.x;
  float ay = 2.0 * (uViewport.y + 0.5 * uViewport.w) / uTargetSize.y - 1.0;
  float by = -uViewport.w / uTargetSize.y;
  float az = uDepth.x + uDepth.y - 1.0;
  float bz = uDepth.y - uDepth.x;
  gl_Position = vec4(ax * w + bx * aClip.x, ay * w + by * aClip.y, az * w + bz * aClip.z, w);
  vColor = aColor;
  vUv0 = aUv0;
  vUv1 = aUv1;
  // 透视正确插值后，w 的插值结果等于软件光栅器的 1/interpolated(1/w)。
  vDistance = w;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec4 vColor;
in vec2 vUv0;
in vec2 vUv1;
in float vDistance;
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform int uHasTex0;
uniform int uHasTex1;
uniform mat3 uTexMatrix0;
uniform mat3 uTexMatrix1;
uniform int uTexBlend0;
uniform int uTexBlend1;
uniform int uTexFormat0;
uniform int uTexFormat1;
uniform vec3 uTexColor0;
uniform vec3 uTexColor1;
uniform float uAlphaFactor;
uniform float uAlphaThreshold;
uniform int uFogMode;
uniform vec3 uFogColor;
uniform vec2 uFogNearFar;
uniform float uFogDensity;
out vec4 outColor;

vec4 sampleTexture(sampler2D tex, vec2 uv, mat3 matrix, int format) {
  vec3 coord = matrix * vec3(uv, 1.0);
  vec2 st = abs(coord.z) > 1e-12 ? coord.xy / coord.z : coord.xy;
  vec4 p = texture(tex, st);
  if (format == 96) return vec4(0.0, 0.0, 0.0, p.a);
  if (format == 97) return vec4(p.r, p.r, p.r, 1.0);
  if (format == 98) return vec4(p.r, p.r, p.r, p.a);
  if (format == 99) return vec4(p.rgb, 1.0);
  return p;
}

vec4 combineTexture(vec4 base, vec4 tex, int format, int mode, vec3 blendColor) {
  float fr = base.r;
  float fg = base.g;
  float fb = base.b;
  float fa = base.a;
  float cr = tex.r;
  float cg = tex.g;
  float cb = tex.b;
  float ta = tex.a;
  if (mode == 228) { // FUNC_REPLACE
    if (format == 96) {
      fa = ta;
    } else if (format == 97) {
      fr = cr; fg = cg; fb = cb;
    } else if (format == 98) {
      fr = cr; fg = cg; fb = cb; fa = ta;
    } else if (format == 99) {
      fr = cr; fg = cg; fb = cb;
    } else {
      fr = cr; fg = cg; fb = cb; fa = ta;
    }
  } else if (mode == 227) { // FUNC_MODULATE
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 98) {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
      if (format == 98) fa = fa * ta;
    } else if (format == 99) {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
    } else {
      fr = fr * cr; fg = fg * cg; fb = fb * cb;
      fa = fa * ta;
    }
  } else if (mode == 226) { // FUNC_DECAL
    if (format == 99) {
      fr = cr; fg = cg; fb = cb;
    } else if (format != 96 && format != 97 && format != 98) {
      fr = fr * (1.0 - ta) + cr * ta;
      fg = fg * (1.0 - ta) + cg * ta;
      fb = fb * (1.0 - ta) + cb * ta;
    }
  } else if (mode == 225) { // FUNC_BLEND
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 99) {
      fr = fr * (1.0 - cr) + blendColor.r * cr;
      fg = fg * (1.0 - cg) + blendColor.g * cg;
      fb = fb * (1.0 - cb) + blendColor.b * cb;
    } else {
      fr = fr * (1.0 - cr) + blendColor.r * cr;
      fg = fg * (1.0 - cg) + blendColor.g * cg;
      fb = fb * (1.0 - cb) + blendColor.b * cb;
      if (format == 98 || (format != 97 && format != 99)) fa = fa * ta;
    }
  } else if (mode == 224) { // FUNC_ADD
    if (format == 96) {
      fa = fa * ta;
    } else if (format == 97 || format == 99) {
      fr = min(1.0, fr + blendColor.r);
      fg = min(1.0, fg + blendColor.g);
      fb = min(1.0, fb + blendColor.b);
    } else {
      fr = min(1.0, fr + blendColor.r);
      fg = min(1.0, fg + blendColor.g);
      fb = min(1.0, fb + blendColor.b);
      if (format == 98 || (format != 97 && format != 99)) fa = fa * ta;
    }
  }
  return clamp(vec4(fr, fg, fb, fa), 0.0, 1.0);
}

void main() {
  vec4 color = vColor;
  if (uHasTex0 == 1) {
    vec4 t = sampleTexture(uTex0, vUv0, uTexMatrix0, uTexFormat0);
    color = combineTexture(color, t, uTexFormat0, uTexBlend0, uTexColor0);
  }
  if (uHasTex1 == 1) {
    vec4 t = sampleTexture(uTex1, vUv1, uTexMatrix1, uTexFormat1);
    color = combineTexture(color, t, uTexFormat1, uTexBlend1, uTexColor1);
  }
  if (uFogMode != 0 && vDistance > 1e-12) {
    float factor;
    if (uFogMode == 1) {
      factor = clamp((uFogNearFar.y - vDistance) / max(1e-9, uFogNearFar.y - uFogNearFar.x), 0.0, 1.0);
    } else {
      factor = exp(-uFogDensity * vDistance);
    }
    color.rgb = color.rgb * factor + uFogColor * (1.0 - factor);
  }
  color.a *= uAlphaFactor;
  if (uAlphaThreshold > 0.0 && color.a < uAlphaThreshold) discard;
  outColor = color;
}`;

/**
 * GPU 顶点路径：本地坐标、法线、颜色与纹理坐标直接来自缓存的静态 VBO，
 * 由顶点着色器完成模型/视图/投影变换与 M3G 光照，避免每帧 CPU 逐顶点准备。
 */
const TRANSFORM_VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec2 aUv0;
layout(location = 4) in vec2 aUv1;
uniform mat4 uProjection;
uniform mat4 uViewMatrix;
uniform mat4 uModelMatrix;
uniform vec4 uViewport;
uniform vec2 uTargetSize;
uniform vec2 uDepth;
uniform int uColorMode;
uniform vec4 uMaterialDiffuse;
uniform vec4 uDefaultColor;
uniform int uHasLighting;
uniform vec3 uSceneAmbient;
uniform vec4 uMaterialAmbient;
uniform vec4 uMaterialEmissive;
uniform int uLightCount;
uniform int uLightType[8];
uniform vec3 uLightColor[8];
uniform vec3 uLightPos[8];
uniform vec3 uLightDir[8];
uniform vec3 uLightAtten[8];
uniform vec2 uLightSpot[8];
out vec4 vColor;
out vec2 vUv0;
out vec2 vUv1;
out float vDistance;
void main() {
  vec4 world = uModelMatrix * vec4(aPosition, 1.0);
  vec4 clip = uProjection * (uViewMatrix * world);
  float w = clip.w;
  float ax = 2.0 * (uViewport.x + 0.5 * uViewport.z) / uTargetSize.x - 1.0;
  float bx = uViewport.z / uTargetSize.x;
  float ay = 2.0 * (uViewport.y + 0.5 * uViewport.w) / uTargetSize.y - 1.0;
  float by = -uViewport.w / uTargetSize.y;
  float az = uDepth.x + uDepth.y - 1.0;
  float bz = uDepth.y - uDepth.x;
  gl_Position = vec4(ax * w + bx * clip.x, ay * w + by * clip.y, az * w + bz * clip.z, w);
  vec4 base = uColorMode == 0 ? aColor : (uColorMode == 1 ? uMaterialDiffuse : uDefaultColor);
  vec3 rgb = base.rgb;
  if (uHasLighting == 1) {
    vec3 rawNormal = mat3(uModelMatrix) * aNormal;
    float normalLength = length(rawNormal);
    vec3 normal = normalLength > 1e-12 ? rawNormal / normalLength : vec3(0.0);
    vec3 lit = uMaterialEmissive.rgb + uMaterialAmbient.rgb * uSceneAmbient;
    for (int i = 0; i < 8; i++) {
      if (i >= uLightCount) break;
      int type = uLightType[i];
      vec3 direction;
      float attenuation = 1.0;
      if (type == 0) {
        direction = uLightDir[i];
      } else {
        vec3 dv = uLightPos[i] - world.xyz;
        float dist = length(dv);
        if (dist < 1e-9) continue;
        direction = dv / dist;
        float denom = uLightAtten[i].x + uLightAtten[i].y * dist + uLightAtten[i].z * dist * dist;
        attenuation = denom > 1e-9 ? 1.0 / denom : 0.0;
        if (type == 2) {
          float cosAngle = max(0.0, -dot(direction, uLightDir[i]));
          if (cosAngle < uLightSpot[i].x) attenuation = 0.0;
          else if (uLightSpot[i].y > 0.0) attenuation *= pow(cosAngle, uLightSpot[i].y);
        }
      }
      if (attenuation <= 0.0) continue;
      float lambert = max(0.0, dot(normal, direction));
      if (lambert <= 0.0) continue;
      lit += base.rgb * uLightColor[i] * (attenuation * lambert);
    }
    rgb = clamp(lit, 0.0, 1.0);
  }
  vColor = vec4(rgb, base.a);
  vUv0 = aUv0;
  vUv1 = aUv1;
  vDistance = w;
}`;

export interface WebM3gRenderBackend extends M3gRenderBackend {
  /** 返回目标 Surface 最近的 GPU 场景纹理；帧呈现器可直接采样合成。 */
  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null;
  /** 只读性能观测：GPU 顶点路径/CPU 回落路径的绘制次数与几何缓存数量。 */
  getStats?(): M3gBackendStats | null;
}

export interface M3gBackendStats {
  readonly fastDraws: number;
  readonly legacyDraws: number;
  readonly geometryCacheSize: number;
}

export interface SharedM3gWebGl {
  readonly gl: WebGL2RenderingContext;
}

type M3gDrawCall = M3gRenderFrame["draws"][number];
type M3gRenderView = M3gRenderFrame["view"];

interface SurfaceGpuFrame {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

interface GeometrySignature {
  readonly bufferRevision: number;
  readonly positions: unknown;
  readonly positionsRevision: number;
  readonly normals: unknown;
  readonly normalsRevision: number;
  readonly colors: unknown;
  readonly colorsRevision: number;
  readonly tex0: unknown;
  readonly tex0Revision: number;
  readonly tex1: unknown;
  readonly tex1Revision: number;
  readonly triangles: unknown;
  readonly trianglesLength: number;
}

interface CachedGeometry {
  readonly vao: WebGLVertexArrayObject;
  readonly vbo: WebGLBuffer;
  readonly ibo: WebGLBuffer;
  vertexCount: number;
  indexCount: number;
  signature: GeometrySignature;
}

/** 可选的 M3G WebGL2 光栅化后端。 */
class WebGlM3gBackend implements WebM3gRenderBackend {
  readonly kind = "webgl2";
  private readonly ownedCanvas: HTMLCanvasElement | null;
  private readonly sharedGl: WebGL2RenderingContext | null;
  private readonly gl: WebGL2RenderingContext;
  private readonly contextTarget: EventTarget | null;
  private readonly onContextLost: (event: Event) => void;
  private readonly surfaceFrames = new Map<Uint8ClampedArray, SurfaceGpuFrame>();
  /** 处于透明叠加层状态的画面：GPU 场景在其下，CPU 像素记录 2D 覆盖度。 */
  private readonly overlaySurfaces = new Map<Uint8ClampedArray, Surface>();
  private readonly program: WebGLProgram;
  private readonly fastProgram: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly dummyTexture: WebGLTexture;
  private readonly textureCache = new Map<object, TextureCacheEntry>();
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly fastUniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly geometryCache = new WeakMap<object, Map<object, CachedGeometry>>();
  private readonly allGeometry = new Set<CachedGeometry>();
  private readonly matrixScratch = new Float32Array(16);

  private framebuffer: WebGLFramebuffer | null = null;
  private colorTexture: WebGLTexture | null = null;
  private depthBuffer: WebGLRenderbuffer | null = null;
  private targetWidth = 0;
  private targetHeight = 0;
  private readback = new Uint8Array(0);
  private maxTextureSize = 0;
  private fastDraws = 0;
  private legacyDraws = 0;
  private disposed = false;
  private failed = false;

  constructor(
    ownedCanvas: HTMLCanvasElement | null,
    sharedGl: WebGL2RenderingContext | null,
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
  ) {
    this.ownedCanvas = ownedCanvas;
    this.sharedGl = sharedGl;
    this.gl = gl;
    this.program = program;
    this.fastProgram = createGlProgram(gl, TRANSFORM_VERTEX_SHADER, FRAGMENT_SHADER, "M3G WebGL");
    this.onContextLost = (event: Event) => {
      event.preventDefault();
      // 场景纹理/program/FBO 随上下文丢失失效，残留的叠加层标记也一并清掉；
      // 后端保持 failed，后续帧走软件光栅器，避免采样失效对象。
      this.failed = true;
      this.surfaceFrames.clear();
      this.clearOverlayFlags();
    };
    const contextCanvas = gl.canvas as unknown as EventTarget | null;
    this.contextTarget =
      contextCanvas && typeof contextCanvas.addEventListener === "function"
        ? contextCanvas
        : null;
    this.contextTarget?.addEventListener("webglcontextlost", this.onContextLost);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error("M3G WebGL 创建 VAO/VBO 失败");
    this.vao = vao;
    this.vbo = vbo;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const stride = 12 * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 40);
    gl.bindVertexArray(null);

    const dummy = gl.createTexture();
    if (!dummy) throw new Error("M3G WebGL 创建占位纹理失败");
    this.dummyTexture = dummy;
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  }

  private uniform(name: string, fast = false): WebGLUniformLocation | null {
    const map = fast ? this.fastUniforms : this.uniforms;
    if (!map.has(name)) {
      map.set(name, this.gl.getUniformLocation(fast ? this.fastProgram : this.program, name));
    }
    return map.get(name) ?? null;
  }

  /** 上传行主序 Mat4 到 GLSL 列主序 uniform mat4。 */
  private uploadMatrix(name: string, m: readonly number[], fast: boolean): void {
    const a = this.matrixScratch;
    a[0] = m[0] ?? 0;
    a[1] = m[4] ?? 0;
    a[2] = m[8] ?? 0;
    a[3] = m[12] ?? 0;
    a[4] = m[1] ?? 0;
    a[5] = m[5] ?? 0;
    a[6] = m[9] ?? 0;
    a[7] = m[13] ?? 0;
    a[8] = m[2] ?? 0;
    a[9] = m[6] ?? 0;
    a[10] = m[10] ?? 0;
    a[11] = m[14] ?? 0;
    a[12] = m[3] ?? 0;
    a[13] = m[7] ?? 0;
    a[14] = m[11] ?? 0;
    a[15] = m[15] ?? 0;
    this.gl.uniformMatrix4fv(this.uniform(name, fast), false, a);
  }

  private ensureTarget(width: number, height: number): void {
    if (this.framebuffer && this.targetWidth === width && this.targetHeight === height) return;
    const gl = this.gl;
    this.deleteTarget();
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    const depth = gl.createRenderbuffer();
    if (!texture || !framebuffer || !depth) throw new Error("M3G WebGL 创建离屏目标失败");
    this.colorTexture = texture;
    this.framebuffer = framebuffer;
    this.depthBuffer = depth;
    this.targetWidth = width;
    this.targetHeight = height;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`M3G WebGL FBO 不完整：0x${status.toString(16)}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  }

  private deleteTarget(): void {
    const gl = this.gl;
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    if (this.colorTexture) gl.deleteTexture(this.colorTexture);
    if (this.depthBuffer) gl.deleteRenderbuffer(this.depthBuffer);
    this.framebuffer = null;
    this.colorTexture = null;
    this.depthBuffer = null;
    this.targetWidth = 0;
    this.targetHeight = 0;
    this.surfaceFrames.clear();
  }

  private clearOverlayFlags(): void {
    for (const surface of this.overlaySurfaces.values()) surface.overlay = false;
    this.overlaySurfaces.clear();
  }

  private clearOverlayFor(pixels: Uint8ClampedArray): void {
    const surface = this.overlaySurfaces.get(pixels);
    if (!surface) return;
    surface.overlay = false;
    this.overlaySurfaces.delete(pixels);
  }

  private uploadTexture(image: {
    pixels: Uint8ClampedArray;
    width: number;
    height: number;
    revision: number;
  }): TextureCacheEntry {
    const gl = this.gl;
    let entry = this.textureCache.get(image);
    if (!entry) {
      const texture = gl.createTexture();
      if (!texture) throw new Error("M3G WebGL 创建纹理失败");
      entry = {
        texture,
        width: 0,
        height: 0,
        revision: -1,
        filter: -1,
        wrapS: -1,
        wrapT: -1,
      };
      this.textureCache.set(image, entry);
    }
    if (entry.width !== image.width || entry.height !== image.height || entry.revision !== image.revision) {
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      const view = new Uint8Array(image.pixels.buffer, image.pixels.byteOffset, image.pixels.byteLength);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, view);
      entry.width = image.width;
      entry.height = image.height;
      entry.revision = image.revision;
    }
    return entry;
  }

  private geometryFor(view: M3gRenderView, draw: M3gDrawCall): CachedGeometry | null {
    const gl = this.gl;
    const vertices = draw.vertices;
    const triangles = draw.triangles;
    let byTriangles = this.geometryCache.get(vertices);
    if (!byTriangles) {
      byTriangles = new Map();
      this.geometryCache.set(vertices, byTriangles);
    }
    const positions = vertices.positions;
    const normals = vertices.normals;
    const colors = vertices.colors;
    const tex0 = vertices.texCoords[0] ?? null;
    const tex1 = vertices.texCoords[1] ?? null;
    const signature: GeometrySignature = {
      bufferRevision: vertices.revision,
      positions,
      positionsRevision: positions?.revision ?? -1,
      normals,
      normalsRevision: normals?.revision ?? -1,
      colors,
      colorsRevision: colors?.revision ?? -1,
      tex0,
      tex0Revision: tex0?.array.revision ?? -1,
      tex1,
      tex1Revision: tex1?.array.revision ?? -1,
      triangles,
      trianglesLength: triangles.triangles.length,
    };
    let cached = byTriangles.get(triangles);
    if (cached && this.sameGeometrySignature(cached.signature, signature)) return cached;
    const geometry = prepareM3gBackendGeometry(view, draw);
    if (!geometry || geometry.vertexCount === 0) return null;
    const reuse = cached !== undefined;
    if (!cached) {
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      if (!vao || !vbo || !ibo) {
        if (vao) gl.deleteVertexArray(vao);
        if (vbo) gl.deleteBuffer(vbo);
        if (ibo) gl.deleteBuffer(ibo);
        throw new Error("M3G WebGL 创建几何缓存失败");
      }
      cached = {
        vao,
        vbo,
        ibo,
        vertexCount: 0,
        indexCount: 0,
        signature,
      };
      byTriangles.set(triangles, cached);
      this.allGeometry.add(cached);
    }
    gl.bindVertexArray(cached.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cached.vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      geometry.vertices,
      reuse ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW,
    );
    const stride = 14 * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 40);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, stride, 48);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cached.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    cached.vertexCount = geometry.vertexCount;
    cached.indexCount = geometry.indices.length;
    cached.signature = signature;
    return cached;
  }

  private sameGeometrySignature(a: GeometrySignature, b: GeometrySignature): boolean {
    return (
      a.bufferRevision === b.bufferRevision &&
      a.positions === b.positions &&
      a.positionsRevision === b.positionsRevision &&
      a.normals === b.normals &&
      a.normalsRevision === b.normalsRevision &&
      a.colors === b.colors &&
      a.colorsRevision === b.colorsRevision &&
      a.tex0 === b.tex0 &&
      a.tex0Revision === b.tex0Revision &&
      a.tex1 === b.tex1 &&
      a.tex1Revision === b.tex1Revision &&
      a.triangles === b.triangles &&
      a.trianglesLength === b.trianglesLength
    );
  }

  private uploadLightingUniforms(lighting: M3gBackendLightingData | null): void {
    const gl = this.gl;
    const count = lighting?.count ?? 0;
    gl.uniform1i(this.uniform("uLightCount", true), count > 8 ? 0 : count);
    gl.uniform3f(
      this.uniform("uSceneAmbient", true),
      lighting?.ambient[0] ?? 0,
      lighting?.ambient[1] ?? 0,
      lighting?.ambient[2] ?? 0,
    );
    if (!lighting || lighting.count === 0 || lighting.count > 8) return;
    gl.uniform1iv(this.uniform("uLightType[0]", true), lighting.types);
    gl.uniform3fv(this.uniform("uLightColor[0]", true), lighting.colors);
    gl.uniform3fv(this.uniform("uLightPos[0]", true), lighting.positions);
    gl.uniform3fv(this.uniform("uLightDir[0]", true), lighting.directions);
    gl.uniform3fv(this.uniform("uLightAtten[0]", true), lighting.attenuations);
    gl.uniform2fv(this.uniform("uLightSpot[0]", true), lighting.spots);
  }

  private rgbaComponents(argb: number): [number, number, number, number] {
    return [
      ((argb >>> 16) & 0xff) / 255,
      ((argb >>> 8) & 0xff) / 255,
      (argb & 0xff) / 255,
      ((argb >>> 24) & 0xff) / 255,
    ];
  }

  renderFrame(frame: M3gRenderFrame): boolean {
    if (this.disposed || this.failed) return false;
    try {
      return this.renderFrameInternal(frame);
    } catch (error) {
      this.failed = true;
      console.warn("[m3g] WebGL2 后端失败，后续回落软件光栅器", error);
      return false;
    }
  }

  private renderFrameInternal(frame: M3gRenderFrame): boolean {
    if (!frame.clear) return false;
    if (frame.sprites.length > 0) return false;
    if (frame.clear.hasBackgroundImage) return false;
    if (frame.target.depthEnabled && !frame.clear.depthClear) return false;
    if (frame.view.depthNear !== 0 || frame.view.depthFar !== 1) return false;
    const { target, view } = frame;
    if (target.width <= 0 || target.height <= 0) return false;
    const gl = this.gl;
    if (gl.isContextLost()) return false;
    if (this.maxTextureSize === 0) {
      this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    }
    const maxSize = this.maxTextureSize;
    if (target.width > maxSize || target.height > maxSize) return false;
    for (const draw of frame.draws) {
      if (draw.appearance.compositingMode?.blending === 67) return false; // MODULATE_X2
    }

    this.ensureTarget(target.width, target.height);
    const width = target.width;
    const height = target.height;
    const framebuffer = this.framebuffer!;
    const colorTexture = this.colorTexture!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);

    // 裁剪矩形使用与 framebuffer 行号一致的 top-down 坐标。
    const vp = view.viewport;
    const fullClear =
      frame.clear.colorClear &&
      vp.clipX === 0 &&
      vp.clipY === 0 &&
      vp.clipWidth === width &&
      vp.clipHeight === height;
    const directCompose = Boolean(
      this.sharedGl && target.gpuComposable === true && fullClear && target.surface,
    );
    this.surfaceFrames.delete(target.pixels);
    this.clearOverlayFor(target.pixels);

    // 先把目标已有像素作为底图上传，保留视口外的内容；整屏清屏时可以跳过。
    if (!fullClear) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, colorTexture);
      const targetView = new Uint8Array(
        target.pixels.buffer,
        target.pixels.byteOffset,
        target.pixels.byteLength,
      );
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, targetView);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(vp.clipX, vp.clipY, vp.clipWidth, vp.clipHeight);

    const clear = frame.clear;
    let cachedCull: number | null = null;
    let cachedWinding: number | null = null;
    let cachedDepthTest: boolean | null = null;
    let cachedDepthFunc: number | null = null;
    let cachedDepthMask: boolean | null = null;
    let cachedColorMask: readonly [boolean, boolean, boolean, boolean] | null = null;
    let cachedBlend: boolean | null = null;
    let cachedBlendMode: number | null = null;
    if (clear.colorClear || (clear.depthClear && target.depthEnabled)) {
      gl.colorMask(true, true, true, true);
      cachedColorMask = [true, true, true, true];
      gl.depthMask(true);
      cachedDepthMask = true;
      gl.clearColor(
        ((clear.argb >>> 16) & 0xff) / 255,
        ((clear.argb >>> 8) & 0xff) / 255,
        (clear.argb & 0xff) / 255,
        ((clear.argb >>> 24) & 0xff) / 255,
      );
      gl.clearDepth(1);
      let bits = 0;
      if (clear.colorClear) bits |= gl.COLOR_BUFFER_BIT;
      if (clear.depthClear && target.depthEnabled) bits |= gl.DEPTH_BUFFER_BIT;
      if (bits !== 0) gl.clear(bits);
    }

    gl.useProgram(this.program);
    gl.uniform4f(this.uniform("uViewport"), vp.x, vp.y, vp.width, vp.height);
    gl.uniform2f(this.uniform("uTargetSize"), width, height);
    gl.uniform2f(this.uniform("uDepth"), view.depthNear, view.depthFar);
    gl.uniform1i(this.uniform("uTex0"), 0);
    gl.uniform1i(this.uniform("uTex1"), 1);

    const lightingData = prepareM3gBackendLighting(view.lighting);
    gl.useProgram(this.fastProgram);
    gl.uniform4f(this.uniform("uViewport", true), vp.x, vp.y, vp.width, vp.height);
    gl.uniform2f(this.uniform("uTargetSize", true), width, height);
    gl.uniform2f(this.uniform("uDepth", true), view.depthNear, view.depthFar);
    gl.uniform1i(this.uniform("uTex0", true), 0);
    gl.uniform1i(this.uniform("uTex1", true), 1);
    gl.uniform1i(this.uniform("uHasLighting", true), lightingData ? 1 : 0);
    this.uploadLightingUniforms(lightingData);
    let activeFast = true;

    for (const draw of frame.draws) {
      const appearance = draw.appearance;
      const polygon = appearance?.polygonMode;
      const vertices = draw.vertices;
      const triangles = draw.triangles;
      const flatShading = (polygon?.shading ?? 165) === 164;
      const fastEligible =
        Boolean(appearance) &&
        !draw.morph &&
        !draw.skin &&
        Boolean(vertices?.positions) &&
        vertices.vertexCount() > 0 &&
        (triangles?.triangles.length ?? 0) > 0 &&
        !(view.lighting && (!vertices.normals || flatShading)) &&
        !(lightingData && lightingData.count > 8);
      let geometry: CachedGeometry | null = null;
      let legacyPrepared: ReturnType<typeof prepareM3gBackendDraw> | null = null;
      let textures: readonly TextureUnitInfo[];
      if (fastEligible) geometry = this.geometryFor(view, draw);
      if (geometry) {
        textures = prepareM3gBackendTextures(draw);
      } else {
        legacyPrepared = prepareM3gBackendDraw(view, draw);
        if (legacyPrepared.vertexCount === 0) continue;
        textures = legacyPrepared.textures;
      }
      const isFast = geometry !== null;
      if (isFast) this.fastDraws += 1;
      else this.legacyDraws += 1;
      if (activeFast !== isFast) {
        gl.useProgram(isFast ? this.fastProgram : this.program);
        activeFast = isFast;
      }
      const culling = polygon?.culling ?? 160;
      const winding = polygon?.winding ?? 168;
      if (culling === 162) {
        if (cachedCull !== 162) {
          gl.disable(gl.CULL_FACE);
          cachedCull = 162;
        }
      } else {
        if (cachedCull !== culling) {
          if (cachedCull === 162 || cachedCull === null) gl.enable(gl.CULL_FACE);
          gl.cullFace(culling === 160 ? gl.BACK : gl.FRONT);
          cachedCull = culling;
        }
        if (cachedWinding !== winding) {
          gl.frontFace(winding === 169 ? gl.CCW : gl.CW);
          cachedWinding = winding;
        }
      }

      const composite = appearance?.compositingMode;
      const blending = composite?.blending ?? 68;
      const depthTest = target.depthEnabled && (composite?.depthTest ?? true);
      const depthWrite = target.depthEnabled && (composite?.depthWrite ?? true);
      if (cachedDepthTest !== depthTest) {
        if (depthTest) gl.enable(gl.DEPTH_TEST);
        else gl.disable(gl.DEPTH_TEST);
        cachedDepthTest = depthTest;
      }
      if (depthTest && cachedDepthFunc !== gl.LESS) {
        gl.depthFunc(gl.LESS);
        cachedDepthFunc = gl.LESS;
      }
      if (cachedDepthMask !== depthWrite) {
        gl.depthMask(depthWrite);
        cachedDepthMask = depthWrite;
      }
      const colorWrite = composite?.colorWrite ?? true;
      const alphaWrite = composite?.alphaWrite ?? true;
      if (
        !cachedColorMask ||
        cachedColorMask[0] !== colorWrite ||
        cachedColorMask[1] !== colorWrite ||
        cachedColorMask[2] !== colorWrite ||
        cachedColorMask[3] !== alphaWrite
      ) {
        gl.colorMask(colorWrite, colorWrite, colorWrite, alphaWrite);
        cachedColorMask = [colorWrite, colorWrite, colorWrite, alphaWrite];
      }
      if (blending === 68) {
        if (cachedBlend !== false) {
          gl.disable(gl.BLEND);
          cachedBlend = false;
        }
      } else {
        if (cachedBlend !== true) {
          gl.enable(gl.BLEND);
          cachedBlend = true;
        }
        if (cachedBlendMode !== blending) {
          gl.blendEquation(gl.FUNC_ADD);
          if (blending === 64) {
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          } else if (blending === 65) {
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);
          } else if (blending === 66) {
            gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.DST_ALPHA, gl.ZERO);
          } else {
            return false;
          }
          cachedBlendMode = blending;
        }
      }

      gl.uniform1f(this.uniform("uAlphaFactor", isFast), draw.alphaFactor);
      gl.uniform1f(this.uniform("uAlphaThreshold", isFast), composite?.alphaThreshold ?? 0);

      const fog = appearance?.fog;
      if (fog) {
        const fogMode = fog.mode === 81 ? 1 : 2;
        gl.uniform1i(this.uniform("uFogMode", isFast), fogMode);
        gl.uniform3f(
          this.uniform("uFogColor", isFast),
          ((fog.color >>> 16) & 0xff) / 255,
          ((fog.color >>> 8) & 0xff) / 255,
          (fog.color & 0xff) / 255,
        );
        gl.uniform2f(this.uniform("uFogNearFar", isFast), fog.near, fog.far);
        gl.uniform1f(this.uniform("uFogDensity", isFast), fog.density);
      } else {
        gl.uniform1i(this.uniform("uFogMode", isFast), 0);
      }

      for (let unit = 0; unit < 2; unit += 1) {
        const info = textures[unit];
        const has = info ? 1 : 0;
        gl.uniform1i(this.uniform(unit === 0 ? "uHasTex0" : "uHasTex1", isFast), has);
        if (!info) {
          gl.activeTexture(unit === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.dummyTexture);
          continue;
        }
        const entry = this.uploadTexture(info.image);
        const state = info.state;
        gl.activeTexture(unit === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, entry.texture);
        const filter = state.imageFilter === 210 ? gl.NEAREST : gl.LINEAR;
        if (entry.filter !== filter) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
          entry.filter = filter;
        }
        const wrapS = info.wrapS === 241 ? gl.REPEAT : gl.CLAMP_TO_EDGE;
        if (entry.wrapS !== wrapS) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
          entry.wrapS = wrapS;
        }
        const wrapT = info.wrapT === 241 ? gl.REPEAT : gl.CLAMP_TO_EDGE;
        if (entry.wrapT !== wrapT) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
          entry.wrapT = wrapT;
        }
        const m = info.matrix;
        gl.uniformMatrix3fv(this.uniform(unit === 0 ? "uTexMatrix0" : "uTexMatrix1", isFast), false, [
          m[0]!,
          m[4]!,
          m[12]!,
          m[1]!,
          m[5]!,
          m[13]!,
          m[3]!,
          m[7]!,
          m[15]!,
        ]);
        gl.uniform1i(
          this.uniform(unit === 0 ? "uTexBlend0" : "uTexBlend1", isFast),
          info.blend,
        );
        gl.uniform1i(
          this.uniform(unit === 0 ? "uTexFormat0" : "uTexFormat1", isFast),
          info.format,
        );
        gl.uniform3f(
          this.uniform(unit === 0 ? "uTexColor0" : "uTexColor1", isFast),
          info.blendR,
          info.blendG,
          info.blendB,
        );
      }

      if (isFast && geometry) {
        const material = appearance.material;
        const hasColors = vertices.colors !== null;
        const tracking = material ? material.vertexColorTracking && hasColors : false;
        let colorMode: number;
        if (hasColors) colorMode = !material || tracking ? 0 : 1;
        else colorMode = material && !tracking ? 1 : 2;
        const materialColor = material ? this.rgbaComponents(material.diffuse) : ([0, 0, 0, 0] as const);
        const defaultColor = this.rgbaComponents(vertices.defaultColor);
        const ambientColor = material ? this.rgbaComponents(material.ambient) : ([0, 0, 0, 0] as const);
        const emissiveColor = material ? this.rgbaComponents(material.emissive) : ([0, 0, 0, 0] as const);
        this.uploadMatrix("uProjection", view.projection, true);
        this.uploadMatrix("uViewMatrix", view.viewMatrix, true);
        this.uploadMatrix("uModelMatrix", draw.modelMatrix, true);
        gl.uniform1i(this.uniform("uColorMode", true), colorMode);
        gl.uniform4f(
          this.uniform("uMaterialDiffuse", true),
          materialColor[0],
          materialColor[1],
          materialColor[2],
          materialColor[3],
        );
        gl.uniform4f(
          this.uniform("uDefaultColor", true),
          defaultColor[0],
          defaultColor[1],
          defaultColor[2],
          defaultColor[3],
        );
        gl.uniform4f(
          this.uniform("uMaterialAmbient", true),
          ambientColor[0],
          ambientColor[1],
          ambientColor[2],
          ambientColor[3],
        );
        gl.uniform4f(
          this.uniform("uMaterialEmissive", true),
          emissiveColor[0],
          emissiveColor[1],
          emissiveColor[2],
          emissiveColor[3],
        );
        gl.bindVertexArray(geometry.vao);
        gl.drawElements(gl.TRIANGLES, geometry.indexCount, gl.UNSIGNED_SHORT, 0);
      } else if (legacyPrepared) {
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, legacyPrepared.vertices, gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, legacyPrepared.vertexCount);
      }
    }
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (directCompose) {
      // 场景留在 GPU 纹理里；CPU Surface 只保存 releaseTarget 之后的 2D 叠加层。
      target.pixels.fill(0);
      const surface = target.surface;
      if (surface) {
        surface.overlay = true;
        this.overlaySurfaces.set(target.pixels, surface);
      }
      this.surfaceFrames.set(target.pixels, {
        texture: colorTexture,
        width,
        height,
      });
      return true;
    }

    // 读回整帧到核心 Surface（rgba8 / top-down 行序）。
    const bytes = width * height * 4;
    if (this.readback.length !== bytes) this.readback = new Uint8Array(bytes);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.readback);
    target.pixels.set(this.readback);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  getCompositedFrame(pixels: Uint8ClampedArray): GpuTextureFrame | null {
    if (this.disposed || this.failed || !this.sharedGl) return null;
    const frame = this.surfaceFrames.get(pixels);
    if (!frame) return null;
    return {
      gl: this.sharedGl,
      texture: frame.texture,
      width: frame.width,
      height: frame.height,
    };
  }

  getStats(): M3gBackendStats {
    return {
      fastDraws: this.fastDraws,
      legacyDraws: this.legacyDraws,
      geometryCacheSize: this.allGeometry.size,
    };
  }

  transferGpuFrame(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: Surface,
  ): void {
    if (this.disposed) return;
    const frame = this.surfaceFrames.get(sourcePixels);
    if (frame) {
      this.surfaceFrames.set(targetPixels, frame);
      const sourceSurface = this.overlaySurfaces.get(sourcePixels);
      if (sourceSurface) {
        sourceSurface.overlay = false;
        this.overlaySurfaces.delete(sourcePixels);
      }
      if (targetSurface) {
        this.clearOverlayFor(targetPixels);
        targetSurface.overlay = true;
        this.overlaySurfaces.set(targetPixels, targetSurface);
      }
      return;
    }
    this.surfaceFrames.delete(targetPixels);
    this.clearOverlayFor(targetPixels);
    this.clearOverlayFor(sourcePixels);
  }

  invalidateGpuFrame(pixels: Uint8ClampedArray): void {
    this.surfaceFrames.delete(pixels);
    this.clearOverlayFor(pixels);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.contextTarget?.removeEventListener("webglcontextlost", this.onContextLost);
    this.clearOverlayFlags();
    this.deleteTarget();
    for (const geometry of this.allGeometry) {
      gl.deleteVertexArray(geometry.vao);
      gl.deleteBuffer(geometry.vbo);
      gl.deleteBuffer(geometry.ibo);
    }
    this.allGeometry.clear();
    for (const entry of this.textureCache.values()) gl.deleteTexture(entry.texture);
    this.textureCache.clear();
    gl.deleteTexture(this.dummyTexture);
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
    gl.deleteProgram(this.fastProgram);
    if (this.ownedCanvas) {
      this.ownedCanvas.width = 0;
      this.ownedCanvas.height = 0;
    }
  }
}

/** 可在运行时替换底层实现的后端槽，让已安装 M3G 的会话跟随渲染器设置切换。 */
export interface WebM3gBackendSlot extends WebM3gRenderBackend {
  readonly kind: string;
  readonly active: WebM3gRenderBackend | null;
  set(backend: WebM3gRenderBackend | null): void;
  getStats(): M3gBackendStats | null;
}

export function createM3gBackendSlot(): WebM3gBackendSlot {
  let current: WebM3gRenderBackend | null = null;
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
 * 按渲染器设置把 M3G 后端同步到槽里。
 *
 * Canvas2D 默认不创建 GPU 后端；用户切到任一 WebGL 渲染器后按 `?m3g=` 启动，
 * 已装有槽的后端会话无需重建运行时就立即生效。
 */
export function syncM3gBackend(
  slot: WebM3gBackendSlot,
  rendererMode: RendererMode,
  presenter: FramePresenter | null,
): void {
  if (rendererMode === "canvas2d") {
    slot.set(null);
    return;
  }
  const preference = readM3gBackendPreference();
  if (preference === "software") {
    slot.set(null);
    return;
  }
  const sharedGl = presenter?.webgl2Context;
  slot.set(
    createM3gWebGlBackend(preference, sharedGl ? { gl: sharedGl } : undefined),
  );
}

/**
 * 创建可选的 M3G WebGL2 后端；不可用或显式关闭（`?m3g=software`）返回 null。
 */
export function createM3gWebGlBackend(
  preference: M3gBackendPreference = "auto",
  shared?: SharedM3gWebGl,
): WebM3gRenderBackend | null {
  if (preference === "software") return null;
  let ownedCanvas: HTMLCanvasElement | null = null;
  let gl: WebGL2RenderingContext | null = shared?.gl ?? null;
  if (!gl) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    const attributes: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    };
    gl = canvas.getContext("webgl2", attributes) as WebGL2RenderingContext | null;
    if (!gl) return null;
    ownedCanvas = canvas;
  }
  try {
    if (preference === "auto") {
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
      if (/swiftshader|llvmpipe|software/i.test(renderer)) {
        // 共享上下文属于宿主呈现器，不能在这里丢掉它。
        if (ownedCanvas) gl.getExtension("WEBGL_lose_context")?.loseContext();
        return null;
      }
    }
    const program = createGlProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, "M3G WebGL");
    return new WebGlM3gBackend(
      ownedCanvas,
      shared ? gl : null,
      gl,
      program,
    );
  } catch (error) {
    console.warn("[m3g] 无法初始化 WebGL2 后端，使用软件光栅器", error);
    return null;
  }
}
