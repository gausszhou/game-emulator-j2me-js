import { describe, expect, it } from "vitest";
import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 解释器批处理主循环的边界回归：
 *
 * 1. `step(budget)` 在一个方法中间停下时，局部 pc 必须已经写回 Frame，
 *    下一次 `step` 从正确位置继续；
 * 2. 非首条指令抛出 MissingClassError 时，帧 pc 仍指向当前指令，
 *    异常表能正确命中调用方处理器。
 */
describe("Interpreter 批处理主循环", () => {
  it("step 在方法中途停下并从正确 pc 继续", () => {
    const runtime = new Runtime([]);
    const built = buildClassWithMethods({
      name: "StepClass",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          // 5 × nop + iconst_1 + ireturn
          code: () => [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0xac],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    const handle = runtime.allocateObject("StepClass");
    interpreter.beginVirtual(handle, "run", "()I");

    expect(interpreter.step(3)).toBe(3);
    expect(interpreter.callDepth).toBe(1);
    expect(interpreter.step()).toBe(4);
    expect(interpreter.callDepth).toBe(0);
  });

  it("非首条指令的 MissingClassError 在正确 pc 被 catch", () => {
    const runtime = new Runtime([]);
    const built = buildClassWithMethods({
      name: "BatchClass",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          access: 0x0009, // public static
          maxStack: 2,
          maxLocals: 1,
          code: ({ classIndex }) => [
            0x00, 0x00, // nop; nop -> new 位于 pc=2
            0xbb, 0x00, classIndex("missing/NoSuchClass"),
            0x57, // pop
            0x03, // iconst_0
            0xac, // ireturn
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            { startPc: 2, endPc: 5, handlerPc: 8, catchType: "java/lang/NoClassDefFoundError" },
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("BatchClass", "run", "()I")).toBe(1);
  });
});
