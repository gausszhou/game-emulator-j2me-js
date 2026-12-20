import { afterEach, describe, expect, it } from "vitest";
import {
  BoundedCache,
  sharpenGlyphs,
  slantGlyphs,
  waitForPixelFonts,
  type GlyphBuffer,
} from "../src/emulator/textPainter.ts";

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

describe("字形缓存：条目与像素双上限", () => {
  it("超过条目上限时淘汰最久未使用的条目", () => {
    const cache = new BoundedCache<string>(2, 100, () => 1);
    cache.set("a", "A");
    cache.set("b", "B");
    expect(cache.get("a")).toBe("A");
    cache.set("c", "C");
    expect(cache.size).toBe(2);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("A");
    expect(cache.get("c")).toBe("C");
  });

  it("超过像素上限时淘汰旧条目，超大条目不入缓存", () => {
    const evicted: number[] = [];
    const cache = new BoundedCache<number>(10, 100, (value) => value, (value) => evicted.push(value));
    cache.set("a", 60);
    cache.set("b", 60);
    expect(cache.size).toBe(1);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(60);
    expect(evicted).toEqual([60]);

    cache.set("huge", 101);
    expect(cache.get("huge")).toBeUndefined();
    expect(cache.cost).toBe(60);
    // 未入缓存的超大值不触发清理回调，调用方仍可当帧使用该值。
    expect(evicted).toEqual([60]);
  });

  it("clear 清空条目与代价并回调清理", () => {
    const evicted: string[] = [];
    const cache = new BoundedCache<string>(4, 100, () => 1, (value) => evicted.push(value));
    cache.set("a", "A");
    cache.set("b", "B");
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.cost).toBe(0);
    expect(evicted).toEqual(["A", "B"]);
  });
});

describe("点阵字体预加载等待", () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

  afterEach(() => {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete (globalThis as { document?: unknown }).document;
  });

  function installDocument(load: (font: string, text: string) => Promise<unknown>) {
    const appended: Array<{ id: string; textContent: string }> = [];
    const loaded: string[] = [];
    const document = {
      getElementById: () => null,
      createElement: () => ({ id: "", textContent: "" }),
      head: {
        appendChild: (style: { id: string; textContent: string }) => {
          appended.push(style);
        },
      },
      fonts: {
        load: (font: string, text: string) => {
          loaded.push(font);
          return load(font, text);
        },
      },
    };
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: document,
    });
    return { appended, loaded };
  }

  it("点阵模式先注入 @font-face 并等四套字号都加载完成", async () => {
    const pending: Array<() => void> = [];
    const { appended, loaded } = installDocument(
      () => new Promise<void>((resolve) => pending.push(resolve)),
    );
    let done = false;
    const wait = waitForPixelFonts("pixel").then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(appended).toHaveLength(1);
    expect(appended[0]?.textContent).toContain("GameHanFont 10px");
    expect(appended[0]?.textContent).toContain("GameHanFont 12px");
    expect(appended[0]?.textContent).toContain("GameHanFont 14px");
    expect(appended[0]?.textContent).toContain("GameHanFont 16px");
    expect(loaded).toEqual([
      '10px "GameHanFont 10px"',
      '12px "GameHanFont 12px"',
      '14px "GameHanFont 14px"',
      '16px "GameHanFont 16px"',
    ]);
    expect(done).toBe(false);
    for (const resolve of pending) resolve();
    await wait;
    expect(done).toBe(true);
  });

  it("浏览器字体模式不加载点阵字体", async () => {
    const { appended, loaded } = installDocument(async () => []);
    await waitForPixelFonts("browser");
    expect(appended).toHaveLength(0);
    expect(loaded).toHaveLength(0);
  });

  it("字体加载超时或失败也会继续，不阻塞启动", async () => {
    installDocument(() => new Promise(() => undefined));
    await waitForPixelFonts("pixel", 5);
    installDocument(async () => {
      throw new Error("network");
    });
    await waitForPixelFonts("pixel", 5);
  });
});
