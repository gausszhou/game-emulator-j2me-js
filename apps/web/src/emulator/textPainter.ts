import { type Font, type TextPainter } from "@gausszhou/j2me-midp";

/**
 * Web 端字形渲染：统一用 12px 点阵字体（Ark Pixel，随包分发）。
 *
 * 为什么必须自带字体：J2ME 设备用 12×12 点阵画中文。系统无衬线字体在 12px 下
 * 笔画会连成一团，二值化之后「新」「的」直接变成色块——和 KEmulator 一比就很明显。
 *
 * 这款字体的度量恰好与我们的排版假设一致（实测）：ASCII 步进 6px、中文 12px、
 * 字高 11px（装得进 12px 行高）。之前用系统字体时 ASCII 实际步进 7.3px、
 * 中文字高 13px，既会让纯 ASCII 文本整体偏移，也会把中文最后一行笔画切掉。
 */
const LATIN_ADVANCE = 6;
/** 中文渲染字号：小于 12px 时笔画会糊。 */
const CJK_SIZE = 12;
/**
 * 点阵中文字体（随包分发，OFL-1.1）。
 *
 * J2ME 设备用 12×12 点阵画中文。系统无衬线字体在 12px 下笔画会连成一团，
 * 二值化之后更糊——「新」「的」会变成色块。点阵字体在这件事上不是装饰，
 * 而是还原度本身。字体没加载好时回落到系统字体，并清掉字形缓存。
 */
const PIXEL_FAMILY = '"Ark Pixel 12px"';
/** 字体文件（OFL-1.1，见 public/fonts/ark-pixel-12px-OFL.txt）。 */
const PIXEL_FONT_URL = "/fonts/ark-pixel-12px.woff2";

/**
 * 注入 `@font-face`。
 *
 * 放在这里而不是全局 CSS：字体是绘制器的实现细节，声明与「加载完清缓存」的逻辑
 * 必须待在一起，否则改一处忘一处就会出现「声明了但没人等它」的闪烁。
 */
function ensurePixelFont(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("ark-pixel-font")) return;
  const style = document.createElement("style");
  style.id = "ark-pixel-font";
  style.textContent = `@font-face{font-family:"Ark Pixel 12px";src:url("${PIXEL_FONT_URL}") format("woff2");font-display:block;font-weight:normal;font-style:normal;}`;
  document.head.appendChild(style);
}
/** 中文双宽：与拉丁 6px 步进对齐成 2 倍，游戏按这个假设排版。 */
const CJK_ADVANCE = 12;

function isWide(code: number): boolean {
  return code > 0xff;
}

export function createCanvasTextPainter(): TextPainter {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map<string, ImageData>();

  ensurePixelFont();
  // 点阵字体是异步加载的：加载完成后清空字形缓存，否则第一帧会把回落字形固化住。
  void document.fonts
    ?.load(`${CJK_SIZE}px ${PIXEL_FAMILY}`, "新的故事")
    .then(() => cache.clear())
    .catch(() => undefined);

  /** 把 MIDP 的 face/style 映射成 CSS 字体串。 */
  const fontSpec = (size: number, font?: Font): string => {
    const style = font
      ? [font.isItalic?.() ? "italic" : "", font.isBold?.() ? "bold" : ""].filter(Boolean).join(" ")
      : "";
    const family =
      font && font.face === 1
        ? 'ui-monospace, "DejaVu Sans Mono", monospace'
        : `${PIXEL_FAMILY}, "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif`;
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
