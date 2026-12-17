import type { Runtime } from "@gausszhou/j2me-jvm";
import { REFERENCE, WEAK_REFERENCE } from "./RefClasses.ts";

/**
 * `java.lang.ref` 的原生实现。
 *
 * 引用状态存在宿主的 `{ referent }` 对象里：`get()` 读它，`clear()` 置 0。
 * 不自动清除是规范的合法实现（规范允许任意时刻清除），代价见 `SPEC-cldc11.md`。
 */
interface ReferenceState {
  referent: number;
}

function stateOf(runtime: Runtime, handle: number): ReferenceState {
  const state = runtime.hostAt<ReferenceState>(handle);
  if (!state) throw new Error("Reference 缺少宿主状态");
  return state;
}

export function registerRefNatives(runtime: Runtime): void {
  runtime.registerNative(REFERENCE, "<init>", "(Ljava/lang/Object;)V", (runtime_, args) => {
    runtime_.setHost(args[0], { referent: args[1] } satisfies ReferenceState);
    return undefined;
  });
  runtime.registerNative(WEAK_REFERENCE, "<init>", "(Ljava/lang/Object;)V", (runtime_, args) => {
    runtime_.setHost(args[0], { referent: args[1] } satisfies ReferenceState);
    return undefined;
  });
  // get/clear 定义在 Reference 上，WeakReference 继承；两者都注册一遍最省事。
  for (const owner of [REFERENCE, WEAK_REFERENCE]) {
    runtime.registerNative(owner, "get", "()Ljava/lang/Object;", (runtime_, args) =>
      stateOf(runtime_, args[0]).referent,
    );
    runtime.registerNative(owner, "clear", "()V", (runtime_, args) => {
      stateOf(runtime_, args[0]).referent = 0;
      return undefined;
    });
  }
}
