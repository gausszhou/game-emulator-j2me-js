import type { Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";
import { javaDoubleString, javaFloatString } from "./format.ts";

function charsOf(runtime: Runtime, handle: number): string {
  return runtime
    .arrayAt(handle)
    .values.map((value) => String.fromCharCode(value & 0xffff))
    .join("");
}

export function registerPrintNatives(runtime: Runtime): void {
  runtime.registerNative("java/io/PrintStream", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/PrintStream", "<init>", "(Ljava/io/OutputStream;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__stream", args[1]);
    return undefined;
  });

  const writeTo = (runtime_: Runtime, handle: number, text: string): void => {
    const stream = runtime_.getField(handle, "__stream");
    if (stream !== 0 && runtime_.isAssignable(runtime_.classNameOf(stream), "java/io/OutputStream")) {
      const bytes = new TextEncoder().encode(text);
      const array = runtime_.allocateArray("B", bytes.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i]!;
      runtime_.callVirtual(stream, "write", "([BII)V", [array, 0, bytes.length]);
      return;
    }
    runtime_.writeOut(text);
  };
  const print = (runtime_: Runtime, handle: number, text: string): void => writeTo(runtime_, handle, text);

  const objectText = (runtime_: Runtime, handle: number): string => {
    if (handle === 0) return "null";
    if (runtime_.isStringHandle(handle)) return runtime_.stringAt(handle);
    const text = runtime_.callVirtualValue(handle, "toString", "()Ljava/lang/String;");
    return text === 0 ? "null" : runtime_.stringAt(text);
  };
  runtime.registerNative("java/io/PrintStream", "println", "()V", (runtime_, args) => {
    print(runtime_, args[0], "\n");
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(Ljava/lang/String;)V", (runtime_, args) => {
    print(runtime_, args[0], `${args[1] === 0 ? "null" : runtime_.stringAt(args[1])}\n`);
    return undefined;
  });
  // println(Object)：规范要求调用对象的 toString；null 输出 "null"。
  runtime.registerNative("java/io/PrintStream", "println", "(Ljava/lang/Object;)V", (runtime_, args) => {
    print(runtime_, args[0], `${objectText(runtime_, args[1] ?? 0)}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(I)V", (runtime_, args) => {
    print(runtime_, args[0], `${args[1] | 0}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(C)V", (runtime_, args) => {
    print(runtime_, args[0], `${String.fromCharCode(args[1])}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(Z)V", (runtime_, args) => {
    print(runtime_, args[0], `${args[1] !== 0 ? "true" : "false"}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "([C)V", (runtime_, args) => {
    print(runtime_, args[0], `${charsOf(runtime_, args[1])}\n`);
    return undefined;
  });

  runtime.registerNative("java/io/PrintStream", "print", "(Ljava/lang/String;)V", (runtime_, args) => {
    print(runtime_, args[0], args[1] === 0 ? "null" : runtime_.stringAt(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(I)V", (runtime_, args) => {
    print(runtime_, args[0], `${args[1] | 0}`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(C)V", (runtime_, args) => {
    print(runtime_, args[0], String.fromCharCode(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(Z)V", (runtime_, args) => {
    print(runtime_, args[0], args[1] !== 0 ? "true" : "false");
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "([C)V", (runtime_, args) => {
    print(runtime_, args[0], charsOf(runtime_, args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "flush", "()V", (runtime_, args) => {
    const stream = runtime_.getField(args[0], "__stream");
    if (stream !== 0 && runtime_.isAssignable(runtime_.classNameOf(stream), "java/io/OutputStream")) {
      runtime_.callVirtual(stream, "flush", "()V");
    }
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "close", "()V", (runtime_, args) => {
    const stream = runtime_.getField(args[0], "__stream");
    if (stream !== 0 && runtime_.isAssignable(runtime_.classNameOf(stream), "java/io/OutputStream")) {
      runtime_.callVirtual(stream, "close", "()V");
    }
    return undefined;
  });

  runtime.registerNative(
    "java/lang/System",
    "getProperty",
    "(Ljava/lang/String;)Ljava/lang/String;",
    (runtime_, args) => {
      const value = runtime_.systemProperty(runtime_.stringAt(args[0]));
      return value === undefined ? 0 : runtime_.internString(value);
    },
  );

  // println 的数值重载：转成文本后补换行
  runtime.registerNative("java/io/PrintStream", "println", "(J)V", (runtime_, args) => {
    print(runtime_, args[0], `${((BigInt(args[1] | 0) << 32n) + BigInt(args[2] >>> 0)).toString()}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(F)V", (runtime_, args) => {
    print(runtime_, args[0], `${javaFloatString(args[1])}\n`);
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "println", "(D)V", (runtime_, args) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, args[1] >>> 0);
    view.setUint32(4, args[2] >>> 0);
    print(runtime_, args[0], `${javaDoubleString(view.getFloat64(0))}\n`);
    return undefined;
  });

  // print 的其余重载：数值/对象都先转成文本
  runtime.registerNative("java/io/PrintStream", "print", "(J)V", (runtime_, args) => {
    print(runtime_, args[0], ((BigInt(args[1] | 0) << 32n) + BigInt(args[2] >>> 0)).toString());
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(F)V", (runtime_, args) => {
    print(runtime_, args[0], javaFloatString(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(D)V", (runtime_, args) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, args[1] >>> 0);
    view.setUint32(4, args[2] >>> 0);
    print(runtime_, args[0], javaDoubleString(view.getFloat64(0)));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "print", "(Ljava/lang/Object;)V", (runtime_, args) => {
    print(runtime_, args[0], objectText(runtime_, args[1] ?? 0));
    return undefined;
  });
  runtime.registerNative("java/io/PrintStream", "write", "([BII)V", (runtime_, args) => {
    if (args[1] === 0) {
      throwJava(runtime_, "java/lang/NullPointerException", "PrintStream.write 的数组为 null");
    }
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", "PrintStream.write 的数组区间越界");
    }
    const stream = runtime_.getField(args[0], "__stream");
    if (stream !== 0 && runtime_.isAssignable(runtime_.classNameOf(stream), "java/io/OutputStream")) {
      const array = runtime_.allocateArray("B", length);
      const target = runtime_.arrayAt(array).values;
      for (let i = 0; i < length; i += 1) target[i] = (values[offset + i] ?? 0) & 0xff;
      runtime_.callVirtual(stream, "write", "([BII)V", [array, 0, length]);
      return undefined;
    }
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(values[offset + i] ?? 0);
    runtime_.writeOut(text);
    return undefined;
  });

  // write(int)：按字节写，只处理低 8 位
  runtime.registerNative("java/io/PrintStream", "write", "(I)V", (runtime_, args) => {
    const code = args[1] & 0xff;
    const stream = runtime_.getField(args[0], "__stream");
    if (stream !== 0 && runtime_.isAssignable(runtime_.classNameOf(stream), "java/io/OutputStream")) {
      runtime_.callVirtual(stream, "write", "(I)V", [code]);
      return undefined;
    }
    runtime_.writeOut(String.fromCharCode(code));
    return undefined;
  });
  // 我们不会写失败，但这两个方法必须存在（有些库用它探测输出流状态）
  runtime.registerNative("java/io/PrintStream", "checkError", "()Z", (_runtime, args) =>
    _runtime.getField(args[0], "__error") !== 0 ? 1 : 0,
  );
  runtime.registerNative("java/io/PrintStream", "setError", "()V", (runtime_, args) => {
    runtime_.setField(args[0], "__error", 1);
    return undefined;
  });

  const out = runtime.allocateObject("java/io/PrintStream");
  runtime.setStatic(
    runtime.staticKey("java/lang/System", "out", "Ljava/io/PrintStream;"),
    out,
  );
  const err = runtime.allocateObject("java/io/PrintStream");
  runtime.setStatic(
    runtime.staticKey("java/lang/System", "err", "Ljava/io/PrintStream;"),
    err,
  );
}
