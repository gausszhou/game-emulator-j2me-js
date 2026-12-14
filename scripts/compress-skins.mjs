#!/usr/bin/env node
/**
 * 压缩机型皮肤图（`apps/web/src/layouts/*-skin.png`）。
 *
 *   node scripts/compress-skins.mjs [--colors 256] [--check] [文件...]
 *
 * 这些皮肤是手机照片，色数与 alpha 层次都很丰富（14k / 33k 色，192 / 105 种 alpha），
 * 不能简单压成「少色 + 无透明」。做法是**调色板量化到 256 色**（保留 tRNS 透明）：
 *
 * | 文件 | 原始 | 压缩后 | PSNR |
 * |---|---|---|---|
 * | nokia216-skin.png | 123 KB | 38 KB | 47.2 dB |
 * | ngage-skin.png | 529 KB | 162 KB | 47.5 dB |
 *
 * 47 dB 属于「肉眼不可分辨」区间；PI 上的定长对话框、N-GAGE 的按键字样都保持清晰。
 * 注意**不要用抖动**（`-dither`）：实测体积反而变大（156 / 541 KB），画质也更低。
 *
 * `--check` 只报告体积，不改文件，便于在 CI 或提交前确认没有塞回未压缩的原图。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const colors = option("colors", "256");
const checkOnly = args.includes("--check");
const dir = resolve("apps/web/src/layouts");
const explicit = args.filter((arg) => arg.endsWith(".png"));

// 未压缩的皮肤超过这个体积就值得提醒（两张都在 150 KB 以上）
const BUDGET_KB = 200;

const files = (
  explicit.length > 0
    ? explicit.map((file) => resolve(file))
    : readdirSync(dir)
        .filter((name) => name.endsWith("-skin.png"))
        .map((name) => join(dir, name))
).filter((file) => existsSync(file));

if (files.length === 0) {
  console.error(`没有找到皮肤图：${dir}`);
  process.exit(1);
}

/** PNG 头里的颜色类型：3 = 调色板。已经是调色板的图不要再量化，否则每跑一次都会再劣化一点。 */
function isPalette(file) {
  const header = readFileSync(file).subarray(0, 26);
  return header[25] === 3;
}

let changed = 0;
for (const file of files) {
  const before = statSync(file).size;
  const palette = isPalette(file);
  if (checkOnly) {
    const kb = before / 1024;
    const flag = palette ? " ✅ 已是调色板" : kb > BUDGET_KB ? "  ⚠ 超过预算，建议压缩" : "  ✅";
    console.log(`${file}：${kb.toFixed(0)} KB${flag}`);
    continue;
  }
  // 幂等：已经量化过的图不再动，避免反复跑导致逐步劣化
  if (palette) {
    console.log(`${file}：${(before / 1024).toFixed(0)} KB，已是调色板，跳过`);
    continue;
  }
  const temp = `${file}.tmp.png`;
  execFileSync("magick", [
    file,
    "-strip",
    "-colors",
    colors,
    "-define",
    "png:compression-level=9",
    temp,
  ]);
  const after = statSync(temp).size;
  if (after < before) {
    execFileSync("mv", [temp, file]);
    changed += 1;
    console.log(
      `${file}：${(before / 1024).toFixed(0)} KB → ${(after / 1024).toFixed(0)} KB（省 ${((1 - after / before) * 100).toFixed(0)}%）`,
    );
  } else {
    execFileSync("rm", [temp]);
    console.log(`${file}：${(before / 1024).toFixed(0)} KB，已经足够小，未改动`);
  }
}
console.log(checkOnly ? "" : `\n完成：${changed} 个文件被压缩`);
