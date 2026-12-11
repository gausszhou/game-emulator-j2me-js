import { describe, expect, it } from "vitest";
import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { buildClassWithMethods, type BuiltClass } from "./helpers/classfile.ts";

function load(built: BuiltClass): Interpreter {
  const runtime = new Runtime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("Interpreter（整数子集）", () => {
  it("执行常量与整数算术", () => {
    const built = buildClassWithMethods({
      methods: [
        { name: "run", descriptor: "()I", code: () => [0x04, 0x05, 0x60, 0xac] },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(3);
    expect(interpreter.callDepth).toBe(0);
  });

  it("invokestatic 通过显式帧调用另一个方法", () => {
    const built = buildClassWithMethods({
      methodRefs: [{ name: "add", descriptor: "(II)I" }],
      methods: [
        {
          name: "add",
          descriptor: "(II)I",
          maxStack: 2,
          maxLocals: 2,
          code: () => [0x1a, 0x1b, 0x60, 0xac],
        },
        {
          name: "run",
          descriptor: "()I",
          code: ({ methodRef }) => [
            0x04, 0x05, 0xb8, 0x00, methodRef("add", "(II)I"), 0xac,
          ],
        },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(3);
  });

  it("分支、iinc 与 goto：1 加到 10", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 2,
          code: () => [
            0x03, 0x3b, // iconst_0; istore_0  sum = 0
            0x04, 0x3c, // iconst_1; istore_1  i = 1
            0x1b, // iload_1
            0x10, 0x0a, // bipush 10
            0xa3, 0x00, 0x0d, // if_icmpgt +13 → 20
            0x1a, 0x1b, 0x60, 0x3b, // sum += i
            0x84, 0x01, 0x01, // iinc 1, 1
            0xa7, 0xff, 0xf3, // goto -13 → 4
            0x1a, 0xac, // iload_0; ireturn
          ],
        },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(55);
  });

  it("除零报错并带方法上下文", () => {
    const built = buildClassWithMethods({
      methods: [
        { name: "run", descriptor: "()I", code: () => [0x04, 0x03, 0x6c, 0xac] },
      ],
    });
    expect(() => load(built).invokeStatic("TestClass", "run", "()I")).toThrow(
      /除数为 0/,
    );
  });

  it("不支持的操作码给出方法名与 pc", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()V",
          code: () => [0xbb, 0x00, 0x00, 0xb1], // new #0
        },
      ],
    });
    expect(() => load(built).invokeStatic("TestClass", "run", "()V")).toThrow(
      /不支持的操作码 0xbb.*TestClass\.run/,
    );
  });
});
