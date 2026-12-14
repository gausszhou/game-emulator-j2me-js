import { describe, expect, it } from "vitest";
import { mix } from "../src/screen.ts";
import { Screen } from "../src/screen.ts";
import { appArea, SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../src/types.ts";

const pixelAt = (screen: Screen, x: number, y: number): string => {
  const pixels = screen.surface.pixels;
  const at = (y * SCREEN.width + x) * 4;
  return [pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]].join(",");
};

describe("mix", () => {
  it("两端与中点", () => {
    expect(mix(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mix(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080);
  });

  it("比例越界时夹紧", () => {
    expect(mix(0x112233, 0x445566, -1)).toBe(0x112233);
    expect(mix(0x112233, 0x445566, 2)).toBe(0x445566);
  });
});

describe("Screen", () => {
  it("尺寸恒为 240×320（唯一分辨率）", () => {
    expect(SCREEN).toEqual({ width: 240, height: 320 });
    expect(new Screen().surface.width).toBe(SCREEN.width);
  });

  it("begin 清屏并且不透明", () => {
    const screen = new Screen();
    screen.begin(0xff0000);
    expect(pixelAt(screen, 0, 0)).toBe("255,0,0,255");
    expect(pixelAt(screen, SCREEN.width - 1, SCREEN.height - 1)).toBe("255,0,0,255");
  });

  it("blit 只覆盖目标区域，不越界写到下一行", () => {
    const screen = new Screen();
    screen.begin(0x000000);
    // 3×2 的红色源，贴到 (1, 1)。
    const source = {
      width: 3,
      height: 2,
      pixels: new Uint8ClampedArray(3 * 2 * 4).fill(255),
    };
    screen.blit(source, 1, 1);

    expect(pixelAt(screen, 1, 1)).toBe("255,255,255,255");
    expect(pixelAt(screen, 3, 1)).toBe("255,255,255,255");
    expect(pixelAt(screen, 4, 1)).toBe("0,0,0,255");
    // 源只有 3 宽，第 2 行的 (0,2) 必须还是背景色。
    expect(pixelAt(screen, 0, 2)).toBe("0,0,0,255");
    expect(pixelAt(screen, 1, 2)).toBe("255,255,255,255");
  });

  it("blit 超出右边界时截断而不是溢出到下一行", () => {
    const screen = new Screen();
    screen.begin(0x000000);
    const source = { width: 10, height: 1, pixels: new Uint8ClampedArray(10 * 4).fill(255) };
    screen.blit(source, SCREEN.width - 4, 0);
    expect(pixelAt(screen, SCREEN.width - 1, 0)).toBe("255,255,255,255");
    // 下一行第一个像素不应被写。
    expect(pixelAt(screen, 0, 1)).toBe("0,0,0,255");
  });

  it("gradient 上下确实不同", () => {
    const screen = new Screen();
    screen.begin(0x000000);
    screen.gradient(0x000000, 0xffffff, 0, 0, 10, 10);
    expect(pixelAt(screen, 0, 0)).not.toBe(pixelAt(screen, 0, 9));
  });
});

describe("appArea", () => {
  it("非全屏扣掉状态栏与软键栏", () => {
    expect(appArea(false)).toEqual({
      y: STATUS_BAR_HEIGHT,
      height: SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
    });
  });

  it("全屏占满整屏", () => {
    expect(appArea(true)).toEqual({ y: 0, height: SCREEN.height });
  });
});
