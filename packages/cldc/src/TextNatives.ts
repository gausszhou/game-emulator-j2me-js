import { JavaException as javaException, type Runtime } from "@gausszhou/j2me-jvm";

interface ReaderState {
  text: string;
  position: number;
}

interface WriterState {
  text: string;
}

const BAIS = "java/io/ByteArrayInputStream";
const BAOS = "java/io/ByteArrayOutputStream";
const DIS = "java/io/DataInputStream";
const DOS = "java/io/DataOutputStream";

function readerOf(runtime: Runtime, handle: number): ReaderState {
  return runtime.hostAt<ReaderState>(handle);
}

function writerOf(runtime: Runtime, handle: number): WriterState {
  return runtime.hostAt<WriterState>(handle);
}

/** 从字节流里取出尚未读取的字节（支持 BAIS 与包着 BAIS 的 DataInputStream）。 */
function remainingBytes(runtime: Runtime, stream: number): number[] {
  let current = stream;
  if (runtime.classNameOf(current) === DIS) current = runtime.getField(current, "__in");
  if (current === 0 || runtime.classNameOf(current) !== BAIS) return [];
  const bytesHandle = runtime.getField(current, "__bytes");
  if (bytesHandle === 0) return [];
  const values = runtime.arrayAt(bytesHandle).values;
  const offset = runtime.getField(current, "__offset");
  const count = runtime.getField(current, "__count");
  const position = runtime.getField(current, "__position");
  return values.slice(offset + position, offset + count);
}

/** 把 UTF-8 字节写进目标字节流（BAIS 或包着 BAIS 的 DataOutputStream）。 */
function writeBytes(runtime: Runtime, stream: number, bytes: readonly number[]): void {
  let target = stream;
  if (runtime.classNameOf(target) === DOS) target = runtime.getField(target, "__out");
  if (target === 0 || runtime.classNameOf(target) !== BAOS) return;
  const sink = runtime.hostAt<{ bytes: number[] }>(target);
  for (const byte of bytes) sink.bytes.push(byte & 0xff);
}

function appendChars(runtime: Runtime, handle: number, text: string): void {
  writerOf(runtime, handle).text += text;
}

/** 追加到 Writer 自身，并在有底层字节流时同步写出去。 */
function writeText(runtime: Runtime, handle: number, text: string): void {
  appendChars(runtime, handle, text);
  const output = runtime.getField(handle, "__out");
  if (output !== 0) writeBytes(runtime, output, encode(text));
}

