import type { Runtime } from "@gausszhou/j2me-cldc";
import type { Image as LcduiImage } from "../Image.ts";
import { Image as ImageModule } from "../Image.ts";
import {
  bytesFromJava,
  floatArrayValues,
  hostOf,
  setHandler,
  signedByte,
  signedShort,
  throwJava,
  writeFloats,
  MAX_TEXTURE_UNITS,
  type HandlerMap,
} from "./native.ts";
import {
  AppearanceState,
  BackgroundState,
  CompositingModeState,
  FogState,
  Image2DState,
  IndexBufferState,
  LightState,
  MaterialState,
  PolygonModeState,
  Sprite3DState,
  Texture2DState,
  VertexArrayState,
  VertexBufferState,
  decodeImageComponents,
  imageFormatComponents,
  type Object3DState,
} from "./state.ts";

const IMAGE2D = "Image2D";
const VERTEX_ARRAY = "VertexArray";
const VERTEX_BUFFER = "VertexBuffer";
const INDEX_BUFFER = "IndexBuffer";
const TRIANGLE_STRIP = "TriangleStripArray";
const APPEARANCE = "Appearance";
const TEXTURE = "Texture2D";
const MATERIAL = "Material";
const POLYGON_MODE = "PolygonMode";
const COMPOSITING_MODE = "CompositingMode";
const BACKGROUND = "Background";
const FOG = "Fog";
const LIGHT = "Light";
const SPRITE_3D = "Sprite3D";

const imageOf = (runtime: Runtime, handle: number, what = "Image2D"): Image2DState =>
  hostOf<Image2DState>(runtime, handle, what);
const vertexArrayOf = (runtime: Runtime, handle: number, what = "VertexArray"): VertexArrayState =>
  hostOf<VertexArrayState>(runtime, handle, what);
const vertexBufferOf = (runtime: Runtime, handle: number, what = "VertexBuffer"): VertexBufferState =>
  hostOf<VertexBufferState>(runtime, handle, what);
const indexBufferOf = (runtime: Runtime, handle: number, what = "IndexBuffer"): IndexBufferState =>
  hostOf<IndexBufferState>(runtime, handle, what);

function validateFormat(runtime: Runtime, format: number): void {
  if (imageFormatComponents(format) === 0) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `非法的 Image2D 格式：${format}`);
  }
}

function validateDimensions(runtime: Runtime, width: number, height: number): void {
  if (width <= 0 || height <= 0) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `Image2D 尺寸非法：${width}×${height}`);
  }
}

function whitePixels(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255;
    pixels[i + 1] = 255;
    pixels[i + 2] = 255;
    pixels[i + 3] = 255;
  }
  return pixels;
}

function convertRgbaForFormat(format: number, source: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  for (let i = 0; i < source.length; i += 4) {
    const r = source[i] ?? 0;
    const g = source[i + 1] ?? 0;
    const b = source[i + 2] ?? 0;
    const a = source[i + 3] ?? 255;
    const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (format === 100) {
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;
    } else if (format === 99) {
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255;
    } else if (format === 98) {
      out[i] = lum; out[i + 1] = lum; out[i + 2] = lum; out[i + 3] = a;
    } else if (format === 97) {
      out[i] = lum; out[i + 1] = lum; out[i + 2] = lum; out[i + 3] = 255;
    } else {
      out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; out[i + 3] = a;
    }
  }
  return out;
}

function validateTextureImage(runtime: Runtime, image: Image2DState): void {
  const isPowerOfTwo = (value: number): boolean => value > 0 && Number.isInteger(value) && (value & (value - 1)) === 0;
  if (!isPowerOfTwo(image.width) || !isPowerOfTwo(image.height)) {
    throwJava(
      runtime,
      "java/lang/IllegalArgumentException",
      `纹理尺寸必须是 2 的幂：${image.width}×${image.height}`,
    );
  }
  if (image.width > 2048 || image.height > 2048) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "纹理尺寸超过实现上限 2048");
  }
}

function setImage2D(
  runtime: Runtime,
  handle: number,
  state: Image2DState,
): number | undefined {
  runtime.setHost(handle, state);
  return undefined;
}

function constructImage2DRaw(
  runtime: Runtime,
  handle: number,
  format: number,
  width: number,
  height: number,
  mutable: boolean,
  imageBytes: Uint8Array | null,
  palette: Uint8Array | null,
): void {
  validateFormat(runtime, format);
  validateDimensions(runtime, width, height);
  let pixels: Uint8ClampedArray;
  if (mutable) {
    pixels = whitePixels(width, height);
  } else if (palette && palette.length > 0) {
    if (imageBytes === null) throwJava(runtime, "java/lang/NullPointerException", "Image2D 像素数组为空");
    if (imageBytes.length < width * height * 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 索引数据长度不足");
    }
    pixels = decodeImageComponents(format, width, height, imageBytes, palette);
  } else {
    if (imageBytes === null) throwJava(runtime, "java/lang/NullPointerException", "Image2D 像素数组为空");
    const comps = imageFormatComponents(format);
    if (imageBytes.length < width * height * comps) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 像素数据长度不足");
    }
    pixels = decodeImageComponents(format, width, height, imageBytes);
  }
  setImage2D(runtime, handle, new Image2DState(handle, format, width, height, mutable, pixels));
}

