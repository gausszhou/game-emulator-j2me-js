import type { Runtime } from "@gausszhou/j2me-cldc";
import type { Surface } from "@gausszhou/j2me-pal";
import { matApply4, matMul, type Mat4 } from "./math.ts";
import {
  AppearanceState,
  CompositingModeState,
  Image2DState,
  IndexBufferState,
  MaterialState,
  PolygonModeState,
  Texture2DState,
  VertexArrayState,
  VertexBufferState,
  type BackgroundState,
} from "./state.ts";
import { throwJava } from "./native.ts";

/**
 * M3G 软件光栅器（ADR-0017 基线实现）。
 *
 * 全部渲染都写进 RGBA `Uint8ClampedArray` + 浮点 z-buffer；不依赖 DOM，
 * 因而 Node 与浏览器逐像素一致。M3G-2 覆盖静态三角形、透视校正、单/双纹理
 * 单元、材质基础颜色与基础混合；M3G-3 在此之上补光照/雾/蒙皮/精灵。
 */
export interface RenderTarget {
  readonly pixels: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly depth: Float32Array;
  readonly depthEnabled: boolean;
  /** 目标是宿主可直接合成的普通 Surface（非 Image2D）时可保留 GPU 纹理。 */
  readonly gpuComposable?: boolean;
  /** 目标对应的核心 Surface；GPU 直接合成时用于标记透明叠加层。 */
  readonly surface?: Surface;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RenderViewport {
  /** 完整视口（设备像素坐标）；投影映射与 NDC 转屏幕都以它为准。 */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 视口与目标裁剪矩形的交集（设备像素坐标）。 */
  readonly clipX: number;
  readonly clipY: number;
  readonly clipWidth: number;
  readonly clipHeight: number;
}

export interface DrawCall {
  readonly vertices: VertexBufferState;
  readonly triangles: IndexBufferState;
  readonly appearance: AppearanceState;
  /** 局部坐标 → 世界坐标。 */
  readonly modelMatrix: Mat4;
  /** 节点及其祖先的 alphaFactor 乘积。 */
  readonly alphaFactor: number;
  readonly layer: number;
  readonly blended: boolean;
  /** MorphingMesh 的目标顶点与权重；普通 Mesh 为 undefined。 */
  readonly morph?: { readonly targets: readonly VertexBufferState[]; readonly weights: readonly number[] };
  /** SkinnedMesh 的骨骼变形矩阵；普通 Mesh 为 undefined。 */
  readonly skin?: { readonly bindings: readonly SkinBinding[] };
}

/** 一根骨骼对一段顶点的变形：mesh 局部坐标 → mesh 局部坐标。 */
export interface SkinBinding {
  readonly firstVertex: number;
  readonly vertexCount: number;
  readonly weight: number;
  readonly deform: Mat4;
}

/** Sprite3D 的绘制调用：屏幕对齐的纹理矩形。 */
export interface SpriteDrawCall {
  readonly image: Image2DState;
  readonly appearance: AppearanceState | null;
  readonly crop: readonly [number, number, number, number];
  readonly scaled: boolean;
  readonly modelMatrix: Mat4;
  readonly alphaFactor: number;
  readonly layer: number;
  readonly blended: boolean;
}

/** 光照绑定（M3G-3 使用；M3G-2 传空数组）。 */
export interface LightBinding {
  readonly light: import("./state.ts").LightState;
  readonly worldTransform: Mat4;
}

export interface LightingContext {
  readonly lights: readonly LightBinding[];
  readonly ambientLight: [number, number, number];
  readonly cameraWorldMatrix: Mat4;
  readonly localCameraLighting: boolean;
}

export interface RenderView {
  readonly runtime: Runtime;
  readonly target: RenderTarget;
  readonly viewport: RenderViewport;
  readonly depthNear: number;
  readonly depthFar: number;
  /** 世界 → 相机（cameraToWorld 的逆矩阵）。 */
  readonly viewMatrix: Mat4;
  readonly projection: Mat4;
  readonly lighting?: LightingContext;
}

interface ClipVertex {
  x: number;
  y: number;
  z: number;
  w: number;
  r: number;
  g: number;
  b: number;
  a: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

interface ScreenVertex {
  x: number;
  y: number;
  depth: number;
  invW: number;
  r: number;
  g: number;
  b: number;
  a: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  // 预乘 invW 的插值量
  riw: number;
  giw: number;
  biw: number;
  aiw: number;
  u0iw: number;
  v0iw: number;
  u1iw: number;
  v1iw: number;
}

export interface TextureUnitInfo {
  readonly state: Texture2DState;
  readonly image: Image2DState;
  readonly matrix: Mat4;
  readonly identity: boolean;
  readonly affine: boolean;
  readonly pixels: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly repeatS: boolean;
  readonly repeatT: boolean;
  readonly blend: number;
  readonly blendR: number;
  readonly blendG: number;
  readonly blendB: number;
  readonly wrapS: number;
  readonly wrapT: number;
  readonly format: number;
}

type MutableTextureUnitInfo = {
  -readonly [K in keyof TextureUnitInfo]: TextureUnitInfo[K];
};

const DEFAULT_POLYGON = new PolygonModeState(0);
const DEFAULT_COMPOSITING = new CompositingModeState(0);
const CLIP_NEAR: readonly [number, number, number, number] = [0, 0, 1, 1];
const CLIP_FAR: readonly [number, number, number, number] = [0, 0, -1, 1];
/** 字节值 0–255 到归一化颜色的精确查表（与 i / 255 逐位一致，省去热循环除法）。 */
const UNIT_BYTE = new Float64Array(256);
for (let i = 0; i < 256; i += 1) UNIT_BYTE[i] = i / 255;
const EMPTY_PIXELS = new Uint8ClampedArray(4);
const EMPTY_MATRIX: readonly number[] = [];

function rgbaFromArgb(argb: number): [number, number, number, number] {
  return [
    ((argb >>> 16) & 0xff) / 255,
    ((argb >>> 8) & 0xff) / 255,
    (argb & 0xff) / 255,
    ((argb >>> 24) & 0xff) / 255,
  ];
}

function normalize3(x: number, y: number, z: number): [number, number, number] | null {
  const length = Math.hypot(x, y, z);
  if (length < 1e-12) return null;
  return [x / length, y / length, z / length];
}

function normalizeVec3(v: [number, number, number]): [number, number, number] {
  return normalize3(v[0], v[1], v[2]) ?? [0, 0, 1];
}

/** 行主序矩阵变换点（带平移）。 */
function transformPoint(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  const [tx, ty, tz, tw] = matApply4(m, x, y, z, 1);
  if (Math.abs(tw) > 1e-12 && Math.abs(tw - 1) > 1e-12) {
    return [tx / tw, ty / tw, tz / tw];
  }
  return [tx, ty, tz];
}

/** 行主序矩阵变换方向（忽略平移）。 */
function transformDirection(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  return [
    (m[0] ?? 0) * x + (m[1] ?? 0) * y + (m[2] ?? 0) * z,
    (m[4] ?? 0) * x + (m[5] ?? 0) * y + (m[6] ?? 0) * z,
    (m[8] ?? 0) * x + (m[9] ?? 0) * y + (m[10] ?? 0) * z,
  ];
}

/**
 * 单顶点光照（Lambert + 环境光 + 自发光）。
 *
 * 实现的是 M3G-3 的实用子集：平行光/点光/聚光、距离衰减与聚光锥。
 * 高光与双面光照暂不参与，保持每次提交可解释、可测试。
 */
function shadeVertex(
  material: MaterialState | null,
  lighting: LightingContext,
  base: readonly [number, number, number, number],
  normal: readonly [number, number, number],
  worldPosition: readonly [number, number, number],
): [number, number, number, number] {
  const emissive = material ? rgbaFromArgb(material.emissive) : ([0, 0, 0, 0] as const);
  const ambientMaterial = material ? rgbaFromArgb(material.ambient) : ([0, 0, 0, 0] as const);
  let r = emissive[0] + ambientMaterial[0] * (lighting.ambientLight[0] ?? 0);
  let g = emissive[1] + ambientMaterial[1] * (lighting.ambientLight[1] ?? 0);
  let b = emissive[2] + ambientMaterial[2] * (lighting.ambientLight[2] ?? 0);

  for (const binding of lighting.lights) {
    const light = binding.light;
    const color = rgbaFromArgb(light.color);
    let direction: [number, number, number];
    let attenuation = 1;
    if (light.mode === 129) {
      // DIRECTIONAL：灯光本地 -Z 轴指向场景。
      const axis = normalizeVec3(transformDirection(binding.worldTransform, 0, 0, -1));
      direction = [-axis[0], -axis[1], -axis[2]];
    } else {
      const position = transformPoint(binding.worldTransform, 0, 0, 0);
      const dx = position[0] - worldPosition[0];
      const dy = position[1] - worldPosition[1];
      const dz = position[2] - worldPosition[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance < 1e-9) continue;
      direction = [dx / distance, dy / distance, dz / distance];
      const denominator =
        light.attenuationConstant + light.attenuationLinear * distance + light.attenuationQuadratic * distance * distance;
      attenuation = denominator > 1e-9 ? 1 / denominator : 0;
      if (light.mode === 131) {
        const axis = normalizeVec3(transformDirection(binding.worldTransform, 0, 0, -1));
        const cosAngle = Math.max(0, -(direction[0] * axis[0] + direction[1] * axis[1] + direction[2] * axis[2]));
        const cosLimit = Math.cos((Math.max(0, Math.min(90, light.spotAngle)) * Math.PI) / 360);
        if (cosAngle < cosLimit) attenuation = 0;
        else attenuation *= Math.pow(cosAngle, Math.max(0, light.spotExponent));
      }
    }
    if (attenuation <= 0) continue;
    const lambert = Math.max(
      0,
      normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2],
    );
    if (lambert <= 0) continue;
    const factor = light.intensity * attenuation * lambert;
    r += base[0] * color[0] * factor;
    g += base[1] * color[1] * factor;
    b += base[2] * color[2] * factor;
  }

  return [clamp01(r), clamp01(g), clamp01(b), base[3]];
}

/** 把交点直接写进池化对象，避免每个裁剪交点分配新对象。 */
function interpolateClipVertexInto(
  out: ClipVertex,
  a: ClipVertex,
  b: ClipVertex,
  t: number,
): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  out.w = a.w + (b.w - a.w) * t;
  out.r = a.r + (b.r - a.r) * t;
  out.g = a.g + (b.g - a.g) * t;
  out.b = a.b + (b.b - a.b) * t;
  out.a = a.a + (b.a - a.a) * t;
  out.u0 = a.u0 + (b.u0 - a.u0) * t;
  out.v0 = a.v0 + (b.v0 - a.v0) * t;
  out.u1 = a.u1 + (b.u1 - a.u1) * t;
  out.v1 = a.v1 + (b.v1 - a.v1) * t;
}

function copyClipVertex(out: ClipVertex, src: ClipVertex): void {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  out.w = src.w;
  out.r = src.r;
  out.g = src.g;
  out.b = src.b;
  out.a = src.a;
  out.u0 = src.u0;
  out.v0 = src.v0;
  out.u1 = src.u1;
  out.v1 = src.v1;
}

/**
 * Sutherland-Hodgman：按平面 A*x+B*y+C*z+D*w >= 0 裁剪多边形。
 *
 * 结果写入调用方提供的 output 池并返回顶点数；output 与 input 必须是不同的
 * 池，避免覆盖尚未读取的源顶点。无对象/闭包分配。
 */
function clipPolygonInto(
  input: readonly ClipVertex[],
  count: number,
  plane: readonly [number, number, number, number],
  output: readonly ClipVertex[],
): number {
  const A = plane[0];
  const B = plane[1];
  const C = plane[2];
  const D = plane[3];
  let outCount = 0;
  const first = input[count - 1]!;
  let previous = first;
  let previousDistance = A * first.x + B * first.y + C * first.z + D * first.w;
  let previousInside = previousDistance >= 0;
  for (let i = 0; i < count; i += 1) {
    const current = input[i]!;
    const currentDistance = A * current.x + B * current.y + C * current.z + D * current.w;
    const currentInside = currentDistance >= 0;
    if (currentInside !== previousInside) {
      const t = previousDistance / (previousDistance - currentDistance);
      interpolateClipVertexInto(output[outCount]!, previous, current, t);
      outCount += 1;
    }
    if (currentInside) {
      copyClipVertex(output[outCount]!, current);
      outCount += 1;
    }
    previous = current;
    previousDistance = currentDistance;
    previousInside = currentInside;
  }
  return outCount;
}

