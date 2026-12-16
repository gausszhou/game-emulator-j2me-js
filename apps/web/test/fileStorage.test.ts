import { afterEach, describe, expect, it } from "vitest";
import { localStorageFileStorage } from "../src/emulator/fileStorage.ts";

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

describe("浏览器虚拟盘存储适配器", () => {
  it("按命名空间保存/读取快照并支持删除", () => {
    const data = installStorage();
    const snapshot = {
      version: 1,
      dirs: ["/", "/docs"],
      files: [
        {
          path: "/docs/a.txt",
          bytes: [65, 66],
          lastModified: 123,
          hidden: false,
          readOnly: true,
        },
      ],
    };
    localStorageFileStorage.save("app-a", snapshot);
    expect(data.has("j2me:fs:app-a")).toBe(true);
    expect(localStorageFileStorage.load("app-a")).toEqual(snapshot);
    expect(localStorageFileStorage.load("app-b")).toBeUndefined();
    localStorageFileStorage.remove("app-a");
    expect(localStorageFileStorage.load("app-a")).toBeUndefined();
  });

  it("坏 JSON 回落到 undefined，存储抛错时保存不抛异常", () => {
    const data = installStorage();
    data.set("j2me:fs:broken", "{not-json");
    expect(localStorageFileStorage.load("broken")).toBeUndefined();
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
    expect(localStorageFileStorage.load("any")).toBeUndefined();
    expect(() =>
      localStorageFileStorage.save("any", { version: 1, dirs: ["/"], files: [] }),
    ).not.toThrow();
    expect(() => localStorageFileStorage.remove("any")).not.toThrow();
  });
});
