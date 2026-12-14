import { describe, expect, it } from "vitest";
import { sharpenGlyphs, slantGlyphs, type GlyphBuffer } from "../src/emulator/textPainter.ts";

/**
 * 点阵字体的粗体和斜体必须在位图上做。
 *
 * 交给浏览器的 CSS 合成时，12px 点阵会被描边加宽成带灰边的 2–3px 笔画，
 * 再二值化就糊了——待机界面的大号时钟就是活例子。
 */
function glyph(width: number, height: number, points: Array<[number, number]>): GlyphBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y] of points) data[(y * width + x) * 4 + 3] = 255;
  return { width, height, data };
}

function alphaAt(image: GlyphBuffer, x: number, y: number): number {
  return image.data[(y * image.width + x) * 4 + 3] ?? 0;
}

describe("点阵字形：二值化与粗体", () => {
  it("抗锯齿灰边被清掉，达到阈值的像素变成实心白", () => {
    const image = glyph(3, 1, []);
    image.data[3] = 95;
    image.data[7] = 96;
    sharpenGlyphs(image, false);
    expect(alphaAt(image, 0, 0)).toBe(0);
    expect(alphaAt(image, 1, 0)).toBe(255);
    expect([...image.data.slice(4, 7)]).toEqual([255, 255, 255]);
  });

  it("粗体把每个像素向右多占 1px，且不会连锁加粗", () => {
    const image = glyph(4, 1, [[0, 0]]);
    sharpenGlyphs(image, true);
    expect([0, 1, 2, 3].map((x) => alphaAt(image, x, 0))).toEqual([255, 255, 0, 0]);
  });

  it("不加粗时像素位置不变", () => {
    const image = glyph(4, 1, [[1, 0]]);
    sharpenGlyphs(image, false);
    expect([0, 1, 2, 3].map((x) => alphaAt(image, x, 0))).toEqual([0, 255, 0, 0]);
  });
});

describe("点阵字形：斜体", () => {
  it("每行按高度向右错位，底行不动", () => {
    const image = glyph(6, 12, [[0, 0], [0, 11]]);
    slantGlyphs(image);
    // 顶行右移 round(11 * 0.2) = 2
    expect(alphaAt(image, 2, 0)).toBe(255);
    // 底行不移动
    expect(alphaAt(image, 0, 11)).toBe(255);
    expect(alphaAt(image, 2, 11)).toBe(0);
  });

  it("斜体不改变位图尺寸", () => {
    const image = glyph(8, 12, [[0, 0]]);
    slantGlyphs(image);
    expect(image.width).toBe(8);
    expect(image.height).toBe(12);
  });
});
