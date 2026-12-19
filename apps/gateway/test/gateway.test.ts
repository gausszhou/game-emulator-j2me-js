import { readFileSync } from "node:fs";
import {
  createServer as createTcpServer,
  type AddressInfo,
  type Socket,
} from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { parseGatewayConfig, type GatewayConfig } from "../src/config.ts";
import {
  startGateway,
  type GatewayHandle,
  type GatewayLogEvent,
} from "../src/gateway.ts";

const ALLOWED_ORIGIN = "http://localhost:1648";

interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
}

const clients: WebSocket[] = [];
const gateways: GatewayHandle[] = [];
const servers: Array<{ close(): Promise<void> }> = [];
const logs: GatewayLogEvent[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    try {
      client.terminate();
    } catch {
      // 已关闭
    }
  }
  for (const gateway of gateways.splice(0)) {
    try {
      await gateway.close();
    } catch {
      // 已关闭
    }
  }
  for (const server of servers.splice(0).reverse()) {
    try {
      await server.close();
    } catch {
      // 已关闭
    }
  }
  logs.length = 0;
});

function registerServer(server: ClosableServer, sockets: Set<Socket>): void {
  servers.push({
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  });
}

async function startEchoServer(): Promise<number> {
  const sockets = new Set<Socket>();
  const server = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("data", (data) => socket.write(data));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerServer(server, sockets);
  return (server.address() as AddressInfo).port;
}

async function startOneShotServer(payload: Buffer): Promise<number> {
  const sockets = new Set<Socket>();
  const server = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerServer(server, sockets);
  return (server.address() as AddressInfo).port;
}

async function startTlsEchoServer(): Promise<{ port: number; cert: string }> {
  const key = readFileSync(fileURLToPath(new URL("./fixtures/server-key.pem", import.meta.url)), "utf8");
  const cert = readFileSync(
    fileURLToPath(new URL("./fixtures/server-cert.pem", import.meta.url)),
    "utf8",
  );
  const sockets = new Set<Socket>();
  const server = createTlsServer({ key, cert }, (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("data", (data) => socket.write(data));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  registerServer(server, sockets);
  return { port: (server.address() as AddressInfo).port, cert };
}

async function closedPort(): Promise<number> {
  const server = createTcpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function makeConfig(
  targets: ReadonlyArray<{ readonly host: string; readonly port: number; readonly tls?: boolean }>,
  extra: Record<string, unknown> = {},
): GatewayConfig {
  const limits = {
    handshakeTimeoutMs: 1000,
    connectTimeoutMs: 1500,
    pingIntervalMs: 0,
    ...((extra.limits as Record<string, unknown> | undefined) ?? {}),
  };
  return parseGatewayConfig(
    {
      listen: { host: "127.0.0.1", port: 0 },
      path: "/__socket",
      allowedOrigins: [ALLOWED_ORIGIN],
      targets,
      allowPrivate: true,
      ...extra,
      limits,
    },
    { env: {} },
  );
}

async function startTestGateway(
  targets: ReadonlyArray<{ readonly host: string; readonly port: number; readonly tls?: boolean }>,
  extra: Record<string, unknown> = {},
): Promise<GatewayHandle> {
  const handle = await startGateway(makeConfig(targets, extra), {
    log: (event) => logs.push(event),
  });
  gateways.push(handle);
  return handle;
}

interface ClientProbe {
  readonly ws: WebSocket;
  next(timeoutMs?: number): Promise<{ data: Buffer; isBinary: boolean }>;
  readonly closed: Promise<{ code: number; reason: string }>;
}

function monitor(ws: WebSocket): ClientProbe {
  const queue: Array<{ data: Buffer; isBinary: boolean }> = [];
  let waiter: ((message: { data: Buffer; isBinary: boolean }) => void) | undefined;
  ws.on("message", (data, isBinary) => {
    const buffer = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data);
    const message = { data: buffer, isBinary };
    if (waiter) {
      const resolve = waiter;
      waiter = undefined;
      resolve(message);
    } else {
      queue.push(message);
    }
  });
  ws.on("error", () => undefined);
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  return {
    ws,
    closed,
    next: (timeoutMs = 2000) => {
      const existing = queue.shift();
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiter = undefined;
          reject(new Error("等待网关消息超时"));
        }, timeoutMs);
        waiter = (message) => {
          clearTimeout(timer);
          resolve(message);
        };
      });
    },
  };
}

