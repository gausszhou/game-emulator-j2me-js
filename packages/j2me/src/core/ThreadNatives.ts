import type { Runtime } from "../Runtime.ts";

export function registerThreadNatives(runtime: Runtime): void {
  runtime.registerNative("java/lang/Thread", "<init>", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V", () => undefined);
  // 单线程占位：start 暂不真正调度，等 M2 的协作调度器接管。
  runtime.registerNative("java/lang/Thread", "start", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "run", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "isAlive", "()Z", () => 1);
  runtime.registerNative("java/lang/Thread", "join", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "interrupt", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "setName", "(Ljava/lang/String;)V", () => undefined);
  runtime.registerNative("java/lang/Thread", "getName", "()Ljava/lang/String;", (runtime_) =>
    runtime_.internString("main"),
  );
  runtime.registerNative("java/lang/Thread", "setPriority", "(I)V", () => undefined);
  runtime.registerNative("java/lang/Thread", "getPriority", "()I", () => 5);
  runtime.registerNative("java/lang/Thread", "sleep", "(J)V", () => undefined);
  runtime.registerNative("java/lang/Thread", "yield", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;", (runtime_) =>
    runtime_.allocateNative("java/lang/Thread", {}),
  );
}
