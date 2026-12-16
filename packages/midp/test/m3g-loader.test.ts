import { Interpreter, JavaException, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Image, installLcdui } from "../src/index.ts";
import { buildStaticSceneM3g } from "./helpers/m3gFixture.ts";

const P = "javax/microedition/m3g";
const LOADER = `${P}/Loader`;
const GRAPHICS3D = `${P}/Graphics3D`;

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(16, 16));
  const vm = new Interpreter(runtime);
  return { runtime, vm };
}

function byteArrayHandle(runtime: Runtime, bytes: Uint8Array): number {
  const handle = runtime.allocateArray("B", bytes.length);
  runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
  return handle;
}

describe("M3G Loader 静态场景", () => {
  it("加载未压缩 .m3g 场景并渲染到 Image 目标", () => {
    const h = harness();
    const bytes = buildStaticSceneM3g();
    const data = byteArrayHandle(h.runtime, bytes);
    const result = h.vm.invokeStatic(
      LOADER,
      "load",
      "([BI)[Ljavax/microedition/m3g/Object3D;",
      [data, 0],
    )!;
    const roots = h.runtime.arrayAt(result).values;
    expect(roots).toHaveLength(1);
    const world = roots[0]!;
    expect(h.runtime.classNameOf(world)).toBe(`${P}/World`);

    const target = h.vm.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [16, 16],
    )!;
    const graphics = h.vm.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    const g3d = h.vm.invokeStatic(GRAPHICS3D, "getInstance", `()L${GRAPHICS3D};`)!;
    h.vm.invokeVirtual(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
    h.vm.invokeVirtual(g3d, "render", `(L${P}/World;)V`, [world]);
    h.vm.invokeVirtual(g3d, "releaseTarget", "()V");

    const pixels = h.runtime.hostAt<Image>(target).pixels;
    const center = (8 * 16 + 8) * 4;
    expect([...pixels.slice(center, center + 4)]).toEqual([255, 255, 0, 255]);
  });

  it("加载 ZLib 压缩 section 的 .m3g 场景", () => {
    const h = harness();
    const bytes = buildStaticSceneM3g({ compressed: true, color: [0, 255, 0, 255] });
    const data = byteArrayHandle(h.runtime, bytes);
    const result = h.vm.invokeStatic(
      LOADER,
      "load",
      "([BI)[Ljavax/microedition/m3g/Object3D;",
      [data, 0],
    )!;
    expect(h.runtime.arrayAt(result).values).toHaveLength(1);
    const world = h.runtime.arrayAt(result).values[0]!;
    const target = h.vm.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [16, 16],
    )!;
    const graphics = h.vm.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    const g3d = h.vm.invokeStatic(GRAPHICS3D, "getInstance", `()L${GRAPHICS3D};`)!;
    h.vm.invokeVirtual(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
    h.vm.invokeVirtual(g3d, "render", `(L${P}/World;)V`, [world]);
    h.vm.invokeVirtual(g3d, "releaseTarget", "()V");
    const pixels = h.runtime.hostAt<Image>(target).pixels;
    const center = (8 * 16 + 8) * 4;
    expect([...pixels.slice(center, center + 4)]).toEqual([0, 255, 0, 255]);
  });

  it("损坏文件抛 Java IOException；非法 offset 抛 IndexOutOfBoundsException", () => {
    const h = harness();
    const bytes = buildStaticSceneM3g();
    bytes[0] = 0;
    const data = byteArrayHandle(h.runtime, bytes);
    let error: unknown;
    try {
      h.vm.invokeStatic(LOADER, "load", "([BI)[Ljavax/microedition/m3g/Object3D;", [data, 0]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(JavaException);
    const handle = (error as JavaException).handle;
    expect(h.runtime.classNameOf(handle)).toBe("java/io/IOException");
    expect(h.runtime.messageOf(handle) ?? "").toContain("M3G");

    const good = byteArrayHandle(h.runtime, buildStaticSceneM3g());
    let offsetError: unknown;
    try {
      h.vm.invokeStatic(LOADER, "load", "([BI)[Ljavax/microedition/m3g/Object3D;", [good, 99999]);
    } catch (caught) {
      offsetError = caught;
    }
    expect(offsetError).toBeInstanceOf(JavaException);
    expect(h.runtime.classNameOf((offsetError as JavaException).handle)).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
  });
});
