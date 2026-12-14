import { type Font, type TextPainter } from "@gausszhou/j2me-midp";

/**
 * Web 端字形渲染：ASCII 继续用内置 5×7 点阵（与 J2ME 原布局一致），
 * 中日韩等非 ASCII 字符改用系统字体，避免中文被截断成乱码。
 *
 * 为什么混排：内置点阵只有拉丁字形，8px 的系统字体渲染中文笔画会糊成一片。
 * 中文按 12px 渲染、ASCII 按 6px 步进，既保证中文可读，又不打乱原有排版。
 */
const LATIN_ADVANCE = 6;
/** 中文渲染字号：小于 12px 时笔画会糊。 */
const CJK_SIZE = 12;
/** 中文双宽：与拉丁 6px 步进对齐成 2 倍，游戏按这个假设排版。 */
const CJK_ADVANCE = 12;

function isWide(code: number): boolean {
  return code > 0xff;
}

export function createCanvasTextPainter(): TextPainter {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map<string, ImageData>();

  /** 把 MIDP 的 face/style 映射成 CSS 字体串。 */
  const fontSpec = (size: number, font?: Font): string => {
    const style = font
      ? [font.isItalic?.() ? "italic" : "", font.isBold?.() ? "bold" : ""].filter(Boolean).join(" ")
      : "";
    const family =
      font && font.face === 1
        ? 'ui-monospace, "DejaVu Sans Mono", monospace'
        : '"Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';
    return `${style ? `${style} ` : ""}${size}px ${family}`;
  };

  function measure(text: string, font: Font): number {
    if (!context) return text.length * LATIN_ADVANCE;
    let width = 0;
    let run = "";
    const flushRun = (): void => {
      if (run.length === 0) return;
      context.font = fontSpec(CJK_SIZE, font);
      width += context.measureText(run).width;
      run = "";
    };
    for (const character of text) {
      if (isWide(character.codePointAt(0) ?? 0)) {
        flushRun();
        width += CJK_ADVANCE;
      } else {
        run += character;
      }
    }
    flushRun();
    return Math.ceil(width);
  }

  function charWidth(character: string | number, _font: Font): number {
    const text = typeof character === "number" ? String.fromCharCode(character) : character;
    if (!context) return text.length * LATIN_ADVANCE;
    if (!isWide(text.codePointAt(0) ?? 0)) return LATIN_ADVANCE;
    return CJK_ADVANCE;
  }

  function height(_font: Font): number {
    // 中文是双宽双高，行距也要跟着放大，否则相邻两行会压在一起。
    return CJK_SIZE;
  }

  function render(text: string, font?: Font): ImageData | undefined {
    if (!context) return undefined;
    const width = Math.max(1, Math.ceil(context.measureText(text).width));
    const lineHeight = CJK_SIZE;
    canvas.width = width;
    canvas.height = lineHeight;
    context.clearRect(0, 0, width, lineHeight);
    context.font = fontSpec(CJK_SIZE, font);
    context.textBaseline = "top";
    context.fillStyle = "#fff";
    // 小字号下抗锯齿会把中文笔画糊成一片，关掉平滑让边缘硬一点。
    context.imageSmoothingEnabled = false;
    context.fillText(text, 0, 0);
    return context.getImageData(0, 0, width, lineHeight);
  }

  function paint(
    buffer: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray },
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
  ): void {
    if (!context || text.length === 0) return;
    const cacheKey = `${text}|${font.isBold?.() ? "b" : ""}${font.isItalic?.() ? "i" : ""}`;
    let glyphs = cache.get(cacheKey);
    if (!glyphs) {
      context.font = fontSpec(CJK_SIZE, font);
      glyphs = render(text, font);
      if (!glyphs) return;
      cache.set(cacheKey, glyphs);
    }

    const red = (rgb >>> 16) & 0xff;
    const green = (rgb >>> 8) & 0xff;
    const blue = rgb & 0xff;
    for (let row = 0; row < glyphs.height; row += 1) {
      const targetY = y + row;
      if (targetY < 0 || targetY >= buffer.height) continue;
      for (let column = 0; column < glyphs.width; column += 1) {
        const targetX = x + column;
        if (targetX < 0 || targetX >= buffer.width) continue;
        const alpha = glyphs.data[(row * glyphs.width + column) * 4 + 3] ?? 0;
        if (alpha < 96) continue;
        const index = (targetY * buffer.width + targetX) * 4;
        buffer.pixels[index] = red;
        buffer.pixels[index + 1] = green;
        buffer.pixels[index + 2] = blue;
        buffer.pixels[index + 3] = 255;
      }
    }
  }

  return { measure, charWidth, height, paint };
}
