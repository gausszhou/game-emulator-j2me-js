import { NetworkError } from "@gausszhou/j2me";
import { describe, expect, it, vi } from "vitest";
import {
  NETWORK_GRANTS_STORAGE_KEY,
  NetworkPermissionController,
  type GrantChoice,
  type NetworkPrompt,
  type NetworkPromptHandler,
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
  choose(choice: GrantChoice, index?: number): void;
  readonly cancelled: boolean[];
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

const SUITE = { id: "0123456789abcdef", name: "测试游戏", vendor: "测试厂商" };
const ORIGIN = "http://game.example";

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function makeController(storage: StorageLike | null, prompt?: ControlledPrompt) {
  return new NetworkPermissionController({
    storage,
    now: () => 1000,
    ...(prompt ? { promptHandler: prompt.handler } : {}),
  });
}

describe("联网授权控制器", () => {
  it("没有授权界面时默认拒绝", async () => {
    const controller = makeController(null);
    const session = {};
    const handle = controller.requestAuthorization(SUITE, ORIGIN, session);
    await expect(handle.decision).rejects.toBeInstanceOf(NetworkError);
    await expect(handle.decision).rejects.toMatchObject({ kind: "denied" });
  });

  it("「始终允许」持久化并按套件 + origin 隔离", async () => {
    const storage = new MemoryStorage();
    const prompt = controlledPrompt();
    const controller = makeController(storage, prompt);
    const session = {};
    const handle = controller.requestAuthorization(SUITE, ORIGIN, session);
    expect(prompt.prompts).toHaveLength(1);
    expect(prompt.prompts[0]).toMatchObject({ suite: SUITE, origin: ORIGIN });
    prompt.choose("always");
    await handle.decision;
    expect(controller.hasPersistentGrant(SUITE.id, ORIGIN)).toBe(true);
    expect(controller.listGrants()).toEqual([
      { suiteId: SUITE.id, origin: ORIGIN, suiteName: SUITE.name, vendor: SUITE.vendor, grantedAt: 1000 },
    ]);

    // 重新加载同一存储后仍有效，无需弹窗。
    const reloaded = makeController(storage, controlledPrompt());
    const again = reloaded.requestAuthorization(SUITE, ORIGIN, {});
    await expect(again.decision).resolves.toBeUndefined();
    // 不同套件、不同 origin 不共享授权。
    const otherSuite = makeController(storage, controlledPrompt());
    const otherHandle = otherSuite.requestAuthorization({ id: "ffffffffffffffff" }, ORIGIN, {});
    await flush();
    expect(otherHandle.decision).toBeInstanceOf(Promise);
  });

  it("非法持久化记录被忽略", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      NETWORK_GRANTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        grants: [
          { suiteId: "abc", origin: "http://game.example", grantedAt: 1 },
          { suiteId: "abc", origin: "http://game.example/path", grantedAt: 1 },
          { suiteId: "", origin: "http://game.example", grantedAt: 1 },
          null,
          { suiteId: "def", origin: "ftp://game.example", grantedAt: 1 },
        ],
      }),
    );
    expect(makeController(storage).listGrants()).toEqual([
      { suiteId: "abc", origin: "http://game.example", grantedAt: 1 },
    ]);
  });

  it("同一套件 + origin 的并发请求共享一次弹窗，「始终允许」放行全部", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const session = {};
    const first = controller.requestAuthorization(SUITE, ORIGIN, session);
    const second = controller.requestAuthorization(SUITE, ORIGIN, session);
    expect(prompt.prompts).toHaveLength(1);
    prompt.choose("always");
    await Promise.all([first.decision, second.decision]);
  });

  it("「本次运行」只对当前会话生效，会话结束即失效", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const sessionA = {};
    const sessionB = {};
    const first = controller.requestAuthorization(SUITE, ORIGIN, sessionA);
    prompt.choose("session");
    await first.decision;
    const second = controller.requestAuthorization(SUITE, ORIGIN, sessionA);
    await expect(second.decision).resolves.toBeUndefined();
    expect(prompt.prompts).toHaveLength(1);

    const fromB = controller.requestAuthorization(SUITE, ORIGIN, sessionB);
    expect(prompt.prompts).toHaveLength(2);
    controller.unregisterSession(sessionA);
    const afterClose = controller.requestAuthorization(SUITE, ORIGIN, sessionA);
    expect(prompt.prompts).toHaveLength(2); // 新请求排队，等待当前弹窗
    prompt.choose("deny");
    await expect(fromB.decision).rejects.toMatchObject({ kind: "denied" });
    expect(prompt.prompts).toHaveLength(3);
    prompt.choose("deny");
    await expect(afterClose.decision).rejects.toMatchObject({ kind: "denied" });
  });

  it("「仅本次」只放行一个请求，其余重新弹窗；「拒绝」拒绝当前弹窗的全部请求", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const session = {};
    const first = controller.requestAuthorization(SUITE, ORIGIN, session);
    const second = controller.requestAuthorization(SUITE, ORIGIN, session);
    const third = controller.requestAuthorization(SUITE, ORIGIN, session);
    prompt.choose("once");
    await expect(first.decision).resolves.toBeUndefined();
    await flush();
    expect(prompt.prompts).toHaveLength(2);

    prompt.choose("deny");
    await expect(second.decision).rejects.toMatchObject({ kind: "denied" });
    await expect(third.decision).rejects.toMatchObject({ kind: "denied" });
    expect(prompt.prompts).toHaveLength(2);
  });

  it("不同 origin 的询问串行进行", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const session = {};
    const first = controller.requestAuthorization(SUITE, "http://a.example", session);
    const second = controller.requestAuthorization(SUITE, "http://b.example", session);
    expect(prompt.prompts.map((item) => item.origin)).toEqual(["http://a.example"]);
    prompt.choose("always");
    await first.decision;
    expect(prompt.prompts.map((item) => item.origin)).toEqual(["http://a.example", "http://b.example"]);
    prompt.choose("always");
    await second.decision;
  });

  it("取消授权等待会拒绝并撤销当前弹窗", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const session = {};
    const handle = controller.requestAuthorization(SUITE, ORIGIN, session);
    expect(prompt.prompts).toHaveLength(1);
    handle.cancel();
    await expect(handle.decision).rejects.toMatchObject({ kind: "denied" });
    expect(prompt.cancelled[0]).toBe(true);
  });

  it("会话结束会拒绝它的未决请求并推进到下一个弹窗", async () => {
    const prompt = controlledPrompt();
    const controller = makeController(null, prompt);
    const sessionA = {};
    const sessionB = {};
    const first = controller.requestAuthorization(SUITE, ORIGIN, sessionA);
    const second = controller.requestAuthorization(SUITE, ORIGIN, sessionB);
    controller.unregisterSession(sessionA);
    await expect(first.decision).rejects.toMatchObject({ kind: "denied" });
    expect(prompt.prompts).toHaveLength(2);
    expect(prompt.prompts[1]?.origin).toBe(ORIGIN);
    prompt.choose("always");
    await second.decision;
  });

  it("撤销授权会删除记录、打断等待并通知活动会话取消", async () => {
    const storage = new MemoryStorage();
    const prompt = controlledPrompt();
    const controller = makeController(storage, prompt);
    const session = {};
    const cancelOrigin = vi.fn();
    const cancelAll = vi.fn();
    controller.registerSession(session, { suiteId: SUITE.id, cancelOrigin, cancelAll });
    // 先授予「本次运行」与持久化授权。
    const initial = controller.requestAuthorization(SUITE, ORIGIN, session);
    prompt.choose("always");
    await initial.decision;

    const waiting = controller.requestAuthorization(SUITE, "http://other.example", session);
    controller.revokeGrant(SUITE.id, ORIGIN);
    expect(controller.hasPersistentGrant(SUITE.id, ORIGIN)).toBe(false);
    expect(cancelOrigin).toHaveBeenCalledWith(ORIGIN);
    expect(storage.getItem(NETWORK_GRANTS_STORAGE_KEY)).toContain('"grants":[]');
    // other.example 的弹窗仍在等用户决定。
    prompt.choose("deny");
    await expect(waiting.decision).rejects.toMatchObject({ kind: "denied" });
  });

  it("撤销全部与卸载套件会取消会话请求并清理授权", async () => {
    const storage = new MemoryStorage();
    const prompt = controlledPrompt();
    const controller = makeController(storage, prompt);
    const sessionA = {};
    const sessionB = {};
    const cancelOriginA = vi.fn();
    const cancelAllA = vi.fn();
    const cancelAllB = vi.fn();
    controller.registerSession(sessionA, {
      suiteId: SUITE.id,
      cancelOrigin: cancelOriginA,
      cancelAll: cancelAllA,
    });
    controller.registerSession(sessionB, {
      suiteId: "ffffffffffffffff",
      cancelOrigin: vi.fn(),
      cancelAll: cancelAllB,
    });
    const first = controller.requestAuthorization(SUITE, ORIGIN, sessionA);
    prompt.choose("always");
    await first.decision;

    controller.removeSuite(SUITE.id);
    expect(controller.listGrants()).toEqual([]);
    expect(cancelAllA).toHaveBeenCalledTimes(1);
    expect(cancelAllB).not.toHaveBeenCalled();

    controller.revokeAll();
    expect(cancelAllB).toHaveBeenCalledTimes(1);
    expect(storage.getItem(NETWORK_GRANTS_STORAGE_KEY)).toContain('"grants":[]');
  });

  it("存储写入失败时仍保留内存中的授权", async () => {
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => undefined,
    };
    const prompt = controlledPrompt();
    const controller = makeController(storage, prompt);
    const handle = controller.requestAuthorization(SUITE, ORIGIN, {});
    prompt.choose("always");
    await expect(handle.decision).resolves.toBeUndefined();
    expect(controller.hasPersistentGrant(SUITE.id, ORIGIN)).toBe(true);
  });
});
