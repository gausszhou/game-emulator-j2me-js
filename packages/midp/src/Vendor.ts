import {
  ClassFile,
  ConstantPool,
  JavaException,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { AudioSink, DeviceSink } from "@gausszhou/j2me-pal";
import { Graphics } from "./Graphics.ts";
import { markPixelBufferDirty } from "./Canvas2DGraphics.ts";
import { Image, checkImageDimensions } from "./Image.ts";
import { decodeWav } from "./Media.ts";

const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;

const FULL_CANVAS = "com/nokia/mid/ui/FullCanvas";
const DIRECT_UTILS = "com/nokia/mid/ui/DirectUtils";
const DIRECT_GRAPHICS = "com/nokia/mid/ui/DirectGraphics";
const UI = "com/nokia/mid/ui/UI";
const DEVICE_CONTROL = "com/nokia/mid/ui/DeviceControl";
const SOFTKEY_CODES = "com/nokia/mid/ui/SoftkeyCodes";
const CANVAS = "javax/microedition/lcdui/Canvas";
const GRAPHICS = "javax/microedition/lcdui/Graphics";
const IMAGE = "javax/microedition/lcdui/Image";
const SOUND = "com/nokia/mid/sound/Sound";
const SOUND_LISTENER = "com/nokia/mid/sound/SoundListener";

const TRANS_NONE = 0;
const TRANS_MIRROR_ROT180 = 1;
const TRANS_MIRROR = 2;
const TRANS_ROT180 = 3;
const TRANS_ROT90 = 5;
const TRANS_ROT270 = 6;

/** DirectGraphics 常量值（Nokia UI API 1.1）。 */
const DG = {
  FLIP_HORIZONTAL: 0x2000,
  FLIP_VERTICAL: 0x4000,
  ROTATE_90: 90,
  ROTATE_180: 180,
  ROTATE_270: 270,
  TYPE_BYTE_1_GRAY: 1,
  TYPE_BYTE_1_GRAY_VERTICAL: -1,
  TYPE_BYTE_2_GRAY: 2,
  TYPE_BYTE_332_RGB: 332,
  TYPE_BYTE_4_GRAY: 4,
  TYPE_BYTE_8_GRAY: 8,
  TYPE_INT_888_RGB: 888,
  TYPE_INT_8888_ARGB: 8888,
  TYPE_USHORT_1555_ARGB: 1555,
  TYPE_USHORT_444_RGB: 444,
  TYPE_USHORT_4444_ARGB: 4444,
  TYPE_USHORT_555_RGB: 555,
  TYPE_USHORT_565_RGB: 565,
  BLEND_SRC_OVER: 0,
  BLEND_SRC: 1,
} as const;

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  fields: FieldInfo[] = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    methods,
    fields,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function constantField(name: string, descriptor = "I"): FieldInfo {
  return { access: PUBLIC | STATIC | FINAL, name, descriptor, attributes: [] };
}

function setConstants(runtime: Runtime, className: string, values: Record<string, number>): void {
  for (const [name, value] of Object.entries(values)) {
    runtime.setStatic(runtime.staticKey(className, name, "I"), value);
  }
}

function arrayBytes(runtime: Runtime, handle: number): Uint8Array {
  if (handle === 0) return new Uint8Array(0);
  const values = runtime.arrayAt(handle).values;
  return Uint8Array.from(values, (value) => value & 0xff);
}

function arrayInts(runtime: Runtime, handle: number): number[] {
  if (handle === 0) return [];
  return runtime.arrayAt(handle).values;
}

function arrayShorts(runtime: Runtime, handle: number): number[] {
  if (handle === 0) return [];
  return runtime.arrayAt(handle).values;
}

function throwVendorJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function longAt(args: readonly number[], index: number): number {
  return (args[index] ?? 0) * 4294967296 + ((args[index + 1] ?? 0) >>> 0);
}

interface DirectState {
  graphics: Graphics;
  argb: number;
  blendMode: number;
}

interface SoundState {
  data: Uint8Array;
  type: number;
  state: number;
  gain: number;
  listener: number;
  playing: boolean;
}

function manipulateTransform(manipulation: number): number {
  const rotation = manipulation & 0x1ff;
  const flipH = (manipulation & DG.FLIP_HORIZONTAL) !== 0;
  const flipV = (manipulation & DG.FLIP_VERTICAL) !== 0;
  const known = manipulation & ~(0x1ff | DG.FLIP_HORIZONTAL | DG.FLIP_VERTICAL);
  if (known !== 0 || ![0, 90, 180, 270].includes(rotation)) {
    return -1;
  }
  if (rotation === 90) return flipH && flipV ? 4 : flipH ? 7 : flipV ? 5 : 5;
  if (rotation === 180) return flipH && flipV ? 0 : flipH ? 1 : flipV ? 2 : 3;
  if (rotation === 270) return flipH && flipV ? 7 : flipH ? 4 : flipV ? 6 : 6;
  return flipH && flipV ? 3 : flipH ? 2 : flipV ? 1 : TRANS_NONE;
}

function expand5(value: number): number {
  return (value << 3) | (value >> 2);
}
function expand4(value: number): number {
  return (value << 4) | value;
}
function expand6(value: number): number {
  return (value << 2) | (value >> 4);
}
function unpackShortPixel(value: number, format: number, transparency: boolean): number {
  let a = 255;
  let r = 0;
  let g = 0;
  let b = 0;
  switch (format) {
    case DG.TYPE_USHORT_4444_ARGB:
      a = expand4((value >> 12) & 0xf);
      r = expand4((value >> 8) & 0xf);
      g = expand4((value >> 4) & 0xf);
      b = expand4(value & 0xf);
      break;
    case DG.TYPE_USHORT_444_RGB:
      r = expand4((value >> 8) & 0xf);
      g = expand4((value >> 4) & 0xf);
      b = expand4(value & 0xf);
      break;
    case DG.TYPE_USHORT_1555_ARGB:
      a = ((value >> 15) & 1) * 255;
      r = expand5((value >> 10) & 0x1f);
      g = expand5((value >> 5) & 0x1f);
      b = expand5(value & 0x1f);
      break;
    case DG.TYPE_USHORT_555_RGB:
      r = expand5((value >> 10) & 0x1f);
      g = expand5((value >> 5) & 0x1f);
      b = expand5(value & 0x1f);
      break;
    case DG.TYPE_USHORT_565_RGB:
      r = expand5((value >> 11) & 0x1f);
      g = expand6((value >> 5) & 0x3f);
      b = expand5(value & 0x1f);
      break;
    default:
      throw new Error(`unsupported short format ${format}`);
  }
  if (!transparency) a = 255;
  return ((a & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

function packShortPixel(argb: number, format: number): number {
  const a = (argb >>> 24) & 0xff;
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;
  switch (format) {
    case DG.TYPE_USHORT_4444_ARGB:
      return (((a >> 4) & 0xf) << 12) | (((r >> 4) & 0xf) << 8) | (((g >> 4) & 0xf) << 4) | ((b >> 4) & 0xf);
    case DG.TYPE_USHORT_444_RGB:
      return (((r >> 4) & 0xf) << 8) | (((g >> 4) & 0xf) << 4) | ((b >> 4) & 0xf);
    case DG.TYPE_USHORT_1555_ARGB:
      return ((a !== 0 ? 1 : 0) << 15) | (((r >> 3) & 0x1f) << 10) | (((g >> 3) & 0x1f) << 5) | ((b >> 3) & 0x1f);
    case DG.TYPE_USHORT_555_RGB:
      return (((r >> 3) & 0x1f) << 10) | (((g >> 3) & 0x1f) << 5) | ((b >> 3) & 0x1f);
    case DG.TYPE_USHORT_565_RGB:
      return (((r >> 3) & 0x1f) << 11) | (((g >> 2) & 0x3f) << 5) | ((b >> 3) & 0x1f);
    default:
      throw new Error(`unsupported short format ${format}`);
  }
}

function readPackedByte(
  bytes: ArrayLike<number>,
  offset: number,
  scanlength: number,
  width: number,
  height: number,
  format: number,
): { value: number; max: number }[] {
  const out: { value: number; max: number }[] = [];
  if (format === -1) {
    // 每列按 8 行垂直打包；坐标沿用 offset/scanlength 的像素基准。
    const baseRow = Math.floor(offset / Math.max(1, scanlength));
    const baseCol = offset % Math.max(1, scanlength);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const byteIndex =
          Math.floor((baseRow + y) / 8) * scanlength + baseCol + x;
        const bit = 7 - ((baseRow + y) % 8);
        const value = (((bytes[byteIndex] ?? 0) >> bit) & 1);
        out.push({ value, max: 1 });
      }
    }
    return out;
  }
  const bits = format === 1 ? 1 : format === 2 ? 2 : format === 4 ? 4 : 8;
  const max = (1 << bits) - 1;
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const pixel = offset + row * scanlength + col;
      if (bits === 8 || format === DG.TYPE_BYTE_332_RGB) {
        out.push({ value: (bytes[pixel] ?? 0) & 0xff, max: 255 });
      } else {
        const byteIndex = Math.floor(pixel / (8 / bits));
        const shift = 8 - bits * ((pixel % (8 / bits)) + 1);
        out.push({
          value: ((bytes[byteIndex] ?? 0) >> shift) & max,
          max,
        });
      }
    }
  }
  return out;
}

