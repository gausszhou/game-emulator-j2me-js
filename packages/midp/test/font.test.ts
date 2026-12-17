import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { DisplayHost, Font, Graphics, Image, Surface, installLcdui, type TextPainter } from "../src/index.ts";
import { TEST_TEXT_PAINTER } from "./helpers/textPainter.ts";

function pixel(surface: Surface, x: number, y: number): number {
  return surface.pixels[(y * surface.width + x) * 4 + 3];
}

function makeGraphics(): { graphics: Graphics; surface: Surface } {
  const surface = new Surface(32, 32);
  const graphics = new Graphics(surface);
  graphics.setColor(0xffffff);
  return { graphics, surface };
}

describe("Font", () => {
  it("默认字体度量", () => {
    const font = Font.getDefaultFont();
    expect(font.getHeight()).toBe(8);
    expect(font.getBaselinePosition()).toBe(7);
    expect(font.charWidth("A")).toBe(6);
    expect(font.stringWidth("AB")).toBe(12);
  });

  it("getFont 按 face/style/size 返回不同实例，同参数复用", () => {
    const plain = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM);
    const bold = Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD, Font.SIZE_LARGE);

    // MEDIUM 是默认尺寸，应该与默认字体是同一套度量。
    expect(plain.getHeight()).toBe(Font.getDefaultFont().getHeight());
    expect(bold).not.toBe(plain);
    expect(bold.isBold()).toBe(true);
    expect(bold.getHeight()).toBeGreaterThan(plain.getHeight());
    // 同参数必须复用同一个实例，否则 setFont/getFont 无法互相比较。
    expect(Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD, Font.SIZE_LARGE)).toBe(bold);
  });

  it("SMALL / LARGE 的行高按比例变化", () => {
    const small = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_SMALL);
    const medium = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM);
    const large = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_LARGE);
    expect(small.getHeight()).toBeLessThan(medium.getHeight());
    expect(large.getHeight()).toBeGreaterThan(medium.getHeight());
  });

  it("Java 侧 Font.getFont(face, style, size) 原样接收三个参数", () => {
    const runtime = createRuntime();
    installLcdui(runtime, new DisplayHost(32, 32));
    const handle = runtime.invokeNative(
      "javax/microedition/lcdui/Font",
      "getFont",
      "(III)Ljavax/microedition/lcdui/Font;",
      [Font.FACE_SYSTEM, Font.STYLE_BOLD | Font.STYLE_ITALIC, Font.SIZE_LARGE],
    );
    expect(handle).toBeTypeOf("number");
    const font = runtime.hostAt<Font>(handle!);
    expect(font.face).toBe(Font.FACE_SYSTEM);
    expect(font.isBold()).toBe(true);
    expect(font.isItalic()).toBe(true);
    expect(font.size).toBe(Font.SIZE_LARGE);
  });
});

describe("宿主 TextPainter 的裁剪契约", () => {
  it("Graphics.drawString 把设备裁剪区传给绘制器", () => {
    const surface = new Surface(24, 24);
    const graphics = new Graphics(surface);
    graphics.setClip(5, 6, 7, 8);
    let seen: { x: number; y: number; clip: unknown } | undefined;
    Font.setTextPainter({
      measure: () => 1,
      charWidth: () => 1,
      height: () => 1,
      paint: (_buffer, _text, x, y, _rgb, _font, clip) => {
        seen = { x, y, clip };
      },
    });
    try {
      graphics.drawString("A", 2, 3);
    } finally {
      Font.setTextPainter(null);
    }
    expect(seen).toEqual({ x: 2, y: 3, clip: { x: 5, y: 6, width: 7, height: 8 } });
  });
});

