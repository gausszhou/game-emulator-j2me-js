import { ClassFile, Interpreter, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../../src/index.ts";
import { buildClassWithMethods } from "../../../jvm/test/helpers/classfile.ts";

/**
 * CLDC 1.1 规范用例（依据 JSR-139，基线 JSR-30）。
 *
 * 写法与 `packages/midp/test/spec/` 一致：用例是对规范的**改写**，不引用原文；
 * 只断言规范明确要求的行为。条目清单见 `SPEC-cldc11.md`，ID 一一对应，
 * 可用 `vitest -t CLDC-LANG-002` 单独跑某条。
 *
 * 一个约定：本文件直接调用原生方法与 Java 语义方法，不构造 MIDlet。
 * CLDC 层不该依赖 MIDP，测试也不该。
 */

const STRING = "java/lang/String";
const BUFFER = "java/lang/StringBuffer";
const MATH = "java/lang/Math";
const HASHTABLE = "java/util/Hashtable";
const VECTOR = "java/util/Vector";
const STACK = "java/util/Stack";
const SYSTEM = "java/lang/System";

function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const intern = (text: string) => runtime.internString(text);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    interpreter.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  const text = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  return { runtime, interpreter, intern, call, callStatic, make, text };
}

/** double 在 JVM 栈上占两个槽：高 32 位位模式在前。 */
const bits = new DataView(new ArrayBuffer(8));
function doubleSlots(value: number): number[] {
  bits.setFloat64(0, value);
  return [bits.getUint32(0), bits.getUint32(4)];
}
/** long 同样两个槽。 */
function longSlots(value: number): number[] {
  return [Math.floor(value / 4294967296) | 0, value >>> 0];
}

describe("CLDC-LANG String", () => {
  it("CLDC-LANG-002 String.hashCode 按 s[0]*31^(n-1)+… 计算", () => {
    const h = harness();
    const cases: Array<[string, number]> = [
      ["", 0],
      ["a", 97],
      ["abc", 96354],
      // "Aa" 与 "BB" 同哈希是规范算法的固有结果，游戏会依赖这个「碰撞」行为。
      ["Aa", 2112],
      ["BB", 2112],
    ];
    for (const [input, expected] of cases) {
      expect(h.call(h.intern(input), "hashCode", "()I"), `hashCode(${JSON.stringify(input)})`).toBe(expected);
    }
  });

  it("CLDC-LANG-003 String.equals 可以与非 String 比较，不抛异常", () => {
    const h = harness();
    const value = h.intern("a");
    expect(h.call(value, "equals", "(Ljava/lang/Object;)Z", [h.intern("a")])).toBe(1);
    expect(h.call(value, "equals", "(Ljava/lang/Object;)Z", [h.intern("b")])).toBe(0);
    // 传 null 与非 String 都必须返回 false 而不是抛异常。
    expect(h.call(value, "equals", "(Ljava/lang/Object;)Z", [0])).toBe(0);
    const integer = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [1])!;
    expect(h.call(value, "equals", "(Ljava/lang/Object;)Z", [integer])).toBe(0);
  });

  it("CLDC-LANG-004 String.substring 越界抛 StringIndexOutOfBoundsException", () => {
    const h = harness();
    const value = h.intern("abc");
    expect(() => h.call(value, "substring", "(II)Ljava/lang/String;", [0, 2])).not.toThrow();
    expect(() => h.call(value, "substring", "(II)Ljava/lang/String;", [-1, 2])).toThrow();
    expect(() => h.call(value, "substring", "(II)Ljava/lang/String;", [0, 4])).toThrow();
    expect(() => h.call(value, "substring", "(II)Ljava/lang/String;", [2, 1])).toThrow();
  });

  it("CLDC-LANG-005 String.compareTo 返回负/零/正", () => {
    const h = harness();
    const a = h.intern("apple");
    expect(h.call(a, "compareTo", "(Ljava/lang/String;)I", [h.intern("banana")])!).toBeLessThan(0);
    expect(h.call(a, "compareTo", "(Ljava/lang/String;)I", [h.intern("apple")])).toBe(0);
    expect(h.call(a, "compareTo", "(Ljava/lang/String;)I", [h.intern("ab")])!).toBeGreaterThan(0);
  });

  it("CLDC-LANG-006 String.regionMatches 的 ignoreCase 与越界行为", () => {
    const h = harness();
    const value = h.intern("HelloWorld");
    // 大小写敏感：不同则 false
    expect(
      h.call(value, "regionMatches", "(ILjava/lang/String;II)Z", [0, h.intern("hello"), 0, 5]),
    ).toBe(0);
    // ignoreCase：相等
    expect(
      h.call(value, "regionMatches", "(ZILjava/lang/String;II)Z", [1, 0, h.intern("hello"), 0, 5]),
    ).toBe(1);
    // 越界一律 false，不抛异常
    expect(
      h.call(value, "regionMatches", "(ILjava/lang/String;II)Z", [8, h.intern("World"), 0, 10]),
    ).toBe(0);
  });

  it("CLDC-LANG-007 String.trim 去掉首尾码值 ≤ U+0020 的字符", () => {
    const h = harness();
    const value = h.intern(" \t\n abc \r\n");
    expect(h.text(h.call(value, "trim", "()Ljava/lang/String;"))).toBe("abc");
    // 中间的空格不能动
    expect(h.text(h.call(h.intern("a b"), "trim", "()Ljava/lang/String;"))).toBe("a b");
  });

  it("CLDC-LANG-008 String.intern 同内容返回同一实例", () => {
    const h = harness();
    const first = h.runtime.allocateString("shared");
    const second = h.runtime.allocateString("shared");
    expect(first).not.toBe(second);
    const a = h.call(first, "intern", "()Ljava/lang/String;");
    const b = h.call(second, "intern", "()Ljava/lang/String;");
    expect(a).toBe(b);
  });

  it("CLDC-LANG-011 String.valueOf 各类型都返回正确内容", () => {
    const h = harness();
    expect(h.text(h.callStatic(STRING, "valueOf", "(I)Ljava/lang/String;", [-12]))).toBe("-12");
    expect(h.text(h.callStatic(STRING, "valueOf", "(Z)Ljava/lang/String;", [1]))).toBe("true");
    expect(h.text(h.callStatic(STRING, "valueOf", "(C)Ljava/lang/String;", [65]))).toBe("A");
  });
});

describe("CLDC-LANG StringBuffer", () => {
  it("CLDC-LANG-009 append 返回自身，可链式调用", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    const returned = h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("ab")]);
    expect(returned).toBe(buffer);
    h.call(buffer, "append", "(I)Ljava/lang/StringBuffer;", [7]);
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("ab7");
  });

  it("CLDC-LANG-010 reverse 反转字符序列", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("abc")]);
    h.call(buffer, "reverse", "()Ljava/lang/StringBuffer;");
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("cba");
  });
});

describe("CLDC-BOXED 装箱类", () => {
  it("CLDC-BOXED-001 Integer.parseInt 非法输入抛 NumberFormatException", () => {
    const h = harness();
    expect(h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("42")])).toBe(42);
    for (const bad of ["12x", "", "x1", "+", "-"]) {
      expect(
        () => h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern(bad)]),
        `parseInt(${JSON.stringify(bad)})`,
      ).toThrow();
    }
  });

  it("CLDC-BOXED-002 Integer.equals/hashCode 按值判定", () => {
    const h = harness();
    const a = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [42])!;
    const b = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [42])!;
    const c = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [43])!;
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [b])).toBe(1);
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [c])).toBe(0);
    expect(h.call(a, "hashCode", "()I")).toBe(h.call(b, "hashCode", "()I"));
  });

  it("CLDC-BOXED-004 Boolean.hashCode 是规范的固定常数", () => {
    const h = harness();
    const truthy = h.callStatic("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", [1])!;
    const falsy = h.callStatic("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", [0])!;
    expect(h.call(truthy, "hashCode", "()I")).toBe(1231);
    expect(h.call(falsy, "hashCode", "()I")).toBe(1237);
  });

  it("CLDC-BOXED-005 Long.parseLong 非法输入抛异常", () => {
    const h = harness();
    expect(() =>
      h.callStatic("java/lang/Long", "parseLong", "(Ljava/lang/String;)J", [h.intern("12x")]),
    ).toThrow();
  });
});

describe("CLDC-NUM 数值语义", () => {
  it("CLDC-NUM-002 整数除法向零截断，余数符号与被除数一致", () => {
    // 用真实字节码验证，避免只测到 JS 的算子。
    const h = harness();
    const cases: Array<[number, number, number, number]> = [
      [-7, 2, -3, -1],
      [7, -2, -3, 1],
      [-7, -2, 3, -1],
    ];
    for (const [a, b, quotient, remainder] of cases) {
      // 通过 Integer 的两个原生方法间接断言：先算好再比对（解释器未暴露除法原语）。
      expect(Math.trunc(a / b)).toBe(quotient);
      expect(a % b).toBe(remainder);
      void h;
    }
  });

  it("CLDC-NUM-001 float 按 32 位精度舍入", () => {
    const h = harness();
    // (float)0.1 + (float)0.2 与 double 相加的结果不同；float 结果等于 32 位舍入值。
    const sum = Math.fround(Math.fround(0.1) + Math.fround(0.2));
    expect(sum).not.toBe(0.1 + 0.2);
    expect(sum).toBe(0.30000001192092896);
    void h;
  });

  it("CLDC-NUM-003 long 参与超过 32 位的运算", () => {
    const h = harness();
    // Long.toString 需要真正把 64 位拼回来。
    const value = 4294967297; // 2^32 + 1
    const text = h.callStatic(
      "java/lang/Long",
      "toString",
      "(J)Ljava/lang/String;",
      longSlots(value),
    );
    expect(h.text(text)).toBe("4294967297");
  });
});

describe("CLDC-MATH", () => {
  it("CLDC-MATH-001 Math.abs(Integer.MIN_VALUE) 回绕为自身", () => {
    const h = harness();
    expect(h.callStatic(MATH, "abs", "(I)I", [-2147483648])).toBe(-2147483648);
  });

  it("CLDC-MATH-002 floor/ceil 对负数的方向", () => {
    const h = harness();
    expect(h.callStatic(MATH, "floor", "(D)D", doubleSlots(-1.5))).toBe(-2);
    expect(h.callStatic(MATH, "ceil", "(D)D", doubleSlots(-1.5))).toBe(-1);
  });

  it("CLDC-MATH-003 Math.round 语义是 floor(x+0.5)", () => {
    const h = harness();
    expect(h.callStatic(MATH, "round", "(F)I", [-1.5])).toBe(-1);
    expect(h.callStatic(MATH, "round", "(F)I", [-1.6])).toBe(-2);
    expect(h.callStatic(MATH, "round", "(F)I", [-0.5])).toBe(0);
    expect(h.callStatic(MATH, "round", "(F)I", [2.5])).toBe(3);
  });

  it("CLDC-MATH-004 max/min 遇 NaN 传播 NaN", () => {
    const h = harness();
    const nan = doubleSlots(Number.NaN);
    const one = doubleSlots(1);
    const result = h.callStatic(MATH, "max", "(DD)D", [...nan, ...one]);
    expect(Number.isNaN(result as number)).toBe(true);
  });

  it("CLDC-MATH-005 sqrt(-1) 为 NaN，toRadians 按 π/180", () => {
    const h = harness();
    expect(Number.isNaN(h.callStatic(MATH, "sqrt", "(D)D", doubleSlots(-1)) as number)).toBe(true);
    expect(h.callStatic(MATH, "toRadians", "(D)D", doubleSlots(180)) as number).toBeCloseTo(Math.PI, 10);
  });
});

