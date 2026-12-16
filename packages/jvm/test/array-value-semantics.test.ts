import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 数组与类型转换的 JVM 语义。
 *
 * 旧实现有几处「JS 行为直接漏进虚拟机」的问题：
 * - `checkcast` 失败抛宿主 Error，MIDlet 的 `catch (ClassCastException)` 接不住；
 * - `multianewarray` 负数长度抛宿主 Error，而不是 `NegativeArraySizeException`；
 * - `aastore` 不检查数组元素类型，`Object[]`/`String[]` 可以塞进任意对象；
 * - `byte[]` / `char[]` / `short[]` / `boolean[]` 不按 Java 规则截断与扩展；
 * - `iushr` 返回无符号 32 位值，后续有符号比较与存储都会看到正数。
 */
function defineBaseTypes(runtime: Runtime): void {
  const object = buildClassWithMethods({ name: "java/lang/Object", methods: [] });
  const objectClass = ClassFile.parse(object.bytes) as unknown as { superName: string };
  objectClass.superName = "";
  runtime.defineClass(objectClass as never);

  const definitions = [
    ["java/lang/Throwable", "java/lang/Object"],
    ["java/lang/Exception", "java/lang/Throwable"],
    ["java/lang/RuntimeException", "java/lang/Exception"],
    ["java/lang/ClassCastException", "java/lang/RuntimeException"],
    ["java/lang/ArrayStoreException", "java/lang/RuntimeException"],
    ["java/lang/NegativeArraySizeException", "java/lang/RuntimeException"],
    ["java/lang/String", "java/lang/Object"],
    ["java/lang/Integer", "java/lang/Object"],
  ] as const;
  for (const [name, superClass] of definitions) {
    runtime.defineClass(
      ClassFile.parse(buildClassWithMethods({ name, superClass, methods: [] }).bytes),
    );
  }
}

function setup() {
  const runtime = new Runtime([]);
  defineBaseTypes(runtime);
  return { runtime, interpreter: new Interpreter(runtime) };
}

function define(runtime: Runtime, built: ReturnType<typeof buildClassWithMethods>): void {
  runtime.defineClass(ClassFile.parse(built.bytes));
}

describe("类型转换异常", () => {
  it("checkcast 失败抛可被 catch 的 ClassCastException", () => {
    const { runtime, interpreter } = setup();
    const built = buildClassWithMethods({
      name: "Caster",
      methods: [
        {
          name: "run",
          descriptor: "(Ljava/lang/Object;)I",
          maxStack: 2,
          maxLocals: 1,
          code: ({ classIndex }) => [
            0x2a, // aload_0
            0xc0, 0x00, classIndex("java/lang/Integer"), // checkcast Integer
            0x57, // pop
            0x03, // iconst_0
            0xac, // ireturn pc6
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            {
              startPc: 0,
              endPc: 5,
              handlerPc: 7,
              catchType: "java/lang/ClassCastException",
            },
          ],
        },
      ],
    });
    define(runtime, built);

    const string = runtime.allocateObject("java/lang/String");
    const integer = runtime.allocateObject("java/lang/Integer");
    expect(interpreter.invokeStatic("Caster", "run", "(Ljava/lang/Object;)I", [string])).toBe(1);
    expect(interpreter.invokeStatic("Caster", "run", "(Ljava/lang/Object;)I", [integer])).toBe(0);
    expect(interpreter.invokeStatic("Caster", "run", "(Ljava/lang/Object;)I", [0])).toBe(0);
  });

  it("multianewarray 负数长度抛可被 catch 的 NegativeArraySizeException", () => {
    const { runtime, interpreter } = setup();
    const built = buildClassWithMethods({
      name: "Multi",
      methods: [
        {
          name: "run",
          descriptor: "(II)I",
          maxStack: 3,
          maxLocals: 2,
          code: ({ classIndex }) => [
            0x1a, // iload_0
            0x1b, // iload_1
            0xc5, 0x00, classIndex("[[I"), 0x02, // multianewarray [[I, 2
            0x57, // pop
            0x03, // iconst_0
            0xac, // ireturn pc8
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            {
              startPc: 0,
              endPc: 7,
              handlerPc: 9,
              catchType: "java/lang/NegativeArraySizeException",
            },
          ],
        },
      ],
    });
    define(runtime, built);

    expect(interpreter.invokeStatic("Multi", "run", "(II)I", [2, 3])).toBe(0);
    expect(interpreter.invokeStatic("Multi", "run", "(II)I", [2, -1])).toBe(1);
    expect(interpreter.invokeStatic("Multi", "run", "(II)I", [-1, 3])).toBe(1);
  });

  it("aastore 拒绝不兼容类型并抛可被 catch 的 ArrayStoreException", () => {
    const { runtime, interpreter } = setup();
    const built = buildClassWithMethods({
      name: "Store",
      methods: [
        {
          name: "run",
          descriptor: "([Ljava/lang/Object;Ljava/lang/Object;)I",
          maxStack: 3,
          maxLocals: 2,
          code: () => [
            0x2a, // aload_0 array
            0x03, // iconst_0
            0x2b, // aload_1 value
            0x53, // aastore
            0x03, // iconst_0
            0xac, // ireturn pc5
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            {
              startPc: 0,
              endPc: 5,
              handlerPc: 6,
              catchType: "java/lang/ArrayStoreException",
            },
          ],
        },
      ],
    });
    define(runtime, built);

    const strings = runtime.allocateArray("Ljava/lang/String;", 2);
    const integer = runtime.allocateObject("java/lang/Integer");
    const text = runtime.allocateObject("java/lang/String");
    expect(
      interpreter.invokeStatic("Store", "run", "([Ljava/lang/Object;Ljava/lang/Object;)I", [
        strings,
        integer,
      ]),
    ).toBe(1);
    expect(
      interpreter.invokeStatic("Store", "run", "([Ljava/lang/Object;Ljava/lang/Object;)I", [
        strings,
        text,
      ]),
    ).toBe(0);
    // null 允许写入任意引用数组。
    expect(
      interpreter.invokeStatic("Store", "run", "([Ljava/lang/Object;Ljava/lang/Object;)I", [
        strings,
        0,
      ]),
    ).toBe(0);
  });
});

