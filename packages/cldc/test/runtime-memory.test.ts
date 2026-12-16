import { Interpreter } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/index.ts";

/**
 * CLDC 1.1 `Runtime`：`getRuntime()` 返回单例；内存查询是 long 且满足
 * freeMemory >= 0、totalMemory > 0、maxMemory >= totalMemory。
 */
function harness() {
  const runtime = createRuntime();
  const interpreter = new Interpreter(runtime);
  const callStatic = (name: string, descriptor: string) =>
    interpreter.invokeStatic("java/lang/Runtime", name, descriptor);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  return { runtime, interpreter, callStatic, call };
}

describe("CLDC Runtime", () => {
  it("getRuntime 每次返回同一个单例", () => {
    const h = harness();
    const first = h.callStatic("getRuntime", "()Ljava/lang/Runtime;");
    const second = h.callStatic("getRuntime", "()Ljava/lang/Runtime;");
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  });

  it("freeMemory / totalMemory / maxMemory 返回非负且相互自洽的 long", () => {
    const h = harness();
    const instance = h.callStatic("getRuntime", "()Ljava/lang/Runtime;")!;
    const free = h.call(instance, "freeMemory", "()J")!;
    const total = h.call(instance, "totalMemory", "()J")!;
    const max = h.call(instance, "maxMemory", "()J")!;
    expect(free).toBeGreaterThanOrEqual(0);
    expect(total).toBeGreaterThan(0);
    expect(free).toBeLessThanOrEqual(total);
    expect(max).toBeGreaterThanOrEqual(total);
  });

  it("gc / exit 可调用且不抛异常", () => {
    const h = harness();
    const instance = h.callStatic("getRuntime", "()Ljava/lang/Runtime;")!;
    expect(() => h.call(instance, "gc", "()V")).not.toThrow();
    expect(() => h.call(instance, "exit", "(I)V", [0])).not.toThrow();
  });
});