function writePackedByte(
  bytes: number[],
  offset: number,
  scanlength: number,
  width: number,
  height: number,
  format: number,
  values: number[],
  mask: number[] | undefined,
): void {
  if (format === -1) {
    const baseRow = Math.floor(offset / Math.max(1, scanlength));
    const baseCol = offset % Math.max(1, scanlength);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const byteIndex = Math.floor((baseRow + y) / 8) * scanlength + baseCol + x;
        const bit = 7 - ((baseRow + y) % 8);
        const value = values[y * width + x] ?? 0;
        bytes[byteIndex] = (((bytes[byteIndex] ?? 0) & ~(1 << bit)) | ((value ? 1 : 0) << bit)) & 0xff;
        if (mask) {
          const visible = (values[y * width + x] ?? 0) !== 0;
          mask[byteIndex] = (((mask[byteIndex] ?? 0) & ~(1 << bit)) | ((visible ? 1 : 0) << bit)) & 0xff;
        }
      }
    }
    return;
  }
  const bits = format === 1 ? 1 : format === 2 ? 2 : format === 4 ? 4 : 8;
  const max = (1 << bits) - 1;
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const pixel = offset + row * scanlength + col;
      if (bits === 8 || format === DG.TYPE_BYTE_332_RGB) {
        const value = values[row * width + col] ?? 0;
        bytes[pixel] = value & 0xff;
        if (mask) mask[pixel] = value !== 0 ? 0xff : 0;
      } else {
        const perByte = 8 / bits;
        const byteIndex = Math.floor(pixel / perByte);
        const shift = 8 - bits * ((pixel % perByte) + 1);
        const value = Math.max(0, Math.min(max, Math.round(((values[row * width + col] ?? 0) * max) / 255)));
        bytes[byteIndex] = ((bytes[byteIndex] ?? 0) & ~(max << shift)) | (value << shift);
        if (mask) {
          const visible = (values[row * width + col] ?? 0) !== 0 ? max : 0;
          mask[byteIndex] = ((mask[byteIndex] ?? 0) & ~(max << shift)) | (visible << shift);
        }
      }
    }
  }
}

function byteComponents(value: number, format: number): [number, number, number, number] {
  switch (format) {
    case DG.TYPE_BYTE_332_RGB: {
      const r = Math.round(((value >> 5) & 7) * 255 / 7);
      const g = Math.round(((value >> 2) & 7) * 255 / 7);
      const b = Math.round((value & 3) * 255 / 3);
      return [255, r, g, b];
    }
    case DG.TYPE_BYTE_8_GRAY:
      return [255, value, value, value];
    case DG.TYPE_BYTE_4_GRAY: {
      const g = Math.round((value & 0xf) * 17);
      return [255, g, g, g];
    }
    case DG.TYPE_BYTE_2_GRAY: {
      const g = Math.round((value & 3) * 85);
      return [255, g, g, g];
    }
    case DG.TYPE_BYTE_1_GRAY:
    case DG.TYPE_BYTE_1_GRAY_VERTICAL: {
      const g = (value & 1) * 255;
      return [255, g, g, g];
    }
    default:
      throw new Error(`unsupported byte format ${format}`);
  }
}

