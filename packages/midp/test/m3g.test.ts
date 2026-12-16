import {
  ClassFile,
  Interpreter,
  diagnostics,
  type Runtime,
} from "@gausszhou/j2me-cldc";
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

  it("M3G 1.1 公共方法不再落入 UnsupportedOperationException 桩", () => {
    const { runtime, interpreter } = harness();
    diagnostics.clear();

    const group = runtime.allocateObject(GROUP);
    interpreter.invokeVirtual(group, "<init>", "()V");
    const copy = interpreter.invokeVirtual(group, "duplicate", "()Ljavax/microedition/m3g/Object3D;")!;
    expect(copy).not.toBe(0);
    expect(copy).not.toBe(group);

    const ray = runtime.allocateObject(RAY_INTERSECTION);
    interpreter.invokeVirtual(ray, "<init>", "()V");
    expect(interpreter.invokeVirtual(ray, "getNormalZ", "()F")).toBe(1);

    const properties = interpreter.invokeStatic(GRAPHICS_3D, "getProperties", "()Ljava/util/Hashtable;")!;
    expect(properties).not.toBe(0);
    expect(diagnostics.snapshotOf("m3g")).toEqual([]);
    expect(M3G_UNSUPPORTED_MESSAGE).toContain("M3G");
  });

  it("Java 字节码调用 M3G 抛出的异常可被 catch 捕获", () => {
    const { runtime, interpreter } = harness();
    const loader = `${M3G_PACKAGE}/Loader`;
    const caught = buildClassWithMethods({
      name: "M3gCaught",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 2,
          maxLocals: 1,
          code: (ctx) => {
            const load = ctx.methodRefTo(
              loader,
              "load",
              "([BI)[Ljavax/microedition/m3g/Object3D;",
            );
            return [
              0x01, // aconst_null
              0x03, // iconst_0
              0xb8, // invokestatic Loader.load(null, 0)
              (load >>> 8) & 0xff,
              load & 0xff,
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
              endPc: 6,
              handlerPc: 8,
              catchType: "java/lang/RuntimeException",
            },
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(caught.bytes));
    expect(interpreter.invokeStatic("M3gCaught", "run", "()I")).toBe(1);
  });
});
