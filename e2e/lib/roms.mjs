import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./util.mjs";

export const ROM_DIR = join(ROOT, ".tmp", "roms");
export const STORE_SAMPLES = JSON.parse(
  readFileSync(join(ROOT, "apps/web/public/samples.json"), "utf8"),
).games;

export function romPath(name) {
  return join(ROM_DIR, `${name}.jar`);
}

export function missingRoms(names) {
  return names.filter((name) => !existsSync(romPath(name)));
}

export function requireRom(nameOrPath, { allowDownload = false } = {}) {
  const path = nameOrPath.includes("/") || nameOrPath.endsWith(".jar")
    ? nameOrPath
    : romPath(nameOrPath);
  if (!existsSync(path)) {
    throw new Error(
      `找不到 ROM：${path}${allowDownload ? "（可加 --download-samples 下载商店样本）" : ""}`,
    );
  }
  return path;
}

export function missingSampleRoms(samples = STORE_SAMPLES) {
  return samples
    .filter((sample) => !(sample.jarPath && existsSync(sample.jarPath)) && !existsSync(romPath(sample.name)))
    .map((sample) => sample.name);
}

/** 确保商店样本 JAR 存在；显式允许时才联网下载，默认只读本地缓存。 */
export async function ensureSampleJar(sample, { allowDownload = false } = {}) {
  if (sample.jarPath && existsSync(sample.jarPath)) return sample.jarPath;
  const path = romPath(sample.name);
  if (existsSync(path)) return path;
  if (!allowDownload) {
    throw new Error(`缺少商店样本 ROM：${sample.name}（使用 --download-samples 下载）`);
  }
  mkdirSync(ROM_DIR, { recursive: true });
  const response = await fetch(encodeURI(sample.url));
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("下载到空文件");
  writeFileSync(path, bytes);
  return path;
}
