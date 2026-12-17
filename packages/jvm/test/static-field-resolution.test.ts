import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * JVMS 字段解析：通过子类名引用继承自父类的静态字段时，必须解析到声明类。
 *
 * 旧实现把常量池里的 Fieldref 类名直接当字段键：`getstatic Sub.SHARED`
 * 与父类 `<clinit>` 写入的 `Super.SHARED` 落在两个槽位，读出来恒为 0；
 * 而且只会初始化 Sub，不触达父类 `<clinit>`。
 */
describe("静态字段解析与继承初始化", () => {
  function setup() {
    const runtime = new Runtime([]);
    const superBuilt = buildClassWithMethods({
      name: "Super",
      fields: [{ name: "shared", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<clinit>",
          access: 0x0008,
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 0,
          code: ({ fieldRef }) => [
            0x10, 0x07, // bipush 7
            0xb3, 0x00, fieldRef("shared", "I"),
            0xb1,
          ],
        },
      ],
    });
    const subBuilt = buildClassWithMethods({
      name: "Sub",
      superClass: "Super",
      methods: [
        {
          name: "read",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ fieldRefTo }) => [
            0xb2, 0x00, fieldRefTo("Sub", "shared", "I"),
            0xac,
          ],
        },
        {
          name: "write",
          descriptor: "(I)V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRefTo }) => [
            0x1a,
            0xb3, 0x00, fieldRefTo("Sub", "shared", "I"),
            0xb1,
          ],
        },
      ],
    });
    const superClass = ClassFile.parse(superBuilt.bytes);
    runtime.defineClass(superClass);
    runtime.defineClass(ClassFile.parse(subBuilt.bytes));
    return { runtime, interpreter: new Interpreter(runtime) };
  }

  it("getstatic 子类引用的父类静态字段会触发父类 <clinit> 并读到正确值", () => {
    const { interpreter, runtime } = setup();
    expect(interpreter.invokeStatic("Sub", "read", "()I")).toBe(7);
    expect(runtime.getStatic(runtime.staticKey("Super", "shared", "I"))).toBe(7);
  });

  it("putstatic 子类引用的父类静态字段写到同一个声明类槽位", () => {
    const { interpreter, runtime } = setup();
    expect(interpreter.invokeStatic("Sub", "read", "()I")).toBe(7);
    interpreter.invokeStatic("Sub", "write", "(I)V", [11]);
    expect(runtime.getStatic(runtime.staticKey("Super", "shared", "I"))).toBe(11);
    expect(interpreter.invokeStatic("Sub", "read", "()I")).toBe(11);
  });
});
