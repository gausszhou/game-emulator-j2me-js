import { describe, expect, it } from "vitest";
import { createRuntime, ClassFile, Interpreter } from "../src/index.ts";
import { buildClassWithMethods, type BuiltClass } from "../../jvm/test/helpers/classfile.ts";

function load(built: BuiltClass): Interpreter {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(built.bytes));
  return new Interpreter(runtime);
}

describe("Interpreter（整数子集）", () => {
  it("执行常量与整数算术", () => {
    const built = buildClassWithMethods({
      methods: [
        { name: "run", descriptor: "()I", code: () => [0x04, 0x05, 0x60, 0xac] },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(3);
    expect(interpreter.callDepth).toBe(0);
  });

  it("invokestatic 通过显式帧调用另一个方法", () => {
    const built = buildClassWithMethods({
      methodRefs: [{ name: "add", descriptor: "(II)I" }],
      methods: [
        {
          name: "add",
          descriptor: "(II)I",
          maxStack: 2,
          maxLocals: 2,
          code: () => [0x1a, 0x1b, 0x60, 0xac],
        },
        {
          name: "run",
          descriptor: "()I",
          code: ({ methodRef }) => [
            0x04, 0x05, 0xb8, 0x00, methodRef("add", "(II)I"), 0xac,
          ],
        },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(3);
  });

  it("分支、iinc 与 goto：1 加到 10", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 2,
          code: () => [
            0x03, 0x3b, // iconst_0; istore_0  sum = 0
            0x04, 0x3c, // iconst_1; istore_1  i = 1
            0x1b, // iload_1
            0x10, 0x0a, // bipush 10
            0xa3, 0x00, 0x0d, // if_icmpgt +13 → 20
            0x1a, 0x1b, 0x60, 0x3b, // sum += i
            0x84, 0x01, 0x01, // iinc 1, 1
            0xa7, 0xff, 0xf3, // goto -13 → 4
            0x1a, 0xac, // iload_0; ireturn
          ],
        },
      ],
    });
    const interpreter = load(built);
    expect(interpreter.invokeStatic("TestClass", "run", "()I")).toBe(55);
  });

  it("除零报错并带方法上下文", () => {
    const built = buildClassWithMethods({
      methods: [
        { name: "run", descriptor: "()I", code: () => [0x04, 0x03, 0x6c, 0xac] },
      ],
    });
    expect(() => load(built).invokeStatic("TestClass", "run", "()I")).toThrow(
      /除数为 0/,
    );
  });

  it("不支持的操作码给出方法名与 pc", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()V",
          code: () => [0xba, 0x00, 0x00, 0x00, 0x00, 0xb1], // invokedynamic
        },
      ],
    });
    expect(() => load(built).invokeStatic("TestClass", "run", "()V")).toThrow(
      /不支持的操作码 0xba.*TestClass\.run/,
    );
  });
});

describe("Interpreter（对象与数组）", () => {
  it("new / <init> / getfield / invokevirtual", () => {
    const built = buildClassWithMethods({
      name: "Point",
      fields: [{ name: "x", descriptor: "I" }],
      methodRefs: [
        { className: "java/lang/Object", name: "<init>", descriptor: "()V" },
        { name: "<init>", descriptor: "(I)V" },
        { name: "get", descriptor: "()I" },
      ],
      methods: [
        {
          name: "<init>",
          descriptor: "(I)V",
          access: 0x0001,
          maxStack: 2,
          maxLocals: 2,
          code: ({ fieldRef }) => [
            0x2a, 0x1b, 0xb5, 0x00, fieldRef("x", "I"), 0xb1,
          ],
        },
        {
          name: "get",
          descriptor: "()I",
          access: 0x0001,
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("x", "I"), 0xac],
        },
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          code: ({ thisClass, methodRefTo }) => [
            0xbb, 0x00, thisClass, // new Point
            0x59, // dup
            0x10, 0x2a, // bipush 42
            0xb7, 0x00, methodRefTo("Point", "<init>", "(I)V"),
            0xb6, 0x00, methodRefTo("Point", "get", "()I"),
            0xac,
          ],
        },
      ],
    });

    const interpreter = load(built);
    expect(interpreter.invokeStatic("Point", "run", "()I")).toBe(42);
  });

  it("newarray / iastore / iaload", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 1,
          code: () => [
            0x06, 0xbc, 0x0a, // iconst_3; newarray int
            0x4b, // astore_0
            0x2a, 0x04, 0x10, 0x07, 0x4f, // a[1] = 7
            0x2a, 0x04, 0x2e, // return a[1]
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(7);
  });

  it("arraylength", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 1,
          code: () => [
            0x07, 0xbc, 0x0a, // iconst_4; newarray int
            0x4b, 0x2a, 0xbe, 0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(4);
  });

  it("数组越界报错", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 1,
          code: () => [
            0x04, 0xbc, 0x0a, // iconst_1; newarray int
            0x4b, 0x2a, 0x04, 0x2e, 0xac, // a[1]
          ],
        },
      ],
    });
    expect(() => load(built).invokeStatic("TestClass", "run", "()I")).toThrow(
      /数组越界/,
    );
  });
});


