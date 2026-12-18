import {
  ClassFile,
  ConstantPool,
  JavaException,
  diagnostics,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import { Graphics } from "../Graphics.ts";
import { markPixelBufferDirty, syncPixelBuffer } from "../Canvas2DGraphics.ts";
import type {
  M3dBackendPrimitive,
  M3dBackendSurface,
  M3dBackendVertex,
  M3dRenderBackend,
  M3dRenderFrame,
} from "./backend.ts";
import {
  affineTransform,
  emptyMbacModel,
  parseMbac,
  parseMtra,
  sampleBoneMatrices,
  sampleDynamicPattern,
  type MbacModel,
  type MbacPoly,
  type MtraAction,
} from "./formats.ts";

/**
 * Mascot Capsule Micro3D v3（`com.mascotcapsule.micro3d.v3.*`）。
 *
 * 这不是 M3G：M3D 是功能机时代的另一套厂商 3D API，使用定点数（4096 = 1.0）
 * 与 MBAC/MTRA/BMP 资源格式。实现放在独立模块，复用 LCDUI 的 RGBA 画布，
 * 不依赖 DOM，也不和 M3G 的场景图混在一起（ADR-0017）。
 *
 * 当前版本提供完整的类形状与数学/布局/纹理/绘制入口；尚未覆盖的动画骨骼与
 * 命令列表细节会抛可读的 UnsupportedOperationException，而不是缺类崩溃。
 */
const PACKAGE = "com/mascotcapsule/micro3d/v3";
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;

const CLASSES = [
  "ActionTable",
  "AffineTrans",
  "Effect3D",
  "Figure",
  "FigureLayout",
  "Graphics3D",
  "Light",
  "Texture",
  "Util3D",
  "Vector3D",
] as const;

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function publicField(name: string, descriptor = "I"): FieldInfo {
  return { access: PUBLIC, name, descriptor, attributes: [] };
}

function constantField(name: string, descriptor = "I"): FieldInfo {
  return { access: PUBLIC | STATIC | FINAL, name, descriptor, attributes: [] };
}

function classDef(
  name: string,
  fields: readonly FieldInfo[],
  methods: readonly [string, string, boolean?][],
): ClassFile {
  return new ClassFile(`${PACKAGE}/${name}`, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName: "java/lang/Object",
    interfaces: [],
    fields: [...fields],
    methods: methods.map(([method, descriptor, isStatic]) =>
      nativeMethod(method, descriptor, isStatic),
    ),
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

const AFFINE = "Lcom/mascotcapsule/micro3d/v3/AffineTrans;";
const VECTOR = "Lcom/mascotcapsule/micro3d/v3/Vector3D;";
const LIGHT = "Lcom/mascotcapsule/micro3d/v3/Light;";
const TEXTURE = "Lcom/mascotcapsule/micro3d/v3/Texture;";
const FIGURE = "Lcom/mascotcapsule/micro3d/v3/Figure;";
const LAYOUT = "Lcom/mascotcapsule/micro3d/v3/FigureLayout;";
const EFFECT = "Lcom/mascotcapsule/micro3d/v3/Effect3D;";
const ACTION = "Lcom/mascotcapsule/micro3d/v3/ActionTable;";
const GRAPHICS = "Ljavax/microedition/lcdui/Graphics;";

const GRAPHICS3D_METHODS: [string, string, boolean?][] = [
  ["<init>", "()V"],
  ["bind", `(${GRAPHICS})V`],
  ["dispose", "()V"],
  ["drawCommandList", `([${TEXTURE}II${LAYOUT}${EFFECT}[I)V`],
  ["drawCommandList", `(${TEXTURE}II${LAYOUT}${EFFECT}[I)V`],
  ["drawFigure", `(${FIGURE}II${LAYOUT}${EFFECT})V`],
  ["flush", "()V"],
  ["release", `(${GRAPHICS})V`],
  ["renderFigure", `(${FIGURE}II${LAYOUT}${EFFECT})V`],
  ["renderPrimitives", `(${TEXTURE}II${LAYOUT}${EFFECT}II[I[I[I[I)V`],
];

const SPECS: Record<(typeof CLASSES)[number], ClassFile> = {
  ActionTable: classDef("ActionTable", [], [
    ["<init>", "([B)V"],
    ["<init>", "(Ljava/lang/String;)V"],
    ["dispose", "()V"],
    ["getNumAction", "()I"],
    ["getNumActions", "()I"],
    ["getNumFrame", "(I)I"],
    ["getNumFrames", "(I)I"],
  ]),
  AffineTrans: classDef(
    "AffineTrans",
    [
      ...Array.from({ length: 3 }, (_, row) =>
        Array.from({ length: 4 }, (_, column) => publicField(`m${row}${column}`)),
      ).flat(),
    ],
    [
      ["<init>", "()V"],
      ["<init>", `(${AFFINE})V`],
      ["<init>", "([I)V"],
      ["<init>", "([[I)V"],
      ["<init>", "([II)V"],
      ["<init>", "(IIIIIIIIIIII)V"],
      ["get", "([I)V"],
      ["get", "([II)V"],
      ["lookAt", `(${VECTOR}${VECTOR}${VECTOR})V`],
      ["mul", `(${AFFINE})V`],
      ["mul", `(${AFFINE}${AFFINE})V`],
      ["multiply", `(${AFFINE})V`],
      ["multiply", `(${AFFINE}${AFFINE})V`],
      ["rotationV", `(${VECTOR}I)V`],
      ["rotationX", "(I)V"],
      ["rotationY", "(I)V"],
      ["rotationZ", "(I)V"],
      ["set", `(${AFFINE})V`],
      ["set", "([I)V"],
      ["set", "([[I)V"],
      ["set", "([II)V"],
      ["set", "(IIIIIIIIIIII)V"],
      ["setIdentity", "()V"],
      ["setRotation", `(${VECTOR}I)V`],
      ["setRotationX", "(I)V"],
      ["setRotationY", "(I)V"],
      ["setRotationZ", "(I)V"],
      ["setViewTrans", `(${VECTOR}${VECTOR}${VECTOR})V`],
      ["transform", `(${VECTOR})${VECTOR}`],
      ["transPoint", `(${VECTOR})${VECTOR}`],
    ],
  ),
  Effect3D: classDef(
    "Effect3D",
    [
      { access: PUBLIC, name: "__light", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__shading", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__transparency", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__texture", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__toonThreshold", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__toonHigh", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__toonLow", descriptor: "I", attributes: [] },
      constantField("NORMAL_SHADING"),
      constantField("TOON_SHADING"),
    ],
    [
      ["<init>", "()V"],
      ["<init>", `(${LIGHT}IZ${TEXTURE})V`],
      ["getLight", `()${LIGHT}`],
      ["getShading", "()I"],
      ["getShadingType", "()I"],
      ["getSphereMap", `()${TEXTURE}`],
      ["getSphereTexture", `()${TEXTURE}`],
      ["getThreshold", "()I"],
      ["getThresholdHigh", "()I"],
      ["getThresholdLow", "()I"],
      ["getToonHigh", "()I"],
      ["getToonLow", "()I"],
      ["getToonThreshold", "()I"],
      ["isSemiTransparentEnabled", "()Z"],
      ["isTransparency", "()Z"],
      ["setLight", `(${LIGHT})V`],
      ["setSemiTransparentEnabled", "(Z)V"],
      ["setShading", "(I)V"],
      ["setShadingType", "(I)V"],
      ["setSphereMap", `(${TEXTURE})V`],
      ["setSphereTexture", `(${TEXTURE})V`],
      ["setThreshold", "(III)V"],
      ["setToonParams", "(III)V"],
      ["setTransparency", "(Z)V"],
    ],
  ),
  Figure: classDef(
    "Figure",
    [
      { access: PUBLIC, name: "__textures", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__textureIndex", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__model", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__pattern", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__host", descriptor: "I", attributes: [] },
    ],
    [
      ["<init>", "([B)V"],
      ["<init>", "(Ljava/lang/String;)V"],
      ["dispose", "()V"],
      ["getNumPattern", "()I"],
      ["getNumTextures", "()I"],
      ["getTexture", `()${TEXTURE}`],
      ["selectTexture", "(I)V"],
      ["setPattern", "(I)V"],
      ["setPosture", `(${ACTION}II)V`],
      ["setTexture", `(${TEXTURE})V`],
      ["setTexture", `([${TEXTURE})V`],
    ],
  ),
  FigureLayout: classDef(
    "FigureLayout",
    [
      { access: PUBLIC, name: "__affine", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__affineArray", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__scaleX", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__scaleY", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__centerX", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__centerY", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__parallelWidth", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__parallelHeight", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__near", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__far", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__angle", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__perspectiveWidth", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__perspectiveHeight", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__projection", descriptor: "I", attributes: [] },
    ],
    [
      ["<init>", "()V"],
      ["<init>", `(${AFFINE}IIII)V`],
      ["getAffineTrans", `()${AFFINE}`],
      ["getCenterX", "()I"],
      ["getCenterY", "()I"],
      ["getParallelHeight", "()I"],
      ["getParallelWidth", "()I"],
      ["getScaleX", "()I"],
      ["getScaleY", "()I"],
      ["selectAffineTrans", "(I)V"],
      ["setAffineTrans", `(${AFFINE})V`],
      ["setAffineTrans", `([${AFFINE})V`],
      ["setAffineTransArray", `([${AFFINE})V`],
      ["setCenter", "(II)V"],
      ["setParallelSize", "(II)V"],
      ["setPerspective", "(III)V"],
      ["setPerspective", "(IIII)V"],
      ["setScale", "(II)V"],
    ],
  ),
  Graphics3D: classDef(
    "Graphics3D",
    [
      { access: PUBLIC, name: "__graphics", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__texture", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__attrs", descriptor: "I", attributes: [] },
      ...Object.entries({
        COMMAND_AFFINE_INDEX: 0x87000000,
        COMMAND_AMBIENT_LIGHT: 0xa0000000,
        COMMAND_ATTRIBUTE: 0x83000000,
        COMMAND_CENTER: 0x85000000,
        COMMAND_CLIP: 0x84000000,
        COMMAND_DIRECTION_LIGHT: 0xa1000000,
        COMMAND_END: 0x80000000,
        COMMAND_FLUSH: 0x82000000,
        COMMAND_LIST_VERSION_1_0: 0xfe000001,
        COMMAND_NOP: 0x81000000,
        COMMAND_PARALLEL_SCALE: 0x90000000,
        COMMAND_PARALLEL_SIZE: 0x91000000,
        COMMAND_PERSPECTIVE_FOV: 0x92000000,
        COMMAND_PERSPECTIVE_WH: 0x93000000,
        COMMAND_TEXTURE_INDEX: 0x86000000,
        COMMAND_THRESHOLD: 0xaf000000,
        ENV_ATTR_LIGHTING: 1,
        ENV_ATTR_SEMI_TRANSPARENT: 8,
        ENV_ATTR_SPHERE_MAP: 2,
        ENV_ATTR_TOON_SHADING: 4,
        PATTR_BLEND_ADD: 64,
        PATTR_BLEND_HALF: 32,
        PATTR_BLEND_NORMAL: 0,
        PATTR_BLEND_SUB: 96,
        PATTR_COLORKEY: 16,
        PATTR_LIGHTING: 1,
        PATTR_SPHERE_MAP: 2,
        PDATA_COLOR_NONE: 0,
        PDATA_COLOR_PER_COMMAND: 1024,
        PDATA_COLOR_PER_FACE: 2048,
        PDATA_NORMAL_NONE: 0,
        PDATA_NORMAL_PER_FACE: 512,
        PDATA_NORMAL_PER_VERTEX: 768,
        PDATA_POINT_SPRITE_PARAMS_PER_CMD: 4096,
        PDATA_POINT_SPRITE_PARAMS_PER_FACE: 8192,
        PDATA_POINT_SPRITE_PARAMS_PER_VERTEX: 12288,
        PDATA_TEXURE_COORD: 12288,
        PDATA_TEXURE_COORD_NONE: 0,
        POINT_SPRITE_LOCAL_SIZE: 0,
        POINT_SPRITE_NO_PERS: 2,
        POINT_SPRITE_PERSPECTIVE: 0,
        POINT_SPRITE_PIXEL_SIZE: 1,
        PRIMITVE_LINES: 0x2000000,
        PRIMITVE_POINTS: 0x1000000,
        PRIMITVE_POINT_SPRITES: 0x5000000,
        PRIMITVE_QUADS: 0x4000000,
        PRIMITVE_TRIANGLES: 0x3000000,
      }).map(([name]) => constantField(name)),
    ],
    GRAPHICS3D_METHODS,
  ),
  Light: classDef(
    "Light",
    [
      { access: PUBLIC, name: "__direction", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__dirIntensity", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__ambIntensity", descriptor: "I", attributes: [] },
    ],
    [
      ["<init>", "()V"],
      ["<init>", `(${VECTOR}II)V`],
      ["getAmbientIntensity", "()I"],
      ["getAmbIntensity", "()I"],
      ["getDirection", `()${VECTOR}`],
      ["getDirIntensity", "()I"],
      ["getParallelLightDirection", `()${VECTOR}`],
      ["getParallelLightIntensity", "()I"],
      ["setAmbientIntensity", "(I)V"],
      ["setAmbIntensity", "(I)V"],
      ["setDirection", `(${VECTOR})V`],
      ["setDirIntensity", "(I)V"],
      ["setParallelLightDirection", `(${VECTOR})V`],
      ["setParallelLightIntensity", "(I)V"],
    ],
  ),
  Texture: classDef(
    "Texture",
    [
      { access: PUBLIC, name: "__pixels", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__width", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__height", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__forModel", descriptor: "I", attributes: [] },
      { access: PUBLIC, name: "__image", descriptor: "I", attributes: [] },
    ],
    [
      ["<init>", "([BZ)V"],
      ["<init>", "(Ljava/lang/String;Z)V"],
      ["dispose", "()V"],
    ],
  ),
  Util3D: classDef("Util3D", [], [
    ["sqrt", "(I)I", true],
    ["sin", "(I)I", true],
    ["cos", "(I)I", true],
  ]),
  Vector3D: classDef(
    "Vector3D",
    [publicField("x"), publicField("y"), publicField("z")],
    [
      ["<init>", "()V"],
      ["<init>", "(III)V"],
      ["<init>", `(${VECTOR})V`],
      ["getX", "()I"],
      ["getY", "()I"],
      ["getZ", "()I"],
      ["innerProduct", `(${VECTOR})I`],
      ["innerProduct", `(${VECTOR}${VECTOR})I`, true],
      ["outerProduct", `(${VECTOR})V`],
      ["outerProduct", `(${VECTOR}${VECTOR})${VECTOR}`, true],
      ["set", "(III)V"],
      ["set", `(${VECTOR})V`],
      ["setX", "(I)V"],
      ["setY", "(I)V"],
      ["setZ", "(I)V"],
      ["unit", "()V"],
    ],
  ),
};

const FIXED = 4096;

function cosFixed(angle: number): number {
  return Math.round(Math.cos(((angle % 4096) / 4096) * Math.PI * 2) * FIXED);
}

function sinFixed(angle: number): number {
  return Math.round(Math.sin(((angle % 4096) / 4096) * Math.PI * 2) * FIXED);
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function requireHandle(runtime: Runtime, handle: number, what: string): number {
  if (handle === 0) throwJava(runtime, "java/lang/NullPointerException", `${what} 为 null`);
  return handle;
}

function intArray(runtime: Runtime, handle: number, what: string): number[] {
  requireHandle(runtime, handle, what);
  return runtime.arrayAt(handle).values;
}

function vector(runtime: Runtime, handle: number): { x: number; y: number; z: number } {
  requireHandle(runtime, handle, "Vector3D");
  return {
    x: runtime.getField(handle, "x"),
    y: runtime.getField(handle, "y"),
    z: runtime.getField(handle, "z"),
  };
}

function setVector(runtime: Runtime, handle: number, x: number, y: number, z: number): void {
  runtime.setField(handle, "x", x);
  runtime.setField(handle, "y", y);
  runtime.setField(handle, "z", z);
}

function affineOf(runtime: Runtime, handle: number): number[] {
  requireHandle(runtime, handle, "AffineTrans");
  return Array.from({ length: 12 }, (_, index) =>
    runtime.getField(handle, `m${Math.floor(index / 4)}${index % 4}`),
  );
}

function writeAffine(runtime: Runtime, handle: number, m: readonly number[]): void {
  for (let index = 0; index < 12; index += 1) {
    runtime.setField(handle, `m${Math.floor(index / 4)}${index % 4}`, m[index] ?? 0);
  }
}

function mulAffine(a: readonly number[], b: readonly number[]): number[] {
  const round = (value: number): number => (value + 2048) >> 12;
  return [
    round((a[0]! * b[0]! + a[1]! * b[4]! + a[2]! * b[8]!) | 0),
    round((a[0]! * b[1]! + a[1]! * b[5]! + a[2]! * b[9]!) | 0),
    round((a[0]! * b[2]! + a[1]! * b[6]! + a[2]! * b[10]!) | 0),
    (round((a[0]! * b[3]! + a[1]! * b[7]! + a[2]! * b[11]!) | 0) + a[3]!) | 0,
    round((a[4]! * b[0]! + a[5]! * b[4]! + a[6]! * b[8]!) | 0),
    round((a[4]! * b[1]! + a[5]! * b[5]! + a[6]! * b[9]!) | 0),
    round((a[4]! * b[2]! + a[5]! * b[6]! + a[6]! * b[10]!) | 0),
    (round((a[4]! * b[3]! + a[5]! * b[7]! + a[6]! * b[11]!) | 0) + a[7]!) | 0,
    round((a[8]! * b[0]! + a[9]! * b[4]! + a[10]! * b[8]!) | 0),
    round((a[8]! * b[1]! + a[9]! * b[5]! + a[10]! * b[9]!) | 0),
    round((a[8]! * b[2]! + a[9]! * b[6]! + a[10]! * b[10]!) | 0),
    (round((a[8]! * b[3]! + a[9]! * b[7]! + a[10]! * b[11]!) | 0) + a[11]!) | 0,
  ];
}

function transformFixed(m: readonly number[], point: { x: number; y: number; z: number }) {
  const round = (value: number): number => (value + 2048) >> 12;
  return {
    x: round(m[0]! * point.x + m[1]! * point.y + m[2]! * point.z) + m[3]!,
    y: round(m[4]! * point.x + m[5]! * point.y + m[6]! * point.z) + m[7]!,
    z: round(m[8]! * point.x + m[9]! * point.y + m[10]! * point.z) + m[11]!,
  };
}

/** 极简 BMP 解码：M3D 纹理几乎都是未压缩 16/24/32 位 BMP。 */
function decodeBmp(bytes: Uint8Array): { width: number; height: number; pixels: Uint8ClampedArray } | null {
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = view.getUint32(10, true);
  const header = view.getUint32(14, true);
  if (header < 12) return null;
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;
  const bpp = view.getUint16(28, true);
  if (width <= 0 || height <= 0 || width > 2048 || height > 2048) return null;
  if (![16, 24, 32].includes(bpp)) return null;
  const compression = view.getUint32(30, true);
  if (compression !== 0) return null;
  const stride = Math.floor((bpp * width + 31) / 32) * 4;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = topDown ? y : height - 1 - y;
    const row = offset + sourceY * stride;
    for (let x = 0; x < width; x += 1) {
      let r: number;
      let g: number;
      let b: number;
      let a = 255;
      if (bpp === 24) {
        const index = row + x * 3;
        b = bytes[index] ?? 0;
        g = bytes[index + 1] ?? 0;
        r = bytes[index + 2] ?? 0;
      } else if (bpp === 32) {
        const index = row + x * 4;
        b = bytes[index] ?? 0;
        g = bytes[index + 1] ?? 0;
        r = bytes[index + 2] ?? 0;
        a = bytes[index + 3] ?? 255;
      } else {
        const index = row + x * 2;
        const value = (bytes[index] ?? 0) | ((bytes[index + 1] ?? 0) << 8);
        r = ((value >> 10) & 0x1f) * 255 / 31;
        g = ((value >> 5) & 0x1f) * 255 / 31;
        b = (value & 0x1f) * 255 / 31;
      }
      const target = (y * width + x) * 4;
      out[target] = r;
      out[target + 1] = g;
      out[target + 2] = b;
      out[target + 3] = a;
    }
  }
  return { width, height, pixels: out };
}

function textureOf(runtime: Runtime, handle: number): { width: number; height: number; pixels: Uint8ClampedArray } | null {
  if (!handle) return null;
  const state = runtime.hostAt<{ width: number; height: number; pixels: Uint8ClampedArray } | null>(handle);
  return state && state.width > 0 ? state : null;
}

function layoutState(runtime: Runtime, layout: number) {
  const affineHandle = runtime.getField(layout, "__affine");
  return {
    affineHandle,
    affine: affineHandle
      ? affineOf(runtime, affineHandle)
      : [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0],
    affineArray: runtime.getField(layout, "__affineArray"),
    centerX: runtime.getField(layout, "__centerX"),
    centerY: runtime.getField(layout, "__centerY"),
    projection: runtime.getField(layout, "__projection"),
    scaleX: runtime.getField(layout, "__scaleX"),
    scaleY: runtime.getField(layout, "__scaleY"),
    parallelWidth: runtime.getField(layout, "__parallelWidth"),
    parallelHeight: runtime.getField(layout, "__parallelHeight"),
    near: runtime.getField(layout, "__near"),
    far: runtime.getField(layout, "__far"),
    angle: runtime.getField(layout, "__angle"),
    perspectiveWidth: runtime.getField(layout, "__perspectiveWidth"),
    perspectiveHeight: runtime.getField(layout, "__perspectiveHeight"),
  };
}

const COMMAND_PARALLEL_SCALE = 0x90000000;
const COMMAND_PARALLEL_SIZE = 0x91000000;
const COMMAND_PERSPECTIVE_FOV = 0x92000000;
const COMMAND_PERSPECTIVE_WH = 0x93000000;

interface TextureData {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

interface ClipRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface Normal3 {
  x: number;
  y: number;
  z: number;
}

interface LightState extends Normal3 {
  dirIntensity: number;
  ambIntensity: number;
}

interface EffectState {
  light: LightState | null;
  shading: number;
  sphere: TextureData | null;
  transparency: boolean;
  threshold: number;
  high: number;
  low: number;
}

interface Projected {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
  color?: number;
  shade?: number;
  nx?: number;
  ny?: number;
  nz?: number;
}

type LayoutState = ReturnType<typeof layoutState>;

function projectionScale(layout: LayoutState, z: number): number {
  if (layout.projection === COMMAND_PARALLEL_SCALE) {
    return (layout.scaleX || FIXED) / FIXED;
  }
  if (layout.projection === COMMAND_PARALLEL_SIZE) {
    return layout.parallelWidth > 0 ? 240 / layout.parallelWidth : 1;
  }
  if (layout.projection === COMMAND_PERSPECTIVE_FOV) {
    const angle = Math.max(1, layout.angle || 512);
    return 240 / (2 * Math.tan((angle / 4096) * Math.PI) * Math.max(1, z));
  }
  if (layout.projection === COMMAND_PERSPECTIVE_WH) {
    const width = layout.perspectiveWidth || 240;
    return 240 / width / Math.max(1, z);
  }
  return 1;
}

function project(
  layout: LayoutState,
  centerX: number,
  centerY: number,
  vertex: { x: number; y: number; z: number },
  u = 0,
  v = 0,
): Projected {
  // M3D 使用右手坐标，+z 朝向观察者；先把局部固定点换到视图坐标，再投影。
  const view = transformFixed(layout.affine, vertex);
  const x = view.x / FIXED;
  const y = view.y / FIXED;
  const z = view.z / FIXED;
  const scale = projectionScale(layout, z);
  return {
    x: centerX + x * scale,
    y: centerY - y * scale,
    z,
    u,
    v,
  };
}

function normalizeVector(x: number, y: number, z: number, fallbackZ = 1): Normal3 {
  const length = Math.hypot(x, y, z);
  if (length < 1e-9) return { x: 0, y: 0, z: fallbackZ };
  return { x: x / length, y: y / length, z: z / length };
}

function faceNormal(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): Normal3 {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  return normalizeVector(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

function lightStateOf(runtime: Runtime, handle: number): LightState | null {
  if (!handle) return null;
  const dirHandle = runtime.getField(handle, "__direction");
  const dir = dirHandle ? vector(runtime, dirHandle) : { x: 0, y: 0, z: FIXED };
  const normalized = normalizeVector(dir.x, dir.y, dir.z);
  return {
    ...normalized,
    dirIntensity: runtime.getField(handle, "__dirIntensity") || 0,
    ambIntensity: runtime.getField(handle, "__ambIntensity") || 0,
  };
}

function effectStateOf(runtime: Runtime, handle: number): EffectState {
  if (!handle) {
    return {
      light: null,
      shading: 0,
      sphere: null,
      transparency: false,
      threshold: 0,
      high: 0,
      low: 0,
    };
  }
  const lightHandle = runtime.getField(handle, "__light") || 0;
  const sphereHandle = runtime.getField(handle, "__texture") || 0;
  return {
    light: lightStateOf(runtime, lightHandle),
    shading: runtime.getField(handle, "__shading") || 0,
    sphere: textureOf(runtime, sphereHandle),
    transparency: !!runtime.getField(handle, "__transparency"),
    threshold: runtime.getField(handle, "__toonThreshold") || 0,
    high: runtime.getField(handle, "__toonHigh") || 0,
    low: runtime.getField(handle, "__toonLow") || 0,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function shadingFactor(
  light: LightState | null,
  normal: Normal3 | null,
  toon: boolean,
  threshold: number,
  high: number,
  low: number,
): number {
  if (!light) return 1;
  const n = normal ?? { x: 0, y: 0, z: 1 };
  const dot = n.x * light.x + n.y * light.y + n.z * light.z;
  if (toon) {
    let thresholdValue = threshold;
    let highValue = high;
    let lowValue = low;
    if (thresholdValue === 0 && highValue === 0 && lowValue === 0) {
      thresholdValue = 128;
      highValue = 255;
      lowValue = 64;
    }
    const raw = (light.ambIntensity + light.dirIntensity * dot) / FIXED;
    const level = Math.max(0, Math.min(255, Math.round(raw * 255)));
    const shade = level >= thresholdValue ? highValue : lowValue;
    return clamp01(shade / 255);
  }
  const diffuse = Math.max(0, dot);
  return clamp01((light.ambIntensity + light.dirIntensity * diffuse) / FIXED);
}

function normalizeClip(x1: number, y1: number, x2: number, y2: number): ClipRect {
  return {
    x1: Math.min(x1, x2),
    y1: Math.min(y1, y2),
    x2: Math.max(x1, x2),
    y2: Math.max(y1, y2),
  };
}

function pixelInsideClip(x: number, y: number, clip: ClipRect | null | undefined): boolean {
  if (!clip) return true;
  return x >= clip.x1 && x <= clip.x2 && y >= clip.y1 && y <= clip.y2;
}

function sampleTexture(
  texture: TextureData,
  u: number,
  v: number,
): [number, number, number, number] {
  if (texture.width <= 0 || texture.height <= 0) return [0, 0, 0, 0];
  const tx = Math.max(0, Math.min(texture.width - 1, Math.floor(u)));
  const ty = Math.max(0, Math.min(texture.height - 1, Math.floor(v)));
  const source = (ty * texture.width + tx) * 4;
  return [
    texture.pixels[source] ?? 0,
    texture.pixels[source + 1] ?? 0,
    texture.pixels[source + 2] ?? 0,
    texture.pixels[source + 3] ?? 255,
  ];
}

function isColorKeyPixel(r: number, g: number, b: number, a: number): boolean {
  return a === 0 || (r === 255 && g === 0 && b === 255);
}

function writePixel(
  surface: { pixels: Uint8ClampedArray; width: number; height: number },
  index: number,
  r: number,
  g: number,
  b: number,
  mat: number,
): void {
  const target = index * 4;
  const pixels = surface.pixels;
  const mode = (mat & 0x60) >> 5;
  if (mode === 1) {
    pixels[target] = Math.floor(((pixels[target] ?? 0) + r) / 2);
    pixels[target + 1] = Math.floor(((pixels[target + 1] ?? 0) + g) / 2);
    pixels[target + 2] = Math.floor(((pixels[target + 2] ?? 0) + b) / 2);
  } else if (mode === 2) {
    pixels[target] = Math.min(255, (pixels[target] ?? 0) + r);
    pixels[target + 1] = Math.min(255, (pixels[target + 1] ?? 0) + g);
    pixels[target + 2] = Math.min(255, (pixels[target + 2] ?? 0) + b);
  } else if (mode === 3) {
    pixels[target] = Math.max(0, (pixels[target] ?? 0) - r);
    pixels[target + 1] = Math.max(0, (pixels[target + 1] ?? 0) - g);
    pixels[target + 2] = Math.max(0, (pixels[target + 2] ?? 0) - b);
  } else {
    pixels[target] = r;
    pixels[target + 1] = g;
    pixels[target + 2] = b;
  }
  pixels[target + 3] = 255;
}

interface M3dDrawFrame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  readonly depth: Float32Array | null;
  /** 非 null 时只收集 GPU 图元，不执行 CPU 逐像素光栅化。 */
  readonly primitives: M3dBackendPrimitive[] | null;
  /** collect 模式的懒同步回调：呈现器需要背景像素时再回读隐藏 Canvas2D。 */
  readonly syncPixels?: () => void;
}

interface DrawOptions {
  mat?: number;
  clip?: ClipRect | null;
  sphere?: TextureData | null;
  skipThirdEdge?: boolean;
}

function createDrawFrame(
  surface: {
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8ClampedArray;
    peekPixels?(): Uint8ClampedArray;
  },
  collect: boolean,
): M3dDrawFrame {
  // GPU 收集模式不主动触发隐藏 Canvas2D 回读；需要背景像素时由后端调用 syncPixels。
  const pixels = collect ? (surface.peekPixels?.() ?? surface.pixels) : surface.pixels;
  return {
    width: surface.width,
    height: surface.height,
    pixels,
    depth: collect ? null : new Float32Array(surface.width * surface.height).fill(Number.POSITIVE_INFINITY),
    primitives: collect ? [] : null,
    syncPixels: collect ? () => syncPixelBuffer(surface) : undefined,
  };
}

const M3D_BACKENDS = new WeakMap<Runtime, M3dRenderBackend>();

function m3dBackendOf(runtime: Runtime): M3dRenderBackend | undefined {
  return M3D_BACKENDS.get(runtime);
}

function submitM3dFrame(
  backend: M3dRenderBackend,
  frame: M3dDrawFrame,
  surface: object,
): boolean {
  if (!frame.primitives) return false;
  const renderFrame: M3dRenderFrame = {
    target: {
      width: frame.width,
      height: frame.height,
      pixels: frame.pixels,
      surface: surface as M3dBackendSurface,
      ...(frame.syncPixels ? { syncPixels: frame.syncPixels } : {}),
    },
    primitives: frame.primitives,
  };
  try {
    if (backend.renderFrame(renderFrame)) {
      markPixelBufferDirty(surface);
      return true;
    }
  } catch (error) {
    diagnostics.warn("m3d", "M3D GPU 后端渲染失败，回落软件光栅器", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
  // 直接合成的旧 GPU 帧必须先回写，否则软件回退只会在空的叠加层上继续画。
  backend.releaseGpuFrame?.(frame.pixels);
  return false;
}

function backendVertex(point: Projected, tint: number): M3dBackendVertex {
  return {
    x: point.x,
    y: point.y,
    z: point.z,
    u: point.u,
    v: point.v,
    shade: point.shade ?? 1,
    nx: point.nx ?? 0,
    ny: point.ny ?? 0,
    nz: point.nz ?? 1,
    tint,
  };
}

function drawTriangle(
  frame: M3dDrawFrame,
  a: Projected,
  b: Projected,
  c: Projected,
  tint: number,
  texture: TextureData | null,
  options?: DrawOptions,
): void {
  if (frame.primitives) {
    frame.primitives.push({
      kind: "triangle",
      a: backendVertex(a, tint),
      b: backendVertex(b, tint),
      c: backendVertex(c, tint),
      texture,
      sphere: options?.sphere ?? null,
      material: options?.mat ?? 0,
      clip: options?.clip ?? null,
      skipThirdEdge: options?.skipThirdEdge ?? false,
    });
    return;
  }
  const surface = frame;
  const depth = frame.depth;
  const clip = options?.clip ?? null;
  const mat = options?.mat ?? 0;
  const sphere = options?.sphere ?? null;
  const skipThirdEdge = options?.skipThirdEdge ?? false;
  const clipLeft = clip ? Math.floor(clip.x1) : 0;
  const clipTop = clip ? Math.floor(clip.y1) : 0;
  const clipRight = clip ? Math.ceil(clip.x2) : surface.width - 1;
  const clipBottom = clip ? Math.ceil(clip.y2) : surface.height - 1;
  const minX = Math.max(0, clipLeft, Math.floor(Math.min(a.x, b.x, c.x)));
  const maxX = Math.min(surface.width - 1, clipRight, Math.ceil(Math.max(a.x, b.x, c.x)));
  const minY = Math.max(0, clipTop, Math.floor(Math.min(a.y, b.y, c.y)));
  const maxY = Math.min(surface.height - 1, clipBottom, Math.ceil(Math.max(a.y, b.y, c.y)));
  if (minX > maxX || minY > maxY) return;
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(area) < 0.0001) return;
  const r = (tint >> 16) & 0xff;
  const g = (tint >> 8) & 0xff;
  const bl = tint & 0xff;
  const shadeAtA = a.shade ?? 1;
  const shadeAtB = b.shade ?? 1;
  const shadeAtC = c.shade ?? 1;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!pixelInsideClip(x, y, clip)) continue;
      const px = x + 0.5;
      const py = y + 0.5;
      const w0 = ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)) / area;
      const w1 = ((c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x)) / area;
      const w2 = ((a.x - c.x) * (py - c.y) - (a.y - c.y) * (px - c.x)) / area;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      if (skipThirdEdge && w0 <= 1e-9) continue;
      const z = a.z * w1 + b.z * w2 + c.z * w0;
      let sr = r;
      let sg = g;
      let sb = bl;
      let keyed = false;
      if (sphere && sphere.width > 0 && sphere.height > 0) {
        let nx = (a.nx ?? 0) * w1 + (b.nx ?? 0) * w2 + (c.nx ?? 0) * w0;
        let ny = (a.ny ?? 0) * w1 + (b.ny ?? 0) * w2 + (c.ny ?? 0) * w0;
        let nz = (a.nz ?? 1) * w1 + (b.nz ?? 1) * w2 + (c.nz ?? 1) * w0;
        const normal = normalizeVector(nx, ny, nz);
        nx = normal.x;
        ny = normal.y;
        nz = normal.z;
        void nz;
        const su = (nx * 0.5 + 0.5) * sphere.width;
        const sv = (0.5 - ny * 0.5) * sphere.height;
        const [er, eg, eb, ea] = sampleTexture(sphere, Math.min(sphere.width - 1, su), Math.min(sphere.height - 1, sv));
        if ((mat & 0x10) !== 0 && (ea === 0 || isColorKeyPixel(er, eg, eb, ea))) {
          keyed = true;
        } else {
          sr = Math.round((er * r) / 255);
          sg = Math.round((eg * g) / 255);
          sb = Math.round((eb * bl) / 255);
        }
      } else if (texture) {
        const u = a.u * w1 + b.u * w2 + c.u * w0;
        const v = a.v * w1 + b.v * w2 + c.v * w0;
        const [tr, tg, tb, ta] = sampleTexture(texture, u, v);
        if ((mat & 0x10) !== 0 && isColorKeyPixel(tr, tg, tb, ta)) {
          keyed = true;
        } else {
          const alpha = ta / 255;
          sr = Math.round(tr * alpha + r * (1 - alpha));
          sg = Math.round(tg * alpha + g * (1 - alpha));
          sb = Math.round(tb * alpha + bl * (1 - alpha));
        }
      }
      if (keyed) continue;
      const index = y * surface.width + x;
      if (depth && z > depth[index]!) continue;
      if (depth) depth[index] = z;
      const shade = clamp01(shadeAtA * w1 + shadeAtB * w2 + shadeAtC * w0);
      if (shade !== 1) {
        sr = Math.min(255, Math.round(sr * shade));
        sg = Math.min(255, Math.round(sg * shade));
        sb = Math.min(255, Math.round(sb * shade));
      }
      writePixel(surface, index, sr, sg, sb, mat);
    }
  }
}

function drawLine(
  frame: M3dDrawFrame,
  a: Projected,
  b: Projected,
  tint: number,
  options?: DrawOptions,
): void {
  if (frame.primitives) {
    frame.primitives.push({
      kind: "line",
      a: backendVertex(a, tint),
      b: backendVertex(b, tint),
      texture: null,
      sphere: null,
      material: options?.mat ?? 0,
      clip: options?.clip ?? null,
    });
    return;
  }
  const surface = frame;
  const depth = frame.depth;
  const clip = options?.clip ?? null;
  const mat = options?.mat ?? 0;
  const r = (tint >> 16) & 0xff;
  const g = (tint >> 8) & 0xff;
  const bl = tint & 0xff;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const x = Math.round(a.x + (b.x - a.x) * t);
    const y = Math.round(a.y + (b.y - a.y) * t);
    if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) continue;
    if (!pixelInsideClip(x, y, clip)) continue;
    const z = a.z + (b.z - a.z) * t;
    const index = y * surface.width + x;
    if (depth && z > depth[index]!) continue;
    if (depth) depth[index] = z;
    const shade = clamp01((a.shade ?? 1) * (1 - t) + (b.shade ?? 1) * t);
    writePixel(
      surface,
      index,
      Math.min(255, Math.round(r * shade)),
      Math.min(255, Math.round(g * shade)),
      Math.min(255, Math.round(bl * shade)),
      mat,
    );
  }
}

function drawPoint(
  frame: M3dDrawFrame,
  point: Projected,
  tint: number,
  options?: DrawOptions,
): void {
  if (frame.primitives) {
    frame.primitives.push({
      kind: "point",
      a: backendVertex(point, tint),
      texture: null,
      sphere: null,
      material: options?.mat ?? 0,
      clip: options?.clip ?? null,
    });
    return;
  }
  const surface = frame;
  const depth = frame.depth;
  const clip = options?.clip ?? null;
  const mat = options?.mat ?? 0;
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) return;
  if (!pixelInsideClip(x, y, clip)) return;
  const index = y * surface.width + x;
  if (depth && point.z > depth[index]!) return;
  if (depth) depth[index] = point.z;
  const shade = clamp01(point.shade ?? 1);
  const r = ((tint >> 16) & 0xff) * shade;
  const g = ((tint >> 8) & 0xff) * shade;
  const b = (tint & 0xff) * shade;
  writePixel(surface, index, Math.round(r), Math.round(g), Math.round(b), mat);
}

function drawPointSprite(
  frame: M3dDrawFrame,
  layout: LayoutState,
  centerX: number,
  centerY: number,
  vertex: { x: number; y: number; z: number },
  params: readonly number[],
  texture: TextureData | null,
  tint: number,
  clip: ClipRect | null,
  mat: number,
): void {
  if (params.length < 8) return;
  const width = params[0] ?? 0;
  const height = params[1] ?? 0;
  const angle = params[2] ?? 0;
  let texX0 = params[3] ?? 0;
  let texY0 = params[4] ?? 0;
  let texX1 = params[5] ?? 0;
  let texY1 = params[6] ?? 0;
  const flags = params[7] ?? 0;
  if (texture && texture.width > 0 && texture.height > 0) {
    const maxCoord = Math.max(texX0, texY0, texX1, texY1);
    const textureLimit = Math.max(texture.width, texture.height) + 1;
    if (maxCoord > textureLimit && maxCoord <= 256) {
      texX0 = (texX0 * texture.width) / 256;
      texX1 = (texX1 * texture.width) / 256;
      texY0 = (texY0 * texture.height) / 256;
      texY1 = (texY1 * texture.height) / 256;
    }
  }
  const center = project(layout, centerX, centerY, vertex);
  const pixelSize = (flags & 1) !== 0;
  const noPerspective = (flags & 2) !== 0;
  let widthPx: number;
  let heightPx: number;
  if (pixelSize) {
    widthPx = width;
    heightPx = height;
  } else {
    const scale = projectionScale(layout, noPerspective ? 1 : center.z);
    widthPx = (width * scale) / FIXED;
    heightPx = (height * scale) / FIXED;
  }
  if (widthPx <= 0 || heightPx <= 0) return;
  const theta = (angle / FIXED) * Math.PI * 2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const corners: Array<[number, number, number, number]> = [
    [-widthPx / 2, -heightPx / 2, texX0, texY0],
    [widthPx / 2, -heightPx / 2, texX1, texY0],
    [widthPx / 2, heightPx / 2, texX1, texY1],
    [-widthPx / 2, heightPx / 2, texX0, texY1],
  ];
  const projected = corners.map(([dx, dy, u, v]): Projected => ({
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
    z: center.z,
    u,
    v,
    shade: 1,
  }));
  const options: DrawOptions = { mat, clip, sphere: null };
  drawTriangle(frame, projected[0]!, projected[1]!, projected[2]!, tint, texture, options);
  drawTriangle(frame, projected[0]!, projected[2]!, projected[3]!, tint, texture, options);
}

function drawPrimitives(
  frame: M3dDrawFrame,
  layout: LayoutState,
  x: number,
  y: number,
  effect: EffectState,
  command: number,
  count: number,
  vertices: readonly number[],
  normals: readonly number[],
  textureCoords: readonly number[],
  colors: readonly number[],
  texture: TextureData | null,
): void {
  const kind = (command & 0xff000000) >>> 0;
  const pattr = command & 0xff;
  const numVtx =
    kind === 0x02000000
      ? count * 2
      : kind === 0x03000000
        ? count * 3
        : kind === 0x04000000
          ? count * 4
          : count;
  const centerX = layout.centerX + x;
  const centerY = layout.centerY + y;
  let normalFormat = command & 0x0300;
  if (normalFormat === 0 && normals.length > 0) {
    if (normals.length >= numVtx * 3) normalFormat = 0x0300;
    else if (normals.length >= count * 3) normalFormat = 0x0200;
  }
  if (kind !== 0x03000000 && kind !== 0x04000000) normalFormat = 0;
  const hasNormals =
    normalFormat !== 0 &&
    normals.length >= (normalFormat === 0x0200 ? count * 3 : numVtx * 3);
  const hasTexCoords =
    kind !== 0x05000000 &&
    (command & 0x3000) === 0x3000 &&
    textureCoords.length >= numVtx * 2;
  const colorType = command & 0x0c00;
  const legacyRgbColors =
    colors.length === 3 && colors.every((value) => value >= 0 && value <= 255);
  const colorAt = (face: number): number => {
    if (colorType === 0x0400 && colors.length > 0) return (colors[0] ?? 0xffffff) & 0xffffff;
    if (colorType === 0x0800 && colors.length > 0) {
      return (colors[Math.min(face, colors.length - 1)] ?? colors[0] ?? 0xffffff) & 0xffffff;
    }
    if (colors.length === 0) return 0xffffff;
    if (legacyRgbColors) {
      return ((colors[0]! & 0xff) << 16) | ((colors[1]! & 0xff) << 8) | (colors[2]! & 0xff);
    }
    return (colors[Math.min(face, colors.length - 1)] ?? 0xffffff) & 0xffffff;
  };
  const lighting = effect.light !== null && (pattr & 0x01) !== 0;
  const sphereActive = effect.sphere !== null && (pattr & 0x02) !== 0;
  const toon = effect.shading === 1;
  const readNormal = (index: number): Normal3 | null => {
    const base = index * 3;
    if (base + 2 >= normals.length) return null;
    return normalizeVector(normals[base] ?? 0, normals[base + 1] ?? 0, normals[base + 2] ?? 0);
  };
  const rawFaceNormal = (i0: number, i1: number, i2: number): Normal3 => {
    const a = i0 * 3;
    const b = i1 * 3;
    const c = i2 * 3;
    return faceNormal(
      vertices[a] ?? 0,
      vertices[a + 1] ?? 0,
      vertices[a + 2] ?? 0,
      vertices[b] ?? 0,
      vertices[b + 1] ?? 0,
      vertices[b + 2] ?? 0,
      vertices[c] ?? 0,
      vertices[c + 1] ?? 0,
      vertices[c + 2] ?? 0,
    );
  };
  const projectVertex = (index: number): Projected => {
    const base = index * 3;
    const u = hasTexCoords ? textureCoords[index * 2] ?? 0 : 0;
    const v = hasTexCoords ? textureCoords[index * 2 + 1] ?? 0 : 0;
    return project(
      layout,
      centerX,
      centerY,
      { x: vertices[base] ?? 0, y: vertices[base + 1] ?? 0, z: vertices[base + 2] ?? 0 },
      u,
      v,
    );
  };
  const applyNormal = (point: Projected, normal: Normal3 | null): void => {
    if (normal) {
      point.nx = normal.x;
      point.ny = normal.y;
      point.nz = normal.z;
    }
    if (lighting) {
      point.shade = shadingFactor(
        effect.light,
        normal,
        toon,
        effect.threshold,
        effect.high,
        effect.low,
      );
    }
  };
  const activeSphere = sphereActive ? effect.sphere : null;
  if (kind === 0x03000000) {
    for (let face = 0; face < count; face += 1) {
      const i0 = face * 3;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const a = projectVertex(i0);
      const b = projectVertex(i1);
      const c = projectVertex(i2);
      const tint = colorAt(face);
      if (normalFormat === 0x0300 && hasNormals) {
        applyNormal(a, readNormal(i0));
        applyNormal(b, readNormal(i1));
        applyNormal(c, readNormal(i2));
      } else {
        const n =
          normalFormat === 0x0200 && hasNormals
            ? readNormal(face)
            : rawFaceNormal(i0, i1, i2);
        applyNormal(a, n);
        applyNormal(b, n);
        applyNormal(c, n);
      }
      drawTriangle(frame, a, b, c, tint, texture, {
        mat: pattr,
        clip: null,
        sphere: activeSphere,
      });
    }
  } else if (kind === 0x04000000) {
    for (let face = 0; face < count; face += 1) {
      const i0 = face * 4;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      const a = projectVertex(i0);
      const b = projectVertex(i1);
      const c = projectVertex(i2);
      const d = projectVertex(i3);
      const tint = colorAt(face);
      if (normalFormat === 0x0300 && hasNormals) {
        applyNormal(a, readNormal(i0));
        applyNormal(b, readNormal(i1));
        applyNormal(c, readNormal(i2));
        applyNormal(d, readNormal(i3));
      } else {
        const n =
          normalFormat === 0x0200 && hasNormals
            ? readNormal(face)
            : rawFaceNormal(i0, i1, i2);
        applyNormal(a, n);
        applyNormal(b, n);
        applyNormal(c, n);
        applyNormal(d, n);
      }
      drawTriangle(frame, a, b, c, tint, texture, {
        mat: pattr,
        clip: null,
        sphere: activeSphere,
      });
      drawTriangle(frame, a, c, d, tint, texture, {
        mat: pattr,
        clip: null,
        sphere: activeSphere,
        skipThirdEdge: true,
      });
    }
  } else if (kind === 0x02000000) {
    for (let prim = 0; prim < count; prim += 1) {
      const a = projectVertex(prim * 2);
      const b = projectVertex(prim * 2 + 1);
      drawLine(frame, a, b, colorAt(prim), { mat: pattr, clip: null });
    }
  } else if (kind === 0x01000000) {
    for (let prim = 0; prim < count; prim += 1) {
      drawPoint(frame, projectVertex(prim), colorAt(prim), { mat: pattr, clip: null });
    }
  } else if (kind === 0x05000000) {
    for (let prim = 0; prim < count; prim += 1) {
      let params: readonly number[] | null = null;
      if (textureCoords.length >= count * 8) {
        params = textureCoords.slice(prim * 8, prim * 8 + 8);
      } else if (textureCoords.length >= 8) {
        params = textureCoords.slice(0, 8);
      }
      if (!params) continue;
      const base = prim * 3;
      drawPointSprite(
        frame,
        layout,
        centerX,
        centerY,
        {
          x: vertices[base] ?? 0,
          y: vertices[base + 1] ?? 0,
          z: vertices[base + 2] ?? 0,
        },
        params,
        texture,
        colorAt(prim),
        null,
        pattr,
      );
    }
  }
}

interface FigureHostState {
  bytes: number;
  model: MbacModel;
  actionTable: MtraAction[];
  activeAction: number;
  actionFrame: number;
  pattern: number;
}

interface ActionTableHostState {
  actions: MtraAction[];
}

function loadActionTable(bytes: Uint8Array): MtraAction[] {
  try {
    return parseMtra(bytes);
  } catch (error) {
    diagnostics.warn("m3d", "MTRA 解析失败，使用可读降级", {
      message: error instanceof Error ? error.message : String(error),
    });
    return [{ keyFrames: 0, bones: [], dynamicPolys: [] }];
  }
}

function loadMbac(bytes: Uint8Array): MbacModel {
  try {
    return parseMbac(bytes);
  } catch (error) {
    diagnostics.warn("m3d", "MBAC 解析失败，使用可读降级", {
      message: error instanceof Error ? error.message : String(error),
    });
    return emptyMbacModel();
  }
}

function bytesFromArray(runtime: Runtime, handle: number): Uint8Array {
  const values = runtime.arrayAt(handle).values;
  return Uint8Array.from(values, (value) => value & 0xff);
}

function actionTableOf(runtime: Runtime, handle: number): ActionTableHostState {
  requireHandle(runtime, handle, "ActionTable");
  if (!runtime.hasHost(handle)) {
    runtime.setHost(handle, { actions: loadActionTable(new Uint8Array(0)) } satisfies ActionTableHostState);
  }
  return runtime.hostAt<ActionTableHostState>(handle);
}

function figureStateOf(runtime: Runtime, handle: number): FigureHostState {
  requireHandle(runtime, handle, "Figure");
  if (!runtime.hasHost(handle)) {
    runtime.setHost(handle, {
      bytes: 0,
      model: emptyMbacModel(),
      actionTable: loadActionTable(new Uint8Array(0)),
      activeAction: -1,
      actionFrame: 0,
      pattern: 0,
    } satisfies FigureHostState);
  }
  return runtime.hostAt<FigureHostState>(handle);
}

function drawFigureModel(
  runtime: Runtime,
  graphics3d: number,
  figure: number,
  x: number,
  y: number,
  layoutHandle: number,
  effectHandle: number,
): void {
  const graphicsHandle = runtime.getField(graphics3d, "__graphics");
  if (!graphicsHandle) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定目标");
  requireHandle(runtime, figure, "Figure");
  requireHandle(runtime, layoutHandle, "FigureLayout");
  requireHandle(runtime, effectHandle, "Effect3D");
  const state = figureStateOf(runtime, figure);
  const model = state.model;
  if (model.vertices.length === 0) return;
  const layout = layoutState(runtime, layoutHandle);
  const graphics = runtime.hostAt<Graphics>(graphicsHandle);
  const surface = graphics.surface;
  const effect = effectStateOf(runtime, effectHandle);
  const backend = m3dBackendOf(runtime);
  if (backend) {
    const frame = createDrawFrame(surface, true);
    renderFigureToFrame(runtime, figure, state, model, layout, effect, x, y, frame);
    if (submitM3dFrame(backend, frame, surface)) return;
  }
  const frame = createDrawFrame(surface, false);
  renderFigureToFrame(runtime, figure, state, model, layout, effect, x, y, frame);
  markPixelBufferDirty(surface);
}

function renderFigureToFrame(
  runtime: Runtime,
  figure: number,
  state: FigureHostState,
  model: MbacModel,
  layout: LayoutState,
  effect: EffectState,
  x: number,
  y: number,
  frame: M3dDrawFrame,
): void {
  const action =
    state.activeAction >= 0 && state.activeAction < state.actionTable.length
      ? state.actionTable[state.activeAction]
      : undefined;
  const boneMatrices = sampleBoneMatrices(model, action, state.actionFrame);
  const identity = [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0];
  const vertexBone = new Array<number[] | undefined>(model.vertices.length / 3);
  for (let boneIndex = 0; boneIndex < model.bones.length; boneIndex += 1) {
    const bone = model.bones[boneIndex]!;
    for (
      let vertexIndex = bone.startVertex;
      vertexIndex < bone.startVertex + bone.numVertices && vertexIndex < vertexBone.length;
      vertexIndex += 1
    ) {
      vertexBone[vertexIndex] = boneMatrices[boneIndex] ?? identity;
    }
  }
  let textureHandle = 0;
  const rawTextures = runtime.getField(figure, "__textures");
  const textureIndex = runtime.getField(figure, "__textureIndex");
  if (rawTextures && textureIndex >= 0) {
    textureHandle = runtime.arrayAt(rawTextures).values[textureIndex] ?? 0;
  }
  const texture = textureOf(runtime, textureHandle);
  const transformed = new Array<{ x: number; y: number; z: number }>(vertexBone.length);
  for (let index = 0; index < transformed.length; index += 1) {
    const base = index * 3;
    const matrix = vertexBone[index] ?? identity;
    transformed[index] = affineTransform(matrix, {
      x: model.vertices[base] ?? 0,
      y: model.vertices[base + 1] ?? 0,
      z: model.vertices[base + 2] ?? 0,
    });
  }
  const vertexNormal = (index: number): Normal3 | null => {
    if (!model.normals || model.normals.length < (index + 1) * 3) return null;
    const base = index * 3;
    const nx = model.normals[base] ?? 0;
    const ny = model.normals[base + 1] ?? 0;
    const nz = model.normals[base + 2] ?? 0;
    const matrix = vertexBone[index] ?? identity;
    return normalizeVector(
      matrix[0]! * nx + matrix[1]! * ny + matrix[2]! * nz,
      matrix[4]! * nx + matrix[5]! * ny + matrix[6]! * nz,
      matrix[8]! * nx + matrix[9]! * ny + matrix[10]! * nz,
    );
  };
  const centerX = layout.centerX + x;
  const centerY = layout.centerY + y;
  const projectVertex = (index: number, u = 0, v = 0): Projected | null => {
    const vertex = transformed[index];
    if (!vertex) return null;
    return project(layout, centerX, centerY, vertex, u, v);
  };
  const drawPoly = (poly: MbacPoly, tint: number, textured: boolean): void => {
    const verts = poly.verts;
    const lighting = effect.light !== null && (poly.mat & 0x01) !== 0;
    const sphereActive = effect.sphere !== null && (poly.mat & 0x02) !== 0;
    const projAt = (corner: number): Projected | null => {
      const index = verts[corner];
      if (index === undefined) return null;
      const u = textured ? (poly.uvs?.[corner * 2] ?? 0) : 0;
      const v = textured ? (poly.uvs?.[corner * 2 + 1] ?? 0) : 0;
      return projectVertex(index, u, v);
    };
    const normalsAt = verts.map((index) => vertexNormal(index));
    const drawFaceTri = (c0: number, c1: number, c2: number, skipThirdEdge = false): void => {
      const a = projAt(c0);
      const b = projAt(c1);
      const c = projAt(c2);
      if (!a || !b || !c) return;
      let n0 = normalsAt[c0] ?? null;
      let n1 = normalsAt[c1] ?? null;
      let n2 = normalsAt[c2] ?? null;
      if (!n0 || !n1 || !n2) {
        const i0 = verts[c0];
        const i1 = verts[c1];
        const i2 = verts[c2];
        const p0 = i0 === undefined ? undefined : transformed[i0];
        const p1 = i1 === undefined ? undefined : transformed[i1];
        const p2 = i2 === undefined ? undefined : transformed[i2];
        const face =
          p0 && p1 && p2
            ? faceNormal(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z)
            : null;
        if (!n0) n0 = face;
        if (!n1) n1 = face;
        if (!n2) n2 = face;
      }
      const apply = (point: Projected, normal: Normal3 | null): void => {
        if (normal) {
          point.nx = normal.x;
          point.ny = normal.y;
          point.nz = normal.z;
        }
        if (lighting) {
          point.shade = shadingFactor(
            effect.light,
            normal,
            effect.shading === 1,
            effect.threshold,
            effect.high,
            effect.low,
          );
        }
      };
      apply(a, n0);
      apply(b, n1);
      apply(c, n2);
      drawTriangle(frame, a, b, c, tint, textured ? texture : null, {
        mat: poly.mat,
        clip: null,
        sphere: sphereActive ? effect.sphere : null,
        skipThirdEdge,
      });
    };
    drawFaceTri(0, 1, 2);
    if (verts.length === 4) drawFaceTri(0, 2, 3, true);
  };
  for (const poly of model.polysC3) {
    const color = (model.colors[poly.colorIndex ?? 0] ?? 0xffffff) & 0xffffff;
    drawPoly(poly, color, false);
  }
  for (const poly of model.polysC4) {
    const color = (model.colors[poly.colorIndex ?? 0] ?? 0xffffff) & 0xffffff;
    drawPoly(poly, color, false);
  }
  for (const poly of model.polysT3) drawPoly(poly, 0xffffff, true);
  for (const poly of model.polysT4) drawPoly(poly, 0xffffff, true);
}

function drawCommandListModel(
  runtime: Runtime,
  graphics3d: number,
  textureHandle: number,
  texturesArrayHandle: number,
  x: number,
  y: number,
  layoutHandle: number,
  effectHandle: number,
  commandListHandle: number,
): void {
  if (!layoutHandle || !effectHandle || !commandListHandle) {
    throwJava(runtime, "java/lang/NullPointerException", "drawCommandList 参数为 null");
  }
  const graphicsHandle = runtime.getField(graphics3d, "__graphics");
  if (!graphicsHandle) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定目标");
  const layoutHost = layoutState(runtime, layoutHandle);
  const layout = {
    ...layoutHost,
    affine: [...layoutHost.affine],
    centerX: layoutHost.centerX + x,
    centerY: layoutHost.centerY + y,
  };
  const graphics = runtime.hostAt<Graphics>(graphicsHandle);
  const surface = graphics.surface;
  const effect = effectStateOf(runtime, effectHandle);
  const backend = m3dBackendOf(runtime);
  if (backend) {
    const frame = createDrawFrame(surface, true);
    renderCommandListToFrame(
      runtime,
      textureHandle,
      texturesArrayHandle,
      x,
      y,
      layout,
      effect,
      commandListHandle,
      frame,
    );
    if (submitM3dFrame(backend, frame, surface)) return;
  }
  const frame = createDrawFrame(surface, false);
  renderCommandListToFrame(
    runtime,
    textureHandle,
    texturesArrayHandle,
    x,
    y,
    layout,
    effect,
    commandListHandle,
    frame,
  );
  markPixelBufferDirty(surface);
}

function renderCommandListToFrame(
  runtime: Runtime,
  textureHandle: number,
  texturesArrayHandle: number,
  x: number,
  y: number,
  layout: ReturnType<typeof layoutState>,
  effect: EffectState,
  commandListHandle: number,
  frame: M3dDrawFrame,
): void {
  const commands = runtime.arrayAt(commandListHandle).values;
  let index = 0;
  const next = (): number => {
    if (index >= commands.length) throwJava(runtime, "java/lang/IllegalArgumentException", "命令列表数据截断");
    return commands[index++]! | 0;
  };
  const version = next() >>> 0;
  if (version !== 0xfe000001) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `不支持的命令列表版本：0x${version.toString(16)}`);
  }
  let currentLight: LightState | null = effect.light ? { ...effect.light } : null;
  let threshold = effect.threshold;
  let high = effect.high;
  let low = effect.low;
  let thresholdSet = false;
  let envAttr = 0;
  let clip: ClipRect | null = null;
  let currentTexture = textureHandle;
  const textureArray = texturesArrayHandle ? runtime.arrayAt(texturesArrayHandle).values : null;
  const clampByte = (value: number): number => Math.max(0, Math.min(255, value));
  const drawPrimitiveList = (
    kind: number,
    cmd: number,
    numPrims: number,
    payloadStart: number,
  ): number => {
    const pattr = cmd & 0xff;
    const numVtx =
      kind === 0x02000000
        ? numPrims * 2
        : kind === 0x03000000
          ? numPrims * 3
          : kind === 0x04000000
            ? numPrims * 4
            : numPrims;
    const vtxOffset = payloadStart;
    const normalType =
      kind === 0x03000000 || kind === 0x04000000 ? cmd & 0x0300 : 0;
    const normalSize =
      normalType === 0x0200 ? numPrims * 3 : normalType === 0x0300 ? numVtx * 3 : 0;
    const normalOffset = vtxOffset + numVtx * 3;
    const texCoordOffset = normalOffset + normalSize;
    let hasTexCoord = false;
    let spriteParamType = 0;
    let dataSize = 0;
    if (kind === 0x05000000) {
      spriteParamType = cmd & 0x3000;
      if (spriteParamType === 0x1000) dataSize = 8;
      else if (spriteParamType === 0x2000 || spriteParamType === 0x3000) {
        dataSize = numPrims * 8;
      }
    } else {
      hasTexCoord = (cmd & 0x3000) === 0x3000;
      dataSize = hasTexCoord ? numVtx * 2 : 0;
    }
    const colorsOffset = texCoordOffset + dataSize;
    const colorType = cmd & 0x0c00;
    const colorsSize = colorType === 0x0400 ? 1 : colorType === 0x0800 ? numPrims : 0;
    const end = colorsOffset + colorsSize;
    if (end > commands.length) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "图元命令数据越界");
    }
    const colorAt = (face: number): number => {
      if (colorType === 0x0400) return (commands[colorsOffset] ?? 0xffffff) & 0xffffff;
      if (colorType === 0x0800) return (commands[colorsOffset + face] ?? 0xffffff) & 0xffffff;
      return 0xffffff;
    };
    const readNormal = (normalIndex: number): Normal3 | null => {
      if (normalSize === 0) return null;
      const base = normalOffset + normalIndex * 3;
      if (base + 2 >= commands.length) return null;
      return normalizeVector(commands[base] ?? 0, commands[base + 1] ?? 0, commands[base + 2] ?? 0);
    };
    const readVertex = (vertexIndex: number, faceIndex: number): Projected => {
      const base = vtxOffset + vertexIndex * 3;
      const u = hasTexCoord ? commands[texCoordOffset + vertexIndex * 2] ?? 0 : 0;
      const v = hasTexCoord ? commands[texCoordOffset + vertexIndex * 2 + 1] ?? 0 : 0;
      const projected = project(
        layout,
        layout.centerX,
        layout.centerY,
        { x: commands[base] ?? 0, y: commands[base + 1] ?? 0, z: commands[base + 2] ?? 0 },
        u,
        v,
      );
      projected.color = colorAt(faceIndex);
      return projected;
    };
    const rawFaceNormal = (i0: number, i1: number, i2: number): Normal3 => {
      const a = vtxOffset + i0 * 3;
      const b = vtxOffset + i1 * 3;
      const c = vtxOffset + i2 * 3;
      return faceNormal(
        commands[a] ?? 0,
        commands[a + 1] ?? 0,
        commands[a + 2] ?? 0,
        commands[b] ?? 0,
        commands[b + 1] ?? 0,
        commands[b + 2] ?? 0,
        commands[c] ?? 0,
        commands[c + 1] ?? 0,
        commands[c + 2] ?? 0,
      );
    };
    const lighting =
      currentLight !== null && ((pattr & 0x01) !== 0 || (envAttr & 0x01) !== 0);
    const sphereTexture =
      effect.sphere !== null &&
      ((pattr & 0x02) !== 0 || (envAttr & 0x02) !== 0)
        ? effect.sphere
        : null;
    const toon = effect.shading === 1 || (envAttr & 0x04) !== 0 || thresholdSet;
    const applyNormal = (point: Projected, normal: Normal3 | null): void => {
      if (normal) {
        point.nx = normal.x;
        point.ny = normal.y;
        point.nz = normal.z;
      }
      if (lighting) {
        point.shade = shadingFactor(currentLight, normal, toon, threshold, high, low);
      }
    };
    const texture = textureOf(runtime, currentTexture);
    if (kind === 0x03000000) {
      for (let face = 0; face < numPrims; face += 1) {
        const i0 = face * 3;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const a = readVertex(i0, face);
        const b = readVertex(i1, face);
        const c = readVertex(i2, face);
        if (normalType === 0x0300 && normalSize > 0) {
          applyNormal(a, readNormal(i0));
          applyNormal(b, readNormal(i1));
          applyNormal(c, readNormal(i2));
        } else {
          const n =
            normalType === 0x0200 && normalSize > 0
              ? readNormal(face)
              : rawFaceNormal(i0, i1, i2);
          applyNormal(a, n);
          applyNormal(b, n);
          applyNormal(c, n);
        }
        drawTriangle(frame, a, b, c, colorAt(face), texture, {
          mat: pattr,
          clip,
          sphere: sphereTexture,
        });
      }
    } else if (kind === 0x04000000) {
      for (let face = 0; face < numPrims; face += 1) {
        const i0 = face * 4;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        const a = readVertex(i0, face);
        const b = readVertex(i1, face);
        const c = readVertex(i2, face);
        const d = readVertex(i3, face);
        if (normalType === 0x0300 && normalSize > 0) {
          applyNormal(a, readNormal(i0));
          applyNormal(b, readNormal(i1));
          applyNormal(c, readNormal(i2));
          applyNormal(d, readNormal(i3));
        } else {
          const n =
            normalType === 0x0200 && normalSize > 0
              ? readNormal(face)
              : rawFaceNormal(i0, i1, i2);
          applyNormal(a, n);
          applyNormal(b, n);
          applyNormal(c, n);
          applyNormal(d, n);
        }
        drawTriangle(frame, a, b, c, colorAt(face), texture, {
          mat: pattr,
          clip,
          sphere: sphereTexture,
        });
        drawTriangle(frame, a, c, d, colorAt(face), texture, {
          mat: pattr,
          clip,
          sphere: sphereTexture,
          skipThirdEdge: true,
        });
      }
    } else if (kind === 0x02000000) {
      for (let prim = 0; prim < numPrims; prim += 1) {
        const a = readVertex(prim * 2, prim);
        const b = readVertex(prim * 2 + 1, prim);
        drawLine(frame, a, b, colorAt(prim), { mat: pattr, clip });
      }
    } else if (kind === 0x01000000) {
      for (let prim = 0; prim < numPrims; prim += 1) {
        drawPoint(frame, readVertex(prim, prim), colorAt(prim), {
          mat: pattr,
          clip,
        });
      }
    } else if (kind === 0x05000000) {
      for (let prim = 0; prim < numPrims; prim += 1) {
        let params: readonly number[] | null = null;
        if (spriteParamType === 0x1000) {
          params = commands.slice(texCoordOffset, texCoordOffset + 8);
        } else if (spriteParamType === 0x2000 || spriteParamType === 0x3000) {
          const base = texCoordOffset + prim * 8;
          params = commands.slice(base, base + 8);
        }
        if (!params || params.length < 8) continue;
        const base = vtxOffset + prim * 3;
        drawPointSprite(
          frame,
          layout,
          layout.centerX,
          layout.centerY,
          {
            x: commands[base] ?? 0,
            y: commands[base + 1] ?? 0,
            z: commands[base + 2] ?? 0,
          },
          params,
          texture,
          colorAt(prim),
          clip,
          pattr,
        );
      }
    }
    return end;
  };

  while (index < commands.length) {
    const cmd = next() >>> 0;
    const cmdHigh = (cmd & 0xff000000) >>> 0;
    switch (cmdHigh) {
      case 0x80000000:
        return;
      case 0x81000000:
        index += cmd & 0x00ffffff;
        break;
      case 0x82000000:
        break;
      case 0x83000000: {
        envAttr = cmd & 0x000000ff;
        break;
      }
      case 0x84000000: {
        const x1 = next();
        const y1 = next();
        const x2 = next();
        const y2 = next();
        clip = normalizeClip(x1, y1, x2, y2);
        break;
      }
      case 0x85000000: {
        layout.centerX = next() + x;
        layout.centerY = next() + y;
        break;
      }
      case 0x86000000: {
        const textureIndex = cmd & 0x00ffffff;
        if (textureArray && textureIndex < textureArray.length) currentTexture = textureArray[textureIndex] ?? 0;
        else currentTexture = 0;
        break;
      }
      case 0x87000000: {
        const affineIndex = cmd & 0x00ffffff;
        const affineArray = layout.affineArray;
        if (affineArray) {
          const handles = runtime.arrayAt(affineArray).values;
          const selected = handles[affineIndex];
          layout.affine = selected ? affineOf(runtime, selected) : [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0];
        } else {
          layout.affine = [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0];
        }
        break;
      }
      case 0x90000000: {
        layout.scaleX = next();
        layout.scaleY = next();
        layout.projection = 0x90000000;
        break;
      }
      case 0x91000000: {
        layout.parallelWidth = next();
        layout.parallelHeight = next();
        layout.projection = 0x91000000;
        break;
      }
      case 0x92000000: {
        layout.near = next();
        layout.far = next();
        layout.angle = next();
        layout.projection = 0x92000000;
        break;
      }
      case 0x93000000: {
        layout.near = next();
        layout.far = next();
        layout.perspectiveWidth = next();
        layout.perspectiveHeight = next();
        layout.projection = 0x93000000;
        break;
      }
      case 0xa0000000: {
        const ambient = next();
        currentLight = currentLight
          ? { ...currentLight, ambIntensity: ambient }
          : { x: 0, y: 0, z: 1, dirIntensity: 0, ambIntensity: ambient };
        break;
      }
      case 0xa1000000: {
        const dx = next();
        const dy = next();
        const dz = next();
        const intensity = next();
        const dir = normalizeVector(dx, dy, dz);
        const base = currentLight ?? { x: 0, y: 0, z: 1, dirIntensity: 0, ambIntensity: 0 };
        currentLight = { ...base, x: dir.x, y: dir.y, z: dir.z, dirIntensity: intensity };
        break;
      }
      case 0xaf000000: {
        threshold = clampByte(next());
        high = clampByte(next());
        low = clampByte(next());
        thresholdSet = true;
        break;
      }
      case 0x01000000:
      case 0x02000000:
      case 0x03000000:
      case 0x04000000:
      case 0x05000000: {
        const numPrims = (cmd >>> 16) & 0xff;
        index = drawPrimitiveList(cmdHigh, cmd, numPrims, index);
        break;
      }
      default:
        throwJava(runtime, "java/lang/IllegalArgumentException", `不支持的命令：0x${cmd.toString(16)}`);
    }
  }
}

