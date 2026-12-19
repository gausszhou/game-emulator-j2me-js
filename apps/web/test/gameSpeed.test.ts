import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_GAME_SPEED,
  GAME_SPEEDS,
  loadGameSpeed,
  saveGameSpeed,
} from "../src/emulator/gameSpeed.ts";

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

describe("游戏速度设置", () => {
  it("提供 1× / 2× 两档，默认 1×", () => {
    expect(GAME_SPEEDS.map((item) => item.id)).toEqual([1, 2]);
    expect(GAME_SPEEDS.map((item) => item.label)).toEqual(["1×", "2×"]);
    expect(DEFAULT_GAME_SPEED).toBe(1);
  });

  it("持久化到 localStorage，非法值回落到 1×", () => {
    const data = installStorage();
    expect(loadGameSpeed()).toBe(1);
    saveGameSpeed(2);
    expect(data.get("j2me:game-speed")).toBe("2");
    expect(loadGameSpeed()).toBe(2);
    saveGameSpeed(1);
    expect(loadGameSpeed()).toBe(1);
    data.set("j2me:game-speed", "4");
    expect(loadGameSpeed()).toBe(1);
    data.set("j2me:game-speed", "invalid");
    expect(loadGameSpeed()).toBe(1);
  });
});