describe("Interpreter（异常）", () => {
  function interpreterFor(built: BuiltClass): Interpreter {
    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(built.bytes));
    return new Interpreter(runtime);
  }

  it("athrow 命中当前帧的 catch-all 处理器", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "(Ljava/lang/Object;)I",
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x2a, 0xbf, 0x10, 0x09, 0xac],
          exceptions: [{ startPc: 0, endPc: 2, handlerPc: 2 }],
        },
      ],
    });

    const interpreter = interpreterFor(built);
    const exception = interpreter.runtime.allocateObject("java/lang/Object");
    expect(
      interpreter.invokeStatic("TestClass", "run", "(Ljava/lang/Object;)I", [exception]),
    ).toBe(9);
  });

  it("异常跨帧传播到调用方的异常表", () => {
    const built = buildClassWithMethods({
      methodRefs: [{ name: "fail", descriptor: "(Ljava/lang/Object;)V" }],
      methods: [
        {
          name: "fail",
          descriptor: "(Ljava/lang/Object;)V",
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x2a, 0xbf],
        },
        {
          name: "run",
          descriptor: "(Ljava/lang/Object;)I",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRef }) => [
            0x2a, // aload_0
            0xb8, 0x00, methodRef("fail", "(Ljava/lang/Object;)V"),
            0x03, 0xac, // iconst_0; ireturn（正常路径）
            0x10, 0x08, 0xac, // handler：bipush 8; ireturn
          ],
          exceptions: [{ startPc: 0, endPc: 4, handlerPc: 6 }],
        },
      ],
    });

    const interpreter = interpreterFor(built);
    const exception = interpreter.runtime.allocateObject("java/lang/Object");
    expect(
      interpreter.invokeStatic("TestClass", "run", "(Ljava/lang/Object;)I", [exception]),
    ).toBe(8);
  });

  it("带 catchType 的处理器只在类型匹配时生效", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "(Ljava/lang/Object;)I",
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x2a, 0xbf, 0x10, 0x07, 0xac],
          exceptions: [
            { startPc: 0, endPc: 2, handlerPc: 2, catchType: "java/lang/Object" },
          ],
        },
      ],
    });

    const interpreter = interpreterFor(built);
    const exception = interpreter.runtime.allocateObject("java/lang/Object");
    expect(
      interpreter.invokeStatic("TestClass", "run", "(Ljava/lang/Object;)I", [exception]),
    ).toBe(7);
  });

  it("没有处理器时抛出未捕获异常", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "(Ljava/lang/Object;)V",
          maxStack: 1,
          maxLocals: 1,
          code: () => [0x2a, 0xbf],
        },
      ],
    });
    const interpreter = interpreterFor(built);
    const exception = interpreter.runtime.allocateObject("java/lang/Object");
    expect(() =>
      interpreter.invokeStatic("TestClass", "run", "(Ljava/lang/Object;)V", [exception]),
    ).toThrow(/未捕获异常：java\/lang\/Object/);
  });
});

