import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("异常类（M1.4）", () => {
  it("new RuntimeException + athrow 能被 catch 住", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          exceptions: [
            { startPc: 0, endPc: 10, handlerPc: 10, catchType: "java/lang/RuntimeException" },
          ],
          code: ({ classIndex, stringConstant, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/RuntimeException"),
            0x59,
            0x12, stringConstant("boom"),
            0xb7, 0x00, methodRefTo("java/lang/RuntimeException", "<init>", "(Ljava/lang/String;)V"),
            0xbf,
            0x57,
            0x04,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("Throwable.getMessage 返回构造时的消息", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()Ljava/lang/String;",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, stringConstant, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/RuntimeException"),
            0x59,
            0x12, stringConstant("boom"),
            0xb7, 0x00, methodRefTo("java/lang/RuntimeException", "<init>", "(Ljava/lang/String;)V"),
            0xb6, 0x00, methodRefTo("java/lang/Throwable", "getMessage", "()Ljava/lang/String;"),
            0xb0,
          ],
        },
      ],
    });
    const interpreter = load(built);
    const handle = interpreter.invokeStatic("TestClass", "run", "()Ljava/lang/String;");
    expect(interpreter.runtime.stringAt(handle!)).toBe("boom");
  });

  it("Object.getClass().getName() 返回点分类名", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()Ljava/lang/String;",
          maxStack: 2,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/Object"),
            0xb6, 0x00, methodRefTo("java/lang/Object", "getClass", "()Ljava/lang/Class;"),
            0xb6, 0x00, methodRefTo("java/lang/Class", "getName", "()Ljava/lang/String;"),
            0xb0,
          ],
        },
      ],
    });
    const interpreter = load(built);
    const handle = interpreter.invokeStatic("TestClass", "run", "()Ljava/lang/String;");
    expect(interpreter.runtime.stringAt(handle!)).toBe("java.lang.Object");
  });
});

describe("java.util（M1.4）", () => {
  it("Vector.addElement 后 size 为 1", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/util/Vector"),
            0x59,
            0xb7, 0x00, methodRefTo("java/util/Vector", "<init>", "()V"),
            0x4b,
            0x2a,
            0x12, stringConstant("a"),
            0xb6, 0x00, methodRefTo("java/util/Vector", "addElement", "(Ljava/lang/Object;)V"),
            0x2a,
            0xb6, 0x00, methodRefTo("java/util/Vector", "size", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("Stack.push 后 empty 为 false", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/util/Stack"),
            0x59,
            0xb7, 0x00, methodRefTo("java/util/Stack", "<init>", "()V"),
            0x4b,
            0x2a,
            0x12, stringConstant("x"),
            0xb6, 0x00, methodRefTo("java/util/Stack", "push", "(Ljava/lang/Object;)Ljava/lang/Object;"),
            0x57,
            0x2a,
            0xb6, 0x00, methodRefTo("java/util/Stack", "empty", "()Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0);
  });

  it("Random.nextInt(10) 落在 [0, 10)", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/util/Random"),
            0x59,
            0xb7, 0x00, methodRefTo("java/util/Random", "<init>", "()V"),
            0x4b,
            0x2a,
            0x10, 0x0a,
            0xb6, 0x00, methodRefTo("java/util/Random", "nextInt", "(I)I"),
            0xac,
          ],
        },
      ],
    });
    const value = load(built).invokeStatic("TestClass", "run", "()I")!;
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(10);
  });
});

describe("java.io（M1.4）", () => {
  it("ByteArrayInputStream + DataInputStream.readInt 读大端整数", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 3,
          code: ({ classIndex, methodRefTo }) => [
            0x07, 0xbc, 0x08, 0x4b, // byte[4], astore_0
            0x2a, 0x03, 0x10, 0x01, 0x54, // a[0] = 1
            0x2a, 0x04, 0x10, 0x02, 0x54, // a[1] = 2
            0x2a, 0x05, 0x10, 0x03, 0x54, // a[2] = 3
            0x2a, 0x06, 0x10, 0x04, 0x54, // a[3] = 4
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x2a,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4c, // astore_1
            0xbb, 0x00, classIndex("java/io/DataInputStream"),
            0x59,
            0x2b,
            0xb7, 0x00, methodRefTo("java/io/DataInputStream", "<init>", "(Ljava/io/InputStream;)V"),
            0x4d, // astore_2
            0x2c,
            0xb6, 0x00, methodRefTo("java/io/DataInputStream", "readInt", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0x01020304);
  });
});