function projectVertexInto(v: ClipVertex, view: RenderView, out: ScreenVertex): boolean {
  if (!(v.w > 1e-6)) return false;
  const invW = 1 / v.w;
  const ndcX = v.x * invW;
  const ndcY = v.y * invW;
  const ndcZ = v.z * invW;
  const vp = view.viewport;
  const x = vp.x + 0.5 * (ndcX + 1) * vp.width;
  const y = vp.y + 0.5 * (1 - ndcY) * vp.height;
  const depth = view.depthNear + 0.5 * (ndcZ + 1) * (view.depthFar - view.depthNear);
  out.x = x;
  out.y = y;
  out.depth = depth;
  out.invW = invW;
  out.r = v.r;
  out.g = v.g;
  out.b = v.b;
  out.a = v.a;
  out.u0 = v.u0;
  out.v0 = v.v0;
  out.u1 = v.u1;
  out.v1 = v.v1;
  out.riw = v.r * invW;
  out.giw = v.g * invW;
  out.biw = v.b * invW;
  out.aiw = v.a * invW;
  out.u0iw = v.u0 * invW;
  out.v0iw = v.v0 * invW;
  out.u1iw = v.u1 * invW;
  out.v1iw = v.v1 * invW;
  return true;
}

function makeClipVertex(): ClipVertex {
  return {
    x: 0,
    y: 0,
    z: 0,
    w: 0,
    r: 0,
    g: 0,
    b: 0,
    a: 0,
    u0: 0,
    v0: 0,
    u1: 0,
    v1: 0,
  };
}

function makeScreenVertex(): ScreenVertex {
  return {
    x: 0,
    y: 0,
    depth: 0,
    invW: 0,
    r: 0,
    g: 0,
    b: 0,
    a: 0,
    u0: 0,
    v0: 0,
    u1: 0,
    v1: 0,
    riw: 0,
    giw: 0,
    biw: 0,
    aiw: 0,
    u0iw: 0,
    v0iw: 0,
    u1iw: 0,
    v1iw: 0,
  };
}

/** 裁剪/投影/光栅化同步执行，模块级池化对象可复用，避免每三角形大量短命分配。 */
const CLIP_POOL_A: ClipVertex[] = Array.from({ length: 8 }, makeClipVertex);
const CLIP_POOL_B: ClipVertex[] = Array.from({ length: 8 }, makeClipVertex);
const SCREEN_POOL: ScreenVertex[] = Array.from({ length: 8 }, makeScreenVertex);

function fillClipVertex(
  out: ClipVertex,
  index: number,
  clipPos: Float64Array,
  colors: Float32Array,
  uvs: Float32Array,
  shaded: readonly [number, number, number, number] | undefined,
): void {
  const ci = index * 4;
  out.x = clipPos[ci] ?? 0;
  out.y = clipPos[ci + 1] ?? 0;
  out.z = clipPos[ci + 2] ?? 0;
  out.w = clipPos[ci + 3] ?? 0;
  out.r = shaded?.[0] ?? colors[ci] ?? 0;
  out.g = shaded?.[1] ?? colors[ci + 1] ?? 0;
  out.b = shaded?.[2] ?? colors[ci + 2] ?? 0;
  out.a = shaded?.[3] ?? colors[ci + 3] ?? 1;
  out.u0 = uvs[ci] ?? 0;
  out.v0 = uvs[ci + 1] ?? 0;
  out.u1 = uvs[ci + 2] ?? 0;
  out.v1 = uvs[ci + 3] ?? 0;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 每个绘制调用预计算一次纹理单元，避免每个三角形重复构造对象。 */
function buildTextureUnits(call: DrawCall, reuse?: TextureUnitInfo[]): TextureUnitInfo[] {
  const textures: TextureUnitInfo[] = reuse ?? [];
  let count = 0;
  for (const tex of call.appearance.textures) {
    if (!tex || !tex.image) continue;
    const blendColor = tex.blendColor;
    const matrix = tex.compositeMatrix();
    const identity =
      matrix[0] === 1 &&
      matrix[1] === 0 &&
      matrix[3] === 0 &&
      matrix[4] === 0 &&
      matrix[5] === 1 &&
      matrix[7] === 0 &&
      matrix[12] === 0 &&
      matrix[13] === 0 &&
      matrix[15] === 1;
    const affine = matrix[12] === 0 && matrix[13] === 0 && matrix[15] === 1;
    let target = textures[count] as MutableTextureUnitInfo | undefined;
    if (!target) {
      target = {
        state: tex,
        image: tex.image,
        matrix,
        identity,
        affine,
        pixels: tex.image.pixels,
        width: tex.image.width,
        height: tex.image.height,
        repeatS: tex.wrapS === 241,
        repeatT: tex.wrapT === 241,
        blend: tex.blending,
        blendR: ((blendColor >>> 16) & 0xff) / 255,
        blendG: ((blendColor >>> 8) & 0xff) / 255,
        blendB: (blendColor & 0xff) / 255,
        wrapS: tex.wrapS,
        wrapT: tex.wrapT,
        format: tex.image.format,
      };
      textures.push(target);
    } else {
      target.state = tex;
      target.image = tex.image;
      target.matrix = matrix;
      target.identity = identity;
      target.affine = affine;
      target.pixels = tex.image.pixels;
      target.width = tex.image.width;
      target.height = tex.image.height;
      target.repeatS = tex.wrapS === 241;
      target.repeatT = tex.wrapT === 241;
      target.blend = tex.blending;
      target.blendR = ((blendColor >>> 16) & 0xff) / 255;
      target.blendG = ((blendColor >>> 8) & 0xff) / 255;
      target.blendB = (blendColor & 0xff) / 255;
      target.wrapS = tex.wrapS;
      target.wrapT = tex.wrapT;
      target.format = tex.image.format;
    }
    count += 1;
  }
  textures.length = count;
  return textures;
}

/** 供 WebGL 后端单独读取纹理单元信息（走 GPU 顶点路径时无需 CPU 顶点准备）。 */
export function prepareM3gBackendTextures(
  call: DrawCall,
  reuse?: TextureUnitInfo[],
): readonly TextureUnitInfo[] {
  return buildTextureUnits(call, reuse);
}

export interface M3gBackendGeometryData {
  /** 每顶点 14 个 float：pos3 · normal3 · rgba4 · uv0 2 · uv1 2。 */
  readonly vertices: Float32Array;
  readonly indices: Uint16Array;
  readonly vertexCount: number;
}

/**
 * 组装供 GPU 顶点着色器直接消费的本地顶点属性与索引（不走 CPU 变换/光照）。
 * 调用方按顶点缓冲/索引缓冲的 revision 与引用缓存 VAO/VBO/IBO，仅在几何变更时重建。
 */
export function prepareM3gBackendGeometry(
  view: RenderView,
  call: DrawCall,
): M3gBackendGeometryData | null {
  const { runtime } = view;
  if (!call.vertices) throwJava(runtime, "java/lang/NullPointerException", "render vertices 为空");
  if (!call.triangles) throwJava(runtime, "java/lang/NullPointerException", "render triangles 为空");
  if (!call.appearance) throwJava(runtime, "java/lang/NullPointerException", "render appearance 为空");
  const vertices = call.vertices;
  const positions = vertices.positions;
  if (!positions) throwJava(runtime, "java/lang/NullPointerException", "VertexBuffer 缺少 positions");
  const vertexCount = vertices.vertexCount();
  const triangles = call.triangles.triangles;
  if (vertexCount === 0 || triangles.length === 0) return null;

  const data = new Float32Array(vertexCount * 14);
  const posData = positions.data;
  const posScale = vertices.positionScale;
  const pBias = vertices.positionBias;
  const normalArray = vertices.normals;
  const colorArray = vertices.colors;
  const defaultColor = rgbaFromArgb(vertices.defaultColor);
  const tex0 = vertices.texCoords[0] ?? null;
  const tex1 = vertices.texCoords[1] ?? null;
  const normalSigned = normalArray
    ? normalArray.componentSize === 2
      ? (value: number): number => (value << 16) >> 16
      : (value: number): number => (value << 24) >> 24
    : null;
  for (let i = 0; i < vertexCount; i += 1) {
    const base = i * 3;
    const out = i * 14;
    data[out] = (posData[base] ?? 0) * posScale + (pBias[0] ?? 0);
    data[out + 1] = (posData[base + 1] ?? 0) * posScale + (pBias[1] ?? 0);
    data[out + 2] = (posData[base + 2] ?? 0) * posScale + (pBias[2] ?? 0);
    if (normalArray) {
      const ncomps = normalArray.numComponents;
      const nbase = i * ncomps;
      data[out + 3] = ncomps >= 3 ? normalSigned!(normalArray.data[nbase] ?? 0) : 0;
      data[out + 4] = ncomps >= 3 ? normalSigned!(normalArray.data[nbase + 1] ?? 0) : 0;
      data[out + 5] = ncomps >= 3 ? normalSigned!(normalArray.data[nbase + 2] ?? 0) : 0;
    } else {
      data[out + 3] = 0;
      data[out + 4] = 0;
      data[out + 5] = 0;
    }
    if (colorArray) {
      const comps = colorArray.numComponents;
      const cbase = i * comps;
      data[out + 6] = ((colorArray.data[cbase] ?? 0) & 0xff) / 255;
      data[out + 7] = ((colorArray.data[cbase + 1] ?? 0) & 0xff) / 255;
      data[out + 8] = ((colorArray.data[cbase + 2] ?? 0) & 0xff) / 255;
      data[out + 9] = comps === 4 ? ((colorArray.data[cbase + 3] ?? 0) & 0xff) / 255 : 1;
    } else {
      data[out + 6] = defaultColor[0];
      data[out + 7] = defaultColor[1];
      data[out + 8] = defaultColor[2];
      data[out + 9] = defaultColor[3];
    }
    let su0 = 0;
    let sv0 = 0;
    let su1 = 0;
    let sv1 = 0;
    if (tex0) {
      const idx = i * tex0.array.numComponents;
      su0 = (tex0.array.data[idx] ?? 0) * tex0.scale + (tex0.bias[0] ?? 0);
      sv0 = (tex0.array.data[idx + 1] ?? 0) * tex0.scale + (tex0.bias[1] ?? 0);
    }
    if (tex1) {
      const idx = i * tex1.array.numComponents;
      su1 = (tex1.array.data[idx] ?? 0) * tex1.scale + (tex1.bias[0] ?? 0);
      sv1 = (tex1.array.data[idx + 1] ?? 0) * tex1.scale + (tex1.bias[1] ?? 0);
    }
    data[out + 10] = su0;
    data[out + 11] = sv0;
    data[out + 12] = su1;
    data[out + 13] = sv1;
  }
  const triangleCount = Math.floor(triangles.length / 3);
  const indices = new Uint16Array(triangleCount * 3);
  for (let t = 0; t < triangleCount * 3; t += 1) {
    const index = triangles[t] ?? 0;
    if (index < 0 || index >= vertexCount) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "IndexBuffer 引用了越界顶点");
    }
    indices[t] = index;
  }
  return { vertices: data, indices, vertexCount };
}

export interface M3gBackendLightingData {
  readonly ambient: readonly [number, number, number];
  readonly count: number;
  /** 0=DIRECTIONAL 1=OMNI 2=SPOT。 */
  readonly types: Int32Array;
  /** 每灯 rgb * intensity。 */
  readonly colors: Float32Array;
  readonly positions: Float32Array;
  /** 平行光方向；聚光灯本地 -Z 轴世界方向。 */
  readonly directions: Float32Array;
  readonly attenuations: Float32Array;
  /** 每灯 (cosLimit, spotExponent)。 */
  readonly spots: Float32Array;
}

/** 把 LightingContext 预整理成 WebGL uniform 数组，与 CPU shadeVertex 使用同一套参数。 */
export function prepareM3gBackendLighting(
  lighting: LightingContext | undefined,
): M3gBackendLightingData | null {
  if (!lighting) return null;
  const count = lighting.lights.length;
  const types = new Int32Array(count);
  const colors = new Float32Array(count * 3);
  const positions = new Float32Array(count * 3);
  const directions = new Float32Array(count * 3);
  const attenuations = new Float32Array(count * 3);
  const spots = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const binding = lighting.lights[i]!;
    const light = binding.light;
    const color = rgbaFromArgb(light.color);
    colors[i * 3] = color[0] * light.intensity;
    colors[i * 3 + 1] = color[1] * light.intensity;
    colors[i * 3 + 2] = color[2] * light.intensity;
    if (light.mode === 129) {
      types[i] = 0;
      const axis = normalizeVec3(transformDirection(binding.worldTransform, 0, 0, -1));
      directions[i * 3] = -axis[0];
      directions[i * 3 + 1] = -axis[1];
      directions[i * 3 + 2] = -axis[2];
      continue;
    }
    types[i] = light.mode === 131 ? 2 : 1;
    const position = transformPoint(binding.worldTransform, 0, 0, 0);
    positions[i * 3] = position[0];
    positions[i * 3 + 1] = position[1];
    positions[i * 3 + 2] = position[2];
    attenuations[i * 3] = light.attenuationConstant;
    attenuations[i * 3 + 1] = light.attenuationLinear;
    attenuations[i * 3 + 2] = light.attenuationQuadratic;
    if (light.mode === 131) {
      const axis = normalizeVec3(transformDirection(binding.worldTransform, 0, 0, -1));
      directions[i * 3] = axis[0];
      directions[i * 3 + 1] = axis[1];
      directions[i * 3 + 2] = axis[2];
      const angle = Math.max(0, Math.min(90, light.spotAngle));
      spots[i * 2] = Math.cos((angle * Math.PI) / 360);
      spots[i * 2 + 1] = Math.max(0, light.spotExponent);
    }
  }
  return {
    ambient: [lighting.ambientLight[0], lighting.ambientLight[1], lighting.ambientLight[2]],
    count,
    types,
    colors,
    positions,
    directions,
    attenuations,
    spots,
  };
}