function transformBuffer(
  width: number,
  height: number,
  pixels: Uint32Array,
  manipulation: number,
  runtime: Runtime,
): { width: number; height: number; pixels: Uint32Array } {
  if (manipulateTransform(manipulation) < 0) {
    throwVendorJava(runtime, "java/lang/IllegalArgumentException", `非法的 manipulation：${manipulation}`);
  }
  const rotation = (manipulation & 0x1ff) % 360;
  const flipH = (manipulation & DG.FLIP_HORIZONTAL) !== 0;
  const flipV = (manipulation & DG.FLIP_VERTICAL) !== 0;
  let outWidth = width;
  let outHeight = height;
  let current = pixels;
  if (rotation === 90 || rotation === 270) {
    outWidth = height;
    outHeight = width;
  }
  if (rotation !== 0) {
    const rotated = new Uint32Array(outWidth * outHeight);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = pixels[y * width + x] ?? 0;
        let nx = x;
        let ny = y;
        if (rotation === 90) {
          nx = y;
          ny = width - 1 - x;
        } else if (rotation === 180) {
          nx = width - 1 - x;
          ny = height - 1 - y;
        } else if (rotation === 270) {
          nx = height - 1 - y;
          ny = x;
        }
        rotated[ny * outWidth + nx] = value;
      }
    }
    current = rotated;
  }
  if (flipV) {
    const flipped = new Uint32Array(outWidth * outHeight);
    for (let y = 0; y < outHeight; y += 1) {
      for (let x = 0; x < outWidth; x += 1) {
        flipped[y * outWidth + x] = current[(outHeight - 1 - y) * outWidth + x] ?? 0;
      }
    }
    current = flipped;
  }
  if (flipH) {
    const flipped = new Uint32Array(outWidth * outHeight);
    for (let y = 0; y < outHeight; y += 1) {
      for (let x = 0; x < outWidth; x += 1) {
        flipped[y * outWidth + x] = current[y * outWidth + (outWidth - 1 - x)] ?? 0;
      }
    }
    current = flipped;
  }
  return { width: outWidth, height: outHeight, pixels: current };
}

function directPlotDevice(state: DirectState, px: number, py: number, argb: number, mode = state.blendMode): void {
  const g = state.graphics;
  const surface = g.surface;
  const clipX = g.getClipX() + g.getTranslateX();
  const clipY = g.getClipY() + g.getTranslateY();
  if (px < clipX || py < clipY || px >= clipX + g.getClipWidth() || py >= clipY + g.getClipHeight()) return;
  const pixels = surface.pixels;
  markPixelBufferDirty(surface);
  const index = (py * surface.width + px) * 4;
  const alpha = (argb >>> 24) & 0xff;
  const red = (argb >>> 16) & 0xff;
  const green = (argb >>> 8) & 0xff;
  const blue = argb & 0xff;
  if (mode === DG.BLEND_SRC) {
    pixels[index] = red;
    pixels[index + 1] = green;
    pixels[index + 2] = blue;
    pixels[index + 3] = alpha;
    return;
  }
  if (alpha === 0) return;
  if (alpha === 255) {
    pixels[index] = red;
    pixels[index + 1] = green;
    pixels[index + 2] = blue;
    pixels[index + 3] = 255;
    return;
  }
  const ratio = alpha / 255;
  pixels[index] = Math.round((pixels[index] ?? 0) * (1 - ratio) + red * ratio);
  pixels[index + 1] = Math.round((pixels[index + 1] ?? 0) * (1 - ratio) + green * ratio);
  pixels[index + 2] = Math.round((pixels[index + 2] ?? 0) * (1 - ratio) + blue * ratio);
  pixels[index + 3] = Math.max(pixels[index + 3] ?? 0, alpha);
}

function directPlot(state: DirectState, x: number, y: number, argb: number, mode = state.blendMode): void {
  const g = state.graphics;
  directPlotDevice(state, Math.round(x + g.getTranslateX()), Math.round(y + g.getTranslateY()), argb, mode);
}

function directRead(state: DirectState, x: number, y: number): number {
  const g = state.graphics;
  const surface = g.surface;
  const px = Math.round(x + g.getTranslateX());
  const py = Math.round(y + g.getTranslateY());
  if (px < 0 || py < 0 || px >= surface.width || py >= surface.height) return 0;
  const index = (py * surface.width + px) * 4;
  const p = surface.pixels;
  return (((p[index + 3] ?? 0) << 24) | ((p[index] ?? 0) << 16) | ((p[index + 1] ?? 0) << 8) | (p[index + 2] ?? 0)) >>> 0;
}

