/**
 * 浏览器网络运行时：把配置、授权控制器、并发调度和按套件后端组合在一起。
 *
 * 一个运行时由浏览器宿主（`App.vue`）创建并同时传给直接模式与 OS 模式；
 * 每次启动 MIDlet 会话调用 `createBackend` 得到绑定该套件身份的网络后端，
 * 会话销毁时由 `DisplayHost` 调用后端的 `close()`。
 */

import {
  DEFAULT_NETWORK_LIMITS,
  NETWORK_PROXY_STORAGE_KEY,
  allowPrivateFromEnv,
  resolveBrowserStorage,
  resolveBuiltinProxyUrl,
  resolveLocationSearch,
  resolveProxyConfig,
  validateProxyUrl,
  type NetworkLimits,
  type ProxyResolution,
  type StorageLike,
} from "./config.ts";
import {
  NetworkPermissionController,
  type NetworkPromptHandler,
  type NetworkSuite,
  type StoredNetworkGrant,
} from "./permissions.ts";
import { BrowserNetworkBackend, type BrowserFetch } from "./backend.ts";
import { NetworkScheduler } from "./scheduler.ts";

export interface BrowserNetworkRuntimeOptions {
  /** 注入存储；`null` 禁用持久化，`undefined` 使用 localStorage。 */
  readonly storage?: StorageLike | null;
  readonly search?: string;
  readonly builtinProxyUrl?: string;
  readonly allowPrivate?: boolean;
  readonly limits?: Partial<NetworkLimits>;
  readonly fetch?: BrowserFetch;
  readonly now?: () => number;
  readonly promptHandler?: NetworkPromptHandler;
  /** 注入共享授权控制器（测试或多个运行时共享授权状态时使用）。 */
  readonly permissions?: NetworkPermissionController;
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
  readonly permissions: NetworkPermissionController;
  readonly allowPrivate: boolean;
  readonly limits: NetworkLimits;
  private readonly storage: StorageLike | undefined;
  private readonly search: string;
  private readonly builtinProxyUrl: string;
  private readonly fetchImpl: BrowserFetch;
  private readonly now: () => number;
  private readonly scheduler: NetworkScheduler;
  private readonly backends = new Set<BrowserNetworkBackend>();
  private disposed = false;

  constructor(options: BrowserNetworkRuntimeOptions = {}) {
    this.storage =
      options.storage === null
        ? undefined
        : options.storage === undefined
          ? resolveBrowserStorage()
          : options.storage;
    this.search = options.search ?? resolveLocationSearch();
    this.builtinProxyUrl = options.builtinProxyUrl ?? resolveBuiltinProxyUrl();
    this.allowPrivate = options.allowPrivate ?? allowPrivateFromEnv();
    this.limits = mergeLimits(options.limits);
    this.now = options.now ?? (() => Date.now());
    this.fetchImpl = options.fetch ?? defaultFetch();
    this.permissions =
      options.permissions ??
      new NetworkPermissionController({
        storage: this.storage ?? null,
        now: this.now,
        ...(options.promptHandler ? { promptHandler: options.promptHandler } : {}),
      });
    if (options.permissions && options.promptHandler) {
      options.permissions.setPromptHandler(options.promptHandler);
    }
    this.scheduler = new NetworkScheduler(
      this.limits.perSuiteConcurrency,
      this.limits.globalConcurrency,
    );
  }

  /** 当前生效的代理配置（含来源）；供请求与设置页共用。 */
  proxyConfig(): ProxyResolution {
    return resolveProxyConfig({
      search: this.search,
      storage: this.storage ?? null,
      builtin: this.builtinProxyUrl,
    });
  }

  /** 保存/清除设置页里的代理地址；空串表示清除（回落到构建时默认或直连）。 */
  setProxyUrl(value: string): { ok: boolean; error?: string } {
    const validation = validateProxyUrl(value);
    if (!validation.ok) return { ok: false, error: validation.error ?? "代理地址无效" };
    if (!this.storage) return { ok: false, error: "当前环境无法持久化代理设置" };
    try {
      if (!validation.url) this.storage.removeItem(NETWORK_PROXY_STORAGE_KEY);
      else this.storage.setItem(NETWORK_PROXY_STORAGE_KEY, validation.url);
      return { ok: true };
    } catch {
      return { ok: false, error: "保存代理设置失败" };
    }
  }

  setPromptHandler(handler: NetworkPromptHandler | undefined): void {
    this.permissions.setPromptHandler(handler);
  }

  /** 为一个 MIDlet 会话创建绑定套件身份的网络后端。 */
  createBackend(suite: NetworkSuite): BrowserNetworkBackend {
    const backend = new BrowserNetworkBackend({
      suite,
      permissions: this.permissions,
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

  listGrants(): StoredNetworkGrant[] {
    return this.permissions.listGrants();
  }

  revokeGrant(suiteId: string, origin: string): void {
    this.permissions.revokeGrant(suiteId, origin);
  }

  revokeAll(): void {
    this.permissions.revokeAll();
  }

  removeSuite(suiteId: string): void {
    this.permissions.removeSuite(suiteId);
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
