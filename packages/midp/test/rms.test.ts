import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const RECORD_STORE = "javax/microedition/rms/RecordStore";

function buildClass() {
  return buildClassWithMethods({
    methods: [
      {
        name: "addRecord",
        descriptor: "()I",
        maxStack: 5,
        maxLocals: 2,
        code: ({ methodRefTo, stringConstant }) => [
          0x12, stringConstant("rms-test"),
          0x04,
          0xb8, 0x00, methodRefTo(RECORD_STORE, "openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`),
          0x4b, // astore_0
          0x04, 0xbc, 0x08, 0x4c, // byte[1], astore_1
          0x2b, 0x03, 0x10, 0x07, 0x54, // a[0] = 7
          0x2a, 0x2b, 0x03, 0x04,
          0xb6, 0x00, methodRefTo(RECORD_STORE, "addRecord", "([BII)I"),
          0x57, // pop id
          0x2a,
          0xb6, 0x00, methodRefTo(RECORD_STORE, "getNumRecords", "()I"),
          0xac,
        ],
      },
      {
        name: "firstByte",
        descriptor: "()I",
        maxStack: 3,
        maxLocals: 1,
        code: ({ methodRefTo, stringConstant }) => [
          0x12, stringConstant("rms-test"),
          0x03,
          0xb8, 0x00, methodRefTo(RECORD_STORE, "openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`),
          0x4b,
          0x2a,
          0x04,
          0xb6, 0x00, methodRefTo(RECORD_STORE, "getRecord", "(I)[B"),
          0x03,
          0x33, // baload
          0xac,
        ],
      },
    ],
  });
}

describe("RecordStore（内存实现）", () => {
  function setup() {
    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(buildClass().bytes));
    return new Interpreter(runtime);
  }

  it("addRecord 后 getNumRecords 为 1，getRecord 读回字节", () => {
    const interpreter = setup();
    expect(interpreter.invokeStatic("TestClass", "addRecord", "()I")).toBe(1);
    expect(interpreter.invokeStatic("TestClass", "firstByte", "()I")).toBe(7);
  });
});

describe("RecordStore 异常", () => {
  it("createIfNecessary=false 打开不存在的库会抛可捕获异常", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          exceptions: [
            {
              startPc: 0,
              endPc: 9,
              handlerPc: 9,
              catchType: "javax/microedition/rms/RecordStoreException",
            },
          ],
          code: ({ methodRefTo, stringConstant }) => [
            0x12, stringConstant("missing-store"),
            0x03,
            0xb8, 0x00, methodRefTo(RECORD_STORE, "openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`),
            0x4b,
            0x03,
            0xac,
            0x57,
            0x04,
            0xac,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(1);
  });
});
