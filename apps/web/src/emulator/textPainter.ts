import { Font, type TextClip, type TextPainter } from "@gausszhou/j2me-midp";
import { publicUrl } from "../publicUrl.ts";
import type { FontRenderMode } from "./fontRender.ts";

/**
 * Web 端字形渲染：提供「浏览器字体」与「点阵字体」两种模式。
 *
 * - 浏览器字体（默认）：使用 Canvas2D 与浏览器系统字体栈，保留浏览器自身的
 *   抗锯齿与粗体/斜体合成，中文与拉丁字形自然、通用；
 * - 点阵字体（备选）：随包分发 Ark Pixel（OFL-1.1，见
 *   public/fonts/ark-pixel-12px-OFL.txt），按 J2ME 设备的整数网格步进并做
 *   二值化，字形更接近功能机/ KEmulator 的像素感。
 *
 * 点阵模式随包分发 10 / 12 / 16px 三套原生点阵字体；应用正文默认放大到
 * 12 / 16 / 20px（点阵在 240×272 屏幕上更清晰易读），系统外壳的紧凑档仍用
 * 10 / 12 / 16px，避免状态栏/软键栏的固定行高被撑破。字体优先按同字号匹配
 * 原生字体，放大档位沿用最近的原生字号。每套字体的 ASCII 步进都是字号的一半，
 * 中文步进等于字号，才能与逐字绘制和行高假设对齐。
 * 核心层保持 DOM-free，只有浏览器宿主安装这个 painter。
 */
/** 三档原生点阵字号（也是外壳紧凑档的字号，MEDIUM 为 12px）。 */
const SMALL_SIZE = 10;
const CJK_SIZE = 12;
const LARGE_SIZE = 16;
/** 应用点阵字号：整体放大一档，默认 MEDIUM 从 12px 提到 16px。 */
const PIXEL_SMALL_SIZE = 12;
const PIXEL_MEDIUM_SIZE = 16;
const PIXEL_LARGE_SIZE = 20;
interface PixelFont {
  readonly size: number;
  readonly family: string;
  readonly url: string;
}

/**
 * 浏览器字体模式沿用 J2meJS 的度量思路（行高 = 字号 × 1.3、基线落在字号处、
 * Canvas2D fillText 保留抗锯齿），但默认字号从 18 / 22 / 26px 收小到
 * 12 / 14 / 18px，贴近 240×272 设备上的文本密度，避免菜单/对白溢出屏幕。
 */
const BROWSER_SMALL_SIZE = 12;
const BROWSER_MEDIUM_SIZE = 14;
const BROWSER_LARGE_SIZE = 18;
const BROWSER_HEIGHT_MULTIPLIER = 1.3;

/** 浏览器系统字体栈：默认 Arial/Helvetica，保留中文平台字体作为回落。 */
const BROWSER_SANS_STACK =
  'Arial, Helvetica, "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';
const BROWSER_MONO_STACK =
  'monospace, "DejaVu Sans Mono", "Noto Sans Mono CJK SC", "Noto Sans CJK SC"';

/**
 * 随包分发的点阵字体（OFL-1.1，见 public/fonts/ark-pixel-12px-OFL.txt）。
 *
 * 10px 取自 Ark Pixel 2026.11.10，16px 取自 2026.09.01（之后的发行版不再带 16px）；
 * 三套都是简体中文 monospaced 版本。字体没加载好时回落到系统字体，并清掉字形缓存。
 */
const PIXEL_FONTS: readonly PixelFont[] = [
  {
    size: SMALL_SIZE,
    family: '"Ark Pixel 10px"',
    url: publicUrl("fonts/ark-pixel-10px.woff2"),
  },
  {
    size: CJK_SIZE,
    family: '"Ark Pixel 12px"',
    url: publicUrl("fonts/ark-pixel-12px.woff2"),
  },
  {
    size: LARGE_SIZE,
    family: '"Ark Pixel 16px"',
    url: publicUrl("fonts/ark-pixel-16px.woff2"),
  },
];
/** 二值化阈值：低于它的是抗锯齿灰边，不能留。 */
const ALPHA_THRESHOLD = 96;
/** 斜体在点阵上的倾斜量：顶行比底行右移约 2px。 */
const ITALIC_SLANT = 0.2;

function pixelFontFor(size: number): PixelFont {
  const exact = PIXEL_FONTS.find((font) => font.size === size);
  if (exact) return exact;
  // 放大档（如 20px）没有对应原生字体时，使用不大于目标字号的最大原生字体。
  const smaller = [...PIXEL_FONTS].reverse().find((font) => font.size < size);
  return smaller ?? PIXEL_FONTS.find((font) => font.size === CJK_SIZE)!;
}

