/**
 * 网关配置：JSON 文件 + 少量环境变量覆盖。
 *
 * 白名单、Origin 与 TLS CA 都是部署配置，不写进仓库默认值；本文件只提供示例默认值。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  normalizeOrigin,
  normalizeTargetHost,
  targetKey,
  type TargetSpec,
} from "./policy.ts";

export interface GatewayListenConfig {
  readonly host: string;
  readonly port: number;
}

export interface GatewayLimits {
  readonly maxConnections: number;
  readonly maxConnectionsPerOrigin: number;
  readonly maxFrameBytes: number;
  readonly maxBufferedBytes: number;
  readonly connectTimeoutMs: number;
  readonly handshakeTimeoutMs: number;
  /** 0 表示不启用数据空闲超时。 */
  readonly idleTimeoutMs: number;
  /** 0 表示不发送 WebSocket ping。 */
  readonly pingIntervalMs: number;
}

export interface GatewayConfig {
  readonly listen: GatewayListenConfig;
  readonly path: string;
  readonly allowedOrigins: readonly string[];
  readonly targets: readonly TargetSpec[];
  readonly allowPrivate: boolean;
  readonly authToken: string | undefined;
  readonly limits: GatewayLimits;
  /** 上游 TLS 的可选自定义 CA（PEM）；未设置时使用 Node 默认信任库。 */
  readonly caPem: string | undefined;
}

export const DEFAULT_GATEWAY_LIMITS: GatewayLimits = Object.freeze({
  maxConnections: 32,
  maxConnectionsPerOrigin: 8,
  maxFrameBytes: 256 * 1024,
  maxBufferedBytes: 2 * 1024 * 1024,
  connectTimeoutMs: 10_000,
  handshakeTimeoutMs: 10_000,
  idleTimeoutMs: 0,
  pingIntervalMs: 30_000,
});

export const DEFAULT_GATEWAY_LISTEN: GatewayListenConfig = Object.freeze({
  host: "127.0.0.1",
  port: 1649,
});

export const DEFAULT_GATEWAY_PATH = "/__socket";

