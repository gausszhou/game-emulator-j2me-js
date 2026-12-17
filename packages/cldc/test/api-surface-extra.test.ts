import { Interpreter, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * CLDC 1.1 公共 API 补齐后的回归用例：Double、常量字段、TimerTask 取消、
 * 字符串/容器/流的边界语义。均按 JSR-139 的公开行为断言。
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
  const intern = (text: string) => runtime.internString(text);
  const text = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  return { runtime, interpreter, call, callStatic, make, intern, text, errorClass };
}

const bits = new DataView(new ArrayBuffer(8));
function doubleSlots(value: number): number[] {
  bits.setFloat64(0, value);
  return [bits.getUint32(0), bits.getUint32(4)];
}
function longSlots(value: number): number[] {
  return [Math.floor(value / 4294967296) | 0, value >>> 0];
}

describe("CLDC Double 与浮点装箱补充", () => {
  it("parseDouble / toString / valueOf / 特殊值 / 位转换", () => {
    const h = harness();
    const parse = (s: string) =>
      h.callStatic("java/lang/Double", "parseDouble", "(Ljava/lang/String;)D", [h.intern(s)])!;
    expect(parse("1.5")).toBe(1.5);
    expect(parse(" -2.25d ")).toBe(-2.25);
    expect(parse("Infinity")).toBe(Infinity);
    expect(parse("-Infinity")).toBe(-Infinity);
    expect(Number.isNaN(parse("NaN"))).toBe(true);
    expect(h.errorClass(() => parse("12x"))).toBe("java/lang/NumberFormatException");
    expect(h.errorClass(() => parse(""))).toBe("java/lang/NumberFormatException");

    const toString = (value: number) =>
      h.text(h.callStatic("java/lang/Double", "toString", "(D)Ljava/lang/String;", doubleSlots(value)));
    expect(toString(1)).toBe("1.0");
    expect(toString(1.5)).toBe("1.5");
    expect(toString(-0)).toBe("-0.0");
    expect(toString(NaN)).toBe("NaN");
    expect(toString(Infinity)).toBe("Infinity");

    const boxed = h.callStatic(
      "java/lang/Double",
      "valueOf",
      "(Ljava/lang/String;)Ljava/lang/Double;",
      [h.intern("2.5")],
    )!;
    expect(h.call(boxed, "doubleValue", "()D")).toBe(2.5);
    expect(h.text(h.call(boxed, "toString", "()Ljava/lang/String;"))).toBe("2.5");
    const same = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(2.5))!;
    expect(h.call(boxed, "equals", "(Ljava/lang/Object;)Z", [same])).toBe(1);
    expect(h.call(boxed, "hashCode", "()I")).toBe(h.call(same, "hashCode", "()I"));

    const nan1 = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(NaN))!;
    const nan2 = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(NaN))!;
    expect(h.call(nan1, "equals", "(Ljava/lang/Object;)Z", [nan2])).toBe(1);
    const zero = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(0))!;
    const negZero = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(-0))!;
    expect(h.call(zero, "equals", "(Ljava/lang/Object;)Z", [negZero])).toBe(0);

    const bitPattern = h.callStatic("java/lang/Double", "doubleToLongBits", "(D)J", doubleSlots(1))!;
    expect(bitPattern).toBe(0x3ff0000000000000);
    const back = h.callStatic("java/lang/Double", "longBitsToDouble", "(J)D", longSlots(0x4000000000000000))!;
    expect(back).toBe(2);

    const neg = h.callStatic("java/lang/Double", "valueOf", "(D)Ljava/lang/Double;", doubleSlots(-3.9))!;
    expect(h.call(neg, "intValue", "()I")).toBe(-3);
    expect(h.call(neg, "byteValue", "()B")).toBe(-3);
    expect(h.call(neg, "shortValue", "()S")).toBe(-3);
    expect(h.call(neg, "floatValue", "()F")).toBe(Math.fround(-3.9));
    expect(h.call(neg, "isNaN", "()Z")).toBe(0);
    expect(h.call(neg, "isInfinite", "()Z")).toBe(0);
  });

  it("Float(double)、parseByte/parseShort 指定进制与实例 toString", () => {
    const h = harness();
    const f = h.make("java/lang/Float", "(D)V", doubleSlots(1.25));
    expect(h.call(f, "floatValue", "()F")).toBe(1.25);
    expect(h.call(f, "doubleValue", "()D")).toBe(1.25);
    expect(h.call(f, "longValue", "()J")).toBe(1);
    expect(h.callStatic("java/lang/Byte", "parseByte", "(Ljava/lang/String;I)B", [h.intern("7f"), 16])).toBe(127);
    expect(h.callStatic("java/lang/Short", "parseShort", "(Ljava/lang/String;I)S", [h.intern("7fff"), 16])).toBe(32767);
    const b = h.make("java/lang/Byte", "(B)V", [-1]);
    expect(h.text(h.call(b, "toString", "()Ljava/lang/String;"))).toBe("-1");
    const s = h.make("java/lang/Short", "(S)V", [-2]);
    expect(h.text(h.call(s, "toString", "()Ljava/lang/String;"))).toBe("-2");
    const c = h.make("java/lang/Character", "(C)V", [65]);
    expect(h.text(h.call(c, "toString", "()Ljava/lang/String;"))).toBe("A");
    const l = h.make("java/lang/Long", "(J)V", longSlots(0x0000000100000001));
    expect(h.text(h.call(l, "toString", "()Ljava/lang/String;"))).toBe("4294967297");
  });

  it("公开常量字段与单例", () => {
    const h = harness();
    const i = (owner: string, name: string, descriptor = "I") =>
      h.runtime.getStatic(h.runtime.staticKey(owner, name, descriptor));
    expect(i("java/lang/Integer", "MIN_VALUE")).toBe(-2147483648);
    expect(i("java/lang/Integer", "MAX_VALUE")).toBe(2147483647);
    expect(i("java/lang/Byte", "MIN_VALUE", "B")).toBe(-128);
    expect(i("java/lang/Short", "MAX_VALUE", "S")).toBe(32767);
    expect(i("java/util/Calendar", "YEAR")).toBe(1);
    expect(i("java/util/Calendar", "DECEMBER")).toBe(11);
    expect(h.runtime.getStatic(h.runtime.staticKey("java/lang/Float", "NaN", "F"))).toBeNaN();
    expect(h.runtime.getStatic(h.runtime.staticKey("java/lang/Float", "POSITIVE_INFINITY", "F"))).toBe(Infinity);
    const mathPi = h.runtime.getStatic(h.runtime.staticKey("java/lang/Math", "PI", "D"));
    const mathPiLo = h.runtime.getStatic(h.runtime.staticKey("java/lang/Math", "PI", "D") + "$lo");
    bits.setUint32(0, mathPi >>> 0);
    bits.setUint32(4, mathPiLo >>> 0);
    expect(bits.getFloat64(0)).toBe(Math.PI);
    const trueObj = h.runtime.getStatic(
      h.runtime.staticKey("java/lang/Boolean", "TRUE", "Ljava/lang/Boolean;"),
    );
    expect(h.call(trueObj, "booleanValue", "()Z")).toBe(1);
    expect(h.callStatic("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", [1])).toBe(trueObj);
  });
});

