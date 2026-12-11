import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { inflateRaw } from "../src/index.ts";

function roundTrip(data: Uint8Array): void {
  const compressed = new Uint8Array(deflateRawSync(data));
  const restored = inflateRaw(compressed, data.length);
  expect(restored).toEqual(data);
}

function pseudoRandom(length: number): Uint8Array {
  const data = new Uint8Array(length);
  let state = 0x12345678;
  for (let i = 0; i < length; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    data[i] = state & 0xff;
  }
  return data;
}

describe("inflateRaw", () => {
  it("解压空数据", () => {
    roundTrip(new Uint8Array(0));
  });

  it("解压短字符串", () => {
    roundTrip(new TextEncoder().encode("hello, j2me"));
  });

  it("解压高重复数据（动态 Huffman 与长匹配）", () => {
    const data = new Uint8Array(100_000);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = i % 7;
    }
    roundTrip(data);
  });

  it("解压不可压缩的随机数据（stored 块）", () => {
    roundTrip(pseudoRandom(32 * 1024));
  });

  it("中文 UTF-8 文本", () => {
    roundTrip(new TextEncoder().encode("彩虹城堡：七彩宝石篇"));
  });
});
