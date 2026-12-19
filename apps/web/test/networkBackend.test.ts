import { NetworkError, diagnostics } from "@gausszhou/j2me";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NETWORK_GRANTS_STORAGE_KEY,
  createBrowserNetworkRuntime,
  type BrowserFetch,
  type BrowserNetworkRuntime,
  type BrowserNetworkRuntimeOptions,
  type GrantChoice,
  type NetworkLimits,
  type NetworkPrompt,
  type NetworkPromptHandler,
  type NetworkSuite,
  type StorageLike,
} from "../src/emulator/network/index.ts";

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

interface ControlledPrompt {
  readonly handler: NetworkPromptHandler;
  readonly prompts: NetworkPrompt[];
  readonly cancelled: boolean[];
  choose(choice: GrantChoice, index?: number): void;
}

function controlledPrompt(): ControlledPrompt {
  const prompts: NetworkPrompt[] = [];
  const settles: Array<(choice: GrantChoice) => void> = [];
  const cancelled: boolean[] = [];
  const handler: NetworkPromptHandler = (prompt) => {
    prompts.push(prompt);
    let settle!: (choice: GrantChoice) => void;
    const result = new Promise<GrantChoice>((resolve) => {
      settle = resolve;
    });
    settles.push(settle);
    cancelled.push(false);
    const index = settles.length - 1;
    return {
      result,
      cancel: () => {
        cancelled[index] = true;
        settle("deny");
      },
    };
  };
  return {
    handler,
    prompts,
    cancelled,
    choose: (choice, index = settles.length - 1) => settles[index]?.(choice),
  };
}

const SUITE: NetworkSuite = {
  id: "0123456789abcdef",
  name: "测试游戏",
  vendor: "测试厂商",
};

function seedGrant(storage: MemoryStorage, suiteId: string, origin: string): void {
  storage.setItem(
    NETWORK_GRANTS_STORAGE_KEY,
    JSON.stringify({ version: 1, grants: [{ suiteId, origin, grantedAt: 1 }] }),
  );
}

interface BackendOptions {
  readonly storage?: MemoryStorage;
  readonly suite?: NetworkSuite;
  readonly fetch: BrowserFetch;
  readonly prompt?: NetworkPromptHandler;
  readonly allowPrivate?: boolean;
  readonly limits?: Partial<NetworkLimits>;
  readonly search?: string;
  readonly builtinProxyUrl?: string;
}