/**
 * 平滑着色 + 单纹理 + 无雾的专用光栅化循环。
 *
 * 把最常见的 3D 状态从通用循环中拆出，减少每像素的状态分支、对象属性读取
 * 与寄存器压力；其它组合仍由通用 rasterizeTriangle 处理。
 */

/** 不透明 RGBA 纹理 + MODULATE + 恒等纹理矩阵的极简快路径（最常见的 3D 实体面）。 */
function rasterizeModulateOpaqueTriangle(
  view: RenderView,
  v0: ScreenVertex,
  v1: ScreenVertex,
  v2: ScreenVertex,
  call: DrawCall,
  tex: TextureUnitInfo,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  dx0: number,
  dx1: number,
  dx2: number,
  area: number,
  invArea: number,
): void {
  const { target } = view;
  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const width = target.width;
  const alphaFactor = call.alphaFactor;
  const x0 = v0.x;
  const y0 = v0.y;
  const x1 = v1.x;
  const y1 = v1.y;
  const x2 = v2.x;
  const y2 = v2.y;
  const w0 = v0.invW;
  const w1 = v1.invW;
  const w2 = v2.invW;
  const d0 = v0.depth;
  const d1 = v1.depth;
  const d2 = v2.depth;
  const r0 = v0.riw; const r1 = v1.riw; const r2 = v2.riw;
  const g0 = v0.giw; const g1 = v1.giw; const g2 = v2.giw;
  const b0c = v0.biw; const b1c = v1.biw; const b2c = v2.biw;
  const a0 = v0.aiw; const a1 = v1.aiw; const a2 = v2.aiw;
  const u00 = v0.u0iw; const u01 = v1.u0iw; const u02 = v2.u0iw;
  const v00 = v0.v0iw; const v01 = v1.v0iw; const v02 = v2.v0iw;
  const imageWidth = tex.width;
  const imageHeight = tex.height;
  const repeatS = tex.repeatS;
  const repeatT = tex.repeatT;
  const imagePixels = tex.pixels;
  const depthStep = dx0 * d0 + dx1 * d1 + dx2 * d2;
  const denStep = dx0 * w0 + dx1 * w1 + dx2 * w2;
  const rStep = dx0 * r0 + dx1 * r1 + dx2 * r2;
  const gStep = dx0 * g0 + dx1 * g1 + dx2 * g2;
  const bStep = dx0 * b0c + dx1 * b1c + dx2 * b2c;
  const aStep = dx0 * a0 + dx1 * a1 + dx2 * a2;
  const uStep = dx0 * u00 + dx1 * u01 + dx2 * u02;
  const vStep = dx0 * v00 + dx1 * v01 + dx2 * v02;

  for (let py = minY; py <= maxY; py += 1) {
    const sy = py + 0.5;
    const sxStart = minX + 0.5;
    let b0 = (x2 - x1) * (sy - y1) - (y2 - y1) * (sxStart - x1);
    let b1 = (x0 - x2) * (sy - y2) - (y0 - y2) * (sxStart - x2);
    let b2 = (x1 - x0) * (sy - y0) - (y1 - y0) * (sxStart - x0);
    const rowOffset = py * width;
    let depthNum = b0 * d0 + b1 * d1 + b2 * d2;
    let denNum = b0 * w0 + b1 * w1 + b2 * w2;
    let rNum = b0 * r0 + b1 * r1 + b2 * r2;
    let gNum = b0 * g0 + b1 * g1 + b2 * g2;
    let bNum = b0 * b0c + b1 * b1c + b2 * b2c;
    let aNum = b0 * a0 + b1 * a1 + b2 * a2;
    let uNum = b0 * u00 + b1 * u01 + b2 * u02;
    let vNum = b0 * v00 + b1 * v01 + b2 * v02;
    for (
      let px = minX;
      px <= maxX;
      px += 1,
        b0 += dx0,
        b1 += dx1,
        b2 += dx2,
        depthNum += depthStep,
        denNum += denStep,
        rNum += rStep,
        gNum += gStep,
        bNum += bStep,
        aNum += aStep,
        uNum += uStep,
        vNum += vStep
    ) {
      if (area > 0) {
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
      } else if (b0 > 0 || b1 > 0 || b2 > 0) continue;

      const depth = depthNum * invArea;
      const index = rowOffset + px;
      if (depth >= depthBuffer[index]!) continue;
      const den = denNum;
      if (Math.abs(den) < 1e-20) continue;
      const invDen = 1 / den;
      let fr = rNum * invDen;
      let fg = gNum * invDen;
      let fb = bNum * invDen;
      let fa = aNum * invDen;
      const inU = uNum * invDen;
      const inV = vNum * invDen;

      let tx = Math.floor(inU * imageWidth);
      if (tx < 0 || tx >= imageWidth) {
        if (repeatS) {
          tx %= imageWidth;
          if (tx < 0) tx += imageWidth;
        } else tx = tx < 0 ? 0 : imageWidth - 1;
      }
      let ty = Math.floor(inV * imageHeight);
      if (ty < 0 || ty >= imageHeight) {
        if (repeatT) {
          ty %= imageHeight;
          if (ty < 0) ty += imageHeight;
        } else ty = ty < 0 ? 0 : imageHeight - 1;
      }
      const base = (ty * imageWidth + tx) * 4;
      fr = clamp01(fr * UNIT_BYTE[imagePixels[base]!]!);
      fg = clamp01(fg * UNIT_BYTE[imagePixels[base + 1]!]!);
      fb = clamp01(fb * UNIT_BYTE[imagePixels[base + 2]!]!);
      fa = clamp01(fa * UNIT_BYTE[imagePixels[base + 3]!]!) * alphaFactor;
      depthBuffer[index] = depth;
      const pixelIndex = index * 4;
      pixels[pixelIndex] = Math.round(fr * 255);
      pixels[pixelIndex + 1] = Math.round(fg * 255);
      pixels[pixelIndex + 2] = Math.round(fb * 255);
      pixels[pixelIndex + 3] = Math.round(fa * 255);
    }
  }
}

