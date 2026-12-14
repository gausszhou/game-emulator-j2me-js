import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

/** 把一个 JS double 拆成 hi/lo 位（测试用）。 */
function doubleBits(value: number): [number, number] {
  const buffer = new DataView(new ArrayBuffer(8));
  buffer.setFloat64(0, value);
  return [buffer.getUint32(0), buffer.getUint32(4)];
}

describe("float / double（M2）", () => {
  it("fadd：1.5 + 2.5 = 4", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ floatConstant }) => [
            0x12, floatConstant(1.5),
            0x12, floatConstant(2.5),
            0x62,
            0x8b,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(4);
  });

  it("dadd + d2i：1.5 + 2.25 = 3", () => {
    const [h1, l1] = doubleBits(1.5);
    const [h2, l2] = doubleBits(2.25);
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 0,
          code: ({ doubleConstant }) => [
            0x14, 0x00, doubleConstant(h1, l1),
            0x14, 0x00, doubleConstant(h2, l2),
            0x63,
            0x8e,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(3);
  });

  it("Math.sqrt(9) = 3", () => {
    const [hi, lo] = doubleBits(9);
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ doubleConstant, methodRefTo }) => [
            0x14, 0x00, doubleConstant(hi, lo),
            0xb8, 0x00, methodRefTo("java/lang/Math", "sqrt", "(D)D"),
            0x8e,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(3);
  });

  it("fcmpl 比较 NaN 返回 -1，fcmpg 返回 1", () => {
    const build = (cmp: number) =>
      buildClassWithMethods({
        methods: [
          {
            name: "run",
            descriptor: "()I",
            maxStack: 2,
            maxLocals: 0,
            code: ({ floatConstant }) => [
              0x12, floatConstant(Number.NaN),
              0x12, floatConstant(1),
              cmp,
              0xac,
            ],
          },
        ],
      });
    expect(load(build(0x95)).invokeStatic("TestClass", "run", "()I")).toBe(-1);
    expect(load(build(0x96)).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("freturn 返回值", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "runF",
          descriptor: "()F",
          maxStack: 1,
          maxLocals: 0,
          code: ({ floatConstant }) => [0x12, floatConstant(2.5), 0xae],
        },
        {
          name: "call",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("TestClass", "runF", "()F"),
            0x8b,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "call", "()I")).toBe(2);
  });

  it("double 局部变量往返 + dreturn", () => {
    const [hi, lo] = doubleBits(6.5);
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()D",
          maxStack: 2,
          maxLocals: 2,
          code: ({ doubleConstant }) => [
            0x14, 0x00, doubleConstant(hi, lo),
            0x39, 0x00,
            0x18, 0x00,
            0xaf,
          ],
        },
        {
          name: "call",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("TestClass", "run", "()D"),
            0x8e,
            0xac,
          ],
        },
      ],
    });
    const vm = load(built);
    expect(vm.invokeStatic("TestClass", "call", "()I")).toBe(6);
  });
});