/**
 * 注入 `@font-face`。
 *
 * 放在这里而不是全局 CSS：字体是绘制器的实现细节，声明与「加载完清缓存」的逻辑
 * 必须待在一起，否则改一处忘一处就会出现「声明了但没人等它」的闪烁。
 */
export function ensurePixelFont(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("ark-pixel-font")) return;
  const style = document.createElement("style");
  style.id = "ark-pixel-font";
  style.textContent = PIXEL_FONTS.map(
    ({ family, url }) =>
      `@font-face{font-family:${family};src:url("${url}") format("woff2");font-display:block;font-weight:normal;font-style:normal;}`,
  ).join("\n");
  document.head.appendChild(style);
}

/**
 * 预加载三套字号。必须先注入 `@font-face` 再调 `fonts.load`，否则找不到 family
 * 会立刻 resolve，静态画面的首帧仍会用回落字体且不会自动重绘。
 */
export async function preloadPixelFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  ensurePixelFont();
  await Promise.all(
    PIXEL_FONTS.map(({ size, family }) =>
      document.fonts.load(`${size}px ${family}`, "新的故事"),
    ),
  );
}
function isWide(code: number): boolean {
  return code > 0xff;
}

/** 外壳紧凑档字号：保持原有的 10 / 12 / 16px，避免固定栏高布局错位。 */
function compactFontSize(font?: Font): number {
  switch (font?.size) {
    case Font.SIZE_SMALL:
      return SMALL_SIZE;
    case Font.SIZE_LARGE:
      return LARGE_SIZE;
    default:
      return CJK_SIZE;
  }
}

/** MIDP 的 SMALL / MEDIUM / LARGE 映射到点阵应用字号（12 / 16 / 20px）。 */
function fontPixelSize(font?: Font, profile: FontProfile = "j2mejs"): number {
  if (profile === "compact") return compactFontSize(font);
  switch (font?.size) {
    case Font.SIZE_SMALL:
      return PIXEL_SMALL_SIZE;
    case Font.SIZE_LARGE:
      return PIXEL_LARGE_SIZE;
    default:
      return PIXEL_MEDIUM_SIZE;
  }
}

export type FontProfile = "j2mejs" | "compact";

/** 浏览器模式字号：应用走收小后的 12/14/18px；compact 外壳保留 10/12/16px。 */
function browserFontSize(font?: Font, profile: FontProfile = "j2mejs"): number {
  if (profile === "compact") return compactFontSize(font);
  switch (font?.size) {
    case Font.SIZE_SMALL:
      return BROWSER_SMALL_SIZE;
    case Font.SIZE_LARGE:
      return BROWSER_LARGE_SIZE;
    default:
      return BROWSER_MEDIUM_SIZE;
  }
}

/** 绘制器内部用的位图缓冲区；`ImageData` 可直接传入。 */
export interface GlyphBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * 把抗锯齿的字形二值化，再按需在点阵上做粗体。
 *
 * 不能让 CSS 的 `bold` 去做：浏览器对没有粗体字重的点阵字体做的是 outline
 * 合成，1px 笔画会被加宽成带灰边的 2–3px 色块，二值化后反而更糊。
 * 点阵字体正确的粗体是位图膨胀——每个像素向右多占 1px。
 */
export function sharpenGlyphs(image: GlyphBuffer, bold: boolean): void {
  const { width, height, data } = image;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] ?? 0;
    data[index] = 255;
    data[index + 1] = 255;
    data[index + 2] = 255;
    data[index + 3] = alpha >= ALPHA_THRESHOLD ? 255 : 0;
  }
  if (!bold) return;
  // 从右往左扫，读到的左邻像素还是膨胀前的值，不会连锁加粗。
  for (let row = 0; row < height; row += 1) {
    for (let column = width - 1; column > 0; column -= 1) {
      const left = (row * width + column - 1) * 4 + 3;
      const current = (row * width + column) * 4 + 3;
      if ((data[left] ?? 0) > 0) data[current] = 255;
    }
  }
}

/**
 * 在点阵上做斜体：每行按高度向右错位，顶行移得最多。
 *
 * 同样避开 CSS 的 `italic`（斜切 outline 会产生灰边）。调用前字形已经二值化。
 */
