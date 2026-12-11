import type { Runtime } from "../Runtime.ts";

/**
 * 核心类库的原生实现。
 *
 * 约定：参数按 JVM 顺序传给函数（实例方法第 0 个参数是 receiver），
 * 返回值是 int/引用句柄；`void` 返回 `undefined`。原生函数是叶子函数，
 * 不回调 Java（ADR-0003）。
 */
export function registerCoreNatives(runtime: Runtime): void {
  runtime.registerNative("java/lang/Object", "<init>", "()V", () => undefined);
  runtime.registerNative("java/lang/Object", "hashCode", "()I", (_runtime, args) => args[0] | 0);
  runtime.registerNative(
    "java/lang/Object",
    "equals",
    "(Ljava/lang/Object;)Z",
    (_runtime, args) => (args[0] === args[1] ? 1 : 0),
  );

  runtime.registerNative(
    "java/lang/System",
    "arraycopy",
    "(Ljava/lang/Object;ILjava/lang/Object;II)V",
    (runtime_, args) => {
      const [source, sourcePosition, destination, destinationPosition, length] = args;
      const from = runtime_.arrayAt(source);
      const to = runtime_.arrayAt(destination);

      if (
        sourcePosition < 0 ||
        destinationPosition < 0 ||
        length < 0 ||
        sourcePosition + length > from.values.length ||
        destinationPosition + length > to.values.length
      ) {
        throw new Error("System.arraycopy：数组越界");
      }

      to.values.splice(destinationPosition, length, ...from.values.slice(sourcePosition, sourcePosition + length));
      return undefined;
    },
  );

  runtime.registerNative("java/lang/Math", "abs", "(I)I", (_runtime, args) => Math.abs(args[0] | 0));
  runtime.registerNative("java/lang/Math", "max", "(II)I", (_runtime, args) =>
    Math.max(args[0] | 0, args[1] | 0),
  );
  runtime.registerNative("java/lang/Math", "min", "(II)I", (_runtime, args) =>
    Math.min(args[0] | 0, args[1] | 0),
  );
}
