import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = new Runtime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

function run(built: { bytes: Uint8Array }): number | undefined {
  return load(built).invokeStatic("TestClass", "run", "()I");
}

describe("long 语义（M2 起步）", () => {
  it("lconst_1 + lconst_1 + ladd + l2i", () => {
    expect(
      run(
        buildClassWithMethods({
          methods: [
            {
              name: "run",
              descriptor: "()I",
              maxStack: 4,
              maxLocals: 0,
              code: () => [0x0a, 0x0a, 0x61, 0x88, 0xac],
            },
          ],
        }),
      ),
    ).toBe(2);
  });

  it("lstore / lload 保留两个槽位", () => {
    expect(
      run(
        buildClassWithMethods({
          methods: [
            {
              name: "run",
              descriptor: "()I",
              maxStack: 2,
              maxLocals: 2,
              code: () => [0x0a, 0x3f, 0x1e, 0x88, 0xac],
            },
          ],
        }),
      ),
    ).toBe(1);
  });

  it("lcmp 比较大小", () => {
    expect(
      run(
        buildClassWithMethods({
          methods: [
            {
              name: "run",
              descriptor: "()I",
              maxStack: 4,
              maxLocals: 0,
              code: () => [0x09, 0x0a, 0x94, 0xac],
            },
          ],
        }),
      ),
    ).toBe(-1);
  });

  it("ldc2_w 读取 long 常量", () => {
    expect(
      run(
        buildClassWithMethods({
          methods: [
            {
              name: "run",
              descriptor: "()I",
              maxStack: 2,
              maxLocals: 0,
              code: ({ longConstant }) => [0x14, 0x00, longConstant(0, 5), 0x88, 0xac],
            },
          ],
        }),
      ),
    ).toBe(5);
  });

  it("long 形参与返回跨方法传递", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "twice",
          descriptor: "(J)J",
          maxStack: 4,
          maxLocals: 2,
          code: () => [0x1e, 0x1e, 0x61, 0xad],
        },
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0x0a,
            0xb8, 0x00, methodRefTo("TestClass", "twice", "(J)J"),
            0x88,
            0xac,
          ],
        },
      ],
    });
    expect(run(built)).toBe(2);
  });

  it("System.currentTimeMillis 返回 long", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/lang/System", "currentTimeMillis", "()J"),
            0x88,
            0xac,
          ],
        },
      ],
    });
    const value = run(built)!;
    expect(value).toBeGreaterThan(0);
  });
});
