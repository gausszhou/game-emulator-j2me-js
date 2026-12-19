/**
 * 浏览器 `NetworkBackend` 实现（ADR-0048 / ADR-0049）。
 *
 * - 授权前先检查回环/私网与代理配置，授权询问由 `NetworkPermissionController` 负责；
 * - 请求走 `fetch`，配置代理时以 `X-Proxy-Target` 请求头传递绝对目标 URL（代理地址本身
 *   作为 fetch 地址）；标准 nginx 不解码 `$arg_*`，所以目标不能放在查询参数里；
 * - `credentials: "omit"`、`cache: "no-store"`、`redirect: "manual"`，不跟随重定向；
 * - 响应体流式读取并按上限截断；并发/超时由共享调度器控制；
 * - 会话销毁、撤销与卸载会取消在途/排队请求与未决授权询问。
 */

import {
  NetworkError,
  diagnostics,
  type NetworkAuthorization,
  type NetworkBackend,
  type NetworkErrorKind,
  type NetworkHeader,
  type NetworkOperation,
  type NetworkRequest,
  type NetworkResponse,
} from "@gausszhou/j2me";
import type { NetworkLimits, ProxyResolution } from "./config.ts";
import type {
  NetworkPermissionController,
  NetworkSuite,
  RevocableNetworkSession,
} from "./permissions.ts";
import type { NetworkScheduler } from "./scheduler.ts";
import { isBlockedNetworkHost, parseHttpTarget } from "./url.ts";

export type BrowserFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface BrowserNetworkBackendOptions {
  readonly suite: NetworkSuite;
  readonly permissions: NetworkPermissionController;
  readonly limits: NetworkLimits;
  readonly allowPrivate: boolean;
  readonly scheduler: NetworkScheduler;
  readonly resolveProxy: () => ProxyResolution;
  readonly fetch: BrowserFetch;
  readonly now?: () => number;
  /** 会话关闭后通知运行时从活动列表移除。 */
  readonly onClose?: () => void;
}

interface ActiveRequest {
  readonly origin: string;
  cancel(reason: NetworkError): void;
}

const FORBIDDEN_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "proxy-authorization",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
  // 代理目标由适配器写入；应用不能伪造或覆盖它。
  "x-proxy-target",
]);

const PROXY_ERROR_KINDS: Readonly<Record<string, NetworkErrorKind>> = {
  denied: "denied",
  timeout: "timeout",
  tls: "tls",
  "too-large": "too-large",
  network: "network",
  unsupported: "unsupported",
};

function rejectedAuthorization(error: NetworkError): NetworkAuthorization {
  const decision = Promise.reject(error);
  decision.catch(() => undefined);
  return { decision, cancel: () => undefined };
}

function isForbiddenHeader(name: string): boolean {
  const lower = name.toLowerCase();
  if (FORBIDDEN_REQUEST_HEADERS.has(lower)) return true;
  return lower.startsWith("proxy-") || lower.startsWith("sec-");
}

function buildRequestHeaders(headers: readonly NetworkHeader[]): Headers {
  const result = new Headers();
  for (const [name, value] of headers) {
    if (isForbiddenHeader(name)) continue;
    try {
      result.append(name, value);
    } catch {
      // 非法请求头名/值由浏览器拒绝；忽略它而不是让整次请求失败。
    }
  }
  return result;
}

function collectHeaders(headers: Headers): NetworkHeader[] {
  const pairs: NetworkHeader[] = [];
  headers.forEach((value, name) => {
    pairs.push([name, value]);
  });
  return pairs;
}

function headerValue(headers: readonly NetworkHeader[], name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [header, value] of headers) {
    if (header.toLowerCase() === lower) return value;
  }
  return undefined;
}

function contentLengthOf(headers: readonly NetworkHeader[]): number | undefined {
  const raw = headerValue(headers, "content-length");
  if (raw === undefined) return undefined;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function proxyErrorFrom(headers: readonly NetworkHeader[]): NetworkError | undefined {
  const raw = headerValue(headers, "x-proxy-error");
  if (!raw) return undefined;
  const kind = PROXY_ERROR_KINDS[raw.trim().toLowerCase()];
  if (!kind) return undefined;
  return new NetworkError(kind, `代理报告错误：${kind}`);
}

function describeFetchFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `网络请求失败（可能是 CORS、混合内容或目标不可达；跨源请求可配置代理）：${message}`;
}

function resolveTimeout(requested: number | undefined, fallback: number): number {
  return typeof requested === "number" && Number.isFinite(requested) && requested > 0
    ? Math.floor(requested)
    : fallback;
}