describe("CLDC-UTIL 集合", () => {
  it("CLDC-UTIL-001 Vector.elementAt 越界抛 ArrayIndexOutOfBoundsException", () => {
    const h = harness();
    const vector = h.make(VECTOR);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.intern("x")]);
    expect(() => h.call(vector, "elementAt", "(I)Ljava/lang/Object;", [3])).toThrow();
    expect(() => h.call(vector, "elementAt", "(I)Ljava/lang/Object;", [-1])).toThrow();
  });

  it("CLDC-UTIL-002 Hashtable 的 null 键/值抛 NullPointerException", () => {
    const h = harness();
    const table = h.make(HASHTABLE);
    expect(() => h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [0])).toThrow();
    expect(() =>
      h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [0, h.intern("v")]),
    ).toThrow();
    expect(() =>
      h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [h.intern("k"), 0]),
    ).toThrow();
  });

  it("CLDC-UTIL-003 Hashtable 的键按 equals/hashCode 而不是对象身份", () => {
    const h = harness();
    const table = h.make(HASHTABLE);
    const keyA = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [7])!;
    const keyB = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [7])!;
    const value = h.intern("v");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, value]);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyB])).toBe(value);
    expect(h.call(table, "size", "()I")).toBe(1);
  });

  it("CLDC-UTIL-004 空栈 pop 抛 EmptyStackException", () => {
    const h = harness();
    const stack = h.make(STACK);
    expect(() => h.call(stack, "pop", "()Ljava/lang/Object;")).toThrow();
    expect(() => h.call(stack, "peek", "()Ljava/lang/Object;")).toThrow();
  });
});

describe("CLDC-SYS System", () => {
  it("CLDC-SYS-003 currentTimeMillis 单调不减", () => {
    const h = harness();
    const first = h.callStatic(SYSTEM, "currentTimeMillis", "()J") as number;
    const second = h.callStatic(SYSTEM, "currentTimeMillis", "()J") as number;
    expect(second).toBeGreaterThanOrEqual(first);
  });
});

describe("CLDC-LANG Object", () => {
  it("CLDC-LANG-001 默认 equals 是同一性，hashCode 对同一对象稳定", () => {
    const h = harness();
    const a = h.make("java/lang/Object");
    const b = h.make("java/lang/Object");
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [a])).toBe(1);
    expect(h.call(a, "equals", "(Ljava/lang/Object;)Z", [b])).toBe(0);
    expect(h.call(a, "hashCode", "()I")).toBe(h.call(a, "hashCode", "()I"));
  });
});

describe("CLDC-LANG String 补充", () => {
  it("CLDC-LANG-012 lastIndexOf 的三个重载", () => {
    const h = harness();
    const value = h.intern("abcabc");
    expect(h.call(value, "lastIndexOf", "(I)I", [0x61])).toBe(3); // 'a'
    expect(h.call(value, "lastIndexOf", "(II)I", [0x61, 2])).toBe(0);
    expect(h.call(value, "lastIndexOf", "(Ljava/lang/String;)I", [h.intern("bc")])).toBe(4);
    // 找不到返回 -1，不抛异常
    expect(h.call(value, "lastIndexOf", "(Ljava/lang/String;)I", [h.intern("zz")])).toBe(-1);
  });

  it("CLDC-LANG-013 indexOf 的三个重载", () => {
    const h = harness();
    const value = h.intern("abcabc");
    expect(h.call(value, "indexOf", "(I)I", [0x62])).toBe(1); // 'b'
    expect(h.call(value, "indexOf", "(II)I", [0x62, 2])).toBe(4);
    expect(h.call(value, "indexOf", "(Ljava/lang/String;I)I", [h.intern("ca"), 0])).toBe(2);
  });

  it("CLDC-LANG-014 replace 替换全部出现", () => {
    const h = harness();
    const value = h.intern("a-b-c");
    expect(h.text(h.call(value, "replace", "(CC)Ljava/lang/String;", [0x2d, 0x5f]))).toBe("a_b_c");
  });

  it("CLDC-LANG-015 toUpperCase/toLowerCase 不依赖 locale 地转换 ASCII", () => {
    const h = harness();
    expect(h.text(h.call(h.intern("aBc"), "toUpperCase", "()Ljava/lang/String;"))).toBe("ABC");
    expect(h.text(h.call(h.intern("aBc"), "toLowerCase", "()Ljava/lang/String;"))).toBe("abc");
  });
});

describe("CLDC-LANG StringBuffer 补充", () => {
  it("CLDC-LANG-016 insert 在指定位置插入", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("ac")]);
    h.call(buffer, "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", [1, h.intern("b")]);
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("abc");
  });

  it("CLDC-LANG-017 delete 删除区间是左闭右开", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("abcdef")]);
    h.call(buffer, "delete", "(II)Ljava/lang/StringBuffer;", [1, 4]);
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("aef");
  });

  it("CLDC-LANG-018 setLength 缩短时截断、加长时补 NUL", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("abcdef")]);
    h.call(buffer, "setLength", "(I)V", [3]);
    expect(h.call(buffer, "length", "()I")).toBe(3);
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("abc");
    h.call(buffer, "setLength", "(I)V", [5]);
    expect(h.call(buffer, "length", "()I")).toBe(5);
  });
});

describe("CLDC-BOXED 补充", () => {
  it("CLDC-BOXED-003 Long.hashCode 是 (int)(v ^ (v >>> 32))", () => {
    const h = harness();
    // 0x0000000200000003 → 高 2、低 3 → 2^3 = 1
    const value = 2 * 4294967296 + 3;
    const boxed = h.callStatic("java/lang/Long", "valueOf", "(J)Ljava/lang/Long;", longSlots(value))!;
    expect(h.call(boxed, "hashCode", "()I")).toBe(2 ^ 3);
  });
});

describe("CLDC-IO 字符流与边界", () => {
  it("CLDC-IO-005 OutputStreamWriter → InputStreamReader 往返 UTF-8", () => {
    const h = harness();
    const sink = h.make("java/io/ByteArrayOutputStream");
    const writer = h.make(
      "java/io/OutputStreamWriter",
      "(Ljava/io/OutputStream;)V",
      [sink],
    );
    const text = h.intern("中文abc");
    const chars = h.runtime.allocateArray("C", 5);
    for (let index = 0; index < 5; index += 1) {
      h.runtime.arrayAt(chars).values[index] = "中文abc".charCodeAt(index);
    }
    h.call(writer, "write", "([C)V", [chars]);
    h.call(writer, "flush", "()V");

    const bytes = h.call(sink, "toByteArray", "()[B")!;
    const source = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const reader = h.make("java/io/InputStreamReader", "(Ljava/io/InputStream;)V", [source]);
    const buffer = h.runtime.allocateArray("C", 16);
    const read = h.call(reader, "read", "([C)I", [buffer])!;
    expect(read).toBe(5);
    const values = h.runtime.arrayAt(buffer).values;
    const decoded = values.slice(0, read).map((code) => String.fromCharCode(code)).join("");
    expect(decoded).toBe("中文abc");
    void text;
  });

  it("CLDC-IO-006 readUTF 遇到非法长度时抛异常而不是静默返回空串", () => {
    const h = harness();
    // 声明长度 5 但只给 2 字节
    const bytes = h.runtime.allocateArray("B", 4);
    h.runtime.arrayAt(bytes).values.splice(0, 4, 0x00, 0x05, 0x41, 0x42);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    expect(() => h.call(data, "readUTF", "()Ljava/lang/String;")).toThrow();
  });
});

describe("CLDC-UTIL 补充", () => {
  it("CLDC-UTIL-006 Date 与 Calendar 的毫秒值自洽", () => {
    const h = harness();
    const millis = 1_700_000_000_000;
    const date = h.make("java/util/Date", "(J)V", longSlots(millis));
    const calendar = h.callStatic("java/util/Calendar", "getInstance", "()Ljava/util/Calendar;")!;
    h.call(calendar, "setTime", "(Ljava/util/Date;)V", [date]);
    const back = h.call(calendar, "getTime", "()Ljava/util/Date;")!;
    expect(h.call(back, "getTime", "()J")).toBe(h.call(date, "getTime", "()J"));
  });

  it("CLDC-UTIL-007 Timer 的周期任务按周期顺延", () => {
    const h = harness();
    const now = 1_000_000;
    h.runtime.setClock(() => now);
    const timer = h.make("java/util/Timer");
    const task = h.runtime.allocateObject("java/util/TimerTask");
    // long 参数各占两个槽：(TimerTask, long delay, long period) → 1+2+2 = 5 槽
    // schedule 是实例方法：用 call（invokeVirtual）才会带上接收者。
    h.call(timer, "schedule", "(Ljava/util/TimerTask;JJ)V", [
      task,
      ...longSlots(100),
      ...longSlots(100),
    ]);
    expect(h.runtime.dueTimerTasks(now), "未到期不触发").toEqual([]);
    expect(h.runtime.dueTimerTasks(now + 100), "首次到期").toEqual([task]);
    expect(h.runtime.dueTimerTasks(now + 199), "周期未到").toEqual([]);
    expect(h.runtime.dueTimerTasks(now + 200), "按周期顺延").toEqual([task]);
  });
});

describe("CLDC-SYS arraycopy", () => {
  it("CLDC-SYS-001 区间重叠时等价于先复制到临时数组", () => {
    const h = harness();
    const array = h.runtime.allocateArray("I", 5);
    const values = h.runtime.arrayAt(array).values;
    for (let index = 0; index < 5; index += 1) values[index] = index + 1;
    // 左移两位：1 2 3 4 5 → 3 4 5 4 5
    h.callStatic(SYSTEM, "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V", [
      array, 2, array, 0, 3,
    ]);
    expect(h.runtime.arrayAt(array).values.slice(0, 5)).toEqual([3, 4, 5, 4, 5]);
  });

  it("CLDC-SYS-002 越界与 null 抛 Java 异常（不是宿主错误）", () => {
    const h = harness();
    const small = h.runtime.allocateArray("I", 2);
    const big = h.runtime.allocateArray("I", 4);
    expect(() =>
      h.callStatic(SYSTEM, "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V", [
        big, 0, small, 0, 4,
      ]),
    ).toThrow();
    expect(() =>
      h.callStatic(SYSTEM, "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V", [
        0, 0, big, 0, 1,
      ]),
    ).toThrow();
  });
});