function rasterizeTexturedTriangle(
  view: RenderView,
  v0: ScreenVertex,
  v1: ScreenVertex,
  v2: ScreenVertex,
  call: DrawCall,
  tex: TextureUnitInfo,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  dx0: number,
  dx1: number,
  dx2: number,
  area: number,
  invArea: number,
): void {
  const { target } = view;
  const appearance = call.appearance;
  const composite = appearance.compositingMode ?? DEFAULT_COMPOSITING;
  const depthEnabled = target.depthEnabled;
  const depthTest = depthEnabled && composite.depthTest;
  const depthWrite = depthEnabled && composite.depthWrite;
  const alphaThreshold = composite.alphaThreshold;
  const blending = composite.blending;
  const colorWrite = composite.colorWrite;
  const alphaWrite = composite.alphaWrite;
  const alphaFactor = call.alphaFactor;
  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const width = target.width;
  const x0 = v0.x;
  const y0 = v0.y;
  const x1 = v1.x;
  const y1 = v1.y;
  const x2 = v2.x;
  const y2 = v2.y;
  const w0 = v0.invW;
  const w1 = v1.invW;
  const w2 = v2.invW;
  const d0 = v0.depth;
  const d1 = v1.depth;
  const d2 = v2.depth;
  const r0 = v0.riw; const r1 = v1.riw; const r2 = v2.riw;
  const g0 = v0.giw; const g1 = v1.giw; const g2 = v2.giw;
  const b0c = v0.biw; const b1c = v1.biw; const b2c = v2.biw;
  const a0 = v0.aiw; const a1 = v1.aiw; const a2 = v2.aiw;
  const u00 = v0.u0iw; const u01 = v1.u0iw; const u02 = v2.u0iw;
  const v00 = v0.v0iw; const v01 = v1.v0iw; const v02 = v2.v0iw;

  const format = tex.format;
  const blend = tex.blend;
  const identity = tex.identity;
  const affine = tex.affine;
  const matrix = tex.matrix;
  const m0 = matrix[0] ?? 0;
  const m1 = matrix[1] ?? 0;
  const m3 = matrix[3] ?? 0;
  const m4 = matrix[4] ?? 0;
  const m5 = matrix[5] ?? 0;
  const m7 = matrix[7] ?? 0;
  const m12 = matrix[12] ?? 0;
  const m13 = matrix[13] ?? 0;
  const m15 = matrix[15] ?? 0;
  const imageWidth = tex.width;
  const imageHeight = tex.height;
  const repeatS = tex.repeatS;
  const repeatT = tex.repeatT;
  const imagePixels = tex.pixels;
  const ccR = tex.blendR;
  const ccG = tex.blendG;
  const ccB = tex.blendB;
  const fastModulate = format === 100 && blend === 227;
  const fog = appearance.fog;
  const hasFog = fog !== null && fog !== undefined;
  const fogLinear = hasFog && fog.mode === 81;
  const fogNear = hasFog ? fog.near : 0;
  const fogFar = hasFog ? fog.far : 1;
  const fogRange = Math.max(1e-9, fogFar - fogNear);
  const fogDensity = hasFog ? fog.density : 0;
  const fogRed = hasFog ? ((fog.color >>> 16) & 0xff) / 255 : 0;
  const fogGreen = hasFog ? ((fog.color >>> 8) & 0xff) / 255 : 0;
  const fogBlue = hasFog ? (fog.color & 0xff) / 255 : 0;
  const depthStep = dx0 * d0 + dx1 * d1 + dx2 * d2;
  const denStep = dx0 * w0 + dx1 * w1 + dx2 * w2;
  const rStep = dx0 * r0 + dx1 * r1 + dx2 * r2;
  const gStep = dx0 * g0 + dx1 * g1 + dx2 * g2;
  const bStep = dx0 * b0c + dx1 * b1c + dx2 * b2c;
  const aStep = dx0 * a0 + dx1 * a1 + dx2 * a2;
  const uStep = dx0 * u00 + dx1 * u01 + dx2 * u02;
  const vStep = dx0 * v00 + dx1 * v01 + dx2 * v02;

  for (let py = minY; py <= maxY; py += 1) {
    const sy = py + 0.5;
    const sxStart = minX + 0.5;
    let b0 = (x2 - x1) * (sy - y1) - (y2 - y1) * (sxStart - x1);
    let b1 = (x0 - x2) * (sy - y2) - (y0 - y2) * (sxStart - x2);
    let b2 = (x1 - x0) * (sy - y0) - (y1 - y0) * (sxStart - x0);
    const rowOffset = py * width;
    let depthNum = b0 * d0 + b1 * d1 + b2 * d2;
    let denNum = b0 * w0 + b1 * w1 + b2 * w2;
    let rNum = b0 * r0 + b1 * r1 + b2 * r2;
    let gNum = b0 * g0 + b1 * g1 + b2 * g2;
    let bNum = b0 * b0c + b1 * b1c + b2 * b2c;
    let aNum = b0 * a0 + b1 * a1 + b2 * a2;
    let uNum = b0 * u00 + b1 * u01 + b2 * u02;
    let vNum = b0 * v00 + b1 * v01 + b2 * v02;
    for (
      let px = minX;
      px <= maxX;
      px += 1,
        b0 += dx0,
        b1 += dx1,
        b2 += dx2,
        depthNum += depthStep,
        denNum += denStep,
        rNum += rStep,
        gNum += gStep,
        bNum += bStep,
        aNum += aStep,
        uNum += uStep,
        vNum += vStep
    ) {
      if (area > 0) {
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
      } else if (b0 > 0 || b1 > 0 || b2 > 0) continue;

      const depth = depthNum * invArea;
      const index = rowOffset + px;
      if (depthTest && depth >= depthBuffer[index]!) continue;
      const den = denNum;
      if (Math.abs(den) < 1e-20) continue;
      const invDen = 1 / den;
      let fr = rNum * invDen;
      let fg = gNum * invDen;
      let fb = bNum * invDen;
      let fa = aNum * invDen;
      const inU = uNum * invDen;
      const inV = vNum * invDen;

      let tu: number;
      let tv: number;
      if (identity) {
        tu = inU;
        tv = inV;
      } else if (affine) {
        tu = m0 * inU + m1 * inV + m3;
        tv = m4 * inU + m5 * inV + m7;
      } else {
        tu = m0 * inU + m1 * inV + m3;
        tv = m4 * inU + m5 * inV + m7;
        const tw = m12 * inU + m13 * inV + m15;
        if (Math.abs(tw) > 1e-12) {
          tu /= tw;
          tv /= tw;
        }
      }
      let tx = Math.floor(tu * imageWidth);
      if (tx < 0 || tx >= imageWidth) {
        if (repeatS) {
          tx %= imageWidth;
          if (tx < 0) tx += imageWidth;
        } else tx = Math.max(0, Math.min(imageWidth - 1, tx));
      }
      let ty = Math.floor(tv * imageHeight);
      if (ty < 0 || ty >= imageHeight) {
        if (repeatT) {
          ty %= imageHeight;
          if (ty < 0) ty += imageHeight;
        } else ty = Math.max(0, Math.min(imageHeight - 1, ty));
      }
      const base = (ty * imageWidth + tx) * 4;

      if (fastModulate) {
        fr = clamp01(fr * UNIT_BYTE[imagePixels[base]!]!);
        fg = clamp01(fg * UNIT_BYTE[imagePixels[base + 1]!]!);
        fb = clamp01(fb * UNIT_BYTE[imagePixels[base + 2]!]!);
        fa = clamp01(fa * UNIT_BYTE[imagePixels[base + 3]!]!);
      } else {
        let cr: number;
        let cg: number;
        let cb: number;
        let ta: number;
        if (format === 100) {
          cr = UNIT_BYTE[imagePixels[base]!]!;
          cg = UNIT_BYTE[imagePixels[base + 1]!]!;
          cb = UNIT_BYTE[imagePixels[base + 2]!]!;
          ta = UNIT_BYTE[imagePixels[base + 3]!]!;
        } else if (format === 99) {
          cr = UNIT_BYTE[imagePixels[base]!]!;
          cg = UNIT_BYTE[imagePixels[base + 1]!]!;
          cb = UNIT_BYTE[imagePixels[base + 2]!]!;
          ta = 1;
        } else if (format === 97) {
          const lum = UNIT_BYTE[imagePixels[base]!]!;
          cr = lum; cg = lum; cb = lum; ta = 1;
        } else if (format === 98) {
          const lum = UNIT_BYTE[imagePixels[base]!]!;
          cr = lum; cg = lum; cb = lum;
          ta = UNIT_BYTE[imagePixels[base + 3]!]!;
        } else if (format === 96) {
          cr = 0; cg = 0; cb = 0;
          ta = UNIT_BYTE[imagePixels[base + 3]!]!;
        } else {
          cr = UNIT_BYTE[imagePixels[base]!]!;
          cg = UNIT_BYTE[imagePixels[base + 1]!]!;
          cb = UNIT_BYTE[imagePixels[base + 2]!]!;
          ta = UNIT_BYTE[imagePixels[base + 3]!]!;
        }
        let r = fr;
        let g = fg;
        let b = fb;
        let a = fa;
        switch (blend) {
          case 228: // REPLACE
            if (format === 96) {
              a = ta;
            } else if (format === 97) {
              r = cr; g = cg; b = cb;
            } else if (format === 98) {
              r = cr; g = cg; b = cb; a = ta;
            } else if (format === 99) {
              r = cr; g = cg; b = cb;
            } else {
              r = cr; g = cg; b = cb; a = ta;
            }
            break;
          case 227: // MODULATE
            if (format === 96) {
              a = fa * ta;
            } else if (format === 97 || format === 98) {
              r = fr * cr; g = fg * cg; b = fb * cb;
              a = format === 98 ? fa * ta : fa;
            } else if (format === 99) {
              r = fr * cr; g = fg * cg; b = fb * cb;
            } else {
              r = fr * cr; g = fg * cg; b = fb * cb; a = fa * ta;
            }
            break;
          case 226: // DECAL
            if (format === 99) {
              r = cr; g = cg; b = cb;
            } else if (format !== 96 && format !== 97 && format !== 98) {
              r = fr * (1 - ta) + cr * ta;
              g = fg * (1 - ta) + cg * ta;
              b = fb * (1 - ta) + cb * ta;
            }
            break;
          case 225: // BLEND
            if (format === 96) {
              a = fa * ta;
            } else if (format === 97 || format === 99) {
              r = fr * (1 - cr) + ccR * cr;
              g = fg * (1 - cg) + ccG * cg;
              b = fb * (1 - cb) + ccB * cb;
            } else {
              r = fr * (1 - cr) + ccR * cr;
              g = fg * (1 - cg) + ccG * cg;
              b = fb * (1 - cb) + ccB * cb;
              if (format === 98 || (format !== 97 && format !== 99)) a = fa * ta;
            }
            break;
          case 224: // ADD
            if (format === 96) {
              a = fa * ta;
            } else if (format === 97 || format === 99) {
              r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
            } else {
              r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
              if (format === 98 || (format !== 97 && format !== 99)) a = fa * ta;
            }
            break;
          default:
            break;
        }
        fr = clamp01(r);
        fg = clamp01(g);
        fb = clamp01(b);
        fa = clamp01(a);
      }
      if (hasFog) {
        const interpolatedInvW = den * invArea;
        if (interpolatedInvW > 1e-12) {
          const distance = 1 / interpolatedInvW;
          const fogFactor = fogLinear
            ? clamp01((fogFar - distance) / fogRange)
            : Math.exp(-fogDensity * distance);
          const invFog = 1 - fogFactor;
          fr = fr * fogFactor + fogRed * invFog;
          fg = fg * fogFactor + fogGreen * invFog;
          fb = fb * fogFactor + fogBlue * invFog;
        }
      }
      fa *= alphaFactor;
      if (alphaThreshold > 0 && fa < alphaThreshold) continue;
      if (depthWrite) depthBuffer[index] = depth;
      if (!colorWrite && !alphaWrite) continue;
      const pixelIndex = index * 4;
      const sr = clamp01(fr);
      const sg = clamp01(fg);
      const sb = clamp01(fb);
      const sa = clamp01(fa);
      let outR: number;
      let outG: number;
      let outB: number;
      let outA: number;
      if (blending === 68) {
        outR = sr; outG = sg; outB = sb; outA = sa;
      } else {
        const dr = UNIT_BYTE[pixels[pixelIndex]!]!;
        const dg = UNIT_BYTE[pixels[pixelIndex + 1]!]!;
        const db = UNIT_BYTE[pixels[pixelIndex + 2]!]!;
        const da = UNIT_BYTE[pixels[pixelIndex + 3]!]!;
        if (blending === 64) {
          const inv = 1 - sa;
          outA = sa + da * inv;
          const oa = outA > 0 ? outA : 1;
          outR = (sr * sa + dr * da * inv) / oa;
          outG = (sg * sa + dg * da * inv) / oa;
          outB = (sb * sa + db * da * inv) / oa;
        } else if (blending === 65) {
          outR = clamp01(dr + sr * sa);
          outG = clamp01(dg + sg * sa);
          outB = clamp01(db + sb * sa);
          outA = clamp01(da + sa);
        } else if (blending === 66) {
          outR = dr * sr; outG = dg * sg; outB = db * sb; outA = da * sa;
        } else {
          outR = clamp01(2 * dr * sr);
          outG = clamp01(2 * dg * sg);
          outB = clamp01(2 * db * sb);
          outA = clamp01(2 * da * sa);
        }
      }
      if (colorWrite) {
        pixels[pixelIndex] = Math.round(outR * 255);
        pixels[pixelIndex + 1] = Math.round(outG * 255);
        pixels[pixelIndex + 2] = Math.round(outB * 255);
      }
      if (alphaWrite) pixels[pixelIndex + 3] = Math.round(outA * 255);
    }
  }
}


/** 平滑着色、无纹理、无雾的彩色三角形快路径（顶点色/材质色 + 混合）。 */
function rasterizeColorTriangle(
  view: RenderView,
  v0: ScreenVertex,
  v1: ScreenVertex,
  v2: ScreenVertex,
  call: DrawCall,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  dx0: number,
  dx1: number,
  dx2: number,
  area: number,
  invArea: number,
): void {
  const { target } = view;
  const appearance = call.appearance;
  const composite = appearance.compositingMode ?? DEFAULT_COMPOSITING;
  const depthEnabled = target.depthEnabled;
  const depthTest = depthEnabled && composite.depthTest;
  const depthWrite = depthEnabled && composite.depthWrite;
  const alphaThreshold = composite.alphaThreshold;
  const blending = composite.blending;
  const colorWrite = composite.colorWrite;
  const alphaWrite = composite.alphaWrite;
  const alphaFactor = call.alphaFactor;
  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const width = target.width;
  const x0 = v0.x;
  const y0 = v0.y;
  const x1 = v1.x;
  const y1 = v1.y;
  const x2 = v2.x;
  const y2 = v2.y;
  const w0 = v0.invW; const w1 = v1.invW; const w2 = v2.invW;
  const d0 = v0.depth; const d1 = v1.depth; const d2 = v2.depth;
  const r0 = v0.riw; const r1 = v1.riw; const r2 = v2.riw;
  const g0 = v0.giw; const g1 = v1.giw; const g2 = v2.giw;
  const b0c = v0.biw; const b1c = v1.biw; const b2c = v2.biw;
  const a0 = v0.aiw; const a1 = v1.aiw; const a2 = v2.aiw;
  const depthStep = dx0 * d0 + dx1 * d1 + dx2 * d2;
  const denStep = dx0 * w0 + dx1 * w1 + dx2 * w2;
  const rStep = dx0 * r0 + dx1 * r1 + dx2 * r2;
  const gStep = dx0 * g0 + dx1 * g1 + dx2 * g2;
  const bStep = dx0 * b0c + dx1 * b1c + dx2 * b2c;
  const aStep = dx0 * a0 + dx1 * a1 + dx2 * a2;

  for (let py = minY; py <= maxY; py += 1) {
    const sy = py + 0.5;
    const sxStart = minX + 0.5;
    let b0 = (x2 - x1) * (sy - y1) - (y2 - y1) * (sxStart - x1);
    let b1 = (x0 - x2) * (sy - y2) - (y0 - y2) * (sxStart - x2);
    let b2 = (x1 - x0) * (sy - y0) - (y1 - y0) * (sxStart - x0);
    const rowOffset = py * width;
    let depthNum = b0 * d0 + b1 * d1 + b2 * d2;
    let denNum = b0 * w0 + b1 * w1 + b2 * w2;
    let rNum = b0 * r0 + b1 * r1 + b2 * r2;
    let gNum = b0 * g0 + b1 * g1 + b2 * g2;
    let bNum = b0 * b0c + b1 * b1c + b2 * b2c;
    let aNum = b0 * a0 + b1 * a1 + b2 * a2;
    for (
      let px = minX;
      px <= maxX;
      px += 1,
        b0 += dx0,
        b1 += dx1,
        b2 += dx2,
        depthNum += depthStep,
        denNum += denStep,
        rNum += rStep,
        gNum += gStep,
        bNum += bStep,
        aNum += aStep
    ) {
      if (area > 0) {
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
      } else if (b0 > 0 || b1 > 0 || b2 > 0) continue;

      const depth = depthNum * invArea;
      const index = rowOffset + px;
      if (depthTest && depth >= depthBuffer[index]!) continue;
      const den = denNum;
      if (Math.abs(den) < 1e-20) continue;
      const invDen = 1 / den;
      const fr = rNum * invDen;
      const fg = gNum * invDen;
      const fb = bNum * invDen;
      const fa = aNum * invDen * alphaFactor;
      if (alphaThreshold > 0 && fa < alphaThreshold) continue;
      const sr = clamp01(fr);
      const sg = clamp01(fg);
      const sb = clamp01(fb);
      const sa = clamp01(fa);
      if (depthWrite) depthBuffer[index] = depth;
      if (!colorWrite && !alphaWrite) continue;
      const pixelIndex = index * 4;
      let outR: number;
      let outG: number;
      let outB: number;
      let outA: number;
      if (blending === 68) {
        outR = sr; outG = sg; outB = sb; outA = sa;
      } else {
        const dr = UNIT_BYTE[pixels[pixelIndex]!]!;
        const dg = UNIT_BYTE[pixels[pixelIndex + 1]!]!;
        const db = UNIT_BYTE[pixels[pixelIndex + 2]!]!;
        const da = UNIT_BYTE[pixels[pixelIndex + 3]!]!;
        if (blending === 64) {
          const inv = 1 - sa;
          outA = sa + da * inv;
          const oa = outA > 0 ? outA : 1;
          outR = (sr * sa + dr * da * inv) / oa;
          outG = (sg * sa + dg * da * inv) / oa;
          outB = (sb * sa + db * da * inv) / oa;
        } else if (blending === 65) {
          outR = clamp01(dr + sr * sa);
          outG = clamp01(dg + sg * sa);
          outB = clamp01(db + sb * sa);
          outA = clamp01(da + sa);
        } else if (blending === 66) {
          outR = dr * sr; outG = dg * sg; outB = db * sb; outA = da * sa;
        } else {
          outR = clamp01(2 * dr * sr);
          outG = clamp01(2 * dg * sg);
          outB = clamp01(2 * db * sb);
          outA = clamp01(2 * da * sa);
        }
      }
      if (colorWrite) {
        pixels[pixelIndex] = Math.round(outR * 255);
        pixels[pixelIndex + 1] = Math.round(outG * 255);
        pixels[pixelIndex + 2] = Math.round(outB * 255);
      }
      if (alphaWrite) pixels[pixelIndex + 3] = Math.round(outA * 255);
    }
  }
}

