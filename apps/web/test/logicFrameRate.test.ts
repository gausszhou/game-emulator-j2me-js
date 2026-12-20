import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LOGIC_FRAME_RATE,
  LOGIC_FRAME_RATES,
  loadLogicFrameRate,
  saveLogicFrameRate,
} from "../src/emulator/logicFrameRate.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(initial: Record<string, string> = {}): Map<string, string> {
  const data = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    },
  });
  return data;
}

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("逻辑帧率设置", () => {
  it("提供 10 / 15 / 30 / 60Hz 档位，默认 60Hz", () => {
    expect(LOGIC_FRAME_RATES.map((item) => item.id)).toEqual([10, 15, 30, 60]);
    expect(LOGIC_FRAME_RATES.map((item) => item.label)).toEqual([
      "10 Hz",
      "15 Hz",
      "30 Hz",
      "60 Hz",
    ]);
    expect(DEFAULT_LOGIC_FRAME_RATE).toBe(60);
  });

  it("持久化到 localStorage，非法值回落到 60Hz", () => {
    const data = installStorage();
    expect(loadLogicFrameRate()).toBe(60);
    saveLogicFrameRate(15);
    expect(data.get("j2me:logic-fps")).toBe("15");
    expect(loadLogicFrameRate()).toBe(15);
    saveLogicFrameRate(60);
    expect(loadLogicFrameRate()).toBe(60);
    data.set("j2me:logic-fps", "25");
    expect(loadLogicFrameRate()).toBe(60);
    data.set("j2me:logic-fps", "invalid");
    expect(loadLogicFrameRate()).toBe(60);
    // 已移除的 20 / 50 Hz 旧值回落默认 60 Hz。
    data.set("j2me:logic-fps", "20");
    expect(loadLogicFrameRate()).toBe(60);
    data.set("j2me:logic-fps", "50");
    expect(loadLogicFrameRate()).toBe(60);
  });
});
