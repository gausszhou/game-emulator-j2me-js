import type { ClassFile } from "@gausszhou/j2me-jvm";
import { coreClass, nativeMethod } from "./CoreClasses.ts";

/** `System.out` / `System.err` 的最小 PrintStream。 */
export function createPrintClasses(): ClassFile[] {
  return [
    coreClass("java/io/PrintStream", "java/io/OutputStream", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/io/OutputStream;)V"),
      nativeMethod("println", "()V"),
      nativeMethod("println", "(Ljava/lang/String;)V"),
      nativeMethod("println", "(Ljava/lang/Object;)V"),
      nativeMethod("println", "(J)V"),
      nativeMethod("println", "(F)V"),
      nativeMethod("println", "(D)V"),
      nativeMethod("println", "(I)V"),
      nativeMethod("println", "(C)V"),
      nativeMethod("println", "(Z)V"),
      nativeMethod("println", "([C)V"),
      nativeMethod("print", "(Ljava/lang/String;)V"),
      nativeMethod("print", "(J)V"),
      nativeMethod("print", "(F)V"),
      nativeMethod("print", "(D)V"),
      nativeMethod("print", "(Ljava/lang/Object;)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("print", "(I)V"),
      nativeMethod("print", "(C)V"),
      nativeMethod("print", "(Z)V"),
      nativeMethod("print", "([C)V"),
      nativeMethod("write", "(I)V"),
      nativeMethod("checkError", "()Z"),
      nativeMethod("setError", "()V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
  ];
}
