/**
 * `j2me-socket.v1` 协议的消息形状与解析。
 *
 * WebSocket 连接建立后，客户端先发送一条 JSON 文本 `connect`；网关回 `connected` 或
 * `error`。连接成功后双向只传二进制字节帧，文本帧仅用于网关的控制消息（closed/error）。
 */

import type { GatewayErrorCode } from "./errors.ts";
import { normalizeTargetHost } from "./policy.ts";

export const SOCKET_SUBPROTOCOL = "j2me-socket.v1";
export const MAX_HANDSHAKE_BYTES = 4096;

export interface ConnectRequest {
  readonly type: "connect";
  readonly host: string;
  readonly port: number;
  readonly tls: boolean;
  readonly token?: string;
}

export interface ConnectedMessage {
  readonly type: "connected";
  readonly host: string;
  readonly port: number;
  readonly tls: boolean;
}

export interface ErrorMessage {
  readonly type: "error";
  readonly code: GatewayErrorCode;
  readonly message: string;
}

export interface ClosedMessage {
  readonly type: "closed";
}

export type ServerControlMessage = ConnectedMessage | ErrorMessage | ClosedMessage;

export type ParseConnectResult =
  | { readonly ok: true; readonly value: ConnectRequest }
  | { readonly ok: false; readonly code: GatewayErrorCode; readonly message: string };

export function parseConnectMessage(text: string): ParseConnectResult {
  if (Buffer.byteLength(text, "utf8") > MAX_HANDSHAKE_BYTES) {
    return { ok: false, code: "too-large", message: "握手消息过大" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: "unsupported", message: "首条消息必须是 JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "unsupported", message: "握手消息必须是对象" };
  }
  const value = parsed as Record<string, unknown>;
  if (value.type !== "connect") {
    return { ok: false, code: "unsupported", message: "首条消息类型必须是 connect" };
  }
  if (typeof value.host !== "string") {
    return { ok: false, code: "unsupported", message: "host 必须是字符串" };
  }
  const host = normalizeTargetHost(value.host);
  if (!host) {
    return { ok: false, code: "unsupported", message: "host 格式无效" };
  }
  if (
    typeof value.port !== "number" ||
    !Number.isInteger(value.port) ||
    value.port < 1 ||
    value.port > 65535
  ) {
    return { ok: false, code: "unsupported", message: "port 必须是 1–65535 的整数" };
  }
  if (value.tls !== undefined && typeof value.tls !== "boolean") {
    return { ok: false, code: "unsupported", message: "tls 必须是布尔值" };
  }
  if (value.token !== undefined && typeof value.token !== "string") {
    return { ok: false, code: "unsupported", message: "token 必须是字符串" };
  }
  if (typeof value.token === "string" && Buffer.byteLength(value.token, "utf8") > 2048) {
    return { ok: false, code: "too-large", message: "token 过长" };
  }
  return {
    ok: true,
    value: {
      type: "connect",
      host,
      port: value.port,
      tls: value.tls ?? false,
      ...(typeof value.token === "string" ? { token: value.token } : {}),
    },
  };
}

export function encodeControlMessage(message: ServerControlMessage): string {
  return JSON.stringify(message);
}

export function errorMessage(code: GatewayErrorCode, message: string): ErrorMessage {
  return { type: "error", code, message };
}

/** 失败时使用的 WebSocket 关闭码（客户端也可从 error 文本帧读取更精确的分类）。 */
export function closeCodeFor(code: GatewayErrorCode): number {
  switch (code) {
    case "denied":
      return 1008;
    case "too-large":
      return 1009;
    case "unsupported":
      return 1003;
    case "timeout":
    case "network":
    case "tls":
      return 1011;
  }
}