export function slantGlyphs(image: GlyphBuffer): void {
  const { width, height, data } = image;
  const source = data.slice();
  data.fill(0);
  for (let row = 0; row < height; row += 1) {
    const shift = Math.round((height - 1 - row) * ITALIC_SLANT);
    for (let column = 0; column < width; column += 1) {
      const from = (row * width + column) * 4;
      if ((source[from + 3] ?? 0) === 0) continue;
      const target = column + shift;
      if (target >= width) continue;
      const to = (row * width + target) * 4;
      data[to] = source[from] ?? 0;
      data[to + 1] = source[from + 1] ?? 0;
      data[to + 2] = source[from + 2] ?? 0;
      data[to + 3] = source[from + 3] ?? 0;
    }
  }
}

/** 按模式创建 Canvas 文字绘制器；默认浏览器字体（J2meJS 字号/基线）。 */
export function createCanvasTextPainter(
  mode: FontRenderMode = "browser",
  profile: FontProfile = "j2mejs",
): TextPainter {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map<string, ImageData>();

  if (mode === "pixel") {
    ensurePixelFont();
    // 点阵字体是异步加载的：加载完成后清空字形缓存，否则第一帧会把回落字形固化住。
    void Promise.all(
      PIXEL_FONTS.map(({ size, family }) =>
        document.fonts.load(`${size}px ${family}`, "新的故事"),
      ),
    )
      .then(() => cache.clear())
      .catch(() => undefined);
  }

  /**
   * 把 MIDP 的 face/style 映射成 CSS 字体串。
   *
   * 点阵模式的 face 不分流到系统字体：Ark Pixel Mono 本身是等宽拉丁 + 方块中文，
   * 优先使用同字号原生点阵。粗体/斜体也不写进 CSS，而是交给
   * `sharpenGlyphs` / `slantGlyphs` 在点阵上处理。
   *
   * 浏览器模式则把 face/style 交给浏览器：等宽 face 用 monospace 栈，其余用
   * 系统无衬线栈；粗体/斜体由浏览器真实字体合成，保留抗锯齿。
   */
  const fontSpec = (size: number, font?: Font): string => {
    if (mode === "pixel") {
      const family = pixelFontFor(size).family;
      return `${size}px ${family}, "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif`;
    }
    const style = font
      ? [font.isItalic?.() ? "italic" : "", font.isBold?.() ? "bold" : ""].filter(Boolean).join(" ")
      : "";
    const family = font?.face === Font.FACE_MONOSPACE ? BROWSER_MONO_STACK : BROWSER_SANS_STACK;
    return `${style ? `${style} ` : ""}${size}px ${family}`;
  };

  const sizeFor = (font?: Font): number =>
    mode === "browser" ? browserFontSize(font, profile) : fontPixelSize(font, profile);
  const heightFor = (font?: Font): number => {
    if (profile === "compact") return compactFontSize(font);
    if (mode === "browser") {
      return Math.floor(browserFontSize(font, profile) * BROWSER_HEIGHT_MULTIPLIER);
    }
    return fontPixelSize(font, profile);
  };

  function measure(text: string, font?: Font): number {
    const size = sizeFor(font);
    if (!context) return text.length * Math.round(size / 2);
    if (mode === "browser") {
      context.font = fontSpec(size, font);
      return Math.ceil(context.measureText(text).width);
    }
    let width = 0;
    let run = "";
    const flushRun = (): void => {
      if (run.length === 0) return;
      context.font = fontSpec(size, font);
      width += context.measureText(run).width;
      run = "";
    };
    for (const character of text) {
      if (isWide(character.codePointAt(0) ?? 0)) {
        flushRun();
        width += size;
      } else {
        run += character;
      }
    }
    flushRun();
    return Math.ceil(width);
  }

  function charWidth(character: string | number, font: Font): number {
    const text = typeof character === "number" ? String.fromCharCode(character) : character;
    const size = sizeFor(font);
    if (!context) return text.length * Math.round(size / 2);
    if (mode === "browser") {
      context.font = fontSpec(size, font);
      return Math.ceil(context.measureText(text).width);
    }
    if (!isWide(text.codePointAt(0) ?? 0)) return Math.round(size / 2);
    return size;
  }

  function height(font: Font): number {
    return heightFor(font);
  }

  function baseline(font: Font): number {
    return mode === "browser" && profile === "j2mejs"
      ? browserFontSize(font, profile)
      : Math.max(1, height(font) - 1);
  }

  function render(text: string, font?: Font): ImageData | undefined {
    if (!context) return undefined;
    const bold = font?.isBold?.() ?? false;
    const italic = font?.isItalic?.() ?? false;
    const underlined = font?.isUnderlined?.() ?? false;
    const size = sizeFor(font);
    const baseWidth = Math.max(1, measure(text, font));
    // 点阵斜体顶行要右移、浏览器斜体也可能略向右探出，额外留出余量避免裁切。
    const overhang =
      mode === "pixel"
        ? italic
          ? Math.round((size - 1) * ITALIC_SLANT)
          : 0
        : italic
          ? Math.ceil(size * 0.25)
          : 0;
    const lineHeight = heightFor(font);
    // 浏览器模式额外留 2px 抗锯齿/粗体溢出的右边距，避免系统字体最右一列被裁掉。
    const width = baseWidth + overhang + (mode === "browser" ? 2 : 0);
    canvas.width = width;
    canvas.height = lineHeight;
    context.clearRect(0, 0, width, lineHeight);
    context.font = fontSpec(size, font);
    // J2meJS 默认使用 textBaseline="top" 直接 fillText；保留这个基线行为。
    context.textBaseline = "top";
    context.fillStyle = "#fff";
    context.imageSmoothingEnabled = false;
    context.fillText(text, 0, 0);
    if (underlined) context.fillRect(0, lineHeight - 1, baseWidth, 1);
    const glyphs = context.getImageData(0, 0, width, lineHeight);
    if (mode === "pixel") {
      sharpenGlyphs(glyphs, bold);
      if (italic) slantGlyphs(glyphs);
    }
    return glyphs;
  }

  function paint(
    buffer: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray },
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
    clip?: TextClip,
  ): void {
    if (!context || text.length === 0) return;
    const cacheKey = `${mode}|${text}|${font.face}:${font.size}:${font.style & 0x0f}`;
    let glyphs = cache.get(cacheKey);
    if (!glyphs) {
      context.font = fontSpec(sizeFor(font), font);
      glyphs = render(text, font);
      if (!glyphs) return;
      cache.set(cacheKey, glyphs);
    }

    const clipX = clip?.x ?? 0;
    const clipY = clip?.y ?? 0;
    const clipRight = clip ? clip.x + clip.width : buffer.width;
    const clipBottom = clip ? clip.y + clip.height : buffer.height;
    if (clipX >= clipRight || clipY >= clipBottom) return;

    const red = (rgb >>> 16) & 0xff;
    const green = (rgb >>> 8) & 0xff;
    const blue = rgb & 0xff;
    for (let row = 0; row < glyphs.height; row += 1) {
      const targetY = y + row;
      if (targetY < clipY || targetY >= clipBottom || targetY < 0 || targetY >= buffer.height) continue;
      for (let column = 0; column < glyphs.width; column += 1) {
        const targetX = x + column;
        if (targetX < clipX || targetX >= clipRight || targetX < 0 || targetX >= buffer.width) continue;
        const alpha = glyphs.data[(row * glyphs.width + column) * 4 + 3] ?? 0;
        if (mode === "pixel") {
          if (alpha < ALPHA_THRESHOLD) continue;
          const index = (targetY * buffer.width + targetX) * 4;
          buffer.pixels[index] = red;
          buffer.pixels[index + 1] = green;
          buffer.pixels[index + 2] = blue;
          buffer.pixels[index + 3] = 255;
          continue;
        }
        if (alpha === 0) continue;
        // 浏览器模式保留字体抗锯齿的 alpha，按 source-over 合入目标像素。
        const sourceAlpha = alpha / 255;
        const index = (targetY * buffer.width + targetX) * 4;
        const destAlpha = (buffer.pixels[index + 3] ?? 0) / 255;
        const outAlpha = sourceAlpha + destAlpha * (1 - sourceAlpha);
        if (outAlpha <= 0) continue;
        const destFactor = destAlpha * (1 - sourceAlpha);
        buffer.pixels[index] = Math.round(
          (red * sourceAlpha + (buffer.pixels[index] ?? 0) * destFactor) / outAlpha,
        );
        buffer.pixels[index + 1] = Math.round(
          (green * sourceAlpha + (buffer.pixels[index + 1] ?? 0) * destFactor) / outAlpha,
        );
        buffer.pixels[index + 2] = Math.round(
          (blue * sourceAlpha + (buffer.pixels[index + 2] ?? 0) * destFactor) / outAlpha,
        );
        buffer.pixels[index + 3] = Math.round(outAlpha * 255);
      }
    }
  }

  return { measure, charWidth, height, baseline, paint };
}
