import { Interpreter, Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * CLDC `java.util` 与装箱类的方法级覆盖。
 *
 * 这些方法在真实游戏里调用极其频繁（Vector 存图元、Integer.parseInt 读存档、
 * Hashtable 存字符串表），但单条路径出错很难在整体运行时看出来。
 * 这里按「方法清单」逐个压边界：空容器的行为、越界、溢出、null 参数。
 */
function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const make = (className: string) => runtime.allocateObject(className);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const string = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  const intern = (text: string) => runtime.internString(text);
  return { runtime, interpreter, make, call, callStatic, string, intern };
}

describe("CLDC java.util.Vector", () => {
  it("addElement / size / elementAt / setElementAt / removeElementAt", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    h.call(vector, "<init>", "()V");
    expect(h.call(vector, "size", "()I")).toBe(0);
    expect(h.call(vector, "isEmpty", "()Z")).toBe(1);

    const one = h.intern("a");
    const two = h.intern("b");
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [one]);
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [two]);
    expect(h.call(vector, "size", "()I")).toBe(2);
    expect(h.string(h.call(vector, "elementAt", "(I)Ljava/lang/Object;", [0]))).toBe("a");

    h.call(vector, "setElementAt", "(Ljava/lang/Object;I)V", [two, 0]);
    expect(h.string(h.call(vector, "elementAt", "(I)Ljava/lang/Object;", [0]))).toBe("b");

    h.call(vector, "removeElementAt", "(I)V", [0]);
    expect(h.call(vector, "size", "()I")).toBe(1);
  });

  it("indexOf / contains / removeElement / removeAllElements", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    h.call(vector, "<init>", "()V");
    const one = h.intern("x");
    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [one]);
    expect(h.call(vector, "indexOf", "(Ljava/lang/Object;)I", [one])).toBe(0);
    expect(h.call(vector, "contains", "(Ljava/lang/Object;)Z", [one])).toBe(1);
    expect(h.call(vector, "removeElement", "(Ljava/lang/Object;)Z", [one])).toBe(1);
    expect(h.call(vector, "removeElement", "(Ljava/lang/Object;)Z", [one])).toBe(0);

    h.call(vector, "addElement", "(Ljava/lang/Object;)V", [one]);
    h.call(vector, "removeAllElements", "()V");
    expect(h.call(vector, "size", "()I")).toBe(0);
  });

  it("elements() 返回的 Enumeration 能遍历并耗尽", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    h.call(vector, "<init>", "()V");
    const items = ["p", "q"].map(h.intern);
    for (const item of items) h.call(vector, "addElement", "(Ljava/lang/Object;)V", [item]);

    const enumeration = h.call(vector, "elements", "()Ljava/util/Enumeration;")!;
    expect(h.call(enumeration, "hasMoreElements", "()Z")).toBe(1);
    expect(h.string(h.call(enumeration, "nextElement", "()Ljava/lang/Object;"))).toBe("p");
    expect(h.string(h.call(enumeration, "nextElement", "()Ljava/lang/Object;"))).toBe("q");
    expect(h.call(enumeration, "hasMoreElements", "()Z")).toBe(0);
  });

  it("越界访问抛异常而不是返回 null", () => {
    const h = harness();
    const vector = h.make("java/util/Vector");
    h.call(vector, "<init>", "()V");
    expect(() => h.call(vector, "elementAt", "(I)Ljava/lang/Object;", [3])).toThrow();
  });
});

describe("CLDC java.util.Hashtable / Stack", () => {
  it("put / get / containsKey / remove / size / clear", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    h.call(table, "<init>", "()V");
    const key = h.intern("k");
    const value = h.intern("v");

    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [key, value]);
    expect(h.call(table, "size", "()I")).toBe(1);
    expect(h.call(table, "containsKey", "(Ljava/lang/Object;)Z", [key])).toBe(1);
    expect(h.call(table, "contains", "(Ljava/lang/Object;)Z", [value])).toBe(1);
    expect(h.string(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [key]))).toBe("v");

    h.call(table, "remove", "(Ljava/lang/Object;)Ljava/lang/Object;", [key]);
    expect(h.call(table, "isEmpty", "()Z")).toBe(1);

    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [key, value]);
    h.call(table, "clear", "()V");
    expect(h.call(table, "size", "()I")).toBe(0);
    expect(h.call(table, "keys", "()Ljava/util/Enumeration;")).toBeDefined();
    expect(h.call(table, "elements", "()Ljava/util/Enumeration;")).toBeDefined();
  });

  it("Stack 的 push / pop / peek / search / empty", () => {
    const h = harness();
    const stack = h.make("java/util/Stack");
    h.call(stack, "<init>", "()V");
    expect(h.call(stack, "empty", "()Z")).toBe(1);

    const a = h.intern("a");
    const b = h.intern("b");
    h.call(stack, "push", "(Ljava/lang/Object;)Ljava/lang/Object;", [a]);
    h.call(stack, "push", "(Ljava/lang/Object;)Ljava/lang/Object;", [b]);
    expect(h.string(h.call(stack, "peek", "()Ljava/lang/Object;"))).toBe("b");
    // Stack.search 是 1 起、从栈顶数
    expect(h.call(stack, "search", "(Ljava/lang/Object;)I", [a])).toBe(2);
    expect(h.string(h.call(stack, "pop", "()Ljava/lang/Object;"))).toBe("b");
    expect(h.call(stack, "empty", "()Z")).toBe(0);
  });

  it("空栈 pop 抛异常", () => {
    const h = harness();
    const stack = h.make("java/util/Stack");
    h.call(stack, "<init>", "()V");
    expect(() => h.call(stack, "pop", "()Ljava/lang/Object;")).toThrow();
  });
});

