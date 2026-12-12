import { describe, expect, it } from "vitest";
import { Graphics, Image, Surface } from "../src/index.ts";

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

  it("TRANS_MIRROR 水平翻转", () => {
    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.drawRegion(makeImage(), 0, 0, 2, 2, 2, 0, 0);
    expect(pixel(surface, 0, 0)).toEqual([0, 255, 0]);
    expect(pixel(surface, 1, 0)).toEqual([255, 0, 0]);
  });
});