/** 把 M3D 类形状与原生实现装进 runtime；重复调用幂等。 */
export function installM3d(runtime: Runtime, backend?: M3dRenderBackend): void {
  if (backend !== undefined) M3D_BACKENDS.set(runtime, backend);
  if (runtime.getClass(`${PACKAGE}/Graphics3D`)) return;

  for (const name of CLASSES) runtime.defineCoreClass(SPECS[name]);

  const g3d = `${PACKAGE}/Graphics3D`;
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_LIST_VERSION_1_0", "I"), 0xfe000001);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_END", "I"), 0x80000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_NOP", "I"), 0x81000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_FLUSH", "I"), 0x82000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_ATTRIBUTE", "I"), 0x83000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_CLIP", "I"), 0x84000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_CENTER", "I"), 0x85000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_TEXTURE_INDEX", "I"), 0x86000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_AFFINE_INDEX", "I"), 0x87000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_PARALLEL_SCALE", "I"), 0x90000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_PARALLEL_SIZE", "I"), 0x91000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_PERSPECTIVE_FOV", "I"), 0x92000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_PERSPECTIVE_WH", "I"), 0x93000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_AMBIENT_LIGHT", "I"), 0xa0000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_DIRECTION_LIGHT", "I"), 0xa1000000);
  runtime.setStatic(runtime.staticKey(g3d, "COMMAND_THRESHOLD", "I"), 0xaf000000);
  for (const [name, value] of Object.entries({
    ENV_ATTR_LIGHTING: 1,
    ENV_ATTR_SEMI_TRANSPARENT: 8,
    ENV_ATTR_SPHERE_MAP: 2,
    ENV_ATTR_TOON_SHADING: 4,
    PATTR_BLEND_ADD: 64,
    PATTR_BLEND_HALF: 32,
    PATTR_BLEND_NORMAL: 0,
    PATTR_BLEND_SUB: 96,
    PATTR_COLORKEY: 16,
    PATTR_LIGHTING: 1,
    PATTR_SPHERE_MAP: 2,
    PDATA_COLOR_NONE: 0,
    PDATA_COLOR_PER_COMMAND: 1024,
    PDATA_COLOR_PER_FACE: 2048,
    PDATA_NORMAL_NONE: 0,
    PDATA_NORMAL_PER_FACE: 512,
    PDATA_NORMAL_PER_VERTEX: 768,
    PDATA_POINT_SPRITE_PARAMS_PER_CMD: 4096,
    PDATA_POINT_SPRITE_PARAMS_PER_FACE: 8192,
    PDATA_POINT_SPRITE_PARAMS_PER_VERTEX: 12288,
    PDATA_TEXURE_COORD: 12288,
    PDATA_TEXURE_COORD_NONE: 0,
    POINT_SPRITE_LOCAL_SIZE: 0,
    POINT_SPRITE_NO_PERS: 2,
    POINT_SPRITE_PERSPECTIVE: 0,
    POINT_SPRITE_PIXEL_SIZE: 1,
    PRIMITVE_LINES: 0x2000000,
    PRIMITVE_POINTS: 0x1000000,
    PRIMITVE_POINT_SPRITES: 0x5000000,
    PRIMITVE_QUADS: 0x4000000,
    PRIMITVE_TRIANGLES: 0x3000000,
  })) {
    runtime.setStatic(runtime.staticKey(g3d, name, "I"), value);
  }

  runtime.setStatic(runtime.staticKey(`${PACKAGE}/Effect3D`, "NORMAL_SHADING", "I"), 0);
  runtime.setStatic(runtime.staticKey(`${PACKAGE}/Effect3D`, "TOON_SHADING", "I"), 1);

  const unsupported = (fullName: string, method: string): never => {
    diagnostics.warn("m3d", "M3D 方法尚未实现", { className: fullName, method });
    return throwJava(
      runtime,
      "java/lang/UnsupportedOperationException",
      `当前版本暂不支持 M3D 方法：${fullName}.${method}`,
    );
  };

  for (const name of CLASSES) {
    const fullName = `${PACKAGE}/${name}`;
    const classFile = SPECS[name];
    for (const method of classFile.methods) {
      const key = `${fullName}.${method.name}${method.descriptor}`;
      const handler = HANDLERS.get(key);
      runtime.registerNative(fullName, method.name, method.descriptor, handler ?? (() =>
        unsupported(fullName, `${method.name}${method.descriptor}`)));
    }
  }
}

