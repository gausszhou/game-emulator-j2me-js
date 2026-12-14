import type { Runtime } from "@gausszhou/jvm";

export function registerThreadNatives(runtime: Runtime): void {
  runtime.registerNative("java/lang/Thread", "<init>", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__runnable", args[1]);
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "start", "()V", (runtime_, args) => {
    runtime_.requestThreadStart(args[0]);
    return undefined;
  });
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
