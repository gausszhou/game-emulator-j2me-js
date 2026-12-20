import { Font, type Canvas2DContext, type TextClip, type TextPainter } from "@gausszhou/j2me";
import { publicUrl } from "../publicUrl.ts";
import type { FontRenderMode } from "./fontRender.ts";
import { DEFAULT_FONT_SIZE, type FontSize } from "./fontSize.ts";

/**
 * Web 端字形渲染：提供「浏览器字体」与「点阵字体」两种模式。
 *
 * - 点阵字体（默认）：随包分发 GameHanFont（OFL-1.1，见
 *   public/fonts/gamehanfont-OFL.txt），按 J2ME 设备的整数网格步进并做
 *   二值化，字形更接近功能机/ KEmulator 的像素感；
 * - 浏览器字体（备选）：使用 Canvas2D 与浏览器系统字体栈，保留浏览器自身的
 *   抗锯齿与粗体/斜体合成，中文与拉丁字形自然、通用。
 *
 * 应用字号由设置页统一控制为 12 / 14 / 16px 三个挡位（浏览器字体与点阵字体共用）：
 * 挡位值是默认（MEDIUM）字号，SMALL / LARGE 以它为中心各收/放 2px；默认 14px
 * 时三档正好是 12 / 14 / 16px。点阵模式随包分发 10 / 12 / 14 / 16px 四套原生点阵字体，
 * 优先按同字号匹配原生字体，没有对应原生字号的挡位沿用最近的原生字体。
 * 系统外壳的紧凑档仍用 10 / 12 / 16px，避免状态栏/软键栏的固定行高被撑破。
 * 每套字体的 ASCII 步进都是字号的一半，中文步进等于字号，才能与逐字绘制和行高假设对齐。
 * 核心层保持 DOM-free，只有浏览器宿主安装这个 painter。
 */
/** 外壳紧凑档的三档原生点阵字号（MEDIUM 为 12px）。 */
const SMALL_SIZE = 10;
const CJK_SIZE = 12;
const LARGE_SIZE = 16;
/** 应用 SMALL / LARGE 相对所选默认字号（MEDIUM）的阶差。 */
const APP_FONT_STEP = 2;
interface PixelFont {
  readonly size: number;
  readonly family: string;
  readonly url: string;
}

/**
 * 浏览器字体模式沿用 J2meJS 的度量思路（行高 = 字号 × 1.3、基线落在字号处、
 * Canvas2D fillText 保留抗锯齿）；字号与点阵模式共用设置页选择的 12/14/16px 挡位。
 */
const BROWSER_HEIGHT_MULTIPLIER = 1.3;

/** 浏览器系统字体栈：默认 Arial/Helvetica，保留中文平台字体作为回落。 */
const BROWSER_SANS_STACK =
  'Arial, Helvetica, "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';
const BROWSER_MONO_STACK =
  'monospace, "DejaVu Sans Mono", "Noto Sans Mono CJK SC", "Noto Sans CJK SC"';

/**
 * 随包分发的点阵字体（OFL-1.1，见 public/fonts/gamehanfont-OFL.txt）。
 *
 * 由 GameHanFont v0.2.10 的 10 / 12 / 14 / 16px TTF 转为 WOFF2；覆盖 GB2312 全量汉字、
 * 符号与 ASCII，全角步进等于字号、半角步进等于字号的一半，符合逐字网格假设。
 * 字体没加载好时回落到系统字体，并清掉字形缓存。
 */
const PIXEL_FONTS: readonly PixelFont[] = [
  {
    size: SMALL_SIZE,
    family: '"GameHanFont 10px"',
    url: publicUrl("fonts/gamehanfont-10px.woff2"),
  },
  {
    size: CJK_SIZE,
    family: '"GameHanFont 12px"',
    url: publicUrl("fonts/gamehanfont-12px.woff2"),
  },
  {
    size: 14,
    family: '"GameHanFont 14px"',
    url: publicUrl("fonts/gamehanfont-14px.woff2"),
  },
  {
    size: LARGE_SIZE,
    family: '"GameHanFont 16px"',
    url: publicUrl("fonts/gamehanfont-16px.woff2"),
  },
];
/** 二值化阈值：低于它的是抗锯齿灰边，不能留。 */
const ALPHA_THRESHOLD = 96;
/** 斜体在点阵上的倾斜量：顶行比底行右移约 2px。 */
const ITALIC_SLANT = 0.2;

