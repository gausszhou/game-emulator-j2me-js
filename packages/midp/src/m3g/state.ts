import { identity, composeTransform, type Mat4, type Quat, type Vec3 } from "./math.ts";

/**
 * M3G 原生对象状态。
 *
 * Java 句柄只是壳：所有场景图数据存在这些 JS 对象里，通过 `Runtime.hostAt`
 * 互相引用。这样渲染、Loader 与动画都不碰 DOM，Node 与浏览器走同一套实现。
 */
export class Object3DState {
  readonly handle: number;
  userID = 0;
  userObject = 0;
  /** 关联的 AnimationTrack（M3G-3）；Loader / API 都可挂载。 */
  animationTracks: AnimationTrackState[] = [];

  constructor(handle: number) {
    this.handle = handle;
  }
}

export class TransformState {
  readonly handle: number;
  matrix: Mat4;

  constructor(handle: number, matrix: Mat4 = identity()) {
    this.handle = handle;
    this.matrix = matrix;
  }
}

export class TransformableState extends Object3DState {
  translation: Vec3 = [0, 0, 0];
  scale: Vec3 = [1, 1, 1];
  /** 朝向四元数 (x, y, z, w)。 */
  orientation: Quat = [0, 0, 0, 1];
  generalTransform: Mat4 = identity();

  compositeMatrix(): Mat4 {
    return composeTransform(this.translation, this.orientation, this.scale, this.generalTransform);
  }
}

export class NodeState extends TransformableState {
  parent: GroupState | null = null;
  renderingEnabled = true;
  pickingEnabled = true;
  alphaFactor = 1;
  scope = -1;
  zRef: NodeState | null = null;
  yRef: NodeState | null = null;
  zTarget = 144; // Node.NONE
  yTarget = 144;
}

export class GroupState extends NodeState {
  children: NodeState[] = [];
}

export class WorldState extends GroupState {
  activeCamera: CameraState | null = null;
  background: BackgroundState | null = null;
}

export class CameraState extends NodeState {
  projectionType = 48; // GENERIC
  projectionMatrix: Mat4 = identity();
  projectionParams: [number, number, number, number] | null = null;
}

export class MeshState extends NodeState {
  vertexBuffer: VertexBufferState | null = null;
  submeshes: Array<{ indexBuffer: IndexBufferState; appearance: AppearanceState | null }> = [];
}

export class SkinnedMeshState extends MeshState {
  skeleton: GroupState | null = null;
  boneRefs: Array<{
    node: NodeState;
    firstVertex: number;
    vertexCount: number;
    weight: number;
  }> = [];
  /** addTransform / 首次渲染时记录的绑定姿态（world 矩阵）。 */
  bindTransforms = new Map<NodeState, Mat4>();
}

export class MorphingMeshState extends MeshState {
  morphTargets: Array<{ vertexBuffer: VertexBufferState; initialWeight: number }> = [];
  weights: number[] = [];
}

export class Sprite3DState extends NodeState {
  image: Image2DState | null = null;
  appearance: AppearanceState | null = null;
  scaled = false;
  crop: [number, number, number, number] = [0, 0, 0, 0];
}

export class BackgroundState extends Object3DState {
  color = 0;
  image: Image2DState | null = null;
  modeX = 32; // BORDER
  modeY = 32;
  crop: [number, number, number, number] = [0, 0, 0, 0];
  depthClearEnabled = true;
  colorClearEnabled = true;
}

export class MaterialState extends Object3DState {
  ambient = 0x00333333;
  diffuse = 0xffcccccc;
  emissive = 0x00000000;
  specular = 0x00000000;
  shininess = 0;
  vertexColorTracking = false;
}

export class PolygonModeState extends Object3DState {
  culling = 160; // CULL_BACK
  shading = 165; // SHADE_SMOOTH
  winding = 168; // WINDING_CCW
  twoSidedLighting = false;
  localCameraLighting = false;
  perspectiveCorrection = false;
}

export class CompositingModeState extends Object3DState {
  blending = 68; // REPLACE
  alphaThreshold = 0;
  depthOffsetFactor = 0;
  depthOffsetUnits = 0;
  depthTest = true;
  depthWrite = true;
  colorWrite = true;
  alphaWrite = true;
}

export class AppearanceState extends Object3DState {
  layer = 0;
  compositingMode: CompositingModeState | null = null;
  fog: FogState | null = null;
  polygonMode: PolygonModeState | null = null;
  material: MaterialState | null = null;
  textures: Array<Texture2DState | null> = [null, null];
}

export class Texture2DState extends TransformableState {
  image: Image2DState | null = null;
  blendColor = 0;
  blending = 227; // FUNC_MODULATE
  wrapS = 241; // WRAP_REPEAT
  wrapT = 241;
  levelFilter = 208; // FILTER_BASE_LEVEL
  imageFilter = 210; // FILTER_NEAREST
}

export function imageFormatComponents(format: number): number {
  switch (format) {
    case 96: // ALPHA
    case 97: // LUMINANCE
      return 1;
    case 98: // LUMINANCE_ALPHA
      return 2;
    case 99: // RGB
      return 3;
    case 100: // RGBA
      return 4;
    default:
      return 0;
  }
}

/** 把某种 M3G 像素格式的原始字节转换成内部 RGBA 缓冲。 */
export function decodeImageComponents(
  format: number,
  width: number,
  height: number,
  bytes: Uint8Array,
  palette?: Uint8Array,
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const comps = imageFormatComponents(format);
  if (palette && palette.length > 0) {
    for (let i = 0; i < width * height; i += 1) {
      const index = bytes[i] ?? 0;
      const base = index * comps;
      const entry = splitPixel(format, palette, base);
      pixels.set(entry, i * 4);
    }
    return pixels;
  }
  for (let i = 0; i < width * height; i += 1) {
    const base = i * comps;
    const entry = splitPixel(format, bytes, base);
    pixels.set(entry, i * 4);
  }
  return pixels;
}

