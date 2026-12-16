import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SCREEN_SIZE_ID,
  SCREEN_SIZES,
  loadScreenSize,
  normalizeScreenSizeId,
  resolveScreenSize,
  saveScreenSize,
} from "../src/emulator/screenSize.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(initial: Record<string, string> = {}): Map<string, string> {
  const data = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  return data;
}

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("屏幕分辨率设置", () => {
  it("提供七套屏幕尺寸，默认 240×320", () => {
    expect(SCREEN_SIZES.map((item) => item.id)).toEqual([
      "128x160",
      "176x208",
      "176x220",
      "208x208",
      "240x320",
      "320x240",
      "360x640",
    ]);
    expect(SCREEN_SIZES.map((item) => item.label)).toEqual([
      "128×160",
      "176×208",
      "176×220",
      "208×208",
      "240×320",
      "320×240",
      "360×640",
    ]);
    expect(DEFAULT_SCREEN_SIZE_ID).toBe("240x320");
    expect(loadScreenSize()).toBe("240x320");
    expect(resolveScreenSize("176x208")).toEqual({ width: 176, height: 208 });
    expect(resolveScreenSize("360x640")).toEqual({ width: 360, height: 640 });
  });

  it("缺失或非法持久化值回落到 240×320，合法值可恢复", () => {
    installStorage({ "j2me:screen-size": "bogus" });
    expect(loadScreenSize()).toBe("240x320");
    installStorage({ "j2me:screen-size": "176x208" });
    expect(loadScreenSize()).toBe("176x208");
    installStorage({ "j2me:screen-size": "240x320" });
    expect(loadScreenSize()).toBe("240x320");
  });

  it("保存后写入固定 key 并可读回，非法输入会归一", () => {
    const data = installStorage();
    saveScreenSize("176x208");
    expect(data.get("j2me:screen-size")).toBe("176x208");
    expect(loadScreenSize()).toBe("176x208");
    saveScreenSize("240x320");
    expect(data.get("j2me:screen-size")).toBe("240x320");
    expect(loadScreenSize()).toBe("240x320");
    expect(normalizeScreenSizeId("nope")).toBe("240x320");
  });
});
