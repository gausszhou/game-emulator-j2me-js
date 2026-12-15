import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * long / float / double 数组的读写指令。
 *
 * `newarray` 早已支持这几种数组类型，但字节码层的 laload/faload/daload 与
 * lastore/fastore/dastore 曾缺失，导致 MIDlet 一碰 `float[]`（M3G 的
 * Transform、Camera、KeyframeSequence 都大量使用）就报未知操作码。
 */
function runMethod(descriptor: string, code: readonly number[]) {
  const runtime = new Runtime([]);
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor,
        maxStack: 6,
        maxLocals: 1,
        code: () => code,
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime).invokeStatic("TestClass", "run", descriptor);
}

describe("primitive array opcodes", () => {
  it("float[]：newarray F + fastore + faload", () => {
    const result = runMethod("()I", [
      0x05, // iconst_2
      0xbc, 0x06, // newarray float
      0x4b, // astore_0
      0x2a, 0x03, 0x0c, 0x51, // arr[0] = 1.0f
      0x2a, 0x04, 0x0d, 0x51, // arr[1] = 2.0f
      0x2a, 0x04, 0x30, // faload arr[1]
      0x8b, // f2i
      0xac, // ireturn
    ]);
    expect(result).toBe(2);
  });

  it("double[]：newarray D + dastore + daload", () => {
    const rounded = runMethod("()I", [
      0x05, 0xbc, 0x07, 0x4b, // double[2]
      0x2a, 0x03, 0x0e, 0x52, // arr[0] = 0.0 (dconst_0)
      0x2a, 0x04, 0x0f, 0x52, // arr[1] = 1.0 (dconst_1)
      0x2a, 0x04, 0x31, // daload arr[1]
      0x8e, // d2i
      0xac, // ireturn
    ]);
    expect(rounded).toBe(1);
  });

  it("long[]：newarray J + lastore + laload", () => {
    const rounded = runMethod("()I", [
      0x05, 0xbc, 0x0b, 0x4b, // long[2]
      0x2a, 0x03, 0x0a, 0x50, // arr[0] = 1L (lconst_1 -> high,low)
      0x2a, 0x04, 0x09, 0x50, // arr[1] = 0L
      0x2a, 0x03, 0x2f, // laload arr[0] -> high,low
      0x88, // l2i
      0xac, // ireturn
    ]);
    expect(rounded).toBe(1);
  });
});
