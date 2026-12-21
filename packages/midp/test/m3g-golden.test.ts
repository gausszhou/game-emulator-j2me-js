import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DisplayHost, Image, decodePng, installLcdui } from "../src/index.ts";
import { buildStaticSceneM3g } from "./helpers/m3gFixture.ts";

const P = "javax/microedition/m3g";
const goldenPath = join(process.cwd(), "tests", "goldens", "m3g-static.png");
const WIDTH = 240;
const HEIGHT = 320;

/**
 * M3G-2 静态场景 golden：`.m3g` Loader → 场景图 → 相机 → 软件光栅器。
 *
 * golden 覆盖了整条链路而不是某个单项：任何变换、裁剪、z-buffer、背景清屏
 * 或像素写入顺序的回归都会立刻体现在这里。更新 golden 必须用
 * `node scripts/m3g-golden.mjs`，并人工确认画面变化是预期的。
 */
function renderScene(runtime: Runtime): Image {
  const vm = new Interpreter(runtime);
  const bytes = buildStaticSceneM3g();
  const data = runtime.allocateArray("B", bytes.length);
  runtime.arrayAt(data).values.splice(0, bytes.length, ...bytes);
  const roots = vm.invokeStatic(`${P}/Loader`, "load", "([BI)[Ljavax/microedition/m3g/Object3D;", [data, 0])!;
  const world = runtime.arrayAt(roots).values[0]!;
  const target = vm.invokeStatic(
    "javax/microedition/lcdui/Image",
    "createImage",
    "(II)Ljavax/microedition/lcdui/Image;",
    [WIDTH, HEIGHT],
  )!;
  const graphics = vm.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
  const g3d = vm.invokeStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
  vm.invokeVirtual(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
  vm.invokeVirtual(g3d, "render", `(L${P}/World;)V`, [world]);
  vm.invokeVirtual(g3d, "releaseTarget", "()V");
  return runtime.hostAt<Image>(target);
}

describe.skipIf(!existsSync(goldenPath))("M3G-2 静态场景 golden", () => {
  it("240×320 首帧与 golden 逐像素一致", () => {
    const runtime = createRuntime();
    installLcdui(runtime, new DisplayHost(WIDTH, HEIGHT));
    const image = renderScene(runtime);
    const golden = decodePng(new Uint8Array(readFileSync(goldenPath)));
    expect(golden.width).toBe(WIDTH);
    expect(golden.height).toBe(HEIGHT);
    let mismatch = -1;
    for (let i = 0; i < image.pixels.length; i += 1) {
      if (image.pixels[i] !== golden.pixels[i]) {
        mismatch = i;
        break;
      }
    }
    expect(mismatch).toBe(-1);
  });
});
