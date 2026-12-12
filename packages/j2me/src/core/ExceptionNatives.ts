import type { Runtime } from "../Runtime.ts";

/** Throwable 家族的原生实现：消息存在 `__message` 字段。 */
export function registerExceptionNatives(runtime: Runtime): void {
  const names = [
    "java/lang/Throwable",
    "java/lang/Exception",
    "java/lang/RuntimeException",
    "java/lang/NullPointerException",
    "java/lang/IndexOutOfBoundsException",
    "java/lang/ArrayIndexOutOfBoundsException",
    "java/lang/StringIndexOutOfBoundsException",
    "java/lang/ClassCastException",
    "java/lang/IllegalArgumentException",
    "java/lang/IllegalStateException",
    "java/lang/ArithmeticException",
    "java/lang/NegativeArraySizeException",
  ];

  for (const name of names) {
    runtime.registerNative(name, "<init>", "()V", () => undefined);
    runtime.registerNative(name, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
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
    const stack = runtime_.stackTrace();
    const frames = stack === "" ? "" : stack.split(" <- ").map((frame) => `\n\tat ${frame}`).join("");
    runtime_.writeOut(`${text}${frames}\n`);
    return undefined;
  });
}