/** 复制成独立的 ArrayBuffer 视图，满足 fetch `BodyInit` 的类型约束。 */
function bodyForFetch(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

async function readResponseBody(
  response: Response,
  limit: number,
  isFinished: () => boolean,
): Promise<Uint8Array> {
  const stream = response.body;
  if (stream && typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        if (isFinished()) break;
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > limit) {
          throw new NetworkError("too-large", `响应超过大小上限（${limit} 字节）`);
        }
        chunks.push(value);
      }
    } catch (error) {
      try {
        await reader.cancel();
      } catch {
        // 流已经关闭时忽略
      }
      throw error;
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // 释放失败不影响结果
      }
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > limit) {
    throw new NetworkError("too-large", `响应超过大小上限（${limit} 字节）`);
  }
  return new Uint8Array(buffer);
}

export class BrowserNetworkBackend implements NetworkBackend {
  readonly suite: NetworkSuite;
  private readonly permissions: NetworkPermissionController;
  private readonly limits: NetworkLimits;
  private readonly allowPrivate: boolean;
  private readonly scheduler: NetworkScheduler;
  private readonly resolveProxy: () => ProxyResolution;
  private readonly fetchImpl: BrowserFetch;
  private readonly now: () => number;
  private readonly onClose: (() => void) | undefined;
  private readonly session: object = {};
  private readonly active = new Set<ActiveRequest>();
  private readonly unregister: () => void;
  private closed = false;
  private readonly suiteId: string;

  constructor(options: BrowserNetworkBackendOptions) {
    this.suite = options.suite;
    this.suiteId = options.suite.id;
    this.permissions = options.permissions;
    this.limits = options.limits;
    this.allowPrivate = options.allowPrivate;
    this.scheduler = options.scheduler;
    this.resolveProxy = options.resolveProxy;
    this.fetchImpl = options.fetch;
    this.now = options.now ?? (() => Date.now());
    this.onClose = options.onClose;
    const record: RevocableNetworkSession = {
      suiteId: this.suiteId,
      cancelOrigin: (origin) => this.cancelOrigin(origin),
      cancelAll: () => this.cancelAll(),
    };
    this.unregister = this.permissions.registerSession(this.session, record);
  }

  authorize(url: string): NetworkAuthorization {
    if (this.closed) {
      return rejectedAuthorization(new NetworkError("network", "网络后端已关闭"));
    }
    const parsed = parseHttpTarget(url);
    if (!parsed) {
      return rejectedAuthorization(new NetworkError("unsupported", "只支持 http/https 目标"));
    }
    if (this.shouldBlock(parsed.url.hostname)) {
      return rejectedAuthorization(
        new NetworkError("denied", "目标位于回环或私有网段，已被宿主策略禁止"),
      );
    }
    const proxy = this.resolveProxy();
    if (proxy.kind === "invalid") {
      return rejectedAuthorization(new NetworkError("unsupported", `代理地址无效：${proxy.error}`));
    }
    return this.permissions.requestAuthorization(this.suite, parsed.origin, this.session);
  }