describe("核心类库原生方法（M1.4 起步）", () => {
  it("Math.abs 静态原生方法", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0x10, 0xfb, // bipush -5
            0xb8, 0x00, methodRefTo("java/lang/Math", "abs", "(I)I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(5);
  });

  it("Object.hashCode 是实例原生方法", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("java/lang/Object"), // new Object
            0xb6, 0x00, methodRefTo("java/lang/Object", "hashCode", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBeGreaterThan(0);
  });

  it("System.arraycopy 拷贝数组", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 5,
          maxLocals: 2,
          code: ({ methodRefTo }) => [
            0x06, 0xbc, 0x0a, 0x4b, // a = new int[3]
            0x06, 0xbc, 0x0a, 0x4c, // b = new int[3]
            0x2a, 0x03, 0x10, 0x07, 0x4f, // a[0] = 7
            0x2a, 0x03, 0x2b, 0x03, 0x04, // a, 0, b, 0, 1
            0xb8, 0x00, methodRefTo("java/lang/System", "arraycopy", "(Ljava/lang/Object;ILjava/lang/Object;II)V"),
            0x2b, 0x03, 0x2e, // b[0]
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(7);
  });
});

describe("字符串与 Integer（M1.4）", () => {
  it("ldc 字符串常量与 String.length", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ stringConstant, methodRefTo }) => [
            0x12, stringConstant("hello"),
            0xb6, 0x00, methodRefTo("java/lang/String", "length", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(5);
  });

  it("String.charAt 返回字符码", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ stringConstant, methodRefTo }) => [
            0x12, stringConstant("abc"),
            0x04, // iconst_1
            0xb6, 0x00, methodRefTo("java/lang/String", "charAt", "(I)C"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(98);
  });

  it("String.equals 比较内容", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: ({ stringConstant, methodRefTo }) => [
            0x12, stringConstant("same"),
            0x12, stringConstant("same"),
            0xb6, 0x00, methodRefTo("java/lang/String", "equals", "(Ljava/lang/Object;)Z"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("StringBuffer.append 链与 toString", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, methodRefTo, stringConstant }) => [
            0xbb, 0x00, classIndex("java/lang/StringBuffer"),
            0x59, // dup
            0xb7, 0x00, methodRefTo("java/lang/StringBuffer", "<init>", "()V"),
            0x12, stringConstant("a"),
            0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;"),
            0x12, stringConstant("b"),
            0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;"),
            0xb6, 0x00, methodRefTo("java/lang/StringBuffer", "toString", "()Ljava/lang/String;"),
            0xb6, 0x00, methodRefTo("java/lang/String", "length", "()I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(2);
  });

  it("Integer.parseInt 解析字符串", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ stringConstant, methodRefTo }) => [
            0x12, stringConstant("123"),
            0xb8, 0x00, methodRefTo("java/lang/Integer", "parseInt", "(Ljava/lang/String;)I"),
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(123);
  });
});

describe("M1.4 补充指令与字符串", () => {
  it("ifnonnull 对非空引用分支", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ stringConstant }) => [
            0x12, stringConstant("x"),
            0xc7, 0x00, 0x05,
            0x03,
            0xac,
            0x04,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("String.getBytes().length", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo, stringConstant }) => [
            0x12, stringConstant("AB"),
            0xb6, 0x00, methodRefTo("java/lang/String", "getBytes", "()[B"),
            0xbe,
            0xac,
          ],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(2);
  });
});

describe("M2 指令补充", () => {
  it("ixor / iand / ior", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 0,
          code: () => [0x06, 0x05, 0x82, 0xac], // 3 ^ 2
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(1);
  });

  it("i2b 截断到有符号字节", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: () => [0x10, 0xff, 0x91, 0xac],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(-1);
  });

  it("dup2 复制 long 的两个槽位", () => {
    const built = buildClassWithMethods({
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 4,
          maxLocals: 0,
          code: () => [0x0a, 0x5c, 0x88, 0x60, 0xac],
        },
      ],
    });
    expect(load(built).invokeStatic("TestClass", "run", "()I")).toBe(2);
  });
});