async function openClient(
  gateway: GatewayHandle,
  options: { readonly protocols?: string; readonly origin?: string } = {},
): Promise<ClientProbe> {
  const ws = new WebSocket(
    `ws://127.0.0.1:${gateway.port}${gateway.path}`,
    options.protocols ?? "j2me-socket.v1",
    { origin: options.origin ?? ALLOWED_ORIGIN },
  );
  clients.push(ws);
  await new Promise<void>((resolve, reject) => {
    const onOpen = (): void => {
      ws.off("error", onError);
      resolve();
    };
    const onError = (error: Error): void => {
      ws.off("open", onOpen);
      reject(error);
    };
    ws.once("open", onOpen);
    ws.once("error", onError);
  });
  return monitor(ws);
}

async function expectUpgradeStatus(
  gateway: GatewayHandle,
  options: { readonly protocols?: string; readonly origin?: string } = {},
): Promise<number> {
  const ws = new WebSocket(
    `ws://127.0.0.1:${gateway.port}${gateway.path}`,
    options.protocols ?? "j2me-socket.v1",
    { origin: options.origin ?? ALLOWED_ORIGIN },
  );
  clients.push(ws);
  ws.on("error", () => undefined);
  return await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("等待升级拒绝超时")), 2000);
    ws.once("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    ws.once("open", () => {
      clearTimeout(timer);
      reject(new Error("不应建立 WebSocket 连接"));
    });
  });
}

function sendConnect(
  probe: ClientProbe,
  request: Record<string, unknown>,
): void {
  probe.ws.send(JSON.stringify({ type: "connect", ...request }));
}

async function nextControl(probe: ClientProbe): Promise<Record<string, unknown>> {
  const message = await probe.next();
  expect(message.isBinary).toBe(false);
  return JSON.parse(message.data.toString("utf8")) as Record<string, unknown>;
}

