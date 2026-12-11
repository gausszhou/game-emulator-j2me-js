import { describe, expect, it } from "vitest";
import { Font, Graphics, Surface } from "../src/index.ts";

function pixel(surface: Surface, x: number, y: number): number {
  return surface.pixels[(y * surface.width + x) * 4 + 3];
}

function makeGraphics(): { graphics: Graphics; surface: Surface } {
  const surface = new Surface(32, 32);
  const graphics = new Graphics(surface);
  graphics.setColor(0xffffff);
  return { graphics, surface };
}

describe("Font", () => {
  it("默认字体度量", () => {
    const font = Font.getDefaultFont();
    expect(font.getHeight()).toBe(8);
    expect(font.getBaselinePosition()).toBe(7);
    expect(font.charWidth("A")).toBe(6);
    expect(font.stringWidth("AB")).toBe(12);
    expect(font.glyphHeight).toBe(7);
  });

  it("getFont 暂时返回默认字体", () => {
    expect(Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD, Font.SIZE_LARGE)).toBe(
      Font.getDefaultFont(),
    );
  });
});

describe("Graphics.drawString", () => {
  it("把点阵字形画到 surface 上", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawString("A", 0, 0);

    // 'A' 的第 0 列 = 0x7C：bit 2–6
    expect(pixel(surface, 0, 2)).toBe(255);
    expect(pixel(surface, 0, 0)).toBe(0);
    // 第 1 列 = 0x12：bit 1、4
    expect(pixel(surface, 1, 1)).toBe(255);
    expect(pixel(surface, 1, 4)).toBe(255);
    expect(pixel(surface, 4, 2)).toBe(255);
  });

  it("RIGHT | BOTTOM 锚点按文本尺寸对齐", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawString("AB", 20, 20, Graphics.RIGHT | Graphics.BOTTOM);

    // 文本 12×8，右下角在 (20,20)，左上角是 (8,12)
    expect(pixel(surface, 8, 14)).toBe(255);
    expect(pixel(surface, 20, 20)).toBe(0);
  });

  it("translate 影响文本位置", () => {
    const { graphics, surface } = makeGraphics();
    graphics.translate(3, 3);
    graphics.drawString("A", 0, 0);
    expect(pixel(surface, 3, 5)).toBe(255);
  });

  it("clip 会裁掉文本超出部分", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 1, 8);
    graphics.drawString("A", 0, 0);

    expect(pixel(surface, 0, 2)).toBe(255); // 第 0 列在裁剪区内
    expect(pixel(surface, 1, 1)).toBe(0); // 第 1 列被裁掉
  });
});