function pixelFontFor(size: number): PixelFont {
  const exact = PIXEL_FONTS.find((font) => font.size === size);
  if (exact) return exact;
  // 放大档（如 18px）没有对应原生字体时，使用不大于目标字号的最大原生字体。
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
  if (document.getElementById("gamehanfont")) return;
  const style = document.createElement("style");
  style.id = "gamehanfont";
  style.textContent = PIXEL_FONTS.map(
    ({ family, url }) =>
      `@font-face{font-family:${family};src:url("${url}") format("woff2");font-display:block;font-weight:normal;font-style:normal;}`,
  ).join("\n");
  document.head.appendChild(style);
}

/**
 * 预加载四套字号。必须先注入 `@font-face` 再调 `fonts.load`，否则找不到 family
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

/**
 * 在首次渲染前等待点阵字体就绪；浏览器字体模式或加载失败/超时立即继续。
 *
 * 点阵字体是异步资源，不等待就让 zrender/Canvas2D 画第一帧会把回落字形
 * 固化到画面里，字体加载完成后才跳变成点阵字体。默认模式必须在启动前等它，
 * 这样第一帧就是正确字形；超时只是网络异常时的兜底，避免页面一直空白。
 */
export async function waitForPixelFonts(
  mode: FontRenderMode,
  timeoutMs = 2000,
): Promise<void> {
  if (mode !== "pixel" || typeof document === "undefined" || !document.fonts) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      preloadPixelFonts(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    // 字体加载失败就退回系统字体，不影响继续启动
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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

export type FontProfile = "j2mejs" | "compact";

/** 应用字号：统一由所选挡位作为 MEDIUM，SMALL / LARGE 相对它 ±2px。 */
function applicationFontSize(font: Font | undefined, base: FontSize): number {
  switch (font?.size) {
    case Font.SIZE_SMALL:
      return Math.max(8, base - APP_FONT_STEP);
    case Font.SIZE_LARGE:
      return base + APP_FONT_STEP;
    default:
      return base;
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

/** 按条目数 + 代价（像素数）双上限淘汰的 LRU 缓存。 */
export class BoundedCache<V> {
  private readonly entries = new Map<string, { readonly value: V; readonly cost: number }>();
  private readonly maxEntries: number;
  private readonly maxCost: number;
  private readonly costOf: (value: V) => number;
  private readonly onEvict: ((value: V) => void) | undefined;
  private totalCost = 0;

  constructor(
    maxEntries: number,
    maxCost: number,
    costOf: (value: V) => number,
    onEvict?: (value: V) => void,
  ) {
    this.maxEntries = maxEntries;
    this.maxCost = maxCost;
    this.costOf = costOf;
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.entries.size;
  }

  get cost(): number {
    return this.totalCost;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // 刷新 LRU 顺序：Map 迭代顺序即插入顺序。
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V): void {
    const cost = Math.max(0, this.costOf(value));
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.totalCost -= existing.cost;
      if (existing.value !== value) this.onEvict?.(existing.value);
    }
    if (cost > this.maxCost) {
      // 单条就超过像素预算：不缓存，但保留调用方手里的值可用（不能在这里清理）。
      return;
    }
    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxEntries || this.totalCost + cost > this.maxCost)
    ) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (!oldest) continue;
      this.totalCost -= oldest.cost;
      this.onEvict?.(oldest.value);
    }
    this.entries.set(key, { value, cost });
    this.totalCost += cost;
  }

  clear(): void {
    for (const entry of this.entries.values()) this.onEvict?.(entry.value);
    this.entries.clear();
    this.totalCost = 0;
  }
}

/** 点阵/浏览器字形缓存上限：避免分数、计时器等动态文本无限堆积。 */
export const GLYPH_CACHE_MAX_ENTRIES = 256;
export const GLYPH_CACHE_MAX_PIXELS = 1_000_000;