describe("j2me-socket.v1 网关", () => {
  it("成功建立 TCP 连接并双向转发二进制数据", async () => {
    const echoPort = await startEchoServer();
    const gateway = await startTestGateway([{ host: "127.0.0.1", port: echoPort }]);
    const client = await openClient(gateway);
    sendConnect(client, { host: "127.0.0.1", port: echoPort, tls: false });
    expect(await nextControl(client)).toEqual({
      type: "connected",
      host: "127.0.0.1",
      port: echoPort,
      tls: false,
    });
    client.ws.send(Buffer.from("hello"), { binary: true });
    const echoed = await client.next();
    expect(echoed.isBinary).toBe(true);
    expect(echoed.data.toString()).toBe("hello");

    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain("hello");
    expect(logs.some((event) => event.event === "target_connected")).toBe(true);
  });

  it("目标不在白名单时返回 denied 并关闭连接", async () => {
    const gateway = await startTestGateway([{ host: "127.0.0.1", port: 1 }]);
    const client = await openClient(gateway);
    sendConnect(client, { host: "127.0.0.1", port: 2, tls: false });
    expect(await nextControl(client)).toMatchObject({ type: "error", code: "denied" });
    expect((await client.closed).code).toBe(1008);
  });

  it("allowPrivate=false 时拒绝私网目标", async () => {
    const echoPort = await startEchoServer();
    const gateway = await startTestGateway(
      [{ host: "127.0.0.1", port: echoPort }],
      { allowPrivate: false },
    );
    const client = await openClient(gateway);
    sendConnect(client, { host: "127.0.0.1", port: echoPort, tls: false });
    expect(await nextControl(client)).toMatchObject({ type: "error", code: "denied" });
  });

  it("配置令牌时必须匹配，且日志不泄漏令牌", async () => {
    const echoPort = await startEchoServer();
    const gateway = await startTestGateway(
      [{ host: "127.0.0.1", port: echoPort }],
      { authToken: "secret-token" },
    );
    const wrong = await openClient(gateway);
    sendConnect(wrong, { host: "127.0.0.1", port: echoPort, tls: false, token: "wrong" });
    expect(await nextControl(wrong)).toMatchObject({ type: "error", code: "denied" });

    const right = await openClient(gateway);
    sendConnect(right, { host: "127.0.0.1", port: echoPort, tls: false, token: "secret-token" });
    expect(await nextControl(right)).toMatchObject({ type: "connected" });
    expect(JSON.stringify(logs)).not.toContain("secret-token");
  });

  it("非法握手消息返回 unsupported；二进制作为首条消息同样被拒绝", async () => {
    const gateway = await startTestGateway([{ host: "127.0.0.1", port: 1 }]);
    const invalid = await openClient(gateway);
    invalid.ws.send("not-json");
    expect(await nextControl(invalid)).toMatchObject({ type: "error", code: "unsupported" });
    expect((await invalid.closed).code).toBe(1003);

    const binary = await openClient(gateway);
    binary.ws.send(Buffer.from("x"), { binary: true });
    expect(await nextControl(binary)).toMatchObject({ type: "error", code: "unsupported" });
  });

  it("拒绝不在白名单的 Origin 与缺少 j2me-socket.v1 子协议的连接", async () => {
    const gateway = await startTestGateway([{ host: "127.0.0.1", port: 1 }]);
    expect(await expectUpgradeStatus(gateway, { origin: "http://evil.example" })).toBe(403);
    expect(await expectUpgradeStatus(gateway, { protocols: "other" })).toBe(400);
  });

  it("连接数达到上限后拒绝新连接", async () => {
    const echoPort = await startEchoServer();
    const gateway = await startTestGateway(
      [{ host: "127.0.0.1", port: echoPort }],
      { limits: { maxConnections: 1 } },
    );
    await openClient(gateway);
    expect(await expectUpgradeStatus(gateway)).toBe(503);
  });

  it("目标主动关闭时先发 closed 控制帧，再以 1000 关闭 WebSocket", async () => {
    const port = await startOneShotServer(Buffer.from("bye"));
    const gateway = await startTestGateway([{ host: "127.0.0.1", port }]);
    const client = await openClient(gateway);
    sendConnect(client, { host: "127.0.0.1", port, tls: false });
    expect(await nextControl(client)).toMatchObject({ type: "connected" });
    const data = await client.next();
    expect(data.isBinary).toBe(true);
    expect(data.data.toString()).toBe("bye");
    expect(await nextControl(client)).toEqual({ type: "closed" });
    expect((await client.closed).code).toBe(1000);
  });

  it("目标连接失败时返回 network", async () => {
    const port = await closedPort();
    const gateway = await startTestGateway([{ host: "127.0.0.1", port }]);
    const client = await openClient(gateway);
    sendConnect(client, { host: "127.0.0.1", port, tls: false });
    expect(await nextControl(client)).toMatchObject({ type: "error", code: "network" });
  });

  it("tls:// 目标校验证书，CA 不匹配时返回 tls", async () => {
    const tlsServer = await startTlsEchoServer();
    const trusted = await startTestGateway(
      [{ host: "127.0.0.1", port: tlsServer.port, tls: true }],
      { upstreamTls: { ca: tlsServer.cert } },
    );
    const client = await openClient(trusted);
    sendConnect(client, { host: "127.0.0.1", port: tlsServer.port, tls: true });
    expect(await nextControl(client)).toMatchObject({ type: "connected", tls: true });
    client.ws.send(Buffer.from("secure"), { binary: true });
    const echoed = await client.next();
    expect(echoed.isBinary).toBe(true);
    expect(echoed.data.toString()).toBe("secure");

    const untrusted = await startTestGateway([
      { host: "127.0.0.1", port: tlsServer.port, tls: true },
    ]);
    const other = await openClient(untrusted);
    sendConnect(other, { host: "127.0.0.1", port: tlsServer.port, tls: true });
    expect(await nextControl(other)).toMatchObject({ type: "error", code: "tls" });
  });
});
