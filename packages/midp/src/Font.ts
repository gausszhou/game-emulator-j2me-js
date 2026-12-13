export interface TextPainter {
  measure(text: string, font: Font): number;
  /** 单个字符的步进宽度；必须与 measure 一致，否则逐字绘制的游戏会错位。 */
  charWidth(character: string | number, font: Font): number;
  height(font: Font): number;
  paint(
    buffer: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray },
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
  ): void;
}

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
  private static painter: TextPainter | null = null;

  /** 宿主可注入真正的字形渲染器（Web 用 Canvas2D 系统字体，支持中文）。 */
  static setTextPainter(painter: TextPainter | null): void {
    Font.painter = painter;
  }

  static getTextPainter(): TextPainter | null {
    return Font.painter;
  }

  static getDefaultFont(): Font {
    return Font.DEFAULT;
  }

  static getFont(_face: number, _style: number, _size: number): Font {
    return Font.DEFAULT;
  }

  /** 内置点阵的字号：painter 自己也以它为基准，避免互相递归。 */
  get baseHeight(): number {
    return 8;
  }

  /** 一行的高度（含行距）。 */
  getHeight(): number {
    return Font.painter?.height(this) ?? this.baseHeight;
  }

  getBaselinePosition(): number {
    return 7;
  }

  stringWidth(text: string): number {
    if (Font.painter) return Math.ceil(Font.painter.measure(text, this));
    return text.length * this.charWidth("A");
  }

  charWidth(character: string | number): number {
    if (Font.painter) return Font.painter.charWidth(character, this);
    return CLASSIC_5X7_GLYPH_WIDTH + 1;
  }

  /** 某个字符的 5 列点阵字节（超出 0–255 的按 8 位截断）。 */
  glyph(code: number): Uint8Array {
    const base = (code >= 0 && code <= 0xff ? code : 63) * CLASSIC_5X7_GLYPH_WIDTH;
    return CLASSIC_5X7_GLYPHS.subarray(
      base,
      base + CLASSIC_5X7_GLYPH_WIDTH,
    );
  }

  get glyphHeight(): number {
    return CLASSIC_5X7_GLYPH_HEIGHT;
  }
}
