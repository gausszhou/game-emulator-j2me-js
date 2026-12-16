#!/usr/bin/env node
/**
 * API 缺口审计：把所有本地 JAR 引用的外部 API 和当前实现做差集。
 *
 *   node scripts/audit-api.mjs [jar...]
 *
 * 目的：把「跑某个游戏时才报一句找不到虚方法、改一个再跑下一个」变成
 * 「一次性列出所有缺口，按被引用次数排序，批量补齐」。
 *
 * 做法：
 *   1. 扫每个 class 文件常量池里的 Methodref / InterfaceMethodref / Fieldref，
 *      只保留指向 `javax/microedition/**`、`java/**` 的引用（套件自己的类不算外部 API）；
 *   2. 用 `installLcdui` / `installMedia` 把实现的类库装进一个装好 CLDC 的
 *      Runtime（MIDP 依赖 CLDC），读出所有已定义类的方法表与字段表；
 *   3. 差集 = JAR 引用了、但实现里没有的符号。
 *
 * 输出按「引用该符号的 class 数」降序，越靠前越值得优先补。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ClassFile, Jar, createRuntime } from "../packages/j2me/src/index.ts";
import { DisplayHost, installLcdui, installMedia } from "../packages/midp/src/index.ts";

const EXTERNAL_PREFIXES = ["javax/microedition/", "javax/wireless/", "javax/bluetooth/", "java/"];

/** 建立「已实现符号」集合。 */
function collectImplemented() {
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  installMedia(runtime);

  const own = new Map(); // className -> { methods:Set, fields:Set }
  for (const name of runtime.classNames()) {
    const classFile = runtime.requireClass(name);
    const methodSet = new Set();
    for (const method of classFile.methods) methodSet.add(`${method.name}${method.descriptor}`);
    const fieldSet = new Set();
    for (const field of classFile.fields ?? []) fieldSet.add(`${field.name}:${field.descriptor}`);
    own.set(classFile.name, { methods: methodSet, fields: fieldSet });
  }

  /**
   * 虚分派与字段解析都会沿父类链查找，所以判断「有没有实现」必须走继承链，
   * 否则 Canvas.getHeight()（实际由 Displayable 提供）会被误报成缺口。
   */
  const resolve = (className, key, kind) => {
    let current = className;
    const seen = new Set();
    while (current && !seen.has(current)) {
      seen.add(current);
      const entry = own.get(current);
      if (entry && entry[kind].has(key)) return true;
      const classFile = runtime.getClass(current);
      current = classFile?.superName ?? undefined;
    }
    return false;
  };

  return { own, resolve, classNames: new Set(runtime.classNames()) };
}

/** 从常量池里抽出外部引用。 */
function collectReferenced(jar) {
  const methods = new Map(); // key -> Set(jarClass)
  const fields = new Map();
  const classes = new Map();

  const add = (map, key, owner) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(owner);
  };

  for (const entryName of jar.entryNames) {
    if (!entryName.endsWith(".class")) continue;
    let classFile;
    try {
      classFile = ClassFile.parse(jar.read(entryName));
    } catch {
      continue;
    }
    const pool = classFile.constantPool;
    for (let index = 0; index < pool.entries.length; index += 1) {
      const item = pool.entries[index];
      if (!item) continue;
      try {
        if (item.tag === 10 || item.tag === 11) {
          const owner = pool.className(item.classIndex);
          if (!EXTERNAL_PREFIXES.some((prefix) => owner.startsWith(prefix))) continue;
          const nameType = pool.entries[item.nameAndTypeIndex];
          if (!nameType) continue;
          // NameAndType 的描述符索引复用在 nameAndTypeIndex 字段里（见 ClassFile 解析）。
          const name = pool.utf8(nameType.nameIndex);
          const descriptor = pool.utf8(nameType.nameAndTypeIndex);
          add(methods, `${owner}.${name}${descriptor}`, classFile.name);
        } else if (item.tag === 9) {
          const owner = pool.className(item.classIndex);
          if (!EXTERNAL_PREFIXES.some((prefix) => owner.startsWith(prefix))) continue;
          const nameType = pool.entries[item.nameAndTypeIndex];
          if (!nameType) continue;
          const name = pool.utf8(nameType.nameIndex);
          const descriptor = pool.utf8(nameType.nameAndTypeIndex);
          add(fields, `${owner}.${name}:${descriptor}`, classFile.name);
        } else if (item.tag === 7) {
          const owner = pool.className(index);
          if (!EXTERNAL_PREFIXES.some((prefix) => owner.startsWith(prefix))) continue;
          add(classes, owner, classFile.name);
        }
      } catch {
        // 脏常量池条目直接跳过
      }
    }
  }
  return { methods, fields, classes };
}

