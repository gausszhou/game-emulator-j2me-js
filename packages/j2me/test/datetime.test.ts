import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

function load(built: { bytes: Uint8Array }): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("Date / Calendar / TimeZone（M2）", () => {
  it("Date(long) / getTime 往返", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 2,
          code: ({ classIndex, longConstant, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/util/Date"),
            0x59,
            0x14, 0x00, longConstant(0, 123456789),
            0xb7, 0x00, methodRefTo("java/util/Date", "<init>", "(J)V"),
            0x4c,
            0x2b,
            0xb6, 0x00, methodRefTo("java/util/Date", "getTime", "()J"),
            0x14, 0x00, longConstant(0, 123456789),
            0x94,
            0x9a, 0x00, 0x05,
            0x04,
            0xac,
            0x03,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("Calendar 在 epoch 上的 YEAR/MONTH/DATE/DAY_OF_WEEK", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 3,
          code: ({ classIndex, intConstant, longConstant, methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/util/Calendar", "getInstance", "()Ljava/util/Calendar;"),
            0x4c,
            0xbb, 0x00, classIndex("java/util/Date"),
            0x59,
            0x14, 0x00, longConstant(0, 0),
            0xb7, 0x00, methodRefTo("java/util/Date", "<init>", "(J)V"),
            0x4d,
            0x2b,
            0x2c,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "setTime", "(Ljava/util/Date;)V"),
            0x2b,
            0x04,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "get", "(I)I"),
            0x12, intConstant(1970),
            0x64,
            0x2b,
            0x05,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "get", "(I)I"),
            0x60,
            0x2b,
            0x08,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "get", "(I)I"),
            0x04,
            0x64,
            0x60,
            0x2b,
            0x10, 0x07,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "get", "(I)I"),
            0x08,
            0x64,
            0x60,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0);
  });

  it("Calendar.add(DATE, 1)", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 3,
          code: ({ classIndex, longConstant, methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/util/Calendar", "getInstance", "()Ljava/util/Calendar;"),
            0x4c,
            0xbb, 0x00, classIndex("java/util/Date"),
            0x59,
            0x14, 0x00, longConstant(0, 0),
            0xb7, 0x00, methodRefTo("java/util/Date", "<init>", "(J)V"),
            0x4d,
            0x2b,
            0x2c,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "setTime", "(Ljava/util/Date;)V"),
            0x2b,
            0x08,
            0x04,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "add", "(II)V"),
            0x2b,
            0x08,
            0xb6, 0x00, methodRefTo("java/util/Calendar", "get", "(I)I"),
            0x05,
            0x64,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0);
  });

  it("TimeZone.getDefault().getRawOffset() = 0", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0xb8, 0x00, methodRefTo("java/util/TimeZone", "getDefault", "()Ljava/util/TimeZone;"),
            0xb6, 0x00, methodRefTo("java/util/TimeZone", "getRawOffset", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(0);
  });
});
