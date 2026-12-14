import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 「通用性」守卫：产品代码里不许出现针对某一款游戏的逻辑。
 *
 * 为什么需要这条测试：排查真实 JAR 时，最省事的做法往往是
 * 「如果类名是 ak 就走这条分支」——它能立刻让某款游戏跑起来，但会把模拟器
 * 变成一个「只为这几个 ROM 服务」的壳子，之后每来一款新游戏都要再开一个洞。
 *
 * 正确的做法是把差异压回到**平台语义**上：同一条规范要求，对所有游戏一视同仁。
 * 本测试把这条纪律固定下来：
 *
 *   1. 产品代码（`packages/*\/src`、`apps/*\/src`）不得出现游戏名、厂商名、ROM 文件名；
 *   2. 不得出现「按 MIDlet 名字/标题分支」的写法；
 *   3. 不得重新引入 `globalThis.__xxx` 这种排查用的临时日志钩子。
 *
 * 排查脚本（`scripts/`）与验收脚本不受此限制——它们的职责就是针对具体样本取证。
 */
const repoRoot = join(import.meta.dirname, "..", "..", "..");

/** 产品代码目录：模拟器本体与宿主。 */
const PRODUCT_DIRS = [
  ...readdirSync(join(repoRoot, "packages")).map((name) => join("packages", name, "src")),
  ...readdirSync(join(repoRoot, "apps")).map((name) => join("apps", name, "src")),
];

/** 具体游戏的标识（标题、厂商、ROM 文件名片段）。 */
const GAME_TOKENS = [
  "彩虹城堡",
  "RainbowCastle",
  "仙剑",
  "NPC.studio",
  "npcstudio",
];

/** 按 MIDlet 名字/标题分支的写法。 */
const TITLE_BRANCH = /\b(midletName|midletTitle|appName|title)\s*(===|==|\.includes\(|\.startsWith\()/;

/** 排查用的临时日志钩子。 */
const DEBUG_HOOK = /globalThis as \{[^}]*__(log|debug|trace)/i;

function collectSources(dir: string): string[] {
  const full = join(repoRoot, dir);
  let entries: string[];
  try {
    entries = readdirSync(full);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    const path = join(full, entry);
    if (statSync(path).isDirectory()) {
      out.push(...collectSources(join(dir, entry)));
    } else if (entry.endsWith(".ts") || entry.endsWith(".vue")) {
      out.push(path);
    }
  }
  return out;
}

/** 规范化注释外的可疑行。注释里提到游戏名是允许的——那是解释「为什么」。 */
function suspiciousLines(file: string, pattern: RegExp): string[] {
  const hits: string[] = [];
  const lines = readFileSync(file, "utf8").split("\n");
  let inBlockComment = false;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      return;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlockComment = true;
      return;
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    // 行尾注释不影响判定：只看代码部分
    const code = line.split("//")[0]!;
    if (pattern.test(code)) {
      hits.push(`${relative(repoRoot, file)}:${index + 1}  ${trimmed}`);
    }
  });
  return hits;
}

describe("产品代码的通用性", () => {
  it("不出现具体游戏的标识", () => {
    const offenders: string[] = [];
    for (const dir of PRODUCT_DIRS) {
      for (const file of collectSources(dir)) {
        for (const token of GAME_TOKENS) {
          offenders.push(...suspiciousLines(file, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("不按 MIDlet 名字分支", () => {
    const offenders: string[] = [];
    for (const dir of PRODUCT_DIRS) {
      for (const file of collectSources(dir)) {
        offenders.push(...suspiciousLines(file, TITLE_BRANCH));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("没有遗留的排查日志钩子", () => {
    const offenders: string[] = [];
    for (const dir of PRODUCT_DIRS) {
      for (const file of collectSources(dir)) {
        offenders.push(...suspiciousLines(file, DEBUG_HOOK));
      }
    }
    expect(offenders).toEqual([]);
  });
});
