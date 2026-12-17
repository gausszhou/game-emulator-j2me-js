import { Interpreter, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * CLDC 基础类库的边角语义：容器用 equals 查找、流区间校验、
 * DataInputStream 委托底层 mark/reset、装箱类窄化与精确 Long 比较、
 * PrintStream 对 null/对象与底层 OutputStream 的处理。
 */
function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    call(handle, "<init>", descriptor, args);
    return handle;
  };
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  const text = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  return { runtime, interpreter, call, callStatic, make, errorClass, text };
}

function byteArray(runtime: Runtime, bytes: number[]) {
  const handle = runtime.allocateArray("B", bytes.length);
  const values = runtime.arrayAt(handle).values;
  for (let i = 0; i < bytes.length; i += 1) values[i] = bytes[i]! & 0xff;
  return handle;
}

describe("CLDC 容器边角语义", () => {
  it("Vector.lastIndexOf(Object,int) 按 equals 比较并遵守 fromIndex 边界", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    const first = h.runtime.allocateString("same");
    const second = h.runtime.allocateString("same"); // 不同对象/句柄、内容相同
    const third = h.runtime.allocateString("same");
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [first]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.runtime.internString("other")]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [second]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [third]);

    // 用另一个内容相同但非同一实例的 String 查找
    const probe = h.runtime.allocateString("same");
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;)I", [probe])).toBe(3);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;I)I", [probe, 2])).toBe(2);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;I)I", [probe, 0])).toBe(0);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;I)I", [probe, 99])).toBe(3);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;I)I", [probe, -1])).toBe(-1);
  });

  it("Enumeration 耗尽后 nextElement 抛 NoSuchElementException", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.runtime.internString("only")]);
    const enumeration = h.call(vector, "elements", "()Ljava/util/Enumeration;")!;
    expect(h.call(enumeration, "hasMoreElements", "()Z")).toBe(1);
    expect(h.call(enumeration, "nextElement", "()Ljava/lang/Object;")).toBe(
      h.runtime.internString("only"),
    );
    expect(h.call(enumeration, "hasMoreElements", "()Z")).toBe(0);
    expect(h.errorClass(() => h.call(enumeration, "nextElement", "()Ljava/lang/Object;"))).toBe(
      "java/util/NoSuchElementException",
    );
  });
});

