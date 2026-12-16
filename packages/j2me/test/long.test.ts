import {
  createRuntime,
  ClassFile,
  Interpreter,
} from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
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
          maxLocals: 2,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/lang/System", "currentTimeMillis", "()J"),
            // long 在本地变量里占两个槽：0 是 high，1 是 low。
            // 只返回低 32 位 int 时符号位每 2^31 ms 翻转一次，不能断言 > 0；
            // 这里取 high 字验证返回的是当前纪元的毫秒值。
            0x3f, // lstore_0
            0x1a, // iload_0
            0xac,
          ],
        },
      ],
    });
    const value = run(built)!;
    expect(value).toBeGreaterThan(0);
    expect(value * 4294967296).toBeLessThanOrEqual(Date.now());
  });
});

describe("long 静态/实例字段（M6）", () => {
  it("putstatic/getstatic 保存 high/low 两个槽", () => {
    expect(
      run(
        buildClassWithMethods({
          fields: [{ name: "value", descriptor: "J", access: 0x0009 }],
          methods: [
            {
              name: "run",
              descriptor: "()I",
              maxStack: 2,
              maxLocals: 0,
              code: ({ fieldRefTo }) => [
                0x0a,
                0xb3, 0x00, fieldRefTo("TestClass", "value", "J"),
                0xb2, 0x00, fieldRefTo("TestClass", "value", "J"),
                0x88,
                0xac,
              ],
            },
          ],
        }),
      ),
    ).toBe(1);
  });

  it("putfield/getfield 保存 high/low 两个槽", () => {
    const interpreter = load(
      buildClassWithMethods({
        fields: [{ name: "value", descriptor: "J" }],
        methods: [
          {
            name: "<init>",
            descriptor: "(J)V",
            maxStack: 3,
            maxLocals: 3,
            code: ({ fieldRefTo, methodRefTo }) => [
              0x2a,
              0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
              0x2a,
              0x1f,
              0xb5, 0x00, fieldRefTo("TestClass", "value", "J"),
              0xb1,
            ],
          },
          {
            name: "get",
            descriptor: "()I",
            maxStack: 2,
            maxLocals: 1,
            code: ({ fieldRefTo }) => [
              0x2a,
              0xb4, 0x00, fieldRefTo("TestClass", "value", "J"),
              0x88,
              0xac,
            ],
          },
        ],
      }),
    );
    const handle = interpreter.newInstance("TestClass", "(J)V", [0, 1]);
    expect(interpreter.invokeVirtual(handle, "get", "()I")).toBe(1);
  });
});
