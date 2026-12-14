import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

type Ctx = Parameters<Parameters<typeof buildClassWithMethods>[0]["methods"][number]["code"]>[0];

function run(code: (ctx: Ctx) => number[], maxStack = 3, maxLocals = 3): number | undefined {
  const built = buildClassWithMethods({
    methods: [{ name: "run", descriptor: "()I", maxStack, maxLocals, code }],
  });
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime).invokeStatic("TestClass", "run", "()I");
}

describe("String 完整方法（M2）", () => {
  it("getBytes → new String([B) 往返 UTF-8", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0x12, stringConstant("Hi 中"),
        0xb6, 0x00, methodRefTo("java/lang/String", "getBytes", "()[B"),
        0x4c,
        0xbb, 0x00, classIndex("java/lang/String"),
        0x59,
        0x2b,
        0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([B)V"),
        0x12, stringConstant("Hi 中"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ]),
    ).toBe(1);
  });

  it("new String([BII,String) 支持区间与字符集", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0x12, stringConstant("Hi 中"),
        0xb6, 0x00, methodRefTo("java/lang/String", "getBytes", "()[B"),
        0x4c,
        0xbb, 0x00, classIndex("java/lang/String"),
        0x59,
        0x2b,
        0x04,
        0x05,
        0x12, stringConstant("UTF-8"),
        0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([BIILjava/lang/String;)V"),
        0x12, stringConstant("i "),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 4, 2),
    ).toBe(1);
  });

  it("equalsIgnoreCase", () => {
    expect(
      run(({ methodRefTo, stringConstant }) => [
        0x12, stringConstant("AbC"),
        0x12, stringConstant("aBc"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equalsIgnoreCase", "(Ljava/lang/String;)Z"),
        0xac,
      ], 2, 1),
    ).toBe(1);
  });

  it("trim + toUpperCase", () => {
    expect(
      run(({ methodRefTo, stringConstant }) => [
        0x12, stringConstant("  abc  "),
        0xb6, 0x00, methodRefTo("java/lang/String", "trim", "()Ljava/lang/String;"),
        0xb6, 0x00, methodRefTo("java/lang/String", "toUpperCase", "()Ljava/lang/String;"),
        0x12, stringConstant("ABC"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 2, 1),
    ).toBe(1);
  });

  it("toCharArray → new String([C)", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0x12, stringConstant("abc"),
        0xb6, 0x00, methodRefTo("java/lang/String", "toCharArray", "()[C"),
        0x4c,
        0xbb, 0x00, classIndex("java/lang/String"),
        0x59,
        0x2b,
        0xb7, 0x00, methodRefTo("java/lang/String", "<init>", "([C)V"),
        0x12, stringConstant("abc"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 3, 2),
    ).toBe(1);
  });

  it("String.valueOf(long)", () => {
    expect(
      run(({ methodRefTo, stringConstant }) => [
        0x0a,
        0xb8, 0x00, methodRefTo("java/lang/String", "valueOf", "(J)Ljava/lang/String;"),
        0x12, stringConstant("1"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 2, 1),
    ).toBe(1);
  });
});

describe("StringBuffer 完整方法（M2）", () => {
  it("append(long) + insert + reverse", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0xbb, 0x00, classIndex("java/lang/StringBuffer"),
        0x59,
        0xb7, 0x00, methodRefTo("java/lang/StringBuffer", "<init>", "()V"),
        0x4c,
        0x2b,
        0x0a,
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "append", "(J)Ljava/lang/StringBuffer;"),
        0x57,
        0x2b,
        0x03,
        0x12, stringConstant("X"),
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;"),
        0x57,
        0x2b,
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "reverse", "()Ljava/lang/StringBuffer;"),
        0x57,
        0x2b,
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "toString", "()Ljava/lang/String;"),
        0x12, stringConstant("1X"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 3, 2),
    ).toBe(1);
  });

  it("setLength 截断", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0xbb, 0x00, classIndex("java/lang/StringBuffer"),
        0x59,
        0xb7, 0x00, methodRefTo("java/lang/StringBuffer", "<init>", "()V"),
        0x4c,
        0x2b,
        0x12, stringConstant("abc"),
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;"),
        0x57,
        0x2b,
        0x04,
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "setLength", "(I)V"),
        0x2b,
        0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "toString", "()Ljava/lang/String;"),
        0x12, stringConstant("a"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 3, 2),
    ).toBe(1);
  });
});

describe("StringBuilder（M6，Java 8 字符串拼接）", () => {
  it("append(String) + append(int) + toString", () => {
    expect(
      run(({ classIndex, methodRefTo, stringConstant }) => [
        0xbb, 0x00, classIndex("java/lang/StringBuilder"),
        0x59,
        0xb7, 0x00, methodRefTo("java/lang/StringBuilder", "<init>", "()V"),
        0x4c,
        0x2b,
        0x12, stringConstant("n="),
        0xb6, 0x00, methodRefTo("java/lang/StringBuilder", "append", "(Ljava/lang/String;)Ljava/lang/StringBuilder;"),
        0x57,
        0x2b,
        0x10, 0x07,
        0xb6, 0x00, methodRefTo("java/lang/StringBuilder", "append", "(I)Ljava/lang/StringBuilder;"),
        0x57,
        0x2b,
        0xb6, 0x00, methodRefTo("java/lang/StringBuilder", "toString", "()Ljava/lang/String;"),
        0x12, stringConstant("n=7"),
        0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
        0xac,
      ], 3, 2),
    ).toBe(1);
  });
});

describe("String.valueOf 静态参数（M6）", () => {
  it("int/char/boolean/float 按静态参数读取", () => {
    const runtime = createRuntime();
    const interpreter = new Interpreter(runtime);
    const text = (descriptor: string, args: number[]): string => {
      const handle = interpreter.invokeStatic("java/lang/String", "valueOf", descriptor, args) ?? 0;
      return runtime.stringAt(handle);
    };
    expect(text("(I)Ljava/lang/String;", [7])).toBe("7");
    expect(text("(C)Ljava/lang/String;", [65])).toBe("A");
    expect(text("(Z)Ljava/lang/String;", [1])).toBe("true");
    expect(text("(F)Ljava/lang/String;", [1.5])).toBe("1.5");
  });
});
