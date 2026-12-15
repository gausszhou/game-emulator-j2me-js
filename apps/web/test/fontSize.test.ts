import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  loadFontSize,
  saveFontSize,
} from "../src/emulator/fontSize.ts";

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

describe("字号挡位", () => {
  it("提供 12px / 14px / 16px 三档，默认 14px", () => {
    expect(FONT_SIZES.map((item) => item.id)).toEqual([12, 14, 16]);
    expect(FONT_SIZES.map((item) => item.label)).toEqual(["12px", "14px", "16px"]);
    expect(DEFAULT_FONT_SIZE).toBe(14);
    expect(loadFontSize()).toBe(14);
  });

  it("缺失或非法持久化值回落到 14px，合法值可恢复", () => {
    installStorage({ "j2me:font-size": "bogus" });
    expect(loadFontSize()).toBe(14);
    installStorage({ "j2me:font-size": "12" });
    expect(loadFontSize()).toBe(12);
    installStorage({ "j2me:font-size": "16" });
    expect(loadFontSize()).toBe(16);
  });

  it("保存后写入固定 key 并可读回，16px 也正常生效", () => {
    const data = installStorage();
    saveFontSize(16);
    expect(data.get("j2me:font-size")).toBe("16");
    expect(loadFontSize()).toBe(16);
    saveFontSize(12);
    expect(data.get("j2me:font-size")).toBe("12");
    expect(loadFontSize()).toBe(12);
  });
});
