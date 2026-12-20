import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 老 javac 生成的 `jsr` / `jsr_w` / `ret` / `wide ret`。
 *
 * CLDC preverify 会把 finally / synchronized 的子程序内联掉，但线上仍有未
 * 预验证或保留子程序的 JAR（`Cls_cd.<init>` 就在 finally 里用了 `jsr`）。
 * 这里覆盖基本返回、嵌套子程序、宽指令以及异常处理器里调用子程序的路径。
 */
function run(built: ReturnType<typeof buildClassWithMethods>) {
  const runtime = new Runtime([]);
  runtime.defineClass(ClassFile.parse(built.bytes));
  const interpreter = new Interpreter(runtime);
  return { runtime, interpreter };
}

it("jsr 压入返回地址，ret 回到调用点", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 2,
        code: () => [
          0xa8, 0x00, 0x06, // pc0: jsr → pc6，返回地址 pc3
          0x1b, // pc3: iload_1
          0xac, // pc4: ireturn
          0x00, // pc5: nop
          0x4b, // pc6: astore_0（保存返回地址）
          0x10, 0x07, // pc7: bipush 7
          0x3c, // pc9: istore_1
          0xa9, 0x00, // pc10: ret 0
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(7);
});

it("嵌套子程序各自用不同的局部变量保存返回地址", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 3,
        code: () => [
          0xa8, 0x00, 0x07, // pc0: jsr → pc7
          0x1c, // pc3: iload_2
          0xac, // pc4: ireturn
          0x00, // pc5: nop
          0x00, // pc6: nop
          0x4b, // pc7: astore_0（外层返回地址）
          0xa8, 0x00, 0x07, // pc8: jsr → pc15
          0xa9, 0x00, // pc11: ret 0
          0x00, 0x00, 0x00, // pc12–14: nop
          0x4c, // pc15: astore_1（内层返回地址）
          0x10, 0x09, // pc16: bipush 9
          0x3d, // pc18: istore_2
          0xa9, 0x01, // pc19: ret 1
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(9);
});

it("jsr_w 与 wide ret 走 32 位偏移和宽局部变量下标", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 2,
        code: () => [
          0xc9, 0x00, 0x00, 0x00, 0x0a, // pc0: jsr_w → pc10，返回地址 pc5
          0x1b, // pc5: iload_1
          0xac, // pc6: ireturn
          0x00, 0x00, 0x00, // pc7–9: nop
          0x4b, // pc10: astore_0
          0x10, 0x08, // pc11: bipush 8
          0x3c, // pc13: istore_1
          0xc4, 0xa9, 0x00, 0x00, // pc14: wide ret 0
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(8);
});

it("异常处理器里的 finally 子程序仍能 ret 回处理器继续执行", () => {
  const runtime = new Runtime([]);
  const object = buildClassWithMethods({ name: "java/lang/Object", methods: [] });
  const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);
  runtime.defineClass(
    ClassFile.parse(
      buildClassWithMethods({
        name: "TestException",
        superClass: "java/lang/Object",
        methods: [
          {
            name: "<init>",
            descriptor: "()V",
            maxStack: 1,
            maxLocals: 1,
            code: () => [0xb1],
          },
        ],
      }).bytes,
    ),
  );

  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 2,
        maxLocals: 3,
        code: (context) => [
          0xbb, ...u2(context.classIndex("TestException")), // pc0: new
          0x59, // pc3: dup
          0xb7, ...u2(context.methodRefTo("TestException", "<init>", "()V")), // pc4: invokespecial
          0xbf, // pc7: athrow
          0x03, // pc8: iconst_0（正常路径不会到达）
          0xac, // pc9: ireturn
          0x3a, 0x00, // pc10: handler: astore_0（保存异常）
          0xa8, 0x00, 0x06, // pc12: jsr → pc18，返回地址 pc15
          0x1b, // pc15: iload_1
          0xac, // pc16: ireturn
          0x00, // pc17: nop
          0x3a, 0x02, // pc18: astore_2（保存子程序返回地址）
          0x10, 0x2a, // pc20: bipush 42
          0x3c, // pc22: istore_1
          0xa9, 0x02, // pc23: ret 2
        ],
        exceptions: [
          {
            startPc: 0,
            endPc: 8,
            handlerPc: 10,
            catchType: "TestException",
          },
        ],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(built.bytes));
  const interpreter = new Interpreter(runtime);
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(42);
});

it("ret 读到越界地址时给出可读错误", () => {
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: () => [
          0x11, 0x03, 0xe7, // sipush 999
          0x3b, // istore_0
          0xa9, 0x00, // ret 0
        ],
      },
    ],
  });
  const { interpreter } = run(built);
  expect(() => interpreter.invokeStatic("TestClass", "run", "()I")).toThrow(
    /ret 返回地址非法：999/,
  );
});

function u2(value: number): [number, number] {
  return [(value >>> 8) & 0xff, value & 0xff];
}
