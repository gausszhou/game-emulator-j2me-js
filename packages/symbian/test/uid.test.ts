import { describe, expect, it } from "vitest";
import { appUid, sha1 } from "../src/uid.ts";

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

describe("sha1", () => {
  it("匹配 NIST 测试向量", () => {
    // FIPS 180-4 / RFC 3174 的经典向量。
    expect(hex(sha1(new Uint8Array(0)))).toBe("da39a3ee5e6b4b0d3255bfef95601890afd80709");
    expect(hex(sha1(new TextEncoder().encode("abc")))).toBe(
      "a9993e364706816aba3e25717850c26c9cd0d89d",
    );
    expect(hex(sha1(new TextEncoder().encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")))).toBe(
      "84983e441c3bd26ebaae4aa1f95129e5e54670f1",
    );
  });

  it("跨越多个 64 字节块时正确", () => {
    // 100 万个 'a'：一次跑完，同时覆盖多块拼接与长度编码。
    const million = new Uint8Array(1_000_000).fill(0x61);
    expect(hex(sha1(million))).toBe("34aa973cd4c4daa4f61eeb2bdbad27316534016f");
  });

  it("长度落在 padding 边界上（55 / 56 / 63 / 64 / 65 字节）", () => {
    // 55 字节恰好填满「数据 + 0x80」；56 字节起需要多补一整块。
    // 这几个长度最容易写错长度编码，逐个确认结果稳定且互不相同。
    const digests = [55, 56, 63, 64, 65].map((length) =>
      hex(sha1(new Uint8Array(length).fill(0x62))),
    );
    expect(digests.every((digest) => digest.length === 40)).toBe(true);
    expect(new Set(digests).size).toBe(digests.length);
    // 重复调用必须一致（无隐藏状态）。
    expect(hex(sha1(new Uint8Array(55).fill(0x62)))).toBe(digests[0]);
  });
});

describe("appUid", () => {
  it("返回 16 位十六进制，且同一内容稳定", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    expect(appUid(bytes)).toBe(appUid(bytes.slice()));
    expect(appUid(bytes)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("不同内容得到不同 uid", () => {
    expect(appUid(new Uint8Array([1, 2, 3]))).not.toBe(appUid(new Uint8Array([1, 2, 4])));
  });

  it("空文件拒绝生成 uid", () => {
    expect(() => appUid(new Uint8Array(0))).toThrow("无法为空文件生成应用 uid");
  });
});
