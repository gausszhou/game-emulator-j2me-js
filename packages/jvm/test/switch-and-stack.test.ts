import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * `tableswitch` / `lookupswitch` 的边界跳转，`pop2` 的单槽/双槽形态，
 * 以及整数算术的 32 位回绕与转换语义。
 */
function run(code: readonly number[], descriptor: string, args: number[], maxStack = 4): number {
  const runtime = new Runtime([]);
  const built = buildClassWithMethods({
    methods: [
      {
        name: "run",
        descriptor,
        maxStack,
        maxLocals: Math.max(1, args.length),
        code: () => code,
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(built.bytes));
  const interpreter = new Interpreter(runtime);
  return interpreter.invokeStatic("TestClass", "run", descriptor, args) as number;
}

function int32(value: number): number[] {
  const view = new DataView(new ArrayBuffer(4));
  view.setInt32(0, value);
  return [view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)];
}

describe("switch 指令", () => {
  it("tableswitch 命中 low/high 边界，低于 low 或高于 high 走 default", () => {
    // pc0 iload_0; pc1 tableswitch（对齐到 pc4）；pc28 起四段返回值。
    const code = [
      0x1a, // iload_0
      0xaa, // tableswitch
      0x00, 0x00, // padding to 4-byte boundary
      ...int32(27), // default -> pc28 (iconst_1)
      ...int32(0), // low
      ...int32(2), // high
      ...int32(29), // key 0 -> pc30 (iconst_2)
      ...int32(31), // key 1 -> pc32 (iconst_3)
      ...int32(33), // key 2 -> pc34 (iconst_4)
      0x04, 0xac, // pc28: iconst_1; ireturn
      0x05, 0xac, // pc30: iconst_2; ireturn
      0x06, 0xac, // pc32: iconst_3; ireturn
      0x07, 0xac, // pc34: iconst_4; ireturn
    ];
    expect(run(code, "(I)I", [-1])).toBe(1);
    expect(run(code, "(I)I", [0])).toBe(2);
    expect(run(code, "(I)I", [1])).toBe(3);
    expect(run(code, "(I)I", [2])).toBe(4);
    expect(run(code, "(I)I", [3])).toBe(1);
    expect(run(code, "(I)I", [0x7fffffff])).toBe(1);
  });

  it("lookupswitch 匹配键值与 default", () => {
    // pc0 iload_0; pc1 lookupswitch；pc28 起返回值；两对 (10,20)。
    const code = [
      0x1a,
      0xab,
      0x00, 0x00,
      ...int32(27), // default -> pc28
      ...int32(2), // npairs
      ...int32(10), ...int32(29), // 10 -> pc30
      ...int32(20), ...int32(31), // 20 -> pc32
      0x04, 0xac,
      0x05, 0xac,
      0x06, 0xac,
    ];
    expect(run(code, "(I)I", [10])).toBe(2);
    expect(run(code, "(I)I", [20])).toBe(3);
    expect(run(code, "(I)I", [15])).toBe(1);
    expect(run(code, "(I)I", [-2147483648])).toBe(1);
  });
});

describe("栈操作与整数语义", () => {
  it("pop2 同时弹出两个 int 槽位，也弹出 long 的两个槽位", () => {
    // 栈上 [9, 8] -> pop2 -> 返回 42
    expect(
      run([0x10, 0x09, 0x10, 0x08, 0x58, 0x10, 0x2a, 0xac], "()I", []),
    ).toBe(42);
    // 栈上 long(1) 占两槽 -> pop2 -> 返回 7
    expect(run([0x0a, 0x58, 0x10, 0x07, 0xac], "()I", [])).toBe(7);
  });

  it("iadd 32 位回绕、idiv/irem 向零截断并处理 MIN/-1", () => {
    const runWithInt = (value: number, suffix: readonly number[]): number => {
      const runtime = new Runtime([]);
      const built = buildClassWithMethods({
        methods: [
          {
            name: "run",
            descriptor: "()I",
            maxStack: 2,
            maxLocals: 0,
            code: ({ intConstant }) => [0x12, intConstant(value), ...suffix],
          },
        ],
      });
      runtime.defineClass(ClassFile.parse(built.bytes));
      return new Interpreter(runtime).invokeStatic("TestClass", "run", "()I") as number;
    };
    expect(runWithInt(0x7fffffff, [0x04, 0x60, 0xac])).toBe(-2147483648);
    expect(runWithInt(-2147483648, [0x02, 0x6c, 0xac])).toBe(-2147483648);
    expect(runWithInt(-2147483648, [0x02, 0x70, 0xac])).toBe(0);
  });

  it("算术与移位的 32 位语义", () => {
    // -7 / 2 = -3；-7 % 2 = -1
    expect(run([0x10, 0xf9, 0x05, 0x6c, 0xac], "()I", [])).toBe(-3);
    expect(run([0x10, 0xf9, 0x05, 0x70, 0xac], "()I", [])).toBe(-1);
    // shift count 掩码到低 5 位：1 << 33 == 1 << 1 == 2
    expect(run([0x04, 0x10, 0x21, 0x78, 0xac], "()I", [])).toBe(2);
    // ishr(-8, 1) == -4
    expect(run([0x10, 0xf8, 0x04, 0x7a, 0xac], "()I", [])).toBe(-4);
    // i2b / i2c / i2s
    expect(run([0x11, 0x01, 0x2c, 0x91, 0xac], "()I", [])).toBe(44);
    expect(run([0x02, 0x92, 0xac], "()I", [])).toBe(65535);
    expect(run([0x10, 0x80, 0x93, 0xac], "()I", [])).toBe(-128);
  });
});
