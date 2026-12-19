import { describe, expect, it } from "vitest";
import {
  resolveProxyConfig,
  validateProxyUrl,
} from "../src/emulator/network/index.ts";
import {
  isBlockedNetworkHost,
  normalizeOrigin,
} from "../src/emulator/network/index.ts";

describe("代理地址解析", () => {
  it("校验 http/https 绝对地址并拒绝内嵌凭据", () => {
    expect(validateProxyUrl("")).toEqual({ ok: true });
    expect(validateProxyUrl("https://proxy.example.com/__proxy")).toEqual({
      ok: true,
      url: "https://proxy.example.com/__proxy",
    });
    expect(validateProxyUrl("ftp://proxy.example.com/").ok).toBe(false);
    expect(validateProxyUrl("not a url").ok).toBe(false);
    expect(validateProxyUrl("https://user:pass@proxy.example.com/").ok).toBe(false);
  });

  it("优先级：URL 参数 > 构建时默认", () => {
    expect(
      resolveProxyConfig({
        search: "?netProxy=https%3A%2F%2Fquery.example%2Fproxy",
        builtin: "https://builtin.example/proxy",
      }),
    ).toMatchObject({ kind: "configured", source: "query" });
    expect(resolveProxyConfig({ search: "", builtin: "https://builtin.example/proxy" })).toEqual({
      kind: "configured",
      url: "https://builtin.example/proxy",
      source: "builtin",
    });
    expect(resolveProxyConfig({ search: "", builtin: "" })).toEqual({ kind: "none" });
  });

  it("URL 参数显式为空表示本次直连；非法配置返回 invalid 且不回退", () => {
    expect(
      resolveProxyConfig({ search: "?netProxy=", builtin: "https://builtin.example/proxy" }),
    ).toEqual({ kind: "none" });
    expect(resolveProxyConfig({ search: "?netProxy=not-a-url", builtin: "" })).toMatchObject({
      kind: "invalid",
      source: "query",
    });
    expect(
      resolveProxyConfig({ search: "", builtin: "https://user:pass@proxy.example/" }),
    ).toMatchObject({ kind: "invalid", source: "builtin" });
  });
});

describe("目标 URL 与私网策略", () => {
  it("归一 origin 并去掉默认端口", () => {
    expect(normalizeOrigin("http://Example.test:80/a?b=1")).toBe("http://example.test");
    expect(normalizeOrigin("https://example.test:443")).toBe("https://example.test");
    expect(normalizeOrigin("ftp://example.test/")).toBeUndefined();
  });

  it("识别回环、私网、链路本地与 IPv4-mapped IPv6", () => {
    for (const host of [
      "localhost",
      "a.localhost",
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.1.1",
      "0.0.0.0",
      "[::1]",
      "::1",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "febf::1",
      "::ffff:7f00:1",
    ]) {
      expect(isBlockedNetworkHost(host), host).toBe(true);
    }
    for (const host of ["example.com", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "2001:db8::1"]) {
      expect(isBlockedNetworkHost(host), host).toBe(false);
    }
  });
});
