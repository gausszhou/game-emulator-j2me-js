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

/** fast 顶点着色器的 uniform 向量需求（按 WebGL1 下限 128 校验）。 */
const M3G_FAST_VERTEX_UNIFORM_VECTORS = 71;
/** 片元着色器打包后的 uniform 向量需求（WebGL1 下限为 16）。 */
const M3G_FRAGMENT_UNIFORM_VECTORS = 15;

/** 片元 shader 懒编译变体上限；超过后回退通用 uniform 分支程序。 */
const M3G_SHADER_VARIANT_LIMIT = 32;

const BASE_ATTRIB_BINDINGS: readonly GlAttribBinding[] = [
  { location: 0, name: "aClip" },
  { location: 1, name: "aColor" },
  { location: 2, name: "aUv0" },
  { location: 3, name: "aUv1" },
];

const TRANSFORM_ATTRIB_BINDINGS: readonly GlAttribBinding[] = [
  { location: 0, name: "aPosition" },
  { location: 1, name: "aNormal" },
  { location: 2, name: "aColor" },
  { location: 3, name: "aUv0" },
  { location: 4, name: "aUv1" },
];

function baseVertexShaderSource(webgl2: boolean): string {
  return `${webgl2 ? "#version 300 es\n" : ""}${attributeDecl(webgl2, 0, "vec4", "aClip")}
${attributeDecl(webgl2, 1, "vec4", "aColor")}
${attributeDecl(webgl2, 2, "vec2", "aUv0")}
${attributeDecl(webgl2, 3, "vec2", "aUv1")}
uniform vec4 uViewport;
uniform vec2 uTargetSize;
uniform vec2 uDepth;
${varyingDecl(webgl2, "vec4", "vColor")}
${varyingDecl(webgl2, "vec2", "vUv0")}
${varyingDecl(webgl2, "vec2", "vUv1")}
${varyingDecl(webgl2, "float", "vDistance")}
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
}

/**
 * 片元 shader 的 uniform 打包为 WebGL1 最低 16 个 fragment uniform 向量以内：
 * uTexMeta0/1 含 (hasTex, blend, format)，uTexColor0/1 含 RGB 混合色，
 * uAlphaParams 含 (alphaFactor, alphaThreshold)，uFogParams 含
 * (fogMode, near, far, density)。总计 samplers 2 + vec4×4 + mat3×2 + vec3 + vec2 = 15。
 */
interface FragmentShaderVariant {
  readonly tex0: { readonly format: number; readonly blend: number } | null;
  readonly tex1: { readonly format: number; readonly blend: number } | null;
  /** 0=无雾 1=线性 2=指数。 */
  readonly fog: 0 | 1 | 2;
  readonly alphaTest: boolean;
}

function fragmentShaderSource(webgl2: boolean, variant?: FragmentShaderVariant): string {
  const header = webgl2
    ? "#version 300 es\nprecision highp float;"
    : GLSL1_FRAGMENT_PRECISION;
  const outputDecl = webgl2 ? "out vec4 outColor;" : "";
  const assignOutput = webgl2 ? "outColor = color;" : "gl_FragColor = color;";
  const sample = webgl2 ? "texture" : "texture2D";
  const textureFunctions = `
vec4 sampleTexture(sampler2D tex, vec2 uv, mat3 matrix, int format) {
  vec3 coord = matrix * vec3(uv, 1.0);
  vec2 st = abs(coord.z) > 1e-12 ? coord.xy / coord.z : coord.xy;
  vec4 p = ${sample}(tex, st);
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
}`;
  if (!variant) {
    return `${header}
${fragmentInputDecl(webgl2, "vec4", "vColor")}
${fragmentInputDecl(webgl2, "vec2", "vUv0")}
${fragmentInputDecl(webgl2, "vec2", "vUv1")}
${fragmentInputDecl(webgl2, "float", "vDistance")}
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform vec4 uTexMeta0;
uniform vec4 uTexMeta1;
uniform mat3 uTexMatrix0;
uniform mat3 uTexMatrix1;
uniform vec4 uTexColor0;
uniform vec4 uTexColor1;
uniform vec2 uAlphaParams;
uniform vec4 uFogParams;
uniform vec3 uFogColor;
${outputDecl}${textureFunctions}

void main() {
  vec4 color = vColor;
  if (uTexMeta0.x > 0.5) {
    int format0 = int(uTexMeta0.z + 0.5);
    int blend0 = int(uTexMeta0.y + 0.5);
    vec4 t = sampleTexture(uTex0, vUv0, uTexMatrix0, format0);
    color = combineTexture(color, t, format0, blend0, uTexColor0.rgb);
  }
  if (uTexMeta1.x > 0.5) {
    int format1 = int(uTexMeta1.z + 0.5);
    int blend1 = int(uTexMeta1.y + 0.5);
    vec4 t = sampleTexture(uTex1, vUv1, uTexMatrix1, format1);
    color = combineTexture(color, t, format1, blend1, uTexColor1.rgb);
  }
  int fogMode = int(uFogParams.x + 0.5);
  if (fogMode != 0 && vDistance > 1e-12) {
    float fogFactor;
    if (fogMode == 1) {
      fogFactor = clamp(
        (uFogParams.z - vDistance) / max(1e-9, uFogParams.z - uFogParams.y),
        0.0,
        1.0
      );
    } else {
      fogFactor = exp(-uFogParams.w * vDistance);
    }
    color.rgb = color.rgb * fogFactor + uFogColor * (1.0 - fogFactor);
  }
  color.a *= uAlphaParams.x;
  if (uAlphaParams.y > 0.0 && color.a < uAlphaParams.y) discard;
  ${assignOutput}
}`;
  }
  const tex0 = variant.tex0;
  const tex1 = variant.tex1;
  const declarations: string[] = [
    fragmentInputDecl(webgl2, "vec4", "vColor"),
    fragmentInputDecl(webgl2, "vec2", "vUv0"),
    fragmentInputDecl(webgl2, "vec2", "vUv1"),
    fragmentInputDecl(webgl2, "float", "vDistance"),
  ];
  if (tex0) {
    declarations.push("uniform sampler2D uTex0;");
    declarations.push("uniform mat3 uTexMatrix0;");
    declarations.push("uniform vec4 uTexColor0;");
  }
  if (tex1) {
    declarations.push("uniform sampler2D uTex1;");
    declarations.push("uniform mat3 uTexMatrix1;");
    declarations.push("uniform vec4 uTexColor1;");
  }
  declarations.push("uniform vec2 uAlphaParams;");
  if (variant.fog !== 0) {
    declarations.push("uniform vec4 uFogParams;");
    declarations.push("uniform vec3 uFogColor;");
  }
  const lines: string[] = [
    header,
    ...declarations,
    outputDecl,
    textureFunctions,
    "",
    "void main() {",
    "  vec4 color = vColor;",
  ];
  if (tex0) {
    lines.push(
      `  vec4 t0 = sampleTexture(uTex0, vUv0, uTexMatrix0, ${tex0.format});`,
      `  color = combineTexture(color, t0, ${tex0.format}, ${tex0.blend}, uTexColor0.rgb);`,
    );
  }
  if (tex1) {
    lines.push(
      `  vec4 t1 = sampleTexture(uTex1, vUv1, uTexMatrix1, ${tex1.format});`,
      `  color = combineTexture(color, t1, ${tex1.format}, ${tex1.blend}, uTexColor1.rgb);`,
    );
  }
  if (variant.fog === 1) {
    lines.push(
      "  if (vDistance > 1e-12) {",
      "    float fogFactor = clamp(",
      "      (uFogParams.z - vDistance) / max(1e-9, uFogParams.z - uFogParams.y),",
      "      0.0,",
      "      1.0",
      "    );",
      "    color.rgb = color.rgb * fogFactor + uFogColor * (1.0 - fogFactor);",
      "  }",
    );
  } else if (variant.fog === 2) {
    lines.push(
      "  if (vDistance > 1e-12) {",
      "    float fogFactor = exp(-uFogParams.w * vDistance);",
      "    color.rgb = color.rgb * fogFactor + uFogColor * (1.0 - fogFactor);",
      "  }",
    );
  }
  lines.push("  color.a *= uAlphaParams.x;");
  if (variant.alphaTest) {
    lines.push("  if (uAlphaParams.y > 0.0 && color.a < uAlphaParams.y) discard;");
  }
  lines.push(`  ${assignOutput}`, "}");
  return lines.join("\n");
}

/**
 * GPU 顶点路径：本地坐标、法线、颜色与纹理坐标直接来自缓存的静态 VBO，
 * 由顶点着色器完成模型/视图/投影变换与 M3G 光照，避免每帧 CPU 逐顶点准备。
 */
function transformVertexShaderSource(webgl2: boolean): string {
  return `${webgl2 ? "#version 300 es\n" : ""}${attributeDecl(webgl2, 0, "vec3", "aPosition")}
${attributeDecl(webgl2, 1, "vec3", "aNormal")}
${attributeDecl(webgl2, 2, "vec4", "aColor")}
${attributeDecl(webgl2, 3, "vec2", "aUv0")}
${attributeDecl(webgl2, 4, "vec2", "aUv1")}
uniform mat4 uViewProjection;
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
${varyingDecl(webgl2, "vec4", "vColor")}
${varyingDecl(webgl2, "vec2", "vUv0")}
${varyingDecl(webgl2, "vec2", "vUv1")}
${varyingDecl(webgl2, "float", "vDistance")}
void main() {
  vec4 world = uModelMatrix * vec4(aPosition, 1.0);
  vec4 clip = uViewProjection * world;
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
    // GLSL ES 1.00 要求循环上界为常量：固定 8 次，按 uLightCount 在循环体内裁剪。
    for (int i = 0; i < 8; i++) {
      if (i < uLightCount) {
        int type = uLightType[i];
        vec3 direction = vec3(0.0);
        float attenuation = 0.0;
        if (type == 0) {
          direction = uLightDir[i];
          attenuation = 1.0;
        } else {
          vec3 dv = uLightPos[i] - world.xyz;
          float dist = length(dv);
          if (dist >= 1e-9) {
            direction = dv / dist;
            float denom =
              uLightAtten[i].x + uLightAtten[i].y * dist + uLightAtten[i].z * dist * dist;
            attenuation = denom > 1e-9 ? 1.0 / denom : 0.0;
            if (type == 2 && attenuation > 0.0) {
              float cosAngle = max(0.0, -dot(direction, uLightDir[i]));
              if (cosAngle < uLightSpot[i].x) {
                attenuation = 0.0;
              } else if (uLightSpot[i].y > 0.0) {
                attenuation *= pow(cosAngle, uLightSpot[i].y);
              }
            }
          }
        }
        if (attenuation > 0.0) {
          float lambert = max(0.0, dot(normal, direction));
          if (lambert > 0.0) {
            lit += base.rgb * uLightColor[i] * (attenuation * lambert);
          }
        }
      }
    }
    rgb = clamp(lit, 0.0, 1.0);
  }
  vColor = vec4(rgb, base.a);
  vUv0 = aUv0;
  vUv1 = aUv1;
  vDistance = w;
}`;
}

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
  readonly readPixelsCalls: number;
  readonly readPixelsBytes: number;
  readonly textureUploads: number;
  readonly textureUploadBytes: number;
}

export interface SharedM3gWebGl {
  readonly gl: AnyGl;
  readonly webgl2?: boolean;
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
  readonly vao: GlVertexArrayHandle | null;
  readonly vbo: WebGLBuffer;
  readonly ibo: WebGLBuffer;
  vertexCount: number;
  indexCount: number;
  signature: GeometrySignature;
}

/** 可选的 M3G WebGL1 / WebGL2 光栅化后端。 */
class WebGlM3gBackend implements WebM3gRenderBackend {
  readonly kind: string;
  private readonly ownedCanvas: HTMLCanvasElement | null;
  private readonly sharedGl: AnyGl | null;
  private readonly gl: AnyGl;
  private readonly caps: GlCapabilities;
  private fastSupported: boolean;
  private readonly contextTarget: EventTarget | null;
  private readonly onContextLost: (event: Event) => void;
  private readonly surfaceFrames = new Map<Uint8ClampedArray, SurfaceGpuFrame>();
  /** 处于透明叠加层状态的画面：GPU 场景在其下，CPU 像素记录 2D 覆盖度。 */
  private readonly overlaySurfaces = new Map<Uint8ClampedArray, Surface>();
  private readonly program: WebGLProgram;
  private readonly fastProgram: WebGLProgram | null;
  private readonly vao: GlVertexArrayHandle | null;
  private readonly vbo: WebGLBuffer;
  private readonly dummyTexture: WebGLTexture;
  private readonly textureCache = new Map<object, TextureCacheEntry>();
  private readonly uniformLocations = new WeakMap<
    WebGLProgram,
    Map<string, WebGLUniformLocation | null>
  >();
  private readonly uniformValues = new WeakMap<
    WebGLProgram,
    Map<string, number | Float32Array | Int32Array>
  >();
  private readonly geometryCache = new WeakMap<object, Map<object, CachedGeometry>>();
  private readonly allGeometry = new Set<CachedGeometry>();
  private readonly matrixScratch = new Float32Array(16);
  private readonly matrix3Scratch = new Float32Array(9);
  private readonly viewProjectionScratch = new Float32Array(16);
  private readonly textureUnitsScratch: TextureUnitInfo[] = [];
  private readonly variantPrograms = new Map<number, WebGLProgram>();
  private variantsDisabled = false;
  private legacyVboCapacity = 0;
  /** 当前帧内共享上下文的纹理单元/绑定缓存；每帧开头复位，避免被呈现器覆盖后失效。 */
  private activeTextureUnit: number | null = null;
  private readonly boundTextureByUnit: [WebGLTexture | null, WebGLTexture | null] = [null, null];

  private framebuffer: WebGLFramebuffer | null = null;
  private colorTexture: WebGLTexture | null = null;
  private depthBuffer: WebGLRenderbuffer | null = null;
  private targetWidth = 0;
  private targetHeight = 0;
  private readback = new Uint8Array(0);
  private maxTextureSize = 0;
  private fastDraws = 0;
  private legacyDraws = 0;
  private readPixelsCalls = 0;
  private readPixelsBytes = 0;
  private textureUploads = 0;
  private textureUploadBytes = 0;
  private disposed = false;
  private failed = false;

  constructor(
    ownedCanvas: HTMLCanvasElement | null,
    sharedGl: AnyGl | null,
    gl: AnyGl,
    caps: GlCapabilities,
  ) {
    this.ownedCanvas = ownedCanvas;
    this.sharedGl = sharedGl;
    this.gl = gl;
    this.caps = caps;
    this.kind = caps.webgl2 ? "webgl2" : "webgl";
    const maxFragmentUniforms = caps.maxFragmentUniformVectors();
    if (maxFragmentUniforms < M3G_FRAGMENT_UNIFORM_VECTORS) {
      throw new Error(
        `M3G WebGL 片元 uniform 上限不足：${maxFragmentUniforms} < ${M3G_FRAGMENT_UNIFORM_VECTORS}`,
      );
    }
    this.fastSupported = caps.maxVertexUniformVectors() >= M3G_FAST_VERTEX_UNIFORM_VECTORS;
    const webgl2 = caps.webgl2;
    this.program = createGlProgram(
      gl,
      baseVertexShaderSource(webgl2),
      fragmentShaderSource(webgl2),
      "M3G WebGL",
      BASE_ATTRIB_BINDINGS,
    );
    // fast 程序单独失败时退回 legacy（CPU 预变换）路径，不能让整个 GPU 后端失效。
    let fastProgram: WebGLProgram | null = null;
    if (this.fastSupported) {
      try {
        fastProgram = createGlProgram(
          gl,
          transformVertexShaderSource(webgl2),
          fragmentShaderSource(webgl2),
          "M3G WebGL fast",
          TRANSFORM_ATTRIB_BINDINGS,
        );
      } catch (error) {
        this.fastSupported = false;
        console.warn("[m3g] fast 顶点着色器不可用，回落 legacy 顶点路径", error);
      }
    }
    this.fastProgram = fastProgram;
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
    const vao = caps.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vbo) throw new Error("M3G WebGL 创建 VBO 失败");
    this.vao = vao;
    this.vbo = vbo;
    if (vao) {
      caps.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      this.configureLegacyAttributes();
      caps.bindVertexArray(null);
    }

    const dummy = gl.createTexture();
    if (!dummy) throw new Error("M3G WebGL 创建占位纹理失败");
    this.dummyTexture = dummy;
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      caps.colorInternalFormat,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(4),
    );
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

  private configureLegacyAttributes(): void {
    const gl = this.gl;
    const stride = 12 * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 40);
  }

  private configureGeometryAttributes(): void {
    const gl = this.gl;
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
  }

  private uniform(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let locations = this.uniformLocations.get(program);
    if (!locations) {
      locations = new Map();
      this.uniformLocations.set(program, locations);
    }
    if (!locations.has(name)) {
      locations.set(name, this.gl.getUniformLocation(program, name));
    }
    return locations.get(name) ?? null;
  }

  private uniformValueMap(
    program: WebGLProgram,
  ): Map<string, number | Float32Array | Int32Array> {
    let values = this.uniformValues.get(program);
    if (!values) {
      values = new Map();
      this.uniformValues.set(program, values);
    }
    return values;
  }

  private setUniform1i(program: WebGLProgram, name: string, value: number): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const values = this.uniformValueMap(program);
    if (values.get(name) === value) return;
    values.set(name, value);
    this.gl.uniform1i(location, value);
  }

  private setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const values = this.uniformValueMap(program);
    const cached = values.get(name);
    if (
      cached instanceof Float32Array &&
      cached.length === 2 &&
      cached[0] === x &&
      cached[1] === y
    ) {
      return;
    }
    let next: Float32Array;
    if (cached instanceof Float32Array && cached.length === 2) {
      next = cached;
    } else {
      next = new Float32Array(2);
      values.set(name, next);
    }
    next[0] = x;
    next[1] = y;
    this.gl.uniform2f(location, x, y);
  }

  private setUniform3f(
    program: WebGLProgram,
    name: string,
    x: number,
    y: number,
    z: number,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const values = this.uniformValueMap(program);
    const cached = values.get(name);
    if (
      cached instanceof Float32Array &&
      cached.length === 3 &&
      cached[0] === x &&
      cached[1] === y &&
      cached[2] === z
    ) {
      return;
    }
    let next: Float32Array;
    if (cached instanceof Float32Array && cached.length === 3) {
      next = cached;
    } else {
      next = new Float32Array(3);
      values.set(name, next);
    }
    next[0] = x;
    next[1] = y;
    next[2] = z;
    this.gl.uniform3f(location, x, y, z);
  }

  private setUniform4f(
    program: WebGLProgram,
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const values = this.uniformValueMap(program);
    const cached = values.get(name);
    if (
      cached instanceof Float32Array &&
      cached.length === 4 &&
      cached[0] === x &&
      cached[1] === y &&
      cached[2] === z &&
      cached[3] === w
    ) {
      return;
    }
    let next: Float32Array;
    if (cached instanceof Float32Array && cached.length === 4) {
      next = cached;
    } else {
      next = new Float32Array(4);
      values.set(name, next);
    }
    next[0] = x;
    next[1] = y;
    next[2] = z;
    next[3] = w;
    this.gl.uniform4f(location, x, y, z, w);
  }

  /** 按值比较并上传 float 向量；返回 true 表示确实调用了一次 GL。 */
  private changedFloatVector(
    program: WebGLProgram,
    name: string,
    input: ArrayLike<number>,
    length: number,
  ): boolean {
    const values = this.uniformValueMap(program);
    const cached = values.get(name);
    if (cached instanceof Float32Array && cached.length === length) {
      let same = true;
      for (let i = 0; i < length; i += 1) {
        if (cached[i] !== input[i]) {
          same = false;
          break;
        }
      }
      if (same) return false;
      for (let i = 0; i < length; i += 1) cached[i] = input[i]!;
      return true;
    }
    const next = new Float32Array(length);
    for (let i = 0; i < length; i += 1) next[i] = input[i]!;
    values.set(name, next);
    return true;
  }

  private setUniform3fv(
    program: WebGLProgram,
    name: string,
    values: ArrayLike<number>,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    if (!this.changedFloatVector(program, name, values, values.length)) return;
    this.gl.uniform3fv(location, values as Float32List);
  }

  private setUniform2fv(
    program: WebGLProgram,
    name: string,
    values: ArrayLike<number>,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    if (!this.changedFloatVector(program, name, values, values.length)) return;
    this.gl.uniform2fv(location, values as Float32List);
  }

  private setUniform1iv(
    program: WebGLProgram,
    name: string,
    values: Int32Array,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const cache = this.uniformValueMap(program);
    const cached = cache.get(name);
    if (cached instanceof Int32Array && cached.length === values.length) {
      let same = true;
      for (let i = 0; i < values.length; i += 1) {
        if (cached[i] !== values[i]) {
          same = false;
          break;
        }
      }
      if (same) return;
      cached.set(values);
    } else {
      cache.set(name, new Int32Array(values));
    }
    this.gl.uniform1iv(location, values);
  }

  /** 上传行主序 Mat4 到 GLSL 列主序 uniform mat4（按值去重）。 */
  private uploadMatrix(program: WebGLProgram, name: string, m: ArrayLike<number>): void {
    const location = this.uniform(program, name);
    if (location === null) return;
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
    if (!this.changedFloatVector(program, name, a, 16)) return;
    this.gl.uniformMatrix4fv(location, false, a);
  }

  private uploadTextureMatrix(
    program: WebGLProgram,
    name: string,
    m: ArrayLike<number>,
  ): void {
    const location = this.uniform(program, name);
    if (location === null) return;
    const a = this.matrix3Scratch;
    a[0] = m[0] ?? 0;
    a[1] = m[4] ?? 0;
    a[2] = m[12] ?? 0;
    a[3] = m[1] ?? 0;
    a[4] = m[5] ?? 0;
    a[5] = m[13] ?? 0;
    a[6] = m[3] ?? 0;
    a[7] = m[7] ?? 0;
    a[8] = m[15] ?? 0;
    if (!this.changedFloatVector(program, name, a, 9)) return;
    this.gl.uniformMatrix3fv(location, false, a);
  }

  private computeViewProjection(view: M3gRenderView): Float32Array {
    const out = this.viewProjectionScratch;
    const a = view.projection;
    const b = view.viewMatrix;
    const a0 = a[0] ?? 0;
    const a1 = a[1] ?? 0;
    const a2 = a[2] ?? 0;
    const a3 = a[3] ?? 0;
    const a4 = a[4] ?? 0;
    const a5 = a[5] ?? 0;
    const a6 = a[6] ?? 0;
    const a7 = a[7] ?? 0;
    const a8 = a[8] ?? 0;
    const a9 = a[9] ?? 0;
    const a10 = a[10] ?? 0;
    const a11 = a[11] ?? 0;
    const a12 = a[12] ?? 0;
    const a13 = a[13] ?? 0;
    const a14 = a[14] ?? 0;
    const a15 = a[15] ?? 0;
    const b0 = b[0] ?? 0;
    const b1 = b[1] ?? 0;
    const b2 = b[2] ?? 0;
    const b3 = b[3] ?? 0;
    const b4 = b[4] ?? 0;
    const b5 = b[5] ?? 0;
    const b6 = b[6] ?? 0;
    const b7 = b[7] ?? 0;
    const b8 = b[8] ?? 0;
    const b9 = b[9] ?? 0;
    const b10 = b[10] ?? 0;
    const b11 = b[11] ?? 0;
    const b12 = b[12] ?? 0;
    const b13 = b[13] ?? 0;
    const b14 = b[14] ?? 0;
    const b15 = b[15] ?? 0;
    // 行主序 row-major：out = a * b，平移在每行第 4 列。
    out[0] = a0 * b0 + a1 * b4 + a2 * b8 + a3 * b12;
    out[1] = a0 * b1 + a1 * b5 + a2 * b9 + a3 * b13;
    out[2] = a0 * b2 + a1 * b6 + a2 * b10 + a3 * b14;
    out[3] = a0 * b3 + a1 * b7 + a2 * b11 + a3 * b15;
    out[4] = a4 * b0 + a5 * b4 + a6 * b8 + a7 * b12;
    out[5] = a4 * b1 + a5 * b5 + a6 * b9 + a7 * b13;
    out[6] = a4 * b2 + a5 * b6 + a6 * b10 + a7 * b14;
    out[7] = a4 * b3 + a5 * b7 + a6 * b11 + a7 * b15;
    out[8] = a8 * b0 + a9 * b4 + a10 * b8 + a11 * b12;
    out[9] = a8 * b1 + a9 * b5 + a10 * b9 + a11 * b13;
    out[10] = a8 * b2 + a9 * b6 + a10 * b10 + a11 * b14;
    out[11] = a8 * b3 + a9 * b7 + a10 * b11 + a11 * b15;
    out[12] = a12 * b0 + a13 * b4 + a14 * b8 + a15 * b12;
    out[13] = a12 * b1 + a13 * b5 + a14 * b9 + a15 * b13;
    out[14] = a12 * b2 + a13 * b6 + a14 * b10 + a15 * b14;
    out[15] = a12 * b3 + a13 * b7 + a14 * b11 + a15 * b15;
    return out;
  }

  private bindTextureUnit(unit: 0 | 1, texture: WebGLTexture): void {
    const gl = this.gl;
    if (this.activeTextureUnit !== unit) {
      gl.activeTexture(unit === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
      this.activeTextureUnit = unit;
    }
    if (this.boundTextureByUnit[unit] !== texture) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      this.boundTextureByUnit[unit] = texture;
    }
  }

  private resetFrameStateCaches(): void {
    this.activeTextureUnit = null;
    this.boundTextureByUnit[0] = null;
    this.boundTextureByUnit[1] = null;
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(
      gl.RENDERBUFFER,
      this.caps.depthRenderbufferFormat,
      width,
      height,
    );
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
    for (const surface of this.overlaySurfaces.values()) {
      surface.overlay = false;
      surface.overlayEmpty = true;
    }
    this.overlaySurfaces.clear();
  }

  private clearOverlayFor(pixels: Uint8ClampedArray): void {
    const surface = this.overlaySurfaces.get(pixels);
    if (!surface) return;
    surface.overlay = false;
    surface.overlayEmpty = true;
    this.overlaySurfaces.delete(pixels);
  }

  private uploadTexture(
    image: {
      pixels: Uint8ClampedArray;
      width: number;
      height: number;
      revision: number;
    },
    unit: 0 | 1,
  ): TextureCacheEntry {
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
      this.bindTextureUnit(unit, entry.texture);
      const view = new Uint8Array(image.pixels.buffer, image.pixels.byteOffset, image.pixels.byteLength);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        this.caps.colorInternalFormat,
        image.width,
        image.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        view,
      );
      this.textureUploads += 1;
      this.textureUploadBytes += image.width * image.height * 4;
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
      const vao = this.caps.createVertexArray();
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      if (!vbo || !ibo) {
        this.caps.deleteVertexArray(vao);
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
    this.caps.bindVertexArray(cached.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cached.vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      geometry.vertices,
      reuse ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW,
    );
    this.configureGeometryAttributes();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cached.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    this.caps.bindVertexArray(null);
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

  private uploadLightingUniforms(
    program: WebGLProgram,
    lighting: M3gBackendLightingData | null,
  ): void {
    const count = lighting?.count ?? 0;
    this.setUniform1i(program, "uLightCount", count > 8 ? 0 : count);
    this.setUniform3f(
      program,
      "uSceneAmbient",
      lighting?.ambient[0] ?? 0,
      lighting?.ambient[1] ?? 0,
      lighting?.ambient[2] ?? 0,
    );
    if (!lighting || lighting.count === 0 || lighting.count > 8) return;
    this.setUniform1iv(program, "uLightType[0]", lighting.types);
    this.setUniform3fv(program, "uLightColor[0]", lighting.colors);
    this.setUniform3fv(program, "uLightPos[0]", lighting.positions);
    this.setUniform3fv(program, "uLightDir[0]", lighting.directions);
    this.setUniform3fv(program, "uLightAtten[0]", lighting.attenuations);
    this.setUniform2fv(program, "uLightSpot[0]", lighting.spots);
  }

  private setRgbaUniform(program: WebGLProgram, name: string, argb: number): void {
    this.setUniform4f(
      program,
      name,
      ((argb >>> 16) & 0xff) / 255,
      ((argb >>> 8) & 0xff) / 255,
      (argb & 0xff) / 255,
      ((argb >>> 24) & 0xff) / 255,
    );
  }

  /**
   * 按当前 draw 的纹理格式/混合、雾与 alpha test 选择高频片元 shader 变体；
   * 变体懒编译并缓存，超限或编译失败时回退通用程序。
   */
  private programForDraw(
    isFast: boolean,
    appearance: M3gDrawCall["appearance"] | undefined,
    textures: readonly TextureUnitInfo[],
  ): WebGLProgram {
    const fallback = isFast && this.fastProgram ? this.fastProgram : this.program;
    if (this.variantsDisabled) return fallback;
    const t0 = textures[0] ?? null;
    const t1 = textures[1] ?? null;
    const alphaTest = (appearance?.compositingMode?.alphaThreshold ?? 0) > 0;
    const fogValue = appearance?.fog;
    const fog: 0 | 1 | 2 = fogValue ? (fogValue.mode === 81 ? 1 : 2) : 0;
    const tex0Code = t0 ? ((t0.format & 0xff) << 4) | (t0.blend & 0xf) : 0;
    const tex1Code = t1 ? ((t1.format & 0xff) << 4) | (t1.blend & 0xf) : 0;
    const key =
      (((isFast ? 1 : 0) * 65536 + tex0Code) * 65536 + tex1Code) * 8 +
      fog * 2 +
      (alphaTest ? 1 : 0);
    const existing = this.variantPrograms.get(key);
    if (existing) return existing;
    if (this.variantPrograms.size >= M3G_SHADER_VARIANT_LIMIT) return fallback;
    const spec: FragmentShaderVariant = {
      tex0: t0 ? { format: t0.format, blend: t0.blend } : null,
      tex1: t1 ? { format: t1.format, blend: t1.blend } : null,
      fog,
      alphaTest,
    };
    try {
      const program = createGlProgram(
        this.gl,
        isFast
          ? transformVertexShaderSource(this.caps.webgl2)
          : baseVertexShaderSource(this.caps.webgl2),
        fragmentShaderSource(this.caps.webgl2, spec),
        "M3G WebGL variant",
        isFast ? TRANSFORM_ATTRIB_BINDINGS : BASE_ATTRIB_BINDINGS,
      );
      this.variantPrograms.set(key, program);
      return program;
    } catch (error) {
      this.variantsDisabled = true;
      console.warn("[m3g] shader 变体编译失败，回退通用片元程序", error);
      return fallback;
    }
  }

  renderFrame(frame: M3gRenderFrame): boolean {
    if (this.disposed || this.failed) return false;
    try {
      return this.renderFrameInternal(frame);
    } catch (error) {
      this.failed = true;
      console.warn("[m3g] WebGL 后端失败，后续回落软件光栅器", error);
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
    this.resetFrameStateCaches();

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
      this.bindTextureUnit(0, colorTexture);
      const targetView = new Uint8Array(
        target.pixels.buffer,
        target.pixels.byteOffset,
        target.pixels.byteLength,
      );
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, targetView);
      this.textureUploads += 1;
      this.textureUploadBytes += width * height * 4;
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

    const lightingData = prepareM3gBackendLighting(view.lighting);
    const viewProjection = this.computeViewProjection(view);
    const setupFrameUniforms = (program: WebGLProgram, fast: boolean): void => {
      gl.useProgram(program);
      this.setUniform4f(program, "uViewport", vp.x, vp.y, vp.width, vp.height);
      this.setUniform2f(program, "uTargetSize", width, height);
      this.setUniform2f(program, "uDepth", view.depthNear, view.depthFar);
      this.setUniform1i(program, "uTex0", 0);
      this.setUniform1i(program, "uTex1", 1);
      if (fast) {
        this.uploadMatrix(program, "uViewProjection", viewProjection);
        this.setUniform1i(program, "uHasLighting", lightingData ? 1 : 0);
        this.uploadLightingUniforms(program, lightingData);
      }
    };
    // 程序按需在首次使用时设置帧级 uniform；shader 变体只在被选中时初始化。
    const framePrograms = new Set<WebGLProgram>();
    let activeProgram: WebGLProgram | null = null;

    for (const draw of frame.draws) {
      const appearance = draw.appearance;
      const polygon = appearance?.polygonMode;
      const vertices = draw.vertices;
      const triangles = draw.triangles;
      const flatShading = (polygon?.shading ?? 165) === 164;
      const fastEligible =
        this.fastSupported &&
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
        textures = prepareM3gBackendTextures(draw, this.textureUnitsScratch);
      } else {
        legacyPrepared = prepareM3gBackendDraw(view, draw);
        if (legacyPrepared.vertexCount === 0) continue;
        textures = legacyPrepared.textures;
      }
      const isFast = geometry !== null;
      if (isFast) this.fastDraws += 1;
      else this.legacyDraws += 1;
      const program = this.programForDraw(isFast, appearance, textures);
      if (!framePrograms.has(program)) {
        setupFrameUniforms(program, isFast);
        framePrograms.add(program);
        activeProgram = program;
      } else if (activeProgram !== program) {
        gl.useProgram(program);
        activeProgram = program;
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

      this.setUniform2f(
        program,
        "uAlphaParams",
        draw.alphaFactor,
        composite?.alphaThreshold ?? 0,
      );

      const fog = appearance?.fog;
      if (fog) {
        const fogMode = fog.mode === 81 ? 1 : 2;
        this.setUniform4f(
          program,
          "uFogParams",
          fogMode,
          fog.near,
          fog.far,
          fog.density,
        );
        this.setUniform3f(
          program,
          "uFogColor",
          ((fog.color >>> 16) & 0xff) / 255,
          ((fog.color >>> 8) & 0xff) / 255,
          (fog.color & 0xff) / 255,
        );
      } else {
        this.setUniform4f(program, "uFogParams", 0, 0, 0, 0);
      }

      for (let unit = 0; unit < 2; unit += 1) {
        const info = textures[unit];
        const metaName = unit === 0 ? "uTexMeta0" : "uTexMeta1";
        const textureUnit: 0 | 1 = unit === 0 ? 0 : 1;
        if (!info) {
          this.setUniform4f(program, metaName, 0, 0, 0, 0);
          this.bindTextureUnit(textureUnit, this.dummyTexture);
          continue;
        }
        this.setUniform4f(program, metaName, 1, info.blend, info.format, 0);
        const entry = this.uploadTexture(info.image, textureUnit);
        this.bindTextureUnit(textureUnit, entry.texture);
        const state = info.state;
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
        this.uploadTextureMatrix(
          program,
          unit === 0 ? "uTexMatrix0" : "uTexMatrix1",
          info.matrix,
        );
        this.setUniform4f(
          program,
          unit === 0 ? "uTexColor0" : "uTexColor1",
          info.blendR,
          info.blendG,
          info.blendB,
          0,
        );
      }

      if (isFast && geometry) {
        const material = appearance.material;
        const hasColors = vertices.colors !== null;
        const tracking = material ? material.vertexColorTracking && hasColors : false;
        let colorMode: number;
        if (hasColors) colorMode = !material || tracking ? 0 : 1;
        else colorMode = material && !tracking ? 1 : 2;
        this.uploadMatrix(program, "uModelMatrix", draw.modelMatrix);
        this.setUniform1i(program, "uColorMode", colorMode);
        this.setRgbaUniform(
          program,
          "uMaterialDiffuse",
          material ? material.diffuse : 0,
        );
        this.setRgbaUniform(program, "uDefaultColor", vertices.defaultColor);
        this.setRgbaUniform(
          program,
          "uMaterialAmbient",
          material ? material.ambient : 0,
        );
        this.setRgbaUniform(
          program,
          "uMaterialEmissive",
          material ? material.emissive : 0,
        );
        if (geometry.vao) {
          this.caps.bindVertexArray(geometry.vao);
        } else {
          gl.bindBuffer(gl.ARRAY_BUFFER, geometry.vbo);
          this.configureGeometryAttributes();
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geometry.ibo);
        }
        gl.drawElements(gl.TRIANGLES, geometry.indexCount, gl.UNSIGNED_SHORT, 0);
      } else if (legacyPrepared) {
        if (this.vao) this.caps.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        if (!this.vao) this.configureLegacyAttributes();
        const bytes = legacyPrepared.vertices.byteLength;
        if (bytes > this.legacyVboCapacity) {
          gl.bufferData(gl.ARRAY_BUFFER, legacyPrepared.vertices, gl.DYNAMIC_DRAW);
          this.legacyVboCapacity = bytes;
        } else {
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, legacyPrepared.vertices);
        }
        gl.drawArrays(gl.TRIANGLES, 0, legacyPrepared.vertexCount);
      }
    }
    this.caps.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (directCompose) {
      // 场景留在 GPU 纹理里；CPU Surface 只保存 releaseTarget 之后的 2D 叠加层。
      target.pixels.fill(0);
      const surface = target.surface;
      if (surface) {
        surface.overlay = true;
        surface.overlayEmpty = true;
        surface.overlayRevision += 1;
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
    this.readPixelsCalls += 1;
    this.readPixelsBytes += bytes;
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
      readPixelsCalls: this.readPixelsCalls,
      readPixelsBytes: this.readPixelsBytes,
      textureUploads: this.textureUploads,
      textureUploadBytes: this.textureUploadBytes,
    };
  }

  transferGpuFrame(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: Surface,
  ): void {
    if (this.disposed) return;
    const frame = this.surfaceFrames.get(sourcePixels);
    const sourceSurface = this.overlaySurfaces.get(sourcePixels);
    if (frame) {
      const overlayEmpty = sourceSurface ? sourceSurface.overlayEmpty : false;
      this.surfaceFrames.set(targetPixels, frame);
      if (sourceSurface) {
        sourceSurface.overlay = false;
        sourceSurface.overlayEmpty = true;
        this.overlaySurfaces.delete(sourcePixels);
      }
      if (targetSurface) {
        this.clearOverlayFor(targetPixels);
        targetSurface.overlay = true;
        targetSurface.overlayEmpty = overlayEmpty;
        targetSurface.overlayRevision += 1;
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
      this.caps.deleteVertexArray(geometry.vao);
      gl.deleteBuffer(geometry.vbo);
      gl.deleteBuffer(geometry.ibo);
    }
    this.allGeometry.clear();
    for (const entry of this.textureCache.values()) gl.deleteTexture(entry.texture);
    this.textureCache.clear();
    gl.deleteTexture(this.dummyTexture);
    gl.deleteBuffer(this.vbo);
    this.caps.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
    if (this.fastProgram) gl.deleteProgram(this.fastProgram);
    for (const program of this.variantPrograms.values()) gl.deleteProgram(program);
    this.variantPrograms.clear();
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
 * 已装有槽的后端会话无需重建运行时就立即生效。WebGL1/WebGL2 都共享呈现器
 * 上下文（WebGL1 使用 GLSL ES 1.00 变体）；呈现器没有共享 GL 时回落软件，
 * 不再隐藏创建独立 WebGL2 上下文。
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
  if (preference === "software" || !presenter?.gl) {
    slot.set(null);
    return;
  }
  slot.set(
    createM3gWebGlBackend(preference, {
      gl: presenter.gl,
      webgl2: presenter.webgl2 === true,
    }),
  );
}

/**
 * 创建可选的 M3G WebGL1/WebGL2 后端；不可用或显式关闭（`?m3g=software`）返回 null。
 * 传入 `shared` 时共享呈现器上下文（WebGL1 或 WebGL2），否则自建隐藏 WebGL2 上下文。
 */
export function createM3gWebGlBackend(
  preference: M3gBackendPreference = "auto",
  shared?: SharedM3gWebGl,
): WebM3gRenderBackend | null {
  if (preference === "software") return null;
  let ownedCanvas: HTMLCanvasElement | null = null;
  let gl: AnyGl | null = shared?.gl ?? null;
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
  const webgl2 = shared ? (shared.webgl2 ?? isWebGL2Context(gl)) : true;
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
    const caps = createGlCapabilities(gl, webgl2);
    return new WebGlM3gBackend(ownedCanvas, shared ? gl : null, gl, caps);
  } catch (error) {
    console.warn("[m3g] 无法初始化 WebGL 后端，使用软件光栅器", error);
    if (ownedCanvas) gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
}