type Handler = (runtime: Runtime, args: readonly number[]) => number | undefined;
const HANDLERS = new Map<string, Handler>();

function handler(className: string, method: string, descriptor: string, fn: Handler): void {
  HANDLERS.set(`${PACKAGE}/${className}.${method}${descriptor}`, fn);
}

function newVector(runtime: Runtime, x: number, y: number, z: number): number {
  const handle = runtime.allocateObject(`${PACKAGE}/Vector3D`);
  setVector(runtime, handle, x, y, z);
  return handle;
}

// ---- Vector3D -------------------------------------------------------------
handler("Vector3D", "<init>", "()V", () => undefined);
handler("Vector3D", "<init>", "(III)V", (runtime, args) => {
  setVector(runtime, args[0], args[1], args[2], args[3]);
  return undefined;
});
handler("Vector3D", "<init>", `(${VECTOR})V`, (runtime, args) => {
  const v = vector(runtime, requireHandle(runtime, args[1], "Vector3D"));
  setVector(runtime, args[0], v.x, v.y, v.z);
  return undefined;
});
for (const [method, axis] of [
  ["getX", "x"],
  ["getY", "y"],
  ["getZ", "z"],
] as const) {
  handler("Vector3D", method, "()I", (runtime, args) => runtime.getField(args[0], axis));
}
handler("Vector3D", "innerProduct", `(${VECTOR})I`, (runtime, args) => {
  const a = vector(runtime, args[0]);
  const b = vector(runtime, args[1]);
  return (a.x * b.x + a.y * b.y + a.z * b.z) | 0;
});
handler("Vector3D", "innerProduct", `(${VECTOR}${VECTOR})I`, (runtime, args) => {
  const a = vector(runtime, args[0]);
  const b = vector(runtime, args[1]);
  return (a.x * b.x + a.y * b.y + a.z * b.z) | 0;
});
handler("Vector3D", "outerProduct", `(${VECTOR})V`, (runtime, args) => {
  const a = vector(runtime, args[0]);
  const b = vector(runtime, args[1]);
  setVector(runtime, args[0], a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  return undefined;
});
handler("Vector3D", "outerProduct", `(${VECTOR}${VECTOR})${VECTOR}`, (runtime, args) => {
  const a = vector(runtime, args[0]);
  const b = vector(runtime, args[1]);
  return newVector(runtime, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
});
handler("Vector3D", "set", "(III)V", (runtime, args) => {
  setVector(runtime, args[0], args[1], args[2], args[3]);
  return undefined;
});
handler("Vector3D", "set", `(${VECTOR})V`, (runtime, args) => {
  const v = vector(runtime, args[1]);
  setVector(runtime, args[0], v.x, v.y, v.z);
  return undefined;
});
for (const [method, axis] of [
  ["setX", "x"],
  ["setY", "y"],
  ["setZ", "z"],
] as const) {
  handler("Vector3D", method, "(I)V", (runtime, args) => {
    runtime.setField(args[0], axis, args[1]);
    return undefined;
  });
}
handler("Vector3D", "unit", "()V", (runtime, args) => {
  const v = vector(runtime, args[0]);
  const length = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (length < 1e-9) {
    setVector(runtime, args[0], 0, 0, FIXED);
  } else {
    setVector(
      runtime,
      args[0],
      Math.round((v.x / length) * FIXED),
      Math.round((v.y / length) * FIXED),
      Math.round((v.z / length) * FIXED),
    );
  }
  return undefined;
});

// ---- AffineTrans ----------------------------------------------------------
handler("AffineTrans", "<init>", "()V", (runtime, args) => {
  writeAffine(runtime, args[0], [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0]);
  return undefined;
});
handler("AffineTrans", "<init>", `(${AFFINE})V`, (runtime, args) => {
  writeAffine(runtime, args[0], affineOf(runtime, args[1]));
  return undefined;
});
for (const [signature, fromArray] of [
  ["([I)V", (runtime: Runtime, args: readonly number[]) => intArray(runtime, args[1], "AffineTrans")],
  ["([II)V", (runtime: Runtime, args: readonly number[]) => intArray(runtime, args[1], "AffineTrans").slice(args[2], args[2] + 12)],
] as const) {
  handler("AffineTrans", "<init>", signature, (runtime, args) => {
    writeAffine(runtime, args[0], fromArray(runtime, args));
    return undefined;
  });
}
handler("AffineTrans", "<init>", "([[I)V", (runtime, args) => {
  const rows = intArray(runtime, args[1], "AffineTrans");
  const values: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    const handle = rows[row] ?? 0;
    values.push(...intArray(runtime, handle, "AffineTrans row").slice(0, 4));
  }
  writeAffine(runtime, args[0], values);
  return undefined;
});
handler("AffineTrans", "<init>", "(IIIIIIIIIIII)V", (runtime, args) => {
  writeAffine(runtime, args[0], args.slice(1, 13));
  return undefined;
});
handler("AffineTrans", "get", "([I)V", (runtime, args) => writeAffineArray(runtime, args, 0));
handler("AffineTrans", "get", "([II)V", (runtime, args) => writeAffineArray(runtime, args, args[2]));
handler("AffineTrans", "set", `(${AFFINE})V`, (runtime, args) => {
  writeAffine(runtime, args[0], affineOf(runtime, args[1]));
  return undefined;
});
for (const [signature, offsetIndex] of [
  ["([I)V", -1],
  ["([II)V", 2],
] as const) {
  handler("AffineTrans", "set", signature, (runtime, args) => {
    const values = intArray(runtime, args[1], "AffineTrans");
    const offset = offsetIndex < 0 ? 0 : args[offsetIndex]!;
    writeAffine(runtime, args[0], values.slice(offset, offset + 12));
    return undefined;
  });
}
handler("AffineTrans", "set", "([[I)V", (runtime, args) => {
  const rows = intArray(runtime, args[1], "AffineTrans");
  const values: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    values.push(...intArray(runtime, rows[row] ?? 0, "AffineTrans row").slice(0, 4));
  }
  writeAffine(runtime, args[0], values);
  return undefined;
});
handler("AffineTrans", "set", "(IIIIIIIIIIII)V", (runtime, args) => {
  writeAffine(runtime, args[0], args.slice(1, 13));
  return undefined;
});
handler("AffineTrans", "setIdentity", "()V", (runtime, args) => {
  writeAffine(runtime, args[0], [FIXED, 0, 0, 0, 0, FIXED, 0, 0, 0, 0, FIXED, 0]);
  return undefined;
});
for (const [method, axis] of [
  ["rotationX", "x"],
  ["rotationY", "y"],
  ["rotationZ", "z"],
  ["setRotationX", "x"],
  ["setRotationY", "y"],
  ["setRotationZ", "z"],
] as const) {
  handler("AffineTrans", method, "(I)V", (runtime, args) => {
    const c = cosFixed(args[1]);
    const s = sinFixed(args[1]);
    const m =
      axis === "x"
        ? [FIXED, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]
        : axis === "y"
          ? [c, 0, s, 0, 0, FIXED, 0, 0, -s, 0, c, 0]
          : [c, -s, 0, 0, s, c, 0, 0, 0, 0, FIXED, 0];
    writeAffine(runtime, args[0], m);
    return undefined;
  });
}
handler("AffineTrans", "rotationV", `(${VECTOR}I)V`, (runtime, args) => {
  setRotation(runtime, args[0], vector(runtime, args[1]), args[2]);
  return undefined;
});
handler("AffineTrans", "setRotation", `(${VECTOR}I)V`, (runtime, args) => {
  setRotation(runtime, args[0], vector(runtime, args[1]), args[2]);
  return undefined;
});
handler("AffineTrans", "setViewTrans", `(${VECTOR}${VECTOR}${VECTOR})V`, (runtime, args) => {
  lookAt(runtime, args[0], args[1], args[2], args[3]);
  return undefined;
});
handler("AffineTrans", "lookAt", `(${VECTOR}${VECTOR}${VECTOR})V`, (runtime, args) => {
  lookAt(runtime, args[0], args[1], args[2], args[3]);
  return undefined;
});
handler("AffineTrans", "mul", `(${AFFINE})V`, (runtime, args) => {
  writeAffine(runtime, args[0], mulAffine(affineOf(runtime, args[0]), affineOf(runtime, args[1])));
  return undefined;
});
handler("AffineTrans", "mul", `(${AFFINE}${AFFINE})V`, (runtime, args) => {
  writeAffine(runtime, args[0], mulAffine(affineOf(runtime, args[1]), affineOf(runtime, args[2])));
  return undefined;
});
for (const method of ["multiply"] as const) {
  handler("AffineTrans", method, `(${AFFINE})V`, (runtime, args) => {
    writeAffine(runtime, args[0], mulAffine(affineOf(runtime, args[0]), affineOf(runtime, args[1])));
    return undefined;
  });
  handler("AffineTrans", method, `(${AFFINE}${AFFINE})V`, (runtime, args) => {
    writeAffine(runtime, args[0], mulAffine(affineOf(runtime, args[1]), affineOf(runtime, args[2])));
    return undefined;
  });
}
handler("AffineTrans", "transform", `(${VECTOR})${VECTOR}`, (runtime, args) => {
  const out = transformFixed(affineOf(runtime, args[0]), vector(runtime, args[1]));
  return newVector(runtime, out.x, out.y, out.z);
});
handler("AffineTrans", "transPoint", `(${VECTOR})${VECTOR}`, (runtime, args) => {
  const out = transformFixed(affineOf(runtime, args[0]), vector(runtime, args[1]));
  return newVector(runtime, out.x, out.y, out.z);
});

