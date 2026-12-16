import { describe, expect, it } from "vitest";
import { mix } from "../src/screen.ts";
import { Screen } from "../src/screen.ts";
import {
  appArea,
  SCREEN,
  SCREEN_SIZES,
  DEFAULT_SCREEN_SIZE,
  SOFTKEY_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  nextScreenSizeId,
  resolveScreenSize,
  screenSizeId,
  screenSizeLabel,
} from "../src/types.ts";

const pixelAt = (screen: Screen, x: number, y: number): string => {
  const pixels = screen.surface.pixels;
  const at = (y * screen.surface.width + x) * 4;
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

describe("分辨率档案", () => {
  it("提供 176×208 与 240×320 两套尺寸，默认 240×320", () => {
    expect(SCREEN).toEqual({ width: 240, height: 320 });
    expect(SCREEN_SIZES.map((size) => [size.id, size.label, size.width, size.height])).toEqual([
      ["128x160", "128×160", 128, 160],
      ["176x208", "176×208", 176, 208],
      ["176x220", "176×220", 176, 220],
      ["208x208", "208×208", 208, 208],
      ["240x320", "240×320", 240, 320],
      ["320x240", "320×240", 320, 240],
      ["360x640", "360×640", 360, 640],
    ]);
    expect(DEFAULT_SCREEN_SIZE.id).toBe("240x320");
    expect(screenSizeId({ width: 176, height: 208 })).toBe("176x208");
    expect(screenSizeLabel({ width: 176, height: 208 })).toBe("176×208");
    expect(screenSizeId({ width: 128, height: 160 })).toBe("128x160");
    expect(screenSizeId({ width: 360, height: 640 })).toBe("360x640");
    expect(nextScreenSizeId("360x640")).toBe("128x160");
    expect(nextScreenSizeId("176x208")).toBe("176x220");
    expect(resolveScreenSize("176x208")).toEqual({ width: 176, height: 208 });
    expect(resolveScreenSize("bogus")).toEqual(SCREEN);
  });
});

describe("Screen", () => {
  it("默认 240×320，可按分辨率档案创建", () => {
    expect(new Screen().surface.width).toBe(SCREEN.width);
    const small = new Screen({ width: 176, height: 208 });
    expect(small.surface.width).toBe(176);
    expect(small.surface.height).toBe(208);
  });

  it("resize 重建缓冲与画笔，尺寸不变时返回 false", () => {
    const screen = new Screen();
    expect(screen.resize({ width: 240, height: 320 })).toBe(false);
    expect(screen.resize({ width: 176, height: 208 })).toBe(true);
    expect(screen.width).toBe(176);
    expect(screen.height).toBe(208);
    screen.begin(0x0000ff);
    expect(pixelAt(screen, 0, 0)).toBe("0,0,255,255");
    expect(pixelAt(screen, 175, 207)).toBe("0,0,255,255");
    expect(screen.resize({ width: 240, height: 320 })).toBe(true);
    expect(screen.surface.width).toBe(240);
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

  it("176×208 普通模式应用区 176×160，全屏 176×208", () => {
    const small = { width: 176, height: 208 };
    expect(appArea(false, small)).toEqual({
      y: STATUS_BAR_HEIGHT,
      height: 208 - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
    });
    expect(appArea(true, small)).toEqual({ y: 0, height: 208 });
  });
});
