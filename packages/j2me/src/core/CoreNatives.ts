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
  runtime.registerNative(
    "java/lang/Object",
    "getClass",
    "()Ljava/lang/Class;",
    (runtime_, args) => runtime_.allocateNative("java/lang/Class", runtime_.classNameOf(args[0])),
  );
  runtime.registerNative("java/lang/Class", "getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(runtime_.hostAt<string>(args[0]).replace(/\//g, ".")),
  );
  runtime.registerNative("java/lang/Class", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(runtime_.hostAt<string>(args[0]).replace(/\//g, ".")),
  );
  runtime.registerNative(
    "java/lang/Class",
    "getResourceAsStream",
    "(Ljava/lang/String;)Ljava/io/InputStream;",
    (runtime_, args) => {
      const className = runtime_.hostAt<string>(args[0]);
      const requested = runtime_.stringAt(args[1]);
      const resolved = requested.startsWith("/")
        ? requested.slice(1)
        : `${className.replace(/\./g, "/").split("/").slice(0, -1).join("/")}/${requested}`;
      const bytes = runtime_.readResource(resolved);
      if (bytes === undefined) return 0;
      const handle = runtime_.allocateObject("java/io/ByteArrayInputStream");
      const array = runtime_.allocateArray("B", bytes.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i] ?? 0;
      runtime_.setField(handle, "__bytes", array);
      runtime_.setField(handle, "__offset", 0);
      runtime_.setField(handle, "__count", bytes.length);
      runtime_.setField(handle, "__position", 0);
      return handle;
    },
  );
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

  runtime.registerNative("java/lang/System", "currentTimeMillis", "()J", () => Date.now());
  runtime.registerNative("java/lang/System", "gc", "()V", () => undefined);
  runtime.registerNative("java/lang/Runtime", "getRuntime", "()Ljava/lang/Runtime;", (runtime_) =>
    runtime_.allocateNative("java/lang/Runtime", {}),
  );
  runtime.registerNative("java/lang/Runtime", "gc", "()V", () => undefined);
  runtime.registerNative("java/lang/Runtime", "freeMemory", "()J", () => 4 * 1024 * 1024);
  runtime.registerNative("java/lang/Runtime", "totalMemory", "()J", () => 8 * 1024 * 1024);
  runtime.registerNative("java/lang/Runtime", "maxMemory", "()J", () => 16 * 1024 * 1024);

  runtime.registerNative("java/lang/Math", "abs", "(I)I", (_runtime, args) => Math.abs(args[0] | 0));
  runtime.registerNative("java/lang/Math", "max", "(II)I", (_runtime, args) =>
    Math.max(args[0] | 0, args[1] | 0),
  );
  runtime.registerNative("java/lang/Math", "min", "(II)I", (_runtime, args) =>
    Math.min(args[0] | 0, args[1] | 0),
  );

  const bits = new DataView(new ArrayBuffer(8));
  const doubleAt = (args: readonly number[], index: number): number => {
    bits.setUint32(0, args[index] >>> 0);
    bits.setUint32(4, args[index + 1] >>> 0);
    return bits.getFloat64(0);
  };
  const longAt = (args: readonly number[], index: number): number =>
    args[index] * 4294967296 + (args[index + 1] >>> 0);

  runtime.registerNative("java/lang/Math", "abs", "(J)J", (_runtime, args) =>
    Math.abs(longAt(args, 0)),
  );
  runtime.registerNative("java/lang/Math", "abs", "(F)F", (_runtime, args) =>
    Math.abs(args[0]),
  );
  runtime.registerNative("java/lang/Math", "abs", "(D)D", (_runtime, args) =>
    Math.abs(doubleAt(args, 0)),
  );
  runtime.registerNative("java/lang/Math", "max", "(JJ)J", (_runtime, args) =>
    Math.max(longAt(args, 0), longAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "max", "(FF)F", (_runtime, args) =>
    Math.max(args[0], args[1]),
  );
  runtime.registerNative("java/lang/Math", "max", "(DD)D", (_runtime, args) =>
    Math.max(doubleAt(args, 0), doubleAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "min", "(JJ)J", (_runtime, args) =>
    Math.min(longAt(args, 0), longAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "min", "(FF)F", (_runtime, args) =>
    Math.min(args[0], args[1]),
  );
  runtime.registerNative("java/lang/Math", "min", "(DD)D", (_runtime, args) =>
    Math.min(doubleAt(args, 0), doubleAt(args, 2)),
  );

  const unaryDouble = (name: string, fn: (value: number) => number): void => {
    runtime.registerNative("java/lang/Math", name, "(D)D", (_runtime, args) =>
      fn(doubleAt(args, 0)),
    );
  };
  unaryDouble("sqrt", Math.sqrt);
  unaryDouble("ceil", Math.ceil);
  unaryDouble("floor", Math.floor);
  unaryDouble("sin", Math.sin);
  unaryDouble("cos", Math.cos);
  unaryDouble("tan", Math.tan);
  unaryDouble("asin", Math.asin);
  unaryDouble("acos", Math.acos);
  unaryDouble("atan", Math.atan);
  unaryDouble("toRadians", (value) => (value * Math.PI) / 180);
  unaryDouble("toDegrees", (value) => (value * 180) / Math.PI);
  runtime.registerNative("java/lang/Math", "atan2", "(DD)D", (_runtime, args) =>
    Math.atan2(doubleAt(args, 0), doubleAt(args, 2)),
  );
  runtime.registerNative("java/lang/Math", "random", "()D", () => Math.random());
}

/** Java `String.trim()` 的语义：去掉首尾 ≤ U+0020 的字符。 */
function trimJava(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end -= 1;
  return value.slice(start, end);
}

/** 注册 String / StringBuffer / Integer 的原生实现。 */
export function registerStringNatives(runtime: Runtime): void {
  const stringAt = (handle: number): string => runtime.stringAt(handle);

  runtime.registerNative("java/lang/String", "<init>", "()V", () => undefined);
  runtime.registerNative(
    "java/lang/String",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setStringValue(args[0], stringAt(args[1]));
      return undefined;
    },
  );
  runtime.registerNative("java/lang/String", "length", "()I", (_runtime, args) =>
    stringAt(args[0]).length,
  );
  runtime.registerNative("java/lang/String", "charAt", "(I)C", (_runtime, args) => {
    const text = stringAt(args[0]);
    const index = args[1];
    if (index < 0 || index >= text.length) {
      throw new Error(`String.charAt：下标越界 ${index}`);
    }
    return text.charCodeAt(index);
  });
  runtime.registerNative(
    "java/lang/String",
    "equals",
    "(Ljava/lang/Object;)Z",
    (runtime_, args) => {
      if (args[1] === 0 || !runtime_.isStringHandle(args[1])) return 0;
      return stringAt(args[0]) === stringAt(args[1]) ? 1 : 0;
    },
  );
  runtime.registerNative("java/lang/String", "hashCode", "()I", (_runtime, args) => {
    const text = stringAt(args[0]);
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
      hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
    }
    return hash;
  });
  runtime.registerNative("java/lang/String", "toString", "()Ljava/lang/String;", (_runtime, args) => args[0]);
  runtime.registerNative("java/lang/String", "indexOf", "(I)I", (_runtime, args) =>
    stringAt(args[0]).indexOf(String.fromCharCode(args[1])),
  );
  runtime.registerNative(
    "java/lang/String",
    "indexOf",
    "(Ljava/lang/String;)I",
    (_runtime, args) => stringAt(args[0]).indexOf(stringAt(args[1])),
  );
  runtime.registerNative(
    "java/lang/String",
    "substring",
    "(I)Ljava/lang/String;",
    (runtime_, args) => {
      const text = stringAt(args[0]);
      const begin = args[1];
      if (begin < 0 || begin > text.length) {
        throw new Error(`String.substring：下标越界 ${begin}`);
      }
      return runtime_.allocateString(text.slice(begin));
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "substring",
    "(II)Ljava/lang/String;",
    (runtime_, args) => {
      const text = stringAt(args[0]);
      const begin = args[1];
      const end = args[2];
      if (begin < 0 || end > text.length || begin > end) {
        throw new Error(`String.substring：范围非法 ${begin}..${end}`);
      }
      return runtime_.allocateString(text.slice(begin, end));
    },
  );
  runtime.registerNative(
    "java/lang/String",
    "concat",
    "(Ljava/lang/String;)Ljava/lang/String;",
    (runtime_, args) => runtime_.allocateString(stringAt(args[0]) + stringAt(args[1])),
  );
  runtime.registerNative(
    "java/lang/String",
    "compareTo",
    "(Ljava/lang/String;)I",
    (_runtime, args) => {
      const left = stringAt(args[0]);
      const right = stringAt(args[1]);
      const length = Math.min(left.length, right.length);
      for (let i = 0; i < length; i += 1) {
        const difference = left.charCodeAt(i) - right.charCodeAt(i);
        if (difference !== 0) return difference;
      }
      return left.length - right.length;
    },
  );
  runtime.registerNative("java/lang/String", "trim", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(trimJava(stringAt(args[0]))),
  );
  runtime.registerNative(
    "java/lang/String",
    "startsWith",
    "(Ljava/lang/String;)Z",
    (_runtime, args) => (stringAt(args[0]).startsWith(stringAt(args[1])) ? 1 : 0),
  );
  runtime.registerNative(
    "java/lang/String",
    "endsWith",
    "(Ljava/lang/String;)Z",
    (_runtime, args) => (stringAt(args[0]).endsWith(stringAt(args[1])) ? 1 : 0),
  );
  runtime.registerNative(
    "java/lang/String",
    "valueOf",
    "(I)Ljava/lang/String;",
    (runtime_, args) => runtime_.allocateString(String(args[1] | 0)),
  );

  const getBytes = (runtime_: Runtime, args: readonly number[]): number => {
    const bytes = new TextEncoder().encode(stringAt(args[0]));
    const arrayHandle = runtime_.allocateArray("B", bytes.length);
    const array = runtime_.arrayAt(arrayHandle);
    for (let i = 0; i < bytes.length; i += 1) array.values[i] = bytes[i];
    return arrayHandle;
  };
  runtime.registerNative("java/lang/String", "getBytes", "()[B", getBytes);
  runtime.registerNative("java/lang/String", "getBytes", "(Ljava/lang/String;)[B", getBytes);

  runtime.registerNative("java/lang/StringBuffer", "<init>", "()V", (runtime_, args) => {
    runtime_.setField(args[0], "__value", runtime_.internString(""));
    return undefined;
  });
  runtime.registerNative(
    "java/lang/StringBuffer",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__value", runtime_.internString(stringAt(args[1])));
      return undefined;
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(Ljava/lang/String;)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const current = runtime_.stringAt(runtime_.getField(args[0], "__value"));
      runtime_.setField(args[0], "__value", runtime_.allocateString(current + stringAt(args[1])));
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(I)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const current = runtime_.stringAt(runtime_.getField(args[0], "__value"));
      runtime_.setField(args[0], "__value", runtime_.allocateString(current + String(args[1] | 0)));
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "append",
    "(C)Ljava/lang/StringBuffer;",
    (runtime_, args) => {
      const current = runtime_.stringAt(runtime_.getField(args[0], "__value"));
      runtime_.setField(
        args[0],
        "__value",
        runtime_.allocateString(current + String.fromCharCode(args[1])),
      );
      return args[0];
    },
  );
  runtime.registerNative(
    "java/lang/StringBuffer",
    "toString",
    "()Ljava/lang/String;",
    (runtime_, args) => runtime_.getField(args[0], "__value"),
  );
  runtime.registerNative("java/lang/StringBuffer", "length", "()I", (runtime_, args) =>
    runtime_.stringAt(runtime_.getField(args[0], "__value")).length,
  );

}
