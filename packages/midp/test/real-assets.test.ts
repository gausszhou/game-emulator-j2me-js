import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Jar } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { decodePng } from "../src/index.ts";

/**
 * 用本地 `.tmp/roms` 里的真实 JAR 验证 PNG 解码器。
 * 没有样本时自动跳过（CI 不依赖商业资源）。
 */
const romsDirectory = join(process.cwd(), ".tmp", "roms");
const jars = existsSync(romsDirectory)
  ? readdirSync(romsDirectory)
      .filter((name) => name.toLowerCase().endsWith(".jar"))
      .sort()
  : [];

describe.skipIf(jars.length === 0)("真实 JAR 的 PNG 资源", () => {
  for (const name of jars) {
    it(`${name} 的 PNG 全部可解码`, () => {
      const jar = new Jar(new Uint8Array(readFileSync(join(romsDirectory, name))));
      const entries = jar.entryNames.filter((entry) => entry.toLowerCase().endsWith(".png"));
      const failures: string[] = [];

      for (const entry of entries) {
        try {
          const decoded = decodePng(jar.read(entry));
          if (decoded.width <= 0 || decoded.height <= 0) {
            failures.push(`${entry}: 尺寸为 0`);
          }
        } catch (error) {
          failures.push(`${entry}: ${(error as Error).message}`);
        }
      }

      expect(failures).toEqual([]);
      expect(entries.length).toBeGreaterThan(0);
    });
  }
});
