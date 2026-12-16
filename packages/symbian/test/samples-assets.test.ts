import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeIcon } from "../src/ui/icon.ts";

const PUBLIC_ROOT = join(import.meta.dirname, "..", "..", "..", "apps", "web", "public");
const ROM_BASE = "https://www.gausszhou.top/static/data/roms/j2me/";

interface StoreGame {
  name: string;
  url: string;
  uid?: string;
  icon?: string;
}

function readStoreGames(): StoreGame[] {
  const data = JSON.parse(readFileSync(join(PUBLIC_ROOT, "samples.json"), "utf8")) as {
    games: StoreGame[];
  };
  return data.games;
}

describe("应用商店清单图标与样本地址", () => {
  it("每条商店条目都带有可解码的图标资源", () => {
    const games = readStoreGames();
    expect(games.length).toBeGreaterThan(0);
    for (const game of games) {
      expect(game.icon, game.name).toBeTruthy();
      const bytes = new Uint8Array(readFileSync(join(PUBLIC_ROOT, game.icon!)));
      expect(decodeIcon(bytes), game.name).toBeDefined();
    }
  });

  it("全部样本（含四个 JBenchmark）指向 j2me 目录并带稳定 uid", () => {
    const games = readStoreGames();
    expect(games).toHaveLength(15);
    const names = games.map((game) => game.name);
    for (const name of ["JBenchmark", "JBenchmark2", "JBenchmark3D", "JBenchmarkHD"]) {
      expect(names).toContain(name);
    }
    for (const game of games) {
      expect(game.url.startsWith(ROM_BASE), game.name).toBe(true);
      expect(game.url.endsWith(".jar"), game.name).toBe(true);
      expect(game.uid, game.name).toMatch(/^[0-9a-f]{16}$/);
    }
    for (const name of ["JBenchmark", "JBenchmark2", "JBenchmark3D", "JBenchmarkHD"]) {
      const game = games.find((entry) => entry.name === name)!;
      expect(game.url).toBe(`${ROM_BASE}${name}.jar`);
    }
  });

  it("不再携带预置应用清单与 JAR", () => {
    expect(existsSync(join(PUBLIC_ROOT, "preinstalled.json"))).toBe(false);
    expect(existsSync(join(PUBLIC_ROOT, "preinstalled"))).toBe(false);
  });
});
