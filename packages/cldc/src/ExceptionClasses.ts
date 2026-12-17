import { type ClassFile } from "@gausszhou/j2me-jvm";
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
    // CLDC 必需：空栈 pop / peek 时抛它。
    exceptionClass("java/util/EmptyStackException", "java/lang/RuntimeException"),
    // Vector.firstElement/lastElement 与 Enumeration.nextElement 在空集合上抛它
    exceptionClass("java/util/NoSuchElementException", "java/lang/RuntimeException"),
    coreClass("java/lang/Throwable", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("getMessage", "()Ljava/lang/String;"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("printStackTrace", "()V"),
    ]),
    exceptionClass("java/lang/Exception", "java/lang/Throwable"),
    // Error 分支：与 Exception 分开，MIDlet 的 `catch (Exception)` 不应吞掉它们。
    exceptionClass("java/lang/Error", "java/lang/Throwable"),
    exceptionClass("java/lang/LinkageError", "java/lang/Error"),
    exceptionClass("java/lang/NoClassDefFoundError", "java/lang/LinkageError"),
    exceptionClass("java/lang/IncompatibleClassChangeError", "java/lang/LinkageError"),
    exceptionClass("java/lang/NoSuchMethodError", "java/lang/IncompatibleClassChangeError"),
    exceptionClass("java/lang/VirtualMachineError", "java/lang/Error"),
    exceptionClass("java/lang/OutOfMemoryError", "java/lang/VirtualMachineError"),
    exceptionClass("java/lang/StackOverflowError", "java/lang/VirtualMachineError"),
    exceptionClass("java/lang/RuntimeException", "java/lang/Exception"),
    exceptionClass("java/lang/UnsupportedOperationException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/NullPointerException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/IndexOutOfBoundsException", "java/lang/RuntimeException"),
    coreClass("java/lang/ArrayIndexOutOfBoundsException", "java/lang/IndexOutOfBoundsException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(I)V"),
    ]),
    coreClass("java/lang/StringIndexOutOfBoundsException", "java/lang/IndexOutOfBoundsException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(I)V"),
    ]),
    exceptionClass("java/lang/ClassCastException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/InterruptedException", "java/lang/Exception"),
    exceptionClass("java/lang/IllegalArgumentException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/IllegalThreadStateException", "java/lang/IllegalArgumentException"),
    exceptionClass("java/lang/IllegalStateException", "java/lang/RuntimeException"),
    // 权限检查失败；JAR 在受限环境里访问受保护资源时会抛它。
    exceptionClass("java/lang/SecurityException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/ArithmeticException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/NegativeArraySizeException", "java/lang/RuntimeException"),
    // CLDC 必需：parseInt/parseLong 非法输入时抛它（继承 IllegalArgumentException）。
    exceptionClass("java/lang/NumberFormatException", "java/lang/IllegalArgumentException"),
    // Class.forName / Class.newInstance 的规范错误类型
    exceptionClass("java/lang/ClassNotFoundException", "java/lang/Exception"),
    exceptionClass("java/lang/IllegalAccessException", "java/lang/Exception"),
    exceptionClass("java/lang/InstantiationException", "java/lang/Exception"),
    exceptionClass("java/lang/ArrayStoreException", "java/lang/RuntimeException"),
    exceptionClass("java/lang/IllegalMonitorStateException", "java/lang/RuntimeException"),
  ];
}
