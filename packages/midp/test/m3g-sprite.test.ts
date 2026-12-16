import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Image, installLcdui } from "../src/index.ts";

const P = "javax/microedition/m3g";

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(16, 16));
  const vm = new Interpreter(runtime);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    vm.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeStatic(className, name, descriptor, args);
  const array = (type: string, values: number[]) => {
    const handle = runtime.allocateArray(type, values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  return { runtime, make, call, callStatic, array };
}

function render(h: ReturnType<typeof harness>, world: number) {
  const target = h.callStatic(
    "javax/microedition/lcdui/Image",
    "createImage",
    "(II)Ljavax/microedition/lcdui/Image;",
    [16, 16],
  )!;
  const graphics = h.call(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
  const g3d = h.callStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
  h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
  h.call(g3d, "render", `(L${P}/World;)V`, [world]);
  h.call(g3d, "releaseTarget", "()V");
  return h.runtime.hostAt<Image>(target).pixels;
}

describe("M3G-3 Sprite3D", () => {
  it("按屏幕对齐方式绘制，并支持裁剪", () => {
    const h = harness();
    const image = h.make(`${P}/Image2D`, "(III[B)V", [
      100,
      4,
      4,
      h.array("B", [
        255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255,
        255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255,
        0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 0, 255, 255, 255, 0, 255,
        0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 0, 255, 255, 255, 0, 255,
      ]),
    ]);
    const sprite = h.make(`${P}/Sprite3D`, `(ZL${P}/Image2D;L${P}/Appearance;)V`, [0, image, 0]);
    h.call(sprite, "setCrop", "(IIII)V", [0, 0, 4, 4]);
    h.call(sprite, "setTranslation", "(FFF)V", [0, 0, -3]);

    const camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
    const background = h.make(`${P}/Background`);
    h.call(background, "setColor", "(I)V", [0xff000000]);
    const world = h.make(`${P}/World`);
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [sprite]);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
    h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);

    const pixels = render(h, world);
    const center = (8 * 16 + 8) * 4;
    // 4×4 的 sprite 覆盖中心附近；左上角是红色、右下角是黄色。
    expect([...pixels.slice(center, center + 3)]).not.toEqual([0, 0, 0]);
    const redish = [...pixels].some((_, index) => index % 4 === 0 && pixels[index]! > 200);
    const greenish = [...pixels].some((_, index) => index % 4 === 1 && pixels[index]! > 200);
    expect(redish).toBe(true);
    expect(greenish).toBe(true);

    // 只裁左上角 1×1（红色）时，中心像素应变红。
    h.call(sprite, "setCrop", "(IIII)V", [0, 0, 1, 1]);
    const cropped = render(h, world);
    expect(cropped[center]!).toBeGreaterThan(200);
    expect(cropped[center + 1]!).toBeLessThan(60);
  });
});