describe("Graphics.drawString", () => {
  let previous: TextPainter | null = null;

  beforeEach(() => {
    previous = Font.getTextPainter();
    Font.setTextPainter(TEST_TEXT_PAINTER);
  });

  afterEach(() => {
    Font.setTextPainter(previous);
  });

  it("通过宿主绘制器把字形画到 surface 上", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawString("A", 0, 0);

    // 测试绘制器每个字符占 6×8 网格，字块为前 5 列 × 前 7 行。
    expect(pixel(surface, 0, 0)).toBe(255);
    expect(pixel(surface, 4, 6)).toBe(255);
    expect(pixel(surface, 5, 0)).toBe(0);
    expect(pixel(surface, 0, 7)).toBe(0);
  });

  it("RIGHT | BOTTOM 锚点按文本尺寸对齐", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawString("AB", 20, 20, Graphics.RIGHT | Graphics.BOTTOM);

    // 文本 12×8，右下角在 (20,20)，左上角是 (8,12)
    expect(pixel(surface, 8, 12)).toBe(255);
    expect(pixel(surface, 20, 20)).toBe(0);
  });

  it("translate 影响文本位置", () => {
    const { graphics, surface } = makeGraphics();
    graphics.translate(3, 3);
    graphics.drawString("A", 0, 0);
    expect(pixel(surface, 3, 3)).toBe(255);
  });

  it("clip 会裁掉文本超出部分", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 1, 8);
    graphics.drawString("A", 0, 0);

    expect(pixel(surface, 0, 0)).toBe(255); // 第 0 列在裁剪区内
    expect(pixel(surface, 1, 0)).toBe(0); // 第 1 列被裁掉
  });

  it("没有宿主绘制器时文字绘制为空操作，占位度量仍可用", () => {
    Font.setTextPainter(null);
    const { graphics, surface } = makeGraphics();
    graphics.drawString("A", 0, 0);
    expect([...surface.pixels].some((value, index) => index % 4 === 3 && value !== 0)).toBe(false);
    expect(Font.getDefaultFont().getHeight()).toBe(8);
    expect(Font.getDefaultFont().stringWidth("AB")).toBe(12);
  });
});

describe("drawString 的锚点矩阵（MIDP-GRAPHICS-004）", () => {
  let previous: TextPainter | null = null;

  beforeEach(() => {
    previous = Font.getTextPainter();
    Font.setTextPainter(TEST_TEXT_PAINTER);
  });

  afterEach(() => {
    Font.setTextPainter(previous);
  });

  /** 画完扫一遍，返回非透明像素的包围盒；没画到东西返回 null。 */
  function boundingBox(surface: Surface) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let y = 0; y < surface.height; y += 1) {
      for (let x = 0; x < surface.width; x += 1) {
        if (pixel(surface, x, y) === 0) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    if (maxX < 0) return null;
    return { left: minX, top: minY, right: maxX, bottom: maxY };
  }

  const font = Font.getDefaultFont();
  const TEXT = "AB";
  const width = font.stringWidth(TEXT);
  const height = font.getHeight();

  function render(x: number, y: number, anchor: number) {
    const { graphics, surface } = makeGraphics();
    graphics.drawString(TEXT, x, y, anchor);
    return boundingBox(surface)!;
  }

  /**
   * 判据用「相对 (0,0) 参考渲染的位移」，而不是绝对包围盒：
   * 字形本身留了字间距（末列不着色），用步进宽度去推绝对边界会差一个像素。
   */
  const base = () => render(0, 0, Graphics.LEFT | Graphics.TOP);

  it("水平锚点：LEFT / HCENTER / RIGHT 的位移", () => {
    const origin = base();
    const x = 14;

    const left = render(x, 0, Graphics.LEFT | Graphics.TOP);
    expect(left.left - origin.left).toBe(x);
    expect(left.top).toBe(origin.top);

    const center = render(x, 0, Graphics.HCENTER | Graphics.TOP);
    expect(center.left - origin.left).toBe(x - Math.floor(width / 2));

    const right = render(x, 0, Graphics.RIGHT | Graphics.TOP);
    expect(right.left - origin.left).toBe(x - width);
  });

  it("垂直锚点：TOP / BOTTOM / BASELINE 的位移", () => {
    const origin = base();
    const y = 18;

    const top = render(0, y, Graphics.LEFT | Graphics.TOP);
    expect(top.top - origin.top).toBe(y);

    const bottom = render(0, y, Graphics.LEFT | Graphics.BOTTOM);
    expect(bottom.top - origin.top).toBe(y - height);

    const baseline = render(0, y, Graphics.LEFT | Graphics.BASELINE);
    expect(baseline.top - origin.top).toBe(y - font.getBaselinePosition());
  });

  it("水平与垂直锚点可以自由组合", () => {
    const origin = base();
    const corner = render(20, 18, Graphics.RIGHT | Graphics.BOTTOM);
    expect(corner.left - origin.left).toBe(20 - width);
    expect(corner.top - origin.top).toBe(18 - height);
  });
});

