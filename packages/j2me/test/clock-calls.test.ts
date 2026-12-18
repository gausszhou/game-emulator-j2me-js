import { afterEach, describe, expect, it, vi } from "vitest";
import { ClassFile, Interpreter, createRuntime } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

/**
 * 调度切片不能在每条字节码上都读一次系统时钟。
 *
 * 旧实现里 `runSliceInner` 每执行一条指令就调用 `Date.now()` 检查线程是否
 * 睡着；时钟调用在部分运行环境里是微秒级系统调用，会把解释器拖慢数十倍，
 * 动作游戏（例如《狂野飙车》的 Java 主循环）因此掉帧、加载极慢。
 * 只有线程确实处于 sleepUntil 状态时才需要看钟。
 */
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runSlice 的时钟读取次数", () => {
  it("纯字节码循环不逐条指令调用 Date.now", () => {
    const runtime = createRuntime();
    const count = 5_000;
    const spin = buildClassWithMethods({
      name: "Spin",
      methods: [
        {
          name: "spin",
          descriptor: "()V",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 2,
          code: ({ intConstant }) => {
            const countIndex = intConstant(count);
            return [
              0x13, (countIndex >>> 8) & 0xff, countIndex & 0xff, // ldc_w count
              0x3c, // istore_1
              0x1b, // iload_1
              0x9e, 0x00, 0x09, // ifle 14
              0x84, 0x01, 0xff, // iinc 1, -1
              0xa7, 0xff, 0xf9, // goto 4
              0xb1, // return
            ];
          },
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(spin.bytes));
    const interpreter = new Interpreter(runtime);
    const handle = runtime.allocateObject("Spin");
    interpreter.beginVirtual(handle, "spin", "()V");

    const nowSpy = vi.spyOn(Date, "now");
    const executed = interpreter.runSlice(5_000);
    expect(executed).toBe(5_000);
    expect(interpreter.callDepth).toBeGreaterThan(0);
    // 一个切片只应有常数次（定时任务 + 调度器判断）时钟读取，而不是 5000 次。
    expect(nowSpy.mock.calls.length).toBeLessThan(20);
    interpreter.runSlice(50_000);
    expect(interpreter.callDepth).toBe(0);
  });
});
