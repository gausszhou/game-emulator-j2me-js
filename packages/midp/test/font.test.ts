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

  it("getFont 按 face/style/size 返回不同实例，同参数复用", () => {
    const plain = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM);
    const bold = Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD, Font.SIZE_LARGE);

    // MEDIUM 是默认尺寸，应该与默认字体是同一套度量。
    expect(plain.getHeight()).toBe(Font.getDefaultFont().getHeight());
    expect(bold).not.toBe(plain);
    expect(bold.isBold()).toBe(true);
    expect(bold.getHeight()).toBeGreaterThan(plain.getHeight());
    // 同参数必须复用同一个实例，否则 setFont/getFont 无法互相比较。
    expect(Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD, Font.SIZE_LARGE)).toBe(bold);
  });

  it("SMALL / LARGE 的行高按比例变化", () => {
    const small = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_SMALL);
    const medium = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM);
    const large = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_LARGE);
    expect(small.getHeight()).toBeLessThan(medium.getHeight());
    expect(large.getHeight()).toBeGreaterThan(medium.getHeight());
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
