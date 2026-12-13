import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ClassFile, Jar, Runtime } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui, installMedia } from "../src/index.ts";

/**
 * API 面回归：本地 JAR 引用到的每个外部符号都必须有实现。
 *
 * 这类缺口以前只能靠「跑某个游戏时报一句找不到虚方法」一个个发现。
 * 这里把 `scripts/audit-api.mjs` 的判定固化进测试：只要有样本引用了
 * 未实现的类/方法/字段就失败，并列出清单。
 */
const EXTERNAL_PREFIXES = ["javax/microedition/", "java/"];

const romsDirectory = join(process.cwd(), ".tmp", "roms");
const jars = existsSync(romsDirectory)
  ? [
      ...readdirSync(romsDirectory)
        .filter((name) => name.toLowerCase().endsWith(".jar"))
        .map((name) => join(romsDirectory, name)),
      ...(existsSync(join(romsDirectory, "free"))
        ? readdirSync(join(romsDirectory, "free"))
            .filter((name) => name.toLowerCase().endsWith(".jar"))
            .map((name) => join(romsDirectory, "free", name))
        : []),
    ].sort()
  : [];

function collectImplemented() {
  const runtime = new Runtime();
  installLcdui(runtime, new DisplayHost(240, 320));
  installMedia(runtime);

  const own = new Map<string, { methods: Set<string>; fields: Set<string> }>();
  for (const name of runtime.classNames()) {
    const classFile = runtime.requireClass(name);
    own.set(classFile.name, {
      methods: new Set(classFile.methods.map((method) => `${method.name}${method.descriptor}`)),
      fields: new Set((classFile.fields ?? []).map((field) => `${field.name}:${field.descriptor}`)),
    });
  }

  /** 虚分派与字段解析都沿父类链，判断实现必须走继承链。 */
  const resolve = (className: string, key: string, kind: "methods" | "fields"): boolean => {
    let current: string | undefined = className;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const entry = own.get(current);
      if (entry && entry[kind].has(key)) return true;
      current = runtime.getClass(current)?.superName ?? undefined;
    }
    return false;
  };

  return { resolve, classNames: new Set(runtime.classNames()) };
}

describe.skipIf(jars.length === 0)("API 面完整（本地 JAR 引用的外部符号都有实现）", () => {
  it("没有缺失的类 / 方法 / 字段", () => {
    const implemented = collectImplemented();
    const missingClasses = new Set<string>();
    const missingMethods = new Set<string>();
    const missingFields = new Set<string>();

    for (const path of jars) {
      const jar = new Jar(new Uint8Array(readFileSync(path)));
      for (const entryName of jar.entryNames) {
        if (!entryName.endsWith(".class")) continue;
        let classFile: ClassFile;
        try {
          classFile = ClassFile.parse(jar.read(entryName));
        } catch {
          continue;
        }
        const pool = classFile.constantPool;

        const nameType = (index: number | undefined): { name: string; descriptor: string } | null => {
          if (index === undefined) return null;
          const entry = pool.entries[index];
          if (!entry) return null;
          // NameAndType 的描述符索引复用在 nameAndTypeIndex 字段里。
          if (entry.nameIndex === undefined || entry.nameAndTypeIndex === undefined) return null;
          return { name: pool.utf8(entry.nameIndex), descriptor: pool.utf8(entry.nameAndTypeIndex) };
        };

        for (let index = 0; index < pool.entries.length; index += 1) {
          const item = pool.entries[index];
          if (!item) continue;
          try {
            if (item.tag === 7) {
              const owner = pool.className(index);
              if (EXTERNAL_PREFIXES.some((prefix) => owner.startsWith(prefix))) {
                if (!implemented.classNames.has(owner)) missingClasses.add(owner);
              }
              continue;
            }
            if (item.tag === 10 || item.tag === 11 || item.tag === 9) {
              if (item.classIndex === undefined) continue;
              const owner = pool.className(item.classIndex);
              if (!EXTERNAL_PREFIXES.some((prefix) => owner.startsWith(prefix))) continue;
              if (!implemented.classNames.has(owner)) {
                missingClasses.add(owner);
                continue;
              }
              const member = nameType(item.nameAndTypeIndex);
              if (!member) continue;
              const key =
                item.tag === 9
                  ? `${member.name}:${member.descriptor}`
                  : `${member.name}${member.descriptor}`;
              const kind = item.tag === 9 ? "fields" : "methods";
              if (!implemented.resolve(owner, key, kind)) {
                const bucket = item.tag === 9 ? missingFields : missingMethods;
                bucket.add(`${owner}.${key}`);
              }
            }
          } catch {
            // 脏常量池条目跳过
          }
        }
      }
    }

    const summary = [
      ...[...missingClasses].map((name) => `类 ${name}`),
      ...[...missingMethods].map((name) => `方法 ${name}`),
      ...[...missingFields].map((name) => `字段 ${name}`),
    ].sort();
    expect(summary).toEqual([]);
  }, 120000);
});
