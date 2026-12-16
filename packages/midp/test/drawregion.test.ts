import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { Interpreter } from "@gausszhou/j2me-cldc";
import { DisplayHost, Graphics, Image, Surface, installLcdui } from "../src/index.ts";

function makeImage(): Image {
  const image = Image.createImage(2, 2);
  const colors = [
    [255, 0, 0], // 左上红
    [0, 255, 0], // 右上绿
    [0, 0, 255], // 左下蓝
    [255, 255, 255], // 右下白
  ];
  colors.forEach(([r, g, b], index) => {
    image.pixels[index * 4] = r;
    image.pixels[index * 4 + 1] = g;
    image.pixels[index * 4 + 2] = b;
    image.pixels[index * 4 + 3] = 255;
  });
  return image;
}

function pixel(surface: Surface, x: number, y: number): number[] {
  const at = (y * surface.width + x) * 4;
  return [surface.pixels[at], surface.pixels[at + 1], surface.pixels[at + 2]];
}

describe("Graphics.drawRegion（M4）", () => {
  it("TRANS_NONE 复制子区域", () => {
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    graphics.drawRegion(makeImage(), 0, 0, 2, 2, 0, 1, 1);
    expect(pixel(surface, 1, 1)).toEqual([255, 0, 0]);
    expect(pixel(surface, 2, 1)).toEqual([0, 255, 0]);
    expect(pixel(surface, 1, 2)).toEqual([0, 0, 255]);
  });

  it("drawRGB 按扫描行绘制，支持忽略 alpha", () => {
    const surface = new Surface(3, 2);
    const graphics = new Graphics(surface);
    graphics.drawRGB([0xffff0000, 0xff00ff00, 0xff0000ff, 0xffffffff], 0, 2, 0, 0, 2, 2, true);
    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0]);
    expect(pixel(surface, 1, 0)).toEqual([0, 255, 0]);
    expect(pixel(surface, 0, 1)).toEqual([0, 0, 255]);
    expect(pixel(surface, 2, 0)).toEqual([0, 0, 0]);

    const opaque = new Surface(1, 1);
    const other = new Graphics(opaque);
    other.drawRGB([0x00112233], 0, 1, 0, 0, 1, 1, false);
    expect(pixel(opaque, 0, 0)).toEqual([0x11, 0x22, 0x33]);
  });

  it("TRANS_MIRROR 水平翻转", () => {
    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.drawRegion(makeImage(), 0, 0, 2, 2, 2, 0, 0);
    expect(pixel(surface, 0, 0)).toEqual([0, 255, 0]);
    expect(pixel(surface, 1, 0)).toEqual([255, 0, 0]);
  });

  it("Java 侧 drawRegion/drawRGB 已注册原生方法且可绘制像素", () => {
    const runtime = createRuntime();
    installLcdui(runtime, new DisplayHost(16, 16));
    const interpreter = new Interpreter(runtime);
    const createImage = () =>
      interpreter.invokeStatic(
        "javax/microedition/lcdui/Image",
        "createImage",
        "(II)Ljavax/microedition/lcdui/Image;",
        [2, 2],
      )!;
    const target = createImage();
    const source = createImage();
    const sourceImage = runtime.hostAt<Image>(source);
    sourceImage.pixels.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const graphics = interpreter.invokeVirtual(
      target,
      "getGraphics",
      "()Ljavax/microedition/lcdui/Graphics;",
    )!;
    // 只铺满目标画布 (16x16)，画一个 2x2 区域到 (0,0)
    interpreter.invokeVirtual(
      graphics,
      "drawRegion",
      "(Ljavax/microedition/lcdui/Image;IIIIIIII)V",
      [source, 0, 0, 2, 2, 2, 0, 0, 20],
    );
    const pixels = runtime.hostAt<Image>(target).pixels;
    // transform=2 水平翻转：目标 (0,0) 来自源 (1,0)=绿
    expect([...pixels.slice(0, 4)]).toEqual([0, 255, 0, 255]);
    // drawRGB 覆盖 (0,0) 为 0x112233
    const array = runtime.allocateArray("I", 1);
    runtime.arrayAt(array).values[0] = 0xff112233;
    interpreter.invokeVirtual(graphics, "drawRGB", "([IIIIIIIZ)V", [array, 0, 1, 0, 0, 1, 1, 0]);
    expect([...pixels.slice(0, 3)]).toEqual([0x11, 0x22, 0x33]);
  });
});