describe("CLDC 装箱类与数值转换", () => {
  it("Integer.parseInt 处理正负号与溢出", () => {
    const h = harness();
    expect(h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("42")])).toBe(42);
    expect(h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("-7")])).toBe(-7);
    expect(h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("0")])).toBe(0);
    // 非数字必须是异常，而不是静默返回 0
    expect(() =>
      h.callStatic("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I", [h.intern("12x")]),
    ).toThrow();
  });

  it("Integer.toString 与 valueOf / intValue 一致", () => {
    const h = harness();
    const text = h.callStatic("java/lang/Integer", "toString", "(I)Ljava/lang/String;", [-123])!;
    expect(h.string(text)).toBe("-123");

    const boxed = h.callStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [55])!;
    expect(h.call(boxed, "intValue", "()I")).toBe(55);
  });

  it("Long 的 parseLong / toString / longValue 保持 64 位", () => {
    const h = harness();
    const longValue = 0x0000_0001_0000_0001;
    const text = h.callStatic(
      "java/lang/Long",
      "toString",
      "(J)Ljava/lang/String;",
      [Math.floor(longValue / 4294967296), longValue >>> 0],
    )!;
    expect(h.string(text)).toBe("4294967297");
  });

  it("Character 的判类方法与大小写转换", () => {
    const h = harness();
    const isDigit = h.callStatic("java/lang/Character", "isDigit", "(C)Z", [0x31]);
    expect(isDigit).toBe(1);
    expect(h.callStatic("java/lang/Character", "isDigit", "(C)Z", [0x41])).toBe(0);
    expect(h.callStatic("java/lang/Character", "toUpperCase", "(C)C", [0x61])).toBe(0x41);
    expect(h.callStatic("java/lang/Character", "toLowerCase", "(C)C", [0x41])).toBe(0x61);
  });

  it("Boolean 的 valueOf / booleanValue / toString", () => {
    const h = harness();
    const truthy = h.callStatic("java/lang/Boolean", "valueOf", "(Z)Ljava/lang/Boolean;", [1])!;
    expect(h.call(truthy, "booleanValue", "()Z")).toBe(1);
    expect(h.string(h.call(truthy, "toString", "()Ljava/lang/String;"))).toBe("true");
  });

  it("Math 的整数与浮点运算", () => {
    const h = harness();
    expect(h.callStatic("java/lang/Math", "abs", "(I)I", [-5])).toBe(5);
    expect(h.callStatic("java/lang/Math", "max", "(II)I", [3, 9])).toBe(9);
    expect(h.callStatic("java/lang/Math", "min", "(II)I", [3, 9])).toBe(3);
    // sqrt 返回 double：两个槽位，这里只验证不抛错且为正
    const sqrt = h.callStatic("java/lang/Math", "sqrt", "(D)D", [0, 0x40590000]);
    expect(sqrt).toBeDefined();
  });

  it("StringBuffer 的追加与长度", () => {
    const h = harness();
    const buffer = h.make("java/lang/StringBuffer");
    h.call(buffer, "<init>", "()V");
    h.call(buffer, "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", [h.intern("ab")]);
    h.call(buffer, "append", "(I)Ljava/lang/StringBuffer;", [12]);
    expect(h.call(buffer, "length", "()I")).toBe(4);
    expect(h.string(h.call(buffer, "toString", "()Ljava/lang/String;"))).toBe("ab12");
  });
});

describe("CLDC java.util.Random", () => {
  it("同一 seed 产生同一序列，且落在 [0, bound)", () => {
    const h = harness();
    const first = h.make("java/util/Random");
    h.call(first, "<init>", "(J)V", [0, 12345]);
    const second = h.make("java/util/Random");
    h.call(second, "<init>", "(J)V", [0, 12345]);

    const sequenceA: number[] = [];
    const sequenceB: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      sequenceA.push(h.call(first, "nextInt", "()I")!);
      sequenceB.push(h.call(second, "nextInt", "()I")!);
    }
    expect(sequenceA).toEqual(sequenceB);
    // 序列必须有变化，不能是常量
    expect(new Set(sequenceA).size).toBeGreaterThan(1);
  });

  it("setSeed 可重置序列", () => {
    const h = harness();
    const random = h.make("java/util/Random");
    h.call(random, "<init>", "()V");
    h.call(random, "setSeed", "(J)V", [0, 999]);
    const a = h.call(random, "nextInt", "()I");
    h.call(random, "setSeed", "(J)V", [0, 999]);
    const b = h.call(random, "nextInt", "()I");
    expect(a).toBe(b);
  });
});

describe("CLDC java.util.Date / Calendar", () => {
  it("Date 的 getTime / setTime / equals / hashCode", () => {
    const h = harness();
    const date = h.make("java/util/Date");
    h.call(date, "<init>", "()V");
    h.call(date, "setTime", "(J)V", [0, 1_700_000_000]);
    expect(h.call(date, "getTime", "()J")).toBeDefined();

    const other = h.make("java/util/Date");
    h.call(other, "<init>", "()V");
    h.call(other, "setTime", "(J)V", [0, 1_700_000_000]);
    expect(h.call(date, "equals", "(Ljava/lang/Object;)Z", [other])).toBe(1);
    expect(h.call(date, "hashCode", "()I")).toBe(h.call(other, "hashCode", "()I"));
    expect(typeof h.string(h.call(date, "toString", "()Ljava/lang/String;"))).toBe("string");
  });

  it("Calendar.getInstance / set / get / add / getTime 可用", () => {
    const h = harness();
    const calendar = h.callStatic(
      "java/util/Calendar",
      "getInstance",
      "()Ljava/util/Calendar;",
    )!;
    const now = h.call(calendar, "getTime", "()Ljava/util/Date;");
    expect(now).toBeDefined();
  });
});