function rasterizeTriangle(
  view: RenderView,
  v0: ScreenVertex,
  v1: ScreenVertex,
  v2: ScreenVertex,
  call: DrawCall,
  textures: readonly TextureUnitInfo[],
): void {
  const { target, viewport } = view;
  const appearance = call.appearance;
  const polygon = appearance.polygonMode ?? DEFAULT_POLYGON;
  const composite = appearance.compositingMode ?? DEFAULT_COMPOSITING;
  const x0 = v0.x;
  const y0 = v0.y;
  const x1 = v1.x;
  const y1 = v1.y;
  const x2 = v2.x;
  const y2 = v2.y;
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-9) return;
  // 屏幕坐标 y 向下；CCW 正面（NDC y 向上）在屏幕空间的有向面积为负。
  const front = area < 0;
  if (polygon.winding === 169) {
    if (polygon.culling === 160) { if (front) return; }
    else if (polygon.culling === 161) { if (!front) return; }
  } else {
    if (polygon.culling === 160) { if (!front) return; }
    else if (polygon.culling === 161) { if (front) return; }
  }

  const minX = Math.max(viewport.clipX, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(viewport.clipX + viewport.clipWidth - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(viewport.clipY, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(viewport.clipY + viewport.clipHeight - 1, Math.ceil(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;

  const flat = polygon.shading === 164;
  const textureCount = textures.length;
  const hasTextures = textureCount > 0;
  const fog = appearance.fog;
  const hasFog = fog !== null && fog !== undefined;
  const fogLinear = hasFog && fog.mode === 81;
  const fogNear = hasFog ? fog.near : 0;
  const fogFar = hasFog ? fog.far : 1;
  const fogRange = Math.max(1e-9, fogFar - fogNear);
  const fogDensity = hasFog ? fog.density : 0;
  const fogRed = hasFog ? ((fog.color >>> 16) & 0xff) / 255 : 0;
  const fogGreen = hasFog ? ((fog.color >>> 8) & 0xff) / 255 : 0;
  const fogBlue = hasFog ? (fog.color & 0xff) / 255 : 0;

  const depthEnabled = target.depthEnabled;
  const depthTest = depthEnabled && composite.depthTest;
  const depthWrite = depthEnabled && composite.depthWrite;
  const alphaThreshold = composite.alphaThreshold;
  const blending = composite.blending;
  const colorWrite = composite.colorWrite;
  const alphaWrite = composite.alphaWrite;
  const alphaFactor = call.alphaFactor;

  const dx0 = y1 - y2;
  const dx1 = y2 - y0;
  const dx2 = y0 - y1;

  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const width = target.width;
  const invArea = 1 / area;
  const needDen = !flat || hasTextures || hasFog;
  if (!flat && textureCount === 0 && !hasFog) {
    rasterizeColorTriangle(
      view,
      v0,
      v1,
      v2,
      call,
      minX,
      maxX,
      minY,
      maxY,
      dx0,
      dx1,
      dx2,
      area,
      invArea,
    );
    return;
  }
  if (!flat && textureCount === 1) {
    const tex = textures[0]!;
    if (
      !hasFog &&
      tex.format === 100 &&
      tex.blend === 227 &&
      tex.identity &&
      tex.width > 0 &&
      tex.height > 0 &&
      target.depthEnabled &&
      composite.depthTest &&
      composite.depthWrite &&
      composite.blending === 68 &&
      composite.alphaThreshold === 0 &&
      composite.colorWrite &&
      composite.alphaWrite
    ) {
      rasterizeModulateOpaqueTriangle(
        view,
        v0,
        v1,
        v2,
        call,
        tex,
        minX,
        maxX,
        minY,
        maxY,
        dx0,
        dx1,
        dx2,
        area,
        invArea,
      );
      return;
    }
    rasterizeTexturedTriangle(
      view,
      v0,
      v1,
      v2,
      call,
      textures[0]!,
      minX,
      maxX,
      minY,
      maxY,
      dx0,
      dx1,
      dx2,
      area,
      invArea,
    );
    return;
  }

  // 单纹理单元是 3D 场景最常见的状态：把全部描述字段提到循环外，
  // 避免每像素查数组、读对象属性。双纹理仍走通用循环。
  const single = textureCount === 1 ? textures[0]! : null;
  const sPixels = single ? single.pixels : EMPTY_PIXELS;
  const sWidth = single ? single.width : 1;
  const sHeight = single ? single.height : 1;
  const sRepeatS = single ? single.repeatS : false;
  const sRepeatT = single ? single.repeatT : false;
  const sFormat = single ? single.format : 100;
  const sBlend = single ? single.blend : 228;
  const sBlendR = single ? single.blendR : 0;
  const sBlendG = single ? single.blendG : 0;
  const sBlendB = single ? single.blendB : 0;
  const sIdentity = single ? single.identity : true;
  const sAffine = single ? single.affine : true;
  const sMatrix = single ? single.matrix : EMPTY_MATRIX;
  const sM0 = sMatrix[0] ?? 0;
  const sM1 = sMatrix[1] ?? 0;
  const sM3 = sMatrix[3] ?? 0;
  const sM4 = sMatrix[4] ?? 0;
  const sM5 = sMatrix[5] ?? 0;
  const sM7 = sMatrix[7] ?? 0;
  const sM12 = sMatrix[12] ?? 0;
  const sM13 = sMatrix[13] ?? 0;
  const sM15 = sMatrix[15] ?? 0;

  for (let py = minY; py <= maxY; py += 1) {
    const sy = py + 0.5;
    const sxStart = minX + 0.5;
    let b0 = (x2 - x1) * (sy - y1) - (y2 - y1) * (sxStart - x1);
    let b1 = (x0 - x2) * (sy - y2) - (y0 - y2) * (sxStart - x2);
    let b2 = (x1 - x0) * (sy - y0) - (y1 - y0) * (sxStart - x0);
    let px = minX;
    const rowOffset = py * width;
    for (; px <= maxX; px += 1, b0 += dx0, b1 += dx1, b2 += dx2) {
      if (area > 0) {
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
      } else if (b0 > 0 || b1 > 0 || b2 > 0) continue;

      const depth = (b0 * v0.depth + b1 * v1.depth + b2 * v2.depth) * invArea;
      const index = rowOffset + px;
      if (depthTest && depth >= depthBuffer[index]!) continue;

      let den = 0;
      if (needDen) {
        den = b0 * v0.invW + b1 * v1.invW + b2 * v2.invW;
        if (Math.abs(den) < 1e-20) continue;
      }
      let fr: number;
      let fg: number;
      let fb: number;
      let fa: number;
      let u0 = 0;
      let v0t = 0;
      let u1 = 0;
      let v1t = 0;
      if (flat) {
        fr = v0.r; fg = v0.g; fb = v0.b; fa = v0.a;
        if (hasTextures) {
          u0 = v0.u0; v0t = v0.v0; u1 = v0.u1; v1t = v0.v1;
        }
      } else {
        const invDen = 1 / den;
        fr = (b0 * v0.riw + b1 * v1.riw + b2 * v2.riw) * invDen;
        fg = (b0 * v0.giw + b1 * v1.giw + b2 * v2.giw) * invDen;
        fb = (b0 * v0.biw + b1 * v1.biw + b2 * v2.biw) * invDen;
        fa = (b0 * v0.aiw + b1 * v1.aiw + b2 * v2.aiw) * invDen;
        if (hasTextures) {
          u0 = (b0 * v0.u0iw + b1 * v1.u0iw + b2 * v2.u0iw) * invDen;
          v0t = (b0 * v0.v0iw + b1 * v1.v0iw + b2 * v2.v0iw) * invDen;
          u1 = (b0 * v0.u1iw + b1 * v1.u1iw + b2 * v2.u1iw) * invDen;
          v1t = (b0 * v0.v1iw + b1 * v1.v1iw + b2 * v2.v1iw) * invDen;
        }
      }

      if (textureCount === 1) {
        let tu: number;
        let tv: number;
        if (sIdentity) {
          tu = u0;
          tv = v0t;
        } else if (sAffine) {
          tu = sM0 * u0 + sM1 * v0t + sM3;
          tv = sM4 * u0 + sM5 * v0t + sM7;
        } else {
          tu = sM0 * u0 + sM1 * v0t + sM3;
          tv = sM4 * u0 + sM5 * v0t + sM7;
          const tw = sM12 * u0 + sM13 * v0t + sM15;
          if (Math.abs(tw) > 1e-12) {
            tu /= tw;
            tv /= tw;
          }
        }
        let tx = Math.floor(tu * sWidth);
        if (tx < 0 || tx >= sWidth) {
          if (sRepeatS) {
            tx %= sWidth;
            if (tx < 0) tx += sWidth;
          } else tx = Math.max(0, Math.min(sWidth - 1, tx));
        }
        let ty = Math.floor(tv * sHeight);
        if (ty < 0 || ty >= sHeight) {
          if (sRepeatT) {
            ty %= sHeight;
            if (ty < 0) ty += sHeight;
          } else ty = Math.max(0, Math.min(sHeight - 1, ty));
        }
        const base = (ty * sWidth + tx) * 4;
        let cr: number;
        let cg: number;
        let cb: number;
        let ta: number;
        if (sFormat === 100) {
          cr = UNIT_BYTE[sPixels[base]!]!;
          cg = UNIT_BYTE[sPixels[base + 1]!]!;
          cb = UNIT_BYTE[sPixels[base + 2]!]!;
          ta = UNIT_BYTE[sPixels[base + 3]!]!;
        } else if (sFormat === 99) {
          cr = UNIT_BYTE[sPixels[base]!]!;
          cg = UNIT_BYTE[sPixels[base + 1]!]!;
          cb = UNIT_BYTE[sPixels[base + 2]!]!;
          ta = 1;
        } else if (sFormat === 97) {
          const lum = UNIT_BYTE[sPixels[base]!]!;
          cr = lum; cg = lum; cb = lum; ta = 1;
        } else if (sFormat === 98) {
          const lum = UNIT_BYTE[sPixels[base]!]!;
          cr = lum; cg = lum; cb = lum;
          ta = UNIT_BYTE[sPixels[base + 3]!]!;
        } else if (sFormat === 96) {
          cr = 0; cg = 0; cb = 0;
          ta = UNIT_BYTE[sPixels[base + 3]!]!;
        } else {
          cr = UNIT_BYTE[sPixels[base]!]!;
          cg = UNIT_BYTE[sPixels[base + 1]!]!;
          cb = UNIT_BYTE[sPixels[base + 2]!]!;
          ta = UNIT_BYTE[sPixels[base + 3]!]!;
        }
        let r = fr;
        let g = fg;
        let b = fb;
        let a = fa;
        switch (sBlend) {
          case 228: // REPLACE
            if (sFormat === 96) {
              a = ta;
            } else if (sFormat === 97) {
              r = cr; g = cg; b = cb;
            } else if (sFormat === 98) {
              r = cr; g = cg; b = cb; a = ta;
            } else if (sFormat === 99) {
              r = cr; g = cg; b = cb;
            } else {
              r = cr; g = cg; b = cb; a = ta;
            }
            break;
          case 227: // MODULATE
            if (sFormat === 96) {
              a = fa * ta;
            } else if (sFormat === 97 || sFormat === 98) {
              r = fr * cr; g = fg * cg; b = fb * cb;
              a = sFormat === 98 ? fa * ta : fa;
            } else if (sFormat === 99) {
              r = fr * cr; g = fg * cg; b = fb * cb;
            } else {
              r = fr * cr; g = fg * cg; b = fb * cb; a = fa * ta;
            }
            break;
          case 226: // DECAL
            if (sFormat === 99) {
              r = cr; g = cg; b = cb;
            } else if (sFormat !== 96 && sFormat !== 97 && sFormat !== 98) {
              r = fr * (1 - ta) + cr * ta;
              g = fg * (1 - ta) + cg * ta;
              b = fb * (1 - ta) + cb * ta;
            }
            break;
          case 225: // BLEND
            if (sFormat === 96) {
              a = fa * ta;
            } else if (sFormat === 97 || sFormat === 99) {
              r = fr * (1 - cr) + sBlendR * cr;
              g = fg * (1 - cg) + sBlendG * cg;
              b = fb * (1 - cb) + sBlendB * cb;
            } else {
              r = fr * (1 - cr) + sBlendR * cr;
              g = fg * (1 - cg) + sBlendG * cg;
              b = fb * (1 - cb) + sBlendB * cb;
              if (sFormat === 98 || (sFormat !== 97 && sFormat !== 99)) a = fa * ta;
            }
            break;
          case 224: // ADD
            if (sFormat === 96) {
              a = fa * ta;
            } else if (sFormat === 97 || sFormat === 99) {
              r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
            } else {
              r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
              if (sFormat === 98 || (sFormat !== 97 && sFormat !== 99)) a = fa * ta;
            }
            break;
          default:
            break;
        }
        fr = clamp01(r);
        fg = clamp01(g);
        fb = clamp01(b);
        fa = clamp01(a);
      } else if (textureCount > 1) {
        for (let ti = 0; ti < textureCount; ti += 1) {
          const info = textures[ti]!;
          const inU = ti === 0 ? u0 : u1;
          const inV = ti === 0 ? v0t : v1t;
          const matrix = info.matrix;
          let tu: number;
          let tv: number;
          if (info.identity) {
            tu = inU;
            tv = inV;
          } else if (info.affine) {
            tu = matrix[0]! * inU + matrix[1]! * inV + matrix[3]!;
            tv = matrix[4]! * inU + matrix[5]! * inV + matrix[7]!;
          } else {
            tu = matrix[0]! * inU + matrix[1]! * inV + matrix[3]!;
            tv = matrix[4]! * inU + matrix[5]! * inV + matrix[7]!;
            const tw = matrix[12]! * inU + matrix[13]! * inV + matrix[15]!;
            if (Math.abs(tw) > 1e-12) {
              tu /= tw;
              tv /= tw;
            }
          }
          const imageWidth = info.width;
          const imageHeight = info.height;
          let tx = Math.floor(tu * imageWidth);
          if (tx < 0 || tx >= imageWidth) {
            if (info.repeatS) {
              tx %= imageWidth;
              if (tx < 0) tx += imageWidth;
            } else tx = Math.max(0, Math.min(imageWidth - 1, tx));
          }
          let ty = Math.floor(tv * imageHeight);
          if (ty < 0 || ty >= imageHeight) {
            if (info.repeatT) {
              ty %= imageHeight;
              if (ty < 0) ty += imageHeight;
            } else ty = Math.max(0, Math.min(imageHeight - 1, ty));
          }
          const base = (ty * imageWidth + tx) * 4;
          const imagePixels = info.pixels;
          const format = info.format;
          let cr: number;
          let cg: number;
          let cb: number;
          let ta: number;
          if (format === 100) {
            cr = UNIT_BYTE[imagePixels[base]!]!;
            cg = UNIT_BYTE[imagePixels[base + 1]!]!;
            cb = UNIT_BYTE[imagePixels[base + 2]!]!;
            ta = UNIT_BYTE[imagePixels[base + 3]!]!;
          } else if (format === 99) {
            cr = UNIT_BYTE[imagePixels[base]!]!;
            cg = UNIT_BYTE[imagePixels[base + 1]!]!;
            cb = UNIT_BYTE[imagePixels[base + 2]!]!;
            ta = 1;
          } else if (format === 97) {
            const lum = UNIT_BYTE[imagePixels[base]!]!;
            cr = lum; cg = lum; cb = lum; ta = 1;
          } else if (format === 98) {
            const lum = UNIT_BYTE[imagePixels[base]!]!;
            cr = lum; cg = lum; cb = lum;
            ta = UNIT_BYTE[imagePixels[base + 3]!]!;
          } else if (format === 96) {
            cr = 0; cg = 0; cb = 0;
            ta = UNIT_BYTE[imagePixels[base + 3]!]!;
          } else {
            cr = UNIT_BYTE[imagePixels[base]!]!;
            cg = UNIT_BYTE[imagePixels[base + 1]!]!;
            cb = UNIT_BYTE[imagePixels[base + 2]!]!;
            ta = UNIT_BYTE[imagePixels[base + 3]!]!;
          }
          const ccR = info.blendR;
          const ccG = info.blendG;
          const ccB = info.blendB;
          let r = fr;
          let g = fg;
          let b = fb;
          let a = fa;
          switch (info.blend) {
            case 228: // REPLACE
              if (format === 96) {
                a = ta;
              } else if (format === 97) {
                r = cr; g = cg; b = cb;
              } else if (format === 98) {
                r = cr; g = cg; b = cb; a = ta;
              } else if (format === 99) {
                r = cr; g = cg; b = cb;
              } else {
                r = cr; g = cg; b = cb; a = ta;
              }
              break;
            case 227: // MODULATE
              if (format === 96) {
                a = fa * ta;
              } else if (format === 97 || format === 98) {
                r = fr * cr; g = fg * cg; b = fb * cb;
                a = format === 98 ? fa * ta : fa;
              } else if (format === 99) {
                r = fr * cr; g = fg * cg; b = fb * cb;
              } else {
                r = fr * cr; g = fg * cg; b = fb * cb; a = fa * ta;
              }
              break;
            case 226: // DECAL
              if (format === 99) {
                r = cr; g = cg; b = cb;
              } else if (format !== 96 && format !== 97 && format !== 98) {
                r = fr * (1 - ta) + cr * ta;
                g = fg * (1 - ta) + cg * ta;
                b = fb * (1 - ta) + cb * ta;
              }
              break;
            case 225: // BLEND
              if (format === 96) {
                a = fa * ta;
              } else if (format === 97 || format === 99) {
                r = fr * (1 - cr) + ccR * cr;
                g = fg * (1 - cg) + ccG * cg;
                b = fb * (1 - cb) + ccB * cb;
              } else {
                r = fr * (1 - cr) + ccR * cr;
                g = fg * (1 - cg) + ccG * cg;
                b = fb * (1 - cb) + ccB * cb;
                if (format === 98 || (format !== 97 && format !== 99)) a = fa * ta;
              }
              break;
            case 224: // ADD
              if (format === 96) {
                a = fa * ta;
              } else if (format === 97 || format === 99) {
                r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
              } else {
                r = clamp01(fr + cr); g = clamp01(fg + cg); b = clamp01(fb + cb);
                if (format === 98 || (format !== 97 && format !== 99)) a = fa * ta;
              }
              break;
            default:
              break;
          }
          fr = clamp01(r);
          fg = clamp01(g);
          fb = clamp01(b);
          fa = clamp01(a);
        }
      }
      // 雾：按相机距离把片段颜色插值到雾色。距离由投影后的 1/w 还原。
      if (hasFog) {
        const interpolatedInvW = den * invArea;
        if (interpolatedInvW > 1e-12) {
          const distance = 1 / interpolatedInvW;
          const fogFactor = fogLinear
            ? clamp01((fogFar - distance) / fogRange)
            : Math.exp(-fogDensity * distance);
          const invFog = 1 - fogFactor;
          fr = fr * fogFactor + fogRed * invFog;
          fg = fg * fogFactor + fogGreen * invFog;
          fb = fb * fogFactor + fogBlue * invFog;
        }
      }
      fa *= alphaFactor;
      if (alphaThreshold > 0 && fa < alphaThreshold) continue;
      if (depthWrite) depthBuffer[index] = depth;
      if (!colorWrite && !alphaWrite) continue;
      const pixelIndex = index * 4;
      const sr = clamp01(fr);
      const sg = clamp01(fg);
      const sb = clamp01(fb);
      const sa = clamp01(fa);
      let outR: number;
      let outG: number;
      let outB: number;
      let outA: number;
      if (blending === 68) { // REPLACE
        outR = sr; outG = sg; outB = sb; outA = sa;
      } else {
        const dr = UNIT_BYTE[pixels[pixelIndex]!]!;
        const dg = UNIT_BYTE[pixels[pixelIndex + 1]!]!;
        const db = UNIT_BYTE[pixels[pixelIndex + 2]!]!;
        const da = UNIT_BYTE[pixels[pixelIndex + 3]!]!;
        if (blending === 64) { // ALPHA
          const inv = 1 - sa;
          outA = sa + da * inv;
          const oa = outA > 0 ? outA : 1;
          outR = (sr * sa + dr * da * inv) / oa;
          outG = (sg * sa + dg * da * inv) / oa;
          outB = (sb * sa + db * da * inv) / oa;
        } else if (blending === 65) { // ALPHA_ADD
          outR = clamp01(dr + sr * sa);
          outG = clamp01(dg + sg * sa);
          outB = clamp01(db + sb * sa);
          outA = clamp01(da + sa);
        } else if (blending === 66) { // MODULATE
          outR = dr * sr; outG = dg * sg; outB = db * sb; outA = da * sa;
        } else { // MODULATE_X2
          outR = clamp01(2 * dr * sr);
          outG = clamp01(2 * dg * sg);
          outB = clamp01(2 * db * sb);
          outA = clamp01(2 * da * sa);
        }
      }
      if (colorWrite) {
        pixels[pixelIndex] = Math.round(outR * 255);
        pixels[pixelIndex + 1] = Math.round(outG * 255);
        pixels[pixelIndex + 2] = Math.round(outB * 255);
      }
      if (alphaWrite) pixels[pixelIndex + 3] = Math.round(outA * 255);
    }
  }
}

interface BackendVertexState {
  readonly runtime: Runtime;
  readonly vertexCount: number;
  readonly clipPos: Float64Array;
  readonly colors: Float32Array;
  readonly baseColors: Float32Array;
  readonly worldPositions: Float32Array;
  readonly uvs: Float32Array;
  readonly triangles: number[];
  readonly material: MaterialState | null;
  readonly lighting: LightingContext | undefined;
  readonly flatShading: boolean;
  readonly normalArray: VertexArrayState | null;
}

export interface M3gBackendDrawData {
  /** 每顶点 12 个 float：clip x,y,z,w · r,g,b,a · u0,v0,u1,v1。 */
  readonly vertices: Float32Array;
  readonly vertexCount: number;
  readonly textures: readonly TextureUnitInfo[];
}

function prepareBackendVertices(view: RenderView, call: DrawCall): BackendVertexState | null {
  const { runtime } = view;
  if (!call.vertices) throwJava(runtime, "java/lang/NullPointerException", "render vertices 为空");
  if (!call.triangles) throwJava(runtime, "java/lang/NullPointerException", "render triangles 为空");
  if (!call.appearance) throwJava(runtime, "java/lang/NullPointerException", "render appearance 为空");
  const vertices = call.vertices;
  const positions = vertices.positions;
  if (!positions) throwJava(runtime, "java/lang/NullPointerException", "VertexBuffer 缺少 positions");
  const vertexCount = vertices.vertexCount();
  const triangles = call.triangles.triangles;
  if (vertexCount === 0 || triangles.length === 0) return null;

  // 读取每个顶点的属性（不做复杂对象分配）。
  const clipPos = new Float64Array(vertexCount * 4);
  const colors = new Float32Array(vertexCount * 4);
  const baseColors = new Float32Array(vertexCount * 4);
  const worldPositions = new Float32Array(vertexCount * 3);
  const vertexNormals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 4);
  const material = call.appearance.material;
  const tracking = material ? material.vertexColorTracking && vertices.colors !== null : false;
  const materialColor = material ? rgbaFromArgb(material.diffuse) : null;
  const defaultColor = rgbaFromArgb(vertices.defaultColor);
  const posData = positions.data;
  const posScale = vertices.positionScale;
  const pBias = vertices.positionBias;
  const colorArray = vertices.colors;
  const normalArray = vertices.normals;
  const tex0 = vertices.texCoords[0] ?? null;
  const tex1 = vertices.texCoords[1] ?? null;
  const lighting = view.lighting;
  const normalSigned = normalArray
    ? normalArray.componentSize === 2
      ? (value: number): number => (value << 16) >> 16
      : (value: number): number => (value << 24) >> 24
    : null;
  const flatShading = (call.appearance.polygonMode ?? DEFAULT_POLYGON).shading === 164;
  const viewModel = matMul(view.viewMatrix, call.modelMatrix);
  const clipMatrix = matMul(view.projection, viewModel);
  const cm0 = clipMatrix[0]!;
  const cm1 = clipMatrix[1]!;
  const cm2 = clipMatrix[2]!;
  const cm3 = clipMatrix[3]!;
  const cm4 = clipMatrix[4]!;
  const cm5 = clipMatrix[5]!;
  const cm6 = clipMatrix[6]!;
  const cm7 = clipMatrix[7]!;
  const cm8 = clipMatrix[8]!;
  const cm9 = clipMatrix[9]!;
  const cm10 = clipMatrix[10]!;
  const cm11 = clipMatrix[11]!;
  const cm12 = clipMatrix[12]!;
  const cm13 = clipMatrix[13]!;
  const cm14 = clipMatrix[14]!;
  const cm15 = clipMatrix[15]!;
  const model = call.modelMatrix;
  const mm0 = model[0]!;
  const mm1 = model[1]!;
  const mm2 = model[2]!;
  const mm3 = model[3]!;
  const mm4 = model[4]!;
  const mm5 = model[5]!;
  const mm6 = model[6]!;
  const mm7 = model[7]!;
  const mm8 = model[8]!;
  const mm9 = model[9]!;
  const mm10 = model[10]!;
  const mm11 = model[11]!;

  for (let i = 0; i < vertexCount; i += 1) {
    const basePos = i * 3;
    let rawX = posData[basePos]!;
    let rawY = posData[basePos + 1]!;
    let rawZ = posData[basePos + 2]!;
    if (call.morph) {
      const baseX = rawX;
      const baseY = rawY;
      const baseZ = rawZ;
      for (let targetIndex = 0; targetIndex < call.morph.targets.length; targetIndex += 1) {
        const weight = call.morph.weights[targetIndex] ?? 0;
        if (weight === 0) continue;
        const target = call.morph.targets[targetIndex]!.positions;
        if (!target) continue;
        const tbase = i * 3;
        rawX += weight * (target.data[tbase]! - baseX);
        rawY += weight * (target.data[tbase + 1]! - baseY);
        rawZ += weight * (target.data[tbase + 2]! - baseZ);
      }
    }
    let ox = rawX * posScale + pBias[0]!;
    let oy = rawY * posScale + pBias[1]!;
    let oz = rawZ * posScale + pBias[2]!;
    if (call.skin) {
      let totalWeight = 0;
      let skinnedX = 0;
      let skinnedY = 0;
      let skinnedZ = 0;
      for (const binding of call.skin.bindings) {
        if (i < binding.firstVertex || i >= binding.firstVertex + binding.vertexCount) continue;
        if (binding.weight === 0) continue;
        const [dx, dy, dz] = matApply4(binding.deform, ox, oy, oz, 1);
        totalWeight += binding.weight;
        skinnedX += dx * binding.weight;
        skinnedY += dy * binding.weight;
        skinnedZ += dz * binding.weight;
      }
      if (totalWeight > 0) {
        ox = skinnedX / totalWeight;
        oy = skinnedY / totalWeight;
        oz = skinnedZ / totalWeight;
      }
    }
    const clipBase = i * 4;
    clipPos[clipBase] = cm0 * ox + cm1 * oy + cm2 * oz + cm3;
    clipPos[clipBase + 1] = cm4 * ox + cm5 * oy + cm6 * oz + cm7;
    clipPos[clipBase + 2] = cm8 * ox + cm9 * oy + cm10 * oz + cm11;
    clipPos[clipBase + 3] = cm12 * ox + cm13 * oy + cm14 * oz + cm15;
    const wx = mm0 * ox + mm1 * oy + mm2 * oz + mm3;
    const wy = mm4 * ox + mm5 * oy + mm6 * oz + mm7;
    const wz = mm8 * ox + mm9 * oy + mm10 * oz + mm11;
    worldPositions[i * 3] = wx;
    worldPositions[i * 3 + 1] = wy;
    worldPositions[i * 3 + 2] = wz;
    if (normalArray) {
      const ncomps = normalArray.numComponents;
      const nbase = i * ncomps;
      const nx = normalSigned!(normalArray.data[nbase] ?? 0);
      const ny = normalSigned!(normalArray.data[nbase + 1] ?? 0);
      const nz = normalSigned!(normalArray.data[nbase + 2] ?? 0);
      if (ncomps >= 3) {
        const tx = mm0 * nx + mm1 * ny + mm2 * nz;
        const ty = mm4 * nx + mm5 * ny + mm6 * nz;
        const tz = mm8 * nx + mm9 * ny + mm10 * nz;
        const length = Math.hypot(tx, ty, tz);
        if (length >= 1e-12) {
          vertexNormals[i * 3] = tx / length;
          vertexNormals[i * 3 + 1] = ty / length;
          vertexNormals[i * 3 + 2] = tz / length;
        }
      }
    }
    // 颜色：要么逐顶点，要么默认色
    let vr = defaultColor[0];
    let vg = defaultColor[1];
    let vb = defaultColor[2];
    let va = defaultColor[3];
    if (colorArray) {
      const comps = colorArray.numComponents;
      const cbase = i * comps;
      const r = ((colorArray.data[cbase] ?? 0) & 0xff) / 255;
      const g = ((colorArray.data[cbase + 1] ?? 0) & 0xff) / 255;
      const b = ((colorArray.data[cbase + 2] ?? 0) & 0xff) / 255;
      const a = comps === 4 ? ((colorArray.data[cbase + 3] ?? 0) & 0xff) / 255 : 1;
      if (!material) {
        vr = r; vg = g; vb = b; va = a;
      } else if (tracking) {
        vr = r; vg = g; vb = b; va = a;
      } else {
        const mc = materialColor!;
        vr = mc[0]; vg = mc[1]; vb = mc[2]; va = mc[3];
      }
    } else if (material && !tracking) {
      const mc = materialColor!;
      vr = mc[0]; vg = mc[1]; vb = mc[2]; va = mc[3];
    } else if (material && tracking) {
      // 顶点色跟踪时，默认色也被视为顶点色；使用 defaultColor
      vr = defaultColor[0]; vg = defaultColor[1]; vb = defaultColor[2]; va = defaultColor[3];
    }
    baseColors[i * 4] = vr;
    baseColors[i * 4 + 1] = vg;
    baseColors[i * 4 + 2] = vb;
    baseColors[i * 4 + 3] = va;
    if (lighting && normalArray && !flatShading) {
      const [lr, lg, lb, la] = shadeVertex(
        material,
        lighting,
        [vr, vg, vb, va],
        [vertexNormals[i * 3] ?? 0, vertexNormals[i * 3 + 1] ?? 0, vertexNormals[i * 3 + 2] ?? 0],
        [wx, wy, wz],
      );
      colors[i * 4] = lr;
      colors[i * 4 + 1] = lg;
      colors[i * 4 + 2] = lb;
      colors[i * 4 + 3] = la;
    } else {
      colors[i * 4] = vr;
      colors[i * 4 + 1] = vg;
      colors[i * 4 + 2] = vb;
      colors[i * 4 + 3] = va;
    }
    let su0 = 0;
    let sv0 = 0;
    let su1 = 0;
    let sv1 = 0;
    if (tex0) {
      const idx = i * tex0.array.numComponents;
      su0 = (tex0.array.data[idx] ?? 0) * tex0.scale + tex0.bias[0];
      sv0 = (tex0.array.data[idx + 1] ?? 0) * tex0.scale + tex0.bias[1];
    }
    if (tex1) {
      const idx = i * tex1.array.numComponents;
      su1 = (tex1.array.data[idx] ?? 0) * tex1.scale + tex1.bias[0];
      sv1 = (tex1.array.data[idx + 1] ?? 0) * tex1.scale + tex1.bias[1];
    }
    uvs[i * 4] = su0;
    uvs[i * 4 + 1] = sv0;
    uvs[i * 4 + 2] = su1;
    uvs[i * 4 + 3] = sv1;
  }

  return {
    runtime,
    vertexCount,
    clipPos,
    colors,
    baseColors,
    worldPositions,
    uvs,
    triangles,
    material,
    lighting,
    flatShading,
    normalArray,
  };
}

/**
 * 为可选 GPU 后端准备一份绘制数据：顶点变换、蒙皮、形态键与光照仍在 CPU
 * 完成（保证与软件光栅器同一套语义），光栅化/纹理/混合交给后端。
 */
export function prepareM3gBackendDraw(view: RenderView, call: DrawCall): M3gBackendDrawData {
  const data = prepareBackendVertices(view, call);
  if (!data) {
    return { vertices: new Float32Array(0), vertexCount: 0, textures: [] };
  }
  const {
    runtime,
    vertexCount,
    clipPos,
    colors,
    baseColors,
    worldPositions,
    uvs,
    triangles,
    material,
    lighting,
    flatShading,
    normalArray,
  } = data;
  const triangleCount = Math.floor(triangles.length / 3);
  const vertices = new Float32Array(triangleCount * 3 * 12);
  let offset = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const ia = triangles[t] ?? 0;
    const ib = triangles[t + 1] ?? 0;
    const ic = triangles[t + 2] ?? 0;
    if (ia < 0 || ib < 0 || ic < 0 || ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "IndexBuffer 引用了越界顶点");
    }
    let shade: Array<readonly [number, number, number, number]> | null = null;
    if (lighting && (flatShading || !normalArray)) {
      const p0 = [worldPositions[ia * 3] ?? 0, worldPositions[ia * 3 + 1] ?? 0, worldPositions[ia * 3 + 2] ?? 0];
      const p1 = [worldPositions[ib * 3] ?? 0, worldPositions[ib * 3 + 1] ?? 0, worldPositions[ib * 3 + 2] ?? 0];
      const p2 = [worldPositions[ic * 3] ?? 0, worldPositions[ic * 3 + 1] ?? 0, worldPositions[ic * 3 + 2] ?? 0];
      const ux = p1[0]! - p0[0]!;
      const uy = p1[1]! - p0[1]!;
      const uz = p1[2]! - p0[2]!;
      const vx = p2[0]! - p0[0]!;
      const vy = p2[1]! - p0[1]!;
      const vz = p2[2]! - p0[2]!;
      const face = normalize3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) ?? [0, 0, 1];
      shade = [ia, ib, ic].map((index) =>
        shadeVertex(
          material,
          lighting,
          [
            baseColors[index * 4] ?? 0,
            baseColors[index * 4 + 1] ?? 0,
            baseColors[index * 4 + 2] ?? 0,
            baseColors[index * 4 + 3] ?? 1,
          ],
          face,
          [
            worldPositions[index * 3] ?? 0,
            worldPositions[index * 3 + 1] ?? 0,
            worldPositions[index * 3 + 2] ?? 0,
          ],
        ),
      );
    }
    const tri = [ia, ib, ic] as const;
    // 软件光栅器在 SHADE_FLAT 下对整三角形取 v0 的颜色；后端也必须一致。
    const flatColor = flatShading ? (shade?.[0] ?? [colors[ia * 4] ?? 0, colors[ia * 4 + 1] ?? 0, colors[ia * 4 + 2] ?? 0, colors[ia * 4 + 3] ?? 1] as const) : null;
    for (let k = 0; k < 3; k += 1) {
      const index = tri[k]!;
      const ci = index * 4;
      const shaded = flatColor ?? shade?.[k];
      vertices[offset++] = clipPos[ci] ?? 0;
      vertices[offset++] = clipPos[ci + 1] ?? 0;
      vertices[offset++] = clipPos[ci + 2] ?? 0;
      vertices[offset++] = clipPos[ci + 3] ?? 0;
      vertices[offset++] = shaded?.[0] ?? colors[ci] ?? 0;
      vertices[offset++] = shaded?.[1] ?? colors[ci + 1] ?? 0;
      vertices[offset++] = shaded?.[2] ?? colors[ci + 2] ?? 0;
      vertices[offset++] = shaded?.[3] ?? colors[ci + 3] ?? 1;
      vertices[offset++] = uvs[ci] ?? 0;
      vertices[offset++] = uvs[ci + 1] ?? 0;
      vertices[offset++] = uvs[ci + 2] ?? 0;
      vertices[offset++] = uvs[ci + 3] ?? 0;
    }
  }
  return { vertices, vertexCount: triangleCount * 3, textures: buildTextureUnits(call) };
}

