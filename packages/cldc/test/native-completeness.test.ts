import { Interpreter, type Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/** 直接按 JVM 方法表调用原生/虚方法，聚焦 CLDC 类库自身语义。 */
function harness() {
  const runtime = createRuntime();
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
  return { runtime, interpreter, call, callStatic, make };
}

function bytesArray(runtime: Runtime, bytes: number[]): number {
  const handle = runtime.allocateArray("B", bytes.length);
  runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
  return handle;
}

describe("CLDC 原生方法自检", () => {
  it("所有声明为 native 的方法都注册了实现，非抽象方法都有方法体", () => {
    const { runtime } = harness();
    const missingNative: string[] = [];
    const missingCode: string[] = [];
    for (const name of runtime.coreClassNames()) {
      const classFile = runtime.getClass(name);
      for (const method of classFile?.methods ?? []) {
        const isNative = (method.access & 0x0100) !== 0;
        const isAbstract = (method.access & 0x0400) !== 0;
        if (isNative && !runtime.hasNative(name, method.name, method.descriptor)) {
          missingNative.push(`${name}.${method.name}${method.descriptor}`);
        }
        if (!method.code && !isNative && !isAbstract) {
          missingCode.push(`${name}.${method.name}${method.descriptor}`);
        }
      }
    }
    expect(missingNative).toEqual([]);
    expect(missingCode).toEqual([]);
  });
});

describe("CLDC ByteArrayInputStream mark/reset", () => {
  it("markSupported 为 true，mark/reset 能回到标记位置", () => {
    const h = harness();
    const stream = h.runtime.allocateObject("java/io/ByteArrayInputStream");
    h.call(stream, "<init>", "([B)V", [bytesArray(h.runtime, [10, 20, 30, 40])]);
    expect(h.call(stream, "markSupported", "()Z")).toBe(1);

    expect(h.call(stream, "read", "()I")).toBe(10);
    h.call(stream, "mark", "(I)V", [100]);
    expect(h.call(stream, "read", "()I")).toBe(20);
    expect(h.call(stream, "read", "()I")).toBe(30);
    h.call(stream, "reset", "()V");
    expect(h.call(stream, "read", "()I")).toBe(20);
  });

  it("构造后默认标记在起点，未显式 mark 时 reset 回到起点", () => {
    const h = harness();
    const stream = h.runtime.allocateObject("java/io/ByteArrayInputStream");
    h.call(stream, "<init>", "([B)V", [bytesArray(h.runtime, [7, 8, 9])]);
    expect(h.call(stream, "read", "()I")).toBe(7);
    expect(h.call(stream, "read", "()I")).toBe(8);
    h.call(stream, "reset", "()V");
    expect(h.call(stream, "read", "()I")).toBe(7);
  });

  it("带 offset 构造的流 mark/reset 保持在窗口内", () => {
    const h = harness();
    const stream = h.runtime.allocateObject("java/io/ByteArrayInputStream");
    h.call(stream, "<init>", "([BII)V", [bytesArray(h.runtime, [1, 2, 3, 4, 5]), 1, 3]);
    expect(h.call(stream, "read", "()I")).toBe(2);
    h.call(stream, "mark", "(I)V", [0]);
    expect(h.call(stream, "read", "()I")).toBe(3);
    h.call(stream, "reset", "()V");
    expect(h.call(stream, "read", "()I")).toBe(3);
    expect(h.call(stream, "available", "()I")).toBe(1);
  });
});

describe("CLDC 装箱类 digit 与 Long 窄化", () => {
  it("Character/Integer/Long.digit 支持 2–36 进制，非法输入返回 -1", () => {
    const h = harness();
    const digit = (owner: string, code: number, radix: number) =>
      h.callStatic(owner, "digit", "(CI)I", [code, radix]);
    for (const owner of ["java/lang/Character", "java/lang/Integer", "java/lang/Long"]) {
      expect(digit(owner, "0".charCodeAt(0), 10), owner).toBe(0);
      expect(digit(owner, "F".charCodeAt(0), 16), owner).toBe(15);
      expect(digit(owner, "z".charCodeAt(0), 36), owner).toBe(35);
      expect(digit(owner, "g".charCodeAt(0), 16), owner).toBe(-1);
      expect(digit(owner, "1".charCodeAt(0), 1), owner).toBe(-1);
      expect(digit(owner, "1".charCodeAt(0), 37), owner).toBe(-1);
    }
  });

  it("Long.byteValue / shortValue 取低 8/16 位并保留有符号性", () => {
    const h = harness();
    const long = h.runtime.allocateObject("java/lang/Long");
    h.call(long, "<init>", "(J)V", [0x12345678, 0x9abcdef0]);
    expect(h.call(long, "byteValue", "()B")).toBe(-16);
    expect(h.call(long, "shortValue", "()S")).toBe(-8464);
  });
});

describe("CLDC Thread 形状与常量", () => {
  it("Thread 实现 Runnable，优先级常量与当前线程优先级正确", () => {
    const h = harness();
    expect(h.runtime.isAssignable("java/lang/Thread", "java/lang/Runnable")).toBe(true);
    const get = (name: string) =>
      h.runtime.getStatic(h.runtime.staticKey("java/lang/Thread", name, "I"));
    expect(get("MIN_PRIORITY")).toBe(1);
    expect(get("NORM_PRIORITY")).toBe(5);
    expect(get("MAX_PRIORITY")).toBe(10);

    const thread = h.runtime.allocateObject("java/lang/Thread");
    h.call(thread, "<init>", "()V");
    expect(h.call(thread, "getPriority", "()I")).toBe(5);
    expect(h.callStatic("java/lang/Thread", "activeCount", "()I")).toBeGreaterThanOrEqual(1);
    expect(() => h.call(thread, "exit", "()V")).not.toThrow();
  });

  it("TimerTask.run 声明为抽象方法而不是缺失实现的 native", () => {
    const h = harness();
    const classFile = h.runtime.getClass("java/util/TimerTask")!;
    const run = classFile.methods.find((method) => method.name === "run" && method.descriptor === "()V");
    expect(run).toBeDefined();
    expect(run && (run.access & 0x0400) !== 0).toBe(true);
    expect(run && (run.access & 0x0100) !== 0).toBe(false);
  });
});