/** 按模式与字号创建 Canvas 文字绘制器；默认点阵字体、14px 字号。 */
export function createCanvasTextPainter(
  mode: FontRenderMode = "pixel",
  profile: FontProfile = "j2mejs",
  fontSize: FontSize = DEFAULT_FONT_SIZE,
): TextPainter {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new BoundedCache<ImageData>(
    GLYPH_CACHE_MAX_ENTRIES,
    GLYPH_CACHE_MAX_PIXELS,
    (image) => image.width * image.height,
  );
  /** Canvas2D 路径的着色字形画布缓存：key 含文本/字体/颜色。 */
  const tintedCache = new BoundedCache<HTMLCanvasElement>(
    GLYPH_CACHE_MAX_ENTRIES,
    GLYPH_CACHE_MAX_PIXELS,
    (element) => element.width * element.height,
    (element) => {
      element.width = 0;
      element.height = 0;
    },
  );

  if (mode === "pixel") {
    ensurePixelFont();
    // 点阵字体是异步加载的：加载完成后清空字形缓存，否则第一帧会把回落字形固化住。
    void Promise.all(
      PIXEL_FONTS.map(({ size, family }) =>
        document.fonts.load(`${size}px ${family}`, "新的故事"),
      ),
    )
      .then(() => {
        cache.clear();
        tintedCache.clear();
      })
      .catch(() => undefined);
  }

  /**
   * 把 MIDP 的 face/style 映射成 CSS 字体串。
   *
   * 点阵模式的 face 不分流到系统字体：GameHanFont 本身是等宽拉丁 + 方块中文，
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
    profile === "compact" ? compactFontSize(font) : applicationFontSize(font, fontSize);
  const heightFor = (font?: Font): number => {
    if (profile === "compact") return compactFontSize(font);
    const size = applicationFontSize(font, fontSize);
    if (mode === "browser") return Math.floor(size * BROWSER_HEIGHT_MULTIPLIER);
    return size;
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
      ? applicationFontSize(font, fontSize)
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

  function glyphsFor(text: string, font: Font): ImageData | undefined {
    const cacheKey = `${mode}|${text}|${font.face}:${font.size}:${font.style & 0x0f}`;
    let glyphs = cache.get(cacheKey);
    if (!glyphs) {
      context!.font = fontSpec(sizeFor(font), font);
      glyphs = render(text, font);
      if (!glyphs) return undefined;
      cache.set(cacheKey, glyphs);
    }
    return glyphs;
  }

  function paintCanvas(
    target: Canvas2DContext,
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
    _clip?: TextClip,
  ): void {
    if (!context || text.length === 0) return;
    const glyphs = glyphsFor(text, font);
    if (!glyphs) return;
    const tintKey = `${mode}|${text}|${font.face}:${font.size}:${font.style & 0x0f}|${rgb >>> 0}`;
    let tinted = tintedCache.get(tintKey);
    if (!tinted) {
      tinted = document.createElement("canvas");
      tinted.width = glyphs.width;
      tinted.height = glyphs.height;
      const tintedContext = tinted.getContext("2d");
      if (!tintedContext) return;
      const image = tintedContext.createImageData(glyphs.width, glyphs.height);
      const red = (rgb >>> 16) & 0xff;
      const green = (rgb >>> 8) & 0xff;
      const blue = rgb & 0xff;
      const source = glyphs.data;
      const output = image.data;
      for (let index = 0; index < source.length; index += 4) {
        const alpha = source[index + 3] ?? 0;
        if (alpha === 0) continue;
        output[index] = red;
        output[index + 1] = green;
        output[index + 2] = blue;
        output[index + 3] = alpha;
      }
      tintedContext.putImageData(image, 0, 0);
      tintedCache.set(tintKey, tinted);
    }
    target.drawImage(tinted, x, y);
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
    const glyphs = glyphsFor(text, font);
    if (!glyphs) return;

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

  return { measure, charWidth, height, baseline, paint, paintCanvas };
}
