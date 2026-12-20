import { describe, expect, it } from "vitest";
import {
  ClassFile,
  ClassFormatError,
  UnsupportedClassVersionError,
} from "../src/index.ts";
import { buildClass, buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

describe("ClassFile.parse", () => {
  it("解析名字、父类与版本", () => {
    const classFile = ClassFile.parse(buildClass({ name: "Demo" }));
    expect(classFile.name).toBe("Demo");
    expect(classFile.superName).toBe("java/lang/Object");
    expect(classFile.major).toBe(48);
    expect(classFile.minor).toBe(0);
  });

  it("解析方法与 Code 属性", () => {
    const classFile = ClassFile.parse(buildClass({ code: [0xb1] }));
    expect(classFile.methods).toHaveLength(1);

    const method = classFile.methods[0];
    expect(method.name).toBe("run");
    expect(method.descriptor).toBe("()V");
    expect(method.code?.maxStack).toBe(1);
    expect(Array.from(method.code?.code ?? [])).toEqual([0xb1]);
    expect(method.code?.hasStackMap).toBe(false);
    expect(method.code?.hasSubroutines).toBe(false);
  });

  it("识别 StackMap", () => {
    const classFile = ClassFile.parse(buildClass({ withStackMap: true }));
    expect(classFile.methods[0].code?.hasStackMap).toBe(true);
  });

  it("识别 jsr / ret（老式或未预验证字节码）", () => {
    const classFile = ClassFile.parse(
      buildClass({ code: [0xa8, 0x00, 0x00, 0xb1] }),
    );
    expect(classFile.methods[0].code?.hasSubroutines).toBe(true);
  });

  it("按 modified UTF-8 解码常量字符串（NUL 与增补平面字符）", () => {
    const literal = "A\u0000B😀";
    const classFile = ClassFile.parse(
      buildClassWithMethods({
        methods: [
          {
            name: "run",
            descriptor: "()V",
            code: (context) => {
              context.stringConstant(literal);
              return [0xb1];
            },
          },
        ],
      }).bytes,
    );
    expect(classFile.constantStrings).toContain(literal);
  });

  it("拒绝不支持的分支目标", () => {
    // ifeq +5：目标 5 不是指令边界
    expect(() =>
      ClassFile.parse(buildClass({ code: [0x99, 0x00, 0x05, 0xb1] })),
    ).toThrow(ClassFormatError);
  });

  it("拒绝 53+ 的类版本", () => {
    expect(() => ClassFile.parse(buildClass({ major: 61 }))).toThrow(
      UnsupportedClassVersionError,
    );
  });

  it("拒绝非 class 文件", () => {
    expect(() => ClassFile.parse(new Uint8Array([1, 2, 3, 4]))).toThrow(
      ClassFormatError,
    );
  });

  it("暴露常量池引用的类名", () => {
    const classFile = ClassFile.parse(buildClass({
      code: [0xb1],
    }));
    expect(classFile.referencedClasses).toContain("TestClass");
    expect(classFile.referencedClasses).toContain("java/lang/Object");
  });
});
