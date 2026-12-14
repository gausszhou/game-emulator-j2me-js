import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("Reader / Writer（M2）", () => {
  it("InputStreamReader 解码 UTF-8 到 char[]", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 5,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/lang/String", "getBytes", "()[B"),
            0x4c,
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x2b,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4d,
            0xbb, 0x00, classIndex("java/io/InputStreamReader"),
            0x59,
            0x2c,
            0xb7, 0x00, methodRefTo("java/io/InputStreamReader", "<init>", "(Ljava/io/InputStream;)V"),
            0x4e,
            0x10, 0x04,
            0xbc, 0x05,
            0x3a, 0x04,
            0x2d,
            0x19, 0x04,
            0xb6, 0x00, methodRefTo("java/io/InputStreamReader", "read", "([C)I"),
            0x57,
            0xbb, 0x00, classIndex("java/lang/String"),
            0x59,
            0x19, 0x04,
            0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([C)V"),
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("OutputStreamWriter 把字符串编码进 BAOS", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 4,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/io/ByteArrayOutputStream"),
            0x59,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "<init>", "()V"),
            0x4c,
            0xbb, 0x00, classIndex("java/io/OutputStreamWriter"),
            0x59,
            0x2b,
            0xb7, 0x00, methodRefTo("java/io/OutputStreamWriter", "<init>", "(Ljava/io/OutputStream;)V"),
            0x4d,
            0x2c,
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/io/OutputStreamWriter", "write", "(Ljava/lang/String;)V"),
            0x2b,
            0xb6, 0x00, methodRefTo("java/io/ByteArrayOutputStream", "toByteArray", "()[B"),
            0x4e,
            0xbb, 0x00, classIndex("java/lang/String"),
            0x59,
            0x2d,
            0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([B)V"),
            0x12, stringConstant("Hi 中"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("Reader.read([CII) 支持偏移与长度", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 5,
          maxLocals: 5,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0x12, stringConstant("abcde"),
            0xb6, 0x00, methodRefTo("java/lang/String", "getBytes", "()[B"),
            0x4c,
            0xbb, 0x00, classIndex("java/io/ByteArrayInputStream"),
            0x59,
            0x2b,
            0xb7, 0x00, methodRefTo("java/io/ByteArrayInputStream", "<init>", "([B)V"),
            0x4d,
            0xbb, 0x00, classIndex("java/io/InputStreamReader"),
            0x59,
            0x2c,
            0xb7, 0x00, methodRefTo("java/io/InputStreamReader", "<init>", "(Ljava/io/InputStream;)V"),
            0x4e,
            0x10, 0x10,
            0xbc, 0x05,
            0x3a, 0x04,
            0x2d,
            0x19, 0x04,
            0x04,
            0x05,
            0xb6, 0x00, methodRefTo("java/io/Reader", "read", "([CII)I"),
            0x57,
            0xbb, 0x00, classIndex("java/lang/String"),
            0x59,
            0x19, 0x04,
            0x04,
            0x05,
            0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([CII)V"),
            0x12, stringConstant("ab"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });
});
