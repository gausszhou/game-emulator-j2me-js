#!/usr/bin/env node
/**
 * 编译 tests/java 下的测试 MIDlet / 普通类，供语义套件与冒烟测试使用。
 *
 * 约定（M1 起落地）：
 * - `tests/java/**` 放测试源码，`tests/java/api/**` 放 `javax.microedition.*` 的编译桩；
 * - 产物进 `.tmp/test-classes/`（已 gitignore），最终打包成 `.jar` 放进 `tests/fixtures/jars/`；
 * - **只有开发机需要 JDK**（17+，用 `--release 8` 产出 52.0 字节码）；CI 直接使用提交进仓库的 fixture。
 *
 * M0 只做环境检查与目录扫描：还没有测试源码时不应失败。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const sourceRoot = join(root, "tests", "java");
const outDir = join(root, ".tmp", "test-classes");

/** 递归收集 .java 源码。 */
function collectJavaFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      files.push(...collectJavaFiles(path));
    } else if (entry.endsWith(".java")) {
      files.push(path);
    }
  }
  return files;
}

if (!existsSync(sourceRoot)) {
  console.log(
    `[build:test-jars] 未找到 ${relative(root, sourceRoot)}，语义套件尚未落地（M1.2），跳过。`,
  );
  process.exit(0);
}

const sources = collectJavaFiles(sourceRoot).sort();
if (sources.length === 0) {
  console.log("[build:test-jars] tests/java 为空，跳过。");
  process.exit(0);
}

const javac = spawnSync("javac", ["-version"], { encoding: "utf8" });
if (javac.status !== 0) {
  console.error(
    "[build:test-jars] 需要 JDK 17+：找不到 javac。\n" +
      "  这个脚本只在开发机运行；CI 使用 tests/fixtures/jars 里已提交的产物。",
  );
  process.exit(1);
}

console.log(
  `[build:test-jars] javac ${javac.stdout.trim() || javac.stderr.trim()}，编译 ${sources.length} 个源文件 → ${relative(root, outDir)}`,
);

const result = spawnSync(
  "javac",
  [
    "--release",
    "8",
    "-encoding",
    "UTF-8",
    "-sourcepath",
    sourceRoot,
    "-d",
    outDir,
    ...sources,
  ],
  { stdio: "inherit" },
);

if (result.status !== 0) {
  console.error("[build:test-jars] 编译失败。");
  process.exit(result.status ?? 1);
}

// TODO(M1.3)：把编译产物按套件打成 JAR（需要 `jar` 工具），写入 tests/fixtures/jars/ 并生成 sha256 清单。
console.log("[build:test-jars] 编译完成；JAR 打包在 M1.3 接入。");
