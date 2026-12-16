import { Interpreter } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * Thread.setPriority / getPriority 的规范语义。
 *
 * 调度器不按优先级抢占，但优先级仍是 Java 可见状态：setPriority 越界抛
 * IllegalArgumentException，合法值必须被 getPriority 与 toString 读回。
 */
function harness() {
  const runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const thread = runtime.allocateObject("java/lang/Thread");
  interpreter.invokeVirtual(thread, "<init>", "()V");
  const call = (name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(thread, name, descriptor, args);
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  return { runtime, interpreter, thread, call, errorClass };
}

describe("CLDC Thread 优先级", () => {
  it("默认优先级为 5，合法 setPriority 可读回并反映在 toString", () => {
    const h = harness();
    expect(h.call("getPriority", "()I")).toBe(5);
    h.call("setPriority", "(I)V", [9]);
    expect(h.call("getPriority", "()I")).toBe(9);
    expect(h.runtime.stringAt(h.call("toString", "()Ljava/lang/String;")!)).toContain(",9,");
    h.call("setPriority", "(I)V", [1]);
    expect(h.call("getPriority", "()I")).toBe(1);
    h.call("setPriority", "(I)V", [10]);
    expect(h.call("getPriority", "()I")).toBe(10);
  });

  it("越界优先级抛 IllegalArgumentException 且不改变当前值", () => {
    const h = harness();
    h.call("setPriority", "(I)V", [7]);
    for (const value of [0, -1, 11]) {
      expect(h.errorClass(() => h.call("setPriority", "(I)V", [value])), `priority=${value}`).toBe(
        "java/lang/IllegalArgumentException",
      );
    }
    expect(h.call("getPriority", "()I")).toBe(7);
  });
});
