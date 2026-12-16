import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCREEN_SIZE_ID,
  SCREEN_SIZES,
  normalizeScreenSizeId,
  resolveScreenSize,
} from "../src/emulator/screenSize.ts";

describe("屏幕分辨率设置", () => {
  it("提供最大 240×320 的五套竖屏尺寸，默认 240×320", () => {
    expect(SCREEN_SIZES.map((item) => item.id)).toEqual([
      "128x160",
      "176x208",
      "176x220",
      "208x208",
      "240x320",
    ]);
    expect(SCREEN_SIZES.map((item) => item.label)).toEqual([
      "128×160",
      "176×208",
      "176×220",
      "208×208",
      "240×320",
    ]);
    expect(DEFAULT_SCREEN_SIZE_ID).toBe("240x320");
    expect(resolveScreenSize("176x208")).toEqual({ width: 176, height: 208 });
    expect(resolveScreenSize("360x640")).toEqual({ width: 240, height: 320 });
    expect(normalizeScreenSizeId("320x240")).toBe("240x320");
    expect(normalizeScreenSizeId("360x640")).toBe("240x320");
  });

  it("非法尺寸归一为默认 240×320（分辨率由设备档案派生，无独立持久化）", () => {
    expect(normalizeScreenSizeId("nope")).toBe("240x320");
    expect(normalizeScreenSizeId(undefined)).toBe("240x320");
  });
});