// ---- Light ----------------------------------------------------------------
handler("Light", "<init>", "()V", (runtime, args) => {
  runtime.setField(args[0], "__direction", newVector(runtime, 0, 0, FIXED));
  runtime.setField(args[0], "__dirIntensity", FIXED);
  runtime.setField(args[0], "__ambIntensity", 0);
  return undefined;
});
handler("Light", "<init>", `(${VECTOR}II)V`, (runtime, args) => {
  runtime.setField(args[0], "__direction", requireHandle(runtime, args[1], "Light.direction"));
  runtime.setField(args[0], "__dirIntensity", args[2]);
  runtime.setField(args[0], "__ambIntensity", args[3]);
  return undefined;
});
for (const [method, field] of [
  ["getAmbientIntensity", "__ambIntensity"],
  ["getAmbIntensity", "__ambIntensity"],
  ["getDirIntensity", "__dirIntensity"],
  ["getParallelLightIntensity", "__dirIntensity"],
] as const) {
  handler("Light", method, "()I", (runtime, args) => runtime.getField(args[0], field));
}
for (const [method, field] of [
  ["setAmbientIntensity", "__ambIntensity"],
  ["setAmbIntensity", "__ambIntensity"],
  ["setDirIntensity", "__dirIntensity"],
  ["setParallelLightIntensity", "__dirIntensity"],
] as const) {
  handler("Light", method, "(I)V", (runtime, args) => {
    runtime.setField(args[0], field, args[1]);
    return undefined;
  });
}
for (const method of ["getDirection", "getParallelLightDirection"] as const) {
  handler("Light", method, `()${VECTOR}`, (runtime, args) => runtime.getField(args[0], "__direction"));
}
for (const method of ["setDirection", "setParallelLightDirection"] as const) {
  handler("Light", method, `(${VECTOR})V`, (runtime, args) => {
    runtime.setField(args[0], "__direction", requireHandle(runtime, args[1], "Light.direction"));
    return undefined;
  });
}

