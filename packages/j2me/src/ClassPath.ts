import { ClassFile } from "@gausszhou/j2me-midp";
import { Jar } from "./Jar.ts";

/** 套件里找不到类。 */
export class ClassNotFoundException extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClassNotFoundException";
  }
}

/**
 * 套件的类索引：把 JAR 里的 `a.class` / `engine/GameMIDlet.class`
 * 按二进制名解析成 `ClassFile`，并按需解析（重复访问走缓存）。
 *
 * 名字同时接受 JVM 内部名（`engine/GameMIDlet`）与点分名（`engine.GameMIDlet`），
 * 因为 MIDlet 属性用点分名，而常量池用内部名。
 */
export class ClassPath {
  readonly jar: Jar;
  private readonly cache = new Map<string, ClassFile>();

  constructor(jar: Jar) {
    this.jar = jar;
  }

  /** 套件里的所有类（JVM 内部名，不带 `.class`）。 */
  names(): string[] {
    return this.jar.entryNames
      .filter((name) => name.endsWith(".class"))
      .map((name) => name.slice(0, -".class".length));
  }

  has(name: string): boolean {
    return this.jar.has(this.entryName(name));
  }

  get(name: string): ClassFile {
    const normalized = name.replace(/\./g, "/");
    const cached = this.cache.get(normalized);
    if (cached) return cached;

    const entryName = this.entryName(normalized);
    if (!this.jar.has(entryName)) {
      throw new ClassNotFoundException(`套件里没有类：${name}`);
    }

    const classFile = ClassFile.parse(this.jar.read(entryName));
    this.cache.set(normalized, classFile);
    return classFile;
  }

  private entryName(name: string): string {
    return `${name.replace(/\./g, "/")}.class`;
  }
}
