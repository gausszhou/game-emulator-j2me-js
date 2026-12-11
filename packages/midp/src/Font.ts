import {
  CLASSIC_5X7_GLYPHS,
  CLASSIC_5X7_GLYPH_HEIGHT,
  CLASSIC_5X7_GLYPH_WIDTH,
} from "./font/classic5x7.ts";

/**
 * LCDUI 的 `Font`：内置 5×7 点阵字体。
 *
 * M1.5 先只提供默认字体（等宽 6px 步进、8px 行高）。face/style/size 参数暂时
 * 忽略，统一返回默认字体；真机字体的差异在 COMPATIBILITY 里登记为已知偏差。
 */
export class Font {
  static readonly FACE_SYSTEM = 0;
  static readonly FACE_MONOSPACE = 1;
  static readonly FACE_PROPORTIONAL = 2;

  static readonly STYLE_PLAIN = 0;
  static readonly STYLE_BOLD = 1;
  static readonly STYLE_ITALIC = 2;
  static readonly STYLE_UNDERLINED = 4;

  static readonly SIZE_SMALL = 8;
  static readonly SIZE_MEDIUM = 0;
  static readonly SIZE_LARGE = 16;

  private static readonly DEFAULT = new Font();

  static getDefaultFont(): Font {
    return Font.DEFAULT;
  }

  static getFont(_face: number, _style: number, _size: number): Font {
    return Font.DEFAULT;
  }

  /** 一行的高度（含行距）。 */
  getHeight(): number {
    return 8;
  }

  getBaselinePosition(): number {
    return 7;
  }

  stringWidth(text: string): number {
    return text.length * this.charWidth("A");
  }

  charWidth(_character: string | number): number {
    return CLASSIC_5X7_GLYPH_WIDTH + 1;
  }

  /** 某个字符的 5 列点阵字节（超出 0–255 的按 8 位截断）。 */
  glyph(code: number): Uint8Array {
    const base = (code & 0xff) * CLASSIC_5X7_GLYPH_WIDTH;
    return CLASSIC_5X7_GLYPHS.subarray(
      base,
      base + CLASSIC_5X7_GLYPH_WIDTH,
    );
  }

  get glyphHeight(): number {
    return CLASSIC_5X7_GLYPH_HEIGHT;
  }
}
