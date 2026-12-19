import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GATEWAY_LIMITS,
  DEFAULT_GATEWAY_LISTEN,
  DEFAULT_GATEWAY_PATH,
  loadGatewayConfig,
  parseGatewayConfig,
} from "../src/config.ts";

const minimal = {
  allowedOrigins: ["http://localhost:1648"],
  targets: [{ host: "Game.Example.com", port: 12345, tls: false }],
};

describe("网关配置", () => {
  it("解析最小配置并填充默认值", () => {
    const config = parseGatewayConfig(minimal, { env: {} });
    expect(config.listen).toEqual(DEFAULT_GATEWAY_LISTEN);
    expect(config.path).toBe(DEFAULT_GATEWAY_PATH);
    expect(config.allowedOrigins).toEqual(["http://localhost:1648"]);
    expect(config.targets).toEqual([
      { host: "game.example.com", port: 12345, tls: false },
    ]);
    expect(config.allowPrivate).toBe(false);
    expect(config.authToken).toBeUndefined();
    expect(config.limits).toEqual(DEFAULT_GATEWAY_LIMITS);
  });

  it("去重并归一 Origin/目标，支持 GATEWAY_TOKEN 覆盖", () => {
    const config = parseGatewayConfig(
      {
        path: "/tcp",
        allowedOrigins: ["http://localhost:1648", "http://localhost:1648", "https://emulator.example/"],
        targets: [
          { host: "game.example.com", port: 1 },
          { host: "GAME.example.com", port: 1 },
          { host: "secure.example.com", port: 443, tls: true },
        ],
        allowPrivate: true,
        authToken: "from-file",
        limits: { maxConnections: 2, idleTimeoutMs: 0 },
      },
      { env: { GATEWAY_TOKEN: "from-env" } },
    );
    expect(config.path).toBe("/tcp");
    expect(config.allowedOrigins).toEqual(["http://localhost:1648", "https://emulator.example"]);
    expect(config.targets).toHaveLength(2);
    expect(config.targets[0]).toEqual({ host: "game.example.com", port: 1, tls: false });
    expect(config.allowPrivate).toBe(true);
    expect(config.authToken).toBe("from-env");
    expect(config.limits.maxConnections).toBe(2);
    expect(config.limits.idleTimeoutMs).toBe(0);
  });

  it("拒绝空白名单、非法目标与非法路径", () => {
    expect(() => parseGatewayConfig({ ...minimal, allowedOrigins: [] }, { env: {} })).toThrow(
      /allowedOrigins/,
    );
    expect(() => parseGatewayConfig({ ...minimal, targets: [] }, { env: {} })).toThrow(/targets/);
    expect(() =>
      parseGatewayConfig(
        { ...minimal, targets: [{ host: "bad/path", port: 1 }] },
        { env: {} },
      ),
    ).toThrow(/targets/);
    expect(() =>
      parseGatewayConfig(
        { ...minimal, targets: [{ host: "game.example.com", port: 70000 }] },
        { env: {} },
      ),
    ).toThrow(/port/);
    expect(() => parseGatewayConfig({ ...minimal, path: "tcp" }, { env: {} })).toThrow(/path/);
    expect(() =>
      parseGatewayConfig(
        { ...minimal, allowPrivate: "yes" },
        { env: {} },
      ),
    ).toThrow(/allowPrivate/);
  });

  it("支持内联 CA 与相对配置目录的 caFile", () => {
    const inline = parseGatewayConfig(
      { ...minimal, upstreamTls: { ca: "-----BEGIN CERTIFICATE-----\n..." } },
      { env: {} },
    );
    expect(inline.caPem).toContain("BEGIN CERTIFICATE");
    expect(() =>
      parseGatewayConfig(
        { ...minimal, upstreamTls: { ca: "x", caFile: "y" } },
        { env: {} },
      ),
    ).toThrow(/只能提供一个/);

    const directory = mkdtempSync(join(tmpdir(), "j2me-gateway-"));
    try {
      writeFileSync(join(directory, "ca.pem"), "TEST-CA");
      writeFileSync(
        join(directory, "gateway.json"),
        JSON.stringify({ ...minimal, upstreamTls: { caFile: "ca.pem" } }),
      );
      expect(loadGatewayConfig(join(directory, "gateway.json"), { env: {} }).caPem).toBe("TEST-CA");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("仓库里的示例配置可解析", () => {
    const examplePath = fileURLToPath(new URL("../gateway.config.example.json", import.meta.url));
    const config = loadGatewayConfig(examplePath, {
      env: {},
    });
    expect(config.allowedOrigins.length).toBeGreaterThan(0);
    expect(config.targets.length).toBeGreaterThan(0);
    expect(config.path).toBe("/__socket");
    expect(readFileSync(examplePath, "utf8")).toContain("targets");
  });
});
