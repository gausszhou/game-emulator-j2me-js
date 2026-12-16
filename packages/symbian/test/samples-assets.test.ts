import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeIcon } from "../src/ui/icon.ts";

describe("应用商店清单图标", () => {
  it("每条商店条目都带有可解码的图标资源", () => {
    const root = join(import.meta.dirname, "..", "..", "..", "apps", "web", "public");
    const data = JSON.parse(readFileSync(join(root, "samples.json"), "utf8")) as {
      games: Array<{ name: string; icon?: string }>;
    };
    expect(data.games.length).toBeGreaterThan(0);
    for (const game of data.games) {
      expect(game.icon, game.name).toBeTruthy();
      const bytes = new Uint8Array(readFileSync(join(root, game.icon!)));
      expect(decodeIcon(bytes), game.name).toBeDefined();
    }
  });
});
