import { deflateRawSync } from "node:zlib";
import { crc32 } from "../../src/util/crc32.ts";

/** 测试用的最小 ZIP 写入器（store / deflate 两种方法）。 */
export interface TestZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
  readonly method?: 0 | 8;
}

class Writer {
  private readonly buffer: number[] = [];

  get length(): number {
    return this.buffer.length;
  }

  u1(value: number): void {
    this.buffer.push(value & 0xff);
  }

  u2(value: number): void {
    this.u1(value);
    this.u1(value >>> 8);
  }

  u4(value: number): void {
    this.u1(value);
    this.u1(value >>> 8);
    this.u1(value >>> 16);
    this.u1(value >>> 24);
  }

  raw(bytes: Uint8Array): void {
    for (const byte of bytes) this.u1(byte);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.buffer);
  }
}

export function textBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function buildZip(entries: readonly TestZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const method = entry.method ?? 8;
    const compressed =
      method === 8 ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const checksum = crc32(entry.data);
    const name = textBytes(entry.name);

    const local = new Writer();
    local.u4(0x04034b50);
    local.u2(20); // version needed
    local.u2(0); // flags
    local.u2(method);
    local.u2(0); // time
    local.u2(0); // date
    local.u4(checksum);
    local.u4(compressed.length);
    local.u4(entry.data.length);
    local.u2(name.length);
    local.u2(0); // extra
    local.raw(name);
    local.raw(compressed);

    const central = new Writer();
    central.u4(0x02014b50);
    central.u2(20); // version made by
    central.u2(20); // version needed
    central.u2(0); // flags
    central.u2(method);
    central.u2(0); // time
    central.u2(0); // date
    central.u4(checksum);
    central.u4(compressed.length);
    central.u4(entry.data.length);
    central.u2(name.length);
    central.u2(0); // extra
    central.u2(0); // comment
    central.u2(0); // disk
    central.u2(0); // internal attrs
    central.u4(0); // external attrs
    central.u4(offset);
    central.raw(name);

    const localBytes = local.finish();
    localParts.push(localBytes);
    centralParts.push(central.finish());
    offset += localBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);

  const eocd = new Writer();
  eocd.u4(0x06054b50);
  eocd.u2(0);
  eocd.u2(0);
  eocd.u2(entries.length);
  eocd.u2(entries.length);
  eocd.u4(centralSize);
  eocd.u4(offset);
  eocd.u2(0);

  const total =
    offset + centralSize + eocd.length;
  const result = new Uint8Array(total);
  let position = 0;
  for (const part of localParts) {
    result.set(part, position);
    position += part.length;
  }
  for (const part of centralParts) {
    result.set(part, position);
    position += part.length;
  }
  result.set(eocd.finish(), position);
  return result;
}