function directLine(state: DirectState, x1: number, y1: number, x2: number, y2: number, argb: number): void {
  let x = Math.round(x1);
  let y = Math.round(y1);
  const ex = Math.round(x2);
  const ey = Math.round(y2);
  const dx = Math.abs(ex - x);
  const dy = Math.abs(ey - y);
  const sx = x < ex ? 1 : -1;
  const sy = y < ey ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    directPlot(state, x, y, argb);
    if (x === ex && y === ey) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

function directFillPolygon(
  state: DirectState,
  xs: readonly number[],
  ys: readonly number[],
  argb: number,
): void {
  if (xs.length === 0) return;
  let minY = ys[0]!;
  let maxY = ys[0]!;
  for (const y of ys) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const yStart = Math.floor(minY);
  const yEnd = Math.ceil(maxY);
  for (let y = yStart; y <= yEnd; y += 1) {
    const scanY = y + 0.5;
    const nodes: number[] = [];
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i, i += 1) {
      const xi = xs[i]!;
      const yi = ys[i]!;
      const xj = xs[j]!;
      const yj = ys[j]!;
      if ((yi <= scanY && yj > scanY) || (yj <= scanY && yi > scanY)) {
        nodes.push(xi + ((scanY - yi) / (yj - yi)) * (xj - xi));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const from = Math.ceil(nodes[i]!);
      const to = Math.floor(nodes[i + 1]!);
      for (let x = from; x <= to; x += 1) directPlot(state, x, y, argb);
    }
  }
}

function directDrawPolygon(
  state: DirectState,
  xs: readonly number[],
  ys: readonly number[],
  argb: number,
): void {
  if (xs.length < 2) return;
  for (let i = 0; i < xs.length; i += 1) {
    const j = (i + 1) % xs.length;
    directLine(state, xs[i]!, ys[i]!, xs[j]!, ys[j]!, argb);
  }
}

function decodePixels(
  runtime: Runtime,
  source: { kind: "byte" | "short" | "int"; values: ArrayLike<number>; mask?: ArrayLike<number> },
  offset: number,
  scanlength: number,
  width: number,
  height: number,
  format: number,
  transparency: boolean,
): Uint32Array {
  if (width < 0 || height < 0) {
    throwVendorJava(runtime, "java/lang/IllegalArgumentException", "drawPixels 宽高不能为负");
  }
  const out = new Uint32Array(width * height);
  if (source.kind === "int") {
    if (format !== DG.TYPE_INT_8888_ARGB && format !== DG.TYPE_INT_888_RGB) {
      throwVendorJava(runtime, "java/lang/IllegalArgumentException", `不支持 int 像素格式：${format}`);
    }
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const index = offset + row * scanlength + col;
        if (index < 0 || index >= source.values.length) {
          throwVendorJava(runtime, "java/lang/ArrayIndexOutOfBoundsException", "drawPixels 访问越界");
        }
        let argb = (source.values[index] ?? 0) >>> 0;
        if (format === DG.TYPE_INT_888_RGB) argb = (0xff000000 | (argb & 0xffffff)) >>> 0;
        if (!transparency) argb = (0xff000000 | (argb & 0xffffff)) >>> 0;
        out[row * width + col] = argb;
      }
    }
    return out;
  }
  if (source.kind === "short") {
    if (![4444, 444, 1555, 555, 565].includes(format)) {
      throwVendorJava(runtime, "java/lang/IllegalArgumentException", `不支持 short 像素格式：${format}`);
    }
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const index = offset + row * scanlength + col;
        if (index < 0 || index >= source.values.length) {
          throwVendorJava(runtime, "java/lang/ArrayIndexOutOfBoundsException", "drawPixels 访问越界");
        }
        out[row * width + col] = unpackShortPixel((source.values[index] ?? 0) & 0xffff, format, transparency);
      }
    }
    return out;
  }
  if (![DG.TYPE_BYTE_1_GRAY, DG.TYPE_BYTE_1_GRAY_VERTICAL, 2, 4, 8, DG.TYPE_BYTE_332_RGB].includes(format)) {
    throwVendorJava(runtime, "java/lang/IllegalArgumentException", `不支持 byte 像素格式：${format}`);
  }
  const decoded = readPackedByte(source.values, offset, scanlength, width, height, format);
  const maskDecoded = source.mask
    ? readPackedByte(source.mask, offset, scanlength, width, height, format)
    : undefined;
  for (let i = 0; i < decoded.length; i += 1) {
    const item = decoded[i]!;
    let value = item.value;
    if (format === DG.TYPE_BYTE_332_RGB) value = (item.value & 0xff);
    const [, r, g, b] = byteComponents(value, format);
    let alpha = 255;
    if (maskDecoded) alpha = (maskDecoded[i]?.value ?? 0) !== 0 ? 255 : 0;
    if (!transparency) alpha = maskDecoded ? alpha : 255;
    out[i] = ((alpha & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  }
  return out;
}

function blitBuffer(
  state: DirectState,
  pixels: Uint32Array,
  width: number,
  height: number,
  x: number,
  y: number,
): void {
  const g = state.graphics;
  const originX = x + g.getTranslateX();
  const originY = y + g.getTranslateY();
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      directPlotDevice(state, originX + col, originY + row, pixels[row * width + col] ?? 0);
    }
  }
}