describe("CLDC 字符串、容器与流的边界补充", () => {
  it("String.equalsIgnoreCase(null) 返回 false，lastIndexOf 负起点返回 -1", () => {
    const h = harness();
    const s = h.intern("AbC");
    expect(h.call(s, "equalsIgnoreCase", "(Ljava/lang/String;)Z", [0])).toBe(0);
    expect(h.call(s, "equalsIgnoreCase", "(Ljava/lang/String;)Z", [h.intern("abc")])).toBe(1);
    const abc = h.intern("abc");
    expect(h.call(abc, "lastIndexOf", "(I)I", [97])).toBe(0);
    expect(h.call(abc, "lastIndexOf", "(II)I", [97, -1])).toBe(-1);
    expect(h.call(abc, "lastIndexOf", "(Ljava/lang/String;I)I", [h.intern("a"), -1])).toBe(-1);
    expect(h.call(abc, "lastIndexOf", "(Ljava/lang/String;I)I", [h.intern(""), -1])).toBe(-1);
    expect(h.call(abc, "lastIndexOf", "(Ljava/lang/String;I)I", [h.intern(""), 99])).toBe(3);
    expect(h.call(abc, "lastIndexOf", "(Ljava/lang/String;I)I", [h.intern("b"), 0])).toBe(-1);
    expect(h.call(abc, "lastIndexOf", "(Ljava/lang/String;I)I", [h.intern("b"), 1])).toBe(1);
  });

  it("String 字节/字符数组构造器校验 null 与越界", () => {
    const h = harness();
    const bytes = h.runtime.allocateArray("B", 4);
    const s = h.runtime.allocateObject("java/lang/String");
    expect(h.errorClass(() => h.call(s, "<init>", "([BII)V", [bytes, -1, 2]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(s, "<init>", "([BII)V", [bytes, 3, 2]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(s, "<init>", "([BLjava/lang/String;)V", [0, h.intern("UTF-8")]))).toBe(
      "java/lang/NullPointerException",
    );
    const chars = h.runtime.allocateArray("C", 2);
    expect(h.errorClass(() => h.call(s, "<init>", "([CII)V", [chars, 1, 2]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
  });

  it("StringBuffer 容量、负容量与 NUL 填充", () => {
    const h = harness();
    const b = h.make("java/lang/StringBuffer", "(I)V", [5]);
    expect(h.call(b, "capacity", "()I")).toBe(5);
    h.call(b, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("abcdef")]);
    expect(h.call(b, "capacity", "()I")).toBeGreaterThanOrEqual(6);
    expect(h.text(h.call(b, "toString", "()Ljava/lang/String;"))).toBe("abcdef");
    const bad = h.runtime.allocateObject("java/lang/StringBuffer");
    expect(h.errorClass(() => h.call(bad, "<init>", "(I)V", [-1]))).toBe(
      "java/lang/NegativeArraySizeException",
    );
  });

  it("Vector 容量/toString/copyInto 与 Hashtable.toString", () => {
    const h = harness();
    const v = h.make("java/util/Vector", "(I)V", [2]);
    expect(h.call(v, "capacity", "()I")).toBe(2);
    const a = h.intern("a");
    const b = h.intern("b");
    h.call(v, "addElement", "(Ljava/lang/Object;)V", [a]);
    h.call(v, "addElement", "(Ljava/lang/Object;)V", [b]);
    expect(h.call(v, "capacity", "()I")).toBe(2);
    h.call(v, "addElement", "(Ljava/lang/Object;)V", [a]);
    expect(h.call(v, "capacity", "()I")).toBeGreaterThanOrEqual(3);
    expect(h.text(h.call(v, "toString", "()Ljava/lang/String;"))).toBe("[a, b, a]");
    const short = h.runtime.allocateArray("Ljava/lang/Object;", 2);
    expect(h.errorClass(() => h.call(v, "copyInto", "([Ljava/lang/Object;)V", [short]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    const bad = h.runtime.allocateObject("java/util/Vector");
    expect(h.errorClass(() => h.call(bad, "<init>", "(I)V", [-5]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const table = h.make("java/util/Hashtable");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [a, b]);
    expect(h.text(h.call(table, "toString", "()Ljava/lang/String;"))).toBe("{a=b}");
  });

  it("Timer Date/固定频率、参数校验与 TimerTask.cancel", () => {
    const h = harness();
    let now = 10_000;
    h.runtime.setClock(() => now);
    const timer = h.make("java/util/Timer");
    const task = h.runtime.allocateObject("java/util/TimerTask");
    const date = h.make("java/util/Date", "(J)V", longSlots(10_500));
    h.call(timer, "schedule", "(Ljava/util/TimerTask;Ljava/util/Date;)V", [task, date]);
    expect(h.runtime.dueTimerTasks(now)).toEqual([]);
    expect(h.runtime.dueTimerTasks(10_500)).toEqual([task]);
    expect(h.runtime.scheduledExecutionTime(task)).toBeGreaterThan(0);

    const task2 = h.runtime.allocateObject("java/util/TimerTask");
    h.call(timer, "scheduleAtFixedRate", "(Ljava/util/TimerTask;JJ)V", [task2, ...longSlots(10), ...longSlots(20)]);
    expect(h.call(task2, "scheduledExecutionTime", "()J")).toBe(10_010);
    expect(h.call(task2, "cancel", "()Z")).toBe(1);
    expect(h.call(task2, "cancel", "()Z")).toBe(0);
    expect(h.runtime.dueTimerTasks(20_000)).toEqual([]);
    expect(h.errorClass(() => h.call(timer, "schedule", "(Ljava/util/TimerTask;JJ)V", [
      task, ...longSlots(0), ...longSlots(0),
    ]))).toBe("java/lang/IllegalArgumentException");
  });

  it("Reader.read()/skip 与 ByteArrayOutputStream UTF-8 toString", () => {
    const h = harness();
    const bytes = h.runtime.allocateArray("B", 6);
    h.runtime.arrayAt(bytes).values.splice(0, 6, 0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87);
    const input = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const reader = h.make("java/io/InputStreamReader", "(Ljava/io/InputStream;)V", [input]);
    expect(h.call(reader, "read", "()I")).toBe("中".charCodeAt(0));
    expect(h.call(reader, "skip", "(J)J", longSlots(1))).toBe(1);
    expect(h.call(reader, "read", "()I")).toBe(-1);

    const out = h.make("java/io/ByteArrayOutputStream");
    h.call(out, "write", "(I)V", [0xe4]);
    h.call(out, "write", "(I)V", [0xb8]);
    h.call(out, "write", "(I)V", [0xad]);
    expect(h.text(h.call(out, "toString", "()Ljava/lang/String;"))).toBe("中");
    expect(h.errorClass(() => h.make("java/io/ByteArrayOutputStream", "(I)V", [-1]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });

  it("PrintStream.write 保留原始字节，DataOutputStream 的 size 只统计自身写入", () => {
    const h = harness();
    const out = h.make("java/io/ByteArrayOutputStream");
    const ps = h.make("java/io/PrintStream", "(Ljava/io/OutputStream;)V", [out]);
    h.call(ps, "write", "(I)V", [0xff]);
    h.call(ps, "write", "(I)V", [0x00]);
    expect(h.runtime.arrayAt(h.call(out, "toByteArray", "()[B")!).values).toEqual([0xff, 0x00]);

    h.call(out, "write", "(I)V", [7]);
    const data = h.make("java/io/DataOutputStream", "(Ljava/io/OutputStream;)V", [out]);
    h.call(data, "writeInt", "(I)V", [1]);
    expect(h.call(data, "size", "()I")).toBe(4);
    expect(h.call(out, "size", "()I")).toBe(7);
  });
});
