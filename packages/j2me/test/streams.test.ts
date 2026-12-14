import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("ByteArrayOutputStream / DataOutputStream（M2）", () => {
  it("writeInt 后读回 0x01020304", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 5,
          maxLocals: 5,
          code: ({ classIndex, intConstant, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/io/ByteArrayOutputStream"),
            0x59,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "<init>", "()V"),
            0x4b,
            0xbb, 0x00, classIndex("java/io/DataOutputStream"),
            0x59,
            0x2a,
            0xb7, 0x00, methodRefTo("java/io/DataOutputStream", "<init>", "(Ljava/io/OutputStream;)V"),
            0x4c,
            0x2b,
            0x12, intConstant(0x01020304),
            0xb6, 0x00, methodRefTo("java/io/DataOutputStream", "writeInt", "(I)V"),
            0x2a,
            0xb6, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "toByteArray", "()[B"),
            0x4d,
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x2c,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4e,
            0xbb, 0x00, classIndex("java/io/DataInputStream"),
            0x59,
            0x2d,
            0xb7, 0x00, methodRefTo("java/io/DataInputStream", "<init>", "(Ljava/io/InputStream;)V"),
            0x3a, 0x04,
            0x19, 0x04,
            0xb6, 0x00, methodRefTo("java/io/DataInputStream", "readInt", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0x01020304);
  });

  it("writeUTF / readUTF 往返中英文", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 5,
          maxLocals: 5,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/io/ByteArrayOutputStream"),
            0x59,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "<init>", "()V"),
            0x4b,
            0xbb, 0x00, classIndex("java/io/DataOutputStream"),
            0x59,
            0x2a,
            0xb7, 0x00, methodRefTo("java/io/DataOutputStream", "<init>", "(Ljava/io/OutputStream;)V"),
            0x4c,
            0x2b,
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/io/DataOutputStream", "writeUTF", "(Ljava/lang/String;)V"),
            0x2a,
            0xb6, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "toByteArray", "()[B"),
            0x4d,
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x2c,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4e,
            0xbb, 0x00, classIndex("java/io/DataInputStream"),
            0x59,
            0x2d,
            0xb7, 0x00, methodRefTo("java/io/DataInputStream", "<init>", "(Ljava/io/InputStream;)V"),
            0x3a, 0x04,
            0x19, 0x04,
            0xb6, 0x00, methodRefTo("java/io/DataInputStream", "readUTF", "()Ljava/lang/String;"),
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });
});

describe("流原生方法的 Java 异常", () => {
  it("ByteArrayInputStream(null) 读出 NPE，可被 Java catch", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 4,
          exceptions: [
            {
              startPc: 0,
              endPc: 23,
              handlerPc: 25,
              catchType: "java/lang/NullPointerException",
            },
          ],
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x01,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4c,
            0xbb, 0x00, classIndex("java/io/DataInputStream"),
            0x59,
            0x2b,
            0xb7, 0x00, methodRefTo("java/io/DataInputStream", "<init>", "(Ljava/io/InputStream;)V"),
            0x4d,
            0x2c,
            0xb6, 0x00, methodRefTo("java/io/DataInputStream", "readUTF", "()Ljava/lang/String;"),
            0x57,
            0x03,
            0xac,
            0x4e,
            0x04,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });
});