/** 处理一个子网格（一个 VertexBuffer + IndexBuffer + Appearance）。 */
export function drawSubmesh(view: RenderView, call: DrawCall): void {
  const data = prepareBackendVertices(view, call);
  if (!data) return;
  const {
    runtime,
    vertexCount,
    clipPos,
    colors,
    baseColors,
    worldPositions,
    uvs,
    triangles,
    material,
    lighting,
    flatShading,
    normalArray,
  } = data;

  const textureUnits = buildTextureUnits(call);
  const indices = triangles;
  // 非索引缓冲在这里已经是三角形三元组（IndexBuffer.triangles）。
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t] ?? 0;
    const ib = indices[t + 1] ?? 0;
    const ic = indices[t + 2] ?? 0;
    if (ia < 0 || ib < 0 || ic < 0 || ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "IndexBuffer 引用了越界顶点");
    }
    let shade: Array<readonly [number, number, number, number]> | null = null;
    if (lighting && (flatShading || !normalArray)) {
      const p0 = [worldPositions[ia * 3] ?? 0, worldPositions[ia * 3 + 1] ?? 0, worldPositions[ia * 3 + 2] ?? 0];
      const p1 = [worldPositions[ib * 3] ?? 0, worldPositions[ib * 3 + 1] ?? 0, worldPositions[ib * 3 + 2] ?? 0];
      const p2 = [worldPositions[ic * 3] ?? 0, worldPositions[ic * 3 + 1] ?? 0, worldPositions[ic * 3 + 2] ?? 0];
      const ux = p1[0]! - p0[0]!;
      const uy = p1[1]! - p0[1]!;
      const uz = p1[2]! - p0[2]!;
      const vx = p2[0]! - p0[0]!;
      const vy = p2[1]! - p0[1]!;
      const vz = p2[2]! - p0[2]!;
      const face = normalize3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) ?? [0, 0, 1];
      shade = [ia, ib, ic].map((index) =>
        shadeVertex(
          material,
          lighting,
          [
            baseColors[index * 4] ?? 0,
            baseColors[index * 4 + 1] ?? 0,
            baseColors[index * 4 + 2] ?? 0,
            baseColors[index * 4 + 3] ?? 1,
          ],
          face,
          [
            worldPositions[index * 3] ?? 0,
            worldPositions[index * 3 + 1] ?? 0,
            worldPositions[index * 3 + 2] ?? 0,
          ],
        ),
      );
    }
    fillClipVertex(CLIP_POOL_A[0]!, ia, clipPos, colors, uvs, shade?.[0]);
    fillClipVertex(CLIP_POOL_A[1]!, ib, clipPos, colors, uvs, shade?.[1]);
    fillClipVertex(CLIP_POOL_A[2]!, ic, clipPos, colors, uvs, shade?.[2]);
    const ca = CLIP_POOL_A[0]!;
    const cb = CLIP_POOL_A[1]!;
    const cc = CLIP_POOL_A[2]!;
    let polygonCount: number;
    // 绝大多数三角形完全在近/远裁剪面内，直接跳过两次裁剪与池拷贝。
    if (
      ca.z + ca.w >= 0 &&
      cb.z + cb.w >= 0 &&
      cc.z + cc.w >= 0 &&
      ca.w - ca.z >= 0 &&
      cb.w - cb.z >= 0 &&
      cc.w - cc.z >= 0
    ) {
      polygonCount = 3;
    } else {
      polygonCount = clipPolygonInto(CLIP_POOL_A, 3, CLIP_NEAR, CLIP_POOL_B); // near: z + w >= 0
      if (polygonCount < 3) continue;
      polygonCount = clipPolygonInto(CLIP_POOL_B, polygonCount, CLIP_FAR, CLIP_POOL_A); // far: w - z >= 0
      if (polygonCount < 3) continue;
    }
    let projectedCount = 0;
    let projectOk = true;
    for (let i = 0; i < polygonCount; i += 1) {
      if (!projectVertexInto(CLIP_POOL_A[i]!, view, SCREEN_POOL[i]!)) {
        projectOk = false;
        break;
      }
      projectedCount += 1;
    }
    if (!projectOk || projectedCount < 3) continue;
    for (let i = 1; i + 1 < projectedCount; i += 1) {
      rasterizeTriangle(
        view,
        SCREEN_POOL[0]!,
        SCREEN_POOL[i]!,
        SCREEN_POOL[i + 1]!,
        call,
        textureUnits,
      );
    }
  }
}