function splitPixel(format: number, data: Uint8Array, base: number): [number, number, number, number] {
  switch (format) {
    case 96: { // ALPHA
      const a = data[base] ?? 0;
      return [255, 255, 255, a];
    }
    case 97: { // LUMINANCE
      const l = data[base] ?? 0;
      return [l, l, l, 255];
    }
    case 98: { // LUMINANCE_ALPHA
      const l = data[base] ?? 0;
      return [l, l, l, data[base + 1] ?? 255];
    }
    case 99: { // RGB
      return [data[base] ?? 0, data[base + 1] ?? 0, data[base + 2] ?? 0, 255];
    }
    case 100: { // RGBA
      return [data[base] ?? 0, data[base + 1] ?? 0, data[base + 2] ?? 0, data[base + 3] ?? 255];
    }
    default:
      return [0, 0, 0, 255];
  }
}

export class Image2DState extends Object3DState {
  format: number;
  width: number;
  height: number;
  mutable: boolean;
  pixels: Uint8ClampedArray;
  /** 像素内容版本号；M3G 后端据此决定是否重新上传纹理。 */
  revision = 0;

  constructor(
    handle: number,
    format: number,
    width: number,
    height: number,
    mutable: boolean,
    pixels?: Uint8ClampedArray,
  ) {
    super(handle);
    this.format = format;
    this.width = width;
    this.height = height;
    this.mutable = mutable;
    this.pixels = pixels ?? new Uint8ClampedArray(width * height * 4);
  }
}

export class VertexArrayState extends Object3DState {
  numVertices: number;
  numComponents: number;
  componentSize: number;
  data: Int32Array;
  /** 顶点数据版本；WebGL 几何缓存据此判断是否需要重新上传。 */
  revision = 0;

  constructor(
    handle: number,
    numVertices: number,
    numComponents: number,
    componentSize: number,
  ) {
    super(handle);
    this.numVertices = numVertices;
    this.numComponents = numComponents;
    this.componentSize = componentSize;
    this.data = new Int32Array(numVertices * numComponents);
  }
}

export class VertexBufferState extends Object3DState {
  positions: VertexArrayState | null = null;
  positionScale = 1;
  positionBias: Vec3 = [0, 0, 0];
  normals: VertexArrayState | null = null;
  colors: VertexArrayState | null = null;
  defaultColor = 0xffffffff;
  texCoords: Array<{ array: VertexArrayState; scale: number; bias: Vec3 } | null> = new Array(8).fill(null);
  /** 属性配置版本；setPositions/setNormals/setColors/setTexCoords 等变更时递增。 */
  revision = 0;

  vertexCount(): number {
    return (
      this.positions?.numVertices ??
      this.normals?.numVertices ??
      this.colors?.numVertices ??
      this.texCoords.find((entry) => entry !== null)?.array.numVertices ??
      0
    );
  }

  allArrays(): Array<VertexArrayState | null> {
    const arrays: Array<VertexArrayState | null> = [
      this.positions,
      this.normals,
      this.colors,
    ];
    for (const entry of this.texCoords) arrays.push(entry?.array ?? null);
    return arrays;
  }
}

export class IndexBufferState extends Object3DState {
  triangles: number[];

  constructor(handle: number, triangles: number[] = []) {
    super(handle);
    this.triangles = triangles;
  }
}

export class AnimationControllerState extends Object3DState {
  speed = 1;
  weight = 1;
  activeIntervalStart = 0;
  activeIntervalEnd = 0x7fffffff;
  referenceSequenceTime = 0;
  referenceWorldTime = 0;
}

export class KeyframeSequenceState extends Object3DState {
  numKeyframes: number;
  numComponents: number;
  interpolation: number;
  duration = 1;
  repeatMode = 192; // CONSTANT
  validRangeFirst = 0;
  validRangeLast = 0;
  keyTimes: number[] = [];
  keyValues: number[][] = [];

  constructor(handle: number, numKeyframes: number, numComponents: number, interpolation: number) {
    super(handle);
    this.numKeyframes = numKeyframes;
    this.numComponents = numComponents;
    this.interpolation = interpolation;
  }
}

export class AnimationTrackState extends Object3DState {
  keyframeSequence: KeyframeSequenceState | null = null;
  controller: AnimationControllerState | null = null;
  property: number;

  constructor(handle: number, keyframeSequence: KeyframeSequenceState | null, property: number) {
    super(handle);
    this.keyframeSequence = keyframeSequence;
    this.property = property;
  }
}

export class FogState extends Object3DState {
  color = 0;
  mode = 80; // EXPONENTIAL
  density = 1;
  near = 0;
  far = 1;
}

export class RayIntersectionState {
  readonly handle: number;
  rayOrigin: Vec3 = [0, 0, 0];
  rayDirection: Vec3 = [0, 0, 1];
  intersected: NodeState | null = null;
  submeshIndex = 0;
  distance = 0;
  normal: Vec3 = [0, 0, 1];
  textureS: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  textureT: number[] = [0, 0, 0, 0, 0, 0, 0, 0];

  constructor(handle: number) {
    this.handle = handle;
  }
}

export class LightState extends NodeState {
  attenuationConstant = 1;
  attenuationLinear = 0;
  attenuationQuadratic = 0;
  color = 0xffffff;
  mode = 128; // AMBIENT
  intensity = 1;
  spotAngle = 45;
  spotExponent = 0;
}
