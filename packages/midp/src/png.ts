import { crc32, inflateRaw } from "@gausszhou/j2me";

/**
 * 最小 PNG 解码器（M1.5）。
 *
 * 覆盖 MIDP 2.0 常见的基线 PNG：8 位色深、非隔行，颜色类型 0/2/3/4/6。
 * 不支持 16 位色深、位深 < 8 与 Adam7 隔行——遇到时抛出可读错误。
 */
export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CHANNELS: Record<number, number> = {
  0: 1, // 灰度
  2: 3, // RGB
  3: 1, // 调色板索引
  4: 2, // 灰度 + alpha
  6: 4, // RGBA
};

export class PngError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PngError";
  }
}

export function decodePng(bytes: Uint8Array): DecodedPng {
  for (let i = 0; i < SIGNATURE.length; i += 1) {
    if (bytes[i] !== SIGNATURE[i]) {
      throw new PngError("不是 PNG（签名错误）");
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let position = 8;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];
  let sawEnd = false;

  while (position + 12 <= bytes.byteLength) {
    const length = view.getUint32(position);
    const typeStart = position + 4;
    const typeBytes = bytes.subarray(typeStart, typeStart + 4);
    const type = String.fromCharCode(...typeBytes);
    const dataStart = typeStart + 4;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.byteLength) {
      throw new PngError(`PNG ${type} 块截断`);
    }
    const data = bytes.subarray(dataStart, dataEnd);
    const expectedCrc = view.getUint32(dataEnd);

    const crcInput = new Uint8Array(4 + length);
    crcInput.set(typeBytes, 0);
    crcInput.set(data, 4);
    if (crc32(crcInput) !== expectedCrc) {
      throw new PngError(`PNG ${type} 块 CRC 校验失败`);
    }

    position = dataEnd + 4;

    switch (type) {
      case "IHDR": {
        if (data.length !== 13) throw new PngError("IHDR 长度错误");
        width = view.getUint32(dataStart);
        height = view.getUint32(dataStart + 4);
        bitDepth = data[8];
        colorType = data[9];
        const compression = data[10];
        const filter = data[11];
        interlace = data[12];
        if (compression !== 0 || filter !== 0) {
          throw new PngError("不支持的 PNG 压缩/过滤方法");
        }
        break;
      }
      case "PLTE":
        palette = data.slice();
        break;
      case "tRNS":
        transparency = data.slice();
        break;
      case "IDAT":
        idatChunks.push(data.slice());
        break;
      case "IEND":
        sawEnd = true;
        break;
      default:
        break;
    }

    if (sawEnd) break;
  }

  if (!sawEnd) throw new PngError("PNG 缺少 IEND");
  if (width <= 0 || height <= 0) throw new PngError("PNG 尺寸非法");
  if (bitDepth !== 8) throw new PngError(`不支持 ${bitDepth} 位色深`);
  if (interlace !== 0) throw new PngError("不支持隔行 PNG");

  const channels = CHANNELS[colorType];
  if (channels === undefined) throw new PngError(`不支持的颜色类型 ${colorType}`);
  if (colorType === 3 && !palette) throw new PngError("调色板 PNG 缺少 PLTE");

  const compressedLength = idatChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const compressed = new Uint8Array(compressedLength);
  let offset = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }

  const stride = width * channels;
  const expected = height * (stride + 1);
  const raw = inflateZlib(compressed, expected);
  if (raw.length < expected) {
    throw new PngError(`PNG 像素数据不足：${raw.length} / ${expected}`);
  }

  unfilter(raw, width, height, channels);

  const pixels = new Uint8ClampedArray(width * height * 4);
  let input = 0;
  let output = 0;

  for (let y = 0; y < height; y += 1) {
    input += 1; // filter 字节
    for (let x = 0; x < width; x += 1) {
      switch (colorType) {
        case 0: {
          const gray = raw[input++];
          pixels[output++] = gray;
          pixels[output++] = gray;
          pixels[output++] = gray;
          pixels[output++] = 255;
          break;
        }
        case 2: {
          pixels[output++] = raw[input++];
          pixels[output++] = raw[input++];
          pixels[output++] = raw[input++];
          pixels[output++] = 255;
          break;
        }
        case 3: {
          const index = raw[input++];
          const base = index * 3;
          pixels[output++] = palette![base];
          pixels[output++] = palette![base + 1];
          pixels[output++] = palette![base + 2];
          pixels[output++] =
            transparency && index < transparency.length ? transparency[index] : 255;
          break;
        }
        case 4: {
          const gray = raw[input++];
          pixels[output++] = gray;
          pixels[output++] = gray;
          pixels[output++] = gray;
          pixels[output++] = raw[input++];
          break;
        }
        case 6: {
          pixels[output++] = raw[input++];
          pixels[output++] = raw[input++];
          pixels[output++] = raw[input++];
          pixels[output++] = raw[input++];
          break;
        }
      }
    }
  }

  return { width, height, pixels };
}

