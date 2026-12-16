import { describe, expect, it } from "vitest";
import { ClassFile, Interpreter, createRuntime } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

/**
 * 与 nano_j2me 兼容矩阵里的异常条目对齐的 JVM 级错误语义：
 * 缺失成员、静态/实例分派冲突和无限递归都必须是 MIDlet 能 catch 的 Java Error。
 */
function runClass(build: ReturnType<typeof buildClassWithMethods>, method = "run"): number | undefined {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(build.bytes));
  const interpreter = new Interpreter(runtime);
  return interpreter.invokeStatic("TestClass", method, "()I");
}

describe("JVM 错误走 Java 异常表", () => {
  it("调用不存在的方法抛 NoSuchMethodError，可被 catch 后降级", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/lang/Math", "noSuchMethod", "()I"),
            0x57, // pop
            0x03, // iconst_0
            0xac, // ireturn
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            { startPc: 0, endPc: 3, handlerPc: 6, catchType: "java/lang/NoSuchMethodError" },
          ],
        },
      ],
    });
    expect(runClass(built)).toBe(1);
  });

  it("invokestatic 调用实例方法抛 IncompatibleClassChangeError，可被 catch", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "foo",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x03, 0xac],
        },
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("TestClass", "foo", "()I"),
            0x57,
            0x03,
            0xac,
            0x57,
            0x04,
            0xac,
          ],
          exceptions: [
            {
              startPc: 0,
              endPc: 3,
              handlerPc: 6,
              catchType: "java/lang/IncompatibleClassChangeError",
            },
          ],
        },
      ],
    });
    expect(runClass(built)).toBe(1);
  });

  it("字节码引用不存在的类抛可 catch 的 NoClassDefFoundError", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ classIndex }) => [
            0xbb, 0x00, classIndex("missing/NoSuchClass"),
            0x57, // pop
            0x03, // iconst_0
            0xac, // ireturn
            0x57, // handler: pop exception
            0x04, // iconst_1
            0xac, // ireturn
          ],
          exceptions: [
            { startPc: 0, endPc: 3, handlerPc: 6, catchType: "java/lang/NoClassDefFoundError" },
          ],
        },
      ],
    });
    expect(runClass(built)).toBe(1);
  });

  it("无限递归达到深度上限后抛可 catch 的 StackOverflowError", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "recurse",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("TestClass", "recurse", "()I"),
            0xac, // ireturn
            0x57, // handler: pop exception
            0x10, 0x07, // bipush 7
            0xac, // ireturn
          ],
          exceptions: [
            { startPc: 0, endPc: 3, handlerPc: 4, catchType: "java/lang/StackOverflowError" },
          ],
        },
      ],
    });
    expect(runClass(built, "recurse")).toBe(7);
  });
});