// ---- Effect3D -------------------------------------------------------------
handler("Effect3D", "<init>", "()V", (runtime, args) => {
  runtime.setField(args[0], "__shading", 0);
  runtime.setField(args[0], "__transparency", 1);
  return undefined;
});
handler("Effect3D", "<init>", `(${LIGHT}IZ${TEXTURE})V`, (runtime, args) => {
  runtime.setField(args[0], "__light", args[1]);
  runtime.setField(args[0], "__shading", args[2]);
  runtime.setField(args[0], "__transparency", args[3]);
  runtime.setField(args[0], "__texture", args[4]);
  return undefined;
});
handler("Effect3D", "getLight", `()${LIGHT}`, (runtime, args) => runtime.getField(args[0], "__light"));
handler("Effect3D", "getShading", "()I", (runtime, args) => runtime.getField(args[0], "__shading"));
handler("Effect3D", "getShadingType", "()I", (runtime, args) => runtime.getField(args[0], "__shading"));
handler("Effect3D", "getSphereMap", `()${TEXTURE}`, (runtime, args) => runtime.getField(args[0], "__texture"));
handler("Effect3D", "getSphereTexture", `()${TEXTURE}`, (runtime, args) => runtime.getField(args[0], "__texture"));
handler("Effect3D", "isSemiTransparentEnabled", "()Z", (runtime, args) => runtime.getField(args[0], "__transparency"));
handler("Effect3D", "isTransparency", "()Z", (runtime, args) => runtime.getField(args[0], "__transparency"));
handler("Effect3D", "setLight", `(${LIGHT})V`, (runtime, args) => {
  runtime.setField(args[0], "__light", args[1]);
  return undefined;
});
handler("Effect3D", "setShading", "(I)V", (runtime, args) => {
  runtime.setField(args[0], "__shading", args[1]);
  return undefined;
});
handler("Effect3D", "setShadingType", "(I)V", (runtime, args) => {
  runtime.setField(args[0], "__shading", args[1]);
  return undefined;
});
for (const method of ["setSphereMap", "setSphereTexture"] as const) {
  handler("Effect3D", method, `(${TEXTURE})V`, (runtime, args) => {
    runtime.setField(args[0], "__texture", args[1]);
    return undefined;
  });
}
for (const method of ["setSemiTransparentEnabled", "setTransparency"] as const) {
  handler("Effect3D", method, "(Z)V", (runtime, args) => {
    runtime.setField(args[0], "__transparency", args[1] ? 1 : 0);
    return undefined;
  });
}
for (const method of ["setThreshold", "setToonParams"] as const) {
  handler("Effect3D", method, "(III)V", (runtime, args) => {
    runtime.setField(args[0], "__toonThreshold", args[1]);
    runtime.setField(args[0], "__toonHigh", args[2]);
    runtime.setField(args[0], "__toonLow", args[3]);
    return undefined;
  });
}
for (const [method, field] of [
  ["getThreshold", "__toonThreshold"],
  ["getThresholdHigh", "__toonHigh"],
  ["getThresholdLow", "__toonLow"],
  ["getToonHigh", "__toonHigh"],
  ["getToonLow", "__toonLow"],
  ["getToonThreshold", "__toonThreshold"],
] as const) {
  handler("Effect3D", method, "()I", (runtime, args) => runtime.getField(args[0], field));
}

