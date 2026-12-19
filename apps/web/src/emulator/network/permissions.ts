/**
 * 按套件与 origin 的联网授权（ADR-0048 / ADR-0049）。
 *
 * 授权记录持久化在 localStorage；「本次运行」与取消状态只存在内存里。
 * 弹窗全局串行，一次只展示一个；同一「套件 + origin」的并发请求共享该弹窗。
 * 未接入授权界面时默认拒绝（fail closed）。
 */

import { NetworkError, diagnostics } from "@gausszhou/j2me";
import {
  NETWORK_GRANTS_STORAGE_KEY,
  resolveBrowserStorage,
  type StorageLike,
} from "./config.ts";
import { normalizeOrigin } from "./url.ts";

export type GrantChoice = "once" | "session" | "always" | "deny";

export interface NetworkSuite {
  /** 套件身份：OS 模式为 app.uid，直接模式为 sha1(jar) 前 8 字节。 */
  readonly id: string;
  readonly name?: string;
  readonly vendor?: string;
}

export interface StoredNetworkGrant {
  readonly suiteId: string;
  readonly origin: string;
  readonly suiteName?: string;
  readonly vendor?: string;
  readonly grantedAt: number;
}

export interface NetworkPrompt {
  readonly suite: NetworkSuite;
  readonly origin: string;
}

export interface NetworkPromptHandle {
  /** `choice` 决定本次授权的处理方式；拒绝或取消都应最终给出结果。 */
  readonly result: Promise<GrantChoice>;
  /** 会话结束时撤销仍显示在界面上的询问。 */
  cancel(): void;
}

export type NetworkPromptHandler = (prompt: NetworkPrompt) => NetworkPromptHandle;

export interface NetworkAuthorizationHandle {
  readonly decision: Promise<void>;
  cancel(): void;
}

/** 宿主网络会话中可被撤销/卸载打断的部分。 */
export interface RevocableNetworkSession {
  readonly suiteId: string;
  cancelOrigin(origin: string): void;
  /** 取消该会话全部在途/排队请求（撤销全部或卸载套件时使用）。 */
  cancelAll?(): void;
}

interface Waiter {
  readonly suite: NetworkSuite;
  readonly origin: string;
  readonly session: object;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  done: boolean;
}

interface ActivePrompt {
  readonly suite: NetworkSuite;
  readonly origin: string;
  readonly waiters: Waiter[];
  readonly handle: NetworkPromptHandle;
}

interface SessionGrants {
  readonly suiteId: string;
  readonly origins: Set<string>;
}

export interface NetworkPermissionControllerOptions {
  /** 注入存储；`null` 表示不持久化，`undefined` 表示使用 localStorage。 */
  readonly storage?: StorageLike | null;
  readonly now?: () => number;
  readonly promptHandler?: NetworkPromptHandler;
}

function grantKey(suiteId: string, origin: string): string {
  return `${suiteId}\u0000${origin}`;
}

