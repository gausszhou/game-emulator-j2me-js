import type { TextPainter } from "../../src/index.ts";

const TEST_CHAR_WIDTH = 6;
const TEST_HEIGHT = 8;

/**
 * 测试用的确定性文字绘制器：每个字符画一个等宽矩形块。
 *
 * 核心不再内置字形，生产路径由宿主注入 GameHanFont / 系统字体绘制器；
 * Node 单测需要可复现的像素时使用这套 6×8 度量的占位符。
 */
export const TEST_TEXT_PAINTER: TextPainter = {
  measure: (text, font) => [...text].length * TEST_CHAR_WIDTH * font.scale,
  charWidth: (_character, font) => Math.ceil(TEST_CHAR_WIDTH * font.scale),
  height: (font) => Math.round(TEST_HEIGHT * font.scale),
  baseline: (font) => Math.max(1, Math.round(TEST_HEIGHT * font.scale) - 1),
  paint(buffer, text, x, y, rgb, font, clip) {
    const advance = Math.ceil(TEST_CHAR_WIDTH * font.scale);
    const height = Math.round(TEST_HEIGHT * font.scale);
    const glyphWidth = Math.max(1, advance - 1);
    const glyphHeight = Math.max(1, height - 1);
    const clipLeft = clip?.x ?? 0;
    const clipTop = clip?.y ?? 0;
    const clipRight = clip ? clip.x + clip.width : buffer.width;
    const clipBottom = clip ? clip.y + clip.height : buffer.height;
    const red = (rgb >>> 16) & 0xff;
    const green = (rgb >>> 8) & 0xff;
    const blue = rgb & 0xff;

    const chars = [...text];
    for (let index = 0; index < chars.length; index += 1) {
      const charX = x + index * advance;
      for (let row = 0; row < glyphHeight; row += 1) {
        const targetY = y + row;
        if (targetY < clipTop || targetY >= clipBottom || targetY < 0 || targetY >= buffer.height) continue;
        for (let column = 0; column < glyphWidth; column += 1) {
          const targetX = charX + column;
          if (targetX < clipLeft || targetX >= clipRight || targetX < 0 || targetX >= buffer.width) continue;
          const offset = (targetY * buffer.width + targetX) * 4;
          buffer.pixels[offset] = red;
          buffer.pixels[offset + 1] = green;
          buffer.pixels[offset + 2] = blue;
          buffer.pixels[offset + 3] = 255;
        }
      }
    }
  },
};
