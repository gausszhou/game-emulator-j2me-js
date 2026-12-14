import { describe, expect, it } from "vitest";
import { createRuntime, Interpreter, Jar, Suite } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "./helpers/zip.ts";

describe("Class.getResourceAsStream", () => {
  it("从套件 JAR 读取绝对路径资源", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/lang/Object"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Object", "getClass", "()Ljava/lang/Class;"),
            0x12, stringConstant("/data.txt"),
            0xb6, 0x00,
            methodRefTo("java/lang/Class", "getResourceAsStream", "(Ljava/lang/String;)Ljava/io/InputStream;"),
            0xb6, 0x00, methodRefTo("java/io/InputStream", "read", "()I"),
            0xac,
          ],
        },
      ],
    });

    const jar = new Jar(
      buildZip([
        { name: "TestClass.class", data: built.bytes },
        { name: "data.txt", data: textBytes("A") },
      ]),
    );
    const runtime = createRuntime();
    runtime.loadSuite(Suite.fromJar(jar));
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(0x41);
  });

  it("资源不存在时返回 null", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/lang/Object"),
            0x59,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Object", "getClass", "()Ljava/lang/Class;"),
            0x12, stringConstant("/missing.txt"),
            0xb6, 0x00,
            methodRefTo("java/lang/Class", "getResourceAsStream", "(Ljava/lang/String;)Ljava/io/InputStream;"),
            0xc7, 0x00, 0x05,
            0x03,
            0xac,
            0x04,
            0xac,
          ],
        },
      ],
    });
    const jar = new Jar(buildZip([{ name: "TestClass.class", data: built.bytes }]));
    const runtime = createRuntime();
    runtime.loadSuite(Suite.fromJar(jar));
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(0);
  });
});
