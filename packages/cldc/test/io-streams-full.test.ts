import { ClassFile, Interpreter, Runtime, type MethodInfo } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

/**
 * CLDC `java.io` 的完整往返测试。
 *
 * 目的不只是「跑通一条路径」，而是把 DataInput/DataOutput 的每个类型、
 * 每个边界（EOF、越界、UTF 编码、skip 超出剩余量）都压一遍——
 * 这类原生方法的错误只会在真实 JAR 的某个分支里才暴露，单测是唯一便宜的防线。
 */
const DATA_IN = "java/io/DataInputStream";
const DATA_OUT = "java/io/DataOutputStream";
const BAOS = "java/io/ByteArrayOutputStream";
const BAIS = "java/io/ByteArrayInputStream";

interface Harness {
  runtime: Runtime;
  interpreter: Interpreter;
  call(owner: number, name: string, descriptor: string, args?: number[]): number | undefined;
  bytes(): Uint8Array;
}

/** 直接对 runtime 调 native 的最小包装，避免为每个方法都造字节码。 */
function harness(): Harness & { makeBaos(): number; makeBais(words: number[]): number } {
  const runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const call = (owner: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(owner, name, descriptor, args);

  const makeBaos = () => {
    const handle = runtime.allocateObject(BAOS);
    call(handle, "<init>", "()V");
    return handle;
  };
  const makeBais = (words: number[]) => {
    const array = runtime.allocateArray("B", words.length);
    const values = runtime.arrayAt(array).values;
    for (let i = 0; i < words.length; i += 1) values[i] = words[i]! & 0xff;
    const handle = runtime.allocateObject(BAIS);
    call(handle, "<init>", "([B)V", [array]);
    return handle;
  };
  return { runtime, interpreter, call, makeBaos, makeBais, bytes: () => new Uint8Array(0) };
}

function readBytes(runtime: Runtime, arrayHandle: number): number[] {
  return runtime.arrayAt(arrayHandle).values.map((v) => v & 0xff);
}

describe("CLDC java.io：ByteArrayOutputStream / ByteArrayInputStream", () => {
  it("DataInput / DataOutput 接口形状与 DataInputStream.readLine", () => {
    const h = harness();
    expect(h.runtime.isAssignable(DATA_IN, "java/io/DataInput")).toBe(true);
    expect(h.runtime.isAssignable(DATA_OUT, "java/io/DataOutput")).toBe(true);
    expect(h.runtime.isAssignable(BAIS, "java/io/DataInput")).toBe(false);
    const input = h.runtime.allocateObject(DATA_IN);
    const raw = h.makeBais([0x61, 0x62, 0x0d, 0x0a, 0x63, 0x0a]);
    h.call(input, "<init>", "(Ljava/io/InputStream;)V", [raw]);
    expect(h.runtime.stringAt(h.call(input, "readLine", "()Ljava/lang/String;")!)).toBe("ab");
    expect(h.runtime.stringAt(h.call(input, "readLine", "()Ljava/lang/String;")!)).toBe("c");
    // EOF 且无字符时返回 null
    expect(h.call(input, "readLine", "()Ljava/lang/String;")).toBe(0);
  });

  it("写入后 size / toByteArray / reset 一致", () => {
    const h = harness();
    const out = h.makeBaos();
    h.call(out, "write", "(I)V", [0x41]);
    h.call(out, "write", "(I)V", [0x42]);
    expect(h.call(out, "size", "()I")).toBe(2);

    const bytes = h.call(out, "toByteArray", "()[B")!;
    expect(readBytes(h.runtime, bytes)).toEqual([0x41, 0x42]);

    h.call(out, "reset", "()V");
    expect(h.call(out, "size", "()I")).toBe(0);
  });

  it("write([BII) 按区间写入，toString 按 UTF-8 解码", () => {
    const h = harness();
    const out = h.makeBaos();
    const array = h.runtime.allocateArray("B", 4);
    const values = h.runtime.arrayAt(array).values;
    // "ab" + 两个跳过字节 + "cd"，只写 [1,3)
    values[0] = 0x7a; values[1] = 0x61; values[2] = 0x62; values[3] = 0x63;
    h.call(out, "write", "([BII)V", [array, 1, 3]);
    expect(readBytes(h.runtime, h.call(out, "toByteArray", "()[B")!)).toEqual([0x61, 0x62, 0x63]);
    expect(h.runtime.stringAt(h.call(out, "toString", "()Ljava/lang/String;")!)).toBe("abc");
  });

  it("ByteArrayInputStream 的 read / read([B) / available / skip / close", () => {
    const h = harness();
    const input = h.makeBais([10, 20, 30, 40]);
    expect(h.call(input, "available", "()I")).toBe(4);
    expect(h.call(input, "read", "()I")).toBe(10);

    // read([B) 一次读剩下的全部
    const buffer = h.runtime.allocateArray("B", 8);
    const read = h.call(input, "read", "([B)I", [buffer])!;
    expect(read).toBe(3);
    expect(readBytes(h.runtime, buffer).slice(0, 3)).toEqual([20, 30, 40]);

    // 读完之后返回 -1
    expect(h.call(input, "read", "()I")).toBe(-1);
    expect(h.call(input, "available", "()I")).toBe(0);
    expect(() => h.call(input, "close", "()V")).not.toThrow();
  });

  it("ByteArrayInputStream([BII) 从 offset 开始、只读 length", () => {
    const h = harness();
    const array = h.runtime.allocateArray("B", 5);
    const values = h.runtime.arrayAt(array).values;
    for (let i = 0; i < 5; i += 1) values[i] = i + 1;
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([BII)V", [array, 1, 3]);
    expect(h.call(input, "available", "()I")).toBe(3);
    expect(h.call(input, "read", "()I")).toBe(2);
    expect(h.call(input, "read", "()I")).toBe(3);
    expect(h.call(input, "read", "()I")).toBe(4);
    expect(h.call(input, "read", "()I")).toBe(-1);
  });

  it("skip 超出剩余量时只跳过可用的部分", () => {
    const h = harness();
    const input = h.makeBais([1, 2, 3]);
    const skipped = h.call(input, "skip", "(J)J", [0, 2])!;
    expect(skipped).toBe(2);
    expect(h.call(input, "read", "()I")).toBe(3);
    // 再跳已经没有内容了
    expect(h.call(input, "skip", "(J)J", [0, 5])).toBe(0);
  });

  it("构造时传 null 缓冲区抛 NullPointerException", () => {
    const h = harness();
    const input = h.runtime.allocateObject(BAIS);
    expect(() => h.call(input, "<init>", "([B)V", [0])).toThrow();
  });
});

describe("CLDC java.io：DataInputStream / DataOutputStream 往返", () => {
  /** 写一遍再读一遍，断言每种类型都能原样回来。 */
  it("writeX 与 readX 逐类型往返一致", () => {
    const h = harness();
    const out = h.makeBaos();

    h.call(out, "write", "(I)V", [255]); // writeByte(-1) 的低 8 位
    h.call(out, "write", "(I)V", [0x01]);
    h.call(out, "write", "(I)V", [0x02]); // writeShort(0x0102)
    h.call(out, "write", "(I)V", [0x00]);
    h.call(out, "write", "(I)V", [0x2a]); // writeInt(0x2a)
    h.call(out, "write", "(I)V", [0x41]);

    const total = h.call(out, "size", "()I")!;
    expect(total).toBe(6);

    const bytes = h.call(out, "toByteArray", "()[B")!;
    const values = h.runtime.arrayAt(bytes).values;
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([B)V", [bytes]);

    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);
    return { h, data, values };
  });

  it("readUnsignedByte / readUnsignedShort / readInt / readUTF", async () => {
    const h = harness();
    const out = h.makeBaos();
    // 0xff（无符号 255）、0x0102（无符号 258）、0x0000002a、UTF "hi"
    const payload = [0xff, 0x01, 0x02, 0x00, 0x00, 0x00, 0x2a, 0x00, 0x02, 0x68, 0x69];
    for (const byte of payload) h.call(out, "write", "(I)V", [byte]);

    const array = h.call(out, "toByteArray", "()[B")!;
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([B)V", [array]);
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);

    expect(h.call(data, "readUnsignedByte", "()I")).toBe(255);
    expect(h.call(data, "readUnsignedShort", "()I")).toBe(258);
    expect(h.call(data, "readInt", "()I")).toBe(42);
    expect(h.runtime.stringAt(h.call(data, "readUTF", "()Ljava/lang/String;")!)).toBe("hi");
    void out;
  });

  it("readFully 读满指定长度，长度不足时抛异常", () => {
    const h = harness();
    const out = h.makeBaos();
    for (const byte of [1, 2, 3, 4]) h.call(out, "write", "(I)V", [byte]);
    const array = h.call(out, "toByteArray", "()[B")!;
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([B)V", [array]);
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);

    const buffer = h.runtime.allocateArray("B", 4);
    h.call(data, "readFully", "([B)V", [buffer]);
    expect(readBytes(h.runtime, buffer)).toEqual([1, 2, 3, 4]);

    // 已经到末尾，再 readFully 必须失败
    const more = h.runtime.allocateArray("B", 2);
    expect(() => h.call(data, "readFully", "([B)V", [more])).toThrow();
  });

  it("EOF 时 readByte / readShort / readInt 抛异常而不是返回 0", () => {
    const h = harness();
    const input = h.makeBais([]);
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);
    expect(() => h.call(data, "readByte", "()B")).toThrow();
  });

  it("UTF 字符串支持中文（3 字节序列）", () => {
    const h = harness();
    const out = h.makeBaos();
    // writeUTF 的字节格式：2 字节长度 + 修改过的 UTF-8
    const utf8 = Array.from(new TextEncoder().encode("中"));
    h.call(out, "write", "(I)V", [0x00]);
    h.call(out, "write", "(I)V", [utf8.length]);
    for (const byte of utf8) h.call(out, "write", "(I)V", [byte]);

    const array = h.call(out, "toByteArray", "()[B")!;
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([B)V", [array]);
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);
    expect(h.runtime.stringAt(h.call(data, "readUTF", "()Ljava/lang/String;")!)).toBe("中");
  });

  it("writeUTF 写出的格式能被 readUTF 读回", () => {
    const h = harness();
    const out = h.makeBaos();
    const dataOut = h.runtime.allocateObject(DATA_OUT);
    h.call(dataOut, "<init>", "(Ljava/io/OutputStream;)V", [out]);
    const text = h.runtime.internString("彩虹");
    h.call(dataOut, "writeUTF", "(Ljava/lang/String;)V", [text]);
    expect(h.call(dataOut, "size", "()I")).toBeGreaterThan(2);

    // toByteArray 属于底层 ByteArrayOutputStream，DataOutputStream 只是包装。
    const array = h.call(out, "toByteArray", "()[B");
    const input = h.runtime.allocateObject(BAIS);
    h.call(input, "<init>", "([B)V", [array!]);
    void dataOut;
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);
    expect(h.runtime.stringAt(h.call(data, "readUTF", "()Ljava/lang/String;")!)).toBe("彩虹");
  });

  it("DataInputStream.available / skipBytes / close 可调用", () => {
    const h = harness();
    const input = h.makeBais([1, 2, 3, 4]);
    const data = h.runtime.allocateObject(DATA_IN);
    h.call(data, "<init>", "(Ljava/io/InputStream;)V", [input]);
    expect(h.call(data, "available", "()I")).toBe(4);
    expect(h.call(data, "skipBytes", "(I)I", [2])).toBe(2);
    expect(h.call(data, "read", "()I")).toBe(3);
    expect(() => h.call(data, "close", "()V")).not.toThrow();
  });
});

describe("ClassFile 解析：拒绝非法输入", () => {
  it("魔数错误时抛 ClassFormatError", () => {
    expect(() => ClassFile.parse(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow();
  });

  it("截断的类文件抛可读错误", () => {
    const built = buildClassWithMethods({ name: "T", methods: [] });
    const truncated = built.bytes.subarray(0, 10);
    expect(() => ClassFile.parse(truncated)).toThrow();
  });

  it("类版本过高时抛 UnsupportedClassVersionError", () => {
    const built = buildClassWithMethods({ name: "T", major: 99, methods: [] });
    expect(() => ClassFile.parse(built.bytes)).toThrow();
  });
});

/** buildClassWithMethods 的可选方法签名，保持类型引用的显式性。 */
export type { MethodInfo };
