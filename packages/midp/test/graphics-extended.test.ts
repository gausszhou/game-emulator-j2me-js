import { Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Font, Graphics, installLcdui, Surface } from "../src/index.ts";

/**
 * Graphics 的线段样式、透明度校验与弧线/圆角矩形绘制。
 * 参数越界必须抛 Java IllegalArgumentException（不能再静默夹取），
 * 弧线角度按 MIDP 定义：0° 为 3 点钟方向、逆时针为正。
 */
function pixel(surface: Surface, x: number, y: number): number[] {
  const index = (y * surface.width + x) * 4;
  return [
    surface.pixels[index]!,
    surface.pixels[index + 1]!,
    surface.pixels[index + 2]!,
    surface.pixels[index + 3]!,
  ];
}

function makeGraphics(width = 14, height = 14) {
  const surface = new Surface(width, height);
  const graphics = new Graphics(surface);
  graphics.setColor(0xff0000);
  return { surface, graphics };
}

describe("Graphics 描边样式与透明度（MIDP-GRAPHICS-011）", () => {
  it("setStrokeStyle 只接受 SOLID/DOTTED，非法值抛异常且不改变原值", () => {
    const { graphics } = makeGraphics();
    expect(graphics.getStrokeStyle()).toBe(Graphics.SOLID);
    graphics.setStrokeStyle(Graphics.DOTTED);
    expect(graphics.getStrokeStyle()).toBe(Graphics.DOTTED);
    expect(() => graphics.setStrokeStyle(2)).toThrow();
    expect(() => graphics.setStrokeStyle(-1)).toThrow();
    expect(graphics.getStrokeStyle()).toBe(Graphics.DOTTED);
    graphics.setStrokeStyle(Graphics.SOLID);
    expect(graphics.getStrokeStyle()).toBe(Graphics.SOLID);
  });

  it("setAlpha 接受 0–255，越界抛异常且不改变原值", () => {
    const { graphics } = makeGraphics();
    expect(graphics.getAlpha()).toBe(255);
    graphics.setAlpha(0);
    expect(graphics.getAlpha()).toBe(0);
    graphics.setAlpha(255);
    expect(graphics.getAlpha()).toBe(255);
    graphics.setAlpha(128);
    expect(graphics.getAlpha()).toBe(128);
    expect(() => graphics.setAlpha(-1)).toThrow();
    expect(() => graphics.setAlpha(256)).toThrow();
    expect(graphics.getAlpha()).toBe(128);
  });

  it("原生层把非法 setStrokeStyle/setAlpha 转成可 catch 的 IllegalArgumentException", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    const surface = new Surface(16, 16);
    const handle = runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    const errorClass = (run: () => unknown): string => {
      try {
        run();
        return "";
      } catch (error) {
        const field = (error as { handle?: number }).handle;
        return field === undefined ? String(error) : runtime.classNameOf(field);
      }
    };

    interpreter.invokeVirtual(handle, "setStrokeStyle", "(I)V", [1]);
    interpreter.invokeVirtual(handle, "setAlpha", "(I)V", [64]);
    expect(interpreter.invokeVirtual(handle, "getStrokeStyle", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(handle, "getAlpha", "()I")).toBe(64);
    expect(errorClass(() => interpreter.invokeVirtual(handle, "setStrokeStyle", "(I)V", [9]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(errorClass(() => interpreter.invokeVirtual(handle, "setAlpha", "(I)V", [300]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(interpreter.invokeVirtual(handle, "getStrokeStyle", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(handle, "getAlpha", "()I")).toBe(64);
  });
});

describe("Graphics 弧线与圆角矩形", () => {
  it("fillArc 按逆时针角度填充扇区，负角度按顺时针扫描", () => {
    const first = makeGraphics(12, 12);
    first.graphics.fillArc(1, 1, 10, 10, 0, 90);
    expect(pixel(first.surface, 9, 3)).toEqual([255, 0, 0, 255]); // 右上方第一象限
    expect(pixel(first.surface, 2, 9)).toEqual([0, 0, 0, 0]);

    const negative = makeGraphics(12, 12);
    negative.graphics.fillArc(1, 1, 10, 10, 0, -90);
    expect(pixel(negative.surface, 9, 9)).toEqual([255, 0, 0, 255]); // 右下方
    expect(pixel(negative.surface, 9, 2)).toEqual([0, 0, 0, 0]);
  });

  it("drawArc 只画圆弧边缘，中心保持空白", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawArc(1, 1, 10, 10, 0, 360);
    expect(pixel(surface, 6, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 6, 6)).toEqual([0, 0, 0, 0]);
  });

  it("fillRoundRect / drawRoundRect 处理圆角与非正尺寸", () => {
    const filled = makeGraphics();
    filled.graphics.fillRoundRect(1, 1, 10, 10, 4, 4);
    expect(pixel(filled.surface, 6, 6)).toEqual([255, 0, 0, 255]);
    expect(pixel(filled.surface, 4, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(filled.surface, 1, 1)).toEqual([0, 0, 0, 0]);

    const outline = makeGraphics();
    outline.graphics.drawRoundRect(1, 1, 10, 10, 4, 4);
    expect(pixel(outline.surface, 6, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(outline.surface, 6, 6)).toEqual([0, 0, 0, 0]);

    const empty = makeGraphics();
    empty.graphics.fillRoundRect(1, 1, 0, 10, 2, 2);
    expect(pixel(empty.surface, 1, 1)).toEqual([0, 0, 0, 0]);
  });
});

describe("Graphics 每次 paint 的默认状态（MIDP-CANVAS-011）", () => {
  it("resetForPaint 恢复裁剪区、平移、颜色、字体、透明度、描边与灰度", () => {
    const { graphics } = makeGraphics(20, 12);
    graphics.setColor(0x123456);
    graphics.translate(5, 6);
    graphics.setClip(1, 2, 3, 4);
    graphics.setAlpha(70);
    graphics.setStrokeStyle(Graphics.DOTTED);
    graphics.setGrayScale(128);
    graphics.setFont(Font.getFont(Font.FACE_MONOSPACE, Font.STYLE_BOLD, Font.SIZE_LARGE));

    graphics.resetForPaint();
    expect(graphics.getColor()).toBe(0x000000);
    expect(graphics.getClipX()).toBe(0);
    expect(graphics.getClipY()).toBe(0);
    expect(graphics.getClipWidth()).toBe(20);
    expect(graphics.getClipHeight()).toBe(12);
    expect(graphics.getTranslateX()).toBe(0);
    expect(graphics.getTranslateY()).toBe(0);
    expect(graphics.getAlpha()).toBe(255);
    expect(graphics.getStrokeStyle()).toBe(Graphics.SOLID);
    expect(graphics.getGrayScale()).toBe(0);
    expect(graphics.getFont()).toBe(Font.getDefaultFont());
  });
});