// ---- FigureLayout ---------------------------------------------------------
handler("FigureLayout", "<init>", "()V", (runtime, args) => {
  runtime.setField(args[0], "__scaleX", 512);
  runtime.setField(args[0], "__scaleY", 512);
  runtime.setField(args[0], "__projection", COMMAND_PARALLEL_SCALE);
  return undefined;
});
handler("FigureLayout", "<init>", `(${AFFINE}IIII)V`, (runtime, args) => {
  runtime.setField(args[0], "__affine", args[1]);
  runtime.setField(args[0], "__scaleX", args[2]);
  runtime.setField(args[0], "__scaleY", args[3]);
  runtime.setField(args[0], "__centerX", args[4]);
  runtime.setField(args[0], "__centerY", args[5]);
  runtime.setField(args[0], "__projection", COMMAND_PARALLEL_SCALE);
  return undefined;
});
for (const [method, field] of [
  ["getCenterX", "__centerX"],
  ["getCenterY", "__centerY"],
  ["getParallelHeight", "__parallelHeight"],
  ["getParallelWidth", "__parallelWidth"],
  ["getScaleX", "__scaleX"],
  ["getScaleY", "__scaleY"],
] as const) {
  handler("FigureLayout", method, "()I", (runtime, args) => runtime.getField(args[0], field));
}
handler("FigureLayout", "getAffineTrans", `()${AFFINE}`, (runtime, args) => runtime.getField(args[0], "__affine"));
handler("FigureLayout", "setAffineTrans", `(${AFFINE})V`, (runtime, args) => {
  runtime.setField(args[0], "__affine", args[1]);
  return undefined;
});
for (const method of ["setAffineTrans", "setAffineTransArray"] as const) {
  handler("FigureLayout", method, `([${AFFINE})V`, (runtime, args) => {
    const values = intArray(runtime, args[1], "AffineTrans[]");
    runtime.setField(args[0], "__affineArray", args[1]);
    if (values.length > 0) runtime.setField(args[0], "__affine", values[0]!);
    return undefined;
  });
}
handler("FigureLayout", "selectAffineTrans", "(I)V", (runtime, args) => {
  const values = intArray(runtime, runtime.getField(args[0], "__affineArray"), "AffineTrans[]");
  if (args[1] < 0 || args[1] >= values.length) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "AffineTrans 下标越界");
  }
  runtime.setField(args[0], "__affine", values[args[1]]!);
  return undefined;
});
handler("FigureLayout", "setCenter", "(II)V", (runtime, args) => {
  runtime.setField(args[0], "__centerX", args[1]);
  runtime.setField(args[0], "__centerY", args[2]);
  return undefined;
});
handler("FigureLayout", "setParallelSize", "(II)V", (runtime, args) => {
  runtime.setField(args[0], "__parallelWidth", args[1]);
  runtime.setField(args[0], "__parallelHeight", args[2]);
  runtime.setField(args[0], "__projection", COMMAND_PARALLEL_SIZE);
  return undefined;
});
handler("FigureLayout", "setPerspective", "(III)V", (runtime, args) => {
  runtime.setField(args[0], "__near", args[1]);
  runtime.setField(args[0], "__far", args[2]);
  runtime.setField(args[0], "__angle", args[3]);
  runtime.setField(args[0], "__projection", COMMAND_PERSPECTIVE_FOV);
  return undefined;
});
handler("FigureLayout", "setPerspective", "(IIII)V", (runtime, args) => {
  runtime.setField(args[0], "__near", args[1]);
  runtime.setField(args[0], "__far", args[2]);
  runtime.setField(args[0], "__perspectiveWidth", args[3]);
  runtime.setField(args[0], "__perspectiveHeight", args[4]);
  runtime.setField(args[0], "__projection", COMMAND_PERSPECTIVE_WH);
  return undefined;
});
handler("FigureLayout", "setScale", "(II)V", (runtime, args) => {
  runtime.setField(args[0], "__scaleX", args[1]);
  runtime.setField(args[0], "__scaleY", args[2]);
  runtime.setField(args[0], "__projection", COMMAND_PARALLEL_SCALE);
  return undefined;
});

