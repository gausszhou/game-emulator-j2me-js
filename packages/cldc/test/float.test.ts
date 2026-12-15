import { Interpreter, JavaException, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * CLDC 1.1 `java.lang.Float` 与 `System.err`。
 *
 * `Float.floatToIntBits` / `intBitsToFloat` 必须保留 32 位位型：不少游戏拿它
 * 做快速哈希或位级比较，若用 JS number 直接转 int 会得到完全不同的值。
 * `System.err` 是 CLDC 1.1 才有的静态字段，缺失时游戏一启动就报「找不到字段」。
 */
function harness() {
  const runtime: Runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const make = (className: string) => runtime.allocateObject(className);
  return { runtime, interpreter, callStatic, call, make };
}

const FLOAT = "java/lang/Float";

describe("java.lang.Float 的位级语义", () => {
  it("floatToIntBits 产生 IEEE-754 位型，NaN 归一化", () => {
    const h = harness();
    expect(h.callStatic(FLOAT, "floatToIntBits", "(F)I", [1.5])).toBe(0x3fc00000);
    expect(h.callStatic(FLOAT, "floatToIntBits", "(F)I", [-0])).toBe(0x80000000 | 0);
    expect(h.callStatic(FLOAT, "floatToIntBits", "(F)I", [NaN])).toBe(0x7fc00000);
    // intBitsToFloat 是逆变换
    expect(h.callStatic(FLOAT, "intBitsToFloat", "(I)F", [0x3fc00000])).toBe(1.5);
    expect(Object.is(h.callStatic(FLOAT, "intBitsToFloat", "(I)F", [0x80000000 | 0]), -0)).toBe(true);
  });

  it("parseFloat 接受 f/d 后缀与首尾空白，非法输入抛 Java 异常", () => {
    const h = harness();
    const parse = (text: string) =>
      h.callStatic(FLOAT, "parseFloat", "(Ljava/lang/String;)F", [h.runtime.internString(text)]);
    expect(parse("1.5f")).toBe(1.5);
    expect(parse("  -2.25D ")).toBe(-2.25);
    expect(parse("Infinity")).toBe(Infinity);

    let error: unknown;
    try {
      parse("1.2.3");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(JavaException);
    expect(h.runtime.classNameOf((error as JavaException).handle)).toBe(
      "java/lang/NumberFormatException",
    );
  });

  it("toString / valueOf / equals / hashCode 与 Java 语义一致", () => {
    const h = harness();
    const text = (value: number) => h.runtime.stringAt(h.callStatic(FLOAT, "toString", "(F)Ljava/lang/String;", [value])!);
    expect(text(1)).toBe("1.0");
    expect(text(1e7)).toBe("1.0E7");
    expect(text(-0)).toBe("-0.0");

    const boxed = h.callStatic(FLOAT, "valueOf", "(F)Ljava/lang/Float;", [2.5])!;
    expect(h.call(boxed, "floatValue", "()F")).toBe(2.5);
    expect(h.call(boxed, "toString", "()Ljava/lang/String;")).toBeDefined();
    expect(h.runtime.stringAt(h.call(boxed, "toString", "()Ljava/lang/String;")!)).toBe("2.5");

    const same = h.callStatic(FLOAT, "valueOf", "(F)Ljava/lang/Float;", [2.5])!;
    const other = h.callStatic(FLOAT, "valueOf", "(F)Ljava/lang/Float;", [2.25])!;
    expect(h.call(boxed, "equals", "(Ljava/lang/Object;)Z", [same])).toBe(1);
    expect(h.call(boxed, "equals", "(Ljava/lang/Object;)Z", [other])).toBe(0);
    expect(h.call(boxed, "hashCode", "()I")).toBe(0x40200000);
  });

  it("isNaN / isInfinite / intValue 覆盖特殊值与截断", () => {
    const h = harness();
    expect(h.callStatic(FLOAT, "isNaN", "(F)Z", [NaN])).toBe(1);
    expect(h.callStatic(FLOAT, "isNaN", "(F)Z", [0])).toBe(0);
    expect(h.callStatic(FLOAT, "isInfinite", "(F)Z", [Infinity])).toBe(1);
    const boxed = h.callStatic(FLOAT, "valueOf", "(F)Ljava/lang/Float;", [-3.9])!;
    expect(h.call(boxed, "intValue", "()I")).toBe(-3);
  });
});

describe("System.err", () => {
  it("是已初始化的 PrintStream，println 走输出回调", () => {
    const h = harness();
    const handle = h.runtime.getStatic(
      h.runtime.staticKey("java/lang/System", "err", "Ljava/io/PrintStream;"),
    );
    expect(handle).not.toBe(0);
    expect(h.runtime.classNameOf(handle)).toBe("java/io/PrintStream");

    let output = "";
    h.runtime.setOutputHandler((text) => {
      output += text;
    });
    h.interpreter.invokeVirtual(handle, "println", "(Ljava/lang/String;)V", [
      h.runtime.internString("boot"),
    ]);
    expect(output).toBe("boot\n");
  });
});

describe("Object 同步方法", () => {
  it("wait/notify/notifyAll 可作为原生方法调用", () => {
    const h = harness();
    const object = h.runtime.allocateObject("java/lang/Object");
    expect(() => h.interpreter.invokeVirtual(object, "notify", "()V")).not.toThrow();
    expect(() => h.interpreter.invokeVirtual(object, "notifyAll", "()V")).not.toThrow();
    expect(() => h.interpreter.invokeVirtual(object, "wait", "()V")).not.toThrow();
    expect(() => h.interpreter.invokeVirtual(object, "wait", "(J)V", [10, 0])).not.toThrow();
  });
});
