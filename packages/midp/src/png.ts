import { crc32, inflateRaw } from "@gausszhou/j2me-cldc";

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
  if (![1, 2, 4, 8, 16].includes(bitDepth)) {
    throw new PngError(`不支持的位深：${bitDepth}`);
  }
  if (colorType === 3 && bitDepth === 16) throw new PngError("调色板 PNG 不支持 16 位");
  if (colorType !== 0 && colorType !== 3 && bitDepth < 8) {
    throw new PngError(`位深 ${bitDepth} 只用于灰度或调色板 PNG`);
  }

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

  // 一行的字节数按位深向上取整；16 位每样本占 2 字节。
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const pixels = new Uint8ClampedArray(width * height * 4);

  if (interlace === 0) {
    const expected = height * (stride + 1);
    const raw = inflateZlib(compressed, expected);
    if (raw.length < expected) {
      throw new PngError(`PNG 像素数据不足：${raw.length} / ${expected}`);
    }
    unfilter(raw, width, stride, height, channels, bitDepth);
    readImage(raw, 1, width, height, stride, 0, 0, 1, 1);
  } else {
    // Adam7：7 个子图，每个子图独立过滤后再铺回原位置。
    const passes = [
      [0, 0, 8, 8],
      [4, 0, 8, 8],
      [0, 4, 4, 8],
      [2, 0, 4, 4],
      [0, 2, 2, 4],
      [1, 0, 2, 2],
      [0, 1, 1, 2],
    ] as const;
    let offset = 0;
    for (const [startX, startY, stepX, stepY] of passes) {
      const passWidth = Math.ceil((width - startX) / stepX);
      const passHeight = Math.ceil((height - startY) / stepY);
      if (passWidth <= 0 || passHeight <= 0) continue;
      const passStride = Math.ceil((passWidth * bitsPerPixel) / 8);
      const passExpected = passHeight * (passStride + 1);
      const slice = compressed;
      // Adam7 的每趟数据都在同一 zlib 流里，需要按顺序解出各自的片段。
      const raw = inflateZlib(slice, offset + passExpected);
      const pass = raw.subarray(offset, offset + passExpected);
      unfilter(pass, passWidth, passStride, passHeight, channels, bitDepth);
      readImage(pass, 1, passWidth, passHeight, passStride, startX, startY, stepX, stepY);
      offset += passExpected;
    }
  }

  /**
   * 把（已反过滤的）像素数据写进 RGBA 画布。
   * `stepX/stepY` 用于 Adam7 把子图铺回原图位置。
   */
  function readImage(
    raw: Uint8Array,
    rowStart: number,
    readWidth: number,
    readHeight: number,
    rowStride: number,
    startX: number,
    startY: number,
    stepX: number,
    stepY: number,
  ): void {
    const sampleSize = bitDepth / 8;
    // 16 位样本只取高字节，等价于除以 257 的近似（PNG 规范允许直接截断高位）。
    const sampleAt = (row: number, index: number): number => {
      if (bitDepth === 16) return raw[row * (rowStride + 1) + 1 + index * 2] ?? 0;
      if (bitDepth === 8) return raw[row * (rowStride + 1) + 1 + index] ?? 0;
      // <8 位：按位打包，MSB 在前。
      const bitOffset = index * bitDepth;
      const byte = raw[row * (rowStride + 1) + 1 + Math.floor(bitOffset / 8)] ?? 0;
      const shift = 8 - bitDepth - (bitOffset % 8);
      const mask = (1 << bitDepth) - 1;
      return (byte >> shift) & mask;
    };
    // <8 位灰度要缩放到 0–255。
    const grayScale = bitDepth < 8 ? 255 / ((1 << bitDepth) - 1) : 1;

    for (let row = 0; row < readHeight; row += 1) {
      const y = startY + row * stepY;
      if (y >= height) continue;
      for (let column = 0; column < readWidth; column += 1) {
        const x = startX + column * stepX;
        if (x >= width) continue;
        const target = (y * width + x) * 4;
        const base = column * channels;
        switch (colorType) {
          case 0: {
            const gray = Math.round(sampleAt(row, base) * grayScale);
            pixels[target] = gray;
            pixels[target + 1] = gray;
            pixels[target + 2] = gray;
            pixels[target + 3] = 255;
            break;
          }
          case 2: {
            pixels[target] = sampleAt(row, base);
            pixels[target + 1] = sampleAt(row, base + 1);
            pixels[target + 2] = sampleAt(row, base + 2);
            pixels[target + 3] = 255;
            break;
          }
          case 3: {
            const index = sampleAt(row, base);
            const entry = index * 3;
            pixels[target] = palette![entry] ?? 0;
            pixels[target + 1] = palette![entry + 1] ?? 0;
            pixels[target + 2] = palette![entry + 2] ?? 0;
            pixels[target + 3] =
              transparency && index < transparency.length ? transparency[index] : 255;
            break;
          }
          case 4: {
            const gray = Math.round(sampleAt(row, base) * grayScale);
            pixels[target] = gray;
            pixels[target + 1] = gray;
            pixels[target + 2] = gray;
            pixels[target + 3] = sampleAt(row, base + 1);
            break;
          }
          case 6: {
            pixels[target] = sampleAt(row, base);
            pixels[target + 1] = sampleAt(row, base + 1);
            pixels[target + 2] = sampleAt(row, base + 2);
            pixels[target + 3] = sampleAt(row, base + 3);
            break;
          }
        }
      }
    }
    void rowStart;
    void sampleSize;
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
  _width: number,
  stride: number,
  height: number,
  channels: number,
  bitDepth = 8,
): void {
  // bpp 是「一个像素占多少字节」，过滤按它做左邻参考；不足 1 字节时取 1。
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));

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
