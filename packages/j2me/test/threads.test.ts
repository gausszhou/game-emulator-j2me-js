import { describe, expect, it } from "vitest";
import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { buildClassWithMethods } from "./helpers/classfile.ts";

describe("协作调度（Thread.start）", () => {
  it("start 后 run 在 runSlice 中执行", () => {
    const testThread = buildClassWithMethods({
      name: "TestThread",
      superClass: "java/lang/Thread",
      fields: [{ name: "flag", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef }) => [
            0x04,
            0xb3, 0x00, fieldRef("flag", "I"),
            0xb1,
          ],
        },
      ],
    });

    const main = buildClassWithMethods({
      name: "Main",
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("TestThread"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = new Runtime();
    runtime.defineClass(ClassFile.parse(testThread.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    const flagKey = runtime.staticKey("TestThread", "flag", "I");

    interpreter.invokeStatic("Main", "go", "()V");
    expect(runtime.getStatic(flagKey)).toBe(0);
    expect(interpreter.threadCount).toBe(1);

    interpreter.runSlice(1000);
    expect(runtime.getStatic(flagKey)).toBe(1);
    expect(interpreter.threadCount).toBe(2);
    expect(interpreter.callDepth).toBe(0);
  });
});
