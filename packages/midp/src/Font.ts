import type { Canvas2DContext } from "./Canvas2DGraphics.ts";

/** 设备坐标里的裁剪区；由 `Graphics` 传给宿主绘制器。 */
export interface TextClip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TextPainter {
  measure(text: string, font: Font): number;
  /** 单个字符的步进宽度；必须与 measure 一致，否则逐字绘制的游戏会错位。 */
  charWidth(character: string | number, font: Font): number;
  height(font: Font): number;
  /** 可选基线位置（从行顶到基线的像素数）；不提供时回落为 height - 1。 */
  baseline?(font: Font): number;
  paint(
    buffer: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray },
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
    clip?: TextClip,
  ): void;
  /**
   * 浏览器/Canvas2D 光栅化路径：把文字画到隐藏 Canvas2D 上下文。
   * 上下文已经设置好裁剪区与 globalAlpha，实现方只需负责字形绘制。
   */
  paintCanvas?(
    context: Canvas2DContext,
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
    clip?: TextClip,
  ): void;
}

/** 没有宿主绘制器时的占位行高（8px 基准）。 */
const FALLBACK_BASE_HEIGHT = 8;
/** 没有宿主绘制器时的占位等宽步进。 */
const FALLBACK_CHAR_WIDTH = 6;

/**
 * LCDUI 的 `Font`：字形与度量由宿主的 `TextPainter` 提供。
 *
 * Web 宿主注入 GameHanFont / 浏览器字体绘制器；未注入时只保留确定性的占位度量，
 * 文字绘制为空操作。face/style/size 参数暂时忽略，统一按默认字体处理；
 * 真机字体的差异在 COMPATIBILITY 里登记为已知偏差。
 */
export class Font {
  static readonly FACE_SYSTEM = 0;
  static readonly FACE_MONOSPACE = 32;
  static readonly FACE_PROPORTIONAL = 64;

  static readonly STYLE_PLAIN = 0;
  static readonly STYLE_BOLD = 1;
  static readonly STYLE_ITALIC = 2;
  static readonly STYLE_UNDERLINED = 4;

  static readonly SIZE_SMALL = 8;
  static readonly SIZE_MEDIUM = 0;
  static readonly SIZE_LARGE = 16;

  static readonly FONT_STATIC_TEXT = 0;
  static readonly FONT_INPUT_TEXT = 1;

  private static readonly DEFAULT = new Font();
  private static painter: TextPainter | null = null;

  /** 宿主注入字形渲染器（Web 用 Canvas2D + GameHanFont / 系统字体，支持中文）。 */
  static setTextPainter(painter: TextPainter | null): void {
    Font.painter = painter;
  }

  static getTextPainter(): TextPainter | null {
    return Font.painter;
  }

  static getDefaultFont(): Font {
    return Font.DEFAULT;
  }

  /**
   * 取值语义与 MIDP 一致：同一个 (face, style, size) 组合返回同一个实例，
   * 这样 `Graphics.setFont` 与 `Font.getFont` 的结果可以互相比较。
   */
  private static readonly CACHE = new Map<string, Font>();

  static getFont(face: number, style: number, size: number): Font {
    const key = `${face}:${style & 0x0f}:${size}`;
    const cached = Font.CACHE.get(key);
    if (cached) return cached;
    const font = new Font(face, style, size);
    Font.CACHE.set(key, font);
    return font;
  }

  readonly face: number;
  readonly style: number;
  readonly size: number;

  constructor(face = Font.FACE_SYSTEM, style = Font.STYLE_PLAIN, size = Font.SIZE_MEDIUM) {
    this.face = face;
    this.style = style;
    this.size = size;
  }

  isPlain(): boolean {
    return (this.style & (Font.STYLE_BOLD | Font.STYLE_ITALIC | Font.STYLE_UNDERLINED)) === 0;
  }

  isBold(): boolean {
    return (this.style & Font.STYLE_BOLD) !== 0;
  }

  isItalic(): boolean {
    return (this.style & Font.STYLE_ITALIC) !== 0;
  }

  isUnderlined(): boolean {
    return (this.style & Font.STYLE_UNDERLINED) !== 0;
  }

  /**
   * 字号相对基准行高的倍数。
   *
   * MEDIUM 是默认尺寸，保持 8px 基准行高——改它会让所有依赖
   * `Font.getHeight()` 排版的界面整体位移。SMALL 缩到 0.75、LARGE 放大到 1.5。
   */
  get scale(): number {
    switch (this.size) {
      case Font.SIZE_SMALL:
        return 0.75;
      case Font.SIZE_LARGE:
        return 1.5;
      default:
        return 1;
    }
  }

  /** 基准行高：painter 自己也以它为基准，避免互相递归。 */
  get baseHeight(): number {
    return Math.round(FALLBACK_BASE_HEIGHT * this.scale);
  }

  /** 一行的高度（含行距）。 */
  getHeight(): number {
    return Font.painter?.height(this) ?? this.baseHeight;
  }

  getBaselinePosition(): number {
    if (Font.painter?.baseline) return Math.max(1, Font.painter.baseline(this));
    return Math.max(1, this.getHeight() - 1);
  }

  stringWidth(text: string): number {
    if (Font.painter) return Math.ceil(Font.painter.measure(text, this));
    return text.length * FALLBACK_CHAR_WIDTH;
  }

  charWidth(character: string | number): number {
    if (Font.painter) return Font.painter.charWidth(character, this);
    return FALLBACK_CHAR_WIDTH;
  }
}
