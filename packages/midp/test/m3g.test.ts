import {
  ClassFile,
  Interpreter,
  JavaException,
  diagnostics,
  type Runtime,
} from "@gausszhou/j2me-jvm";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { M3G_CLASSES, M3G_PACKAGE, M3G_UNSUPPORTED_MESSAGE } from "../src/m3g/spec.ts";
import { DisplayHost, installLcdui, installM3g } from "../src/index.ts";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

const GRAPHICS_3D = `${M3G_PACKAGE}/Graphics3D`;
const RAY_INTERSECTION = `${M3G_PACKAGE}/RayIntersection`;
const GROUP = `${M3G_PACKAGE}/Group`;

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(240, 320));
  const interpreter = new Interpreter(runtime);
  return { runtime, interpreter };
}

describe("M3G-1 类形状与优雅失败（JSR-184）", () => {
  it("安装 JSR-184 M3G 1.1 全部 30 个公共类与继承层次", () => {
    const { runtime } = harness();
    expect(M3G_CLASSES).toHaveLength(30);
    expect(M3G_CLASSES.map((spec) => spec.name)).toEqual(
      [
        "AnimationController",
        "AnimationTrack",
        "Appearance",
        "Background",
        "Camera",
        "CompositingMode",
        "Fog",
        "Graphics3D",
        "Group",
        "Image2D",
        "IndexBuffer",
        "KeyframeSequence",
        "Light",
        "Loader",
        "Material",
        "Mesh",
        "MorphingMesh",
        "Node",
        "Object3D",
        "PolygonMode",
        "RayIntersection",
        "SkinnedMesh",
        "Sprite3D",
        "Texture2D",
        "Transform",
        "Transformable",
        "TriangleStripArray",
        "VertexArray",
        "VertexBuffer",
        "World",
      ].sort(),
    );

    for (const spec of M3G_CLASSES) {
      const fullName = `${M3G_PACKAGE}/${spec.name}`;
      const classFile = runtime.getClass(fullName);
      expect(classFile, fullName).toBeDefined();
      expect(classFile?.superName, `${fullName} 父类`).toBe(spec.superName);
      expect(Boolean((classFile?.accessFlags ?? 0) & 0x0400), `${fullName} 抽象标记`).toBe(
        Boolean(spec.abstract),
      );
      for (const descriptor of spec.constructors ?? []) {
        expect(
          classFile?.methods.some((method) => method.name === "<init>" && method.descriptor === descriptor),
          `${fullName}.<init>${descriptor}`,
        ).toBe(true);
      }
      for (const [name, descriptor] of spec.methods ?? []) {
        expect(
          classFile?.methods.some((method) => method.name === name && method.descriptor === descriptor),
          `${fullName}.${name}${descriptor}`,
        ).toBe(true);
      }
    }
    // 重复安装必须幂等。
    expect(() => installM3g(runtime)).not.toThrow();
  });

  it("静态常量按 M3G 规范赋值", () => {
    const { runtime } = harness();
    for (const spec of M3G_CLASSES) {
      const fullName = `${M3G_PACKAGE}/${spec.name}`;
      for (const [name, value] of spec.fields ?? []) {
        expect(runtime.getStatic(runtime.staticKey(fullName, name, "I")), `${fullName}.${name}`).toBe(value);
      }
    }
    expect(runtime.getStatic(runtime.staticKey(GRAPHICS_3D, "TRUE_COLOR", "I"))).toBe(8);
    expect(runtime.getStatic(runtime.staticKey(GRAPHICS_3D, "OVERWRITE", "I"))).toBe(16);
    expect(runtime.getStatic(runtime.staticKey(`${M3G_PACKAGE}/Material`, "DIFFUSE", "I"))).toBe(2048);
    expect(runtime.getStatic(runtime.staticKey(`${M3G_PACKAGE}/Node`, "NONE", "I"))).toBe(144);
  });

  it("调用 M3G 构造器/方法抛可读 UnsupportedOperationException 并记录诊断", () => {
    const { runtime, interpreter } = harness();
    diagnostics.clear();

    let error: unknown;
    try {
      const group = runtime.allocateObject(GROUP);
      interpreter.invokeVirtual(group, "duplicate", "()Ljavax/microedition/m3g/Object3D;");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(JavaException);
    const handle = (error as JavaException).handle;
    expect(runtime.classNameOf(handle)).toBe("java/lang/UnsupportedOperationException");
    const message = runtime.messageOf(handle) ?? "";
    expect(message).toContain(M3G_UNSUPPORTED_MESSAGE);
    expect(message).toContain("Object3D.duplicate");

    const ray = runtime.allocateObject(RAY_INTERSECTION);
    expect(() => interpreter.invokeVirtual(ray, "<init>", "()V")).toThrow(JavaException);

    const events = diagnostics.snapshotOf("m3g");
    expect(events.length).toBeGreaterThanOrEqual(2);
    const last = events.at(-1)!;
    expect(last.level).toBe("error");
    expect(last.message).toBe(M3G_UNSUPPORTED_MESSAGE);
    expect(last.data).toMatchObject({
      className: RAY_INTERSECTION,
      method: "<init>",
      descriptor: "()V",
    });
  });

  it("Java 字节码调用 M3G 时未捕获异常带明确提示，catch 可接住降级", () => {
    const { runtime, interpreter } = harness();
    diagnostics.clear();

    const uncaught = buildClassWithMethods({
      name: "M3gUncaught",
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 0,
          code: (ctx) => {
            const classRef = ctx.classIndex(GROUP);
            const ctor = ctx.methodRefTo(GROUP, "<init>", "()V");
            const duplicate = ctx.methodRefTo(
              GROUP,
              "duplicate",
              "()Ljavax/microedition/m3g/Object3D;",
            );
            return [
              0xbb, (classRef >>> 8) & 0xff, classRef & 0xff,
              0x59,
              0xb7, (ctor >>> 8) & 0xff, ctor & 0xff,
              0xb6, (duplicate >>> 8) & 0xff, duplicate & 0xff,
              0x57,
              0xb1,
            ];
          },
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(uncaught.bytes));

    let thrown: unknown;
    try {
      interpreter.invokeStatic("M3gUncaught", "run", "()V");
    } catch (caught) {
      thrown = caught;
    }
    expect(thrown).toBeInstanceOf(Error);
    const text = (thrown as Error).message;
    expect(text).toContain("未捕获异常：java/lang/UnsupportedOperationException");
    expect(text).toContain(M3G_UNSUPPORTED_MESSAGE);

    const caught = buildClassWithMethods({
      name: "M3gCaught",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 1,
          code: (ctx) => {
            const classRef = ctx.classIndex(GROUP);
            const ctor = ctx.methodRefTo(GROUP, "<init>", "()V");
            const duplicate = ctx.methodRefTo(
              GROUP,
              "duplicate",
              "()Ljavax/microedition/m3g/Object3D;",
            );
            return [
              0xbb, (classRef >>> 8) & 0xff, classRef & 0xff,
              0x59,
              0xb7, (ctor >>> 8) & 0xff, ctor & 0xff,
              0xb6, (duplicate >>> 8) & 0xff, duplicate & 0xff,
              0x57, // pop
              0x03, // iconst_0
              0xac, // ireturn
              0x57, // handler: pop
              0x04, // iconst_1
              0xac, // ireturn
            ];
          },
          exceptions: [
            {
              startPc: 0,
              endPc: 11,
              handlerPc: 13,
              catchType: "java/lang/RuntimeException",
            },
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(caught.bytes));
    expect(interpreter.invokeStatic("M3gCaught", "run", "()I")).toBe(1);

    const events = diagnostics.snapshotOf("m3g");
    expect(events.at(-1)?.data).toMatchObject({
      className: `${M3G_PACKAGE}/Object3D`,
      method: "duplicate",
      descriptor: "()Ljavax/microedition/m3g/Object3D;",
    });
  });
});
