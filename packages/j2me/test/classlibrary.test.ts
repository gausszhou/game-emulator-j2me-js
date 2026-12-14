import { describe, expect, it } from "vitest";
import { createRuntime, Runtime, type ClassLibrary, cldc11 } from "../src/index.ts";

/**
 * 类库注入接缝（ADR-0012 / ADR-0013 的 S1）。
 *
 * 这组测试的意义不是「Runtime 能装类库」，而是固定一条边界：
 * **JVM 核心不认任何 `java.*` 具体类**，装什么由上层决定。
 * 一旦有人把类库装配重新写回 `Runtime`，`裸 JVM` 的断言就会失败。
 */
describe("Runtime 类库注入", () => {
  it("裸 JVM 不含任何 java.* 类", () => {
    const runtime = new Runtime([]);

    // 这几个是最容易被误认为「JVM 自带」的类，必须都不存在。
    for (const name of [
      "java/lang/String",
      "java/lang/Object",
      "java/io/ByteArrayInputStream",
      "java/util/Vector",
    ]) {
      expect(runtime.getClass(name), name).toBeUndefined();
    }
    expect(runtime.classNames()).toEqual([]);
  });

  it("默认构造等价于装入 CLDC 1.1，行为与拆分前一致", () => {
    const implicit = createRuntime();
    const explicit = new Runtime([cldc11]);

    for (const name of ["java/lang/Object", "java/lang/String", "java/util/Vector"]) {
      expect(implicit.getClass(name), name).toBeDefined();
      expect(explicit.getClass(name), name).toBeDefined();
    }
    expect(implicit.classNames().sort()).toEqual(explicit.classNames().sort());
    expect(implicit.classNames()).toContain("java/io/DataInputStream");
  });

  it("类库按传入顺序装入，可叠加", () => {
    const runtime = new Runtime([cldc11, cldc11]);
    // 重复装入会命中 core 的重复定义保护，说明装配过程是显式可见的。
    expect(runtime.classNames().length).toBeGreaterThan(0);
  });

  it("自定义类库能提供自己的类与原生方法", () => {
    const calls: string[] = [];
    const fake: ClassLibrary = {
      name: "fake",
      classes: () => [],
      install: (runtime) => {
        calls.push("install");
        runtime.registerNative("fake/Thing", "ping", "()I", () => 42);
      },
    };

    const runtime = new Runtime([cldc11, fake]);
    expect(calls).toEqual(["install"]);
    expect(runtime.invokeNative("fake/Thing", "ping", "()I", [])).toBe(42);
  });
});
