import { describe, expect, it } from "vitest";
import { Canvas, Display, Surface } from "../src/index.ts";

describe("@gausszhou/j2me-midp 骨架", () => {
  it("Surface 按 RGBA 分配像素内存", () => {
    const surface = new Surface(2, 3);
    expect(surface.width).toBe(2);
    expect(surface.height).toBe(3);
    expect(surface.pixels.length).toBe(2 * 3 * 4);
  });

  it("Surface 拒绝非法尺寸", () => {
    expect(() => new Surface(0, 10)).toThrow(RangeError);
    expect(() => new Surface(10, 1.5)).toThrow(RangeError);
  });

  it("fill 写入 RGBA，clamp 到 0–255", () => {
    const surface = new Surface(1, 1);
    surface.fill(300, -1, 128, 64);
    expect(Array.from(surface.pixels)).toEqual([255, 0, 128, 64]);

    surface.clear();
    expect(Array.from(surface.pixels)).toEqual([0, 0, 0, 0]);
  });

  it("Canvas 画进 surface 是空实现，但不应抛错", () => {
    const canvas = new Canvas(240, 320);
    const surface = new Surface(240, 320);
    expect(() => canvas.paint(surface)).not.toThrow();
  });

  it("Display 记录当前的 Displayable", () => {
    const display = new Display();
    expect(display.getCurrent()).toBeNull();

    const canvas = new Canvas(128, 160);
    display.setCurrent(canvas);
    expect(display.getCurrent()).toBe(canvas);

    display.setCurrent(null);
    expect(display.getCurrent()).toBeNull();
  });
});
