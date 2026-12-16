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
  it("提供 176×208 与 240×320 两档，默认 240×320", () => {
    expect(SCREEN_SIZES.map((item) => item.id)).toEqual(["176x208", "240x320"]);
    expect(SCREEN_SIZES.map((item) => item.label)).toEqual(["176×208", "240×320"]);
    expect(DEFAULT_SCREEN_SIZE_ID).toBe("240x320");
    expect(loadScreenSize()).toBe("240x320");
    expect(resolveScreenSize("176x208")).toEqual({ width: 176, height: 208 });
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