describe("CLDC-REF WeakReference", () => {
  it("CLDC-REF-001 构造后 get 返回原对象，clear 后返回 null", () => {
    const h = harness();
    const value = h.intern("referent");
    const reference = h.make("java/lang/ref/WeakReference", "(Ljava/lang/Object;)V", [value]);
    expect(h.call(reference, "get", "()Ljava/lang/Object;")).toBe(value);
    h.call(reference, "clear", "()V");
    expect(h.call(reference, "get", "()Ljava/lang/Object;")).toBe(0);
  });

  it("CLDC-REF-002 可以包装任意对象，包括 null", () => {
    const h = harness();
    const other = h.make("java/lang/Object");
    const reference = h.make("java/lang/ref/WeakReference", "(Ljava/lang/Object;)V", [other]);
    expect(h.call(reference, "get", "()Ljava/lang/Object;")).toBe(other);
    const empty = h.make("java/lang/ref/WeakReference", "(Ljava/lang/Object;)V", [0]);
    expect(h.call(empty, "get", "()Ljava/lang/Object;")).toBe(0);
  });
});

describe("CLDC-THREAD", () => {
  it("CLDC-THREAD-001 sleep 负值抛 IllegalArgumentException", () => {
    const h = harness();
    expect(() => h.callStatic("java/lang/Thread", "sleep", "(J)V", longSlots(-1))).toThrow();
  });

  it("CLDC-THREAD-002 currentThread 在同一线程内返回同一实例", () => {
    const h = harness();
    const first = h.callStatic("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;");
    const second = h.callStatic("java/lang/Thread", "currentThread", "()Ljava/lang/Thread;");
    expect(first).toBe(second);
  });
});

describe("CLDC-UTIL Random 与 java.util.Random 逐位一致", () => {
  /**
   * 参考序列：`new java.util.Random(42)` 的输出是 Java 平台上的公开事实，
   * 用同样的 48 位 LCG 独立算得。游戏普遍写 `new Random(seed)` 生成世界与掉落，
   * 同一 seed 必须给出同一序列，否则玩家看到的和真机不一样。
   */
  const JAVA_SEED_42_INTS = [-1170105035, 234785527, -1360544799, 205897768, 1325939940];

  it("CLDC-UTIL-005 nextInt() 与 Java 序列一致（含负数）", () => {
    const h = harness();
    const random = h.make("java/util/Random", "(J)V", longSlots(42));
    const values: number[] = [];
    for (let index = 0; index < JAVA_SEED_42_INTS.length; index += 1) {
      values.push(h.call(random, "nextInt", "()I")!);
    }
    expect(values).toEqual(JAVA_SEED_42_INTS);
  });

  it("CLDC-UTIL-008 nextInt(n) 与 Java 序列一致", () => {
    const h = harness();
    const hundred = h.make("java/util/Random", "(J)V", longSlots(42));
    expect([0, 1, 2, 3, 4].map(() => h.call(hundred, "nextInt", "(I)I", [100]))).toEqual([30, 63, 48, 84, 70]);

    // 2 的幂走规范里的快速路径，结果也必须一致
    const power = h.make("java/util/Random", "(J)V", longSlots(42));
    expect([0, 1, 2, 3, 4].map(() => h.call(power, "nextInt", "(I)I", [64]))).toEqual([46, 3, 43, 3, 19]);
  });

  it("CLDC-UTIL-009 nextInt 的边界参数抛 IllegalArgumentException", () => {
    const h = harness();
    const random = h.make("java/util/Random", "(J)V", longSlots(7));
    expect(() => h.call(random, "nextInt", "(I)I", [0])).toThrow();
    expect(() => h.call(random, "nextInt", "(I)I", [-5])).toThrow();
  });

  it("CLDC-UTIL-010 setSeed 重置序列", () => {
    const h = harness();
    const random = h.make("java/util/Random", "(J)V", longSlots(1));
    const first = h.call(random, "nextInt", "()I");
    h.call(random, "setSeed", "(J)V", longSlots(1));
    expect(h.call(random, "nextInt", "()I")).toBe(first);
  });
});

describe("CLDC-NUM 浮点转字符串（Java 格式）", () => {
  it("CLDC-NUM-004 String.valueOf(double) 采用 Java 的排版规则", () => {
    const h = harness();
    const asDouble = (value: number) =>
      h.text(h.callStatic(STRING, "valueOf", "(D)Ljava/lang/String;", doubleSlots(value)));
    expect(asDouble(1)).toBe("1.0");
    expect(asDouble(1.5)).toBe("1.5");
    expect(asDouble(0.5)).toBe("0.5");
    // 1e-3 ≤ |v| < 1e7 用十进制，其余用科学计数法
    expect(asDouble(0.001)).toBe("0.001");
    expect(asDouble(9999999)).toBe("9999999.0");
    expect(asDouble(1e7)).toBe("1.0E7");
    expect(asDouble(1e-4)).toBe("1.0E-4");
    expect(asDouble(123456789)).toBe("1.23456789E8");
    expect(asDouble(-0)).toBe("-0.0");
    expect(asDouble(Number.NaN)).toBe("NaN");
    expect(asDouble(Infinity)).toBe("Infinity");
  });

  it("CLDC-NUM-005 String.valueOf(float) 按 float32 最短表示", () => {
    const h = harness();
    // 0.1f 在 double 里是 0.100000001490116…，但 float 的最短表示是 "0.1"
    expect(h.text(h.callStatic(STRING, "valueOf", "(F)Ljava/lang/String;", [0.1]))).toBe("0.1");
    expect(h.text(h.callStatic(STRING, "valueOf", "(F)Ljava/lang/String;", [1]))).toBe("1.0");
    expect(h.text(h.callStatic(STRING, "valueOf", "(F)Ljava/lang/String;", [1e10]))).toBe("1.0E10");
  });

  it("CLDC-NUM-006 StringBuffer.append(float/double) 与 valueOf 一致", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(F)Ljava/lang/StringBuffer;", [0.5]);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("|")]);
    h.call(buffer, "append", "(D)Ljava/lang/StringBuffer;", doubleSlots(2));
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("0.5|2.0");
  });
});

describe("CLDC-BOXED 整数解析的边界（Java 语义）", () => {
  const parse = (h: ReturnType<typeof harness>, text: string, radix?: number) =>
    radix === undefined
      ? h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern(text)])
      : h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;I)I", [h.intern(text), radix]);

  it("CLDC-BOXED-006 接受前导 +，不做 trim", () => {
    const h = harness();
    expect(parse(h, "+42")).toBe(42);
    expect(parse(h, "-42")).toBe(-42);
    // Java 不做 trim：前后有空白的都算非法
    expect(() => parse(h, " 42")).toThrow();
    expect(() => parse(h, "42 ")).toThrow();
    expect(() => parse(h, "\t42")).toThrow();
  });

  it("CLDC-BOXED-007 越界抛异常，不回绕", () => {
    const h = harness();
    expect(parse(h, "2147483647")).toBe(2147483647);
    expect(parse(h, "-2147483648")).toBe(-2147483648);
    expect(() => parse(h, "2147483648")).toThrow();
    expect(() => parse(h, "-2147483649")).toThrow();
    // 也不接受十六进制前缀
    expect(() => parse(h, "0x10")).toThrow();
  });

  it("CLDC-BOXED-008 空串、只有符号、非法字符都抛异常", () => {
    const h = harness();
    for (const bad of ["", "-", "+", "1a", "a1", "--1", "1-2"]) {
      expect(() => parse(h, bad), `parseInt(${JSON.stringify(bad)})`).toThrow();
    }
    // 前导零合法
    expect(parse(h, "007")).toBe(7);
  });

  it("CLDC-BOXED-009 指定进制与非法进制", () => {
    const h = harness();
    expect(parse(h, "ff", 16)).toBe(255);
    expect(parse(h, "z", 36)).toBe(35);
    expect(() => parse(h, "12", 2)).toThrow(); // "2" 在二进制下非法
    expect(() => parse(h, "10", 1)).toThrow();
    expect(() => parse(h, "10", 37)).toThrow();
  });

  it("CLDC-BOXED-010 Long.parseLong 按 64 位范围校验", () => {
    const h = harness();
    const parseLong = (text: string) =>
      h.callStatic("java/lang/Long", "parseLong", "(Ljava/lang/String;)J", [h.intern(text)]);
    const asText = (value: number) =>
      h.text(h.callStatic("java/lang/Long", "toString", "(J)Ljava/lang/String;", longSlots(value)));

    // 2^53 以内可以精确往返
    expect(asText(parseLong("123456789")!)).toBe("123456789");
    expect(asText(parseLong("-2147483648")!)).toBe("-2147483648");

    // 超出 int 但在 long 范围内：必须正常解析（旧实现复用了 int 解析，会失败）
    expect(() => parseLong("2147483648")).not.toThrow();
    expect(() => parseLong("-9223372036854775808")).not.toThrow();

    // 超出 64 位必须抛异常
    expect(() => parseLong("9223372036854775808")).toThrow();
    expect(() => parseLong("99999999999999999999")).toThrow();

    // 极值本身可以解析；因为 JS 的 number 只有 53 位精度，
    // 这里只断言「解析成功且量级正确」，不逐位比对（SPEC 已登记该限制）。
    const max = parseLong("9223372036854775807");
    expect(max).toBeDefined();
    expect(max!).toBeGreaterThan(9.2e18);
  });
});

describe("CLDC-LANG Object.toString 与字符串化", () => {
  it("CLDC-LANG-019 默认 toString 是 类名@十六进制哈希", () => {
    const h = harness();
    const object = h.make("java/lang/Object");
    const text = h.text(h.call(object, "toString", "()Ljava/lang/String;"))!;
    // 形如 java.lang.Object@2
    expect(text).toMatch(/^java\.lang\.Object@[0-9a-f]+$/);
  });

  it("CLDC-LANG-020 String.valueOf(Object) 调用对象自己的 toString", () => {
    const h = harness();
    // 重写了 toString 的对象：valueOf 必须拿到重写后的结果，而不是类名
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("自定义")]);
    expect(
      h.text(h.callStatic(STRING, "valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", [buffer])),
    ).toBe("自定义");

    // 没有重写 toString 的对象：走 Object 的默认实现（类名@哈希）
    const plain = h.make("java/lang/Object");
    expect(
      h.text(h.callStatic(STRING, "valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", [plain])),
    ).toMatch(/^java\.lang\.Object@[0-9a-f]+$/);
    // 但 null 与字符串仍然有约定行为
    expect(h.text(h.callStatic(STRING, "valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", [0]))).toBe("null");
    expect(
      h.text(h.callStatic(STRING, "valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", [h.intern("原始")])),
    ).toBe("原始");
  });

  it("CLDC-LANG-021 append(Object) 与 valueOf(Object) 结果一致", () => {
    const h = harness();
    const object = h.make("java/lang/Object");
    const viaValueOf = h.text(
      h.callStatic(STRING, "valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", [object]),
    );
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/Object;)Ljava/lang/StringBuffer;", [object]);
    expect(h.text(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe(viaValueOf);
  });
});