describe("CLDC 流区间与 mark/reset 委托", () => {
  it("ByteArrayInputStream([BII) 校验 null 与 offset/length 越界", () => {
    const h = harness();
    const bytes = byteArray(h.runtime, [1, 2, 3, 4]);
    const stream = h.runtime.allocateObject("java/io/ByteArrayInputStream");
    expect(h.errorClass(() => h.call(stream, "<init>", "([BII)V", [0, 0, 1]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(stream, "<init>", "([BII)V", [bytes, -1, 1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(stream, "<init>", "([BII)V", [bytes, 0, -1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(stream, "<init>", "([BII)V", [bytes, 2, 3]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(stream, "<init>", "([BII)V", [bytes, 5, 0]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
  });

  it("read/write 的 [BII 越界抛 IndexOutOfBoundsException，null 抛 NPE", () => {
    const h = harness();
    const bytes = byteArray(h.runtime, [1, 2, 3]);
    const input = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const buffer = byteArray(h.runtime, [0, 0, 0]);
    for (const [off, len] of [[-1, 1], [0, -1], [2, 2]] as const) {
      expect(
        h.errorClass(() => h.call(input, "read", "([BII)I", [buffer, off, len])),
        `read(${off},${len})`,
      ).toBe("java/lang/IndexOutOfBoundsException");
    }
    expect(h.errorClass(() => h.call(input, "read", "([B)I", [0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(input, "read", "([BII)I", [0, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );

    const output = h.make("java/io/ByteArrayOutputStream");
    expect(
      h.errorClass(() => h.call(output, "write", "([BII)V", [buffer, 2, 2])),
    ).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(output, "write", "([BII)V", [0, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    // 长度为 0 且 offset=数组长度合法
    expect(() => h.call(output, "write", "([BII)V", [buffer, 3, 0])).not.toThrow();
  });

  it("DataInputStream.markSupported/mark/reset 委托底层流", () => {
    const h = harness();
    const bytes = byteArray(h.runtime, [10, 20, 30]);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    expect(h.call(data, "markSupported", "()Z")).toBe(1);
    expect(h.call(data, "read", "()I")).toBe(10);
    h.call(data, "mark", "(I)V", [16]);
    expect(h.call(data, "read", "()I")).toBe(20);
    h.call(data, "reset", "()V");
    expect(h.call(data, "read", "()I")).toBe(20);

    // 底层是不支持 mark 的裸 InputStream：markSupported=false，reset 抛 IOException。
    const plain = h.runtime.allocateObject("java/io/InputStream");
    const plainData = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [plain]);
    expect(h.call(plainData, "markSupported", "()Z")).toBe(0);
    expect(h.errorClass(() => h.call(plainData, "reset", "()V"))).toBe("java/io/IOException");
  });

  it("DataInputStream.skipBytes 负数返回 0，不把位置往回退", () => {
    const h = harness();
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [byteArray(h.runtime, [1, 2, 3])]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    expect(h.call(data, "read", "()I")).toBe(1);
    expect(h.call(data, "skipBytes", "(I)I", [-5])).toBe(0);
    expect(h.call(data, "read", "()I")).toBe(2);
  });
});

describe("CLDC 装箱类边角语义", () => {
  it("Boolean.parseBoolean 对 null 与带空白字符串返回 false", () => {
    const h = harness();
    expect(h.callStatic("java/lang/Boolean", "parseBoolean", "(Ljava/lang/String;)Z", [0])).toBe(0);
    expect(
      h.callStatic("java/lang/Boolean", "parseBoolean", "(Ljava/lang/String;)Z", [
        h.runtime.internString(" true "),
      ]),
    ).toBe(0);
    expect(
      h.callStatic("java/lang/Boolean", "parseBoolean", "(Ljava/lang/String;)Z", [
        h.runtime.internString("TrUe"),
      ]),
    ).toBe(1);
  });

  it("Byte/Short.parse 严格检查自身范围", () => {
    const h = harness();
    expect(
      h.callStatic("java/lang/Byte", "parseByte", "(Ljava/lang/String;)B", [h.runtime.internString("-128")]),
    ).toBe(-128);
    expect(
      h.errorClass(() =>
        h.callStatic("java/lang/Byte", "parseByte", "(Ljava/lang/String;)B", [h.runtime.internString("128")]),
      ),
    ).toBe("java/lang/NumberFormatException");
    expect(
      h.callStatic("java/lang/Short", "parseShort", "(Ljava/lang/String;)S", [
        h.runtime.internString("32767"),
      ]),
    ).toBe(32767);
    expect(
      h.errorClass(() =>
        h.callStatic("java/lang/Short", "parseShort", "(Ljava/lang/String;)S", [
          h.runtime.internString("-32769"),
        ]),
      ),
    ).toBe("java/lang/NumberFormatException");
  });

  it("Float.byteValue/shortValue 先向零取整再窄化", () => {
    const h = harness();
    const boxed = (value: number) =>
      h.callStatic("java/lang/Float", "valueOf", "(F)Ljava/lang/Float;", [value])!;
    expect(h.call(boxed(200.9), "byteValue", "()B")).toBe(-56);
    expect(h.call(boxed(-200.9), "byteValue", "()B")).toBe(56);
    expect(h.call(boxed(70000.5), "shortValue", "()S")).toBe(4464);
    expect(h.call(boxed(Number.NaN), "shortValue", "()S")).toBe(0);
  });

  it("Long.equals/hashCode 比较原始 hi/lo 位，不受 2^53 精度丢失影响", () => {
    const h = harness();
    const makeLong = (hi: number, lo: number) =>
      h.callStatic("java/lang/Long", "valueOf", "(J)Ljava/lang/Long;", [hi, lo])!;
    // 9007199254740993 与 9007199254740992 转成 JS number 后相同，
    // 但按 long 位模式必须判定为不相等。
    const a = makeLong(0x00200000, 1);
    const b = makeLong(0x00200000, 0);
    const sameA = makeLong(0x00200000, 1);
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [sameA])).toBe(1);
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [b])).toBe(0);
    expect(h.call(a, "hashCode", "()I")).toBe((0x00200000 ^ 1) | 0);
    expect(h.call(b, "hashCode", "()I")).toBe((0x00200000 ^ 0) | 0);
  });
});

describe("CLDC PrintStream 语义", () => {
  it("print/println(String) 遇到 null 输出 null；println(Object) 调用 toString", () => {
    const h = harness();
    let output = "";
    h.runtime.setOutputHandler((text) => {
      output += text;
    });
    const stream = h.make("java/io/PrintStream");
    h.call(stream, "println", "(Ljava/lang/String;)V", [0]);
    h.call(stream, "print", "(Ljava/lang/String;)V", [0]);
    const boxed = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [42])!;
    h.call(stream, "println", "(Ljava/lang/Object;)V", [boxed]);
    expect(output).toBe("null\nnull42\n");
  });

  it("PrintStream(OutputStream) 把输出写入底层流而不是宿主输出", () => {
    const h = harness();
    let hostOutput = "";
    h.runtime.setOutputHandler((text) => {
      hostOutput += text;
    });
    const sink = h.make("java/io/ByteArrayOutputStream");
    const stream = h.make("java/io/PrintStream", "(Ljava/io/OutputStream;)V", [sink]);
    h.call(stream, "println", "(Ljava/lang/String;)V", [h.runtime.internString("hi")]);
    const bytes = h.call(sink, "toByteArray", "()[B")!;
    expect(h.runtime.arrayAt(bytes).values).toEqual([104, 105, 10]);
    expect(hostOutput).toBe("");
  });
});
