/**
 * 网关的目标策略：主机/Origin 归一、目标白名单与回环/私网地址检查。
 *
 * 白名单只做精确匹配（host + port + tls），不支持通配符；DNS 在建立连接前解析一次，
 * 连接直接使用已校验的 IP，避免解析后再由系统重新解析。`allowPrivate` 只应由部署方
 * 在明确需要时打开。
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { GatewayError } from "./errors.ts";

export interface TargetSpec {
  readonly host: string;
  readonly port: number;
  readonly tls: boolean;
}

export interface ResolvedTargetAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** 把 Origin 归一为 `scheme://host[:port]`；非 http/https 返回 undefined。 */
export function normalizeOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/** 归一目标主机：小写、去方括号 IPv6 与末尾点；非法主机名返回 undefined。 */
export function normalizeTargetHost(value: string): string | undefined {
  let host = value.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.length === 0 || host.length > 253) return undefined;
  if (isIP(host) !== 0) return host;
  if (!/^[a-z0-9.-]+$/.test(host)) return undefined;
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return undefined;
  const labels = host.split(".");
  if (
    labels.some(
      (label) =>
        label.length === 0 ||
        label.length > 63 ||
        label.startsWith("-") ||
        label.endsWith("-"),
    )
  ) {
    return undefined;
  }
  return host;
}

function ipv4Bytes(address: string): number[] | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const value = Number(part);
    if (value > 255) return undefined;
    bytes.push(value);
  }
  return bytes;
}

function parseIpv6Groups(part: string, allowIpv4Tail: boolean): number[] | undefined {
  if (part === "") return [];
  const groups = part.split(":");
  const bytes: number[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index]!;
    if (allowIpv4Tail && index === groups.length - 1 && group.includes(".")) {
      const v4 = ipv4Bytes(group);
      if (!v4) return undefined;
      bytes.push(v4[0]!, v4[1]!, v4[2]!, v4[3]!);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined;
    const value = Number.parseInt(group, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  return bytes;
}

function ipv6Bytes(address: string): number[] | undefined {
  let text = address.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  if (text === "") return undefined;
  const parts = text.split("::");
  if (parts.length > 2) return undefined;
  if (parts.length === 1) {
    const bytes = parseIpv6Groups(parts[0]!, true);
    return bytes && bytes.length === 16 ? bytes : undefined;
  }
  const left = parseIpv6Groups(parts[0]!, false);
  const right = parseIpv6Groups(parts[1]!, true);
  if (!left || !right) return undefined;
  const total = left.length + right.length;
  if (total > 16) return undefined;
  return [...left, ...new Array<number>(16 - total).fill(0), ...right];
}

function isBlockedIpv4(bytes: readonly number[]): boolean {
  const [a, b, c] = bytes as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // 组播与保留段
  return false;
}

/** 判断 IP 字面量是否属于回环/私网/链路本地/保留段；非 IP 一律视为不安全。 */
export function isBlockedIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const bytes = ipv4Bytes(address);
    return bytes ? isBlockedIpv4(bytes) : true;
  }
  if (family !== 6) return true;
  const bytes = ipv6Bytes(address);
  if (!bytes) return true;
  // IPv4-compatible（含 :: 与 ::1）与 IPv4-mapped ::ffff:0:0/96
  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    if (bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && bytes[15]! <= 1) return true;
    return isBlockedIpv4(bytes.slice(12));
  }
  if (
    bytes[10] === 0xff &&
    bytes[11] === 0xff &&
    bytes.slice(0, 10).every((byte) => byte === 0)
  ) {
    return isBlockedIpv4(bytes.slice(12));
  }
  // NAT64 64:ff9b::/96：检查内嵌 IPv4
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((byte) => byte === 0)
  ) {
    return isBlockedIpv4(bytes.slice(12));
  }
  if ((bytes[0]! & 0xfe) === 0xfc) return true; // fc00::/7 唯一本地
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true; // fe80::/10 链路本地
  if (bytes[0] === 0xff) return true; // 组播
  return false;
}

export function targetKey(host: string, port: number, tls: boolean): string {
  return JSON.stringify([tls, host, port]);
}

export function isTargetAllowed(
  targets: readonly TargetSpec[],
  host: string,
  port: number,
  tls: boolean,
): TargetSpec | undefined {
  return targets.find(
    (target) => target.host === host && target.port === port && target.tls === tls,
  );
}

/**
 * 解析目标地址并按策略检查。优先 IPv4；返回的地址已通过私网检查，调用方应直接连接它，
 * 不要再次让系统解析主机名。
 */
export async function resolveTargetAddresses(
  host: string,
  allowPrivate: boolean,
): Promise<ResolvedTargetAddress[]> {
  const literal = isIP(host);
  let resolved: ResolvedTargetAddress[];
  if (literal === 4 || literal === 6) {
    resolved = [{ address: host, family: literal }];
  } else {
    try {
      const results = await lookup(host, { all: true, verbatim: true });
      resolved = results
        .filter((result) => result.family === 4 || result.family === 6)
        .map((result) => ({
          address: result.address,
          family: result.family as 4 | 6,
        }));
    } catch {
      throw new GatewayError("network", `无法解析目标主机：${host}`);
    }
  }
  if (resolved.length === 0) {
    throw new GatewayError("network", `目标主机没有可用地址：${host}`);
  }
  if (!allowPrivate) {
    for (const result of resolved) {
      if (isBlockedIp(result.address)) {
        throw new GatewayError("denied", `目标位于回环或私有网段：${host}`);
      }
    }
  }
  // 常见游戏服务器仍是 IPv4 为主；避免 IPv6 不可达时连到第一个地址。
  return [...resolved].sort(
    (left, right) => (left.family === 4 ? 0 : 1) - (right.family === 4 ? 0 : 1),
  );
}
