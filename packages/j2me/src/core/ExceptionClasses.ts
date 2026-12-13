import { type ClassFile } from "../ClassFile.ts";
import { coreClass, nativeMethod } from "./CoreClasses.ts";

/**
 * 异常类族（M1.4）。
 *
 * 只提供构造器与 `getMessage` / `toString` / `printStackTrace`，足够让
 * Java 代码 `new Exception("...")` + `athrow` + `catch` 走通。栈回溯快照
 * 留到 M2 的 `getStackTrace`。
 */
function exceptionClass(name: string, superName: string): ClassFile {
  return coreClass(name, superName, [
    nativeMethod("<init>", "()V"),
    nativeMethod("<init>", "(Ljava/lang/String;)V"),
  ]);
}

export function createExceptionClasses(): ClassFile[] {
  return [
    coreClass("java/lang/Throwable", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("getMessage", "()Ljava/lang/String;"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("printStackTrace", "()V"),
    ]),
    exceptionClass("java/lang/Exception", "java/lang/Throwable"),
    exceptionClass("java/lang/RuntimeException", "java/lang/Exception"),
    exceptionClass("java/lang/NullPointerException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/IndexOutOfBoundsException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/ArrayIndexOutOfBoundsException", "java/lang/IndexOutOfBoundsException"),
    exceptionClass("java/lang/StringIndexOutOfBoundsException", "java/lang/IndexOutOfBoundsException"),
    exceptionClass("java/lang/ClassCastException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/InterruptedException", "java/lang/Exception"),
    exceptionClass("java/lang/IllegalArgumentException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/IllegalStateException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/ArithmeticException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/NegativeArraySizeException", "java/lang/RuntimeException"),
  ];
}