// ---- Texture --------------------------------------------------------------
function loadTexture(runtime: Runtime, bytes: Uint8Array, forModel: boolean, handle: number): void {
  const decoded = decodeBmp(bytes);
  runtime.setHost(handle, {
    width: decoded?.width ?? 0,
    height: decoded?.height ?? 0,
    pixels: decoded?.pixels ?? new Uint8ClampedArray(0),
    forModel,
  });
}
handler("Texture", "<init>", "([BZ)V", (runtime, args) => {
  const values = intArray(runtime, requireHandle(runtime, args[1], "Texture 数据"), "Texture 数据");
  loadTexture(runtime, Uint8Array.from(values, (value) => value & 0xff), args[2] !== 0, args[0]);
  return undefined;
});
handler("Texture", "<init>", "(Ljava/lang/String;Z)V", (runtime, args) => {
  const name = runtime.stringAt(args[1]);
  const bytes = runtime.readResource(name.startsWith("/") ? name.slice(1) : name);
  if (!bytes) throwJava(runtime, "java/io/IOException", `找不到纹理资源：${name}`);
  loadTexture(runtime, bytes, args[2] !== 0, args[0]);
  return undefined;
});
handler("Texture", "dispose", "()V", () => undefined);

// ---- Figure / ActionTable -------------------------------------------------
handler("Figure", "<init>", "([B)V", (runtime, args) => {
  const bytesHandle = requireHandle(runtime, args[1], "Figure 数据");
  const bytes = bytesFromArray(runtime, bytesHandle);
  runtime.setField(args[0], "__pattern", 0);
  runtime.setField(args[0], "__textures", 0);
  runtime.setField(args[0], "__textureIndex", -1);
  runtime.setHost(args[0], {
    bytes: bytesHandle,
    model: loadMbac(bytes),
    actionTable: loadActionTable(new Uint8Array(0)),
    activeAction: -1,
    actionFrame: 0,
    pattern: 0,
  } satisfies FigureHostState);
  return undefined;
});
handler("Figure", "<init>", "(Ljava/lang/String;)V", (runtime, args) => {
  const name = runtime.stringAt(args[1]);
  const bytes = runtime.readResource(name.startsWith("/") ? name.slice(1) : name);
  if (!bytes) throwJava(runtime, "java/io/IOException", `找不到模型资源：${name}`);
  const handle = runtime.allocateArray("B", bytes.length);
  runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
  runtime.setField(args[0], "__pattern", 0);
  runtime.setField(args[0], "__textures", 0);
  runtime.setField(args[0], "__textureIndex", -1);
  runtime.setHost(args[0], {
    bytes: handle,
    model: loadMbac(bytes),
    actionTable: loadActionTable(new Uint8Array(0)),
    activeAction: -1,
    actionFrame: 0,
    pattern: 0,
  } satisfies FigureHostState);
  return undefined;
});
handler("Figure", "dispose", "()V", (runtime, args) => {
  runtime.setHost(args[0], {
    bytes: 0,
    model: emptyMbacModel(),
    actionTable: loadActionTable(new Uint8Array(0)),
    activeAction: -1,
    actionFrame: 0,
    pattern: 0,
  } satisfies FigureHostState);
  return undefined;
});
handler("Figure", "getNumPattern", "()I", (runtime, args) => figureStateOf(runtime, args[0]!).model.numPatterns);
handler("Figure", "getNumTextures", "()I", (runtime, args) => {
  const raw = runtime.getField(args[0], "__textures");
  return raw ? runtime.arrayAt(raw).values.length : 0;
});
handler("Figure", "getTexture", `()${TEXTURE}`, (runtime, args) => {
  const raw = runtime.getField(args[0], "__textures");
  if (!raw) return 0;
  const index = runtime.getField(args[0], "__textureIndex");
  return runtime.arrayAt(raw).values[index] ?? 0;
});
handler("Figure", "selectTexture", "(I)V", (runtime, args) => {
  const raw = runtime.getField(args[0], "__textures");
  const values = raw ? runtime.arrayAt(raw).values : [];
  if (args[1] < 0 || args[1] >= values.length) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "纹理下标越界");
  }
  runtime.setField(args[0], "__textureIndex", args[1]);
  return undefined;
});
handler("Figure", "setPattern", "(I)V", (runtime, args) => {
  runtime.setField(args[0], "__pattern", args[1]);
  const state = figureStateOf(runtime, args[0]!);
  state.pattern = args[1] ?? 0;
  return undefined;
});
handler("Figure", "setPosture", `(${ACTION}II)V`, (runtime, args) => {
  requireHandle(runtime, args[1], "ActionTable");
  const actionIndex = args[2] ?? 0;
  const frame = Math.max(0, args[3] ?? 0);
  const table = actionTableOf(runtime, args[1]!);
  if (actionIndex < 0 || actionIndex >= table.actions.length) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "动作下标越界");
  }
  const state = figureStateOf(runtime, args[0]!);
  state.actionTable = table.actions;
  state.activeAction = actionIndex;
  state.actionFrame = frame;
  const action = table.actions[actionIndex];
  state.pattern = sampleDynamicPattern(action, frame, state.pattern);
  runtime.setField(args[0], "__pattern", state.pattern);
  return undefined;
});
handler("Figure", "setTexture", `(${TEXTURE})V`, (runtime, args) => {
  requireHandle(runtime, args[1], "Texture");
  const array = runtime.allocateArray(`L${PACKAGE}/Texture;`, 1);
  runtime.arrayAt(array).values[0] = args[1];
  runtime.setField(args[0], "__textures", array);
  runtime.setField(args[0], "__textureIndex", 0);
  return undefined;
});
handler("Figure", "setTexture", `([${TEXTURE})V`, (runtime, args) => {
  const arrayHandle = requireHandle(runtime, args[1], "Texture[]");
  const values = runtime.arrayAt(arrayHandle).values;
  if (values.length === 0) throwJava(runtime, "java/lang/IllegalArgumentException", "纹理数组不能为空");
  runtime.setField(args[0], "__textures", arrayHandle);
  runtime.setField(args[0], "__textureIndex", -1);
  return undefined;
});
handler("ActionTable", "<init>", "([B)V", (runtime, args) => {
  const bytesHandle = requireHandle(runtime, args[1], "ActionTable 数据");
  const actions = loadActionTable(bytesFromArray(runtime, bytesHandle));
  runtime.setHost(args[0], { actions } satisfies ActionTableHostState);
  return undefined;
});
handler("ActionTable", "<init>", "(Ljava/lang/String;)V", (runtime, args) => {
  const name = runtime.stringAt(args[1]);
  const bytes = runtime.readResource(name.startsWith("/") ? name.slice(1) : name);
  if (!bytes) throwJava(runtime, "java/io/IOException", `找不到动作资源：${name}`);
  runtime.setHost(args[0], { actions: loadActionTable(bytes) } satisfies ActionTableHostState);
  return undefined;
});
handler("ActionTable", "dispose", "()V", (runtime, args) => {
  runtime.setHost(args[0], { actions: [] } satisfies ActionTableHostState);
  return undefined;
});
handler("ActionTable", "getNumAction", "()I", (runtime, args) => actionTableOf(runtime, args[0]!).actions.length);
handler("ActionTable", "getNumActions", "()I", (runtime, args) => actionTableOf(runtime, args[0]!).actions.length);
const actionFrames = (runtime: Runtime, args: readonly number[]): number => {
  const actions = actionTableOf(runtime, args[0]!).actions;
  const index = args[1] ?? 0;
  if (index < 0 || index >= actions.length) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "动作下标越界");
  }
  return (actions[index]!.keyFrames << 16) | 0;
};
handler("ActionTable", "getNumFrame", "(I)I", actionFrames);
handler("ActionTable", "getNumFrames", "(I)I", actionFrames);