describe("数组值截断与扩展", () => {
  function roundTrip(atype: number, store: number, load: number) {
    const runtime = new Runtime([]);
    defineBaseTypes(runtime);
    const built = buildClassWithMethods({
      name: "ArrayProbe",
      methods: [
        {
          name: "run",
          descriptor: "(I)I",
          maxStack: 3,
          maxLocals: 2,
          code: () => [
            0x04, // iconst_1
            0xbc, atype, // newarray <atype>
            0x4c, // astore_1
            0x2b, // aload_1
            0x03, // iconst_0
            0x1a, // iload_0
            store,
            0x2b, // aload_1
            0x03, // iconst_0
            load,
            0xac, // ireturn
          ],
        },
      ],
    });
    define(runtime, built);
    const interpreter = new Interpreter(runtime);
    return (value: number) =>
      interpreter.invokeStatic("ArrayProbe", "run", "(I)I", [value]) as number;
  }

  it("byte[] 截断到 8 位并按有符号扩展", () => {
    const run = roundTrip(8, 0x54, 0x33);
    expect(run(300)).toBe(44);
    expect(run(255)).toBe(-1);
    expect(run(-129)).toBe(127);
  });

  it("char[] 截断到 16 位并按无符号扩展", () => {
    const run = roundTrip(5, 0x55, 0x34);
    expect(run(-1)).toBe(65535);
    expect(run(0x10001)).toBe(1);
  });

  it("short[] 截断到 16 位并按有符号扩展", () => {
    const run = roundTrip(9, 0x56, 0x35);
    expect(run(40000)).toBe(-25536);
    expect(run(-1)).toBe(-1);
  });

  it("boolean[] 只保留最低位", () => {
    const run = roundTrip(4, 0x54, 0x33);
    expect(run(2)).toBe(0);
    expect(run(3)).toBe(1);
    expect(run(255)).toBe(1);
  });

  it("iushr 结果保持 32 位有符号 int 表示", () => {
    const runtime = new Runtime([]);
    defineBaseTypes(runtime);
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: () => [0x02, 0x03, 0x7c, 0xac], // iconst_m1; iconst_0; iushr; ireturn
        },
      ],
    });
    define(runtime, built);
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(-1);
  });
});
