import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * Java 1.3 / 1.4 时代字节码里常见的隐式约定。
 *
 * 这类细节不在 opcode 表里，但真实老游戏会直接用：
 * - 数组的 `clone()` 由 JVM 隐式提供，字节码是 `invokevirtual [I.clone`；
 * - `invokespecial` 要遵守 `ACC_SUPER`：引用父类方法的查找从直接父类开始。
 */
function defineObject(runtime: Runtime): void {
  const built = buildClassWithMethods({ name: "java/lang/Object", methods: [] });
  const objectClass = ClassFile.parse(built.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);
}

function define(runtime: Runtime, built: ReturnType<typeof buildClassWithMethods>): void {
  runtime.defineClass(ClassFile.parse(built.bytes));
}

it("数组 clone() 返回元素相同的新数组", () => {
  const runtime = new Runtime([]);
  defineObject(runtime);
  define(
    runtime,
    buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "([I)[I",
          maxStack: 2,
          maxLocals: 1,
          code: (context) => [
            0x2a, // aload_0
            0xb6,
            ...u2(context.methodRefTo("[I", "clone", "()Ljava/lang/Object;")),
            0xc0,
            ...u2(context.classIndex("[I")),
            0xb0, // areturn
          ],
        },
      ],
    }),
  );

  const source = runtime.allocateArray("I", 3);
  runtime.arrayAt(source).values.splice(0, 3, 1, 2, 3);
  const interpreter = new Interpreter(runtime);
  const copy = interpreter.invokeStatic("TestClass", "run", "([I)[I", [source]) as number;

  expect(copy).not.toBe(source);
  expect(runtime.arrayAt(copy).values).toEqual([1, 2, 3]);
  runtime.arrayAt(source).values[1] = 99;
  expect(runtime.arrayAt(copy).values).toEqual([1, 2, 3]);
});

it("invokespecial 指向间接父类时从直接父类开始查找（ACC_SUPER）", () => {
  const runtime = new Runtime([]);
  defineObject(runtime);
  define(
    runtime,
    buildClassWithMethods({
      name: "A",
      methods: [
        {
          name: "foo",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x04, 0xac], // iconst_1; ireturn
        },
      ],
    }),
  );
  define(
    runtime,
    buildClassWithMethods({
      name: "B",
      superClass: "A",
      methods: [
        {
          name: "foo",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x05, 0xac], // iconst_2; ireturn
        },
      ],
    }),
  );
  define(
    runtime,
    buildClassWithMethods({
      name: "C",
      superClass: "B",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: (context) => [
            0x2a, // aload_0
            0xb7, // invokespecial A.foo（引用的是间接父类）
            ...u2(context.methodRefTo("A", "foo", "()I")),
            0xac, // ireturn
          ],
        },
      ],
    }),
  );

  const instance = runtime.allocateObject("C");
  const interpreter = new Interpreter(runtime);
  expect(interpreter.invokeVirtual(instance, "run", "()I")).toBe(2);
});

function u2(value: number): [number, number] {
  return [(value >>> 8) & 0xff, value & 0xff];
}