/**
 * 绘制 Sprite3D。
 *
 * Sprite 始终面向屏幕：把节点原点投影到屏幕后，按裁剪区尺寸铺一个矩形。
 * `isScaled` 为真时再乘节点世界缩放；否则 1 个单位就是 1 像素。
 * 深度取节点原点的投影深度，并参与 z-buffer 测试/写入。
 */
export function drawSprite(view: RenderView, call: SpriteDrawCall): void {
  const { target, viewport } = view;
  const image = call.image;
  const [cropX, cropY, cropW, cropH] = call.crop;
  const srcX = Math.max(0, cropX | 0);
  const srcY = Math.max(0, cropY | 0);
  const srcW = cropW > 0 ? Math.min(cropW | 0, image.width - srcX) : image.width;
  const srcH = cropH > 0 ? Math.min(cropH | 0, image.height - srcY) : image.height;
  if (srcW <= 0 || srcH <= 0) return;

  const [wx, wy, wz] = transformPoint(call.modelMatrix, 0, 0, 0);
  const [vx, vy, vz] = transformPoint(view.viewMatrix, wx, wy, wz);
  const [cx, cy, cz, cw] = matApply4(view.projection, vx, vy, vz, 1);
  if (!(cw > 1e-6)) return;
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  const centerX = viewport.x + 0.5 * (ndcX + 1) * viewport.width;
  const centerY = viewport.y + 0.5 * (1 - ndcY) * viewport.height;
  const depth = view.depthNear + 0.5 * (ndcZ + 1) * (view.depthFar - view.depthNear);

  let width = srcW;
  let height = srcH;
  if (call.scaled) {
    const sx = Math.hypot(call.modelMatrix[0] ?? 1, call.modelMatrix[4] ?? 0, call.modelMatrix[8] ?? 0);
    const sy = Math.hypot(call.modelMatrix[1] ?? 0, call.modelMatrix[5] ?? 1, call.modelMatrix[9] ?? 0);
    width *= sx;
    height *= sy;
  }
  if (!(width > 0) || !(height > 0)) return;

  const left = centerX - width / 2;
  const top = centerY - height / 2;
  const minX = Math.max(viewport.clipX, Math.floor(left));
  const maxX = Math.min(viewport.clipX + viewport.clipWidth - 1, Math.ceil(left + width) - 1);
  const minY = Math.max(viewport.clipY, Math.floor(top));
  const maxY = Math.min(viewport.clipY + viewport.clipHeight - 1, Math.ceil(top + height) - 1);
  if (minX > maxX || minY > maxY) return;

  const composite = call.appearance?.compositingMode ?? DEFAULT_COMPOSITING;
  const depthEnabled = target.depthEnabled;
  const depthTest = depthEnabled && composite.depthTest;
  const depthWrite = depthEnabled && composite.depthWrite;
  const alphaThreshold = composite.alphaThreshold;
  const blending = composite.blending;
  const colorWrite = composite.colorWrite;
  const alphaWrite = composite.alphaWrite;
  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const targetWidth = target.width;

  for (let py = minY; py <= maxY; py += 1) {
    const v = (py + 0.5 - top) / height;
    const sy = Math.min(srcY + srcH - 1, Math.max(srcY, Math.floor(srcY + v * srcH)));
    for (let px = minX; px <= maxX; px += 1) {
      const u = (px + 0.5 - left) / width;
      const sx = Math.min(srcX + srcW - 1, Math.max(srcX, Math.floor(srcX + u * srcW)));
      const index = py * targetWidth + px;
      if (depthTest && depth >= (depthBuffer[index] ?? 1)) continue;
      let sr = (image.pixels[(sy * image.width + sx) * 4] ?? 0) / 255;
      let sg = (image.pixels[(sy * image.width + sx) * 4 + 1] ?? 0) / 255;
      let sb = (image.pixels[(sy * image.width + sx) * 4 + 2] ?? 0) / 255;
      let sa = (image.pixels[(sy * image.width + sx) * 4 + 3] ?? 0) / 255;
      sa *= call.alphaFactor;
      if (alphaThreshold > 0 && sa < alphaThreshold) continue;
      if (depthWrite) depthBuffer[index] = depth;
      if (!colorWrite && !alphaWrite) continue;
      const pixelIndex = index * 4;
      let outR = sr;
      let outG = sg;
      let outB = sb;
      let outA = sa;
      if (blending !== 68) {
        const dr = (pixels[pixelIndex] ?? 0) / 255;
        const dg = (pixels[pixelIndex + 1] ?? 0) / 255;
        const db = (pixels[pixelIndex + 2] ?? 0) / 255;
        const da = (pixels[pixelIndex + 3] ?? 0) / 255;
        if (blending === 64) {
          const inv = 1 - sa;
          outA = sa + da * inv;
          const oa = outA > 0 ? outA : 1;
          outR = (sr * sa + dr * da * inv) / oa;
          outG = (sg * sa + dg * da * inv) / oa;
          outB = (sb * sa + db * da * inv) / oa;
        } else if (blending === 65) {
          outR = clamp01(dr + sr * sa);
          outG = clamp01(dg + sg * sa);
          outB = clamp01(db + sb * sa);
          outA = clamp01(da + sa);
        } else if (blending === 66) {
          outR = dr * sr;
          outG = dg * sg;
          outB = db * sb;
          outA = da * sa;
        } else {
          outR = clamp01(2 * dr * sr);
          outG = clamp01(2 * dg * sg);
          outB = clamp01(2 * db * sb);
          outA = clamp01(2 * da * sa);
        }
      }
      if (colorWrite) {
        pixels[pixelIndex] = Math.round(clamp01(outR) * 255);
        pixels[pixelIndex + 1] = Math.round(clamp01(outG) * 255);
        pixels[pixelIndex + 2] = Math.round(clamp01(outB) * 255);
      }
      if (alphaWrite) pixels[pixelIndex + 3] = Math.round(clamp01(outA) * 255);
    }
  }
}

