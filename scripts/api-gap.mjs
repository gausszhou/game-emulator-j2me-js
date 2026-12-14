#!/usr/bin/env node
/**
 * API 缺口扫描：真实 JAR 引用了哪些 `java.*` / `javax.*` 的类与方法，
 * 而我们运行时没有实现。
 *
 *   node scripts/api-gap.mjs .tmp/roms/*.jar
 *
 * 为什么需要它：真实游戏的「按键没反应 / 莫名退回菜单」大多来自某个 API
 * 语义不对或缺方法。靠猜很慢，先把「引用了但不存在」的清单列出来，
 * 缺口一目了然。
 *
 * 只统计**平台类**（java/ 、javax/ 开头），游戏自己的混淆类不算。
 */
import { readFileSync } from "node:fs";
import { ClassFile, Jar, Suite } from "../packages/j2me/src/index.ts";
import { createRuntime } from "../packages/cldc/src/index.ts";
import { DisplayHost, installLcdui } from "../packages/midp/src/index.ts";

/** 我们的运行时装好 CLDC + MIDP 之后，具备哪些类与方法。 */
function buildUniverse() {
  const runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(240, 320));

  const classes = new Map();
  const resolve = (name) => {
    if (classes.has(name)) return classes.get(name) ?? null;
    let classFile = null;
    try {
      classFile = runtime.getClass(name);
    } catch {
      classFile = null;
    }
    classes.set(name, classFile);
    return classFile;
  };

  /** 沿继承链找是否有这个方法。 */
  const hasMethod = (className, methodName, descriptor) => {
    let current = className;
    for (let depth = 0; current && depth < 12; depth += 1) {
      const classFile = resolve(current);
      if (!classFile) return false;
      const found = classFile.methods.some(
        (method) => method.name === methodName && method.descriptor === descriptor,
      );
      if (found) return true;
      current = classFile.superName;
    }
    return false;
  };

  const hasField = (className, fieldName, descriptor) => {
    let current = className;
    for (let depth = 0; current && depth < 12; depth += 1) {
      const classFile = resolve(current);
      if (!classFile) return false;
      const found = classFile.fields.some(
        (field) => field.name === fieldName && field.descriptor === descriptor,
      );
      if (found) return true;
      current = classFile.superName;
    }
    return false;
  };

  return { resolve, hasMethod, hasField };
}

/** 从常量池里收集平台类的方法/字段引用。 */
function collectReferences(classFile) {
  const pool = classFile.constantPool;
  const methods = [];
  const fields = [];
  for (let index = 1; index < pool.entries.length; index += 1) {
    const entry = pool.entries[index];
    if (!entry || (entry.tag !== 9 && entry.tag !== 10 && entry.tag !== 11)) continue;
    let owner;
    try {
      owner = pool.className(entry.classIndex);
    } catch {
      continue;
    }
    if (!owner.startsWith("java/") && !owner.startsWith("javax/")) continue;
    const nameAndType = pool.entries[entry.nameAndTypeIndex];
    if (!nameAndType) continue;
    const name = pool.utf8(nameAndType.nameIndex);
    const descriptor = pool.utf8(nameAndType.nameAndTypeIndex);
    if (entry.tag === 9) fields.push({ owner, name, descriptor });
    else methods.push({ owner, name, descriptor });
  }
  return { methods, fields };
}

const jars = process.argv.slice(2);
if (jars.length === 0) {
  console.error("用法：node scripts/api-gap.mjs <jar> [jar...]");
  process.exit(1);
}

const universe = buildUniverse();

for (const jarPath of jars) {
  console.log(`\n=== ${jarPath}`);
  let suite;
  try {
    suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
  } catch (error) {
    console.log(`  无法解析：${error instanceof Error ? error.message : error}`);
    continue;
  }

  const missingClasses = new Map();
  const missingMethods = new Map();
  const missingFields = new Map();

  for (const className of suite.classes.names()) {
    let classFile;
    try {
      classFile = suite.classes.get(className);
    } catch {
      continue;
    }
    const { methods, fields } = collectReferences(classFile);
    for (const ref of methods) {
      if (!universe.resolve(ref.owner)) {
        missingClasses.set(ref.owner, (missingClasses.get(ref.owner) ?? 0) + 1);
        continue;
      }
      if (!universe.hasMethod(ref.owner, ref.name, ref.descriptor)) {
        const key = `${ref.owner}.${ref.name}${ref.descriptor}`;
        missingMethods.set(key, (missingMethods.get(key) ?? 0) + 1);
      }
    }
    for (const ref of fields) {
      if (!universe.resolve(ref.owner)) continue;
      if (!universe.hasField(ref.owner, ref.name, ref.descriptor)) {
        const key = `${ref.owner}.${ref.name}:${ref.descriptor}`;
        missingFields.set(key, (missingFields.get(key) ?? 0) + 1);
      }
    }
  }

  const report = (title, map) => {
    if (map.size === 0) {
      console.log(`  ${title}：无`);
      return;
    }
    console.log(`  ${title}：${map.size} 项`);
    const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
    for (const [key, count] of sorted.slice(0, 40)) console.log(`    ${key}  ×${count}`);
  };

  report("缺失的类", missingClasses);
  report("缺失的方法", missingMethods);
  report("缺失的字段", missingFields);
}