function makeBackend(options: BackendOptions) {
  const storage = options.storage ?? new MemoryStorage();
  const runtimeOptions: BrowserNetworkRuntimeOptions = {
    storage,
    search: options.search ?? "",
    builtinProxyUrl: options.builtinProxyUrl ?? "",
    allowPrivate: options.allowPrivate ?? false,
    fetch: options.fetch,
    ...(options.prompt ? { promptHandler: options.prompt } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
  };
  const runtime: BrowserNetworkRuntime = createBrowserNetworkRuntime(runtimeOptions);
  const suite = options.suite ?? SUITE;
  const backend = runtime.createBackend(suite);
  return { runtime, storage, suite, backend };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

const ORIGIN = "http://example.test";

describe("浏览器网络后端", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("直连请求：方法/头/体与安全选项，过滤浏览器禁止头", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch: BrowserFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response("hello", {
        status: 201,
        statusText: "Created",
        headers: { "Content-Type": "text/plain", "Content-Length": "5", "X-Extra": "1" },
      });
    };
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const { backend } = makeBackend({ storage, fetch });
    const response = await backend.request({
      url: `${ORIGIN}/hello?x=1`,
      method: "GET",
      headers: [
        ["Accept", "text/plain"],
        ["Cookie", "session=1"],
        ["Host", "evil.test"],
        ["Origin", "http://evil.test"],
        ["Referer", "http://evil.test/"],
        ["User-Agent", "UA"],
        ["Sec-Test", "1"],
        ["Proxy-Foo", "1"],
        ["X-Proxy-Target", "http://evil.example/"],
        ["Authorization", "Bearer t"],
        ["X-Custom", "v"],
      ],
    }).response;
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${ORIGIN}/hello?x=1`);
    const init = calls[0]!.init;
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("omit");
    expect(init.cache).toBe("no-store");
    expect(init.mode).toBe("cors");
    expect(init.redirect).toBe("manual");
    expect(init.referrerPolicy).toBe("no-referrer");
    expect(init.body).toBeUndefined();
    const headers = init.headers as Headers;
    expect(headers.get("accept")).toBe("text/plain");
    expect(headers.get("authorization")).toBe("Bearer t");
    expect(headers.get("x-custom")).toBe("v");
    for (const forbidden of [
      "cookie",
      "host",
      "origin",
      "referer",
      "user-agent",
      "sec-test",
      "proxy-foo",
      "x-proxy-target",
    ]) {
      expect(headers.get(forbidden), forbidden).toBeNull();
    }
    expect(response).toMatchObject({
      status: 201,
      statusText: "Created",
      url: `${ORIGIN}/hello?x=1`,
    });
    expect(new TextDecoder().decode(response.body)).toBe("hello");
    const header = (name: string) =>
      response.headers.find(([key]) => key.toLowerCase() === name)?.[1];
    expect(header("content-type")).toBe("text/plain");
    expect(header("content-length")).toBe("5");
    expect(header("x-extra")).toBe("1");
  });

  it("POST 传递请求体，GET/HEAD 忽略请求体", async () => {
    const bodies: Array<BodyInit | null | undefined> = [];
    const fetch: BrowserFetch = async (_url, init) => {
      bodies.push(init.body);
      return new Response("ok");
    };
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const { backend } = makeBackend({ storage, fetch });
    await backend.request({
      url: `${ORIGIN}/post`,
      method: "POST",
      headers: [],
      body: Uint8Array.from([1, 2, 3]),
    }).response;
    await backend.request({
      url: `${ORIGIN}/get`,
      method: "GET",
      headers: [],
      body: Uint8Array.from([1]),
    }).response;
    expect(bodies[0]).toBeInstanceOf(Uint8Array);
    expect(Array.from(bodies[0] as Uint8Array)).toEqual([1, 2, 3]);
    expect(bodies[1]).toBeUndefined();
  });

  it("配置代理时以 X-Proxy-Target 请求头传递目标，保留代理地址参数", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch: BrowserFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response("ok", { headers: { "Content-Length": "2" } });
    };
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const { backend } = makeBackend({
      storage,
      fetch,
      builtinProxyUrl: "https://proxy.example/__proxy?token=abc",
    });
    const response = await backend.request({
      url: `${ORIGIN}/a?x=1`,
      method: "GET",
      headers: [["X-Proxy-Target", "http://evil.example/"]],
    }).response;
    const proxy = new URL(calls[0]!.url);
    expect(proxy.origin + proxy.pathname).toBe("https://proxy.example/__proxy");
    expect(proxy.searchParams.get("token")).toBe("abc");
    expect(proxy.searchParams.get("url")).toBeNull();
    const headers = calls[0]!.init.headers as Headers;
    expect(headers.get("x-proxy-target")).toBe(`${ORIGIN}/a?x=1`);
    expect(response.url).toBe(`${ORIGIN}/a?x=1`);

    // 无路径目标补 `/`；片段属于浏览器侧，不应传给代理。
    const bare = await backend.request({ url: ORIGIN, method: "GET", headers: [] }).response;
    expect((calls[1]!.init.headers as Headers).get("x-proxy-target")).toBe(`${ORIGIN}/`);
    expect(bare.url).toBe(ORIGIN);
    await backend.request({ url: `${ORIGIN}/a#frag`, method: "GET", headers: [] }).response;
    expect((calls[2]!.init.headers as Headers).get("x-proxy-target")).toBe(`${ORIGIN}/a`);
  });

  it("代理错误标记映射为对应 NetworkError；非代理模式忽略同名头", async () => {
    const fetch: BrowserFetch = async () =>
      new Response("", { status: 502, headers: { "X-Proxy-Error": "denied" } });
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const proxied = makeBackend({
      storage,
      fetch,
      builtinProxyUrl: "https://proxy.example/__proxy",
    });
    await expect(
      proxied.backend.request({ url: `${ORIGIN}/a`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "denied" });

    const direct = makeBackend({ storage: seedStorage(), fetch });
    const response = await direct.backend.request({
      url: `${ORIGIN}/a`,
      method: "GET",
      headers: [],
    }).response;
    expect(response.status).toBe(502);
  });

  it("无效代理配置 fail closed，不回退直连", async () => {
    let called = 0;
    const fetch: BrowserFetch = async () => {
      called += 1;
      return new Response("ok");
    };
    const { backend } = makeBackend({ fetch, search: "?netProxy=not-a-url" });
    await expect(
      backend.request({ url: `${ORIGIN}/a`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "unsupported" });
    expect(called).toBe(0);
    const auth = backend.authorize(`${ORIGIN}/a`);
    await expect(auth.decision).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("回环/私网目标在授权与请求阶段都被拒绝，宿主可显式放行", async () => {
    let called = 0;
    const fetch: BrowserFetch = async () => {
      called += 1;
      return new Response("ok");
    };
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, "http://127.0.0.1:8080");
    const { backend } = makeBackend({ storage, fetch });
    await expect(backend.authorize("http://127.0.0.1:8080/health").decision).rejects.toMatchObject({
      kind: "denied",
    });
    await expect(
      backend.request({
        url: "http://127.0.0.1:8080/health",
        method: "GET",
        headers: [],
      }).response,
    ).rejects.toMatchObject({ kind: "denied" });
    expect(called).toBe(0);

    const allowed = makeBackend({
      storage: new MemoryStorage(),
      fetch,
      allowPrivate: true,
    });
    await allowed.backend.request({
      url: "http://127.0.0.1:8080/health",
      method: "GET",
      headers: [],
    }).response;
    expect(called).toBe(1);
  });

  it("3xx 原样交给 Java（含 Location），不跟随；不可读的跨源重定向报错", async () => {
    const fetch: BrowserFetch = async () =>
      new Response(null, { status: 302, headers: { Location: "https://other.example/next" } });
    const { backend } = makeBackend({ fetch });
    const response = await backend.request({
      url: `${ORIGIN}/a`,
      method: "GET",
      headers: [],
    }).response;
    expect(response.status).toBe(302);
    expect(response.headers.find(([name]) => name.toLowerCase() === "location")?.[1]).toBe(
      "https://other.example/next",
    );
    expect(response.url).toBe(`${ORIGIN}/a`);

    const opaqueFetch: BrowserFetch = async () =>
      ({
        type: "opaqueredirect",
        status: 0,
        statusText: "",
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => new ArrayBuffer(0),
      }) as unknown as Response;
    const opaque = makeBackend({ fetch: opaqueFetch });
    await expect(
      opaque.backend.request({ url: `${ORIGIN}/a`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "network" });
  });

  it("响应体超过上限按流式读取截断；请求体超限在发送前拒绝", async () => {
    const fetch: BrowserFetch = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          controller.enqueue(new Uint8Array([4, 5, 6]));
          controller.close();
        },
      });
      return new Response(stream);
    };
    const { backend } = makeBackend({ fetch, limits: { responseBytes: 4 } });
    await expect(
      backend.request({ url: `${ORIGIN}/big`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "too-large" });

    let called = 0;
    const postFetch: BrowserFetch = async () => {
      called += 1;
      return new Response("ok");
    };
    const { backend: postBackend } = makeBackend({
      fetch: postFetch,
      limits: { requestBytes: 2 },
    });
    await expect(
      postBackend.request({
        url: `${ORIGIN}/post`,
        method: "POST",
        headers: [],
        body: Uint8Array.from([1, 2, 3]),
      }).response,
    ).rejects.toMatchObject({ kind: "too-large" });
    expect(called).toBe(0);
  });

  it("Content-Length 超过上限时提前拒绝", async () => {
    const fetch: BrowserFetch = async () =>
      new Response("ok", { headers: { "Content-Length": "999" } });
    const { backend } = makeBackend({ fetch, limits: { responseBytes: 10 } });
    await expect(
      backend.request({ url: `${ORIGIN}/big`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "too-large" });
  });

  it("超时按总预算计时并中止请求", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetch: BrowserFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const { backend } = makeBackend({ fetch });
    const operation = backend.request({
      url: `${ORIGIN}/slow`,
      method: "GET",
      headers: [],
      timeoutMs: 5000,
    });
    vi.advanceTimersByTime(5000);
    await expect(operation.response).rejects.toMatchObject({ kind: "timeout" });
    expect(aborted).toBe(true);
  });

  it("取消在途请求会拒绝并中止 fetch", async () => {
    let aborted = false;
    const fetch: BrowserFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const { backend } = makeBackend({ fetch });
    const operation = backend.request({ url: `${ORIGIN}/slow`, method: "GET", headers: [] });
    operation.cancel();
    await expect(operation.response).rejects.toMatchObject({ kind: "network" });
    expect(aborted).toBe(true);
  });

  it("每套件并发上限按 FIFO 排队，取消排队请求后不再发送", async () => {
    const urls: string[] = [];
    const pending: Array<() => void> = [];
    const fetch: BrowserFetch = (url) => {
      urls.push(url);
      return new Promise<Response>((resolve) => {
        pending.push(() => resolve(new Response("ok")));
      });
    };
    const { backend } = makeBackend({ fetch, limits: { perSuiteConcurrency: 1 } });
    const first = backend.request({ url: `${ORIGIN}/first`, method: "GET", headers: [] });
    const second = backend.request({ url: `${ORIGIN}/second`, method: "GET", headers: [] });
    const third = backend.request({ url: `${ORIGIN}/third`, method: "GET", headers: [] });
    await flush();
    expect(urls).toEqual([`${ORIGIN}/first`]);

    third.cancel();
    await expect(third.response).rejects.toMatchObject({ kind: "network" });
    pending.shift()!();
    await first.response;
    await flush();
    expect(urls).toEqual([`${ORIGIN}/first`, `${ORIGIN}/second`]);
    pending.shift()!();
    await second.response;
  });

  it("close 取消在途请求与未决授权，关闭后拒绝新请求", async () => {
    let aborted = false;
    const fetch: BrowserFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const prompt = controlledPrompt();
    const { backend } = makeBackend({ fetch, prompt: prompt.handler });
    const operation = backend.request({ url: `${ORIGIN}/slow`, method: "GET", headers: [] });
    const auth = backend.authorize("http://other.example/login");
    await flush();
    expect(prompt.prompts).toHaveLength(1);

    backend.close();
    await expect(operation.response).rejects.toMatchObject({ kind: "network" });
    expect(aborted).toBe(true);
    await expect(auth.decision).rejects.toMatchObject({ kind: "denied" });
    expect(prompt.cancelled[0]).toBe(true);
    await expect(
      backend.request({ url: `${ORIGIN}/after`, method: "GET", headers: [] }).response,
    ).rejects.toMatchObject({ kind: "network" });
    await expect(backend.authorize(`${ORIGIN}/after`).decision).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("撤销授权会取消在途请求，再次访问重新弹窗", async () => {
    let aborted = false;
    const fetch: BrowserFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const prompt = controlledPrompt();
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const { backend, runtime } = makeBackend({ storage, fetch, prompt: prompt.handler });
    const operation = backend.request({ url: `${ORIGIN}/slow`, method: "GET", headers: [] });
    await flush();
    runtime.revokeGrant(SUITE.id, ORIGIN);
    await expect(operation.response).rejects.toMatchObject({ kind: "denied" });
    expect(aborted).toBe(true);
    expect(runtime.listGrants()).toEqual([]);

    const auth = backend.authorize(`${ORIGIN}/next`);
    expect(prompt.prompts).toHaveLength(1);
    prompt.choose("deny");
    await expect(auth.decision).rejects.toMatchObject({ kind: "denied" });
  });

  it("授权结果决定后续连接：会话授权不重复询问，拒绝映射为 denied", async () => {
    const prompt = controlledPrompt();
    const fetch: BrowserFetch = async () => new Response("ok");
    const { backend } = makeBackend({ fetch, prompt: prompt.handler });
    const first = backend.authorize(`${ORIGIN}/one`);
    expect(prompt.prompts).toHaveLength(1);
    prompt.choose("session");
    await first.decision;
    await expect(backend.authorize(`${ORIGIN}/two`).decision).resolves.toBeUndefined();
    expect(prompt.prompts).toHaveLength(1);

    const other = backend.authorize("http://other.example/");
    prompt.choose("deny");
    await expect(other.decision).rejects.toBeInstanceOf(NetworkError);
    await expect(other.decision).rejects.toMatchObject({ kind: "denied" });
  });

  it("诊断日志不包含路径、查询串或响应体", async () => {
    const fetch: BrowserFetch = async () => new Response("SECRET_BODY");
    const storage = new MemoryStorage();
    seedGrant(storage, SUITE.id, ORIGIN);
    const { backend } = makeBackend({ storage, fetch });
    await backend.request({
      url: `${ORIGIN}/SECRET_PATH?token=SECRET_QUERY`,
      method: "GET",
      headers: [["Authorization", "Bearer SECRET_HEADER"]],
    }).response;
    const events = diagnostics
      .snapshotOf("network")
      .filter((event) => JSON.stringify(event.data ?? {}).includes(SUITE.id));
    expect(events.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("SECRET_PATH");
    expect(serialized).not.toContain("SECRET_QUERY");
    expect(serialized).not.toContain("SECRET_BODY");
    expect(serialized).not.toContain("SECRET_HEADER");
    expect(serialized).not.toContain("/?");
    expect(events.some((event) => event.message === "HTTP 请求完成")).toBe(true);
  });
});

/** 新建一个已含授权的存储，供不需要持久化授权的用例使用。 */
function seedStorage(): MemoryStorage {
  const storage = new MemoryStorage();
  seedGrant(storage, SUITE.id, ORIGIN);
  return storage;
}
