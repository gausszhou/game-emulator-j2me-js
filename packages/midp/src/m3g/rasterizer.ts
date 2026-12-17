import type { Runtime } from "@gausszhou/j2me-cldc";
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

const DEFAULT_POLYGON = new PolygonModeState(0);
const DEFAULT_COMPOSITING = new CompositingModeState(0);
const CLIP_NEAR: readonly [number, number, number, number] = [0, 0, 1, 1];
const CLIP_FAR: readonly [number, number, number, number] = [0, 0, -1, 1];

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

function interpolateClipVertex(a: ClipVertex, b: ClipVertex, t: number): ClipVertex {
  const lerp = (av: number, bv: number): number => av + (bv - av) * t;
  return {
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    z: lerp(a.z, b.z),
    w: lerp(a.w, b.w),
    r: lerp(a.r, b.r),
    g: lerp(a.g, b.g),
    b: lerp(a.b, b.b),
    a: lerp(a.a, b.a),
    u0: lerp(a.u0, b.u0),
    v0: lerp(a.v0, b.v0),
    u1: lerp(a.u1, b.u1),
    v1: lerp(a.v1, b.v1),
  };
}

/** Sutherland-Hodgman：按平面 A*x+B*y+C*z+D*w >= 0 裁剪多边形。 */
function clipPolygon(
  vertices: readonly ClipVertex[],
  plane: readonly [number, number, number, number],
): readonly ClipVertex[] {
  if (vertices.length === 0) return [];
  const [A, B, C, D] = plane;
  const distance = (v: ClipVertex): number => A * v.x + B * v.y + C * v.z + D * v.w;
  let allInside = true;
  for (const vertex of vertices) {
    if (distance(vertex) < 0) {
      allInside = false;
      break;
    }
  }
  if (allInside) return vertices;
  const output: ClipVertex[] = [];
  let previous = vertices[vertices.length - 1]!;
  let previousDistance = distance(previous);
  for (const current of vertices) {
    const currentDistance = distance(current);
    const currentInside = currentDistance >= 0;
    const previousInside = previousDistance >= 0;
    if (currentInside !== previousInside) {
      const t = previousDistance / (previousDistance - currentDistance);
      output.push(interpolateClipVertex(previous, current, t));
    }
    if (currentInside) output.push(current);
    previous = current;
    previousDistance = currentDistance;
  }
  return output;
}

