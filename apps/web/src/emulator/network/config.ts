/**
 * 浏览器网络适配器的配置解析（ADR-0049）。
 *
 * 代理地址优先级：URL 参数 `?netProxy=` > 设置页持久化 > 构建时默认
 * `VITE_NETWORK_PROXY`。显式传入空字符串视为「本次直连」。配置了但无法解析
 * 的代理地址不会回退直连，调用方按 `invalid` 拒绝请求（fail closed）。
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const NETWORK_PROXY_STORAGE_KEY = "j2me:network-proxy";
export const NETWORK_PROXY_QUERY_PARAM = "netProxy";
export const NETWORK_GRANTS_STORAGE_KEY = "j2me:network-grants";

export interface NetworkLimits {
  /** 单个响应体上限（字节）。 */
  readonly responseBytes: number;
  /** 单个请求体上限（字节）。 */
  readonly requestBytes: number;
  /** 每个套件的在途请求上限；超出按 FIFO 排队。 */
  readonly perSuiteConcurrency: number;
  /** 整个运行时所有套件的在途请求上限。 */
  readonly globalConcurrency: number;
  /** 缺省超时预算（毫秒），覆盖排队与传输。 */
  readonly timeoutMs: number;
}

export const DEFAULT_NETWORK_LIMITS: NetworkLimits = Object.freeze({
  responseBytes: 8 * 1024 * 1024,
  requestBytes: 1 * 1024 * 1024,
  perSuiteConcurrency: 4,
  globalConcurrency: 16,
  timeoutMs: 30_000,
});

export type ProxySource = "query" | "storage" | "builtin";

export type ProxyResolution =
  | { readonly kind: "none" }
  | { readonly kind: "configured"; readonly url: string; readonly source: ProxySource }
  | {
      readonly kind: "invalid";
      readonly value: string;
      readonly error: string;
      readonly source: ProxySource;
    };

export interface ProxyUrlValidation {
  readonly ok: boolean;
  readonly url?: string;
  readonly error?: string;
}

/** 校验代理地址：必须是绝对 http/https URL，且不内嵌用户名/密码。 */
export function validateProxyUrl(raw: string): ProxyUrlValidation {
  const value = raw.trim();
  if (value === "") return { ok: true };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "代理地址格式无效" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "代理地址必须是 http:// 或 https://" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "代理地址不能包含用户名或密码" };
  }
  return { ok: true, url: url.toString() };
}

function envValue(name: string): string | undefined {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return env?.[name];
  } catch {
    return undefined;
  }
}

/** 构建时默认代理地址（`VITE_NETWORK_PROXY`），未配置为空。 */
export function resolveBuiltinProxyUrl(override?: string): string {
  return override ?? envValue("VITE_NETWORK_PROXY") ?? "";
}

/** 构建时是否默认放行回环/私网目标（`VITE_NETWORK_ALLOW_PRIVATE=1`）。 */
export function allowPrivateFromEnv(): boolean {
  const value = envValue("VITE_NETWORK_ALLOW_PRIVATE");
  return value === "1" || value?.toLowerCase() === "true";
}

export function resolveBrowserStorage(): StorageLike | undefined {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage;
    return storage ?? undefined;
  } catch {
    return undefined;
  }
}

export function resolveLocationSearch(override?: string): string {
  if (override !== undefined) return override;
  try {
    const location = (globalThis as { location?: { search?: string } }).location;
    return location?.search ?? "";
  } catch {
    return "";
  }
}

function resolveProxyValue(raw: string, source: ProxySource): ProxyResolution {
  if (raw.trim() === "") return { kind: "none" };
  const validation = validateProxyUrl(raw);
  if (!validation.ok || !validation.url) {
    return { kind: "invalid", value: raw, error: validation.error ?? "代理地址无效", source };
  }
  return { kind: "configured", url: validation.url, source };
}

export interface ProxyResolutionOptions {
  /** 注入 location.search；缺省读当前页面。 */
  readonly search?: string;
  /** 注入存储；`null` 表示禁用持久化，`undefined` 表示使用 localStorage。 */
  readonly storage?: StorageLike | null;
  /** 注入构建时默认值；缺省读 `VITE_NETWORK_PROXY`。 */
  readonly builtin?: string;
}

export function resolveProxyConfig(options: ProxyResolutionOptions = {}): ProxyResolution {
  const search = options.search ?? resolveLocationSearch();
  const params = new URLSearchParams(search);
  if (params.has(NETWORK_PROXY_QUERY_PARAM)) {
    // 显式 URL 参数优先；空值表示本次强制直连。
    return resolveProxyValue(params.get(NETWORK_PROXY_QUERY_PARAM) ?? "", "query");
  }
  const storage = options.storage === undefined ? resolveBrowserStorage() : options.storage;
  let stored: string | null = null;
  try {
    stored = storage?.getItem(NETWORK_PROXY_STORAGE_KEY) ?? null;
  } catch {
    stored = null;
  }
  if (stored !== null && stored.trim() !== "") return resolveProxyValue(stored, "storage");
  const builtin = options.builtin ?? resolveBuiltinProxyUrl();
  if (builtin.trim() !== "") return resolveProxyValue(builtin, "builtin");
  return { kind: "none" };
}
