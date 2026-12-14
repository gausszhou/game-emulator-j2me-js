import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("Hashtable / Enumeration（M2）", () => {
  it("put 后 get 得到同一个值，size 为 1", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 2,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/util/Hashtable"),
            0x59,
            0xb7, 0x00, methodRefTo("java/util/Hashtable", "<init>", "()V"),
            0x4b,
            0x2a,
            0x12, stringConstant("k"),
            0x12, stringConstant("v"),
            0xb6, 0x00, methodRefTo("java/util/Hashtable", "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;"),
            0x57,
            0x2a,
            0x12, stringConstant("k"),
            0xb6, 0x00, methodRefTo("java/util/Hashtable", "get", "(Ljava/lang/Object;)Ljava/lang/Object;"),
            0x12, stringConstant("v"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("keys() 枚举两个键", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 3,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/util/Hashtable"),
            0x59,
            0xb7, 0x00, methodRefTo("java/util/Hashtable", "<init>", "()V"),
            0x4b,
            0x2a, 0x12, stringConstant("a"), 0x12, stringConstant("1"),
            0xb6, 0x00, methodRefTo("java/util/Hashtable", "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;"),
            0x57,
            0x2a, 0x12, stringConstant("b"), 0x12, stringConstant("2"),
            0xb6, 0x00, methodRefTo("java/util/Hashtable", "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;"),
            0x57,
            0x2a,
            0xb6, 0x00, methodRefTo("java/util/Hashtable", "keys", "()Ljava/util/Enumeration;"),
            0x4c,
            0x03,
            0x4d,
            0x2b,
            0xb6, 0x00, methodRefTo("java/util/Enumeration", "hasMoreElements", "()Z"),
            0x99, 0x00, 0x0e,
            0x2b,
            0xb6, 0x00, methodRefTo("java/util/Enumeration", "nextElement", "()Ljava/lang/Object;"),
            0x57,
            0x84, 0x02, 0x01,
            0xa7, 0xff, 0xf1,
            0x1c,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(2);
  });
});
