import { describe, expect, it } from "vitest";
import { ClassFile, Interpreter, createRuntime } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

/**
 * 解释器调度（Thread.sleep）必须读运行时注入的时钟，而不是直接读 Date.now。
 * 宿主据此注入倍速时钟实现 2× 游戏速度。
 */
describe("解释器使用运行时时钟", () => {
  function buildSleepingThread() {
    const sleeper = buildClassWithMethods({
      name: "Sleeper",
      superClass: "java/lang/Thread",
      fields: [{ name: "done", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef, methodRefTo }) => [
            0x10, 0x32, // bipush 50
            0x85, // i2l
            0xb8, 0x00, methodRefTo("java/lang/Thread", "sleep", "(J)V"),
            0x04,
            0xb3, 0x00, fieldRef("done", "I"),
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
            0xbb, 0x00, classIndex("Sleeper"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Thread", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
      ],
    });
    return { sleeper, main };
  }

  it("注入的时钟推进前线程保持睡眠，推进到醒来后才继续", () => {
    const runtime = createRuntime();
    let now = 1_000;
    runtime.setClock(() => now);
    const { sleeper, main } = buildSleepingThread();
    runtime.defineClass(ClassFile.parse(sleeper.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    const interpreter = new Interpreter(runtime);
    const doneKey = runtime.staticKey("Sleeper", "done", "I");

    interpreter.invokeStatic("Main", "go", "()V");
    interpreter.runSlice(1_000);
    expect(runtime.getStatic(doneKey)).toBe(0);

    now = 1_049;
    interpreter.runSlice(1_000);
    expect(runtime.getStatic(doneKey)).toBe(0);

    now = 1_050;
    interpreter.runSlice(1_000);
    expect(runtime.getStatic(doneKey)).toBe(1);
  });
});
