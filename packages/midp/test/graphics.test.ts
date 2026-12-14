import { describe, expect, it } from "vitest";
import { Graphics, Surface } from "../src/index.ts";

function pixel(surface: Surface, x: number, y: number): number[] {
  const index = (y * surface.width + x) * 4;
  return [
    surface.pixels[index],
    surface.pixels[index + 1],
    surface.pixels[index + 2],
    surface.pixels[index + 3],
  ];
}

function makeGraphics(): { graphics: Graphics; surface: Surface } {
  const surface = new Surface(16, 16);
  const graphics = new Graphics(surface);
  graphics.setColor(0xff0000);
  return { graphics, surface };
}

describe("Graphics", () => {
  it("fillRect 写入 RGBA 且不越界", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillRect(2, 3, 4, 5);

    expect(pixel(surface, 2, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 1, 3)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 6, 7)).toEqual([0, 0, 0, 0]);
  });

  it("setClip 限制绘制区域", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 8, 8);
    graphics.fillRect(0, 0, 16, 16);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 8, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 0, 8)).toEqual([0, 0, 0, 0]);
  });

  it("translate 平移绘制坐标", () => {
    const { graphics, surface } = makeGraphics();
    graphics.translate(4, 4);
    graphics.fillRect(0, 0, 2, 2);

    expect(pixel(surface, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it("drawLine 画对角线", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawLine(0, 0, 5, 5);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 3, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 0, 5)).toEqual([0, 0, 0, 0]);
  });

  it("drawRect 只画边框，且覆盖 (width+1)×(height+1)", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawRect(1, 1, 6, 6);

    // 规范：边框从 (x,y) 画到 (x+width, y+height)，两端都含
    expect(pixel(surface, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 1, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 3, 3)).toEqual([0, 0, 0, 0]);
    // 框外不应被画到
    expect(pixel(surface, 8, 8)).toEqual([0, 0, 0, 0]);
  });

  it("drawRect 宽或高为负时不画", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawRect(1, 1, -3, 5);
    expect(pixel(surface, 1, 1)).toEqual([0, 0, 0, 0]);
  });

  it("fillTriangle 填充内部", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillTriangle(0, 0, 8, 0, 0, 8);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 2, 2)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([0, 0, 0, 0]);
  });

  it("clipRect 与已有裁剪区求交", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 10, 10);
    graphics.clipRect(5, 5, 10, 10);
    graphics.fillRect(0, 0, 16, 16);

    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 4, 5)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 9, 9)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 10, 10)).toEqual([0, 0, 0, 0]);
  });

  it("setColor 与 getColor", () => {
    const { graphics } = makeGraphics();
    graphics.setColor(0x123456);
    expect(graphics.getColor()).toBe(0x123456);
  });
});
