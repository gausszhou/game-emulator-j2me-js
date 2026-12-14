import { type ClassFile } from "@gausszhou/j2me-jvm";
import { ABSTRACT, PUBLIC, coreClass, nativeMethod } from "./CoreClasses.ts";

/** 线程与 Runnable 的最小占位（调度器在 M2 后续实现）。 */
export function createThreadClasses(): ClassFile[] {
  return [
    coreClass("java/lang/Runnable", "java/lang/Object", [
      {
        access: PUBLIC | ABSTRACT,
        name: "run",
        descriptor: "()V",
        attributes: [],
        code: null,
      },
    ], PUBLIC | ABSTRACT),
    coreClass("java/lang/Thread", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/Runnable;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/Runnable;Ljava/lang/String;)V"),
      nativeMethod("start", "()V"),
      nativeMethod("run", "()V"),
      nativeMethod("isAlive", "()Z"),
      nativeMethod("join", "()V"),
      nativeMethod("interrupt", "()V"),
      nativeMethod("setName", "(Ljava/lang/String;)V"),
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("setPriority", "(I)V"),
      nativeMethod("getPriority", "()I"),
      nativeMethod("sleep", "(J)V", true),
      nativeMethod("yield", "()V", true),
      nativeMethod("currentThread", "()Ljava/lang/Thread;", true),
      nativeMethod("activeCount", "()I", true),
      nativeMethod("exit", "()V"),
    ]),
  ];
}