/**
 * PNG 的 IDAT 是 zlib 包装（2 字节头 + deflate + 4 字节 Adler-32），
 * 而 `inflateRaw` 只吃裸 deflate，这里把包装剥掉并校验 Adler-32。
 */
function inflateZlib(compressed: Uint8Array, expectedSize: number): Uint8Array {
  if (compressed.length < 6) throw new PngError("zlib 数据过短");

  const cmf = compressed[0];
  const flg = compressed[1];
  if ((cmf & 0x0f) !== 8) throw new PngError("不是 deflate 压缩方法");
  if ((flg & 0x20) !== 0) throw new PngError("不支持 zlib 预置字典");

  const bodyStart = 2;
  const bodyEnd = compressed.length - 4;
  if (bodyEnd <= bodyStart) throw new PngError("zlib 数据过短");

  const data = inflateRaw(compressed.subarray(bodyStart, bodyEnd), expectedSize);

  const view = new DataView(
    compressed.buffer,
    compressed.byteOffset + bodyEnd,
    4,
  );
  const expected = view.getUint32(0);
  if (adler32(data) !== expected) {
    throw new PngError("zlib Adler-32 校验失败");
  }
  return data;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** 原地反过滤：filter 0–4，`bytes` 以 filter 字节开头，每行 stride + 1 字节。 */
function unfilter(
  bytes: Uint8Array,
  width: number,
  height: number,
  channels: number,
): void {
  const stride = width * channels;
  const bpp = channels;

  for (let y = 0; y < height; y += 1) {
    const filter = bytes[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const previousStart = rowStart - (stride + 1);

    for (let i = 0; i < stride; i += 1) {
      const index = rowStart + i;
      const left = i >= bpp ? bytes[index - bpp] : 0;
      const up = y > 0 ? bytes[previousStart + i] : 0;
      const upLeft = y > 0 && i >= bpp ? bytes[previousStart + i - bpp] : 0;

      switch (filter) {
        case 0:
          break;
        case 1:
          bytes[index] = (bytes[index] + left) & 0xff;
          break;
        case 2:
          bytes[index] = (bytes[index] + up) & 0xff;
          break;
        case 3:
          bytes[index] = (bytes[index] + ((left + up) >>> 1)) & 0xff;
          break;
        case 4:
          bytes[index] = (bytes[index] + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new PngError(`不支持的行过滤器 ${filter}`);
      }
    }
  }
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceUp = Math.abs(estimate - up);
  const distanceUpLeft = Math.abs(estimate - upLeft);

  if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) return left;
  if (distanceUp <= distanceUpLeft) return up;
  return upLeft;
}

/**
 * 把 RGBA 像素编码成 PNG（M1 的 golden 用）。
 *
 * 为了不引入 zlib 依赖，IDAT 使用 deflate 的「stored」块：压缩率为 1，
 * 但格式完全合法，浏览器与解码器都能读。适合几百 KB 以内的截图。
 */
export function encodePng(
  width: number,
  height: number,
  pixels: Uint8ClampedArray,
): Uint8Array {
  if (pixels.length !== width * height * 4) {
    throw new RangeError("RGBA 数据长度与尺寸不符");
  }

  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  let source = 0;
  let target = 0;
  for (let y = 0; y < height; y += 1) {
    raw[target++] = 0; // filter: none
    for (let i = 0; i < stride; i += 1) {
      raw[target++] = pixels[source++];
    }
  }

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return concatBytes([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlibStored(raw)),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

function zlibStored(data: Uint8Array): Uint8Array {
  const blocks: Uint8Array[] = [];
  const header = new Uint8Array([0x78, 0x01]);
  blocks.push(header);

  let offset = 0;
  do {
    const length = Math.min(65535, data.length - offset);
    const block = new Uint8Array(5 + length);
    const final = offset + length >= data.length ? 1 : 0;
    block[0] = final;
    block[1] = length & 0xff;
    block[2] = (length >>> 8) & 0xff;
    block[3] = ~length & 0xff;
    block[4] = (~length >>> 8) & 0xff;
    block.set(data.subarray(offset, offset + length), 5);
    blocks.push(block);
    offset += length;
  } while (offset < data.length);

  const trailer = new Uint8Array(4);
  new DataView(trailer.buffer).setUint32(0, adler32(data));
  blocks.push(trailer);
  return concatBytes(blocks);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(concatBytes([typeBytes, data])));
  return chunk;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
