#!/usr/bin/env node
/**
 * 规范 API 缺口扫描：把 JSR-139 / JSR-118 的类方法清单，与我们的 `coreClass` 声明做差集。
 *
 *   node scripts/api-spec-gap.mjs [--spec cldc|midp] [--refresh] [--class java/util/Vector]
 *
 * 和 `api-gap.mjs` 的区别：
 *
 *   - `api-gap.mjs` 扫描**样本游戏实际调用的** API —— 只能发现「游戏用了但我们没有」；
 *   - 本脚本对着**规范文档**扫 —— 能发现「规范里有、游戏没调用、我们也没实现」的方法。
 *
 * 后者不是纸上谈兵：`Integer.toHexString`、`Vector.firstElement`、
 * `java.util.NoSuchElementException` 都是这么找出来的，它们平时不响，
 * 一旦某款游戏用到就是「找不到方法」。
 *
 * Javadoc 页面缓存到 `.tmp/api-spec/`，离线时可复用；`--refresh` 强制重下。
 * 下载走 `curl`，因此会读取 `http_proxy` / `https_proxy` 环境变量。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CACHE = join(ROOT, ".tmp", "api-spec");

const BASES = {
  cldc: "https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/",
  midp: "https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/",
};

/** 关注度高的类；`--class` 可单独指定。 */
const CLDC_CLASSES = [
  "java/lang/String", "java/lang/StringBuffer", "java/lang/Integer", "java/lang/Long",
  "java/lang/Math", "java/lang/Thread", "java/lang/System", "java/lang/Character",
  "java/lang/Class", "java/lang/Throwable", "java/lang/Runtime",
  "java/util/Vector", "java/util/Hashtable", "java/util/Stack", "java/util/Random",
  "java/util/Calendar", "java/util/Date", "java/util/TimeZone",
  "java/io/DataInputStream", "java/io/DataOutputStream", "java/io/ByteArrayOutputStream",
  "java/io/InputStream", "java/io/OutputStream", "java/io/PrintStream",
];

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const spec = option("spec", "cldc");
const refresh = args.includes("--refresh");
const only = option("class", "");

/** 这些方法从父类继承，类自己的方法表里没有是正常的。 */
const INHERITED = new Set([
  "getClass", "equals", "hashCode", "toString", "notify", "notifyAll", "wait", "clone", "finalize",
]);

/** Javadoc 的「See Also」链接会把别的类的方法带进来，按类名排除。 */
const FALSE_POSITIVES = new Map([
  ["java/lang/String", new Set(["append"])],
  ["java/util/Random", new Set(["currentTimeMillis"])],
  ["java/io/DataInputStream", new Set(["intBitsToFloat", "longBitsToDouble"])],
  ["java/io/DataOutputStream", new Set(["doubleToLongBits", "floatToIntBits"])],
]);

/** 从源码里统计每个类声明了哪些方法。 */
function declaredMethods() {
  const map = new Map();
  const files = [];
  for (const dir of ["packages/cldc/src", "packages/midp/src"]) {
    const full = join(ROOT, dir);
    for (const name of readdirSync(full)) if (name.endsWith(".ts")) files.push(join(full, name));
  }
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/coreClass\(\s*"([^"]+)"/g)) {
      const className = match[1];
      // 方法表是 coreClass 的第一个数组参数。扫描时要跳过字符串字面量，
      // 否则描述符里的 "([B)V" 会被当成数组开始。
      let depth = 0;
      let i = match.index + match[0].length;
      let start = -1;
      let end = -1;
      let inString = false;
      let quote = "";
      for (; i < text.length; i += 1) {
        const ch = text[i];
        if (inString) {
          if (ch === "\\") { i += 1; continue; }
          if (ch === quote) inString = false;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") { inString = true; quote = ch; continue; }
        if (ch === "[") { if (depth === 0) start = i; depth += 1; }
        else if (ch === "]") { depth -= 1; if (depth === 0) { end = i; break; } }
      }
      if (start < 0 || end < 0) continue;
      const names = new Set(
        [...text.slice(start, end).matchAll(/nativeMethod\(\s*"([^"]+)"/g)].map((m) => m[1]),
      );
      if (!map.has(className)) map.set(className, new Set());
      for (const name of names) map.get(className).add(name);
    }
  }
  return map;
}

function specPage(className) {
  const cached = join(CACHE, `${className.replace(/\//g, "_")}.html`);
  if (existsSync(cached) && !refresh) return readFileSync(cached, "utf8");
  mkdirSync(CACHE, { recursive: true });
  // 代理偶尔抽风（curl 退出码 56），重试一次再放弃；抓不到就跳过这个类，
  // 不要因为一次网络抖动让整份报告失败。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      execFileSync("curl", [
        "-s", "--max-time", "40", "--retry", "1",
        `${BASES[spec]}${className}.html`,
        "-o", cached,
      ]);
      if (existsSync(cached)) return readFileSync(cached, "utf8");
    } catch {
      // 落到下一轮重试
    }
  }
  return "";
}

const ours = declaredMethods();
const classes = only ? [only] : CLDC_CLASSES;
const rows = [];

for (const className of classes) {
  const html = specPage(className);
  if (!html) { rows.push([className, null, []]); continue; }
  const simple = className.split("/").pop();
  const specMethods = new Set();
  for (const match of html.matchAll(/href="[^"]*#([a-zA-Z_][a-zA-Z0-9_]*)\(/g)) {
    const name = match[1];
    if (name === simple || INHERITED.has(name)) continue;
    if (FALSE_POSITIVES.get(className)?.has(name)) continue;
    specMethods.add(name);
  }
  const mine = ours.get(className) ?? new Set();
  rows.push([className, specMethods, [...specMethods].filter((name) => !mine.has(name)).sort()]);
}

let total = 0;
for (const [className, specMethods, missing] of rows) {
  if (specMethods === null) { console.log(`${className}: 抓取失败（检查代理或用 --refresh）`); continue; }
  if (missing.length === 0) continue;
  total += missing.length;
  console.log(`${className}（规范 ${specMethods.size} 个方法，缺 ${missing.length}）`);
  console.log(`  ${missing.join(", ")}`);
}
console.log(total === 0 ? "\n✅ 关注的类没有缺口" : `\n合计缺失 ${total} 个方法`);
process.exit(total === 0 ? 0 : 1);
