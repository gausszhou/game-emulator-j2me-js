import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter, Jar, Scheduler } from "../src/index.ts";

describe("@gausszhou/j2me 骨架", () => {
  it("Runtime 注册后可查找，classCount 同步变化", () => {
    const runtime = createRuntime();
    expect(runtime.classCount).toBe(0);

    runtime.defineClass(new ClassFile("a", new Uint8Array([1, 2, 3])));

    expect(runtime.classCount).toBe(1);
    expect(runtime.getClass("a")?.size).toBe(3);
    expect(runtime.getClass("missing")).toBeUndefined();
  });

  it("重复定义同名类会抛错", () => {
    const runtime = createRuntime();
    runtime.defineClass(new ClassFile("engine/GameMIDlet", new Uint8Array()));

    expect(() =>
      runtime.defineClass(new ClassFile("engine/GameMIDlet", new Uint8Array())),
    ).toThrow(/类重复定义/);
  });

  it("Jar 只保存字节，不做解析", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    const jar = new Jar(bytes);
    expect(jar.size).toBe(4);
    expect(jar.bytes).toBe(bytes);
  });

  it("Interpreter 接受预算并返回本拍消耗（M0 恒为 0）", () => {
    const interpreter = new Interpreter(createRuntime());
    expect(interpreter.step()).toBe(0);
    expect(interpreter.step(64)).toBe(0);
  });

  it("Scheduler 每 tick 递增", () => {
    const scheduler = new Scheduler();
    expect(scheduler.ticks).toBe(0);
    expect(scheduler.tick()).toBe(1);
    expect(scheduler.tick()).toBe(2);
    expect(scheduler.ticks).toBe(2);
  });
});
