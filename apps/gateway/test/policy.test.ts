import { describe, expect, it } from "vitest";
import {
  isBlockedIp,
  isTargetAllowed,
  normalizeOrigin,
  normalizeTargetHost,
  resolveTargetAddresses,
  targetKey,
} from "../src/policy.ts";

describe("网关目标策略", () => {
  it("归一 Origin，拒绝非 http/https", () => {
    expect(normalizeOrigin("http://LOCALHOST:1648")).toBe("http://localhost:1648");
    expect(normalizeOrigin("https://emulator.example/")).toBe("https://emulator.example");
    expect(normalizeOrigin("null")).toBeUndefined();
    expect(normalizeOrigin("ftp://example.com")).toBeUndefined();
    expect(normalizeOrigin("not a url")).toBeUndefined();
  });

  it("归一目标主机，拒绝路径/空白/非法标签", () => {
    expect(normalizeTargetHost("Game.Example.COM.")).toBe("game.example.com");
    expect(normalizeTargetHost("[::1]")).toBe("::1");
    expect(normalizeTargetHost("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeTargetHost("")).toBeUndefined();
    expect(normalizeTargetHost("http://example.com")).toBeUndefined();
    expect(normalizeTargetHost("example.com/path")).toBeUndefined();
    expect(normalizeTargetHost("-bad.example.com")).toBeUndefined();
    expect(normalizeTargetHost("example..com")).toBeUndefined();
  });

  it("识别回环/私网/链路本地/保留地址", () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.1",
      "100.64.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.168.1.1",
      "198.18.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::7f00:1",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "febf::1",
      "ff02::1",
      "not-an-ip",
    ]) {
      expect(isBlockedIp(address), address).toBe(true);
    }
    for (const address of [
      "8.8.8.8",
      "172.32.0.1",
      "192.169.0.1",
      "100.128.0.1",
      "::ffff:8.8.8.8",
      "64:ff9b::808:808",
      "2001:db8::1",
    ]) {
      expect(isBlockedIp(address), address).toBe(false);
    }
  });

  it("目标白名单精确匹配 host + port + tls", () => {
    const targets = [
      { host: "game.example.com", port: 12345, tls: false },
      { host: "secure.example.com", port: 443, tls: true },
    ];
    expect(isTargetAllowed(targets, "game.example.com", 12345, false)).toEqual(targets[0]);
    expect(isTargetAllowed(targets, "game.example.com", 12345, true)).toBeUndefined();
    expect(isTargetAllowed(targets, "game.example.com", 12346, false)).toBeUndefined();
    expect(isTargetAllowed(targets, "secure.example.com", 443, true)).toEqual(targets[1]);
    expect(targetKey("game.example.com", 12345, false)).not.toBe(
      targetKey("game.example.com", 12345, true),
    );
  });

  it("解析目标地址并在 allowPrivate=false 时拒绝私网字面量", async () => {
    await expect(resolveTargetAddresses("127.0.0.1", false)).rejects.toMatchObject({
      code: "denied",
    });
    await expect(resolveTargetAddresses("127.0.0.1", true)).resolves.toEqual([
      { address: "127.0.0.1", family: 4 },
    ]);
  });
});
