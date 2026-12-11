import { ClassFile } from "./ClassFile.ts";
import type { Suite } from "./midlet/Suite.ts";

/**
 * 运行期：类注册表、静态字段与后续的全局状态（字符串驻留、原生方法表等）。
 *
 * 类名统一用 JVM 内部名（`engine/GameMIDlet`）；对外接口同时接受点分名，
 * 便于把 MIDlet 属性里的 `engine.GameMIDlet` 直接传进来。
 */
export class Runtime {
  private readonly classes = new Map<string, ClassFile>();
  private readonly statics = new Map<string, number>();

  defineClass(classFile: ClassFile): void {
    if (this.classes.has(classFile.name)) {
      throw new Error(`类重复定义：${classFile.name}`);
    }
    this.classes.set(classFile.name, classFile);
  }

  getClass(name: string): ClassFile | undefined {
    return this.classes.get(normalize(name));
  }

  requireClass(name: string): ClassFile {
    const classFile = this.getClass(name);
    if (!classFile) {
      throw new Error(`找不到类：${name}`);
    }
    return classFile;
  }

  get classCount(): number {
    return this.classes.size;
  }

  /** 把套件里的类全部定义进来（解析失败会立即抛出，便于尽早暴露问题）。 */
  loadSuite(suite: Suite): void {
    for (const name of suite.classes.names()) {
      this.defineClass(suite.classes.get(name));
    }
  }

  staticKey(className: string, name: string, descriptor: string): string {
    return `${normalize(className)}.${name}:${descriptor}`;
  }

  getStatic(key: string): number {
    return this.statics.get(key) ?? 0;
  }

  setStatic(key: string, value: number): void {
    this.statics.set(key, value | 0);
  }
}

function normalize(name: string): string {
  return name.replace(/\./g, "/");
}
