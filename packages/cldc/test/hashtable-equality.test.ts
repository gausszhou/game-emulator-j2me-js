import { describe, expect, it } from "vitest";
import { Interpreter, Runtime } from "@gausszhou/j2me-jvm";
import { createRuntime } from "../src/index.ts";

/**
 * `java.util.Hashtable` 的键语义：必须按 `equals()` / `hashCode()`，不是对象身份。
 *
 * 为什么值得单独一组用例：CLDC 里没有 `HashMap`，游戏普遍拿 `Hashtable`
 * 当「对象 → 对象」的索引（音效表、图元缓存、角色表）。若实现用对象身份当键，
 * 那么「另一个内容相同的实例」查不到值，返回 null——
 * 表现是游戏里某个对象莫名为空，而日志里没有任何异常。
 *
 * 彩虹城堡3 就是踩在这里：它用重写了 `hashCode()`/`equals()` 的类作键。
 */
function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    interpreter.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const intern = (text: string) => runtime.internString(text);
  return { runtime, interpreter, make, call, intern };
}

describe("Hashtable：字符串键按内容相等", () => {
  it("两个内容相同的 String（不同实例）是同一个键", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    // 刻意造两个独立实例，避免依赖驻留表。
    const keyA = h.runtime.allocateString("key");
    const keyB = h.runtime.allocateString("key");
    expect(keyA).not.toBe(keyB);

    const value = h.intern("v");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, value]);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyB])).toBe(value);
    expect(h.call(table, "containsKey", "(Ljava/lang/Object;)Z", [keyB])).toBe(1);
  });
});

describe("Hashtable：对象键按 equals/hashCode", () => {
  it("内容相同的两个对象（不同实例）命中同一项", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    // java.lang.Integer 重写了 equals/hashCode：值相同即相等。
    const keyA = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [42])!;
    const keyB = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [42])!;
    expect(keyA).not.toBe(keyB);

    const value = h.intern("answer");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, value]);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyB])).toBe(value);
    expect(h.call(table, "size", "()I")).toBe(1);
  });

  it("equals 不成立的对象不会互相命中", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    const keyA = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [1])!;
    const keyB = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [2])!;
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, h.intern("a")]);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyB])).toBe(0);
    expect(h.call(table, "size", "()I")).toBe(1);
  });

  it("用相等但不同的实例 put 同一个键，只保留一项且返回旧值", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    const keyA = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [7])!;
    const keyB = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [7])!;
    const first = h.intern("first");
    const second = h.intern("second");

    expect(h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, first])).toBe(0);
    expect(h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyB, second])).toBe(first);
    expect(h.call(table, "size", "()I")).toBe(1);
    expect(h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyA])).toBe(second);
  });

  it("remove / contains 也按 equals 判断", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    const keyA = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [9])!;
    const keyB = h.interpreter.invokeStatic("java/lang/Integer", "valueOf", "(I)Ljava/lang/Integer;", [9])!;
    const value = h.intern("v");
    h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [keyA, value]);

    expect(h.call(table, "contains", "(Ljava/lang/Object;)Z", [value])).toBe(1);
    expect(h.call(table, "remove", "(Ljava/lang/Object;)Ljava/lang/Object;", [keyB])).toBe(value);
    expect(h.call(table, "size", "()I")).toBe(0);
  });
});

describe("Hashtable：键为 null 时抛 NullPointerException", () => {
  it("get(null) / put(null, v) 按规范抛异常", () => {
    const h = harness();
    const table = h.make("java/util/Hashtable");
    expect(() => h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [0])).toThrow();
    expect(() =>
      h.call(table, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", [0, h.intern("v")]),
    ).toThrow();
  });
});
