import { ClassFile, Interpreter, Runtime } from "../src/index.ts";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "./helpers/classfile.ts";

/**
 * 类初始化顺序与类字面量语义：
 * - 子类初始化前必须先完成父类 <clinit>；
 * - 同一个类的 Class 对象在 ldc、getClass、Class.forName 之间必须是同一实例；
 * - <clinit> 只执行一次，且由 getstatic/putstatic/new/invokestatic 触发。
 */
function define(runtime: Runtime, built: ReturnType<typeof buildClassWithMethods>): void {
  runtime.defineClass(ClassFile.parse(built.bytes));
}

describe("JVM 类初始化顺序", () => {
  it("首次访问子类静态字段时先执行父类 <clinit>，且各执行一次", () => {
    const runtime = new Runtime([]);
    define(runtime, buildClassWithMethods({
      name: "java/lang/Object",
      methods: [],
    }));
    // Object 的 superName 自引用不影响初始化（会被 initializing 环挡住）。
    define(runtime, buildClassWithMethods({
      name: "Parent",
      superClass: "java/lang/Object",
      fields: [{ name: "value", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<clinit>",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 0,
          code: ({ fieldRefTo, intConstant }) => [
            0x12, intConstant(7),
            0xb3, 0x00, fieldRefTo("Parent", "value", "I"),
            0xb1,
          ],
        },
      ],
    }));
    define(runtime, buildClassWithMethods({
      name: "Child",
      superClass: "Parent",
      fields: [{ name: "own", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<clinit>",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 0,
          code: ({ fieldRefTo, intConstant }) => [
            // 子类 <clinit> 读取父类字段，此时父类应已初始化完成，值为 7。
            0xb2, 0x00, fieldRefTo("Parent", "value", "I"),
            0x12, intConstant(1),
            0x60,
            0xb3, 0x00, fieldRefTo("Child", "own", "I"),
            0xb1,
          ],
        },
        {
          name: "own",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRefTo }) => [
            0xb2, 0x00, fieldRefTo("Child", "own", "I"),
            0xac,
          ],
        },
        {
          name: "parentValue",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRefTo }) => [
            0xb2, 0x00, fieldRefTo("Parent", "value", "I"),
            0xac,
          ],
        },
      ],
    }));
    const interpreter = new Interpreter(runtime);
    expect(interpreter.invokeStatic("Child", "own", "()I")).toBe(8);
    expect(interpreter.invokeStatic("Child", "parentValue", "()I")).toBe(7);
    expect(interpreter.invokeStatic("Child", "own", "()I")).toBe(8);
  });
});

describe("JVM 类对象缓存", () => {
  it("ldc Class、Object.getClass 与 Class.forName 返回同一个 Class 实例", () => {
    const runtime = new Runtime([{
      name: "test-classlib",
      classes: () => [],
      install: (rt) => {
        rt.defineCoreClass(ClassFile.parse(buildClassWithMethods({
          name: "java/lang/Object",
          methods: [
            {
              name: "<init>",
              descriptor: "()V",
              maxStack: 0,
              maxLocals: 1,
              code: () => [0xb1],
            },
            {
              name: "getClass",
              descriptor: "()Ljava/lang/Class;",
              access: 0x0101,
              maxStack: 0,
              maxLocals: 1,
              code: () => [0xb1],
            },
          ],
        }).bytes));
        rt.defineCoreClass(ClassFile.parse(buildClassWithMethods({
          name: "java/lang/Class",
          superClass: "java/lang/Object",
          methods: [
            {
              name: "forName",
              descriptor: "(Ljava/lang/String;)Ljava/lang/Class;",
              access: 0x0109,
              maxStack: 1,
              maxLocals: 1,
              code: () => [0xb1],
            },
          ],
        }).bytes));
        rt.registerNative("java/lang/Object", "getClass", "()Ljava/lang/Class;", (r, args) =>
          r.classObject(r.classNameOf(args[0])),
        );
        rt.registerNative(
          "java/lang/Class",
          "forName",
          "(Ljava/lang/String;)Ljava/lang/Class;",
          (r, args) => {
            const requested = r.stringAt(args[0]);
            const internal = requested.startsWith("[") ? requested : requested.replace(/\./g, "/");
            return r.classObject(internal);
          },
        );
      },
    }]);
    define(runtime, buildClassWithMethods({
      name: "Probe",
      superClass: "java/lang/Object",
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "literal",
          descriptor: "()Ljava/lang/Class;",
          maxStack: 1,
          maxLocals: 0,
          code: ({ classIndex }) => [
            0x12, classIndex("Probe"),
            0xb0,
          ],
        },
        {
          name: "viaObject",
          descriptor: "()Ljava/lang/Class;",
          maxStack: 1,
          maxLocals: 1,
          code: ({ classIndex, methodRefTo }) => [
            0xbb, 0x00, classIndex("Probe"),
            0x59,
            0xb7, 0x00, methodRefTo("Probe", "<init>", "()V"),
            0xb6, 0x00, methodRefTo("java/lang/Object", "getClass", "()Ljava/lang/Class;"),
            0xb0,
          ],
        },
        {
          name: "viaForName",
          descriptor: "()Ljava/lang/Class;",
          maxStack: 1,
          maxLocals: 0,
          code: ({ stringConstant, methodRefTo }) => [
            0x12, stringConstant("Probe"),
            0xb8, 0x00, methodRefTo(
              "java/lang/Class",
              "forName",
              "(Ljava/lang/String;)Ljava/lang/Class;",
            ),
            0xb0,
          ],
        },
      ],
    }));
    const interpreter = new Interpreter(runtime);
    const literal = interpreter.invokeStatic("Probe", "literal", "()Ljava/lang/Class;");
    const viaObject = interpreter.invokeStatic("Probe", "viaObject", "()Ljava/lang/Class;");
    const viaForName = interpreter.invokeStatic("Probe", "viaForName", "()Ljava/lang/Class;");
    expect(literal).toBeDefined();
    expect(viaObject).toBe(literal);
    expect(viaForName).toBe(literal);
  });
});
