import { deflateSync } from "node:zlib";
import { crc32 } from "@gausszhou/j2me-cldc";

/** 测试用 PNG 生成器：8 位、非隔行、filter 0。 */
class Writer {
  private readonly buffer: number[] = [];

  u1(value: number): void {
    this.buffer.push(value & 0xff);
  }

  u4(value: number): void {
    this.buffer.push((value >>> 24) & 0xff);
    this.buffer.push((value >>> 16) & 0xff);
    this.buffer.push((value >>> 8) & 0xff);
    this.buffer.push(value & 0xff);
  }

  raw(bytes: Uint8Array): void {
    for (const byte of bytes) this.u1(byte);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.buffer);
  }
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = ascii(type);
  const writer = new Writer();
  writer.u4(data.length);
  writer.raw(typeBytes);
  writer.raw(data);
  writer.u4(crc32(concat([typeBytes, data])));
  return writer.finish();
}

export function buildPng(
  width: number,
  height: number,
  rgba: Uint8Array,
  colorType: 2 | 6 = 6,
): Uint8Array {
  if (rgba.length !== width * height * 4) {
    throw new Error("RGBA 数据长度错误");
  }

  const rowBytes = width * (colorType === 6 ? 4 : 3);
  const raw = new Uint8Array(height * (rowBytes + 1));

  let source = 0;
  let target = 0;
  for (let y = 0; y < height; y += 1) {
    raw[target++] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      raw[target++] = rgba[source++];
      raw[target++] = rgba[source++];
      raw[target++] = rgba[source++];
      if (colorType === 6) {
        raw[target++] = rgba[source++];
      } else {
        source += 1;
      }
    }
  }

  const ihdr = new Writer();
  ihdr.u4(width);
  ihdr.u4(height);
  ihdr.u1(8); // bit depth
  ihdr.u1(colorType);
  ihdr.u1(0); // compression
  ihdr.u1(0); // filter
  ihdr.u1(0); // interlace

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  return concat([
    signature,
    chunk("IHDR", ihdr.finish()),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}