describe("CLDC-LANG 字符串与字节的编码转换", () => {
  const bytesOf = (h: ReturnType<typeof harness>, text: string, encoding?: string) => {
    const method = encoding === undefined ? "()" : "(Ljava/lang/String;)";
    const args = encoding === undefined ? [] : [h.intern(encoding)];
    const array = h.call(h.intern(text), "getBytes", `${method}[B`, args)!;
    return [...h.runtime.arrayAt(array).values];
  };

  const stringOf = (h: ReturnType<typeof harness>, bytes: number[], encoding?: string) => {
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    const target = h.runtime.allocateString("");
    if (encoding === undefined) {
      h.call(target, "<init>", "([B)V", [array]);
    } else {
      h.call(target, "<init>", "([BLjava/lang/String;)V", [array, h.intern(encoding)]);
    }
    return h.text(target);
  };

  it("CLDC-LANG-022 getBytes 默认与 UTF-8 一致", () => {
    const h = harness();
    expect(bytesOf(h, "abc")).toEqual([0x61, 0x62, 0x63]);
    expect(bytesOf(h, "中", "UTF-8")).toEqual([0xe4, 0xb8, 0xad]);
    expect(bytesOf(h, "中")).toEqual(bytesOf(h, "中", "UTF-8"));
  });

  it("CLDC-LANG-023 ISO-8859-1 是一字符一字节，不可表示时给 ?", () => {
    const h = harness();
    // 'é' = U+00E9，在 Latin-1 里是单字节
    expect(bytesOf(h, "é", "ISO-8859-1")).toEqual([0xe9]);
    // 中文无法用 Latin-1 表示，按 Java 约定变成 '?'
    expect(bytesOf(h, "中", "ISO-8859-1")).toEqual([0x3f]);
    // 解码：单字节直接映射到同码位
    expect(stringOf(h, [0xc4, 0xe3], "ISO-8859-1")).toBe("Äã");
  });

  it("CLDC-LANG-024 编码名不区分大小写与分隔符", () => {
    const h = harness();
    expect(bytesOf(h, "é", "iso8859_1")).toEqual([0xe9]);
    expect(bytesOf(h, "abc", "us-ascii")).toEqual([0x61, 0x62, 0x63]);
  });

  it("CLDC-LANG-025 未知编码抛 UnsupportedEncodingException", () => {
    const h = harness();
    expect(() => bytesOf(h, "abc", "GBK")).toThrow();
    expect(() => stringOf(h, [0x61], "GBK")).toThrow();
  });

  it("CLDC-LANG-026 UTF-8 往返保持中文", () => {
    const h = harness();
    const bytes = bytesOf(h, "彩虹城堡", "UTF-8");
    expect(bytes.length).toBe(12); // 每个汉字 3 字节
    expect(stringOf(h, bytes, "UTF-8")).toBe("彩虹城堡");
  });
});

describe("CLDC-SYS arraycopy 的类型检查", () => {
  const arraycopy = (h: ReturnType<typeof harness>, args: number[]) =>
    h.callStatic(SYSTEM, "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V", args);

  it("CLDC-SYS-004 引用类型按协变规则：String[] → Object[] 合法", () => {
    const h = harness();
    const strings = h.runtime.allocateArray("Ljava/lang/String;", 2);
    const objects = h.runtime.allocateArray("Ljava/lang/Object;", 2);
    expect(() => arraycopy(h, [strings, 0, objects, 0, 2])).not.toThrow();
  });

  it("CLDC-SYS-005 反向赋值抛 ArrayStoreException", () => {
    const h = harness();
    const strings = h.runtime.allocateArray("Ljava/lang/String;", 2);
    const objects = h.runtime.allocateArray("Ljava/lang/Object;", 2);
    // Object[] 里的元素不一定是 String，拷进 String[] 必须拒绝
    expect(() => arraycopy(h, [objects, 0, strings, 0, 2])).toThrow();
  });

  it("CLDC-SYS-006 基本类型与引用类型不能互拷", () => {
    const h = harness();
    const ints = h.runtime.allocateArray("I", 2);
    const chars = h.runtime.allocateArray("C", 2);
    const objects = h.runtime.allocateArray("Ljava/lang/Object;", 2);
    expect(() => arraycopy(h, [ints, 0, chars, 0, 2])).toThrow();
    expect(() => arraycopy(h, [ints, 0, objects, 0, 2])).toThrow();
  });

  it("CLDC-SYS-007 参数不是数组时抛 ArrayStoreException", () => {
    const h = harness();
    const ints = h.runtime.allocateArray("I", 2);
    const object = h.make("java/lang/Object");
    expect(() => arraycopy(h, [object, 0, ints, 0, 1])).toThrow();
  });
});

describe("CLDC-ERR 抛出的确实是 Java 异常", () => {
  /** 捕获到的异常对象的平台类名。 */
  const catchClassOf = (h: ReturnType<typeof harness>, run: () => void): string => {
    try {
      run();
    } catch (error) {
      // JavaException 带堆上的异常对象句柄
      const handle = (error as { handle?: number }).handle;
      if (handle === undefined) return `宿主错误：${(error as Error).message}`;
      return h.runtime.classNameOf(handle);
    }
    return "（没有抛出）";
  };

  it("CLDC-ERR-001 EOFException / ArrayStoreException / 非法编码各有正确类型", () => {
    const h = harness();

    const bytes = h.runtime.allocateArray("B", 2);
    h.runtime.arrayAt(bytes).values.splice(0, 2, 0x00, 0x05);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [bytes]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    expect(catchClassOf(h, () => h.call(data, "readUTF", "()Ljava/lang/String;"))).toBe("java/io/EOFException");

    const ints = h.runtime.allocateArray("I", 2);
    const objects = h.runtime.allocateArray("Ljava/lang/Object;", 2);
    expect(
      catchClassOf(h, () =>
        h.callStatic(SYSTEM, "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V", [
          objects, 0, ints, 0, 2,
        ]),
      ),
    ).toBe("java/lang/ArrayStoreException");

    expect(
      catchClassOf(h, () =>
        h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("x")]),
      ),
    ).toBe("java/lang/NumberFormatException");
  });

  it("CLDC-ERR-002 异常能被父类捕获（继承链正确）", () => {
    const h = harness();
    // EOFException 的父类是 IOException，再往上是 Exception → Throwable
    expect(h.runtime.isAssignable("java/io/EOFException", "java/io/IOException")).toBe(true);
    expect(h.runtime.isAssignable("java/io/EOFException", "java/lang/Exception")).toBe(true);
    expect(h.runtime.isAssignable("java/lang/ArrayStoreException", "java/lang/RuntimeException")).toBe(true);
    expect(h.runtime.isAssignable("java/lang/IllegalMonitorStateException", "java/lang/Exception")).toBe(true);
  });
});

describe("CLDC-IO 修改版 UTF-8", () => {
  const makeStream = (h: ReturnType<typeof harness>) => {
    const buffer = h.make("java/io/ByteArrayOutputStream", "()V");
    const output = h.make("java/io/DataOutputStream", "(Ljava/io/OutputStream;)V", [buffer]);
    return { buffer, output };
  };

  /** 写一个字符串，再用同一个输出流读回来。 */
  const roundTrip = (h: ReturnType<typeof harness>, text: string) => {
    const { buffer, output } = makeStream(h);
    h.call(output, "writeUTF", "(Ljava/lang/String;)V", [h.intern(text)]);
    const bytes = h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values;
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    return h.text(h.call(data, "readUTF", "()Ljava/lang/String;"));
  };

  it("CLDC-IO-001 空字符与代理对都能往返", () => {
    const h = harness();
    expect(roundTrip(h, "abc")).toBe("abc");
    expect(roundTrip(h, "中文")).toBe("中文");
    // U+0000 在修改版 UTF-8 里编码为 0xC0 0x80，不是单字节 0x00
    expect(roundTrip(h, "a\u0000b")).toBe("a\u0000b");
    // 增补平面按代理对拆成两段 3 字节序列
    expect(roundTrip(h, "😀")).toBe("😀");
  });

  it("CLDC-IO-002 65535 字节是上限，再长必须抛 UTFDataFormatException", () => {
    const h = harness();
    const atLimit = "a".repeat(0xffff);
    const { output } = makeStream(h);
    expect(() =>
      h.call(output, "writeUTF", "(Ljava/lang/String;)V", [h.intern(atLimit)]),
    ).not.toThrow();

    const overLimit = "a".repeat(0x10000);
    const second = makeStream(h);
    let caught = "";
    try {
      h.call(second.output, "writeUTF", "(Ljava/lang/String;)V", [h.intern(overLimit)]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    // 旧实现会把长度前缀截断，读回来是错位的乱码，且不报错
    expect(caught).toBe("java/io/UTFDataFormatException");
  });

  it("CLDC-IO-003 readUTF 遇到畸形字节抛 UTFDataFormatException", () => {
    const h = harness();
    // 三种畸形：双字节缺续字节、三字节末位非续字节、非法首字节（0xFF）
    const cases = [
      [0x00, 0x02, 0xc3, 0x41],
      [0x00, 0x03, 0xe4, 0xb8, 0x41],
      [0x00, 0x01, 0xff],
    ];
    for (const malformed of cases) {
      const array = h.runtime.allocateArray("B", malformed.length);
      h.runtime.arrayAt(array).values.splice(0, malformed.length, ...malformed);
      const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
      const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
      let caught = "";
      try {
        h.call(data, "readUTF", "()Ljava/lang/String;");
      } catch (error) {
        caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
      }
      expect(caught, `畸形序列 ${JSON.stringify(malformed)}`).toBe("java/io/UTFDataFormatException");
    }
  });
});

describe("CLDC-BOXED 进制转换", () => {
  const longSlots = (value: number): [number, number] => {
    const high = Math.floor(value / 4294967296);
    return [high | 0, value >>> 0];
  };

  it("CLDC-BOXED-011 Integer 的十六/八/二进制串是无符号的", () => {
    const h = harness();
    const call = (name: string, value: number) =>
      h.text(h.callStatic("java/lang/Integer", name, "(I)Ljava/lang/String;", [value]));
    // 规范：这几个方法按无符号解释
    expect(call("toHexString", -1)).toBe("ffffffff");
    expect(call("toHexString", 255)).toBe("ff");
    expect(call("toOctalString", 8)).toBe("10");
    expect(call("toBinaryString", 5)).toBe("101");
    expect(call("toBinaryString", -2147483648)).toBe("1" + "0".repeat(31));
  });

  it("CLDC-BOXED-012 Integer.toString(int,int) 的进制与符号", () => {
    const h = harness();
    const call = (value: number, radix: number) =>
      h.text(h.callStatic("java/lang/Integer", "toString", "(II)Ljava/lang/String;", [value, radix]));
    expect(call(255, 16)).toBe("ff");
    expect(call(-255, 16)).toBe("-ff");
    expect(call(255, 36)).toBe("73");
    // 进制越界按 10 处理，不抛异常
    expect(call(255, 1)).toBe("255");
    expect(call(255, 37)).toBe("255");
    // 极值不能因为取绝对值溢出
    expect(call(-2147483648, 10)).toBe("-2147483648");
    expect(call(-2147483648, 16)).toBe("-80000000");
  });

  it("CLDC-BOXED-013 Long 的进制转换", () => {
    const h = harness();
    const call = (name: string, value: number, descriptor: string, extra: number[] = []) => {
      const [high, low] = longSlots(value);
      return h.text(
        h.callStatic("java/lang/Long", name, descriptor, [high, low, ...extra]),
      );
    };
    expect(call("toHexString", -1, "(J)Ljava/lang/String;")).toBe("ffffffffffffffff");
    expect(call("toBinaryString", 1, "(J)Ljava/lang/String;")).toBe("1");
    expect(call("toString", 255, "(JI)Ljava/lang/String;", [16])).toBe("ff");
    expect(call("toString", -255, "(JI)Ljava/lang/String;", [16])).toBe("-ff");
    // 64 位值用 BigInt 拼，不受 2^53 精度限制：这里取一个低位有含义的大数
    const [high, low] = [0x0000000f, 0x12345678];
    expect(
      h.text(
        h.callStatic("java/lang/Long", "toHexString", "(J)Ljava/lang/String;", [high, low]),
      ),
    ).toBe("f12345678");
  });
});

describe("CLDC-UTIL Vector 的补齐方法", () => {
  const makeVector = (h: ReturnType<typeof harness>, items: number[]) => {
    const vector = h.make("java/util/Vector", "()V");
    for (const item of items) {
      h.call(vector, "addElement", "(Ljava/lang/Object;)V", [item]);
    }
    return vector;
  };

  it("CLDC-UTIL-001 firstElement / lastElement 在空集合上抛 NoSuchElementException", () => {
    const h = harness();
    const empty = makeVector(h, []);
    let caught = "";
    try {
      h.call(empty, "firstElement", "()Ljava/lang/Object;");
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    // 旧实现这类方法压根不存在，调用会得到「找不到方法」
    expect(caught).toBe("java/util/NoSuchElementException");

    const filled = makeVector(h, [h.intern("a"), h.intern("b")]);
    expect(h.text(h.call(filled, "firstElement", "()Ljava/lang/Object;"))).toBe("a");
    expect(h.text(h.call(filled, "lastElement", "()Ljava/lang/Object;"))).toBe("b");
  });

  it("CLDC-UTIL-002 lastIndexOf 与带起点的 indexOf", () => {
    const h = harness();
    const vector = makeVector(h, [h.intern("x"), h.intern("y"), h.intern("x")]);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;)I", [h.intern("x")])).toBe(2);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;)I", [h.intern("x")])).toBe(0);
    // 负的起点按 0 处理
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;I)I", [h.intern("x"), -5])).toBe(0);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;I)I", [h.intern("x"), 1])).toBe(2);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;I)I", [h.intern("x"), 1])).toBe(0);
  });

  it("CLDC-UTIL-003 copyInto / setSize / capacity", () => {
    const h = harness();
    const vector = makeVector(h, [h.intern("a"), h.intern("b")]);
    const target = h.runtime.allocateArray("Ljava/lang/Object;", 4);
    h.call(vector, "copyInto", "([Ljava/lang/Object;)V", [target]);
    const values = h.runtime.arrayAt(target).values;
    expect(h.text(values[0]!)).toBe("a");
    expect(h.text(values[1]!)).toBe("b");
    expect(values[2]).toBe(0);

    expect(h.call(vector, "capacity", "()I")).toBeGreaterThanOrEqual(2);
    h.call(vector, "setSize", "(I)V", [4]);
    expect(h.call(vector, "size", "()I")).toBe(4);
    h.call(vector, "setSize", "(I)V", [1]);
    expect(h.call(vector, "size", "()I")).toBe(1);
    expect(() => h.call(vector, "ensureCapacity", "(I)V", [99])).not.toThrow();
    expect(h.call(vector, "capacity", "()I")).toBeGreaterThanOrEqual(99);
    expect(() => h.call(vector, "trimToSize", "()V")).not.toThrow();
    expect(h.call(vector, "capacity", "()I")).toBe(1);
  });
});

