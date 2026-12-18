import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 切片让出中止（yieldAbort）只应影响当前 `runSlice`。
 *
 * 国产 J2ME 游戏常用 `repaint(); serviceRepaints();` 写忙等循环；
 * `noteYield()` 在单次切片里数到上限后会中止切片、把控制权还给宿主。
 * 如果这个中止标志泄漏到切片之后，宿主接下来的 `paint` / 按键回调走
 * `invokeNested` 时会一条指令都不执行，却把帧留在游戏线程栈上，下一拍
 * 再被 `runSlice` 从中间执行——画面只画一半，表现为闪屏。
 */
describe("runSlice 的让出中止不泄漏到切片之后", () => {
  function setup() {
    const runtime = new Runtime([]);
    const object = buildClassWithMethods({
      name: "java/lang/Object",
      methods: [
        {
          name: "<init>",
          access: 0x0001,
          descriptor: "()V",
          maxStack: 0,
          maxLocals: 1,
          code: () => [0xb1],
        },
      ],
    });
    const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
    objectClass.superName = "";
    runtime.defineClass(objectClass as never);

    const yieldRef = "YieldLoop.yield";
    const built = buildClassWithMethods({
      name: "YieldLoop",
      fields: [{ name: "marks", descriptor: "I" }],
      methods: [
        {
          name: "<init>",
          access: 0x0001,
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "yield",
          descriptor: "()V",
          access: 0x0101, // public native
          maxStack: 0,
          maxLocals: 1,
          code: () => [0xb1],
        },
        {
          name: "run",
          access: 0x0001,
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => {
            const ref = methodRefTo("YieldLoop", "yield", "()V");
            const code: number[] = [];
            for (let i = 0; i < 4; i += 1) code.push(0x2a, 0xb6, ref >>> 8, ref & 0xff);
            code.push(0xb1);
            return code;
          },
        },
        {
          name: "mark",
          access: 0x0001,
          descriptor: "()V",
          maxStack: 3,
          maxLocals: 1,
          code: ({ fieldRef }) => {
            const get = fieldRef("marks", "I");
            const put = fieldRef("marks", "I");
            return [
              0x2a, 0x59, 0xb4, get >>> 8, get & 0xff,
              0x04, 0x60, 0xb5, put >>> 8, put & 0xff, 0xb1,
            ];
          },
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(built.bytes));

    const interpreter = new Interpreter(runtime);
    runtime.registerNative(yieldRef.split(".")[0]!, "yield", "()V", () => {
      interpreter.noteYield();
      return undefined;
    });
    const handle = runtime.allocateObject("YieldLoop");
    interpreter.invokeVirtual(handle, "<init>", "()V");
    interpreter.beginVirtual(handle, "run", "()V");
    return { runtime, interpreter, handle };
  }

  it("切片因忙等让出后，invokeNested 仍立即执行且不残留帧", () => {
    const { runtime, interpreter, handle } = setup();

    interpreter.runSlice(10_000);
    const depthAfterSlice = interpreter.callDepth;
    expect(depthAfterSlice).toBeGreaterThan(0);
    expect(interpreter.lastSliceYielded).toBe(true);

    interpreter.invokeNested(handle, "mark", "()V");
    expect(runtime.getField(handle, "marks:I")).toBe(1);
    expect(interpreter.callDepth).toBe(depthAfterSlice);

    // 下一拍正常从上次中断处继续，执行完剩余指令后线程帧清空。
    interpreter.runSlice(10_000);
    expect(interpreter.callDepth).toBe(0);
    expect(interpreter.lastSliceYielded).toBe(false);
  });
});
