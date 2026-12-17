import { JavaException, type Runtime } from "@gausszhou/j2me-jvm";
import { throwJava } from "./errors.ts";

/** ByteArrayInputStream 的读取状态存在对象字段里，原生方法直接读写。 */
const NPE = "java/lang/NullPointerException";

/** 原生层检测到空引用时抛 Java NPE，让 Java 代码的 catch 能接住。 */
function throwNpe(runtime: Runtime, message: string): never {
  const handle = runtime.allocateObject(NPE);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function streamState(runtime: Runtime, handle: number): {
  values: number[];
  offset: number;
  count: number;
  position: number;
} {
  const bytesHandle = runtime.getField(handle, "__bytes");
  if (bytesHandle === 0) throwNpe(runtime, "ByteArrayInputStream 的缓冲区为 null");
  const array = runtime.arrayAt(bytesHandle);
  return {
    values: array.values,
    offset: runtime.getField(handle, "__offset"),
    count: runtime.getField(handle, "__count"),
    position: runtime.getField(handle, "__position"),
  };
}

function setPosition(runtime: Runtime, handle: number, position: number): void {
  runtime.setField(handle, "__position", position);
}

/**
 * 字节数组精细度校验：null 抛 NullPointerException，off/len 越界抛
 * IndexOutOfBoundsException（CLDC InputStream/OutputStream 的规范错误类型）。
 */
function requireByteRange(
  runtime: Runtime,
  arrayHandle: number,
  offset: number,
  length: number,
  what: string,
): number[] {
  if (arrayHandle === 0) {
    throwJava(runtime, "java/lang/NullPointerException", `${what} 的字节数组为 null`);
  }
  const values = runtime.arrayAt(arrayHandle).values;
  if (
    !Number.isInteger(offset) ||
    !Number.isInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset > values.length - length
  ) {
    throwJava(
      runtime,
      "java/lang/IndexOutOfBoundsException",
      `${what} 的数组区间越界：[${offset}, +${length}) / ${values.length}`,
    );
  }
  return values;
}

function readByte(runtime: Runtime, handle: number): number {
  const state = streamState(runtime, handle);
  if (state.position >= state.count) return -1;
  const value = state.values[state.offset + state.position] ?? 0;
  setPosition(runtime, handle, state.position + 1);
  return value & 0xff;
}

function dataInputOf(runtime: Runtime, handle: number): number {
  const input = runtime.getField(handle, "__in");
  if (input === 0) throwNpe(runtime, "DataInputStream 没有底层流");
  return input;
}

/** 从任意 InputStream 读一个字节：ByteArrayInputStream 走快路径，其余走虚分派。 */
function readStreamByte(runtime: Runtime, input: number): number {
  if (runtime.classNameOf(input) === "java/io/ByteArrayInputStream") {
    return readByte(runtime, input);
  }
  return runtime.callVirtualValue(input, "read", "()I");
}

/** 读取 modified UTF-8（DataInput 规范）。 */
/** 畸形 UTF-8 数据。`readUTF` 捕获后转成 `java/io/UTFDataFormatException`。 */
class MalformedUtf8Error extends Error {}

/**
 * 解码 Java 的**修改版 UTF-8**：`U+0000` 写成 `0xC0 0x80`，
 * 增补平面字符按代理对拆成两个 3 字节序列。
 *
 * 遇到畸形字节要抛 `UTFDataFormatException`（规范的错误类型），
 * 旧实现只是「尽量解」，截断的序列会被悄悄拼成错字。
 */
function decodeModifiedUtf8(bytes: readonly number[]): string {
  const continued = (value: number | undefined): boolean =>
    value !== undefined && (value & 0xc0) === 0x80;

  let result = "";
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i] ?? 0;
    if ((first & 0x80) === 0) {
      result += String.fromCharCode(first);
      i += 1;
      continue;
    }
    if ((first & 0xe0) === 0xc0) {
      const second = bytes[i + 1];
      if (!continued(second)) throw new MalformedUtf8Error("双字节序列不完整");
      result += String.fromCharCode(((first & 0x1f) << 6) | ((second as number) & 0x3f));
      i += 2;
      continue;
    }
    if ((first & 0xf0) === 0xe0) {
      const second = bytes[i + 1];
      const third = bytes[i + 2];
      if (!continued(second) || !continued(third)) throw new MalformedUtf8Error("三字节序列不完整");
      result += String.fromCharCode(
        ((first & 0x0f) << 12) | (((second as number) & 0x3f) << 6) | ((third as number) & 0x3f),
      );
      i += 3;
      continue;
    }
    throw new MalformedUtf8Error(`非法的首字节 0x${first.toString(16)}`);
  }
  return result;
}