export interface ParseGatewayConfigOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** `upstreamTls.caFile` 相对路径的解析基准。 */
  readonly baseDir?: string;
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${what} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, what: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${what} 必须是字符串`);
  return value;
}

function positiveInteger(value: unknown, what: string, minimum = 1): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new Error(`${what} 必须是 >= ${minimum} 的整数`);
  }
  return value;
}

function parseLimits(raw: unknown): GatewayLimits {
  if (raw === undefined) return DEFAULT_GATEWAY_LIMITS;
  const value = asRecord(raw, "limits");
  const pick = (key: keyof GatewayLimits): number => {
    const candidate = value[key];
    if (candidate === undefined) return DEFAULT_GATEWAY_LIMITS[key];
    return positiveInteger(candidate, `limits.${key}`, key === "idleTimeoutMs" || key === "pingIntervalMs" ? 0 : 1);
  };
  return {
    maxConnections: pick("maxConnections"),
    maxConnectionsPerOrigin: pick("maxConnectionsPerOrigin"),
    maxFrameBytes: pick("maxFrameBytes"),
    maxBufferedBytes: pick("maxBufferedBytes"),
    connectTimeoutMs: pick("connectTimeoutMs"),
    handshakeTimeoutMs: pick("handshakeTimeoutMs"),
    idleTimeoutMs: pick("idleTimeoutMs"),
    pingIntervalMs: pick("pingIntervalMs"),
  };
}

function parseListen(raw: unknown): GatewayListenConfig {
  if (raw === undefined) return DEFAULT_GATEWAY_LISTEN;
  const value = asRecord(raw, "listen");
  const host = optionalString(value.host, "listen.host") ?? DEFAULT_GATEWAY_LISTEN.host;
  if (host.trim() === "") throw new Error("listen.host 不能为空");
  const port =
    value.port === undefined
      ? DEFAULT_GATEWAY_LISTEN.port
      : positiveInteger(value.port, "listen.port", 0);
  if (port > 65535) throw new Error("listen.port 不能大于 65535");
  return { host, port };
}

function parseOrigins(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("allowedOrigins 必须是非空数组");
  }
  const origins: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") throw new Error("allowedOrigins 的元素必须是字符串");
    const origin = normalizeOrigin(item);
    if (!origin) throw new Error(`allowedOrigins 含非法 Origin：${item}`);
    if (seen.has(origin)) continue;
    seen.add(origin);
    origins.push(origin);
  }
  return origins;
}

function parseTargets(raw: unknown): TargetSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("targets 必须是非空数组");
  }
  const targets: TargetSpec[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const value = asRecord(item, "targets[]");
    if (typeof value.host !== "string") throw new Error("targets[].host 必须是字符串");
    const host = normalizeTargetHost(value.host);
    if (!host) throw new Error(`targets[].host 非法：${value.host}`);
    const port = positiveInteger(value.port, `targets[${host}].port`);
    if (port > 65535) throw new Error(`targets[${host}].port 不能大于 65535`);
    if (value.tls !== undefined && typeof value.tls !== "boolean") {
      throw new Error(`targets[${host}].tls 必须是布尔值`);
    }
    const tls = value.tls ?? false;
    const key = targetKey(host, port, tls);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ host, port, tls });
  }
  return targets;
}

function parseTls(raw: unknown, baseDir: string): string | undefined {
  if (raw === undefined) return undefined;
  const value = asRecord(raw, "upstreamTls");
  const inline = optionalString(value.ca, "upstreamTls.ca");
  const caFile = optionalString(value.caFile, "upstreamTls.caFile");
  if (inline !== undefined && caFile !== undefined) {
    throw new Error("upstreamTls.ca 与 upstreamTls.caFile 只能提供一个");
  }
  if (inline !== undefined) return inline;
  if (caFile === undefined) return undefined;
  const path = resolve(baseDir, caFile);
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`无法读取 upstreamTls.caFile（${path}）：${message}`);
  }
}

export function parseGatewayConfig(
  raw: unknown,
  options: ParseGatewayConfigOptions = {},
): GatewayConfig {
  const value = asRecord(raw, "配置");
  const listen = parseListen(value.listen);
  const path = optionalString(value.path, "path") ?? DEFAULT_GATEWAY_PATH;
  if (!path.startsWith("/") || path.includes("?") || path.includes("#")) {
    throw new Error("path 必须是以 / 开头且不含查询串/片段的路径");
  }
  const allowedOrigins = parseOrigins(value.allowedOrigins);
  const targets = parseTargets(value.targets);
  if (value.allowPrivate !== undefined && typeof value.allowPrivate !== "boolean") {
    throw new Error("allowPrivate 必须是布尔值");
  }
  const allowPrivate = value.allowPrivate ?? false;
  const envToken = options.env?.GATEWAY_TOKEN;
  const configToken = optionalString(value.authToken, "authToken");
  const token = envToken && envToken !== "" ? envToken : configToken;
  const limits = parseLimits(value.limits);
  const caPem = parseTls(value.upstreamTls, options.baseDir ?? process.cwd());
  return {
    listen,
    path,
    allowedOrigins,
    targets,
    allowPrivate,
    authToken: token && token !== "" ? token : undefined,
    limits,
    caPem,
  };
}

export function loadGatewayConfig(
  filePath: string,
  options: Omit<ParseGatewayConfigOptions, "baseDir"> = {},
): GatewayConfig {
  const absolute = resolve(filePath);
  const text = readFileSync(absolute, "utf8");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`配置文件不是有效 JSON（${absolute}）：${message}`);
  }
  return parseGatewayConfig(raw, { ...options, baseDir: dirname(absolute) });
}