/** Nokia UI API 垫片：FullCanvas / DirectUtils / DirectGraphics / UI / DeviceControl / Sound。 */
export function installVendor(runtime: Runtime, audio?: AudioSink, device?: DeviceSink): void {
  if (runtime.getClass(FULL_CANVAS)) return;

  const fullCanvasConstants: Record<string, number> = {
    KEY_UP_ARROW: -1,
    KEY_DOWN_ARROW: -2,
    KEY_LEFT_ARROW: -3,
    KEY_RIGHT_ARROW: -4,
    KEY_SOFTKEY1: -6,
    KEY_SOFTKEY2: -7,
    KEY_SOFTKEY3: -5,
    KEY_SEND: -10,
    KEY_END: -11,
  };
  runtime.defineCoreClass(
    classDef(
      FULL_CANVAS,
      CANVAS,
      [nativeMethod("<init>", "()V")],
      Object.keys(fullCanvasConstants).map((name) => constantField(name)),
    ),
  );
  setConstants(runtime, FULL_CANVAS, fullCanvasConstants);

  const directConstants: Record<string, number> = { ...DG };
  const intI = (count: number): string => "I".repeat(count);
  runtime.defineCoreClass(
    classDef(
      DIRECT_UTILS,
      "java/lang/Object",
      [
        nativeMethod("createImage", `(II)L${IMAGE};`, true),
        nativeMethod("createImage", `(III)L${IMAGE};`, true),
        nativeMethod("createImage", `([BII)L${IMAGE};`, true),
        nativeMethod("getDirectGraphics", `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`, true),
      ],
    ),
  );
  runtime.defineCoreClass(
    classDef(
      DIRECT_GRAPHICS,
      "java/lang/Object",
      [
        nativeMethod("drawImage", `(L${IMAGE};III)V`),
        nativeMethod("drawImage", `(L${IMAGE};IIII)V`),
        nativeMethod("drawPixels", `([B[B${intI(8)})V`),
        nativeMethod("drawPixels", `([IZ${intI(8)})V`),
        nativeMethod("drawPixels", `([SZ${intI(8)})V`),
        nativeMethod("drawPolygon", `([I${intI(1)}[I${intI(3)})V`),
        nativeMethod("fillPolygon", `([I${intI(1)}[I${intI(3)})V`),
        nativeMethod("drawTriangle", `(${intI(7)})V`),
        nativeMethod("fillTriangle", `(${intI(7)})V`),
        nativeMethod("fillTriangle", `(${intI(9)})V`),
        nativeMethod("getAlphaComponent", "()I"),
        nativeMethod("getNativePixelFormat", "()I"),
        nativeMethod("getPixels", `([B[B${intI(7)})V`),
        nativeMethod("getPixels", `([I${intI(7)})V`),
        nativeMethod("getPixels", `([S${intI(7)})V`),
        nativeMethod("setARGBColor", "(I)V"),
        nativeMethod("setPixel", "(II)V"),
        nativeMethod("setPixel", "(III)V"),
        nativeMethod("getPixel", "(II)I"),
        nativeMethod("blend", "(II)V"),
      ],
      Object.keys(directConstants).map((name) => constantField(name)),
    ),
  );
  setConstants(runtime, DIRECT_GRAPHICS, directConstants);

  runtime.defineCoreClass(
    classDef(UI, "java/lang/Object", [
      nativeMethod("getSoftkeyLabel", "(I)Ljava/lang/String;", true),
      nativeMethod("setSoftkeyLabel", "(ILjava/lang/String;)V", true),
    ]),
  );

  const softkeyConstants: Record<string, number> = {
    SOFTKEY1: -6,
    SOFTKEY2: -7,
    SOFTKEY3: -5,
    KEY_SOFTKEY1: -6,
    KEY_SOFTKEY2: -7,
    KEY_SOFTKEY3: -5,
  };
  runtime.defineCoreClass(
    classDef(
      SOFTKEY_CODES,
      "java/lang/Object",
      [],
      Object.keys(softkeyConstants).map((name) => constantField(name)),
    ),
  );
  setConstants(runtime, SOFTKEY_CODES, softkeyConstants);

  runtime.defineCoreClass(
    classDef(DEVICE_CONTROL, "java/lang/Object", [
      nativeMethod("setLights", "(II)V", true),
      nativeMethod("flashLights", "(J)V", true),
      nativeMethod("startVibra", "(IJ)V", true),
      nativeMethod("stopVibra", "()V", true),
      nativeMethod("getBatteryLevel", "()I", true),
    ]),
  );

  const javaGuardedVendor = <T,>(runtime_: Runtime, run: () => T): T => {
    try {
      return run();
    } catch (error) {
      if (error instanceof Error && "javaClass" in error) {
        const java = error as { javaClass: string; message: string };
        throwVendorJava(runtime_, java.javaClass, java.message);
      }
      throw error;
    }
  };

  runtime.registerNative(FULL_CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(DIRECT_UTILS, "createImage", `(II)L${IMAGE};`, (runtime_, args) =>
    runtime_.allocateNative(
      IMAGE,
      javaGuardedVendor(runtime_, () => Image.createImage(args[0], args[1])),
    ),
  );
  runtime.registerNative(DIRECT_UTILS, "createImage", `(III)L${IMAGE};`, (runtime_, args) =>
    runtime_.allocateNative(
      IMAGE,
      javaGuardedVendor(runtime_, () => {
        checkImageDimensions(args[0], args[1]);
        const image = Image.createImage(args[0], args[1]);
        image.getGraphics().setColor(args[2] & 0xffffff);
        image.getGraphics().fillRect(0, 0, args[0], args[1]);
        return image;
      }),
    ),
  );
  runtime.registerNative(DIRECT_UTILS, "createImage", `([BII)L${IMAGE};`, (runtime_, args) => {
    if (args[0] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "createImage 的字节数组为 null");
    const values = runtime_.arrayAt(args[0]).values;
    const bytes = Uint8Array.from(values.slice(args[1], args[1] + args[2]), (value) => value & 0xff);
    try {
      return runtime_.allocateNative(IMAGE, Image.createImage(bytes));
    } catch (error) {
      if (error instanceof Error && "javaClass" in error) {
        const java = error as { javaClass: string; message: string };
        throwVendorJava(runtime_, java.javaClass, java.message);
      }
      const message = error instanceof Error ? error.message : String(error);
      return throwVendorJava(runtime_, "java/lang/IllegalArgumentException", message);
    }
  });
  runtime.registerNative(
    DIRECT_UTILS,
    "getDirectGraphics",
    `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`,
    (runtime_, args) => {
      if (args[0] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "DirectUtils.getDirectGraphics 的 g 为 null");
      const graphics = runtime_.hostAt<Graphics>(args[0]);
      return runtime_.allocateNative(DIRECT_GRAPHICS, {
        graphics,
        argb: (0xff000000 | graphics.getColor()) >>> 0,
        blendMode: DG.BLEND_SRC_OVER,
      } satisfies DirectState);
    },
  );

  const directOf = (runtime_: Runtime, handle: number): DirectState =>
    runtime_.hostAt<DirectState>(handle);

  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};III)V`, (runtime_, args) => {
    if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "drawImage 的 img 为 null");
    const state = directOf(runtime_, args[0]);
    const image = runtime_.hostAt<Image>(args[1]);
    const anchor = args[4] ?? 0;
    const transform = manipulateTransform(0);
    if (transform < 0) throwVendorJava(runtime_, "java/lang/IllegalArgumentException", "非法的 manipulation");
    state.graphics.drawRegion(image, 0, 0, image.width, image.height, transform, args[2] ?? 0, args[3] ?? 0, anchor);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};IIII)V`, (runtime_, args) => {
    if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "drawImage 的 img 为 null");
    const state = directOf(runtime_, args[0]);
    const image = runtime_.hostAt<Image>(args[1]);
    const anchor = args[4] ?? 0;
    const manipulation = args[5] ?? 0;
    const transform = manipulateTransform(manipulation);
    if (transform < 0) {
      throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `非法的 manipulation：${manipulation}`);
    }
    if ((anchor & ~(Graphics.LEFT | Graphics.RIGHT | Graphics.HCENTER | Graphics.TOP | Graphics.BOTTOM | Graphics.VCENTER | Graphics.BASELINE)) !== 0) {
      throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `非法的 anchor：${anchor}`);
    }
    state.graphics.drawRegion(image, 0, 0, image.width, image.height, transform, args[2] ?? 0, args[3] ?? 0, anchor);
    return undefined;
  });

  const registerDrawPixels = (
    kind: "byte" | "int" | "short",
    descriptor: string,
    decode: (runtime_: Runtime, args: readonly number[]) => {
      values: ArrayLike<number>;
      mask?: ArrayLike<number>;
      offset: number;
      scanlength: number;
      x: number;
      y: number;
      width: number;
      height: number;
      manipulation: number;
      format: number;
      transparency: boolean;
    },
  ): void => {
    runtime.registerNative(DIRECT_GRAPHICS, "drawPixels", descriptor, (runtime_, args) => {
      const state = directOf(runtime_, args[0]);
      const decoded = decode(runtime_, args);
      if (decoded.width < 0 || decoded.height < 0) {
        throwVendorJava(runtime_, "java/lang/IllegalArgumentException", "drawPixels 宽高不能为负");
      }
      const pixels = decodePixels(
        runtime_,
        { kind, values: decoded.values, mask: decoded.mask },
        decoded.offset,
        decoded.scanlength,
        decoded.width,
        decoded.height,
        decoded.format,
        decoded.transparency,
      );
      const transformed = transformBuffer(decoded.width, decoded.height, pixels, decoded.manipulation, runtime_);
      blitBuffer(state, transformed.pixels, transformed.width, transformed.height, decoded.x, decoded.y);
      return undefined;
    });
  };

  const intsAfter = (args: readonly number[], start: number, count: number): number[] =>
    Array.from({ length: count }, (_, index) => args[start + index] ?? 0);

  registerDrawPixels(
    "byte",
    `([B[B${intI(8)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "drawPixels 的 pixels 为 null");
      const pixels = arrayBytes(runtime_, args[1]);
      const mask = args[2] === 0 ? undefined : arrayBytes(runtime_, args[2]);
      const [offset, scanlength, x, y, width, height, manipulation, format] = intsAfter(args, 3, 8);
      return { values: pixels, mask, offset, scanlength, x, y, width, height, manipulation, format, transparency: true };
    },
  );
  registerDrawPixels(
    "int",
    `([IZ${intI(8)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "drawPixels 的 pixels 为 null");
      const pixels = arrayInts(runtime_, args[1]);
      const transparency = args[2] !== 0;
      const [offset, scanlength, x, y, width, height, manipulation, format] = intsAfter(args, 3, 8);
      return { values: pixels, offset, scanlength, x, y, width, height, manipulation, format, transparency };
    },
  );
  registerDrawPixels(
    "short",
    `([SZ${intI(8)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "drawPixels 的 pixels 为 null");
      const pixels = arrayShorts(runtime_, args[1]);
      const transparency = args[2] !== 0;
      const [offset, scanlength, x, y, width, height, manipulation, format] = intsAfter(args, 3, 8);
      return { values: pixels, offset, scanlength, x, y, width, height, manipulation, format, transparency };
    },
  );

  const polygonArgs = (
    runtime_: Runtime,
    args: readonly number[],
    xStart: number,
    yStart: number,
    nStart: number,
  ): { xs: number[]; ys: number[]; argb: number } => {
    if (args[xStart] === 0 || args[yStart] === 0) {
      throwVendorJava(runtime_, "java/lang/NullPointerException", "多边形坐标数组为 null");
    }
    const xPoints = arrayInts(runtime_, args[xStart]!);
    const yPoints = arrayInts(runtime_, args[yStart]!);
    const xOffset = args[xStart + 1] ?? 0;
    const yOffset = args[yStart + 1] ?? 0;
    const nPoints = args[nStart] ?? 0;
    const argb = (args[nStart + 1] ?? 0) >>> 0;
    if (nPoints < 0 || xOffset < 0 || yOffset < 0 || xOffset + nPoints > xPoints.length || yOffset + nPoints > yPoints.length) {
      throwVendorJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", "多边形坐标越界");
    }
    return {
      xs: xPoints.slice(xOffset, xOffset + nPoints),
      ys: yPoints.slice(yOffset, yOffset + nPoints),
      argb,
    };
  };

  // args: [recv, xPoints, xOffset, yPoints, yOffset, nPoints, argb]
  for (const method of ["drawPolygon", "fillPolygon"] as const) {
    runtime.registerNative(
      DIRECT_GRAPHICS,
      method,
      `([I${intI(1)}[I${intI(3)})V`,
      (runtime_, args) => {
        const state = directOf(runtime_, args[0]);
        const { xs, ys, argb } = polygonArgs(runtime_, args, 1, 3, 5);
        if (method === "drawPolygon") directDrawPolygon(state, xs, ys, argb);
        else directFillPolygon(state, xs, ys, argb);
        return undefined;
      },
    );
  }

  for (const method of ["drawTriangle", "fillTriangle"] as const) {
    runtime.registerNative(DIRECT_GRAPHICS, method, `(${intI(7)})V`, (runtime_, args) => {
      const state = directOf(runtime_, args[0]);
      const xs = [args[1] ?? 0, args[3] ?? 0, args[5] ?? 0];
      const ys = [args[2] ?? 0, args[4] ?? 0, args[6] ?? 0];
      const argb = (args[7] ?? 0) >>> 0;
      if (method === "drawTriangle") directDrawPolygon(state, xs, ys, argb);
      else directFillPolygon(state, xs, ys, argb);
      return undefined;
    });
  }
  // 早期骨架里出现过的 9 参数 fillTriangle 描述符，保留兼容：末两个参数忽略。
  runtime.registerNative(DIRECT_GRAPHICS, "fillTriangle", `(${intI(9)})V`, (runtime_, args) => {
    const state = directOf(runtime_, args[0]);
    const xs = [args[1] ?? 0, args[3] ?? 0, args[5] ?? 0];
    const ys = [args[2] ?? 0, args[4] ?? 0, args[6] ?? 0];
    directFillPolygon(state, xs, ys, (args[7] ?? 0) >>> 0);
    return undefined;
  });

  runtime.registerNative(DIRECT_GRAPHICS, "setARGBColor", "(I)V", (runtime_, args) => {
    const state = directOf(runtime_, args[0]);
    state.argb = (args[1] ?? 0) >>> 0;
    state.graphics.setColor(state.argb & 0xffffff);
    state.graphics.setAlpha((state.argb >>> 24) & 0xff);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "getAlphaComponent", "()I", (runtime_, args) =>
    (directOf(runtime_, args[0]).argb >>> 24) & 0xff,
  );
  runtime.registerNative(DIRECT_GRAPHICS, "getNativePixelFormat", "()I", () => DG.TYPE_INT_8888_ARGB);
  runtime.registerNative(DIRECT_GRAPHICS, "blend", "(II)V", (runtime_, args) => {
    const state = directOf(runtime_, args[0]);
    const mode = args[2] ?? DG.BLEND_SRC_OVER;
    if (mode !== DG.BLEND_SRC_OVER && mode !== DG.BLEND_SRC) {
      throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `不支持的混合模式：${mode}`);
    }
    state.blendMode = mode;
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "setPixel", "(II)V", (runtime_, args) => {
    const state = directOf(runtime_, args[0]);
    directPlot(state, args[1] ?? 0, args[2] ?? 0, state.argb);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "setPixel", "(III)V", (runtime_, args) => {
    const state = directOf(runtime_, args[0]);
    directPlot(state, args[1] ?? 0, args[2] ?? 0, (args[3] ?? 0) >>> 0);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "getPixel", "(II)I", (runtime_, args) =>
    directRead(directOf(runtime_, args[0]), args[1] ?? 0, args[2] ?? 0) | 0,
  );

  runtime.registerNative(
    DIRECT_GRAPHICS,
    "getPixels",
    `([I${intI(7)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "getPixels 的数组为 null");
      const state = directOf(runtime_, args[0]);
      const target = runtime_.arrayAt(args[1]).values;
      const [offset, scanlength, x, y, width, height, format] = intsAfter(args, 2, 7);
      if (width < 0 || height < 0) throwVendorJava(runtime_, "java/lang/IllegalArgumentException", "getPixels 宽高不能为负");
      if (format !== DG.TYPE_INT_8888_ARGB && format !== DG.TYPE_INT_888_RGB) {
        throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `不支持 int 像素格式：${format}`);
      }
      for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width; col += 1) {
          const index = offset + row * scanlength + col;
          if (index < 0 || index >= target.length) {
            throwVendorJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", "getPixels 访问越界");
          }
          const argb = directRead(state, x + col, y + row) | 0;
          target[index] = format === DG.TYPE_INT_888_RGB ? argb & 0xffffff : argb;
        }
      }
      return undefined;
    },
  );
  runtime.registerNative(
    DIRECT_GRAPHICS,
    "getPixels",
    `([S${intI(7)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "getPixels 的数组为 null");
      const state = directOf(runtime_, args[0]);
      const target = runtime_.arrayAt(args[1]).values;
      const [offset, scanlength, x, y, width, height, format] = intsAfter(args, 2, 7);
      if (width < 0 || height < 0) throwVendorJava(runtime_, "java/lang/IllegalArgumentException", "getPixels 宽高不能为负");
      if (![4444, 444, 1555, 555, 565].includes(format)) {
        throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `不支持 short 像素格式：${format}`);
      }
      for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width; col += 1) {
          const index = offset + row * scanlength + col;
          if (index < 0 || index >= target.length) {
            throwVendorJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", "getPixels 访问越界");
          }
          target[index] = packShortPixel(directRead(state, x + col, y + row), format);
        }
      }
      return undefined;
    },
  );
  runtime.registerNative(
    DIRECT_GRAPHICS,
    "getPixels",
    `([B[B${intI(7)})V`,
    (runtime_, args) => {
      if (args[1] === 0) throwVendorJava(runtime_, "java/lang/NullPointerException", "getPixels 的数组为 null");
      const state = directOf(runtime_, args[0]);
      const target = runtime_.arrayAt(args[1]).values;
      const maskTarget = args[2] === 0 ? undefined : runtime_.arrayAt(args[2]).values;
      const [offset, scanlength, x, y, width, height, format] = intsAfter(args, 3, 7);
      if (width < 0 || height < 0) throwVendorJava(runtime_, "java/lang/IllegalArgumentException", "getPixels 宽高不能为负");
      if (![DG.TYPE_BYTE_1_GRAY, DG.TYPE_BYTE_1_GRAY_VERTICAL, 2, 4, 8, DG.TYPE_BYTE_332_RGB].includes(format)) {
        throwVendorJava(runtime_, "java/lang/IllegalArgumentException", `不支持 byte 像素格式：${format}`);
      }
      const values: number[] = [];
      for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width; col += 1) {
          const argb = directRead(state, x + col, y + row);
          const a = (argb >>> 24) & 0xff;
          const r = (argb >>> 16) & 0xff;
          const g = (argb >>> 8) & 0xff;
          const b = argb & 0xff;
          let encoded = 0;
          switch (format) {
            case DG.TYPE_BYTE_332_RGB:
              encoded = ((r >> 5) << 5) | ((g >> 5) << 2) | (b >> 6);
              break;
            case DG.TYPE_BYTE_8_GRAY:
              encoded = Math.round((r * 76 + g * 150 + b * 29) >> 8);
              break;
            case DG.TYPE_BYTE_4_GRAY:
              encoded = Math.round((((r * 76 + g * 150 + b * 29) >> 8) * 15) / 255);
              break;
            case DG.TYPE_BYTE_2_GRAY:
              encoded = Math.round((((r * 76 + g * 150 + b * 29) >> 8) * 3) / 255);
              break;
            default:
              encoded = (((r * 76 + g * 150 + b * 29) >> 8) >= 128 ? 1 : 0);
              break;
          }
          values.push(a ? encoded : 0);
        }
      }
      // byte 数组可能被复用：打包写入时保留未涉及的 bit。
      const tbuf = target.slice();
      writePackedByte(tbuf, offset, scanlength, width, height, format, values, undefined);
      for (let i = 0; i < target.length; i += 1) target[i] = tbuf[i] ?? 0;
      if (maskTarget) {
        const mbuf = maskTarget.slice();
        const masks = values.map((value) => (value !== 0 ? 255 : 0));
        writePackedByte(mbuf, offset, scanlength, width, height, format, masks, undefined);
        for (let i = 0; i < maskTarget.length; i += 1) maskTarget[i] = mbuf[i] ?? 0;
      }
      return undefined;
    },
  );

  // UI softkey labels
  const softkeyLabels = ["", ""];
  runtime.registerNative(UI, "getSoftkeyLabel", "(I)Ljava/lang/String;", (runtime_, args) => {
    const index = args[0] === 1 ? 0 : 1;
    return runtime_.internString(softkeyLabels[index] ?? "");
  });
  runtime.registerNative(UI, "setSoftkeyLabel", "(ILjava/lang/String;)V", (runtime_, args) => {
    const index = args[0] === 1 ? 0 : 1;
    softkeyLabels[index] = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    return undefined;
  });

  // DeviceControl：映射到 PAL 可选设备能力，缺失时 no-op。
  runtime.registerNative(DEVICE_CONTROL, "setLights", "(II)V", (_runtime, args) => {
    device?.setLights?.(args[0] ?? 0, args[1] ?? 0);
    return undefined;
  });
  runtime.registerNative(DEVICE_CONTROL, "flashLights", "(J)V", (_runtime, args) => {
    device?.flashLights?.(longAt(args, 0));
    return undefined;
  });
  runtime.registerNative(DEVICE_CONTROL, "startVibra", "(IJ)V", (_runtime, args) => {
    device?.startVibra?.(args[0] ?? 0, longAt(args, 1));
    return undefined;
  });
  runtime.registerNative(DEVICE_CONTROL, "stopVibra", "()V", () => {
    device?.stopVibra?.();
    return undefined;
  });
  runtime.registerNative(DEVICE_CONTROL, "getBatteryLevel", "()I", () => {
    const level = device?.getBatteryLevel?.();
    return Number.isFinite(level) ? Math.max(0, Math.min(100, Math.round(level as number))) : 100;
  });

  // Nokia Sound
  runtime.defineCoreClass(
    classDef(SOUND_LISTENER, "java/lang/Object", [
      {
        access: PUBLIC | 0x0400,
        name: "soundStateChanged",
        descriptor: `(L${SOUND};I)V`,
        attributes: [],
        code: null,
      },
    ]),
  );
  runtime.defineCoreClass(
    classDef(SOUND, "java/lang/Object", [
      nativeMethod("<init>", "([BI)V"),
      nativeMethod("getState", "()I"),
      nativeMethod("getGain", "()I"),
      nativeMethod("setGain", "(I)V"),
      nativeMethod("play", "(I)V"),
      nativeMethod("stop", "()V"),
      nativeMethod("release", "()V"),
      nativeMethod("setSoundListener", `(L${SOUND_LISTENER};)V`),
      nativeMethod("getConcurrentSoundCount", "(I)I", true),
    ]),
  );
  setConstants(runtime, SOUND, {
    FORMAT_TONE: 1,
    FORMAT_WAV: 5,
    SOUND_STOPPED: 0,
    SOUND_PLAYING: 1,
    SOUND_UNINITIALIZED: -1,
  });
  const soundOf = (runtime_: Runtime, handle: number): SoundState => runtime_.hostAt<SoundState>(handle);
  const soundIsTone = (sound: SoundState): boolean => {
    if (sound.type === 1) return true;
    if (sound.type === 2 || sound.type === 5) return false;
    return decodeWav(sound.data) === undefined;
  };
  runtime.registerNative(SOUND, "<init>", "([BI)V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      data: arrayBytes(runtime_, args[1]),
      type: args[2] ?? 0,
      state: 0,
      gain: 100,
      listener: 0,
      playing: false,
    } satisfies SoundState);
    return undefined;
  });
  runtime.registerNative(SOUND, "getState", "()I", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    return sound.state < 0 ? -1 : sound.playing ? 1 : 0;
  });
  runtime.registerNative(SOUND, "getGain", "()I", (runtime_, args) => soundOf(runtime_, args[0]).gain);
  runtime.registerNative(SOUND, "setGain", "(I)V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    sound.gain = Math.max(0, Math.min(100, args[1] ?? 0));
    return undefined;
  });
  runtime.registerNative(SOUND, "play", "(I)V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    if (sound.state < 0 || !audio) return undefined;
    const loop = (args[1] ?? 0) < 0 || (args[1] ?? 0) > 1;
    sound.playing = true;
    sound.state = 1;
    if (soundIsTone(sound)) audio.playTone(sound.data);
    else {
      const wav = decodeWav(sound.data);
      if (wav) audio.playPcm(wav.samples, wav.sampleRate, loop);
      else audio.playTone(sound.data);
    }
    return undefined;
  });
  runtime.registerNative(SOUND, "stop", "()V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    if (!sound.playing) return undefined;
    sound.playing = false;
    if (sound.state >= 0) sound.state = 0;
    if (soundIsTone(sound)) {
      if (audio?.stopTone) audio.stopTone();
      else audio?.stop();
    } else if (audio?.stopMusic) audio.stopMusic();
    else audio?.stop();
    return undefined;
  });
  runtime.registerNative(SOUND, "release", "()V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    sound.playing = false;
    sound.state = -1;
    sound.data = new Uint8Array(0);
    return undefined;
  });
  runtime.registerNative(SOUND, "setSoundListener", `(L${SOUND_LISTENER};)V`, (runtime_, args) => {
    soundOf(runtime_, args[0]).listener = args[1] ?? 0;
    return undefined;
  });
  runtime.registerNative(SOUND, "getConcurrentSoundCount", "(I)I", () => 1);
}

/** 旧 Vendor 内部用的变换表，保留给测试/兼容代码引用。 */
export function transformOf(manipulation: number): number {
  switch (manipulation) {
    case 90: return TRANS_ROT90;
    case 180: return TRANS_ROT180;
    case 270: return TRANS_ROT270;
    case 0x2000: return TRANS_MIRROR;
    case 0x4000: return TRANS_MIRROR_ROT180;
    default: return TRANS_NONE;
  }
}