// ---- Graphics3D -----------------------------------------------------------
handler("Graphics3D", "<init>", "()V", () => undefined);
handler("Graphics3D", "bind", `(${GRAPHICS})V`, (runtime, args) => {
  requireHandle(runtime, args[1], "Graphics");
  runtime.setField(args[0], "__graphics", args[1]);
  return undefined;
});
handler("Graphics3D", "release", `(${GRAPHICS})V`, (runtime, args) => {
  runtime.setField(args[0], "__graphics", 0);
  return undefined;
});
handler("Graphics3D", "dispose", "()V", (runtime, args) => {
  runtime.setField(args[0], "__graphics", 0);
  return undefined;
});
handler("Graphics3D", "flush", "()V", () => undefined);
handler("Graphics3D", "renderFigure", `(${FIGURE}II${LAYOUT}${EFFECT})V`, (runtime, args) => {
  drawFigureModel(runtime, args[0]!, args[1]!, args[2] ?? 0, args[3] ?? 0, args[4]!, args[5]!);
  return undefined;
});
handler("Graphics3D", "drawFigure", `(${FIGURE}II${LAYOUT}${EFFECT})V`, (runtime, args) => {
  drawFigureModel(runtime, args[0]!, args[1]!, args[2] ?? 0, args[3] ?? 0, args[4]!, args[5]!);
  return undefined;
});
handler(
  "Graphics3D",
  "renderPrimitives",
  `(${TEXTURE}II${LAYOUT}${EFFECT}II[I[I[I[I)V`,
  (runtime, args) => {
    const graphicsHandle = runtime.getField(args[0], "__graphics");
    if (!graphicsHandle) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定目标");
    const layout = layoutState(runtime, requireHandle(runtime, args[4], "FigureLayout"));
    const effect = effectStateOf(runtime, requireHandle(runtime, args[5], "Effect3D"));
    const texture = textureOf(runtime, args[1]);
    const surface = runtime.hostAt<Graphics>(graphicsHandle).surface;
    const vertexCoords = intArray(runtime, requireHandle(runtime, args[8], "vertexCoords"), "vertexCoords");
    const normals = intArray(runtime, requireHandle(runtime, args[9], "normals"), "normals");
    const textureCoords = intArray(runtime, requireHandle(runtime, args[10], "textureCoords"), "textureCoords");
    const colors = intArray(runtime, requireHandle(runtime, args[11], "colors"), "colors");
    const backend = m3dBackendOf(runtime);
    if (backend) {
      const frame = createDrawFrame(surface, true);
      drawPrimitives(
        frame,
        layout,
        args[2],
        args[3],
        effect,
        args[6],
        args[7],
        vertexCoords,
        normals,
        textureCoords,
        colors,
        texture,
      );
      if (submitM3dFrame(backend, frame, surface)) return undefined;
    }
    const frame = createDrawFrame(surface, false);
    drawPrimitives(
      frame,
      layout,
      args[2],
      args[3],
      effect,
      args[6],
      args[7],
      vertexCoords,
      normals,
      textureCoords,
      colors,
      texture,
    );
    markPixelBufferDirty(surface);
    return undefined;
  },
);
handler("Graphics3D", "drawCommandList", `(${TEXTURE}II${LAYOUT}${EFFECT}[I)V`, (runtime, args) => {
  drawCommandListModel(runtime, args[0]!, args[1] ?? 0, 0, args[2] ?? 0, args[3] ?? 0, args[4]!, args[5]!, args[6]!);
  return undefined;
});
handler("Graphics3D", "drawCommandList", `([${TEXTURE}II${LAYOUT}${EFFECT}[I)V`, (runtime, args) => {
  drawCommandListModel(runtime, args[0]!, 0, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4]!, args[5]!, args[6]!);
  return undefined;
});

// ---- Util3D ---------------------------------------------------------------
handler("Util3D", "sqrt", "(I)I", (_runtime, args) => Math.floor(Math.sqrt(Math.max(0, args[0]))) | 0);
handler("Util3D", "sin", "(I)I", (_runtime, args) => sinFixed(args[0]));
handler("Util3D", "cos", "(I)I", (_runtime, args) => cosFixed(args[0]));

function writeAffineArray(runtime: Runtime, args: readonly number[], offset: number): undefined {
  const values = intArray(runtime, args[1], "AffineTrans");
  const m = affineOf(runtime, args[0]);
  for (let index = 0; index < 12; index += 1) values[offset + index] = m[index] ?? 0;
  return undefined;
}

function setRotation(runtime: Runtime, handle: number, v: { x: number; y: number; z: number }, angle: number): void {
  const c = cosFixed(angle);
  const s = sinFixed(angle);
  const nc = FIXED - c;
  const length = Math.hypot(v.x, v.y, v.z) || 1;
  const x = Math.round((v.x / length) * FIXED);
  const y = Math.round((v.y / length) * FIXED);
  const z = Math.round((v.z / length) * FIXED);
  const xs = (x * s + 2048) >> 12;
  const ys = (y * s + 2048) >> 12;
  const zs = (z * s + 2048) >> 12;
  const xync = ((((x * y + 2048) >> 12) * nc + 2048) >> 12) | 0;
  const yznc = ((((y * z + 2048) >> 12) * nc + 2048) >> 12) | 0;
  const zxnc = ((((z * x + 2048) >> 12) * nc + 2048) >> 12) | 0;
  writeAffine(runtime, handle, [
    (c + ((((x * x + 2048) >> 12) * nc + 2048) >> 12)) | 0,
    (xync - zs) | 0,
    (zxnc + ys) | 0,
    0,
    (zs + xync) | 0,
    (c + ((((y * y + 2048) >> 12) * nc + 2048) >> 12)) | 0,
    (yznc - xs) | 0,
    0,
    (zxnc - ys) | 0,
    (xs + yznc) | 0,
    (c + ((((z * z + 2048) >> 12) * nc + 2048) >> 12)) | 0,
    0,
  ]);
}

function lookAt(runtime: Runtime, handle: number, posHandle: number, lookHandle: number, upHandle: number): void {
  const pos = vector(runtime, requireHandle(runtime, posHandle, "lookAt.pos"));
  const look = vector(runtime, requireHandle(runtime, lookHandle, "lookAt.look"));
  const up = vector(runtime, requireHandle(runtime, upHandle, "lookAt.up"));
  const normalize = (x: number, y: number, z: number) => {
    const length = Math.hypot(x, y, z) || 1;
    return { x: Math.round((x / length) * FIXED), y: Math.round((y / length) * FIXED), z: Math.round((z / length) * FIXED) };
  };
  const right = normalize(look.y * up.z - look.z * up.y, look.z * up.x - look.x * up.z, look.x * up.y - look.y * up.x);
  const realUp = normalize(look.y * right.z - look.z * right.y, look.z * right.x - look.x * right.z, look.x * right.y - look.y * right.x);
  const forward = normalize(look.x, look.y, look.z);
  const dot = (a: { x: number; y: number; z: number }) =>
    Math.round(((-pos.x * a.x - pos.y * a.y - pos.z * a.z) / FIXED + 2048) >> 12);
  writeAffine(runtime, handle, [
    right.x, right.y, right.z, dot(right),
    realUp.x, realUp.y, realUp.z, dot(realUp),
    forward.x, forward.y, forward.z, dot(forward),
  ]);
}

export function installM3dLibrary(runtime: Runtime, backend?: M3dRenderBackend): void {
  installM3d(runtime, backend);
}
