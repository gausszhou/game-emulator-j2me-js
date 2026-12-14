import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `scripts/` 的健康检查。
 *
 * 为什么需要：脚本不在 `pnpm test` 的覆盖范围内，包拆分（ADR-0012 / ADR-0013）
 * 之后没人跑就会烂掉——CI 上 `node scripts/bench.mjs` 就是因为导入路径指向
 * 已搬迁的文件而直接 ERR_MODULE_NOT_FOUND 失败。
 *
 * 这里检查两类「静态就能发现」的退化：
 *   1. 相对导入的文件必须存在；
 *   2. 不得无参构造 `new Runtime()`——拆分后内核不认识任何 `java.*` 类，
 *      空类库连 `java/lang/Object` 都没有，必须用 `createRuntime()`。
 */
const repoRoot = join(import.meta.dirname, "..", "..", "..");
const scriptsDir = join(repoRoot, "scripts");

function scripts(): string[] {
  return readdirSync(scriptsDir)
    .filter((name) => name.endsWith(".mjs"))
    .map((name) => join(scriptsDir, name));
}

describe("scripts 的健康度", () => {
  it("相对导入都指向存在的文件", () => {
    const broken: string[] = [];
    for (const file of scripts()) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
        const target = resolve(dirname(file), match[1]!);
        if (!existsSync(target)) {
          broken.push(`${relative(repoRoot, file)}: ${match[1]}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  /**
   * 允许保留空类库的脚本：它们**只解析 class 文件、不执行字节码**，
   * 空内核反而是对的（不必要地装 CLDC 会拖慢扫描）。
   */
  const ALLOW_BARE_RUNTIME = new Set(["audit-api.mjs"]);

  it("不出现无参的 new Runtime()", () => {
    const offenders: string[] = [];
    for (const file of scripts()) {
      if (ALLOW_BARE_RUNTIME.has(file.split("/").pop()!)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        const trimmed = line.trim();
        // 跳过块注释的续行（以 * 开头）与行注释
        if (trimmed.startsWith("*") || trimmed.startsWith("//")) return;
        const code = line.split("//")[0]!;
        if (/\bnew Runtime\(\s*\)/.test(code)) {
          offenders.push(`${relative(repoRoot, file)}:${index + 1}  ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