describe("锚点组合的合法性（MIDP-GRAPHICS-005）", () => {
  it("文本不允许 VCENTER，图像不允许 BASELINE", () => {
    const { graphics } = makeGraphics();
    // 文本：TOP/BASELINE/BOTTOM 三者其一
    expect(() => graphics.drawString("A", 0, 0, Graphics.LEFT | Graphics.VCENTER)).toThrow();
    // 图像：TOP/VCENTER/BOTTOM 三者其一
    const image = Image.createImage(4, 4);
    expect(() => graphics.drawImage(image, 0, 0, Graphics.LEFT | Graphics.BASELINE)).toThrow();
  });

  it("同一方向给了多个锚点算非法", () => {
    const { graphics } = makeGraphics();
    expect(() => graphics.drawString("A", 0, 0, Graphics.LEFT | Graphics.RIGHT)).toThrow();
    expect(() => graphics.drawString("A", 0, 0, Graphics.TOP | Graphics.BOTTOM)).toThrow();
  });

  it("合法组合与 0（等价 TOP|LEFT）都不受影响", () => {
    const { graphics } = makeGraphics();
    for (const anchor of [
      0,
      Graphics.TOP | Graphics.LEFT,
      Graphics.BASELINE | Graphics.HCENTER,
      Graphics.BOTTOM | Graphics.RIGHT,
    ]) {
      expect(() => graphics.drawString("A", 0, 0, anchor), `anchor=${anchor}`).not.toThrow();
    }
    const image = Image.createImage(4, 4);
    for (const anchor of [0, Graphics.TOP | Graphics.LEFT, Graphics.VCENTER | Graphics.HCENTER]) {
      expect(() => graphics.drawImage(image, 0, 0, anchor), `anchor=${anchor}`).not.toThrow();
    }
  });
});

describe("Font 与 Display 的查询方法（MIDP-DISPLAY-005）", () => {
  it("Font 的 face / style / size 访问器与 is* 判定", () => {
    const font = Font.getFont(Font.FACE_PROPORTIONAL, Font.STYLE_BOLD | Font.STYLE_ITALIC, Font.SIZE_LARGE);
    expect(font.face).toBe(Font.FACE_PROPORTIONAL);
    expect(font.style).toBe(Font.STYLE_BOLD | Font.STYLE_ITALIC);
    expect(font.size).toBe(Font.SIZE_LARGE);
    expect(font.isPlain()).toBe(false);
    expect(Font.getFont(Font.FACE_SYSTEM, Font.STYLE_PLAIN, Font.SIZE_MEDIUM).isPlain()).toBe(true);
    expect(Font.getFont(Font.FACE_SYSTEM, Font.STYLE_UNDERLINED, Font.SIZE_MEDIUM).isPlain()).toBe(false);
    expect((font.style & Font.STYLE_BOLD) !== 0).toBe(true);
    expect((font.style & Font.STYLE_ITALIC) !== 0).toBe(true);
    expect((font.style & Font.STYLE_UNDERLINED) !== 0).toBe(false);
  });
});
