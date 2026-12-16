import { describe, expect, it } from "vitest";
import { createRuntime, Runtime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function runBuild(built: { bytes: Uint8Array }): { runtime: Runtime; interpreter: Interpreter } {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return { runtime, interpreter: new Interpreter(runtime) };
}

describe("装箱类与 System（M2）", () => {
  it("Boolean.booleanValue", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/Boolean"),
            0x59,
            0x04,
            0xb7, 0x00, methodRefTo("java/lang/Boolean", "<init>", "(Z)V"),
            0xb6, 0x00, methodRefTo("java/lang/Boolean", "booleanValue", "()Z"),
            0xac,
          ],
        },
      ],
    });
    expect(runBuild(built).interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("Character.toUpperCase", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0x10, 0x61,
            0xb8, 0x00, methodRefTo("java/lang/Character", "toUpperCase", "(C)C"),
            0xac,
          ],
        },
      ],
    });
    expect(runBuild(built).interpreter.invokeStatic("TestClass", "run", "()I")).toBe(0x41);
  });

  it("Integer.parseInt", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo, stringConstant }) => [
            0x12, stringConstant("42"),
            0xb8, 0x00, methodRefTo("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I"),
            0xac,
          ],
        },
      ],
    });
    expect(runBuild(built).interpreter.invokeStatic("TestClass", "run", "()I")).toBe(42);
  });

  it("Long.valueOf / longValue 往返", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0x0a,
            0xb8, 0x00, methodRefTo("java/lang/Long", "valueOf", "(J)Ljava/lang/Long;"),
            0xb6, 0x00, methodRefTo("java/lang/Long", "longValue", "()J"),
            0x88,
            0xac,
          ],
        },
      ],
    });
    expect(runBuild(built).interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("System.out.println 写出文本", () => {
    let output = "";
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 0,
          code: ({ fieldRefTo, methodRefTo, stringConstant }) => [
            0xb2, 0x00, fieldRefTo("java/lang/System", "out", "Ljava/io/PrintStream;"),
            0x12, stringConstant("hi"),
            0xb6, 0x00, methodRefTo("java/io/PrintStream", "println", "(Ljava/lang/String;)V"),
            0xb1,
          ],
        },
      ],
    });
    const { runtime, interpreter } = runBuild(built);
    runtime.setOutputHandler((text) => {
      output += text;
    });
    interpreter.invokeStatic("TestClass", "run", "()V");
    expect(output).toBe("hi\n");
  });

  it("System.getProperty 返回平台属性", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo, stringConstant }) => [
            0x12, stringConstant("microedition.platform"),
            0xb8, 0x00, methodRefTo("java/lang/System", "getProperty", "(Ljava/lang/String;)Ljava/lang/String;"),
            0xb6, 0x00, methodRefTo("java/lang/String", "length", "()I"),
            0xac,
          ],
        },
      ],
    });
    const result = runBuild(built);
    expect(result.runtime.systemProperty("file.separator")).toBe("/");
    expect(result.interpreter.invokeStatic("TestClass", "run", "()I")).toBeGreaterThan(0);
  });
});
