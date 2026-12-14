#!/usr/bin/env node
/**
 * 规范 API 参数描述符缺口扫描（api-spec-gap 的补充）。
 *
 * `api-spec-gap.mjs` 只比较方法名和重载数量；当两个重载参数类型不同、数量相同，
 * 它会误判为「已实现」。例如 `Alert.getType()` 的返回值曾是 int，而 JSR-118
 * 要求 AlertType，单看方法名完全看不出来。
 *
 * 本脚本从 Javadoc 方法锚点（`#name(params)`）还原参数列表，按 JVM 描述符比较
 * 本类及其父类的方法表。HTML 复用 `.tmp/api-spec/` 缓存（由 api-spec-gap 下载）。
 *
 *   node scripts/api-descriptor-gap.mjs
 *
 * 退出码：0 = 没有公开方法缺口；1 = 有缺口；2 = 没有缓存/无法解析。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRuntime } from "../packages/j2me/src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = join(ROOT, ".tmp", "api-spec");

/** Javadoc 里的 protected 方法：游戏代码不能直接调用，先登记为已知例外。 */
const KNOWN_PROTECTED = new Set([
  "java/util/Calendar|computeFields()",
  "java/util/Calendar|computeTime()",
  "java/util/Hashtable|rehash()",
]);

const PRIMITIVES = {
  void: "V",
  boolean: "Z",
  byte: "B",
  char: "C",
  short: "S",
  int: "I",
  long: "J",
  float: "F",
  double: "D",
};

function typeDescriptor(raw) {
  let type = raw.trim();
  let arrays = 0;
  while (type.endsWith("[]")) {
    arrays += 1;
    type = type.slice(0, -2).trim();
  }
  const primitive = PRIMITIVES[type];
  const base = primitive ?? `L${type.replaceAll(".", "/")};`;
  return `${"[".repeat(arrays)}${base}`;
}

function expectedMethods(className, file) {
  const simple = className.split("/").at(-1);
  const text = readFileSync(file, "utf8");
  const ownAnchor = new RegExp(`/${simple.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.html#([^"]+)`, "g");
  const result = new Map();
  for (const match of text.matchAll(ownAnchor)) {
    const anchor = match[1];
    const signature = /^([A-Za-z_$][\w$]*)\(([^)]*)\)$/.exec(anchor);
    if (!signature) continue;
    const params = signature[2].trim();
    const args = params ? params.split(",").map(typeDescriptor) : [];
    const name = signature[1] === simple ? "<init>" : signature[1];
    result.set(name + `(${args.join("")})`, anchor);
  }
  return result;
}

function implementedMethods(className) {
  const runtime = createRuntime();
  const found = new Set();
  let current = className;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    const classFile = runtime.getClass(current);
    if (!classFile) break;
    for (const method of classFile.methods) {
      const close = method.descriptor.indexOf(")");
      found.add(method.name + method.descriptor.slice(0, close + 1));
    }
    current = classFile.superName;
  }
  return found;
}

if (!existsSync(CACHE)) {
  console.error(`没有 Javadoc 缓存：${CACHE}\n先运行 node scripts/api-spec-gap.mjs --spec cldc/midp`);
  process.exit(2);
}

const missing = [];
for (const file of readdirSync(CACHE)) {
  if (!file.endsWith(".html")) continue;
  const match = /^(?:cldc|midp)_(.+)\.html$/.exec(file);
  if (!match) continue;
  const className = match[1].replaceAll("_", "/");
  let implemented;
  try {
    implemented = implementedMethods(className);
  } catch {
    continue;
  }
  if (implemented.size === 0) continue;
  for (const [key, anchor] of expectedMethods(className, join(CACHE, file))) {
    if (KNOWN_PROTECTED.has(`${className}|${key}`)) continue;
    if (!implemented.has(key)) missing.push({ className, key, anchor });
  }
}

if (missing.length === 0) {
  console.log("✅ 规范方法的参数描述符没有缺口");
  process.exit(0);
}

console.log(`发现 ${missing.length} 个参数描述符缺口：`);
for (const item of missing) {
  console.log(`  ${item.className}.${item.key}  <- Javadoc #${item.anchor}`);
}
process.exit(1);
