import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * JVM 级错误必须能走 Java 异常表。
 *
 * `idiv` / `lrem` 除零、`newarray` 负数长度在真机上是
 * ArithmeticException / NegativeArraySizeException，MIDlet 可以用 try/catch
 * 降级。旧实现抛宿主 Error，异常表永远不命中，表现为「游戏莫名退出」。
 */
function defineExceptionClasses(runtime: Runtime): void {
  const object = buildClassWithMethods({ name: "java/lang/Object", methods: [] });
  const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);

  const definitions = [
    ["java/lang/Throwable", "java/lang/Object"],
    ["java/lang/Exception", "java/lang/Throwable"],
    ["java/lang/RuntimeException", "java/lang/Exception"],
    ["java/lang/ArithmeticException", "java/lang/RuntimeException"],
    ["java/lang/NegativeArraySizeException", "java/lang/RuntimeException"],
  ] as const;
  for (const [name, superClass] of definitions) {
    runtime.defineClass(
      ClassFile.parse(buildClassWithMethods({ name, superClass, methods: [] }).bytes),
    );
  }
}

function runWithCatch(methodCode: readonly number[], catchType: string, endPc: number) {
  const runtime = new Runtime([]);
  defineExceptionClasses(runtime);
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor: "()I",
        maxStack: 2,
        maxLocals: 1,
        code: () => methodCode,
        exceptions: [{ startPc: 0, endPc, handlerPc: 6, catchType }],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(built.bytes));
  const interpreter = new Interpreter(runtime);
  return { runtime, interpreter };
}

it("整数除零抛 ArithmeticException 且能被 catch", () => {
  // try { 1 / 0 } catch (ArithmeticException) { return 1 } return 0
  const { interpreter } = runWithCatch(
    [
      0x04, // iconst_1
      0x03, // iconst_0
      0x6c, // idiv
      0x57, // pop
      0x03, // iconst_0
      0xac, // ireturn
      0x57, // handler: pop exception
      0x04, // iconst_1
      0xac, // ireturn
    ],
    "java/lang/ArithmeticException",
    3,
  );
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
});

it("整数取余除零抛 ArithmeticException", () => {
  const { interpreter } = runWithCatch(
    [0x04, 0x03, 0x70, 0x57, 0x03, 0xac, 0x57, 0x04, 0xac],
    "java/lang/ArithmeticException",
    3,
  );
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
});

it("long 除零同样走 ArithmeticException", () => {
  const { interpreter } = runWithCatch(
    [
      0x0a, // lconst_1
      0x09, // lconst_0
      0x6d, // ldiv
      0x58, // pop2
      0x03, // iconst_0
      0xac, // ireturn
      0x57, // handler: pop exception
      0x04, // iconst_1
      0xac, // ireturn
    ],
    "java/lang/ArithmeticException",
    3,
  );
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
});

it("负数数组长度抛 NegativeArraySizeException", () => {
  const { interpreter } = runWithCatch(
    [
      0x02, // iconst_m1
      0xbc, 0x0a, // newarray int
      0x57, // pop array
      0x03, // iconst_0
      0xac, // ireturn
      0x57, // handler: pop exception
      0x04, // iconst_1
      0xac, // ireturn
    ],
    "java/lang/NegativeArraySizeException",
    3,
  );
  expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
});
