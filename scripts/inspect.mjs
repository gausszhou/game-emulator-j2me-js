#!/usr/bin/env node
/**
 * JAR 检视工具：不启动 VM，直接看套件与 class 文件的结构。
 *
 *   node scripts/inspect.mjs                 # 默认检视 .tmp/roms/*.jar
 *   node scripts/inspect.mjs foo.jar bar.jar
 *
 * 输出：套件属性、MIDlet 列表、类版本、StackMap 覆盖率、jsr/ret、资源统计、
 * 引用的 MIDP / 厂商 API。用于在写解释器之前核对目标样本。
 */
import { existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ClassFile, Jar, Suite } from "../packages/j2me/src/index.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const defaultDir = join(root, ".tmp", "roms");

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function shortName(internalName) {
  const simple = internalName.slice(internalName.lastIndexOf("/") + 1);
  return simple;
}

async function collectJars(args) {
  if (args.length > 0) return args.map((path) => path);
  const names = await readdir(defaultDir);
  return names
    .filter((name) => name.toLowerCase().endsWith(".jar"))
    .sort()
    .map((name) => join(defaultDir, name));
}

function summarizeResources(entries) {
  const stats = new Map();
  for (const entry of entries) {
    const extension = extname(entry.name).toLowerCase() || "(无扩展名)";
    const current = stats.get(extension) ?? { count: 0, bytes: 0 };
    current.count += 1;
    current.bytes += entry.uncompressedSize;
    stats.set(extension, current);
  }
  return [...stats.entries()]
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 8)
    .map(([extension, stat]) => `${extension} ×${stat.count} (${formatBytes(stat.bytes)})`);
}

function inspectJar(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const jar = new Jar(bytes);

  const jadPath = path.replace(/\.jar$/i, ".jad");
  const hasJad = existsSync(jadPath);
  const jadText = hasJad ? readFileSync(jadPath, "utf8") : undefined;
  const suite = Suite.fromJar(jar, jadText);

  console.log(`\n== ${basename(path)}  ${formatBytes(bytes.byteLength)} · ${jar.entryNames.length} 条目${hasJad ? " · 有 JAD" : ""}`);
  if (suite.name) {
    console.log(`   套件：${suite.name} · ${suite.version ?? "?"} · ${suite.vendor ?? "?"}`);
  }
  console.log(`   配置：${suite.configuration ?? "?"} / ${suite.profile ?? "?"}`);

  if (suite.midlets.length === 0) {
    console.log("   MIDlet：无（不是 MIDlet 套件？）");
  } else {
    console.log("   MIDlet：");
    for (const midlet of suite.midlets) {
      const icon = midlet.icon ? ` 图标 ${midlet.icon}` : "";
      console.log(`     #${midlet.index} ${midlet.name} → ${midlet.className}${icon}`);
    }
  }

  const classNames = jar.entryNames.filter((name) => name.endsWith(".class"));
  const versions = new Map();
  const apiRefs = new Set();
  const vendorRefs = new Set();
  const subroutines = [];
  let stackMap = 0;
  let classErrors = 0;

  for (const name of classNames) {
    try {
      const classFile = ClassFile.parse(jar.read(name));
      const version = `${classFile.major}.${classFile.minor}`;
      versions.set(version, (versions.get(version) ?? 0) + 1);

      for (const method of classFile.methods) {
        if (method.code?.hasStackMap) stackMap += 1;
        if (method.code?.hasSubroutines) {
          subroutines.push(`${classFile.name}.${method.name}${method.descriptor}`);
        }
      }

      for (const reference of classFile.referencedClasses) {
        if (reference.startsWith("javax/microedition/")) {
          apiRefs.add(shortName(reference));
        } else if (
          reference.startsWith("com/") &&
          !reference.startsWith("com/sun/")
        ) {
          vendorRefs.add(reference);
        }
      }
    } catch (error) {
      classErrors += 1;
      console.log(`   ! ${name}：${error.message}`);
    }
  }

  const versionText = [...versions.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([version, count]) => `${version} ×${count}`)
    .join(" · ");

  console.log(
    `   类：${classNames.length} 个${versionText ? ` · ${versionText}` : ""} · StackMap ${stackMap} · jsr/ret ${subroutines.length}${classErrors ? ` · 解析失败 ${classErrors}` : ""}`,
  );
  if (subroutines.length > 0) {
    console.log(`     ⚠ 子程序调用：${subroutines.slice(0, 5).join(", ")}${subroutines.length > 5 ? " …" : ""}`);
  }

  console.log(`   资源：${summarizeResources(jar.listEntries()).join(" · ")}`);
  console.log(`   MIDP API：${apiRefs.size > 0 ? [...apiRefs].sort().join(" ") : "无"}`);
  if (vendorRefs.size > 0) {
    console.log(`   厂商 API：${[...vendorRefs].sort().join(" ")}`);
  }

  return { classes: classNames.length, errors: classErrors };
}

const jars = await collectJars(process.argv.slice(2));
if (jars.length === 0) {
  console.error("没有找到 JAR。把测试样本放到 .tmp/roms/，或把路径作为参数传入。");
  process.exit(1);
}

let totalErrors = 0;
for (const path of jars) {
  try {
    const result = inspectJar(path);
    totalErrors += result.errors;
  } catch (error) {
    totalErrors += 1;
    console.error(`\n== ${basename(path)}\n   ! 读取失败：${error.message}`);
  }
}

if (totalErrors > 0) {
  process.exitCode = 1;
}