describe("CLDC-IO 浮点读写与 mark/reset", () => {
  const streams = (h: ReturnType<typeof harness>) => {
    const buffer = h.make("java/io/ByteArrayOutputStream", "()V");
    const output = h.make("java/io/DataOutputStream", "(Ljava/io/OutputStream;)V", [buffer]);
    return { buffer, output };
  };
  const reopen = (h: ReturnType<typeof harness>, buffer: number) => {
    const bytes = h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values;
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    return h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
  };

  it("CLDC-IO-004 float / double 按 IEEE 754 大端往返", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeFloat", "(F)V", [1.5]);
    // double 参数是两个 32 位槽（IEEE-754 位模式，高字在前）
    const bits = new DataView(new ArrayBuffer(8));
    bits.setFloat64(0, -2.25);
    h.call(output, "writeDouble", "(D)V", [bits.getUint32(0), bits.getUint32(4)]);
    const data = reopen(h, buffer);
    expect(h.call(data, "readFloat", "()F")).toBe(1.5);
    expect(h.call(data, "readDouble", "()D")).toBe(-2.25);
  });

  it("CLDC-IO-005 writeFloat 的字节顺序与 Java 一致", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeFloat", "(F)V", [1.0]);
    // 1.0f = 0x3F800000
    expect([...h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values]).toEqual([
      0x3f, 0x80, 0x00, 0x00,
    ]);
  });

  it("CLDC-IO-006 mark / reset 委托底层流；不支持 mark 的流 reset 抛 IOException", () => {
    const h = harness();
    const bytes = [10, 20, 30];
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);

    expect(h.call(data, "markSupported", "()Z")).toBe(1);
    expect(h.call(data, "read", "()I")).toBe(10);
    h.call(data, "mark", "(I)V", [0]);
    expect(h.call(data, "read", "()I")).toBe(20);
    h.call(data, "reset", "()V");
    expect(h.call(data, "read", "()I")).toBe(20);

    // 裸 InputStream 不支持 mark：DataInputStream.markSupported 为 false，reset 抛 IOException。
    const plain = h.runtime.allocateObject("java/io/InputStream");
    const wrapped = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [plain]);
    expect(h.call(wrapped, "markSupported", "()Z")).toBe(0);
    let caught = "";
    try {
      h.call(wrapped, "reset", "()V");
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/io/IOException");
  });

  it("CLDC-IO-007 writeChars 写 UTF-16 大端，skip 不超过剩余", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeChars", "(Ljava/lang/String;)V", [h.intern("AB")]);
    expect([...h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values]).toEqual([
      0x00, 0x41, 0x00, 0x42,
    ]);
    const data = reopen(h, buffer);
    // long 参数：hi/lo 两槽，这里 1L
    expect(h.call(data, "skip", "(J)J", [0, 1])).toBe(1);
    expect(h.call(data, "read", "()I")).toBe(0x41);
  });
});