function loadGrants(storage: StorageLike | undefined): StoredNetworkGrant[] {
  if (!storage) return [];
  let raw: string | null;
  try {
    raw = storage.getItem(NETWORK_GRANTS_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const list = (parsed as { grants?: unknown }).grants;
  if (!Array.isArray(list)) return [];
  const grants: StoredNetworkGrant[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const value = item as Record<string, unknown>;
    if (typeof value.suiteId !== "string" || value.suiteId === "") continue;
    if (typeof value.origin !== "string") continue;
    // 只接受归一后的 http/https origin，避免坏数据扩大授权范围。
    if (normalizeOrigin(value.origin) !== value.origin) continue;
    const suiteName = typeof value.suiteName === "string" ? value.suiteName : undefined;
    const vendor = typeof value.vendor === "string" ? value.vendor : undefined;
    const grantedAt =
      typeof value.grantedAt === "number" && Number.isFinite(value.grantedAt)
        ? value.grantedAt
        : 0;
    grants.push({
      suiteId: value.suiteId,
      origin: value.origin,
      ...(suiteName !== undefined ? { suiteName } : {}),
      ...(vendor !== undefined ? { vendor } : {}),
      grantedAt,
    });
  }
  return grants;
}

export class NetworkPermissionController {
  private readonly storage: StorageLike | undefined;
  private readonly now: () => number;
  private promptHandler: NetworkPromptHandler | undefined;
  private readonly grants = new Map<string, StoredNetworkGrant>();
  private readonly sessionGrants = new Map<object, SessionGrants>();
  private readonly sessions = new Map<object, RevocableNetworkSession>();
  private readonly waiters: Waiter[] = [];
  private activePrompt: ActivePrompt | undefined;

  constructor(options: NetworkPermissionControllerOptions = {}) {
    this.storage =
      options.storage === null
        ? undefined
        : options.storage === undefined
          ? resolveBrowserStorage()
          : options.storage;
    this.now = options.now ?? (() => Date.now());
    this.promptHandler = options.promptHandler;
    for (const grant of loadGrants(this.storage)) {
      this.grants.set(grantKey(grant.suiteId, grant.origin), grant);
    }
  }

  setPromptHandler(handler: NetworkPromptHandler | undefined): void {
    this.promptHandler = handler;
  }

  hasPersistentGrant(suiteId: string, origin: string): boolean {
    return this.grants.has(grantKey(suiteId, origin));
  }

  listGrants(): StoredNetworkGrant[] {
    return [...this.grants.values()]
      .map((grant) => ({ ...grant }))
      .sort((a, b) => {
        const left = a.suiteName ?? a.suiteId;
        const right = b.suiteName ?? b.suiteId;
        return left.localeCompare(right) || a.origin.localeCompare(b.origin);
      });
  }

  /** 注册一个活动会话，撤销/卸载时可通知它取消在途请求。 */
  registerSession(session: object, record: RevocableNetworkSession): () => void {
    this.sessions.set(session, record);
    return () => this.unregisterSession(session);
  }

  unregisterSession(session: object): void {
    this.cancelSession(session);
    this.sessions.delete(session);
  }

  requestAuthorization(
    suite: NetworkSuite,
    origin: string,
    session: object,
  ): NetworkAuthorizationHandle {
    if (this.isGranted(suite.id, origin, session)) {
      return { decision: Promise.resolve(), cancel: () => undefined };
    }
    let settleResolve!: () => void;
    let settleReject!: (error: Error) => void;
    const decision = new Promise<void>((resolve, reject) => {
      settleResolve = resolve;
      settleReject = reject;
    });
    const waiter: Waiter = {
      suite,
      origin,
      session,
      resolve: settleResolve,
      reject: settleReject,
      done: false,
    };
    this.waiters.push(waiter);
    const cancel = (): void => {
      if (waiter.done) return;
      this.removeWaiter(waiter);
      this.finishWaiter(waiter, new NetworkError("denied", "联网授权已取消"));
      this.cancelPromptIfEmpty();
      this.pump();
    };
    this.pump();
    return { decision, cancel };
  }

  /** 撤销某套件对某 origin 的持久化授权，并打断该套件的在用请求。 */
  revokeGrant(suiteId: string, origin: string): void {
    const removed = this.grants.delete(grantKey(suiteId, origin));
    for (const entry of this.sessionGrants.values()) {
      if (entry.suiteId === suiteId) entry.origins.delete(origin);
    }
    this.rejectWaiters(suiteId, origin, new NetworkError("denied", "联网授权已撤销"));
    for (const record of this.sessions.values()) {
      if (record.suiteId === suiteId) record.cancelOrigin(origin);
    }
    if (removed) this.persist();
  }

  /** 清除所有持久化与会话授权，并打断全部在用请求。 */
  revokeAll(): void {
    this.grants.clear();
    this.sessionGrants.clear();
    for (const record of this.sessions.values()) record.cancelAll?.();
    this.rejectAllWaiters(new NetworkError("denied", "联网授权已全部撤销"));
    this.persist();
  }

  /** 卸载套件：清除它的全部授权并打断其会话的在用请求。 */
  removeSuite(suiteId: string): void {
    let changed = false;
    for (const [key, grant] of [...this.grants.entries()]) {
      if (grant.suiteId !== suiteId) continue;
      this.grants.delete(key);
      changed = true;
    }
    for (const [session, entry] of [...this.sessionGrants.entries()]) {
      if (entry.suiteId === suiteId) this.sessionGrants.delete(session);
    }
    for (const record of this.sessions.values()) {
      if (record.suiteId === suiteId) record.cancelAll?.();
    }
    this.rejectWaitersForSuite(suiteId, new NetworkError("denied", "套件已卸载"));
    if (changed) this.persist();
  }

  private isGranted(suiteId: string, origin: string, session: object): boolean {
    if (this.grants.has(grantKey(suiteId, origin))) return true;
    const entry = this.sessionGrants.get(session);
    return entry !== undefined && entry.suiteId === suiteId && entry.origins.has(origin);
  }

  private addPersistentGrant(suite: NetworkSuite, origin: string): void {
    const existing = this.grants.get(grantKey(suite.id, origin));
    const grant: StoredNetworkGrant = {
      suiteId: suite.id,
      origin,
      ...(suite.name !== undefined ? { suiteName: suite.name } : {}),
      ...(suite.vendor !== undefined ? { vendor: suite.vendor } : {}),
      grantedAt: existing?.grantedAt ?? this.now(),
    };
    this.grants.set(grantKey(suite.id, origin), grant);
    this.persist();
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(
        NETWORK_GRANTS_STORAGE_KEY,
        JSON.stringify({ version: 1, grants: [...this.grants.values()] }),
      );
    } catch {
      diagnostics.warn("network", "保存网络授权失败", {});
    }
  }

  private finishWaiter(waiter: Waiter, error?: Error): void {
    if (waiter.done) return;
    waiter.done = true;
    if (error) waiter.reject(error);
    else waiter.resolve();
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter);
    if (index >= 0) this.waiters.splice(index, 1);
  }

  private cancelSession(session: object): void {
    this.sessionGrants.delete(session);
    for (const waiter of [...this.waiters]) {
      if (waiter.session !== session) continue;
      this.removeWaiter(waiter);
      this.finishWaiter(waiter, new NetworkError("denied", "联网会话已结束"));
    }
    const active = this.activePrompt;
    if (active) {
      for (const waiter of active.waiters) {
        if (waiter.session === session) {
          this.finishWaiter(waiter, new NetworkError("denied", "联网会话已结束"));
        }
      }
      if (active.waiters.every((waiter) => waiter.done)) {
        this.activePrompt = undefined;
        this.cancelHandle(active.handle);
      }
    }
    this.pump();
  }

  private cancelHandle(handle: NetworkPromptHandle): void {
    try {
      handle.cancel();
    } catch {
      // UI 取消失败不能阻塞队列继续推进
    }
  }

  private cancelPromptIfEmpty(): void {
    const active = this.activePrompt;
    if (!active) return;
    if (!active.waiters.every((waiter) => waiter.done)) return;
    this.activePrompt = undefined;
    this.cancelHandle(active.handle);
  }

  private rejectWaiters(suiteId: string, origin: string, error: NetworkError): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.suite.id !== suiteId || waiter.origin !== origin) continue;
      this.removeWaiter(waiter);
      this.finishWaiter(waiter, error);
    }
    const active = this.activePrompt;
    if (active && active.suite.id === suiteId && active.origin === origin) {
      for (const waiter of active.waiters) this.finishWaiter(waiter, error);
      this.cancelPromptIfEmpty();
    }
    this.pump();
  }

  private rejectWaitersForSuite(suiteId: string, error: NetworkError): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.suite.id !== suiteId) continue;
      this.removeWaiter(waiter);
      this.finishWaiter(waiter, error);
    }
    const active = this.activePrompt;
    if (active && active.suite.id === suiteId) {
      for (const waiter of active.waiters) this.finishWaiter(waiter, error);
      this.cancelPromptIfEmpty();
    }
    this.pump();
  }

  private rejectAllWaiters(error: NetworkError): void {
    for (const waiter of this.waiters.splice(0)) this.finishWaiter(waiter, error);
    const active = this.activePrompt;
    if (active) {
      for (const waiter of active.waiters) this.finishWaiter(waiter, error);
      this.activePrompt = undefined;
      this.cancelHandle(active.handle);
    }
  }

  private pump(): void {
    if (this.activePrompt) return;
    while (this.waiters.length > 0) {
      const first = this.waiters[0]!;
      if (first.done) {
        this.waiters.shift();
        continue;
      }
      if (this.isGranted(first.suite.id, first.origin, first.session)) {
        this.waiters.shift();
        this.finishWaiter(first);
        continue;
      }
      // 同一「套件 + origin」的并发请求共享一次弹窗。
      const group: Waiter[] = [];
      for (let index = 0; index < this.waiters.length; ) {
        const waiter = this.waiters[index]!;
        if (waiter.done) {
          this.waiters.splice(index, 1);
          continue;
        }
        if (waiter.suite.id === first.suite.id && waiter.origin === first.origin) {
          this.waiters.splice(index, 1);
          group.push(waiter);
        } else {
          index += 1;
        }
      }
      if (group.length === 0) continue;
      if (!this.promptHandler) {
        const error = new NetworkError("denied", "当前没有可用的联网授权界面");
        for (const waiter of group) this.finishWaiter(waiter, error);
        continue;
      }
      let handle: NetworkPromptHandle;
      try {
        handle = this.promptHandler({ suite: first.suite, origin: first.origin });
      } catch (error) {
        const failure = new NetworkError(
          "denied",
          `打开联网授权界面失败：${error instanceof Error ? error.message : String(error)}`,
        );
        for (const waiter of group) this.finishWaiter(waiter, failure);
        continue;
      }
      const active: ActivePrompt = {
        suite: first.suite,
        origin: first.origin,
        waiters: group,
        handle,
      };
      this.activePrompt = active;
      handle.result.then(
        (choice) => this.finishPrompt(active, choice),
        () => this.finishPrompt(active, "deny"),
      );
      return;
    }
  }

  private finishPrompt(active: ActivePrompt, choice: GrantChoice): void {
    // 弹窗可能已被会话结束/撤销取消，结果不再生效。
    if (this.activePrompt !== active) return;
    this.activePrompt = undefined;
    const live = active.waiters.filter((waiter) => !waiter.done);
    if (choice === "always") {
      this.addPersistentGrant(active.suite, active.origin);
      for (const waiter of live) this.finishWaiter(waiter);
    } else if (choice === "session") {
      for (const waiter of live) {
        let entry = this.sessionGrants.get(waiter.session);
        if (!entry || entry.suiteId !== active.suite.id) {
          entry = { suiteId: active.suite.id, origins: new Set() };
          this.sessionGrants.set(waiter.session, entry);
        }
        entry.origins.add(active.origin);
        this.finishWaiter(waiter);
      }
    } else if (choice === "once") {
      const [first, ...rest] = live;
      if (first) this.finishWaiter(first);
      // 其余请求重新排队，逐个再问，避免一次「仅本次」放行多条连接。
      if (rest.length > 0) this.waiters.unshift(...rest);
    } else {
      const error = new NetworkError("denied", `用户拒绝访问 ${active.origin}`);
      for (const waiter of live) this.finishWaiter(waiter, error);
    }
    this.pump();
  }
}
