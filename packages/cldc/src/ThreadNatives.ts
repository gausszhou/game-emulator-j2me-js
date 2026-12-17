import type { Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";

export function registerThreadNatives(runtime: Runtime): void {
  runtime.registerNative("java/lang/Thread", "<init>", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "<init>", "(Ljava/lang/Runnable;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__runnable", args[1]);
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__name", args[1]);
    return undefined;
  });
  runtime.registerNative(
    "java/lang/Thread",
    "<init>",
    "(Ljava/lang/Runnable;Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__runnable", args[1]);
      runtime_.setField(args[0], "__name", args[2]);
      return undefined;
    },
  );
  runtime.registerNative("java/lang/Thread", "start", "()V", (runtime_, args) => {
    runtime_.requestThreadStart(args[0]);
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "run", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "isAlive", "()Z", () => 1);
  runtime.registerNative("java/lang/Thread", "join", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "interrupt", "()V", () => undefined);
  runtime.registerNative("java/lang/Thread", "setName", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__name", args[1]);
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "getName", "()Ljava/lang/String;", (runtime_, args) => {
    const name = runtime_.getField(args[0], "__name");
    return name === 0 ? runtime_.internString("main") : name;
  });
  runtime.registerNative("java/lang/Thread", "toString", "()Ljava/lang/String;", (runtime_, args) => {
    const name = runtime_.getField(args[0], "__name");
    const label = name === 0 ? "main" : runtime_.stringAt(name);
    const priority = runtime_.getField(args[0], "__priority") || 5;
    return runtime_.internString(`Thread[${label},${priority},main]`);
  });
  runtime.registerNative("java/lang/Thread", "setPriority", "(I)V", (runtime_, args) => {
    // 规范：优先级必须在 MIN_PRIORITY(1)..MAX_PRIORITY(10)。调度器不按优先级抢占，
    // 但 getPriority() 必须读回设置值，否则游戏读取优先级做逻辑判断时会出错。
    const priority = args[1];
    if (priority < 1 || priority > 10) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Thread.setPriority 优先级越界：${priority}`);
    }
    runtime_.setField(args[0], "__priority", priority);
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "getPriority", "()I", (runtime_, args) => {
    const priority = runtime_.getField(args[0], "__priority");
    return priority === 0 ? 5 : priority;
  });
  runtime.registerNative("java/lang/Thread", "sleep", "(J)V", (runtime_, args) => {
    // 规范：负值抛 IllegalArgumentException。宿主直接调原生时也要拦住，
    // 不能只依赖解释器里的 invokestatic 特例。
    if (args[0] < 0 || args[0] * 4294967296 + (args[1] >>> 0) < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "Thread.sleep 的毫秒数为负");
    }
    return undefined;
  });
  runtime.registerNative("java/lang/Thread", "yield", "()V", () => undefined);
  // 同一线程多次调用必须返回同一实例。Java 层的调用由解释器按线程特判
  // （见 Interpreter 的 invokestatic 分支）；这里缓存一份供宿主直接调用。
  const currentThreads = new WeakMap<Runtime, number>();
  runtime.registerNative("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;", (runtime_) => {
    let handle = currentThreads.get(runtime_);
    if (handle === undefined) {
      handle = runtime_.allocateNative("java/lang/Thread", {});
      currentThreads.set(runtime_, handle);
    }
    return handle;
  });
  // 解释器执行字节码时会按实际存活线程数返回并处理 exit()；这两个原生注册
  // 是给宿主直接调用/自检用的兜底实现。
  runtime.registerNative("java/lang/Thread", "activeCount", "()I", () => 1);
  runtime.registerNative("java/lang/Thread", "exit", "()V", () => undefined);
  runtime.setStatic(runtime.staticKey("java/lang/Thread", "MIN_PRIORITY", "I"), 1);
  runtime.setStatic(runtime.staticKey("java/lang/Thread", "NORM_PRIORITY", "I"), 5);
  runtime.setStatic(runtime.staticKey("java/lang/Thread", "MAX_PRIORITY", "I"), 10);
}
