import { ClassFile } from "./ClassFile.ts";

/**
 * 运行期：类注册表与后续的全局状态（字符串驻留、原生方法表等）。
 *
 * M0 只有注册与查找；类加载器、`<clinit>` 触发时机与原生方法注册在 M1/M2 扩展。
 * 这里不做任何 DOM 访问，可在 Node 里直接实例化。
 */
export class Runtime {
  private readonly classes = new Map<string, ClassFile>();

  defineClass(classFile: ClassFile): void {
    if (this.classes.has(classFile.name)) {
      throw new Error(`类重复定义：${classFile.name}`);
    }
    this.classes.set(classFile.name, classFile);
  }

  getClass(name: string): ClassFile | undefined {
    return this.classes.get(name);
  }

  get classCount(): number {
    return this.classes.size;
  }
}