function jarPaths(args) {
  if (args.length > 0) return args;
  const dir = join(process.cwd(), ".tmp", "roms");
  if (!existsSync(dir)) return [];
  const found = [];
  for (const name of readdirSync(dir)) {
    if (name.toLowerCase().endsWith(".jar")) found.push(join(dir, name));
  }
  const free = join(dir, "free");
  if (existsSync(free)) {
    for (const name of readdirSync(free)) {
      if (name.toLowerCase().endsWith(".jar")) found.push(join(free, name));
    }
  }
  return found.sort();
}

const implemented = collectImplemented();
const paths = jarPaths(process.argv.slice(2));
if (paths.length === 0) {
  console.error("没有找到 JAR：把样本放到 .tmp/roms/ 或显式传路径");
  process.exit(1);
}

console.log(`已实现：${implemented.classNames.size} 个类`);
console.log(`扫描样本：${paths.length} 个 JAR\n`);

const missingMethods = new Map();
const missingFields = new Map();
const missingClasses = new Map();
let scanned = 0;

for (const path of paths) {
  let jar;
  try {
    jar = new Jar(new Uint8Array(readFileSync(path)));
  } catch (error) {
    console.warn(`跳过 ${path}：${error.message}`);
    continue;
  }
  scanned += 1;
  const referenced = collectReferenced(jar);
  const sampleName = path.split("/").pop();

  for (const [key, owners] of referenced.methods) {
    const dot = key.indexOf(".");
    const owner = key.slice(0, dot);
    const member = key.slice(dot + 1);
    if (!implemented.classNames.has(owner)) continue; // 类本身缺失时单独统计
    if (implemented.resolve(owner, member, "methods")) continue;
    if (!missingMethods.has(key)) missingMethods.set(key, new Map());
    const perSample = missingMethods.get(key);
    for (const owner of owners) perSample.set(owner, sampleName);
  }
  for (const [key, owners] of referenced.fields) {
    const dot = key.indexOf(".");
    const owner = key.slice(0, dot);
    const member = key.slice(dot + 1);
    if (!implemented.classNames.has(owner)) continue;
    if (implemented.resolve(owner, member, "fields")) continue;
    if (!missingFields.has(key)) missingFields.set(key, new Map());
    const perSample = missingFields.get(key);
    for (const owner of owners) perSample.set(owner, sampleName);
  }
  for (const [name, owners] of referenced.classes) {
    if (implemented.classNames.has(name)) continue;
    if (!missingClasses.has(name)) missingClasses.set(name, new Map());
    const perSample = missingClasses.get(name);
    for (const owner of owners) perSample.set(owner, sampleName);
  }
}

/** 类名不含 '.'，成员是 name+descriptor；用第一个 '.' 之后切开。 */
const byClass = (key) => {
  const dot = key.indexOf(".");
  return dot === -1 ? key : key.slice(0, dot);
};

function report(title, map) {
  console.log(`\n=== ${title}：${map.size} 个 ===`);
  const rows = [...map.entries()]
    .map(([key, callers]) => ({ key, callers: callers.size }))
    .sort((a, b) => b.callers - a.callers || a.key.localeCompare(b.key));
  let currentClass = "";
  for (const row of rows) {
    const owner = byClass(row.key);
    if (owner !== currentClass) {
      currentClass = owner;
      console.log(`\n  ${owner}`);
    }
    const member = row.key.slice(owner.length + 1);
    console.log(`    ${String(row.callers).padStart(3)}×  ${member}`);
  }
}

report("缺少的类", missingClasses);
report("缺少的方法", missingMethods);
report("缺少的字段", missingFields);

const totalMissing = missingClasses.size + missingMethods.size + missingFields.size;
console.log(`\n合计缺口：${totalMissing} 个符号（扫描了 ${scanned} 个 JAR）`);