/** 用 Background 清空当前可见视口；background 为 null 时用规范默认（透明黑 + 深度 1）。 */
export function clearViewport(
  target: RenderTarget,
  viewport: RenderViewport,
  background: BackgroundState | null,
  targetFormat: number | null,
): void {
  const colorClear = background ? background.colorClearEnabled : true;
  const depthClear = background ? background.depthClearEnabled : true;
  if (!colorClear && !depthClear) return;
  const color = background ? background.color : 0;
  const red = (color >>> 16) & 0xff;
  const green = (color >>> 8) & 0xff;
  const blue = color & 0xff;
  const alpha = targetFormat === 99 ? 255 : (color >>> 24) & 255;

  const x0 = viewport.clipX;
  const y0 = viewport.clipY;
  const x1 = x0 + viewport.clipWidth;
  const y1 = y0 + viewport.clipHeight;
  if (x0 >= x1 || y0 >= y1) return;

  const imageModeX = background?.image ? background.modeX : 0;
  const imageModeY = background?.image ? background.modeY : 0;
  const backgroundImage = background?.image ?? null;
  const crop = background?.crop ?? [0, 0, 0, 0];
  const useBackgroundImage = Boolean(
    backgroundImage &&
      backgroundImage.width > 0 &&
      backgroundImage.height > 0 &&
      crop[2] > 0 &&
      crop[3] > 0 &&
      viewport.clipWidth > 0 &&
      viewport.clipHeight > 0,
  );

  const pixels = target.pixels;
  const depthBuffer = target.depth;
  const width = target.width;
  const columns = x1 - x0;
  const bgPixels = backgroundImage?.pixels;
  const bgWidth = backgroundImage?.width ?? 0;
  const bgHeight = backgroundImage?.height ?? 0;
  const bgAlphaMode = targetFormat === 99;

  // 背景图需要逐像素采样；列方向只依赖 x，预先算好，避免每行重复除法和取整。
  let bgSx: Int32Array | undefined;
  let bgSxValid: Uint8Array | undefined;
  if (colorClear && useBackgroundImage) {
    bgSx = new Int32Array(columns);
    bgSxValid = new Uint8Array(columns);
    for (let column = 0; column < columns; column += 1) {
      const x = x0 + column;
      const srcXReal = crop[0] + ((x - viewport.clipX + 0.5) / viewport.clipWidth) * crop[2];
      const raw = Math.floor(srcXReal);
      const sx = imageModeX === 33 ? ((raw % bgWidth) + bgWidth) % bgWidth : Math.max(0, Math.min(bgWidth - 1, raw));
      bgSx[column] = sx;
      bgSxValid[column] =
        sx >= 0 && sx < bgWidth && (imageModeX === 33 || (raw >= 0 && raw < bgWidth)) ? 1 : 0;
    }
  }

  let rowPattern: Uint8ClampedArray | undefined;
  if (colorClear) {
    rowPattern = new Uint8ClampedArray(columns * 4);
    for (let offset = 0; offset < rowPattern.length; offset += 4) {
      rowPattern[offset] = red;
      rowPattern[offset + 1] = green;
      rowPattern[offset + 2] = blue;
      rowPattern[offset + 3] = alpha;
    }
  }

  if (colorClear) {
    for (let y = y0; y < y1; y += 1) {
      const dstOffset = (y * width + x0) * 4;
      let wrote = false;
      if (useBackgroundImage && bgPixels && bgSx && bgSxValid) {
        const rawY = Math.floor(crop[1] + ((y - viewport.clipY + 0.5) / viewport.clipHeight) * crop[3]);
        const sy =
          imageModeY === 33
            ? ((rawY % bgHeight) + bgHeight) % bgHeight
            : Math.max(0, Math.min(bgHeight - 1, rawY));
        const syValid = sy >= 0 && sy < bgHeight && (imageModeY === 33 || (rawY >= 0 && rawY < bgHeight));
        if (syValid) {
          const rowBase = sy * bgWidth;
          for (let column = 0; column < columns; column += 1) {
            const dst = dstOffset + column * 4;
            if (bgSxValid[column] === 1) {
              const src = (rowBase + bgSx[column]!) * 4;
              pixels[dst] = bgPixels[src] ?? 0;
              pixels[dst + 1] = bgPixels[src + 1] ?? 0;
              pixels[dst + 2] = bgPixels[src + 2] ?? 0;
              pixels[dst + 3] = bgAlphaMode ? 255 : (bgPixels[src + 3] ?? 255);
            } else {
              pixels[dst] = red;
              pixels[dst + 1] = green;
              pixels[dst + 2] = blue;
              pixels[dst + 3] = alpha;
            }
          }
          wrote = true;
        }
      }
      if (!wrote) pixels.set(rowPattern!, dstOffset);
    }
  }

  if (depthClear && target.depthEnabled) {
    if (x0 === 0 && x1 === width) {
      depthBuffer.fill(1, y0 * width, y1 * width);
    } else {
      for (let y = y0; y < y1; y += 1) {
        depthBuffer.fill(1, y * width + x0, y * width + x1);
      }
    }
  }
}
