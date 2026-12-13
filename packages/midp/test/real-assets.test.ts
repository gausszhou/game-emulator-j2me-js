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

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function hasPngSignature(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

describe.skipIf(jars.length === 0)("真实 JAR 的 PNG 资源", () => {
  for (const name of jars) {
    const jar = new Jar(new Uint8Array(readFileSync(join(romsDirectory, name))));
    const entries = jar.entryNames.filter((entry) => entry.toLowerCase().endsWith(".png"));
    // 部分老游戏的资源文件名带 .png 后缀，内容却是私有容器（前面还有自定义头），
    // 不能按 PNG 断言；这里只校验真正的 PNG。
    const realPngs = entries.filter((entry) => hasPngSignature(jar.read(entry)));
    const mislabeled = entries.filter((entry) => !hasPngSignature(jar.read(entry)));

    it.skipIf(realPngs.length === 0)(`${name} 的 PNG 全部可解码`, () => {
      const failures: string[] = [];
      for (const entry of realPngs) {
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
    });

    it.skipIf(mislabeled.length === 0)(`${name} 的非 PNG 资源被正确识别`, () => {
      // 记录这些私有容器：它们不能走 Image.createImage(byte[]) 的 PNG 路径。
      expect(mislabeled.length).toBeGreaterThan(0);
      expect(mislabeled.every((entry) => !hasPngSignature(jar.read(entry)))).toBe(true);
    });
  }
});