function encode(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

export function registerTextNatives(runtime: Runtime): void {
  // Reader 基类：所有实现共享 host 上的 text/position
  runtime.registerNative("java/io/Reader", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], { text: "", position: 0 });
    return undefined;
  });
  runtime.registerNative("java/io/Reader", "<init>", "(Ljava/lang/Object;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__lock", args[1]);
    runtime_.setHost(args[0], { text: "", position: 0 });
    return undefined;
  });
  runtime.registerNative("java/io/Reader", "read", "()I", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    if (state.position >= state.text.length) return -1;
    const code = state.text.charCodeAt(state.position);
    state.position += 1;
    return code;
  });
  runtime.registerNative("java/io/Reader", "read", "([C)I", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    if (state.position >= state.text.length) return -1;
    const array = runtime_.arrayAt(args[1]);
    const count = Math.min(array.values.length, state.text.length - state.position);
    for (let i = 0; i < count; i += 1) {
      array.values[i] = state.text.charCodeAt(state.position + i);
    }
    state.position += count;
    return count;
  });
  runtime.registerNative("java/io/Reader", "read", "([CII)I", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    if (state.position >= state.text.length) return -1;
    const array = runtime_.arrayAt(args[1]);
    const offset = args[2];
    const length = args[3];
    const count = Math.min(length, state.text.length - state.position);
    for (let i = 0; i < count; i += 1) {
      array.values[offset + i] = state.text.charCodeAt(state.position + i);
    }
    state.position += count;
    return count;
  });
  runtime.registerNative("java/io/Reader", "skip", "(J)J", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    const requested = args[1] * 4294967296 + (args[2] >>> 0);
    const amount = Math.max(0, Math.min(requested, state.text.length - state.position));
    state.position += amount;
    return amount;
  });
  runtime.registerNative("java/io/Reader", "ready", "()Z", () => 1);
  runtime.registerNative("java/io/Reader", "markSupported", "()Z", () => 0);
  runtime.registerNative("java/io/Reader", "mark", "(I)V", () => undefined);
  runtime.registerNative("java/io/Reader", "reset", "()V", (runtime_) => {
    const handle = runtime_.allocateObject("java/io/IOException");
    runtime_.setField(handle, "__message", runtime_.internString("Reader 不支持 reset"));
    throw new javaException(handle);
  });
  runtime.registerNative("java/io/Reader", "close", "()V", () => undefined);

  // Writer 基类
  runtime.registerNative("java/io/Writer", "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], { text: "" });
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "<init>", "(Ljava/lang/Object;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__lock", args[1]);
    runtime_.setHost(args[0], { text: "" });
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "write", "(I)V", (runtime_, args) => {
    writeText(runtime_, args[0], String.fromCharCode(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "write", "([C)V", (runtime_, args) => {
    writeText(
      runtime_,
      args[0],
      runtime_.arrayAt(args[1]).values.map((value) => String.fromCharCode(value & 0xffff)).join(""),
    );
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "write", "([CII)V", (runtime_, args) => {
    const text = runtime_
      .arrayAt(args[1])
      .values.slice(args[2], args[2] + args[3])
      .map((value) => String.fromCharCode(value & 0xffff))
      .join("");
    writeText(runtime_, args[0], text);
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "write", "(Ljava/lang/String;)V", (runtime_, args) => {
    writeText(runtime_, args[0], runtime_.stringAt(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "write", "(Ljava/lang/String;II)V", (runtime_, args) => {
    const text = runtime_.stringAt(args[1]);
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > text.length - length) {
      const handle = runtime_.allocateObject("java/lang/IndexOutOfBoundsException");
      runtime_.setField(handle, "__message", runtime_.internString("Writer.write 区间越界"));
      throw new javaException(handle);
    }
    writeText(runtime_, args[0], text.slice(offset, offset + length));
    return undefined;
  });
  runtime.registerNative("java/io/Writer", "flush", "()V", () => undefined);
  runtime.registerNative("java/io/Writer", "close", "()V", () => undefined);

  // InputStreamReader：构造时把底层字节流一次性解码
  const initReader = (runtime_: Runtime, args: readonly number[]): void => {
    const bytes = remainingBytes(runtime_, args[1]);
    const text = new TextDecoder().decode(Uint8Array.from(bytes));
    runtime_.setHost(args[0], { text, position: 0 });
  };
  runtime.registerNative("java/io/InputStreamReader", "<init>", "(Ljava/io/InputStream;)V", (runtime_, args) => {
    initReader(runtime_, args);
    return undefined;
  });
  runtime.registerNative(
    "java/io/InputStreamReader",
    "<init>",
    "(Ljava/io/InputStream;Ljava/lang/String;)V",
    (runtime_, args) => {
      initReader(runtime_, args);
      return undefined;
    },
  );
  runtime.registerNative("java/io/InputStreamReader", "read", "()I", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    if (state.position >= state.text.length) return -1;
    const code = state.text.charCodeAt(state.position);
    state.position += 1;
    return code;
  });
  runtime.registerNative("java/io/InputStreamReader", "read", "([CII)I", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    if (state.position >= state.text.length) return -1;
    const array = runtime_.arrayAt(args[1]);
    const count = Math.min(args[3], state.text.length - state.position);
    for (let i = 0; i < count; i += 1) {
      array.values[args[2] + i] = state.text.charCodeAt(state.position + i);
    }
    state.position += count;
    return count;
  });
  runtime.registerNative("java/io/InputStreamReader", "skip", "(J)J", (runtime_, args) => {
    const state = readerOf(runtime_, args[0]);
    const requested = args[1] * 4294967296 + (args[2] >>> 0);
    const amount = Math.min(requested, state.text.length - state.position);
    state.position += Math.max(0, amount);
    return Math.max(0, amount);
  });
  runtime.registerNative("java/io/InputStreamReader", "ready", "()Z", () => 1);
  runtime.registerNative("java/io/InputStreamReader", "markSupported", "()Z", () => 0);
  runtime.registerNative("java/io/InputStreamReader", "mark", "(I)V", () => undefined);
  runtime.registerNative("java/io/InputStreamReader", "reset", "()V", (runtime_) => {
    const handle = runtime_.allocateObject("java/io/IOException");
    runtime_.setField(handle, "__message", runtime_.internString("InputStreamReader 不支持 reset"));
    throw new javaException(handle);
  });
  runtime.registerNative("java/io/InputStreamReader", "close", "()V", () => undefined);

  // OutputStreamWriter：每次写入追加到 host 文本，并同步编码到底层流
  const initWriter = (runtime_: Runtime, args: readonly number[]): void => {
    runtime_.setHost(args[0], { text: "" });
    runtime_.setField(args[0], "__out", args[1]);
  };
  runtime.registerNative(
    "java/io/OutputStreamWriter",
    "<init>",
    "(Ljava/io/OutputStream;)V",
    (runtime_, args) => {
      initWriter(runtime_, args);
      return undefined;
    },
  );
  runtime.registerNative(
    "java/io/OutputStreamWriter",
    "<init>",
    "(Ljava/io/OutputStream;Ljava/lang/String;)V",
    (runtime_, args) => {
      initWriter(runtime_, args);
      return undefined;
    },
  );
  runtime.registerNative("java/io/OutputStreamWriter", "write", "(I)V", (runtime_, args) => {
    writeText(runtime_, args[0], String.fromCharCode(args[1]));
    return undefined;
  });
  runtime.registerNative("java/io/OutputStreamWriter", "write", "([C)V", (runtime_, args) => {
    writeText(
      runtime_,
      args[0],
      runtime_.arrayAt(args[1]).values.map((value) => String.fromCharCode(value & 0xffff)).join(""),
    );
    return undefined;
  });
  runtime.registerNative("java/io/OutputStreamWriter", "write", "([CII)V", (runtime_, args) => {
    writeText(
      runtime_,
      args[0],
      runtime_
        .arrayAt(args[1])
        .values.slice(args[2], args[2] + args[3])
        .map((value) => String.fromCharCode(value & 0xffff))
        .join(""),
    );
    return undefined;
  });
  runtime.registerNative(
    "java/io/OutputStreamWriter",
    "write",
    "(Ljava/lang/String;)V",
    (runtime_, args) => {
      writeText(runtime_, args[0], runtime_.stringAt(args[1]));
      return undefined;
    },
  );
  runtime.registerNative(
    "java/io/OutputStreamWriter",
    "write",
    "(Ljava/lang/String;II)V",
    (runtime_, args) => {
      const text = runtime_.stringAt(args[1]);
      const offset = args[2];
      const length = args[3];
      if (offset < 0 || length < 0 || offset > text.length - length) {
        const handle = runtime_.allocateObject("java/lang/IndexOutOfBoundsException");
        runtime_.setField(handle, "__message", runtime_.internString("OutputStreamWriter.write 区间越界"));
        throw new javaException(handle);
      }
      writeText(runtime_, args[0], text.slice(offset, offset + length));
      return undefined;
    },
  );
  runtime.registerNative("java/io/OutputStreamWriter", "flush", "()V", () => undefined);
  runtime.registerNative("java/io/OutputStreamWriter", "close", "()V", () => undefined);
}