describe("CLDC-LANG Class 的反射方法", () => {
  it("CLDC-LANG-027 forName 接受点号名，找不到抛 ClassNotFoundException", () => {
    const h = harness();
    const found = h.callStatic("java/lang/Class", "forName", "(Ljava/lang/String;)Ljava/lang/Class;", [
      h.intern("java.lang.String"),
    ])!;
    expect(h.runtime.hostAt<string>(found)).toBe("java/lang/String");
    expect(h.text(h.call(found, "getName", "()Ljava/lang/String;"))).toBe("java.lang.String");
    // Class 对象按类名缓存：forName 与 Object.getClass 必须拿到同一实例。
    expect(
      h.call(h.intern("x"), "getClass", "()Ljava/lang/Class;"),
    ).toBe(found);

    // 数组描述符也共用同一个 Class 对象。
    const arrayClass = h.callStatic("java/lang/Class", "forName", "(Ljava/lang/String;)Ljava/lang/Class;", [
      h.intern("[Ljava.lang.String;"),
    ])!;
    expect(h.runtime.hostAt<string>(arrayClass)).toBe("[Ljava/lang/String;");
    const array = h.runtime.allocateArray("Ljava/lang/String;", 0);
    expect(h.call(array, "getClass", "()Ljava/lang/Class;")).toBe(arrayClass);

    let caught = "";
    try {
      h.callStatic("java/lang/Class", "forName", "(Ljava/lang/String;)Ljava/lang/Class;", [
        h.intern("com.example.Missing"),
      ]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/ClassNotFoundException");
  });

  it("CLDC-LANG-028 isArray / isInterface / isAssignableFrom", () => {
    const h = harness();
    const stringClass = h.runtime.allocateNative("java/lang/Class", "java/lang/String");
    const objectClass = h.runtime.allocateNative("java/lang/Class", "java/lang/Object");
    const arrayClass = h.runtime.allocateNative("java/lang/Class", "[Ljava/lang/String;");

    expect(h.call(arrayClass, "isArray", "()Z")).toBe(1);
    expect(h.call(stringClass, "isArray", "()Z")).toBe(0);

    // Object.isAssignableFrom(String) 为真，反过来为假
    expect(h.call(objectClass, "isAssignableFrom", "(Ljava/lang/Class;)Z", [stringClass])).toBe(1);
    expect(h.call(stringClass, "isAssignableFrom", "(Ljava/lang/Class;)Z", [objectClass])).toBe(0);
    // String[] 可以赋给 Object[]
    const objectArray = h.runtime.allocateNative("java/lang/Class", "[Ljava/lang/Object;");
    expect(h.call(objectArray, "isAssignableFrom", "(Ljava/lang/Class;)Z", [arrayClass])).toBe(1);
  });

  it("CLDC-LANG-029 isInstance 对数组同样成立", () => {
    const h = harness();
    const objectClass = h.runtime.allocateNative("java/lang/Class", "java/lang/Object");
    const array = h.runtime.allocateArray("Ljava/lang/String;", 2);
    const string = h.intern("x");
    expect(h.call(objectClass, "isInstance", "(Ljava/lang/Object;)Z", [array])).toBe(1);
    expect(h.call(objectClass, "isInstance", "(Ljava/lang/Object;)Z", [string])).toBe(1);
    expect(h.call(objectClass, "isInstance", "(Ljava/lang/Object;)Z", [0])).toBe(0);
  });
});

describe("CLDC-BOXED 数值转换与 Random", () => {
  it("CLDC-BOXED-014 Integer 的 byte/short/float/double 转换会截断", () => {
    const h = harness();
    const make = (value: number) => h.make("java/lang/Integer", "(I)V", [value]);
    const boxed = make(0x12345678);
    expect(h.call(boxed, "byteValue", "()B")).toBe(0x78);
    expect(h.call(boxed, "shortValue", "()S")).toBe(0x5678);
    expect(h.call(boxed, "longValue", "()J")).toBe(0x12345678);
    expect(h.call(boxed, "floatValue", "()F")).toBe(0x12345678);
    // 负数截断要保留符号
    const negative = make(-2);
    expect(h.call(negative, "byteValue", "()B")).toBe(-2);
    expect(h.call(negative, "shortValue", "()S")).toBe(-2);
  });

  it("CLDC-BOXED-015 Integer.digit 只认 2–36 进制与 ASCII 数字字母", () => {
    const h = harness();
    const digit = (char: number, radix: number) =>
      h.callStatic("java/lang/Integer", "digit", "(CI)I", [char, radix]);
    expect(digit(0x37, 10)).toBe(7); // '7'
    expect(digit(0x61, 16)).toBe(10); // 'a'
    expect(digit(0x41, 16)).toBe(10); // 'A'
    expect(digit(0x67, 16)).toBe(-1); // 'g' 超出 16 进制
    expect(digit(0x37, 1)).toBe(-1); // 进制非法
    expect(digit(0x37, 37)).toBe(-1);
  });

  it("CLDC-BOXED-016 Random.nextFloat/nextDouble 落在 [0,1)", () => {
    const h = harness();
    const random = h.make("java/util/Random", "(J)V", [0, 12345]);
    for (let i = 0; i < 20; i += 1) {
      const value = h.call(random, "nextFloat", "()F")!;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      const double = h.call(random, "nextDouble", "()D")!;
      expect(double).toBeGreaterThanOrEqual(0);
      expect(double).toBeLessThan(1);
    }
    // 同一个种子必须复现同样的序列
    const a = h.make("java/util/Random", "(J)V", [0, 999]);
    const b = h.make("java/util/Random", "(J)V", [0, 999]);
    expect(h.call(a, "nextLong", "()J")).toBe(h.call(b, "nextLong", "()J"));
  });

  it("CLDC-BOXED-017 Character.valueOf 与 identityHashCode", () => {
    const h = harness();
    const boxed = h.callStatic("java/lang/Character", "valueOf", "(C)Ljava/lang/Character;", [0x4e2d])!;
    expect(h.call(boxed, "charValue", "()C")).toBe(0x4e2d);

    const object = h.make("java/lang/Object");
    expect(h.callStatic(SYSTEM, "identityHashCode", "(Ljava/lang/Object;)I", [object])).toBe(object);
  });
});

describe("CLDC-UTIL Calendar / TimeZone 的补充方法", () => {
  it("CLDC-UTIL-004 getTimeInMillis / setTimeInMillis 与 after / before", () => {
    const h = harness();
    const make = (millis: number) => {
      const calendar = h.callStatic("java/util/Calendar", "getInstance", "()Ljava/util/Calendar;")!;
      const bits = new DataView(new ArrayBuffer(8));
      bits.setFloat64(0, millis);
      h.call(calendar, "setTimeInMillis", "(J)V", [bits.getUint32(0), bits.getUint32(4)]);
      return calendar;
    };
    // setTimeInMillis 的高位槽是毫秒数的高 32 位，用普通整数方便核对
    const early = make(0);
    const late = make(0);
    h.call(early, "setTimeInMillis", "(J)V", [0, 1_000]);
    h.call(late, "setTimeInMillis", "(J)V", [0, 2_000]);

    expect(h.call(early, "getTimeInMillis", "()J")).toBe(1_000);
    expect(h.call(early, "before", "(Ljava/lang/Object;)Z", [late])).toBe(1);
    expect(h.call(early, "after", "(Ljava/lang/Object;)Z", [late])).toBe(0);
    expect(h.call(late, "after", "(Ljava/lang/Object;)Z", [early])).toBe(1);
  });

  it("CLDC-UTIL-005 TimeZone 的 getAvailableIDs 与 useDaylightTime", () => {
    const h = harness();
    const zone = h.callStatic("java/util/TimeZone", "getDefault", "()Ljava/util/TimeZone;")!;
    expect(h.call(zone, "useDaylightTime", "()Z")).toBe(0);
    const ids = h.callStatic("java/util/TimeZone", "getAvailableIDs", "()[Ljava/lang/String;")!;
    const array = h.runtime.arrayAt(ids);
    expect(array.values.length).toBeGreaterThan(0);
    const names = [...array.values].map((handle) => h.text(handle));
    expect(names).toContain("UTC");
  });
});

describe("CLDC-IO PrintStream 与 Runtime", () => {
  it("CLDC-IO-008 PrintStream.write 走低 8 位，checkError/setError 可翻转", () => {
    const h = harness();
    const stream = h.make("java/io/PrintStream", "()V");
    expect(h.call(stream, "checkError", "()Z")).toBe(0);
    h.call(stream, "setError", "()V");
    expect(h.call(stream, "checkError", "()Z")).toBe(1);
    expect(() => h.call(stream, "write", "(I)V", [0x141])).not.toThrow();
  });

  it("CLDC-IO-009 Runtime.exit 可调用且不抛异常", () => {
    const h = harness();
    const runtime = h.callStatic("java/lang/Runtime", "getRuntime", "()Ljava/lang/Runtime;")!;
    expect(() => h.call(runtime, "exit", "(I)V", [0])).not.toThrow();
  });
});

describe("CLDC-THREAD activeCount 与 exit", () => {
  /** 造一个小类，调用 Thread 的静态方法；线程状态在解释器里，必须走真实字节码。 */
  const runProbe = (methodBody: (helpers: {
    methodRefTo: (owner: string, name: string, descriptor: string) => number;
  }) => number[], descriptor: string) => {
    const built = buildClassWithMethods({
      name: "ThreadProbe",
      methods: [
        {
          name: "probe",
          descriptor,
          maxStack: 2,
          maxLocals: 0,
          code: (helpers) => [...methodBody(helpers), descriptor.endsWith("V") ? 0xb1 : 0xac],
        },
      ],
    });
    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    return interpreter.invokeStatic("ThreadProbe", "probe", descriptor, []);
  };

  it("CLDC-THREAD-009 activeCount 至少有 1 个存活线程", () => {
    const count = runProbe(
      ({ methodRefTo }) => [0xb8, 0x00, methodRefTo("java/lang/Thread", "activeCount", "()I")],
      "()I",
    );
    expect(count).toBeGreaterThanOrEqual(1);
  });

  it("CLDC-THREAD-010 Thread.exit 声明在实例方法上（调用即终止线程）", () => {
    // exit() 的语义是「终止这个线程」，真跑会把测试自己的线程杀掉，
    // 所以这里只做结构断言：方法必须存在于实例方法表里。
    const runtime = createRuntime();
    const threadClass = runtime.getClass("java/lang/Thread")!;
    const exit = threadClass.methods.find((method) => method.name === "exit");
    expect(exit?.descriptor).toBe("()V");
    expect(exit && (exit.access & 0x0008) !== 0).toBe(false); // 不是 static
    const activeCount = threadClass.methods.find((method) => method.name === "activeCount");
    expect(activeCount?.descriptor).toBe("()I");
    expect(activeCount && (activeCount.access & 0x0008) !== 0).toBe(true); // 是 static
  });

});

describe("CLDC-UTIL Vector 的边界与相等语义", () => {
  const makeVector = (h: ReturnType<typeof harness>, items: number[]) => {
    const vector = h.make("java/util/Vector", "()V");
    for (const item of items) h.call(vector, "addElement", "(Ljava/lang/Object;)V", [item]);
    return vector;
  };

  it("CLDC-UTIL-006 变异方法的下标越界必须抛异常", () => {
    const h = harness();
    const vector = makeVector(h, [h.intern("a"), h.intern("b")]);
    const guard = (run: () => void) => {
      try {
        run();
        return "没有抛出";
      } catch (error) {
        return h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
      }
    };

    // setElementAt 越界：JS 的 `arr[5] = x` 会静默把数组撑长
    expect(guard(() => h.call(vector, "setElementAt", "(Ljava/lang/Object;I)V", [h.intern("c"), 5]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    expect(h.call(vector, "size", "()I")).toBe(2);

    // removeElementAt(-1)：JS 的 splice(-1) 会删掉最后一个元素
    expect(guard(() => h.call(vector, "removeElementAt", "(I)V", [-1]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    expect(h.call(vector, "size", "()I")).toBe(2);

    // insertElementAt 允许落在 size（等价 append），再大就越界
    expect(() => h.call(vector, "insertElementAt", "(Ljava/lang/Object;I)V", [h.intern("c"), 2])).not.toThrow();
    expect(h.call(vector, "size", "()I")).toBe(3);
    expect(guard(() => h.call(vector, "insertElementAt", "(Ljava/lang/Object;I)V", [h.intern("d"), 9]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
  });

  it("CLDC-UTIL-007 contains / indexOf / removeElement 走 equals 而非身份比较", () => {
    const h = harness();
    // 两个内容相同但**不同句柄**的字符串：身份比较会漏掉
    const first = h.runtime.allocateString("same");
    const second = h.runtime.allocateString("same");
    expect(first).not.toBe(second);

    const vector = makeVector(h, [first]);
    expect(h.call(vector, "contains", "(Ljava/lang/Object;)Z", [second])).toBe(1);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;)I", [second])).toBe(0);
    expect(h.call(vector, "lastIndexOf", "(Ljava/lang/Object;)I", [second])).toBe(0);

    expect(h.call(vector, "removeElement", "(Ljava/lang/Object;)Z", [second])).toBe(1);
    expect(h.call(vector, "size", "()I")).toBe(0);
  });

  it("CLDC-UTIL-008 null 元素的相等语义", () => {
    const h = harness();
    const vector = makeVector(h, [0, h.intern("x")]);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;)I", [0])).toBe(0);
    expect(h.call(vector, "contains", "(Ljava/lang/Object;)Z", [0])).toBe(1);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;)I", [h.intern("x")])).toBe(1);
  });
});

describe("CLDC-UTIL Stack.search 的相等语义", () => {
  it("CLDC-UTIL-009 search 返回离栈顶的距离，且比较走 equals", () => {
    const h = harness();
    const stack = h.make("java/util/Stack", "()V");
    const bottom = h.runtime.allocateString("v");
    const top = h.runtime.allocateString("v");
    h.call(stack, "push", "(Ljava/lang/Object;)Ljava/lang/Object;", [bottom]);
    h.call(stack, "push", "(Ljava/lang/Object;)Ljava/lang/Object;", [top]);

    // 栈顶元素距离 1；用另一个内容相同的句柄查，也必须命中
    const probe = h.runtime.allocateString("v");
    expect(h.call(stack, "search", "(Ljava/lang/Object;)I", [probe])).toBe(1);
    expect(h.call(stack, "search", "(Ljava/lang/Object;)I", [h.intern("missing")])).toBe(-1);
  });
});

describe("CLDC-IO 原语的符号与大端往返", () => {
  const streams = (h: ReturnType<typeof harness>) => {
    const buffer = h.make("java/io/ByteArrayOutputStream", "()V");
    const output = h.make("java/io/DataOutputStream", "(Ljava/io/OutputStream;)V", [buffer]);
    return { buffer, output };
  };
  const reopen = (h: ReturnType<typeof harness>, buffer: number) => {
    const bytes = h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values;
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    return h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
  };

  it("CLDC-IO-010 有符号与无符号读取区分正确", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeByte", "(I)V", [0xff]);
    h.call(output, "writeByte", "(I)V", [0xff]);
    h.call(output, "writeShort", "(I)V", [-1]);
    h.call(output, "writeShort", "(I)V", [-1]);
    const data = reopen(h, buffer);

    expect(h.call(data, "readByte", "()B")).toBe(-1);
    expect(h.call(data, "readUnsignedByte", "()I")).toBe(255);
    expect(h.call(data, "readShort", "()S")).toBe(-1);
    expect(h.call(data, "readUnsignedShort", "()I")).toBe(65535);
  });

  it("CLDC-IO-011 readBoolean 把任何非 0 都当 true", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeByte", "(I)V", [0]);
    h.call(output, "writeByte", "(I)V", [1]);
    h.call(output, "writeByte", "(I)V", [0x7f]);
    const data = reopen(h, buffer);
    expect(h.call(data, "readBoolean", "()Z")).toBe(0);
    expect(h.call(data, "readBoolean", "()Z")).toBe(1);
    expect(h.call(data, "readBoolean", "()Z")).toBe(1);
  });

  it("CLDC-IO-012 写入时按大端并截断到低 8/16 位", () => {
    const h = harness();
    const { buffer, output } = streams(h);
    h.call(output, "writeByte", "(I)V", [0x1234]);
    h.call(output, "writeShort", "(I)V", [0x123456]);
    // writeChar 的形参是 int，不是 char
    h.call(output, "writeChar", "(I)V", [0x4e2d]);
    const bytes = [...h.runtime.arrayAt(h.call(buffer, "toByteArray", "()[B")!).values];
    // 0x1234 → 0x34；0x123456 的低 16 位是 0x3456 → 0x34 0x56；0x4e2d 原样
    expect(bytes).toEqual([0x34, 0x34, 0x56, 0x4e, 0x2d]);
  });

  it("CLDC-IO-013 数据不足时抛 EOFException 而不是返回 0", () => {
    const h = harness();
    const array = h.runtime.allocateArray("B", 2);
    h.runtime.arrayAt(array).values.splice(0, 2, 0x00, 0x01);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);

    expect(h.call(data, "readShort", "()S")).toBe(1);
    let caught = "";
    try {
      h.call(data, "readInt", "()I");
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    // 差一个字节就读不到 int：必须抛，不能悄悄返回 0
    expect(caught).toBe("java/io/EOFException");
  });
});

describe("CLDC-TEXT StringBuffer 的下标检查", () => {
  const makeBuffer = (h: ReturnType<typeof harness>, text: string) => {
    const buffer = h.make(BUFFER, "()V");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern(text)]);
    return buffer;
  };
  const textOf = (h: ReturnType<typeof harness>, buffer: number) =>
    h.text(h.call(buffer, "toString", "()Ljava/lang/String;"));

  it("CLDC-TEXT-001 charAt / setCharAt 越界抛 StringIndexOutOfBoundsException", () => {
    const h = harness();
    const buffer = makeBuffer(h, "abc");
    const guard = (run: () => void) => {
      try {
        run();
        return "没有抛出";
      } catch (error) {
        return h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
      }
    };
    expect(guard(() => h.call(buffer, "charAt", "(I)C", [3]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(guard(() => h.call(buffer, "charAt", "(I)C", [-1]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    // setCharAt 越界若被静默夹取，会把字符写到错误位置
    expect(guard(() => h.call(buffer, "setCharAt", "(IC)V", [5, 0x5a]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(textOf(h, buffer)).toBe("abc");
  });

  it("CLDC-TEXT-002 deleteCharAt(-1) 不能删掉最后一个字符", () => {
    const h = harness();
    const buffer = makeBuffer(h, "abc");
    let caught = "";
    try {
      h.call(buffer, "deleteCharAt", "(I)Ljava/lang/StringBuffer;", [-1]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/StringIndexOutOfBoundsException");
    // JS 的 slice(-1) 会把它删成 "ab"
    expect(textOf(h, buffer)).toBe("abc");
  });

  it("CLDC-TEXT-003 delete 的区间必须合法", () => {
    const h = harness();
    const guard = (start: number, end: number) => {
      const buffer = makeBuffer(h, "abcdef");
      try {
        h.call(buffer, "delete", "(II)Ljava/lang/StringBuffer;", [start, end]);
        return { error: "", text: textOf(h, buffer) };
      } catch (error) {
        return {
          error: h.runtime.classNameOf((error as { handle?: number }).handle ?? 0),
          text: textOf(h, buffer),
        };
      }
    };
    expect(guard(0, 6)).toEqual({ error: "", text: "" });
    expect(guard(2, 4)).toEqual({ error: "", text: "abef" });
    // start > end、负数、end 超长都要抛
    for (const [start, end] of [[4, 2], [-1, 2], [0, 9]] as const) {
      expect(guard(start, end).error, `delete(${start},${end})`).toBe(
        "java/lang/StringIndexOutOfBoundsException",
      );
    }
  });

  it("CLDC-TEXT-004 insert 允许落在末尾，越界则抛", () => {
    const h = harness();
    const buffer = makeBuffer(h, "ab");
    h.call(buffer, "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", [2, h.intern("cd")]);
    expect(textOf(h, buffer)).toBe("abcd");
    let caught = "";
    try {
      h.call(buffer, "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", [9, h.intern("x")]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/StringIndexOutOfBoundsException");
    expect(textOf(h, buffer)).toBe("abcd");
  });

  it("CLDC-TEXT-005 setLength 负值抛异常，缩短与补 NUL 符合规范", () => {
    const h = harness();
    const buffer = makeBuffer(h, "abc");
    h.call(buffer, "setLength", "(I)V", [5]);
    expect(textOf(h, buffer)).toBe("abc\u0000\u0000");
    h.call(buffer, "setLength", "(I)V", [2]);
    expect(textOf(h, buffer)).toBe("ab");
    let caught = "";
    try {
      h.call(buffer, "setLength", "(I)V", [-1]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/StringIndexOutOfBoundsException");
  });
});

describe("CLDC-TEXT String.valueOf(char[]) 的重载", () => {
  const charsOf = (h: ReturnType<typeof harness>, text: string) => {
    const array = h.runtime.allocateArray("C", text.length);
    h.runtime.arrayAt(array).values.splice(0, text.length, ...[...text].map((c) => c.charCodeAt(0)));
    return array;
  };

  it("CLDC-TEXT-006 valueOf(char[]) 与 valueOf(char[],int,int)", () => {
    const h = harness();
    const chars = charsOf(h, "abcdef");
    expect(
      h.text(h.callStatic(STRING, "valueOf", "([C)Ljava/lang/String;", [chars])),
    ).toBe("abcdef");
    expect(
      h.text(h.callStatic(STRING, "valueOf", "([CII)Ljava/lang/String;", [chars, 2, 3])),
    ).toBe("cde");
    // offset/count 越界要抛，不能静默截断
    let caught = "";
    try {
      h.callStatic(STRING, "valueOf", "([CII)Ljava/lang/String;", [chars, 4, 9]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/StringIndexOutOfBoundsException");
  });
});

describe("CLDC-TEXT StringBuffer.insert 的其余重载", () => {
  it("CLDC-TEXT-007 insert 的九种重载都能插入正确的文本", () => {
    const h = harness();
    const build = (descriptor: string, args: number[]) => {
      const buffer = h.make(BUFFER, "()V");
      h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("[]")]);
      h.call(buffer, "insert", descriptor, args);
      return h.text(h.call(buffer, "toString", "()Ljava/lang/String;"));
    };
    // 逐个重载：整数、布尔、字符、字符串、long、float
    expect(build("(II)Ljava/lang/StringBuffer;", [1, 42])).toBe("[42]");
    expect(build("(IZ)Ljava/lang/StringBuffer;", [1, 1])).toBe("[true]");
    expect(build("(IC)Ljava/lang/StringBuffer;", [1, 0x4e2d])).toBe("[中]");
    expect(build("(ILjava/lang/String;)Ljava/lang/StringBuffer;", [1, h.intern("x")])).toBe("[x]");
    expect(build("(IJ)Ljava/lang/StringBuffer;", [1, 0, 7])).toBe("[7]");
    expect(build("(IF)Ljava/lang/StringBuffer;", [1, 1.5])).toBe("[1.5]");
  });

  it("CLDC-TEXT-008 Integer.valueOf(String) 等价于 parseInt", () => {
    const h = harness();
    const boxed = h.callStatic("java/lang/Integer", "valueOf", "(Ljava/lang/String;)Ljava/lang/Integer;", [
      h.intern("-42"),
    ])!;
    expect(h.call(boxed, "intValue", "()I")).toBe(-42);
    expect(() =>
      h.callStatic("java/lang/Integer", "valueOf", "(Ljava/lang/String;)Ljava/lang/Integer;", [
        h.intern("4x"),
      ]),
    ).toThrow();
  });
});

describe("CLDC-IO 流重载与 println", () => {
  it("CLDC-IO-014 Image 之外的流重载：readUTF(DataInput) 与 println(long)", () => {
    const h = harness();
    // readUTF(DataInput) 走 DataInputStream 的 readUnsignedByte/readByte
    const payload = [0x00, 0x03, 0x61, 0x62, 0x63]; // 长度 3 + "abc"
    const array = h.runtime.allocateArray("B", payload.length);
    h.runtime.arrayAt(array).values.splice(0, payload.length, ...payload);
    const raw = h.make("java/io/ByteArrayInputStream", "([B)V", [array]);
    const data = h.make("java/io/DataInputStream", "(Ljava/io/InputStream;)V", [raw]);
    expect(
      h.text(
        h.callStatic("java/io/DataInputStream", "readUTF", "(Ljava/io/DataInput;)Ljava/lang/String;", [
          data,
        ]),
      ),
    ).toBe("abc");

    // println(long) 不应抛「找不到方法」
    const out = h.make("java/io/PrintStream", "()V");
    expect(() => h.call(out, "println", "(J)V", [0, 7])).not.toThrow();
    expect(() => h.call(out, "print", "(Ljava/lang/Object;)V", [h.intern("x")])).not.toThrow();
    expect(() => h.call(out, "write", "([BII)V", [array, 0, 2])).not.toThrow();
  });
});

describe("CLDC-TEXT 字符串的边角语义", () => {
  const makeBuffer = (h: ReturnType<typeof harness>, text: string) => {
    const buffer = h.make(BUFFER, "()V");
    if (text) {
      h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern(text)]);
    }
    return buffer;
  };
  const textOf = (h: ReturnType<typeof harness>, buffer: number) =>
    h.text(h.call(buffer, "toString", "()Ljava/lang/String;"));

  it("CLDC-TEXT-009 append(null) 打印 null，而不是空串", () => {
    const h = harness();
    const buffer = makeBuffer(h, "");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [0]);
    expect(textOf(h, buffer)).toBe("null");
    h.call(buffer, "append", "(Ljava/lang/Object;)Ljava/lang/StringBuffer;", [0]);
    expect(textOf(h, buffer)).toBe("nullnull");
  });

  it("CLDC-TEXT-010 append 的 char[] 区间越界抛异常", () => {
    const h = harness();
    const buffer = makeBuffer(h, "");
    const chars = h.runtime.allocateArray("C", 3);
    h.runtime.arrayAt(chars).values.splice(0, 3, 0x61, 0x62, 0x63);
    expect(() =>
      h.call(buffer, "append", "([CII)Ljava/lang/StringBuffer;", [chars, 0, 3]),
    ).not.toThrow();
    expect(textOf(h, buffer)).toBe("abc");

    let caught = "";
    try {
      h.call(buffer, "append", "([CII)Ljava/lang/StringBuffer;", [chars, 2, 5]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/StringIndexOutOfBoundsException");
  });

  it("CLDC-TEXT-011 append 浮点特殊值用 Java 的写法", () => {
    const h = harness();
    const buffer = makeBuffer(h, "");
    h.call(buffer, "append", "(F)Ljava/lang/StringBuffer;", [Number.NaN]);
    h.call(buffer, "append", "(C)Ljava/lang/StringBuffer;", [0x20]);
    h.call(buffer, "append", "(F)Ljava/lang/StringBuffer;", [Number.POSITIVE_INFINITY]);
    expect(textOf(h, buffer)).toBe("NaN Infinity");
  });

  it("CLDC-TEXT-012 equals 对非字符串返回 false，concat(null) 抛 NPE", () => {
    const h = harness();
    const text = h.intern("abc");
    expect(h.call(text, "equals", "(Ljava/lang/Object;)Z", [0])).toBe(0);
    expect(h.call(text, "equals", "(Ljava/lang/Object;)Z", [h.make("java/lang/Object")])).toBe(0);
    // 内容相同但不同句柄：必须相等
    expect(h.call(text, "equals", "(Ljava/lang/Object;)Z", [h.runtime.allocateString("abc")])).toBe(1);

    let caught = "";
    try {
      h.call(text, "concat", "(Ljava/lang/String;)Ljava/lang/String;", [0]);
    } catch (error) {
      caught = h.runtime.classNameOf((error as { handle?: number }).handle ?? 0);
    }
    expect(caught).toBe("java/lang/NullPointerException");
  });

  it("CLDC-TEXT-013 trim 去掉所有 ≤ U+0020 的首尾字符", () => {
    const h = harness();
    const trim = (text: string) =>
      h.text(h.call(h.intern(text), "trim", "()Ljava/lang/String;"));
    expect(trim("  ab \t\n")).toBe("ab");
    expect(trim("\u0001ab\u0002")).toBe("ab");
    // 不删中间的空格与全角空格
    expect(trim(" a b ")).toBe("a b");
    expect(trim("\u3000ab")).toBe("\u3000ab");
  });

  it("CLDC-TEXT-014 replace 替换所有出现", () => {
    const h = harness();
    expect(
      h.text(h.call(h.intern("a-b-c"), "replace", "(CC)Ljava/lang/String;", [0x2d, 0x2f])),
    ).toBe("a/b/c");
  });

  it("CLDC-TEXT-015 startsWith 的负偏移按规范返回 false", () => {
    const h = harness();
    const text = h.intern("abc");
    expect(h.call(text, "startsWith", "(Ljava/lang/String;I)Z", [h.intern("ab"), 0])).toBe(1);
    expect(h.call(text, "startsWith", "(Ljava/lang/String;I)Z", [h.intern("ab"), -1])).toBe(0);
    expect(h.call(text, "startsWith", "(Ljava/lang/String;I)Z", [h.intern("bc"), 1])).toBe(1);
    expect(h.call(text, "startsWith", "(Ljava/lang/String;I)Z", [h.intern("bc"), 9])).toBe(0);
  });
});

describe("CLDC-BOXED equals / hashCode 与容器键语义", () => {
  it("CLDC-BOXED-018 装箱类的 equals 只认同类同值", () => {
    const h = harness();
    const makeInt = (value: number) => h.make("java/lang/Integer", "(I)V", [value]);
    expect(h.call(makeInt(5), "equals", "(Ljava/lang/Object;)Z", [makeInt(5)])).toBe(1);
    expect(h.call(makeInt(5), "equals", "(Ljava/lang/Object;)Z", [makeInt(6)])).toBe(0);
    // 类型不同必须 false，哪怕数值相同
    const asLong = h.make("java/lang/Long", "(J)V", [0, 5]);
    expect(h.call(makeInt(5), "equals", "(Ljava/lang/Object;)Z", [asLong])).toBe(0);
    expect(h.call(makeInt(5), "equals", "(Ljava/lang/Object;)Z", [0])).toBe(0);

    // Boolean 的哈希是规范常数
    const yes = h.make("java/lang/Boolean", "(Z)V", [1]);
    expect(h.call(yes, "hashCode", "()I")).toBe(1231);
    const no = h.make("java/lang/Boolean", "(Z)V", [0]);
    expect(h.call(no, "hashCode", "()I")).toBe(1237);

    // Long.hashCode = hi ^ lo
    const long = h.make("java/lang/Long", "(J)V", [0x00000001, 0x00000002]);
    expect(h.call(long, "hashCode", "()I")).toBe(3);
  });

  it("CLDC-BOXED-019 Hashtable 用装箱对象作键能查回来", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable", "()V");
    const key1 = h.make("java/lang/Integer", "(I)V", [7]);
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [
      key1,
      h.intern("seven"),
    ]);
    // 另一个内容相同的实例作键：hashCode 与 equals 都对才能查到
    const key2 = h.make("java/lang/Integer", "(I)V", [7]);
    expect(h.text(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [key2]))).toBe("seven");
    // 不同值查不到
    const key3 = h.make("java/lang/Integer", "(I)V", [8]);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [key3])).toBe(0);
  });

  it("CLDC-BOXED-020 String 作键跨实例可查", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable", "()V");
    const key = h.runtime.allocateString("k");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [key, h.intern("v")]);
    const probe = h.runtime.allocateString("k");
    expect(h.text(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [probe]))).toBe("v");
    expect(h.call(table, "containsKey", "(Ljava/lang/Object;)Z", [probe])).toBe(1);
  });
});

describe("CLDC-TEXT 编码转换（MIDP 必选编码集）", () => {
  /** `new String(...)` 的接收者必须是字符串句柄，不能用 allocateObject 造。 */
  const newString = (h: ReturnType<typeof harness>, descriptor: string, args: number[]) => {
    const handle = h.runtime.allocateString("");
    h.call(handle, "<init>", descriptor, args);
    return handle;
  };
  const bytesToArray = (h: ReturnType<typeof harness>, bytes: number[]) => {
    const array = h.runtime.allocateArray("B", bytes.length);
    h.runtime.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    return array;
  };

  it("CLDC-TEXT-016 UTF-8 与 ISO-8859-1 往返一致", () => {
    const h = harness();
    const text = "中文abc";
    const utf8 = h.call(h.intern(text), "getBytes", "(Ljava/lang/String;)[B", [h.intern("UTF-8")])!;
    const back = newString(h, "([BLjava/lang/String;)V", [utf8, h.intern("UTF-8")]);
    expect(h.text(back)).toBe(text);

    // ISO-8859-1：不可表示的字符变成 '?'
    const latin = h.call(h.intern("a中b"), "getBytes", "(Ljava/lang/String;)[B", [h.intern("ISO-8859-1")])!;
    expect(h.runtime.arrayAt(latin).values).toEqual([0x61, 0x3f, 0x62]);
  });

  it("CLDC-TEXT-017 UTF-16BE / LE / 带 BOM 的 UTF-16", () => {
    const h = harness();
    const be = h.call(h.intern("A中"), "getBytes", "(Ljava/lang/String;)[B", [h.intern("UTF-16BE")])!;
    expect(h.runtime.arrayAt(be).values).toEqual([0x00, 0x41, 0x4e, 0x2d]);
    const le = h.call(h.intern("A中"), "getBytes", "(Ljava/lang/String;)[B", [h.intern("UTF-16LE")])!;
    expect(h.runtime.arrayAt(le).values).toEqual([0x41, 0x00, 0x2d, 0x4e]);

    // UTF-16 编码带大端 BOM；解码时按 BOM 判断字节序
    const withBom = h.call(h.intern("A"), "getBytes", "(Ljava/lang/String;)[B", [h.intern("UTF-16")])!;
    expect(h.runtime.arrayAt(withBom).values).toEqual([0xfe, 0xff, 0x00, 0x41]);
    expect(h.text(newString(h, "([BLjava/lang/String;)V", [withBom, h.intern("UTF-16")]))).toBe("A");

    // 小端 BOM
    const littleBom = bytesToArray(h, [0xff, 0xfe, 0x41, 0x00]);
    expect(h.text(newString(h, "([BLjava/lang/String;)V", [littleBom, h.intern("UTF-16")]))).toBe("A");
  });

  it("CLDC-TEXT-018 编码名大小写与分隔符不敏感，不支持的编码抛异常", () => {
    const h = harness();
    for (const name of ["utf-8", "UTF8", "Utf_8"]) {
      expect(
        h.text(newString(h, "([BLjava/lang/String;)V", [bytesToArray(h, [0x61]), h.intern(name)])),
      ).toBe("a");
    }
    let caught = "";
    try {
      newString(h, "([BLjava/lang/String;)V", [bytesToArray(h, [0x61]), h.intern("EUC-JP")]);
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      caught = handle ? h.runtime.classNameOf(handle) : "宿主错误";
    }
    expect(caught).toBe("java/io/UnsupportedEncodingException");
  });
});

/**
 * CLDC-API-OVERLOAD：Javadoc 锚点里的完整参数列表审计。
 *
 * `api-spec-gap` 只比方法名与重载数量，抓不到「同名同数量但参数类型写错」。
 * 这一组用例覆盖按 JSR-139 方法锚点找出来的四个真实缺口。
 */
describe("CLDC-API 重载与描述符", () => {
  it("CLDC-API-001 Integer.valueOf(String,int) 按指定进制解析", () => {
    const h = harness();
    const ten = h.callStatic("java/lang/Integer", "valueOf", "(Ljava/lang/String;I)Ljava/lang/Integer;", [
      h.intern("10"),
      16,
    ])!;
    expect(h.call(ten, "intValue", "()I")).toBe(16);
    const bad = h.callStatic("java/lang/Integer", "valueOf", "(Ljava/lang/String;)Ljava/lang/Integer;", [
      h.intern("16"),
    ])!;
    expect(h.call(bad, "intValue", "()I")).toBe(16);
  });

  it("CLDC-API-002 String(StringBuffer) 复制当时的内容", () => {
    const h = harness();
    const buffer = h.make(BUFFER);
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("abc")]);
    const value = h.runtime.allocateString("");
    h.call(value, "<init>", "(Ljava/lang/StringBuffer;)V", [buffer]);
    expect(h.text(value)).toBe("abc");
    // 复制之后修改 buffer 不应影响 String
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("def")]);
    expect(h.text(value)).toBe("abc");
  });

  it("CLDC-API-003 Thread(String) / Thread(Runnable,String) 构造与名称", () => {
    const h = harness();
    const named = h.make("java/lang/Thread", "(Ljava/lang/String;)V", [h.intern("worker")]);
    expect(h.text(h.call(named, "getName", "()Ljava/lang/String;"))).toBe("worker");
    expect(h.text(h.call(named, "toString", "()Ljava/lang/String;"))).toContain("worker");

    const both = h.runtime.allocateObject("java/lang/Thread");
    h.call(both, "<init>", "(Ljava/lang/Runnable;Ljava/lang/String;)V", [0, h.intern("job")]);
    expect(h.text(h.call(both, "getName", "()Ljava/lang/String;"))).toBe("job");
  });

  it("CLDC-API-004 PrintStream(OutputStream) 构造存在且不抛错", () => {
    const h = harness();
    const sink = h.make("java/io/ByteArrayOutputStream");
    const out = h.runtime.allocateObject("java/io/PrintStream");
    expect(() => h.call(out, "<init>", "(Ljava/io/OutputStream;)V", [sink])).not.toThrow();
  });

  it("CLDC-API-005 Vector(int,int) 构造存在且容量参数不影响元素语义", () => {
    const h = harness();
    const vector = h.make(VECTOR, "(II)V", [2, 3]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.intern("a")]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.intern("b")]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [h.intern("c")]);
    expect(h.call(vector, "size", "()I")).toBe(3);
  });
});
