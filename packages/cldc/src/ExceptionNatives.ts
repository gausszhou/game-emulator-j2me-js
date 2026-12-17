import type { Runtime } from "@gausszhou/j2me-jvm";

/** Throwable 家族的原生实现：消息存在 `__message` 字段。 */
export function registerExceptionNatives(runtime: Runtime): void {
  const names = [
    "java/util/EmptyStackException",
    "java/util/NoSuchElementException",
    "java/lang/Throwable",
    "java/lang/Exception",
    "java/lang/Error",
    "java/lang/LinkageError",
    "java/lang/NoClassDefFoundError",
    "java/lang/IncompatibleClassChangeError",
    "java/lang/NoSuchMethodError",
    "java/lang/VirtualMachineError",
    "java/lang/OutOfMemoryError",
    "java/lang/StackOverflowError",
    "java/lang/RuntimeException",
    "java/lang/UnsupportedOperationException",
    "java/lang/NullPointerException",
    "java/lang/IndexOutOfBoundsException",
    "java/lang/ArrayIndexOutOfBoundsException",
    "java/lang/StringIndexOutOfBoundsException",
    "java/lang/ClassCastException",
    "java/lang/InterruptedException",
    "java/lang/IllegalArgumentException",
    "java/lang/IllegalThreadStateException",
    "java/lang/IllegalStateException",
    "java/lang/SecurityException",
    "java/lang/ArithmeticException",
    "java/lang/NegativeArraySizeException",
    "java/lang/NumberFormatException",
    "java/lang/ClassNotFoundException",
    "java/lang/IllegalAccessException",
    "java/lang/InstantiationException",
    "java/lang/ArrayStoreException",
    "java/lang/IllegalMonitorStateException",
  ];

  for (const name of names) {
    runtime.registerNative(name, "<init>", "()V", () => undefined);
    runtime.registerNative(name, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }

  for (const className of ["java/lang/ArrayIndexOutOfBoundsException", "java/lang/StringIndexOutOfBoundsException"]) {
    runtime.registerNative(className, "<init>", "(I)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", runtime_.internString(`Index out of range: ${args[1]}`));
      return undefined;
    });
  }

  runtime.registerNative("java/lang/Throwable", "getMessage", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__message"),
  );
  runtime.registerNative("java/lang/Throwable", "toString", "()Ljava/lang/String;", (runtime_, args) => {
    const message = runtime_.getField(args[0], "__message");
    const className = runtime_.classNameOf(args[0]).replace(/\//g, ".");
    if (message === 0) return runtime_.internString(className);
    return runtime_.allocateString(`${className}: ${runtime_.stringAt(message)}`);
  });
  runtime.registerNative("java/lang/Throwable", "printStackTrace", "()V", (runtime_, args) => {
    const message = runtime_.getField(args[0], "__message");
    const className = runtime_.classNameOf(args[0]).replace(/\//g, ".");
    const text = message === 0 ? className : `${className}: ${runtime_.stringAt(message)}`;
    const stack = runtime_.getField(args[0], "__stack");
    const frames = stack === 0 ? "" : `\n\tat ${runtime_.stringAt(stack)}`;
    runtime_.writeOut(`${text}${frames}\n`);
    return undefined;
  });
}