  request(request: NetworkRequest): NetworkOperation {
    let resolve!: (value: NetworkResponse) => void;
    let reject!: (error: Error) => void;
    const response = new Promise<NetworkResponse>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // 调用方可能在稍后才挂接处理；先标记为已处理，避免取消路径产生未处理拒绝。
    response.catch(() => undefined);
    const immediate = (error: NetworkError): NetworkOperation => {
      reject(error);
      return { response, cancel: () => undefined };
    };

    if (this.closed) return immediate(new NetworkError("network", "网络后端已关闭"));
    const parsed = parseHttpTarget(request.url);
    if (!parsed) return immediate(new NetworkError("unsupported", "只支持 http/https 目标"));
    if (this.shouldBlock(parsed.url.hostname)) {
      return immediate(
        new NetworkError("denied", "目标位于回环或私有网段，已被宿主策略禁止"),
      );
    }
    if ((request.body?.byteLength ?? 0) > this.limits.requestBytes) {
      return immediate(
        new NetworkError("too-large", `请求体超过大小上限（${this.limits.requestBytes} 字节）`),
      );
    }
    const proxy = this.resolveProxy();
    if (proxy.kind === "invalid") {
      return immediate(new NetworkError("unsupported", `代理地址无效：${proxy.error}`));
    }
    const target = proxy.kind === "configured" ? proxy.url : request.url;
    // URL 序列化会把 non-ASCII/空格等归一成 ASCII，适合放进请求头；无路径的 URL 会补 `/`。
    // 片段（#ref）不进入 HTTP 请求行，也不应带给代理。
    const proxyTarget = new URL(parsed.url.toString());
    proxyTarget.hash = "";
    const proxyTargetHeader = proxyTarget.toString();
    const startedAt = this.now();
    const timeoutMs = resolveTimeout(request.timeoutMs, this.limits.timeoutMs);

    let finished = false;
    let abortReason: NetworkError | undefined;
    let cancelQueued: (() => void) | undefined;
    let releaseSlot: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const activeRequest: ActiveRequest = {
      origin: parsed.origin,
      cancel: (reason) => fail(reason),
    };
    this.active.add(activeRequest);

    const finish = (error?: NetworkError, value?: NetworkResponse): void => {
      if (finished) return;
      finished = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (releaseSlot) {
        const release = releaseSlot;
        releaseSlot = undefined;
        release();
      }
      this.active.delete(activeRequest);
      if (error) {
        diagnostics.warn("network", "HTTP 请求失败", {
          suite: this.suiteId,
          method: request.method,
          host: parsed.host,
          kind: error.kind,
          durationMs: Math.max(0, this.now() - startedAt),
        });
        reject(error);
      } else if (value) {
        resolve(value);
      }
    };
    const fail = (reason: NetworkError): void => {
      if (finished) return;
      abortReason = reason;
      try {
        controller.abort();
      } catch {
        // 已经中止时忽略
      }
      cancelQueued?.();
      finish(reason);
    };

    timer = setTimeout(() => {
      fail(new NetworkError("timeout", `请求超时（${timeoutMs}ms）`));
    }, timeoutMs);

    const run = async (): Promise<void> => {
      try {
        const headers = buildRequestHeaders(request.headers);
        if (proxy.kind === "configured") {
          // 覆盖（而非追加）应用可能带来的同名头。
          headers.set("X-Proxy-Target", proxyTargetHeader);
        }
        const method = request.method;
        const upper = method.toUpperCase();
        const hasBody =
          request.body !== undefined && upper !== "GET" && upper !== "HEAD";
        const requestBody = hasBody && request.body ? bodyForFetch(request.body) : undefined;
        const fetchResponse = await this.fetchImpl(target, {
          method,
          headers,
          ...(requestBody ? { body: requestBody } : {}),
          signal: controller.signal,
          credentials: "omit",
          cache: "no-store",
          mode: "cors",
          redirect: "manual",
          referrerPolicy: "no-referrer",
        });
        if (finished) return;
        if (fetchResponse.type === "opaqueredirect" || fetchResponse.status === 0) {
          throw new NetworkError(
            "network",
            "浏览器无法读取跨源重定向，请配置代理或直接请求最终地址",
          );
        }
        const pairs = collectHeaders(fetchResponse.headers);
        if (proxy.kind === "configured") {
          const proxyFailure = proxyErrorFrom(pairs);
          if (proxyFailure) throw proxyFailure;
        }
        const declared = contentLengthOf(pairs);
        if (declared !== undefined && declared > this.limits.responseBytes) {
          throw new NetworkError("too-large", "响应超过大小上限");
        }
        const body = await readResponseBody(
          fetchResponse,
          this.limits.responseBytes,
          () => finished,
        );
        if (finished) return;
        const result: NetworkResponse = {
          status: fetchResponse.status,
          statusText: fetchResponse.statusText,
          headers: pairs,
          body,
          url: request.url,
        };
        diagnostics.info("network", "HTTP 请求完成", {
          suite: this.suiteId,
          method,
          host: parsed.host,
          status: fetchResponse.status,
          requestBytes: request.body?.byteLength ?? 0,
          responseBytes: body.byteLength,
          durationMs: Math.max(0, this.now() - startedAt),
        });
        finish(undefined, result);
      } catch (error) {
        if (finished) return;
        try {
          controller.abort();
        } catch {
          // 忽略
        }
        const failure =
          abortReason ??
          (error instanceof NetworkError
            ? error
            : new NetworkError("network", describeFetchFailure(error)));
        finish(failure);
      }
    };

    cancelQueued = this.scheduler.acquire(this.suiteId, () => {
      cancelQueued = undefined;
      releaseSlot = () => this.scheduler.release(this.suiteId);
      void run();
    });

    return {
      response,
      cancel: () => fail(new NetworkError("network", "请求已取消")),
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const request of [...this.active]) {
      request.cancel(new NetworkError("network", "网络后端已关闭"));
    }
    this.unregister();
    try {
      this.onClose?.();
    } catch {
      // 运行时清理失败不影响会话结束
    }
  }

  /** 撤销某 origin 授权时取消仍在排队/在途的对应请求。 */
  cancelOrigin(origin: string): void {
    const reason = new NetworkError("denied", `联网授权已撤销：${origin}`);
    for (const request of [...this.active]) {
      if (request.origin === origin) request.cancel(reason);
    }
  }

  /** 撤销全部或卸载套件时取消该会话的全部请求。 */
  cancelAll(): void {
    const reason = new NetworkError("denied", "联网授权已失效或套件已卸载");
    for (const request of [...this.active]) request.cancel(reason);
  }

  private shouldBlock(hostname: string): boolean {
    return !this.allowPrivate && isBlockedNetworkHost(hostname);
  }
}
