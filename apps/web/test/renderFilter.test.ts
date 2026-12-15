import { describe, expect, it } from "vitest";
import {
  LCD_GRID_FACTORS,
  RENDER_FILTERS,
  applyRenderFilter,
  loadRenderFilter,
} from "../src/emulator/renderFilter.ts";

describe("渲染滤镜", () => {
  it("只提供无滤镜与 LCD 两个预设，默认无滤镜", () => {
    expect(RENDER_FILTERS.map((item) => item.id)).toEqual(["none", "lcd"]);
    expect(RENDER_FILTERS.map((item) => item.label)).toEqual(["无滤镜", "LCD"]);
    expect(loadRenderFilter()).toBe("none");
  });

  it("无滤镜不改动任何像素", () => {
    const pixels = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 128]);
    const before = pixels.slice();
    applyRenderFilter(pixels, 2, 1, "none");
    expect([...pixels]).toEqual([...before]);
  });

  it("LCD 按 2×2 网格只压暗奇数行列，保持 alpha 不变", () => {
    expect([...LCD_GRID_FACTORS]).toEqual([1, 0.85, 0.85, 0.85 * 0.85]);
    const pixels = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 100;
      pixels[i + 1] = 200;
      pixels[i + 2] = 40;
      pixels[i + 3] = 255;
    }
    applyRenderFilter(pixels, 4, 4, "lcd");

    const at = (x: number, y: number) => {
      const index = (y * 4 + x) * 4;
      return [...pixels.slice(index, index + 4)];
    };
    expect(at(0, 0)).toEqual([100, 200, 40, 255]);
    expect(at(1, 0)).toEqual([85, 170, 34, 255]);
    expect(at(0, 1)).toEqual([85, 170, 34, 255]);
    // 交点系数 0.85×0.85：100→72、200→144、40→29（浮点四舍五入）
    expect(at(1, 1)).toEqual([72, 144, 29, 255]);
    // 周期性：x=2,y=2 回到不压暗
    expect(at(2, 2)).toEqual([100, 200, 40, 255]);
  });
});
