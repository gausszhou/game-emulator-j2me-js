import { expect, it } from "vitest";
import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 同步回调步数上限不能误伤真实游戏的长计算。
 *
 * 狂野飙车 4 的加载界面会在一次 `paint` 里逐像素批量生成 154 张精灵图，
 * 约 2200 万条字节码；旧上限 8M 会把这种正常渲染判成死循环并直接关掉应用。
 * 这里用纯循环构造一段超过 8M、低于新上限的同步调用，确认它能完整跑完。
 */
it("同步回调可以执行超过旧 8M 上限的合法长任务", () => {
  const runtime = new Runtime([]);
  const objectClass = ClassFile.parse(
    buildClassWithMethods({ name: "java/lang/Object", methods: [] }).bytes,
  );
  (objectClass as unknown as { superName: string }).superName = "";
  runtime.defineClass(objectClass);

  const cls = buildClassWithMethods({
    name: "LongSync",
    methods: [
      {
        name: "run",
        descriptor: "()V",
        access: 0x0009, // public static
        maxStack: 1,
        maxLocals: 1,
        code: ({ intConstant }) => {
          const count = 900_000;
          const countIndex = intConstant(count);
          return [
            0x13, (countIndex >>> 8) & 0xff, countIndex & 0xff, // ldc_w count
            0x3b, // istore_0
            // loop @ 4:
            0x1a, // iload_0
            0x9e, 0x00, 0x12, // ifle end(23)
            0x84, 0x00, 0xff, // iinc 0, -1
            ...new Array<number>(9).fill(0x00), // 9 × nop
            0xa7, 0xff, 0xf0, // goto loop(4)
            0xb1, // return
          ];
        },
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(cls.bytes));

  const interpreter = new Interpreter(runtime);
  expect(() => interpreter.invokeStatic("LongSync", "run", "()V")).not.toThrow();
  expect(interpreter.totalInstructions).toBeGreaterThan(8_000_000);
  expect(interpreter.totalInstructions).toBeLessThan(64_000_000);
});
