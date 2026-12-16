import { afterEach, describe, expect, it } from "vitest";
import { localStoragePimStorage } from "../src/emulator/pimStorage.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(): Map<string, string> {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
  return data;
}

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("浏览器 PIM 联系人存储适配器", () => {
  it("按命名空间保存/读取快照并支持删除", () => {
    const data = installStorage();
    const snapshot = {
      version: 1,
      categories: ["Friends"],
      items: [
        {
          fields: [
            {
              field: 115,
              values: [{ value: "13800138000", attributes: 128 }],
            },
          ],
          categories: ["Friends"],
          committed: true,
        },
      ],
    };
    localStoragePimStorage.save("app-a", snapshot);
    expect(data.has("j2me:pim:app-a")).toBe(true);
    expect(localStoragePimStorage.load("app-a")).toEqual(snapshot);
    expect(localStoragePimStorage.load("app-b")).toBeUndefined();
    localStoragePimStorage.remove("app-a");
    expect(localStoragePimStorage.load("app-a")).toBeUndefined();
  });

  it("坏 JSON 回落到 undefined，存储抛错时保存不抛异常", () => {
    const data = installStorage();
    data.set("j2me:pim:broken", "{not-json");
    expect(localStoragePimStorage.load("broken")).toBeUndefined();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {
          throw new Error("blocked");
        },
      },
    });
    expect(localStoragePimStorage.load("any")).toBeUndefined();
    expect(() =>
      localStoragePimStorage.save("any", { version: 1, categories: [], items: [] }),
    ).not.toThrow();
    expect(() => localStoragePimStorage.remove("any")).not.toThrow();
  });
});
