import { describe, expect, it } from "vitest";
import { Jar, ZipFormatError } from "../src/index.ts";
import { buildZip, textBytes } from "./helpers/zip.ts";

function makeJar(): Jar {
  return new Jar(
    buildZip([
      { name: "a.txt", data: textBytes("hello"), method: 0 },
      { name: "dir/b.bin", data: textBytes("deflated content"), method: 8 },
    ]),
  );
}

describe("Jar（ZIP 解析）", () => {
  it("列出条目并按名称排序", () => {
    const jar = makeJar();
    expect(jar.entryNames).toEqual(["a.txt", "dir/b.bin"]);
    expect(jar.has("dir/b.bin")).toBe(true);
    expect(jar.has("missing")).toBe(false);
  });

  it("读取 stored 与 deflate 条目", () => {
    const jar = makeJar();
    expect(jar.readText("a.txt")).toBe("hello");
    expect(jar.readText("dir/b.bin")).toBe("deflated content");
  });

  it("listEntries 给出压缩前后大小", () => {
    const jar = makeJar();
    const entries = jar.listEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0].name).toBe("a.txt");
    expect(entries[0].uncompressedSize).toBe(5);
    expect(entries[1].uncompressedSize).toBe("deflated content".length);
  });

  it("构造时不解析，读取坏数据时才报错", () => {
    const broken = new Jar(new Uint8Array([1, 2, 3, 4]));
    expect(broken.size).toBe(4);
    expect(() => broken.entryNames).toThrow(ZipFormatError);
  });

  it("缺失条目报错", () => {
    const jar = makeJar();
    expect(() => jar.read("missing")).toThrow(ZipFormatError);
  });

  it("CRC 不符时报错", () => {
    const bytes = buildZip([{ name: "x.txt", data: textBytes("hello"), method: 0 }]);
    const marker = new TextEncoder().encode("hello");
    const index = bytes.findIndex((_, i) =>
      marker.every((byte, offset) => bytes[i + offset] === byte),
    );
    expect(index).toBeGreaterThan(0);

    bytes[index] ^= 0xff;
    const jar = new Jar(bytes);
    expect(() => jar.read("x.txt")).toThrow(ZipFormatError);
  });
});
