/**
 * WebSocket → TCP/TLS 的受控网关（协议 `j2me-socket.v1`）。
 *
 * 只监听本机端口，通常由 nginx 终止 TLS 并转发 WebSocket upgrade。目标白名单、Origin
 * 白名单、私网限制、连接数/帧大小/缓冲限制都在这里执行；日志不记录 payload 与 token。
 */

import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { connect as netConnect, isIP, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { checkServerIdentity, connect as tlsConnect, type TLSSocket } from "node:tls";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { GatewayConfig } from "./config.ts";
import { GatewayError, type GatewayErrorCode } from "./errors.ts";
import {
  isTargetAllowed,
  normalizeOrigin,
  resolveTargetAddresses,
} from "./policy.ts";
import {
  SOCKET_SUBPROTOCOL,
  closeCodeFor,
  encodeControlMessage,
  errorMessage,
  parseConnectMessage,
  type ConnectRequest,
  type ConnectedMessage,
  type ServerControlMessage,
} from "./protocol.ts";

export type GatewayLogLevel = "info" | "warn" | "error";

export interface GatewayLogEvent {
  readonly level: GatewayLogLevel;
  readonly event: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export type GatewayLogger = (event: GatewayLogEvent) => void;

export interface StartGatewayOptions {
  readonly log?: GatewayLogger;
}

export interface GatewayHandle {
  readonly host: string;
  readonly port: number;
  readonly path: string;
  /** 本机 WebSocket 地址（经 nginx 部署时请用部署后的 wss 地址）。 */
  readonly url: string;
  close(): Promise<void>;
}

type Phase = "handshake" | "connecting" | "open" | "closing";

interface ConnectionContext {
  readonly ws: WebSocket;
  readonly origin: string;
  readonly startedAt: number;
  phase: Phase;
  target: Socket | undefined;
  targetHost: string | undefined;
  targetPort: number | undefined;
  targetTls: boolean | undefined;
  handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  connectTimer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  pingTimer: ReturnType<typeof setInterval> | undefined;
  alive: boolean;
  targetPaused: boolean;
  bytesIn: number;
  bytesOut: number;
  cleaned: boolean;
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 200 ? `${message.slice(0, 197)}...` : message;
}

function socketErrorCode(error: unknown, tls: boolean): GatewayErrorCode {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  if (code === "ETIMEDOUT" || code === "ERR_TLS_HANDSHAKE_TIMEOUT") return "timeout";
  if (tls) {
    if (
      code.startsWith("ERR_TLS") ||
      code.startsWith("ERR_SSL") ||
      code.includes("CERT") ||
      code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
      code === "SELF_SIGNED_CERT_IN_CHAIN" ||
      code === "DEPTH_ZERO_SELF_SIGNED_CERT"
    ) {
      return "tls";
    }
  }
  return "network";
}

function tokenMatches(expected: string, provided: string | undefined): boolean {
  if (provided === undefined) return false;
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(provided, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function headerString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join(",") : value ?? "";
}

function rejectUpgrade(socket: Duplex, status: number, reason: string, message: string): void {
  const body = `${message}\n`;
  const response =
    `HTTP/1.1 ${status} ${reason}\r\n` +
    "Connection: close\r\n" +
    "Content-Type: text/plain; charset=utf-8\r\n" +
    `Content-Length: ${Buffer.byteLength(body)}\r\n` +
    "\r\n" +
    body;
  try {
    socket.end(response);
  } catch {
    socket.destroy();
  }
}

function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function parseRequestUrl(requestUrl: string | undefined): URL | undefined {
  try {
    return new URL(requestUrl ?? "/", "http://localhost");
  } catch {
    return undefined;
  }
}

export async function startGateway(
  config: GatewayConfig,
  options: StartGatewayOptions = {},
): Promise<GatewayHandle> {
  const limits = config.limits;
  const emit = (level: GatewayLogLevel, event: string, data?: Record<string, unknown>): void => {
    try {
      options.log?.({ level, event, ...(data ? { data } : {}) });
    } catch {
      // 日志实现出错不能影响转发。
    }
  };
  const allowedOrigins = new Set(config.allowedOrigins);
  const connections = new Set<ConnectionContext>();
  const perOrigin = new Map<string, number>();
  let shuttingDown = false;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: limits.maxFrameBytes,
    perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has(SOCKET_SUBPROTOCOL) ? SOCKET_SUBPROTOCOL : false),
  });
  wss.on("error", (error) => {
    emit("error", "ws_server_error", { message: describeError(error) });
  });

  const clearTimer = (timer: ReturnType<typeof setTimeout> | undefined): undefined => {
    if (timer !== undefined) clearTimeout(timer);
    return undefined;
  };
  const clearPing = (ctx: ConnectionContext): void => {
    if (ctx.pingTimer !== undefined) {
      clearInterval(ctx.pingTimer);
      ctx.pingTimer = undefined;
    }
  };

  const sendControl = (ctx: ConnectionContext, message: ServerControlMessage): boolean => {
    if (ctx.ws.readyState !== WebSocket.OPEN) return false;
    try {
      ctx.ws.send(encodeControlMessage(message));
      return true;
    } catch {
      return false;
    }
  };

  const cleanup = (ctx: ConnectionContext, reason: string): void => {
    if (ctx.cleaned) return;
    ctx.cleaned = true;
    ctx.phase = "closing";
    ctx.handshakeTimer = clearTimer(ctx.handshakeTimer);
    ctx.connectTimer = clearTimer(ctx.connectTimer);
    ctx.idleTimer = clearTimer(ctx.idleTimer);
    clearPing(ctx);
    const target = ctx.target;
    ctx.target = undefined;
    ctx.targetPaused = false;
    if (target && !target.destroyed) target.destroy();
    connections.delete(ctx);
    const count = (perOrigin.get(ctx.origin) ?? 1) - 1;
    if (count <= 0) perOrigin.delete(ctx.origin);
    else perOrigin.set(ctx.origin, count);
    emit("info", "connection_closed", {
      origin: ctx.origin,
      host: ctx.targetHost,
      port: ctx.targetPort,
      tls: ctx.targetTls,
      bytesIn: ctx.bytesIn,
      bytesOut: ctx.bytesOut,
      durationMs: Math.max(0, Date.now() - ctx.startedAt),
      reason,
    });
  };

  const fail = (ctx: ConnectionContext, code: GatewayErrorCode, message: string): void => {
    if (ctx.cleaned || ctx.phase === "closing") return;
    ctx.phase = "closing";
    emit("warn", "connection_error", {
      origin: ctx.origin,
      host: ctx.targetHost,
      port: ctx.targetPort,
      tls: ctx.targetTls,
      code,
    });
    if (ctx.ws.readyState === WebSocket.OPEN) {
      try {
        ctx.ws.send(encodeControlMessage(errorMessage(code, message)));
      } catch {
        // 发送失败时直接关闭
      }
      try {
        ctx.ws.close(closeCodeFor(code), code);
      } catch {
        ctx.ws.terminate();
      }
    } else if (ctx.ws.readyState === WebSocket.CONNECTING) {
      ctx.ws.terminate();
    }
    cleanup(ctx, `error:${code}`);
  };

  const touch = (ctx: ConnectionContext): void => {
    if (limits.idleTimeoutMs <= 0) return;
    ctx.idleTimer = clearTimer(ctx.idleTimer);
    ctx.idleTimer = setTimeout(() => {
      fail(ctx, "timeout", "连接空闲超时");
    }, limits.idleTimeoutMs);
  };

  const startPing = (ctx: ConnectionContext): void => {
    if (limits.pingIntervalMs <= 0) return;
    ctx.alive = true;
    ctx.pingTimer = setInterval(() => {
      if (ctx.cleaned || ctx.phase === "closing") return;
      if (!ctx.alive) {
        emit("warn", "ping_timeout", { origin: ctx.origin, host: ctx.targetHost, port: ctx.targetPort });
        cleanup(ctx, "ping-timeout");
        try {
          ctx.ws.terminate();
        } catch {
          // 已关闭时忽略
        }
        return;
      }
      ctx.alive = false;
      try {
        ctx.ws.ping();
      } catch {
        // 连接可能已关闭
      }
    }, limits.pingIntervalMs);
  };

  const sendTargetData = (ctx: ConnectionContext, chunk: Buffer): void => {
    if (ctx.cleaned || ctx.phase !== "open" || chunk.length === 0) return;
    touch(ctx);
    ctx.bytesOut += chunk.length;
    const ws = ctx.ws;
    if (ws.readyState !== WebSocket.OPEN) return;
    const max = limits.maxFrameBytes;
    for (let offset = 0; offset < chunk.length; offset += max) {
      const slice = chunk.subarray(offset, Math.min(offset + max, chunk.length));
      try {
        ws.send(slice, { binary: true }, (error) => {
          if (error) {
            fail(ctx, "network", "发送到浏览器失败");
            return;
          }
          if (ctx.targetPaused && ws.bufferedAmount <= limits.maxBufferedBytes / 2) {
            ctx.targetPaused = false;
            ctx.target?.resume();
          }
        });
      } catch {
        fail(ctx, "network", "发送到浏览器失败");
        return;
      }
    }
    if (ws.bufferedAmount > limits.maxBufferedBytes) {
      if (!ctx.targetPaused) {
        ctx.targetPaused = true;
        ctx.target?.pause();
      }
      if (ws.bufferedAmount > limits.maxBufferedBytes * 2) {
        fail(ctx, "too-large", "浏览器接收缓冲超过上限");
      }
    }
  };

  const closeForTarget = (ctx: ConnectionContext): void => {
    if (ctx.cleaned || ctx.phase !== "open") return;
    ctx.phase = "closing";
    sendControl(ctx, { type: "closed" });
    try {
      ctx.ws.close(1000, "target closed");
    } catch {
      ctx.ws.terminate();
    }
    cleanup(ctx, "target-closed");
  };

  const openTargetSocket = (address: string, request: ConnectRequest): Socket => {
    if (!request.tls) {
      const socket = netConnect({ host: address, port: request.port });
      socket.setNoDelay(true);
      return socket;
    }
    const socket = tlsConnect({
      host: address,
      port: request.port,
      rejectUnauthorized: true,
      checkServerIdentity: (_servername, cert) => checkServerIdentity(request.host, cert),
      ...(isIP(request.host) === 0 ? { servername: request.host } : {}),
      ...(config.caPem !== undefined ? { ca: config.caPem } : {}),
    });
    socket.setNoDelay(true);
    return socket;
  };

  const beginTargetConnect = (ctx: ConnectionContext, request: ConnectRequest): void => {
    void (async () => {
      let addresses;
      try {
        addresses = await resolveTargetAddresses(request.host, config.allowPrivate);
      } catch (error) {
        if (ctx.cleaned || ctx.phase !== "connecting") return;
        const code = error instanceof GatewayError ? error.code : "network";
        fail(ctx, code, describeError(error));
        return;
      }
      if (ctx.cleaned || ctx.phase !== "connecting") return;
      const chosen = addresses[0]!;
      let socket: Socket;
      try {
        socket = openTargetSocket(chosen.address, request);
      } catch (error) {
        fail(ctx, socketErrorCode(error, request.tls), describeError(error));
        return;
      }
      ctx.target = socket;
      ctx.targetHost = request.host;
      ctx.targetPort = request.port;
      ctx.targetTls = request.tls;
      const onError = (error: Error): void => {
        if (ctx.cleaned) return;
        fail(ctx, socketErrorCode(error, request.tls), describeError(error));
      };
      const onConnected = (): void => {
        if (ctx.cleaned || ctx.phase !== "connecting") {
          socket.destroy();
          return;
        }
        ctx.phase = "open";
        ctx.connectTimer = clearTimer(ctx.connectTimer);
        ctx.alive = true;
        startPing(ctx);
        touch(ctx);
        const connected: ConnectedMessage = {
          type: "connected",
          host: request.host,
          port: request.port,
          tls: request.tls,
        };
        if (!sendControl(ctx, connected)) {
          cleanup(ctx, "ws-not-open");
          return;
        }
        emit("info", "target_connected", {
          origin: ctx.origin,
          host: request.host,
          port: request.port,
          tls: request.tls,
        });
      };
      if (request.tls) (socket as TLSSocket).once("secureConnect", onConnected);
      else socket.once("connect", onConnected);
      socket.on("error", onError);
      socket.on("data", (chunk: Buffer) => {
        sendTargetData(ctx, chunk);
      });
      socket.on("close", () => {
        if (ctx.cleaned) return;
        if (ctx.phase === "open") {
          closeForTarget(ctx);
        } else if (ctx.phase === "connecting") {
          fail(ctx, "network", "目标连接在建立前关闭");
        }
      });
    })();
  };

  const onMessage = (ctx: ConnectionContext, data: RawData, isBinary: boolean): void => {
    if (ctx.cleaned) return;
    ctx.alive = true;
    if (ctx.phase === "open") {
      if (!isBinary) {
        fail(ctx, "unsupported", "连接建立后只接受二进制数据帧");
        return;
      }
      const chunk = rawDataToBuffer(data);
      if (chunk.length === 0) return;
      touch(ctx);
      ctx.bytesIn += chunk.length;
      const target = ctx.target;
      if (!target || target.destroyed) {
        fail(ctx, "network", "目标连接已关闭");
        return;
      }
      if (target.writableLength > limits.maxBufferedBytes) {
        fail(ctx, "too-large", "目标写入缓冲超过上限");
        return;
      }
      target.write(chunk);
      return;
    }
    if (ctx.phase === "handshake") {
      ctx.handshakeTimer = clearTimer(ctx.handshakeTimer);
      if (isBinary) {
        fail(ctx, "unsupported", "首条消息必须是 JSON 文本");
        return;
      }
      const parsed = parseConnectMessage(rawDataToBuffer(data).toString("utf8"));
      if (!parsed.ok) {
        fail(ctx, parsed.code, parsed.message);
        return;
      }
      const request = parsed.value;
      if (config.authToken !== undefined && !tokenMatches(config.authToken, request.token)) {
        fail(ctx, "denied", "网关令牌无效");
        return;
      }
      if (!isTargetAllowed(config.targets, request.host, request.port, request.tls)) {
        fail(ctx, "denied", `目标不在白名单：${request.host}:${request.port}`);
        return;
      }
      ctx.phase = "connecting";
      ctx.targetHost = request.host;
      ctx.targetPort = request.port;
      ctx.targetTls = request.tls;
      // 连接预算包含 DNS 解析时间，避免慢解析长期占用连接。
      ctx.connectTimer = setTimeout(() => {
        fail(ctx, "timeout", "连接目标超时");
      }, limits.connectTimeoutMs);
      beginTargetConnect(ctx, request);
      return;
    }
    if (ctx.phase === "connecting") {
      fail(ctx, "unsupported", "目标连接尚未建立");
    }
  };

  const handleConnection = (
    ws: WebSocket,
    origin: string,
  ): void => {
    const ctx: ConnectionContext = {
      ws,
      origin,
      startedAt: Date.now(),
      phase: "handshake",
      target: undefined,
      targetHost: undefined,
      targetPort: undefined,
      targetTls: undefined,
      handshakeTimer: undefined,
      connectTimer: undefined,
      idleTimer: undefined,
      pingTimer: undefined,
      alive: true,
      targetPaused: false,
      bytesIn: 0,
      bytesOut: 0,
      cleaned: false,
    };
    connections.add(ctx);
    perOrigin.set(origin, (perOrigin.get(origin) ?? 0) + 1);
    ctx.handshakeTimer = setTimeout(() => {
      fail(ctx, "timeout", "握手超时");
    }, limits.handshakeTimeoutMs);
    emit("info", "connection_open", { origin });
    ws.on("message", (data, isBinary) => onMessage(ctx, data, isBinary));
    ws.on("close", () => cleanup(ctx, "client-closed"));
    ws.on("error", (error) => {
      if (ctx.cleaned) return;
      emit("warn", "ws_error", { origin, message: describeError(error) });
      cleanup(ctx, "ws-error");
    });
    ws.on("pong", () => {
      ctx.alive = true;
    });
  };

  const server = createServer((request, response) => {
    const url = parseRequestUrl(request.url);
    if (request.method === "GET" && url?.pathname === "/healthz") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not Found");
  });

  server.on("upgrade", (request, socket, head) => {
    const url = parseRequestUrl(request.url);
    if (!url || url.pathname !== config.path) {
      rejectUpgrade(socket, 404, "Not Found", "未知的网关路径");
      return;
    }
    const rawOrigin = request.headers.origin;
    const origin = typeof rawOrigin === "string" ? normalizeOrigin(rawOrigin) : undefined;
    if (!origin || !allowedOrigins.has(origin)) {
      emit("warn", "upgrade_rejected", { reason: "origin", origin: origin ?? rawOrigin ?? null });
      rejectUpgrade(socket, 403, "Forbidden", "Origin 不在白名单");
      return;
    }
    const requestedProtocols = headerString(request.headers["sec-websocket-protocol"])
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!requestedProtocols.includes(SOCKET_SUBPROTOCOL)) {
      rejectUpgrade(socket, 400, "Bad Request", "缺少 j2me-socket.v1 子协议");
      return;
    }
    if (connections.size >= limits.maxConnections) {
      rejectUpgrade(socket, 503, "Service Unavailable", "网关连接数已满");
      return;
    }
    if ((perOrigin.get(origin) ?? 0) >= limits.maxConnectionsPerOrigin) {
      rejectUpgrade(socket, 429, "Too Many Requests", "该 Origin 的连接数已满");
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      handleConnection(ws, origin);
    });
  });

  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(config.listen.port, config.listen.host);
  });
  const address = server.address();
  const port =
    address && typeof address === "object" ? address.port : config.listen.port;

  const close = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    emit("info", "gateway_stopping", {});
    const closed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    for (const ctx of [...connections]) {
      try {
        if (ctx.ws.readyState === WebSocket.OPEN) {
          sendControl(ctx, errorMessage("network", "网关正在关闭"));
          ctx.ws.close(1001, "gateway shutting down");
        }
      } catch {
        // 忽略关闭失败
      }
      cleanup(ctx, "gateway-close");
      try {
        ctx.ws.terminate();
      } catch {
        // 已关闭
      }
    }
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // 已关闭
      }
    }
    await closed;
  };

  emit("info", "gateway_started", {
    host: config.listen.host,
    port,
    path: config.path,
    targets: config.targets.length,
    origins: allowedOrigins.size,
  });

  return {
    host: config.listen.host,
    port,
    path: config.path,
    url: `ws://${formatHostForUrl(config.listen.host)}:${port}${config.path}`,
    close,
  };
}
