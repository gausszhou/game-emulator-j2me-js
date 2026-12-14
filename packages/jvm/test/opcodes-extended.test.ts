import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 扩展指令：`wide`、`goto_w`、`monitorenter` / `monitorexit`。
 *
 * 这三个（加上 `invokedynamic`，J2ME 用不到）是原先解释器里没有实现的指令，
 * 走到就抛「不支持的操作码」。三款彩虹城堡都没用到，但 `synchronized`
 * 在别的 J2ME 游戏里很常见，`wide` / `goto_w` 则会出现在大型方法里。
 *
 * 对照参考实现的选择：`monitorenter` 采用「可重入 + 争用时让出时间片」，
 * 与 node-jvm 里 `$lock$` + `SCHEDULER.yield()` 的思路一致；CLDC 没有
 * `Object.wait/notify`，不需要等待队列。
 */
function run(built: ReturnType<typeof buildClassWithMethods>, className = "TestClass") {
  const runtime = new Runtime([]);
  runtime.defineClass(ClassFile.parse(built.bytes));
  const interpreter = new Interpreter(runtime);
  return { runtime, interpreter, className };
}

it("wide 读取下标 > 255 的局部变量", () => {
  // 局部变量 260：先 istore 到 260（用 wide），再 wide iload 读回来返回。
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 262,
        code: () => [
          0x11, 0x00, 0x2a, // sipush 42
          0xc4, 0x36, 0x01, 0x04, // wide istore 260
          0xc4, 0x15, 0x01, 0x04, // wide iload 260
          0xac, // ireturn
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(42);
});

it("wide iinc 使用 16 位增量", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 260,
        code: () => [
          0xc4, 0x84, 0x01, 0x02, 0x01, 0x00, // wide iinc 258, +256
          0xc4, 0x15, 0x01, 0x02, // wide iload 258
          0xac,
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(256);
});

it("goto_w 用 32 位偏移跳转", () => {
  // goto_w 跳过 iconst_1 / ireturn，落到 iconst_7 / ireturn
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        // goto_w 的偏移相对**操作码所在的 pc**（不是 pc+5），此处 +9 落到 iconst_3
        code: () => [
          0xc8, 0x00, 0x00, 0x00, 0x09, // pc0: goto_w → pc9
          0x04, // pc5: iconst_1
          0xac, // pc6: ireturn
          0x05, // pc7: iconst_2
          0xac, // pc8: ireturn
          0x06, // pc9: iconst_3
          0xac, // pc10: ireturn
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(3);
});

it("monitorenter/monitorexit 可重入，退出后释放", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 2,
        maxLocals: 2,
        // 裸 Runtime 没有 java/lang/Object，用 int 数组当监视器对象（数组也是对象）
        code: () => [
          0x04, // iconst_1
          0xbc, 0x0a, // newarray int
          0x59, // dup
          0xc2, // monitorenter（第一次）
          0x59, // dup
          0xc2, // monitorenter（重入）
          0x59, // dup
          0xc3, // monitorexit（内层）
          0xc3, // monitorexit（外层）
          0x04, // iconst_1
          0xac, // ireturn
        ],
      },
    ],
    methodRefs: [{ className: "java/lang/Object", name: "<init>", descriptor: "()V" }],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
});

it("monitorexit 未持有时抛 IllegalMonitorStateException", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: () => [
          0x04,
          0xbc, 0x0a, // newarray int
          0xc3, // 没有 monitorenter 就 exit
          0xb1, // return
        ],
      },
    ],
    methodRefs: [{ className: "java/lang/Object", name: "<init>", descriptor: "()V" }],
  });
  const { interpreter } = run(built);
  expect(() => interpreter.invokeStatic("TestClass", "run", "()V")).toThrow();
});