export function installComponentsHandlers(handlers: HandlerMap): void {
  // ---------------------------------------------------------------- Image2D
  setHandler(handlers, IMAGE2D, "<init>", "(III)V", (runtime, args) => {
    constructImage2DRaw(runtime, args[0], args[1] | 0, args[2] | 0, args[3] | 0, true, null, null);
    return undefined;
  });
  setHandler(handlers, IMAGE2D, "<init>", "(III[B)V", (runtime, args) => {
    if (!args[4]) throwJava(runtime, "java/lang/NullPointerException", "Image2D 像素数组为空");
    const bytes = bytesFromJava(runtime.arrayAt(args[4]).values);
    constructImage2DRaw(runtime, args[0], args[1] | 0, args[2] | 0, args[3] | 0, false, bytes, null);
    return undefined;
  });
  setHandler(handlers, IMAGE2D, "<init>", "(III[B[B)V", (runtime, args) => {
    if (!args[4]) throwJava(runtime, "java/lang/NullPointerException", "Image2D 像素数组为空");
    if (!args[5]) throwJava(runtime, "java/lang/NullPointerException", "Image2D 调色板为空");
    const bytes = bytesFromJava(runtime.arrayAt(args[4]).values);
    const palette = bytesFromJava(runtime.arrayAt(args[5]).values);
    const format = args[1] | 0;
    validateFormat(runtime, format);
    const comps = imageFormatComponents(format);
    if (palette.length % comps !== 0) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 调色板长度非法");
    }
    constructImage2DRaw(runtime, args[0], format, args[2] | 0, args[3] | 0, false, bytes, palette);
    return undefined;
  });
  setHandler(handlers, IMAGE2D, "<init>", "(ILjava/lang/Object;)V", (runtime, args) => {
    const format = args[1] | 0;
    validateFormat(runtime, format);
    const objectHandle = args[2];
    if (!objectHandle) throwJava(runtime, "java/lang/NullPointerException", "Image2D 源图像为空");
    let width: number;
    let height: number;
    let pixels: Uint8ClampedArray;
    const className = runtime.classNameOf(objectHandle);
    if (className === "javax/microedition/lcdui/Image") {
      const source = runtime.hostAt<LcduiImage>(objectHandle);
      width = source.width;
      height = source.height;
      const rgba = new Uint8ClampedArray(source.pixels);
      if (source.isMutable()) {
        // MIDP 可变 Image 没有公开 alpha 语义，规范约定按 RGB 拷贝。
        for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
      }
      pixels = convertRgbaForFormat(format, rgba);
    } else if (runtime.arrayElementTypeOf(objectHandle) === "B") {
      const bytes = bytesFromJava(runtime.arrayAt(objectHandle).values);
      let decoded: LcduiImage;
      try {
        decoded = ImageModule.createImage(bytes);
      } catch (error) {
        throwJava(
          runtime,
          "java/lang/IllegalArgumentException",
          `Image2D 源字节无法解码：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      width = decoded.width;
      height = decoded.height;
      pixels = convertRgbaForFormat(format, new Uint8ClampedArray(decoded.pixels));
    } else {
      throwJava(runtime, "java/lang/IllegalArgumentException", `Image2D 源对象类型不支持：${className}`);
      return undefined;
    }
    validateDimensions(runtime, width, height);
    setImage2D(runtime, args[0], new Image2DState(args[0], format, width, height, false, pixels));
    return undefined;
  });
  setHandler(handlers, IMAGE2D, "getFormat", "()I", (runtime, args) => imageOf(runtime, args[0]).format | 0);
  setHandler(handlers, IMAGE2D, "getWidth", "()I", (runtime, args) => imageOf(runtime, args[0]).width | 0);
  setHandler(handlers, IMAGE2D, "getHeight", "()I", (runtime, args) => imageOf(runtime, args[0]).height | 0);
  setHandler(handlers, IMAGE2D, "isMutable", "()Z", (runtime, args) => (imageOf(runtime, args[0]).mutable ? 1 : 0));
  setHandler(handlers, IMAGE2D, "set", "(IIII[B)V", (runtime, args) => {
    const image = imageOf(runtime, args[0]);
    if (!image.mutable) throwJava(runtime, "java/lang/IllegalStateException", "Image2D 不可变，不能 set");
    const x = args[1] | 0;
    const y = args[2] | 0;
    const width = args[3] | 0;
    const height = args[4] | 0;
    if (!args[5]) throwJava(runtime, "java/lang/NullPointerException", "Image2D.set 像素数组为空");
    if (x < 0 || y < 0 || width < 0 || height < 0 || x + width > image.width || y + height > image.height) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D.set 区域越界");
    }
    const comps = imageFormatComponents(image.format);
    const expected = width * height * comps;
    const values = runtime.arrayAt(args[5]).values;
    if (values.length < expected) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D.set 数据长度不足");
    }
    if (width === 0 || height === 0) return undefined;
    const bytes = bytesFromJava(values, 0, expected);
    const decoded = decodeImageComponents(image.format, width, height, bytes);
    for (let row = 0; row < height; row += 1) {
      const src = row * width * 4;
      const dst = ((y + row) * image.width + x) * 4;
      image.pixels.set(decoded.subarray(src, src + width * 4), dst);
    }
    image.revision += 1;
    return undefined;
  });

  // ------------------------------------------------------------ VertexArray
  setHandler(handlers, VERTEX_ARRAY, "<init>", "(III)V", (runtime, args) => {
    const numVertices = args[1] | 0;
    const numComponents = args[2] | 0;
    const componentSize = args[3] | 0;
    if (numVertices < 1 || numVertices > 65535) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `VertexArray 顶点数非法：${numVertices}`);
    }
    if (numComponents < 2 || numComponents > 4) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `VertexArray 分量数非法：${numComponents}`);
    }
    if (componentSize !== 1 && componentSize !== 2) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `VertexArray 分量宽度非法：${componentSize}`);
    }
    runtime.setHost(args[0], new VertexArrayState(args[0], numVertices, numComponents, componentSize));
    return undefined;
  });
  setHandler(handlers, VERTEX_ARRAY, "getComponentCount", "()I", (runtime, args) => vertexArrayOf(runtime, args[0]).numComponents | 0);
  setHandler(handlers, VERTEX_ARRAY, "getComponentType", "()I", (runtime, args) => vertexArrayOf(runtime, args[0]).componentSize | 0);
  setHandler(handlers, VERTEX_ARRAY, "getVertexCount", "()I", (runtime, args) => vertexArrayOf(runtime, args[0]).numVertices | 0);
  const setVertexArrayRange = (nativeShort: boolean) => (runtime: Runtime, args: readonly number[]) => {
    const state = vertexArrayOf(runtime, args[0]);
    const expectedSize = nativeShort ? 2 : 1;
    if (state.componentSize !== expectedSize) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 分量宽度与方法不匹配");
    }
    const first = args[1] | 0;
    const count = args[2] | 0;
    if (first < 0 || count < 0 || first + count > state.numVertices) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 顶点范围越界");
    }
    if (!args[3]) throwJava(runtime, "java/lang/NullPointerException", "VertexArray 数据数组为空");
    const values = runtime.arrayAt(args[3]).values;
    const required = count * state.numComponents;
    if (values.length < required) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 源数组长度不足");
    }
    let cursor = first * state.numComponents;
    for (let i = 0; i < required; i += 1, cursor += 1) {
      state.data[cursor] = nativeShort ? signedShort(values[i] ?? 0) : signedByte(values[i] ?? 0);
    }
    state.revision += 1;
    return undefined;
  };
  const getVertexArrayRange = (nativeShort: boolean) => (runtime: Runtime, args: readonly number[]) => {
    const state = vertexArrayOf(runtime, args[0]);
    const expectedSize = nativeShort ? 2 : 1;
    if (state.componentSize !== expectedSize) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 分量宽度与方法不匹配");
    }
    const first = args[1] | 0;
    const count = args[2] | 0;
    if (first < 0 || count < 0 || first + count > state.numVertices) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 顶点范围越界");
    }
    if (!args[3]) throwJava(runtime, "java/lang/NullPointerException", "VertexArray 目标数组为空");
    const values = runtime.arrayAt(args[3]).values;
    const required = count * state.numComponents;
    if (values.length < required) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 目标数组长度不足");
    }
    let cursor = first * state.numComponents;
    for (let i = 0; i < required; i += 1, cursor += 1) {
      values[i] = nativeShort ? signedShort(state.data[cursor] ?? 0) : signedByte(state.data[cursor] ?? 0);
    }
    return undefined;
  };
  setHandler(handlers, VERTEX_ARRAY, "set", "(II[B)V", setVertexArrayRange(false));
  setHandler(handlers, VERTEX_ARRAY, "set", "(II[S)V", setVertexArrayRange(true));
  setHandler(handlers, VERTEX_ARRAY, "get", "(II[B)V", getVertexArrayRange(false));
  setHandler(handlers, VERTEX_ARRAY, "get", "(II[S)V", getVertexArrayRange(true));

  // ----------------------------------------------------------- VertexBuffer
  const checkSameVertexCount = (
    runtime: Runtime,
    state: VertexBufferState,
    excluded: "positions" | "normals" | "colors" | `tex:${number}`,
    array: VertexArrayState,
  ): void => {
    const others: Array<VertexArrayState | null> = [];
    if (excluded !== "positions") others.push(state.positions);
    if (excluded !== "normals") others.push(state.normals);
    if (excluded !== "colors") others.push(state.colors);
    state.texCoords.forEach((entry, index) => {
      if (excluded !== `tex:${index}`) others.push(entry?.array ?? null);
    });
    for (const other of others) {
      if (other && other.numVertices !== array.numVertices) {
        throwJava(runtime, "java/lang/IllegalArgumentException", "VertexBuffer 各顶点数组长度必须一致");
      }
    }
  };
  setHandler(handlers, VERTEX_BUFFER, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new VertexBufferState(args[0]));
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getVertexCount", "()I", (runtime, args) => vertexBufferOf(runtime, args[0]).vertexCount() | 0);
  setHandler(handlers, VERTEX_BUFFER, "setPositions", "(Ljavax/microedition/m3g/VertexArray;F[F)V", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    const positionsHandle = args[1];
    if (!positionsHandle) {
      state.positions = null;
      state.revision += 1;
      return undefined;
    }
    const array = vertexArrayOf(runtime, positionsHandle);
    if (array.numComponents !== 3) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexBuffer 位置数组必须是 3 分量");
    }
    checkSameVertexCount(runtime, state, "positions", array);
    const bias: [number, number, number] = [0, 0, 0];
    if (args[3]) {
      const values = floatArrayValues(runtime, args[3], 3, "位置 bias");
      bias[0] = Math.fround(values[0] ?? 0);
      bias[1] = Math.fround(values[1] ?? 0);
      bias[2] = Math.fround(values[2] ?? 0);
    }
    state.positions = array;
    state.positionScale = Math.fround(args[2] ?? 1);
    state.positionBias = bias;
    state.revision += 1;
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getPositions", "([F)Ljavax/microedition/m3g/VertexArray;", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    if (args[1]) {
      const values = floatArrayValues(runtime, args[1], 4, "位置 scaleBias");
      writeFloats(values, 0, [state.positionScale, ...state.positionBias]);
    }
    return state.positions?.handle ?? 0;
  });
  setHandler(handlers, VERTEX_BUFFER, "setNormals", "(Ljavax/microedition/m3g/VertexArray;)V", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    if (!args[1]) {
      state.normals = null;
      state.revision += 1;
      return undefined;
    }
    const array = vertexArrayOf(runtime, args[1]);
    if (array.numComponents !== 3) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexBuffer 法线数组必须是 3 分量");
    }
    checkSameVertexCount(runtime, state, "normals", array);
    state.normals = array;
    state.revision += 1;
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getNormals", "()Ljavax/microedition/m3g/VertexArray;", (runtime, args) => vertexBufferOf(runtime, args[0]).normals?.handle ?? 0);
  setHandler(handlers, VERTEX_BUFFER, "setColors", "(Ljavax/microedition/m3g/VertexArray;)V", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    if (!args[1]) {
      state.colors = null;
      state.revision += 1;
      return undefined;
    }
    const array = vertexArrayOf(runtime, args[1]);
    if (array.componentSize !== 1 || (array.numComponents !== 3 && array.numComponents !== 4)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexBuffer 颜色数组必须是 3/4 分量 8-bit");
    }
    checkSameVertexCount(runtime, state, "colors", array);
    state.colors = array;
    state.revision += 1;
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getColors", "()Ljavax/microedition/m3g/VertexArray;", (runtime, args) => vertexBufferOf(runtime, args[0]).colors?.handle ?? 0);
  setHandler(handlers, VERTEX_BUFFER, "setDefaultColor", "(I)V", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    state.defaultColor = args[1] | 0;
    state.revision += 1;
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getDefaultColor", "()I", (runtime, args) => vertexBufferOf(runtime, args[0]).defaultColor | 0);
  setHandler(handlers, VERTEX_BUFFER, "setTexCoords", "(ILjavax/microedition/m3g/VertexArray;F[F)V", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    const index = args[1] | 0;
    if (index < 0 || index >= MAX_TEXTURE_UNITS) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `纹理坐标单元越界：${index}`);
    }
    if (!args[2]) {
      state.texCoords[index] = null;
      state.revision += 1;
      return undefined;
    }
    const array = vertexArrayOf(runtime, args[2]);
    if (array.numComponents !== 2 && array.numComponents !== 3) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "VertexBuffer 纹理坐标必须是 2/3 分量");
    }
    checkSameVertexCount(runtime, state, `tex:${index}`, array);
    const bias: [number, number, number] = [0, 0, 0];
    if (args[4]) {
      const values = floatArrayValues(runtime, args[4], array.numComponents, "纹理坐标 bias");
      bias[0] = Math.fround(values[0] ?? 0);
      bias[1] = Math.fround(values[1] ?? 0);
      if (array.numComponents === 3) bias[2] = Math.fround(values[2] ?? 0);
    }
    state.texCoords[index] = { array, scale: Math.fround(args[3] ?? 1), bias };
    state.revision += 1;
    return undefined;
  });
  setHandler(handlers, VERTEX_BUFFER, "getTexCoords", "(I[F)Ljavax/microedition/m3g/VertexArray;", (runtime, args) => {
    const state = vertexBufferOf(runtime, args[0]);
    const index = args[1] | 0;
    if (index < 0 || index >= MAX_TEXTURE_UNITS) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `纹理坐标单元越界：${index}`);
    }
    const entry = state.texCoords[index] ?? null;
    if (!entry) return 0;
    if (args[2]) {
      const count = entry.array.numComponents + 1;
      const values = floatArrayValues(runtime, args[2], count, "纹理坐标 scaleBias");
      writeFloats(values, 0, [entry.scale, ...entry.bias.slice(0, entry.array.numComponents)]);
    }
    return entry.array.handle;
  });

  // ------------------------------------------------------------- IndexBuffer
  setHandler(handlers, INDEX_BUFFER, "getIndexCount", "()I", (runtime, args) => indexBufferOf(runtime, args[0]).triangles.length | 0);
  setHandler(handlers, INDEX_BUFFER, "getIndices", "([I)V", (runtime, args) => {
    const state = indexBufferOf(runtime, args[0]);
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "getIndices 目标数组为空");
    const values = runtime.arrayAt(args[1]).values;
    if (values.length < state.triangles.length) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "getIndices 数组长度不足");
    }
    for (let i = 0; i < state.triangles.length; i += 1) values[i] = state.triangles[i] ?? 0;
    return undefined;
  });

  const expandStrips = (sequences: number[][], totalIndices?: number[]): number[] => {
    const triangles: number[] = [];
    for (const seq of sequences) {
      for (let i = 0; i + 2 < seq.length; i += 1) {
        if (i % 2 === 0) {
          triangles.push(seq[i] ?? 0, seq[i + 1] ?? 0, seq[i + 2] ?? 0);
        } else {
          triangles.push(seq[i + 1] ?? 0, seq[i] ?? 0, seq[i + 2] ?? 0);
        }
      }
    }
    void totalIndices;
    return triangles;
  };
  const validateStripLengths = (runtime: Runtime, values: number[]): number[] => {
    if (values.length === 0) throwJava(runtime, "java/lang/IllegalArgumentException", "stripLengths 不能为空");
    return values.map((raw) => {
      const length = raw | 0;
      if (length < 3) throwJava(runtime, "java/lang/IllegalArgumentException", `strip 长度非法：${length}`);
      return length;
    });
  };
  setHandler(handlers, TRIANGLE_STRIP, "<init>", "([I[I)V", (runtime, args) => {
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "indices 为空");
    if (!args[2]) throwJava(runtime, "java/lang/NullPointerException", "stripLengths 为空");
    const indices = runtime.arrayAt(args[1]).values.map((v) => v | 0);
    const lengths = validateStripLengths(runtime, runtime.arrayAt(args[2]).values);
    const total = lengths.reduce((sum, value) => sum + value, 0);
    if (indices.length < total) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "indices 长度小于 stripLengths 之和");
    }
    const sequences: number[][] = [];
    let offset = 0;
    for (const length of lengths) {
      const seq: number[] = [];
      for (let i = 0; i < length; i += 1) {
        const index = indices[offset + i] ?? 0;
        if (index < 0 || index > 65535) {
          throwJava(runtime, "java/lang/IndexOutOfBoundsException", `索引值非法：${index}`);
        }
        seq.push(index);
      }
      offset += length;
      sequences.push(seq);
    }
    const triangles = expandStrips(sequences);
    runtime.setHost(args[0], new IndexBufferState(args[0], triangles));
    return undefined;
  });
  setHandler(handlers, TRIANGLE_STRIP, "<init>", "(I[I)V", (runtime, args) => {
    if (!args[2]) throwJava(runtime, "java/lang/NullPointerException", "stripLengths 为空");
    let nextIndex = args[1] | 0;
    const lengths = validateStripLengths(runtime, runtime.arrayAt(args[2]).values);
    const sequences: number[][] = [];
    for (const length of lengths) {
      const seq: number[] = [];
      for (let i = 0; i < length; i += 1) {
        if (nextIndex < 0 || nextIndex > 65535) {
          throwJava(runtime, "java/lang/IndexOutOfBoundsException", `隐式索引越界：${nextIndex}`);
        }
        seq.push(nextIndex);
        nextIndex += 1;
      }
      sequences.push(seq);
    }
    runtime.setHost(args[0], new IndexBufferState(args[0], expandStrips(sequences)));
    return undefined;
  });

  // ------------------------------------------------------------- Appearance
  setHandler(handlers, APPEARANCE, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new AppearanceState(args[0]));
    return undefined;
  });
  setHandler(handlers, APPEARANCE, "setLayer", "(I)V", (runtime, args) => {
    (hostOf<AppearanceState>(runtime, args[0], "Appearance")).layer = args[1] | 0;
    return undefined;
  });
  setHandler(handlers, APPEARANCE, "getLayer", "()I", (runtime, args) => hostOf<AppearanceState>(runtime, args[0], "Appearance").layer | 0);
  const appearanceRef = <K extends keyof AppearanceState>(key: K, what: string) => {
    type V = AppearanceState[K] & Object3DState;
    return [
      (runtime: Runtime, args: readonly number[]): number | undefined => {
        const state = hostOf<AppearanceState>(runtime, args[0], "Appearance");
        state[key] = (args[1] ? hostOf<V>(runtime, args[1], what) : null) as AppearanceState[K];
        return undefined;
      },
      (runtime: Runtime, args: readonly number[]): number | undefined => {
        const state = hostOf<AppearanceState>(runtime, args[0], "Appearance");
        const value = state[key] as unknown as Object3DState | null;
        return value ? value.handle : 0;
      },
    ] as const;
  };
  {
    const [setComp, getComp] = appearanceRef("compositingMode", "CompositingMode");
    setHandler(handlers, APPEARANCE, "setCompositingMode", "(Ljavax/microedition/m3g/CompositingMode;)V", setComp);
    setHandler(handlers, APPEARANCE, "getCompositingMode", "()Ljavax/microedition/m3g/CompositingMode;", getComp);
    const [setFog, getFog] = appearanceRef("fog", "Fog");
    setHandler(handlers, APPEARANCE, "setFog", "(Ljavax/microedition/m3g/Fog;)V", setFog);
    setHandler(handlers, APPEARANCE, "getFog", "()Ljavax/microedition/m3g/Fog;", getFog);
    const [setPoly, getPoly] = appearanceRef("polygonMode", "PolygonMode");
    setHandler(handlers, APPEARANCE, "setPolygonMode", "(Ljavax/microedition/m3g/PolygonMode;)V", setPoly);
    setHandler(handlers, APPEARANCE, "getPolygonMode", "()Ljavax/microedition/m3g/PolygonMode;", getPoly);
    const [setMat, getMat] = appearanceRef("material", "Material");
    setHandler(handlers, APPEARANCE, "setMaterial", "(Ljavax/microedition/m3g/Material;)V", setMat);
    setHandler(handlers, APPEARANCE, "getMaterial", "()Ljavax/microedition/m3g/Material;", getMat);
  }
  setHandler(handlers, APPEARANCE, "setTexture", "(ILjavax/microedition/m3g/Texture2D;)V", (runtime, args) => {
    const state = hostOf<AppearanceState>(runtime, args[0], "Appearance");
    const index = args[1] | 0;
    if (index < 0 || index >= MAX_TEXTURE_UNITS) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `纹理单元越界：${index}`);
    }
    state.textures[index] = args[2] ? hostOf<Texture2DState>(runtime, args[2], "Texture2D") : null;
    return undefined;
  });
  setHandler(handlers, APPEARANCE, "getTexture", "(I)Ljavax/microedition/m3g/Texture2D;", (runtime, args) => {
    const state = hostOf<AppearanceState>(runtime, args[0], "Appearance");
    const index = args[1] | 0;
    if (index < 0 || index >= MAX_TEXTURE_UNITS) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `纹理单元越界：${index}`);
    }
    return state.textures[index]?.handle ?? 0;
  });

  // --------------------------------------------------------------- Texture2D
  setHandler(handlers, TEXTURE, "<init>", "(Ljavax/microedition/m3g/Image2D;)V", (runtime, args) => {
    const image = imageOf(runtime, args[1]);
    validateTextureImage(runtime, image);
    const state = new Texture2DState(args[0]);
    state.image = image;
    runtime.setHost(args[0], state);
    return undefined;
  });
  setHandler(handlers, TEXTURE, "setImage", "(Ljavax/microedition/m3g/Image2D;)V", (runtime, args) => {
    const state = hostOf<Texture2DState>(runtime, args[0], "Texture2D");
    const image = imageOf(runtime, args[1]);
    validateTextureImage(runtime, image);
    state.image = image;
    return undefined;
  });
  setHandler(handlers, TEXTURE, "getImage", "()Ljavax/microedition/m3g/Image2D;", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").image?.handle ?? 0);
  setHandler(handlers, TEXTURE, "setBlendColor", "(I)V", (runtime, args) => {
    hostOf<Texture2DState>(runtime, args[0], "Texture2D").blendColor = args[1] & 0xffffff;
    return undefined;
  });
  setHandler(handlers, TEXTURE, "getBlendColor", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").blendColor | 0);
  setHandler(handlers, TEXTURE, "setBlending", "(I)V", (runtime, args) => {
    const state = hostOf<Texture2DState>(runtime, args[0], "Texture2D");
    const value = args[1] | 0;
    if (value < 224 || value > 228) throwJava(runtime, "java/lang/IllegalArgumentException", `纹理混合模式非法：${value}`);
    state.blending = value;
    return undefined;
  });
  setHandler(handlers, TEXTURE, "getBlending", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").blending | 0);
  setHandler(handlers, TEXTURE, "setWrapping", "(II)V", (runtime, args) => {
    const state = hostOf<Texture2DState>(runtime, args[0], "Texture2D");
    const s = args[1] | 0;
    const t = args[2] | 0;
    if ((s !== 240 && s !== 241) || (t !== 240 && t !== 241)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "纹理包裹模式非法");
    }
    state.wrapS = s;
    state.wrapT = t;
    return undefined;
  });
  setHandler(handlers, TEXTURE, "getWrappingS", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").wrapS | 0);
  setHandler(handlers, TEXTURE, "getWrappingT", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").wrapT | 0);
  setHandler(handlers, TEXTURE, "setFiltering", "(II)V", (runtime, args) => {
    const state = hostOf<Texture2DState>(runtime, args[0], "Texture2D");
    const level = args[1] | 0;
    const imageFilter = args[2] | 0;
    if ((level !== 208 && level !== 209 && level !== 210) || (imageFilter !== 209 && imageFilter !== 210)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "纹理过滤模式非法");
    }
    state.levelFilter = level;
    state.imageFilter = imageFilter;
    return undefined;
  });
  setHandler(handlers, TEXTURE, "getLevelFilter", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").levelFilter | 0);
  setHandler(handlers, TEXTURE, "getImageFilter", "()I", (runtime, args) => hostOf<Texture2DState>(runtime, args[0], "Texture2D").imageFilter | 0);

  // ---------------------------------------------------------------- Material
  setHandler(handlers, MATERIAL, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new MaterialState(args[0]));
    return undefined;
  });
  const colorTargets: ReadonlyArray<[number, "ambient" | "diffuse" | "emissive" | "specular"]> = [
    [1024, "ambient"],
    [2048, "diffuse"],
    [4096, "emissive"],
    [8192, "specular"],
  ];
  setHandler(handlers, MATERIAL, "setColor", "(II)V", (runtime, args) => {
    const state = hostOf<MaterialState>(runtime, args[0], "Material");
    const target = args[1] | 0;
    if (target === 0 || (target & ~0x3c00) !== 0 || (target & 0x3c00) !== target) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `Material.setColor target 非法：${target}`);
    }
    const argb = args[2] | 0;
    for (const [flag, key] of colorTargets) {
      if ((target & flag) !== 0) {
        state[key] = key === "diffuse" ? argb : argb & 0x00ffffff;
      }
    }
    return undefined;
  });
  setHandler(handlers, MATERIAL, "getColor", "(I)I", (runtime, args) => {
    const state = hostOf<MaterialState>(runtime, args[0], "Material");
    const target = args[1] | 0;
    const entry = colorTargets.find(([flag]) => flag === target);
    if (!entry) throwJava(runtime, "java/lang/IllegalArgumentException", `Material.getColor target 非法：${target}`);
    return state[entry![1]] | 0;
  });
  setHandler(handlers, MATERIAL, "setShininess", "(F)V", (runtime, args) => {
    const state = hostOf<MaterialState>(runtime, args[0], "Material");
    const value = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(value) || value < 0 || value > 128) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `Material shininess 越界：${value}`);
    }
    state.shininess = value;
    return undefined;
  });
  setHandler(handlers, MATERIAL, "getShininess", "()F", (runtime, args) => hostOf<MaterialState>(runtime, args[0], "Material").shininess);
  setHandler(handlers, MATERIAL, "setVertexColorTrackingEnable", "(Z)V", (runtime, args) => {
    hostOf<MaterialState>(runtime, args[0], "Material").vertexColorTracking = args[1] !== 0;
    return undefined;
  });
  setHandler(handlers, MATERIAL, "isVertexColorTrackingEnabled", "()Z", (runtime, args) => (hostOf<MaterialState>(runtime, args[0], "Material").vertexColorTracking ? 1 : 0));

  // -------------------------------------------------------------- PolygonMode
  setHandler(handlers, POLYGON_MODE, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new PolygonModeState(args[0]));
    return undefined;
  });
  setHandler(handlers, POLYGON_MODE, "setCulling", "(I)V", (runtime, args) => {
    const state = hostOf<PolygonModeState>(runtime, args[0], "PolygonMode");
    const value = args[1] | 0;
    if (value < 160 || value > 162) throwJava(runtime, "java/lang/IllegalArgumentException", `剔除模式非法：${value}`);
    state.culling = value;
    return undefined;
  });
  setHandler(handlers, POLYGON_MODE, "getCulling", "()I", (runtime, args) => hostOf<PolygonModeState>(runtime, args[0], "PolygonMode").culling | 0);
  setHandler(handlers, POLYGON_MODE, "setShading", "(I)V", (runtime, args) => {
    const state = hostOf<PolygonModeState>(runtime, args[0], "PolygonMode");
    const value = args[1] | 0;
    if (value !== 164 && value !== 165) throwJava(runtime, "java/lang/IllegalArgumentException", `着色模式非法：${value}`);
    state.shading = value;
    return undefined;
  });
  setHandler(handlers, POLYGON_MODE, "getShading", "()I", (runtime, args) => hostOf<PolygonModeState>(runtime, args[0], "PolygonMode").shading | 0);
  setHandler(handlers, POLYGON_MODE, "setWinding", "(I)V", (runtime, args) => {
    const state = hostOf<PolygonModeState>(runtime, args[0], "PolygonMode");
    const value = args[1] | 0;
    if (value !== 168 && value !== 169) throwJava(runtime, "java/lang/IllegalArgumentException", `绕序非法：${value}`);
    state.winding = value;
    return undefined;
  });
  setHandler(handlers, POLYGON_MODE, "getWinding", "()I", (runtime, args) => hostOf<PolygonModeState>(runtime, args[0], "PolygonMode").winding | 0);
  const polygonBool = (key: "twoSidedLighting" | "localCameraLighting" | "perspectiveCorrection") => ({
    set: (runtime: Runtime, args: readonly number[]) => {
      hostOf<PolygonModeState>(runtime, args[0], "PolygonMode")[key] = args[1] !== 0;
      return undefined;
    },
    get: (runtime: Runtime, args: readonly number[]) => (hostOf<PolygonModeState>(runtime, args[0], "PolygonMode")[key] ? 1 : 0),
  });
  {
    const two = polygonBool("twoSidedLighting");
    setHandler(handlers, POLYGON_MODE, "setTwoSidedLightingEnable", "(Z)V", two.set);
    setHandler(handlers, POLYGON_MODE, "isTwoSidedLightingEnabled", "()Z", two.get);
    const local = polygonBool("localCameraLighting");
    setHandler(handlers, POLYGON_MODE, "setLocalCameraLightingEnable", "(Z)V", local.set);
    setHandler(handlers, POLYGON_MODE, "isLocalCameraLightingEnabled", "()Z", local.get);
    const persp = polygonBool("perspectiveCorrection");
    setHandler(handlers, POLYGON_MODE, "setPerspectiveCorrectionEnable", "(Z)V", persp.set);
    setHandler(handlers, POLYGON_MODE, "isPerspectiveCorrectionEnabled", "()Z", persp.get);
  }

  // ---------------------------------------------------------- CompositingMode
  setHandler(handlers, COMPOSITING_MODE, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new CompositingModeState(args[0]));
    return undefined;
  });
  setHandler(handlers, COMPOSITING_MODE, "setBlending", "(I)V", (runtime, args) => {
    const state = hostOf<CompositingModeState>(runtime, args[0], "CompositingMode");
    const value = args[1] | 0;
    if (value < 64 || value > 68) throwJava(runtime, "java/lang/IllegalArgumentException", `混合模式非法：${value}`);
    state.blending = value;
    return undefined;
  });
  setHandler(handlers, COMPOSITING_MODE, "getBlending", "()I", (runtime, args) => hostOf<CompositingModeState>(runtime, args[0], "CompositingMode").blending | 0);
  setHandler(handlers, COMPOSITING_MODE, "setAlphaThreshold", "(F)V", (runtime, args) => {
    const state = hostOf<CompositingModeState>(runtime, args[0], "CompositingMode");
    const value = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(value) || value < 0 || value > 1) throwJava(runtime, "java/lang/IllegalArgumentException", `alphaThreshold 越界：${value}`);
    state.alphaThreshold = value;
    return undefined;
  });
  setHandler(handlers, COMPOSITING_MODE, "getAlphaThreshold", "()F", (runtime, args) => hostOf<CompositingModeState>(runtime, args[0], "CompositingMode").alphaThreshold);
  setHandler(handlers, COMPOSITING_MODE, "setDepthOffset", "(FF)V", (runtime, args) => {
    const state = hostOf<CompositingModeState>(runtime, args[0], "CompositingMode");
    state.depthOffsetFactor = Math.fround(args[1] ?? 0);
    state.depthOffsetUnits = Math.fround(args[2] ?? 0);
    return undefined;
  });
  setHandler(handlers, COMPOSITING_MODE, "getDepthOffsetFactor", "()F", (runtime, args) => hostOf<CompositingModeState>(runtime, args[0], "CompositingMode").depthOffsetFactor);
  setHandler(handlers, COMPOSITING_MODE, "getDepthOffsetUnits", "()F", (runtime, args) => hostOf<CompositingModeState>(runtime, args[0], "CompositingMode").depthOffsetUnits);
  const compBool = (key: "depthTest" | "depthWrite" | "colorWrite" | "alphaWrite") => ({
    set: (runtime: Runtime, args: readonly number[]) => {
      hostOf<CompositingModeState>(runtime, args[0], "CompositingMode")[key] = args[1] !== 0;
      return undefined;
    },
    get: (runtime: Runtime, args: readonly number[]) => (hostOf<CompositingModeState>(runtime, args[0], "CompositingMode")[key] ? 1 : 0),
  });
  {
    const dt = compBool("depthTest");
    setHandler(handlers, COMPOSITING_MODE, "setDepthTestEnable", "(Z)V", dt.set);
    setHandler(handlers, COMPOSITING_MODE, "isDepthTestEnabled", "()Z", dt.get);
    const dw = compBool("depthWrite");
    setHandler(handlers, COMPOSITING_MODE, "setDepthWriteEnable", "(Z)V", dw.set);
    setHandler(handlers, COMPOSITING_MODE, "isDepthWriteEnabled", "()Z", dw.get);
    const cw = compBool("colorWrite");
    setHandler(handlers, COMPOSITING_MODE, "setColorWriteEnable", "(Z)V", cw.set);
    setHandler(handlers, COMPOSITING_MODE, "isColorWriteEnabled", "()Z", cw.get);
    const aw = compBool("alphaWrite");
    setHandler(handlers, COMPOSITING_MODE, "setAlphaWriteEnable", "(Z)V", aw.set);
    setHandler(handlers, COMPOSITING_MODE, "isAlphaWriteEnabled", "()Z", aw.get);
  }

  // -------------------------------------------------------------- Background
  setHandler(handlers, BACKGROUND, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new BackgroundState(args[0]));
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "setColor", "(I)V", (runtime, args) => {
    hostOf<BackgroundState>(runtime, args[0], "Background").color = args[1] | 0;
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "getColor", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").color | 0);
  setHandler(handlers, BACKGROUND, "setColorClearEnable", "(Z)V", (runtime, args) => {
    hostOf<BackgroundState>(runtime, args[0], "Background").colorClearEnabled = args[1] !== 0;
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "isColorClearEnabled", "()Z", (runtime, args) => (hostOf<BackgroundState>(runtime, args[0], "Background").colorClearEnabled ? 1 : 0));
  setHandler(handlers, BACKGROUND, "setDepthClearEnable", "(Z)V", (runtime, args) => {
    hostOf<BackgroundState>(runtime, args[0], "Background").depthClearEnabled = args[1] !== 0;
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "isDepthClearEnabled", "()Z", (runtime, args) => (hostOf<BackgroundState>(runtime, args[0], "Background").depthClearEnabled ? 1 : 0));
  setHandler(handlers, BACKGROUND, "setImage", "(Ljavax/microedition/m3g/Image2D;)V", (runtime, args) => {
    const state = hostOf<BackgroundState>(runtime, args[0], "Background");
    if (!args[1]) {
      state.image = null;
      return undefined;
    }
    const image = imageOf(runtime, args[1]);
    if (image.format !== 99 && image.format !== 100) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "背景图必须是 RGB 或 RGBA");
    }
    state.image = image;
    state.crop = [0, 0, image.width, image.height];
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "getImage", "()Ljavax/microedition/m3g/Image2D;", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").image?.handle ?? 0);
  setHandler(handlers, BACKGROUND, "setImageMode", "(II)V", (runtime, args) => {
    const state = hostOf<BackgroundState>(runtime, args[0], "Background");
    const modeX = args[1] | 0;
    const modeY = args[2] | 0;
    if ((modeX !== 32 && modeX !== 33) || (modeY !== 32 && modeY !== 33)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "背景图模式非法");
    }
    state.modeX = modeX;
    state.modeY = modeY;
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "getImageModeX", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").modeX | 0);
  setHandler(handlers, BACKGROUND, "getImageModeY", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").modeY | 0);
  setHandler(handlers, BACKGROUND, "setCrop", "(IIII)V", (runtime, args) => {
    const state = hostOf<BackgroundState>(runtime, args[0], "Background");
    const width = args[3] | 0;
    const height = args[4] | 0;
    if (width < 0 || height < 0) throwJava(runtime, "java/lang/IllegalArgumentException", "背景裁剪尺寸不能为负");
    state.crop = [args[1] | 0, args[2] | 0, width, height];
    return undefined;
  });
  setHandler(handlers, BACKGROUND, "getCropX", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").crop[0] | 0);
  setHandler(handlers, BACKGROUND, "getCropY", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").crop[1] | 0);
  setHandler(handlers, BACKGROUND, "getCropWidth", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").crop[2] | 0);
  setHandler(handlers, BACKGROUND, "getCropHeight", "()I", (runtime, args) => hostOf<BackgroundState>(runtime, args[0], "Background").crop[3] | 0);

  // --------------------------------------------------------------------- Fog
  setHandler(handlers, FOG, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new FogState(args[0]));
    return undefined;
  });
  setHandler(handlers, FOG, "setColor", "(I)V", (runtime, args) => {
    hostOf<FogState>(runtime, args[0], "Fog").color = args[1] & 0xffffff;
    return undefined;
  });
  setHandler(handlers, FOG, "getColor", "()I", (runtime, args) => hostOf<FogState>(runtime, args[0], "Fog").color | 0);
  setHandler(handlers, FOG, "setMode", "(I)V", (runtime, args) => {
    const state = hostOf<FogState>(runtime, args[0], "Fog");
    const value = args[1] | 0;
    if (value !== 80 && value !== 81) throwJava(runtime, "java/lang/IllegalArgumentException", `雾模式非法：${value}`);
    state.mode = value;
    return undefined;
  });
  setHandler(handlers, FOG, "getMode", "()I", (runtime, args) => hostOf<FogState>(runtime, args[0], "Fog").mode | 0);
  setHandler(handlers, FOG, "setDensity", "(F)V", (runtime, args) => {
    const state = hostOf<FogState>(runtime, args[0], "Fog");
    const value = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(value) || value < 0) throwJava(runtime, "java/lang/IllegalArgumentException", `雾密度非法：${value}`);
    state.density = value;
    return undefined;
  });
  setHandler(handlers, FOG, "getDensity", "()F", (runtime, args) => hostOf<FogState>(runtime, args[0], "Fog").density);
  setHandler(handlers, FOG, "setLinear", "(FF)V", (runtime, args) => {
    const state = hostOf<FogState>(runtime, args[0], "Fog");
    const near = Math.fround(args[1] ?? 0);
    const far = Math.fround(args[2] ?? 0);
    if (!Number.isFinite(near) || !Number.isFinite(far) || near < 0 || far <= near) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Fog.setLinear 参数非法");
    }
    state.near = near;
    state.far = far;
    return undefined;
  });
  setHandler(handlers, FOG, "getNearDistance", "()F", (runtime, args) => hostOf<FogState>(runtime, args[0], "Fog").near);
  setHandler(handlers, FOG, "getFarDistance", "()F", (runtime, args) => hostOf<FogState>(runtime, args[0], "Fog").far);

  // -------------------------------------------------------------------- Light
  setHandler(handlers, LIGHT, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new LightState(args[0]));
    return undefined;
  });
  setHandler(handlers, LIGHT, "getColor", "()I", (runtime, args) => {
    const light = hostOf<LightState>(runtime, args[0], "Light");
    return light.color & 0xffffff;
  });
  setHandler(handlers, LIGHT, "setColor", "(I)V", (runtime, args) => {
    hostOf<LightState>(runtime, args[0], "Light").color = args[1] & 0xffffff;
    return undefined;
  });
  setHandler(handlers, LIGHT, "getMode", "()I", (runtime, args) => hostOf<LightState>(runtime, args[0], "Light").mode);
  setHandler(handlers, LIGHT, "setMode", "(I)V", (runtime, args) => {
    const mode = args[1] | 0;
    if (mode < 128 || mode > 131) throwJava(runtime, "java/lang/IllegalArgumentException", `Light 模式非法：${mode}`);
    hostOf<LightState>(runtime, args[0], "Light").mode = mode;
    return undefined;
  });
  setHandler(handlers, LIGHT, "setIntensity", "(F)V", (runtime, args) => {
    const intensity = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(intensity)) throwJava(runtime, "java/lang/IllegalArgumentException", "Light 强度非法");
    hostOf<LightState>(runtime, args[0], "Light").intensity = intensity;
    return undefined;
  });
  setHandler(handlers, LIGHT, "getIntensity", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").intensity,
  );
  setHandler(handlers, LIGHT, "setAttenuation", "(FFF)V", (runtime, args) => {
    const constant = Math.fround(args[1] ?? 0);
    const linear = Math.fround(args[2] ?? 0);
    const quadratic = Math.fround(args[3] ?? 0);
    if (constant < 0 || linear < 0 || quadratic < 0 || (constant === 0 && linear === 0 && quadratic === 0)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Light 衰减系数非法");
    }
    const light = hostOf<LightState>(runtime, args[0], "Light");
    light.attenuationConstant = constant;
    light.attenuationLinear = linear;
    light.attenuationQuadratic = quadratic;
    return undefined;
  });
  setHandler(handlers, LIGHT, "getConstantAttenuation", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").attenuationConstant,
  );
  setHandler(handlers, LIGHT, "getLinearAttenuation", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").attenuationLinear,
  );
  setHandler(handlers, LIGHT, "getQuadraticAttenuation", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").attenuationQuadratic,
  );
  setHandler(handlers, LIGHT, "setSpotAngle", "(F)V", (runtime, args) => {
    const angle = Math.fround(args[1] ?? 0);
    if (!(angle >= 0 && angle <= 90)) throwJava(runtime, "java/lang/IllegalArgumentException", `聚光角非法：${angle}`);
    hostOf<LightState>(runtime, args[0], "Light").spotAngle = angle;
    return undefined;
  });
  setHandler(handlers, LIGHT, "getSpotAngle", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").spotAngle,
  );
  setHandler(handlers, LIGHT, "setSpotExponent", "(F)V", (runtime, args) => {
    const exponent = Math.fround(args[1] ?? 0);
    if (!(exponent >= 0 && exponent <= 128)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `聚光指数非法：${exponent}`);
    }
    hostOf<LightState>(runtime, args[0], "Light").spotExponent = exponent;
    return undefined;
  });
  setHandler(handlers, LIGHT, "getSpotExponent", "()F", (runtime, args) =>
    hostOf<LightState>(runtime, args[0], "Light").spotExponent,
  );

  // ----------------------------------------------------------------- Sprite3D
  setHandler(handlers, SPRITE_3D, "<init>", "(ZLjavax/microedition/m3g/Image2D;Ljavax/microedition/m3g/Appearance;)V", (runtime, args) => {
    if (args[2] === 0) throwJava(runtime, "java/lang/NullPointerException", "Sprite3D image 不能为空");
    const image = imageOf(runtime, args[2], "Sprite3D image");
    const sprite = new Sprite3DState(args[0]);
    sprite.scaled = args[1] !== 0;
    sprite.image = image;
    sprite.appearance = args[3] === 0 ? null : hostOf<AppearanceState>(runtime, args[3], "Sprite3D appearance");
    sprite.crop = [0, 0, image.width, image.height];
    runtime.setHost(args[0], sprite);
    return undefined;
  });
  setHandler(handlers, SPRITE_3D, "getImage", "()Ljavax/microedition/m3g/Image2D;", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").image?.handle ?? 0,
  );
  setHandler(handlers, SPRITE_3D, "setImage", "(Ljavax/microedition/m3g/Image2D;)V", (runtime, args) => {
    if (args[1] === 0) throwJava(runtime, "java/lang/NullPointerException", "Sprite3D image 不能为空");
    const sprite = hostOf<Sprite3DState>(runtime, args[0], "Sprite3D");
    const image = imageOf(runtime, args[1], "Sprite3D image");
    sprite.image = image;
    if (sprite.crop[2] === 0 || sprite.crop[3] === 0) sprite.crop = [0, 0, image.width, image.height];
    return undefined;
  });
  setHandler(handlers, SPRITE_3D, "getAppearance", "()Ljavax/microedition/m3g/Appearance;", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").appearance?.handle ?? 0,
  );
  setHandler(handlers, SPRITE_3D, "setAppearance", "(Ljavax/microedition/m3g/Appearance;)V", (runtime, args) => {
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").appearance =
      args[1] === 0 ? null : hostOf<AppearanceState>(runtime, args[1], "Sprite3D appearance");
    return undefined;
  });
  setHandler(handlers, SPRITE_3D, "isScaled", "()Z", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").scaled ? 1 : 0,
  );
  setHandler(handlers, SPRITE_3D, "setCrop", "(IIII)V", (runtime, args) => {
    const width = args[3] | 0;
    const height = args[4] | 0;
    if (width < 0 || height < 0) throwJava(runtime, "java/lang/IllegalArgumentException", "Sprite3D 裁剪尺寸不能为负");
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").crop = [args[1] | 0, args[2] | 0, width, height];
    return undefined;
  });
  setHandler(handlers, SPRITE_3D, "getCropX", "()I", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").crop[0],
  );
  setHandler(handlers, SPRITE_3D, "getCropY", "()I", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").crop[1],
  );
  setHandler(handlers, SPRITE_3D, "getCropWidth", "()I", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").crop[2],
  );
  setHandler(handlers, SPRITE_3D, "getCropHeight", "()I", (runtime, args) =>
    hostOf<Sprite3DState>(runtime, args[0], "Sprite3D").crop[3],
  );
}