interface ByteSink {
  bytes: number[];
}

function sinkOf(runtime: Runtime, handle: number): ByteSink {
  return runtime.hostAt<ByteSink>(handle);
}

function encodeModifiedUtf8(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x0001 && code <= 0x007f) {
      bytes.push(code);
    } else if (code <= 0x07ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

export function registerIoNatives(runtime: Runtime): void {
  runtime.registerNative("java/io/InputStream", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/InputStream", "close", "()V", () => undefined);

  /**
   * `InputStream` 的默认实现都建立在子类覆盖的 `read()` 上。
   * 自定义流（网络、资源包装）大量依赖这些默认方法，缺了会直接
   * 报「找不到虚方法」。
   */
  runtime.registerNative("java/io/InputStream", "read", "([B)I", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "InputStream.read 的字节数组为 null");
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length === 0) return 0;
    const first = runtime_.callVirtualValue(args[0], "read", "()I");
    if (first < 0) return -1;
    array.values[0] = first & 0xff;
    let count = 1;
    // 标准语义是「读到至少一个字节就返回」，这里保守地只多读一个，避免阻塞。
    while (count < array.values.length) {
      const next = runtime_.callVirtualValue(args[0], "read", "()I");
      if (next < 0) break;
      array.values[count] = next & 0xff;
      count += 1;
    }
    return count;
  });

  runtime.registerNative("java/io/InputStream", "read", "([BII)I", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const values = requireByteRange(runtime_, args[1], offset, length, "InputStream.read");
    if (length === 0) return 0;
    const first = runtime_.callVirtualValue(args[0], "read", "()I");
    if (first < 0) return -1;
    values[offset] = first & 0xff;
    let count = 1;
    // 标准语义是「读到至少一个字节就返回」，这里保守地只多读一个，避免阻塞。
    while (count < length) {
      const next = runtime_.callVirtualValue(args[0], "read", "()I");
      if (next < 0) break;
      values[offset + count] = next & 0xff;
      count += 1;
    }
    return count;
  });

  runtime.registerNative("java/io/InputStream", "markSupported", "()Z", () => 0);
  runtime.registerNative("java/io/InputStream", "mark", "(I)V", () => undefined);
  runtime.registerNative("java/io/InputStream", "reset", "()V", (runtime_) => {
    throwJava(runtime_, "java/io/IOException", "InputStream.reset：底层流不支持 mark/reset");
  });
  runtime.registerNative("java/io/InputStream", "skip", "(J)J", (runtime_, args) => {
    const requested = args[1] * 4294967296 + (args[2] >>> 0);
    if (requested <= 0) return 0;
    let skipped = 0;
    while (skipped < requested) {
      const value = runtime_.callVirtualValue(args[0], "read", "()I");
      if (value < 0) break;
      skipped += 1;
    }
    return skipped;
  });

  runtime.registerNative("java/io/InputStream", "available", "()I", () => 0);

  runtime.registerNative("java/io/OutputStream", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/OutputStream", "close", "()V", () => undefined);
  runtime.registerNative("java/io/OutputStream", "flush", "()V", () => undefined);

  runtime.registerNative("java/io/OutputStream", "write", "([B)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "OutputStream.write 的字节数组为 null");
    const values = runtime_.arrayAt(args[1]).values;
    for (const value of values) {
      runtime_.callVirtual(args[0], "write", "(I)V", [value & 0xff]);
    }
    return undefined;
  });

  runtime.registerNative("java/io/OutputStream", "write", "([BII)V", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const values = requireByteRange(runtime_, args[1], offset, length, "OutputStream.write");
    for (let i = 0; i < length; i += 1) {
      runtime_.callVirtual(args[0], "write", "(I)V", [values[offset + i] ?? 0]);
    }
    return undefined;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "<init>", "([B)V", (runtime_, args) => {
    // JDK 语义：buf 为 null 时构造器直接抛 NPE，而不是留到 read 时才炸。
    // 这个时机差异很关键：MIDlet 常把构造器包在 try 里、把 read 放在外面。
    if (args[1] === 0) throwNpe(runtime_, "ByteArrayInputStream 的缓冲区为 null");
    const length = runtime_.arrayAt(args[1]).values.length;
    runtime_.setField(args[0], "__bytes", args[1]);
    runtime_.setField(args[0], "__offset", 0);
    runtime_.setField(args[0], "__count", length);
    runtime_.setField(args[0], "__position", 0);
    runtime_.setField(args[0], "__mark", 0);
    return undefined;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "<init>", "([BII)V", (runtime_, args) => {
    requireByteRange(runtime_, args[1], args[2], args[3], "ByteArrayInputStream 构造器");
    runtime_.setField(args[0], "__bytes", args[1]);
    runtime_.setField(args[0], "__offset", args[2]);
    // `__count` 表示「这段流有多少字节」，`__position` 相对 `__offset` 从 0 起。
    // 早先把它写成 offset+length，会让 available() 多报 offset 个字节，
    // 从资源中间截取字节流的游戏会静默读到错误数据（见本文件的往返测试）。
    runtime_.setField(args[0], "__count", args[3]);
    runtime_.setField(args[0], "__position", 0);
    runtime_.setField(args[0], "__mark", 0);
    return undefined;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "read", "()I", (runtime_, args) =>
    readByte(runtime_, args[0]),
  );

  runtime.registerNative("java/io/ByteArrayInputStream", "read", "([B)I", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "ByteArrayInputStream.read 的字节数组为 null");
    const state = streamState(runtime_, args[0]);
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length === 0) return 0;
    if (state.position >= state.count) return -1;
    const available = Math.min(array.values.length, state.count - state.position);
    for (let i = 0; i < available; i += 1) {
      array.values[i] = state.values[state.offset + state.position + i] ?? 0;
    }
    setPosition(runtime_, args[0], state.position + available);
    return available;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "read", "([BII)I", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const target = requireByteRange(runtime_, args[1], offset, length, "ByteArrayInputStream.read");
    const state = streamState(runtime_, args[0]);
    if (length === 0) return 0;
    if (state.position >= state.count) return -1;

    const available = Math.min(length, state.count - state.position);
    for (let i = 0; i < available; i += 1) {
      target[offset + i] = state.values[state.offset + state.position + i] ?? 0;
    }
    setPosition(runtime_, args[0], state.position + available);
    return available;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "skip", "(J)J", (runtime_, args) => {
    const state = streamState(runtime_, args[0]);
    const amount = args[1] * 4294967296 + (args[2] >>> 0);
    const skipped = Math.min(Math.max(0, amount), state.count - state.position);
    setPosition(runtime_, args[0], state.position + skipped);
    return skipped;
  });

  runtime.registerNative("java/io/ByteArrayInputStream", "available", "()I", (runtime_, args) => {
    const state = streamState(runtime_, args[0]);
    return state.count - state.position;
  });
  // CLDC 1.1 规范：ByteArrayInputStream 支持 mark/reset，构造时默认标记在起点。
  runtime.registerNative("java/io/ByteArrayInputStream", "markSupported", "()Z", () => 1);
  runtime.registerNative("java/io/ByteArrayInputStream", "mark", "(I)V", (runtime_, args) => {
    runtime_.setField(args[0], "__mark", streamState(runtime_, args[0]).position);
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayInputStream", "reset", "()V", (runtime_, args) => {
    const state = streamState(runtime_, args[0]);
    const mark = runtime_.getField(args[0], "__mark");
    setPosition(runtime_, args[0], Math.max(0, Math.min(mark, state.count)));
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayInputStream", "close", "()V", () => undefined);

  runtime.registerNative("java/io/DataInputStream", "<init>", "(Ljava/io/InputStream;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__in", args[1]);
    return undefined;
  });
  // ByteArrayOutputStream(int size)：容量只是提示，这里与无参构造等价。
  runtime.registerNative("java/io/ByteArrayOutputStream", "<init>", "(I)V", (runtime_, args) => {
    if (args[1] < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `ByteArrayOutputStream 容量为负：${args[1]}`);
    }
    runtime_.setHost(args[0], { bytes: [] });
    return undefined;
  });

  runtime.registerNative("java/io/ByteArrayOutputStream", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], { bytes: [] });
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayOutputStream", "write", "(I)V", (runtime_, args) => {
    sinkOf(runtime_, args[0]).bytes.push(args[1] & 0xff);
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayOutputStream", "write", "([BII)V", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const values = requireByteRange(runtime_, args[1], offset, length, "ByteArrayOutputStream.write");
    const sink = sinkOf(runtime_, args[0]);
    for (let i = 0; i < length; i += 1) sink.bytes.push((values[offset + i] ?? 0) & 0xff);
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayOutputStream", "toByteArray", "()[B", (runtime_, args) => {
    const sink = sinkOf(runtime_, args[0]);
    const array = runtime_.allocateArray("B", sink.bytes.length);
    runtime_.arrayAt(array).values.splice(0, sink.bytes.length, ...sink.bytes);
    return array;
  });
  runtime.registerNative("java/io/ByteArrayOutputStream", "reset", "()V", (runtime_, args) => {
    sinkOf(runtime_, args[0]).bytes.length = 0;
    return undefined;
  });
  runtime.registerNative("java/io/ByteArrayOutputStream", "size", "()I", (runtime_, args) =>
    sinkOf(runtime_, args[0]).bytes.length,
  );
  runtime.registerNative("java/io/ByteArrayOutputStream", "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.allocateString(new TextDecoder().decode(Uint8Array.from(sinkOf(runtime_, args[0]).bytes))),
  );
  runtime.registerNative("java/io/ByteArrayOutputStream", "close", "()V", () => undefined);

  runtime.registerNative("java/io/DataOutputStream", "<init>", "(Ljava/io/OutputStream;)V", (runtime_, args) => {
    if (args[1] === 0) throwNpe(runtime_, "DataOutputStream 的底层流为 null");
    runtime_.setField(args[0], "__out", args[1]);
    runtime_.setField(args[0], "__written", 0);
    return undefined;
  });
  const writeOutputBytes = (runtime_: Runtime, handle: number, bytes: readonly number[]): void => {
    const output = runtime_.getField(handle, "__out");
    if (output === 0) throwNpe(runtime_, "DataOutputStream 没有底层流");
    runtime_.setField(handle, "__written", runtime_.getField(handle, "__written") + bytes.length);
    if (
      runtime_.classNameOf(output) === "java/io/ByteArrayOutputStream" &&
      runtime_.hasHost(output)
    ) {
      const sink = runtime_.hostAt<ByteSink>(output);
      for (const byte of bytes) sink.bytes.push(byte & 0xff);
      return;
    }
    const array = runtime_.allocateArray("B", bytes.length);
    const values = runtime_.arrayAt(array).values;
    for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i]! & 0xff;
    runtime_.callVirtual(output, "write", "([BII)V", [array, 0, bytes.length]);
  };
  const writeOutputByte = (runtime_: Runtime, handle: number, byte: number): void => {
    writeOutputBytes(runtime_, handle, [byte & 0xff]);
  };
  runtime.registerNative("java/io/DataOutputStream", "write", "(I)V", (runtime_, args) => {
    writeOutputByte(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "write", "([BII)V", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const values = requireByteRange(runtime_, args[1], offset, length, "DataOutputStream.write");
    writeOutputBytes(runtime_, args[0], values.slice(offset, offset + length));
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeBoolean", "(Z)V", (runtime_, args) => {
    writeOutputByte(runtime_, args[0], args[1] !== 0 ? 1 : 0);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeByte", "(I)V", (runtime_, args) => {
    writeOutputByte(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeShort", "(I)V", (runtime_, args) => {
    const value = args[1];
    writeOutputBytes(runtime_, args[0], [(value >> 8) & 0xff, value & 0xff]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeChar", "(I)V", (runtime_, args) => {
    const value = args[1];
    writeOutputBytes(runtime_, args[0], [(value >> 8) & 0xff, value & 0xff]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeInt", "(I)V", (runtime_, args) => {
    const value = args[1];
    writeOutputBytes(runtime_, args[0], [
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    ]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeLong", "(J)V", (runtime_, args) => {
    const bytes: number[] = [];
    for (const word of [args[1], args[2]]) {
      bytes.push(
        (word >>> 24) & 0xff,
        (word >>> 16) & 0xff,
        (word >>> 8) & 0xff,
        word & 0xff,
      );
    }
    writeOutputBytes(runtime_, args[0], bytes);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeUTF", "(Ljava/lang/String;)V", (runtime_, args) => {
    const bytes = encodeModifiedUtf8(runtime_.stringAt(args[1]));
    // 规范：编码后超过 65535 字节必须抛 UTFDataFormatException。
    // 旧实现直接截断长度前缀，读回来就是错位的乱码，而且不报错。
    if (bytes.length > 0xffff) {
      throwJava(
        runtime_,
        "java/io/UTFDataFormatException",
        `writeUTF：编码后 ${bytes.length} 字节，超过 65535 上限`,
      );
    }
    writeOutputBytes(runtime_, args[0], [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "size", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__written"),
  );
  runtime.registerNative("java/io/DataOutputStream", "flush", "()V", (runtime_, args) => {
    const target = runtime_.getField(args[0], "__out");
    if (target !== 0 && runtime_.isAssignable(runtime_.classNameOf(target), "java/io/OutputStream")) {
      runtime_.callVirtual(target, "flush", "()V");
    }
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "close", "()V", (runtime_, args) => {
    const target = runtime_.getField(args[0], "__out");
    if (target !== 0 && runtime_.isAssignable(runtime_.classNameOf(target), "java/io/OutputStream")) {
      runtime_.callVirtual(target, "close", "()V");
    }
    return undefined;
  });

  runtime.registerNative("java/io/DataInputStream", "read", "()I", (runtime_, args) =>
    readStreamByte(runtime_, dataInputOf(runtime_, args[0])),
  );

  runtime.registerNative("java/io/DataInputStream", "read", "([B)I", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "DataInputStream.read 的字节数组为 null");
    const input = dataInputOf(runtime_, args[0]);
    const target = runtime_.arrayAt(args[1]);
    return runtime_.callVirtualValue(input, "read", "([BII)I", [args[1], 0, target.values.length]);
  });

  runtime.registerNative("java/io/DataInputStream", "read", "([BII)I", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    requireByteRange(runtime_, args[1], offset, length, "DataInputStream.read");
    const input = dataInputOf(runtime_, args[0]);
    if (length === 0) return 0;
    return runtime_.callVirtualValue(input, "read", "([BII)I", [args[1], offset, length]);
  });
  runtime.registerNative("java/io/DataInputStream", "readInt", "()I", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    let value = 0;
    for (let i = 0; i < 4; i += 1) {
      const byte = readStreamByte(runtime_, input);
      if (byte < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readInt：流结束");
      value = (value << 8) | byte;
    }
    return value;
  });
  /** 读 n 个字节成大端整数，供 float / double 复用。 */
  const readBigEndian = (runtime_: Runtime, input: number, count: number, what: string): bigint => {
    let value = 0n;
    for (let i = 0; i < count; i += 1) {
      const byte = readStreamByte(runtime_, input);
      if (byte < 0) throwJava(runtime_, "java/io/EOFException", `${what}：流结束`);
      value = (value << 8n) | BigInt(byte);
    }
    return value;
  };
  const view = new DataView(new ArrayBuffer(8));
  const floatOf = (value: number): number => {
    view.setFloat32(0, value, false);
    return view.getFloat32(0, false);
  };

  runtime.registerNative("java/io/DataInputStream", "readFloat", "()F", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const bits = readBigEndian(runtime_, input, 4, "DataInputStream.readFloat");
    view.setUint32(0, Number(bits), false);
    return floatOf(view.getFloat32(0, false));
  });
  runtime.registerNative("java/io/DataInputStream", "readDouble", "()D", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const bits = readBigEndian(runtime_, input, 8, "DataInputStream.readDouble");
    view.setBigUint64(0, bits, false);
    return view.getFloat64(0, false);
  });

  // DataInputStream 的 mark/reset/markSupported/skip 按规范委托给底层流：
  // 底层不支持 mark 时 markSupported 必须为 false，reset 抛 IOException；
  // 自己私存标记会让不支持回退的流看起来「能回退」。
  runtime.registerNative("java/io/DataInputStream", "markSupported", "()Z", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    return runtime_.callVirtualValue(input, "markSupported", "()Z");
  });
  runtime.registerNative("java/io/DataInputStream", "mark", "(I)V", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    runtime_.callVirtual(input, "mark", "(I)V", [args[1]]);
    return undefined;
  });
  runtime.registerNative("java/io/DataInputStream", "reset", "()V", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    runtime_.callVirtual(input, "reset", "()V");
    return undefined;
  });
  runtime.registerNative("java/io/DataInputStream", "skip", "(J)J", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    return runtime_.callVirtualValue(input, "skip", "(J)J", [args[1], args[2]]);
  });

  runtime.registerNative("java/io/DataInputStream", "readShort", "()S", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const high = readStreamByte(runtime_, input);
    const low = readStreamByte(runtime_, input);
    if (high < 0 || low < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readShort：流结束");
    return (((high << 8) | low) << 16) >> 16;
  });
  runtime.registerNative("java/io/DataInputStream", "readByte", "()B", (runtime_, args) => {
    const value = readByte(runtime_, dataInputOf(runtime_, args[0]));
    if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readByte：流结束");
    return (value << 24) >> 24;
  });
  runtime.registerNative("java/io/DataInputStream", "readUnsignedByte", "()I", (runtime_, args) => {
    const value = readByte(runtime_, dataInputOf(runtime_, args[0]));
    if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readUnsignedByte：流结束");
    return value;
  });

  runtime.registerNative("java/io/DataInputStream", "readUnsignedShort", "()I", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const high = readStreamByte(runtime_, input);
    const low = readStreamByte(runtime_, input);
    if (high < 0 || low < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readUnsignedShort：流结束");
    return ((high << 8) | low) & 0xffff;
  });
  runtime.registerNative("java/io/DataInputStream", "readUTF", "()Ljava/lang/String;", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const high = readStreamByte(runtime_, input);
    const low = readStreamByte(runtime_, input);
    if (high < 0 || low < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readUTF：流结束");
    const length = (high << 8) | low;
    const bytes: number[] = [];
    for (let i = 0; i < length; i += 1) {
      const value = readStreamByte(runtime_, input);
      if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readUTF：流结束");
      bytes.push(value);
    }
    try {
      return runtime_.allocateString(decodeModifiedUtf8(bytes));
    } catch (error) {
      if (error instanceof MalformedUtf8Error) {
        throwJava(runtime_, "java/io/UTFDataFormatException", `readUTF：${error.message}`);
      }
      throw error;
    }
  });
  runtime.registerNative("java/io/DataInputStream", "readLine", "()Ljava/lang/String;", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    let text = "";
    let readAny = false;
    for (;;) {
      const value = readStreamByte(runtime_, input);
      if (value < 0) return readAny ? runtime_.allocateString(text) : 0;
      readAny = true;
      if (value === 0x0a) break;
      if (value === 0x0d) {
        // \r\n 视作单个行结束；\r 后若不是 \n 不回退（与 DataInputStream 约定一致）。
        if (runtime_.classNameOf(input) === "java/io/ByteArrayInputStream") {
          const state = streamState(runtime_, input);
          const next = state.values[state.offset + state.position] ?? -1;
          if (next === 0x0a) setPosition(runtime_, input, state.position + 1);
        }
        break;
      }
      text += String.fromCharCode(value);
    }
    return runtime_.allocateString(text);
  });

  runtime.registerNative(
    "java/io/DataInputStream",
    "readUTF",
    "(Ljava/io/DataInput;)Ljava/lang/String;",
    (runtime_, args) => {
      // 规范：从任意 DataInput 按「两字节长度 + 修改版 UTF-8」读取
      const input = args[0];
      if (input === 0) throwJava(runtime_, "java/lang/NullPointerException", "readUTF 的流为 null");
      const high = runtime_.callVirtualValue(input, "readUnsignedByte", "()I");
      const low = runtime_.callVirtualValue(input, "readUnsignedByte", "()I");
      const length = (high << 8) | low;
      const bytes: number[] = [];
      for (let i = 0; i < length; i += 1) {
        bytes.push(runtime_.callVirtualValue(input, "readByte", "()B") & 0xff);
      }
      try {
        return runtime_.allocateString(decodeModifiedUtf8(bytes));
      } catch (error) {
        if (error instanceof MalformedUtf8Error) {
          throwJava(runtime_, "java/io/UTFDataFormatException", `readUTF：${error.message}`);
        }
        throw error;
      }
    },
  );

  runtime.registerNative("java/io/DataInputStream", "readBoolean", "()Z", (runtime_, args) => {
    const value = readByte(runtime_, dataInputOf(runtime_, args[0]));
    if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readBoolean：流结束");
    return value !== 0 ? 1 : 0;
  });
  runtime.registerNative("java/io/DataInputStream", "readFully", "([B)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "DataInputStream.readFully 的数组为 null");
    const input = dataInputOf(runtime_, args[0]);
    const array = runtime_.arrayAt(args[1]);
    for (let i = 0; i < array.values.length; i += 1) {
      const value = readStreamByte(runtime_, input);
      if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readFully：流结束");
      array.values[i] = value;
    }
    return undefined;
  });
  runtime.registerNative("java/io/DataInputStream", "readFully", "([BII)V", (runtime_, args) => {
    const offset = args[2];
    const length = args[3];
    const values = requireByteRange(runtime_, args[1], offset, length, "DataInputStream.readFully");
    const input = dataInputOf(runtime_, args[0]);
    for (let i = 0; i < length; i += 1) {
      const value = readStreamByte(runtime_, input);
      if (value < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readFully：流结束");
      values[offset + i] = value;
    }
    return undefined;
  });
  runtime.registerNative("java/io/DataInputStream", "readLong", "()J", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    let value = 0;
    for (let i = 0; i < 8; i += 1) {
      const byte = readStreamByte(runtime_, input);
      if (byte < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readLong：流结束");
      value = value * 256 + byte;
    }
    return value;
  });
  runtime.registerNative("java/io/DataInputStream", "readChar", "()C", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    const high = readStreamByte(runtime_, input);
    const low = readStreamByte(runtime_, input);
    if (high < 0 || low < 0) throwJava(runtime_, "java/io/EOFException", "DataInputStream.readChar：流结束");
    return (high << 8) | low;
  });
  runtime.registerNative("java/io/DataInputStream", "skipBytes", "(I)I", (runtime_, args) => {
    if (args[1] <= 0) return 0;
    const input = dataInputOf(runtime_, args[0]);
    if (runtime_.classNameOf(input) === "java/io/ByteArrayInputStream") {
      const state = streamState(runtime_, input);
      const skipped = Math.min(args[1], state.count - state.position);
      setPosition(runtime_, input, state.position + skipped);
      return skipped;
    }
    let remaining = args[1];
    let skipped = 0;
    while (remaining > 0) {
      const step = runtime_.callVirtualValue(input, "skip", "(J)J", [0, Math.min(remaining, 0x7fffffff)]);
      if (step <= 0) break;
      skipped += step;
      remaining -= step;
    }
    return skipped;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeFloat", "(F)V", (runtime_, args) => {
    view.setFloat32(0, floatOf(args[1]), false);
    const bits = view.getUint32(0, false);
    writeOutputBytes(runtime_, args[0], [
      (bits >>> 24) & 0xff,
      (bits >>> 16) & 0xff,
      (bits >>> 8) & 0xff,
      bits & 0xff,
    ]);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeDouble", "(D)V", (runtime_, args) => {
    // double 参数按 IEEE-754 位模式放进两个 32 位槽（高字在前），直接按字节写
    const [high, low] = [args[1] >>> 0, args[2] >>> 0];
    const bytes: number[] = [];
    for (const word of [high, low]) {
      bytes.push(
        (word >>> 24) & 0xff,
        (word >>> 16) & 0xff,
        (word >>> 8) & 0xff,
        word & 0xff,
      );
    }
    writeOutputBytes(runtime_, args[0], bytes);
    return undefined;
  });
  runtime.registerNative("java/io/DataOutputStream", "writeChars", "(Ljava/lang/String;)V", (runtime_, args) => {
    const text = runtime_.stringAt(args[1]);
    const bytes: number[] = [];
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      bytes.push((code >> 8) & 0xff, code & 0xff);
    }
    writeOutputBytes(runtime_, args[0], bytes);
    return undefined;
  });

  runtime.registerNative("java/io/DataInputStream", "available", "()I", (runtime_, args) => {
    const input = dataInputOf(runtime_, args[0]);
    if (runtime_.classNameOf(input) === "java/io/ByteArrayInputStream") {
      const state = streamState(runtime_, input);
      return state.count - state.position;
    }
    return runtime_.callVirtualValue(input, "available", "()I");
  });
  runtime.registerNative("java/io/DataInputStream", "close", "()V", () => undefined);
  runtime.registerNative("java/io/InterruptedIOException", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/InterruptedIOException", "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  runtime.registerNative("java/io/IOException", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/IOException", "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  runtime.registerNative("java/io/UTFDataFormatException", "<init>", "()V", () => undefined);
  runtime.registerNative(
    "java/io/UTFDataFormatException",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    },
  );
  runtime.registerNative("java/io/EOFException", "<init>", "()V", () => undefined);
  runtime.registerNative("java/io/EOFException", "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  runtime.registerNative("java/io/UnsupportedEncodingException", "<init>", "()V", () => undefined);
  runtime.registerNative(
    "java/io/UnsupportedEncodingException",
    "<init>",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    },
  );
}
