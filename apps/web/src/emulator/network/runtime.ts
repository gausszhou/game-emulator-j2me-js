/**
 * 浏览器网络运行时：把配置、并发调度和按套件后端组合在一起。
 *
 * 一个运行时由浏览器宿主（`App.vue`）创建并同时传给直接模式与 OS 模式；
 * 每次启动 MIDlet 会话调用 `createBackend` 得到绑定该套件身份的网络后端，
 * 会话销毁时由 `DisplayHost` 调用后端的 `close()`；联网权限默认全部允许（ADR-0056）。
 */

import {
  DEFAULT_NETWORK_LIMITS,
  allowPrivateFromEnv,
  resolveBuiltinProxyUrl,
  resolveLocationSearch,
  resolveProxyConfig,
  type NetworkLimits,
  type ProxyResolution,
} from "./config.ts";
import {
  BrowserNetworkBackend,
  type BrowserFetch,
  type NetworkSuite,
} from "./backend.ts";
import { NetworkScheduler } from "./scheduler.ts";

export interface BrowserNetworkRuntimeOptions {
  readonly search?: string;
  readonly builtinProxyUrl?: string;
  readonly allowPrivate?: boolean;
  readonly limits?: Partial<NetworkLimits>;
  readonly fetch?: BrowserFetch;
  readonly now?: () => number;
}

function defaultFetch(): BrowserFetch {
  const fetchFn = (globalThis as { fetch?: typeof fetch }).fetch;
  if (!fetchFn) {
    return () => Promise.reject(new Error("当前环境没有 fetch"));
  }
  return (input, init) => fetchFn(input, init);
}

function positive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function mergeLimits(overrides?: Partial<NetworkLimits>): NetworkLimits {
  return {
    responseBytes: positive(overrides?.responseBytes, DEFAULT_NETWORK_LIMITS.responseBytes),
    requestBytes: positive(overrides?.requestBytes, DEFAULT_NETWORK_LIMITS.requestBytes),
    perSuiteConcurrency: positive(
      overrides?.perSuiteConcurrency,
      DEFAULT_NETWORK_LIMITS.perSuiteConcurrency,
    ),
    globalConcurrency: positive(
      overrides?.globalConcurrency,
      DEFAULT_NETWORK_LIMITS.globalConcurrency,
    ),
    timeoutMs: positive(overrides?.timeoutMs, DEFAULT_NETWORK_LIMITS.timeoutMs),
  };
}

export class BrowserNetworkRuntime {
  readonly allowPrivate: boolean;
  readonly limits: NetworkLimits;
  private readonly search: string;
  private readonly builtinProxyUrl: string;
  private readonly fetchImpl: BrowserFetch;
  private readonly now: () => number;
  private readonly scheduler: NetworkScheduler;
  private readonly backends = new Set<BrowserNetworkBackend>();
  private disposed = false;

  constructor(options: BrowserNetworkRuntimeOptions = {}) {
    this.search = options.search ?? resolveLocationSearch();
    this.builtinProxyUrl = options.builtinProxyUrl ?? resolveBuiltinProxyUrl();
    this.allowPrivate = options.allowPrivate ?? allowPrivateFromEnv();
    this.limits = mergeLimits(options.limits);
    this.now = options.now ?? (() => Date.now());
    this.fetchImpl = options.fetch ?? defaultFetch();
    this.scheduler = new NetworkScheduler(
      this.limits.perSuiteConcurrency,
      this.limits.globalConcurrency,
    );
  }

  /** 当前生效的代理配置（含来源）。 */
  proxyConfig(): ProxyResolution {
    return resolveProxyConfig({
      search: this.search,
      builtin: this.builtinProxyUrl,
    });
  }

  /** 为一个 MIDlet 会话创建绑定套件身份的网络后端。 */
  createBackend(suite: NetworkSuite): BrowserNetworkBackend {
    const backend = new BrowserNetworkBackend({
      suite,
      limits: this.limits,
      allowPrivate: this.allowPrivate,
      scheduler: this.scheduler,
      resolveProxy: () => this.proxyConfig(),
      fetch: this.fetchImpl,
      now: this.now,
      onClose: () => {
        this.backends.delete(backend);
      },
    });
    this.backends.add(backend);
    return backend;
  }

  /** 页面/宿主销毁时关闭全部活动会话后端。 */
  dispose(): void {
    this.disposed = true;
    for (const backend of [...this.backends]) backend.close();
    this.backends.clear();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}

export function createBrowserNetworkRuntime(
  options: BrowserNetworkRuntimeOptions = {},
): BrowserNetworkRuntime {
  return new BrowserNetworkRuntime(options);
}