function projectVertex(v: ClipVertex, view: RenderView): ScreenVertex | null {
  if (!(v.w > 1e-6)) return null;
  const invW = 1 / v.w;
  const ndcX = v.x * invW;
  const ndcY = v.y * invW;
  const ndcZ = v.z * invW;
  const vp = view.viewport;
  const x = vp.x + 0.5 * (ndcX + 1) * vp.width;
  const y = vp.y + 0.5 * (1 - ndcY) * vp.height;
  const depth = view.depthNear + 0.5 * (ndcZ + 1) * (view.depthFar - view.depthNear);
  return {
    x,
    y,
    depth,
    invW,
    r: v.r,
    g: v.g,
    b: v.b,
    a: v.a,
    u0: v.u0,
    v0: v.v0,
    u1: v.u1,
    v1: v.v1,
    riw: v.r * invW,
    giw: v.g * invW,
    biw: v.b * invW,
    aiw: v.a * invW,
    u0iw: v.u0 * invW,
    v0iw: v.v0 * invW,
    u1iw: v.u1 * invW,
    v1iw: v.v1 * invW,
  };
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 每个绘制调用预计算一次纹理单元，避免每个三角形重复构造对象。 */
function buildTextureUnits(call: DrawCall): TextureUnitInfo[] {
  const textures: TextureUnitInfo[] = [];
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
    textures.push({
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
    });
  }
  return textures;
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
  const needDen = !flat || textureCount > 0 || hasFog;

  // 边缘函数对 y 的偏导用于逐行推进。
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
        if (textureCount > 0) {
          u0 = v0.u0; v0t = v0.v0; u1 = v0.u1; v1t = v0.v1;
        }
      } else {
        const invDen = 1 / den;
        fr = (b0 * v0.riw + b1 * v1.riw + b2 * v2.riw) * invDen;
        fg = (b0 * v0.giw + b1 * v1.giw + b2 * v2.giw) * invDen;
        fb = (b0 * v0.biw + b1 * v1.biw + b2 * v2.biw) * invDen;
        fa = (b0 * v0.aiw + b1 * v1.aiw + b2 * v2.aiw) * invDen;
        if (textureCount > 0) {
          u0 = (b0 * v0.u0iw + b1 * v1.u0iw + b2 * v2.u0iw) * invDen;
          v0t = (b0 * v0.v0iw + b1 * v1.v0iw + b2 * v2.v0iw) * invDen;
          u1 = (b0 * v0.u1iw + b1 * v1.u1iw + b2 * v2.u1iw) * invDen;
          v1t = (b0 * v0.v1iw + b1 * v1.v1iw + b2 * v2.v1iw) * invDen;
        }
      }

      // 纹理单元 0/1。采样、矩阵变换与混合全部用标量计算：
      // 旧实现在这里每个像素分配 2–3 个临时数组，是光栅器最主要的 GC 来源。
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
        if (info.repeatS) tx = ((tx % imageWidth) + imageWidth) % imageWidth;
        else tx = Math.max(0, Math.min(imageWidth - 1, tx));
        let ty = Math.floor(tv * imageHeight);
        if (info.repeatT) ty = ((ty % imageHeight) + imageHeight) % imageHeight;
        else ty = Math.max(0, Math.min(imageHeight - 1, ty));
        const base = (ty * imageWidth + tx) * 4;
        const imagePixels = info.pixels;
        const pixR = imagePixels[base]! / 255;
        const pixG = imagePixels[base + 1]! / 255;
        const pixB = imagePixels[base + 2]! / 255;
        const pixA = imagePixels[base + 3]! / 255;
        const format = info.format;
        let cr = pixR;
        let cg = pixG;
        let cb = pixB;
        let ta = pixA;
        if (format === 96) {
          cr = 0; cg = 0; cb = 0; ta = pixA;
        } else if (format === 97) {
          cr = pixR; cg = pixR; cb = pixR; ta = 1;
        } else if (format === 98) {
          cr = pixR; cg = pixR; cb = pixR; ta = pixA;
        } else if (format === 99) {
          cr = pixR; cg = pixG; cb = pixB; ta = 1;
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
        const dr = pixels[pixelIndex]! / 255;
        const dg = pixels[pixelIndex + 1]! / 255;
        const db = pixels[pixelIndex + 2]! / 255;
        const da = pixels[pixelIndex + 3]! / 255;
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

/** 处理一个子网格（一个 VertexBuffer + IndexBuffer + Appearance）。 */

export interface BackendVertexState {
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
      const signed = (value: number): number =>
        normalArray.componentSize === 2 ? (value << 16) >> 16 : (value << 24) >> 24;
      const nx = signed(normalArray.data[nbase] ?? 0);
      const ny = signed(normalArray.data[nbase + 1] ?? 0);
      const nz = signed(normalArray.data[nbase + 2] ?? 0);
      if (ncomps >= 3) {
        const [tx, ty, tz] = transformDirection(call.modelMatrix, nx, ny, nz);
        const normal = normalize3(tx, ty, tz);
        if (normal) {
          vertexNormals[i * 3] = normal[0];
          vertexNormals[i * 3 + 1] = normal[1];
          vertexNormals[i * 3 + 2] = normal[2];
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

export function drawSubmesh(view: RenderView, call: DrawCall): void {
  const { runtime } = view;
  if (!call.vertices) throwJava(runtime, "java/lang/NullPointerException", "render vertices 为空");
  if (!call.triangles) throwJava(runtime, "java/lang/NullPointerException", "render triangles 为空");
  if (!call.appearance) throwJava(runtime, "java/lang/NullPointerException", "render appearance 为空");
  const vertices = call.vertices;
  const positions = vertices.positions;
  if (!positions) throwJava(runtime, "java/lang/NullPointerException", "VertexBuffer 缺少 positions");
  const vertexCount = vertices.vertexCount();
  const triangles = call.triangles.triangles;
  if (vertexCount === 0 || triangles.length === 0) return;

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
      const signed = (value: number): number =>
        normalArray.componentSize === 2 ? (value << 16) >> 16 : (value << 24) >> 24;
      const nx = signed(normalArray.data[nbase] ?? 0);
      const ny = signed(normalArray.data[nbase + 1] ?? 0);
      const nz = signed(normalArray.data[nbase + 2] ?? 0);
      if (ncomps >= 3) {
        const [tx, ty, tz] = transformDirection(call.modelMatrix, nx, ny, nz);
        const normal = normalize3(tx, ty, tz);
        if (normal) {
          vertexNormals[i * 3] = normal[0];
          vertexNormals[i * 3 + 1] = normal[1];
          vertexNormals[i * 3 + 2] = normal[2];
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

  const makeClipVertex = (
    index: number,
    shaded?: readonly [number, number, number, number],
  ): ClipVertex => {
    const ci = index * 4;
    return {
      x: clipPos[ci] ?? 0,
      y: clipPos[ci + 1] ?? 0,
      z: clipPos[ci + 2] ?? 0,
      w: clipPos[ci + 3] ?? 0,
      r: shaded?.[0] ?? colors[ci] ?? 0,
      g: shaded?.[1] ?? colors[ci + 1] ?? 0,
      b: shaded?.[2] ?? colors[ci + 2] ?? 0,
      a: shaded?.[3] ?? colors[ci + 3] ?? 1,
      u0: uvs[ci] ?? 0,
      v0: uvs[ci + 1] ?? 0,
      u1: uvs[ci + 2] ?? 0,
      v1: uvs[ci + 3] ?? 0,
    };
  };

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
    let polygon: readonly ClipVertex[] = [
      makeClipVertex(ia, shade?.[0]),
      makeClipVertex(ib, shade?.[1]),
      makeClipVertex(ic, shade?.[2]),
    ];
    polygon = clipPolygon(polygon, CLIP_NEAR); // near: z + w >= 0
    if (polygon.length < 3) continue;
    polygon = clipPolygon(polygon, CLIP_FAR); // far: w - z >= 0
    if (polygon.length < 3) continue;
    const projected: ScreenVertex[] = [];
    for (const vertex of polygon) {
      const screen = projectVertex(vertex, view);
      if (!screen) { projected.length = 0; break; }
      projected.push(screen);
    }
    if (projected.length < 3) continue;
    for (let i = 1; i + 1 < projected.length; i += 1) {
      rasterizeTriangle(view, projected[0]!, projected[i]!, projected[i + 1]!, call, textureUnits);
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
