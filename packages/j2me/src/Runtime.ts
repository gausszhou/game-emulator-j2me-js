import { ClassFile, type MethodInfo } from "./ClassFile.ts";
import { createCoreClasses } from "./core/CoreClasses.ts";
import { registerCoreNatives } from "./core/CoreNatives.ts";
import type { Suite } from "./midlet/Suite.ts";

export type NativeFunction = (
  runtime: Runtime,
  args: readonly number[],
) => number | undefined;

export interface HeapObject {
  readonly className: string;
  readonly fields: Map<string, number>;
}

export interface HeapArray {
  readonly elementType: string;
  readonly values: number[];
}

/**
 * 运行期：类注册表、静态字段与后续的全局状态（字符串驻留、原生方法表等）。
 *
 * 类名统一用 JVM 内部名（`engine/GameMIDlet`）；对外接口同时接受点分名，
 * 便于把 MIDlet 属性里的 `engine.GameMIDlet` 直接传进来。
 */
export class Runtime {
  private readonly classes = new Map<string, ClassFile>();
  private readonly core = new Map<string, ClassFile>();
  private readonly natives = new Map<string, NativeFunction>();
  private readonly statics = new Map<string, number>();
  private readonly heap: Array<HeapObject | HeapArray | null> = [null];

  constructor() {
    for (const classFile of createCoreClasses()) {
      this.core.set(classFile.name, classFile);
    }
    registerCoreNatives(this);
  }

  defineClass(classFile: ClassFile): void {
    if (this.classes.has(classFile.name)) {
      throw new Error(`类重复定义：${classFile.name}`);
    }
    this.classes.set(classFile.name, classFile);
  }

  getClass(name: string): ClassFile | undefined {
    const normalized = normalize(name);
    return this.classes.get(normalized) ?? this.core.get(normalized);
  }

  registerNative(
    className: string,
    name: string,
    descriptor: string,
    fn: NativeFunction,
  ): void {
    this.natives.set(`${normalize(className)}.${name}${descriptor}`, fn);
  }

  isNative(method: MethodInfo): boolean {
    return (method.access & 0x0100) !== 0;
  }

  invokeNative(
    className: string,
    name: string,
    descriptor: string,
    args: readonly number[],
  ): number | undefined {
    const key = `${normalize(className)}.${name}${descriptor}`;
    const fn = this.natives.get(key);
    if (!fn) {
      throw new Error(`找不到原生方法：${key}`);
    }
    return fn(this, args);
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

  // ---------------------------------------------------------------------------
  // 堆：对象与数组都用数字句柄引用，0 表示 null
  // ---------------------------------------------------------------------------

  allocateObject(className: string): number {
    const handle = this.heap.length;
    this.heap.push({ className, fields: new Map() });
    return handle;
  }

  allocateArray(elementType: string, length: number): number {
    if (!Number.isInteger(length) || length < 0) {
      throw new Error(`非法数组长度：${length}`);
    }
    const handle = this.heap.length;
    this.heap.push({ elementType, values: new Array<number>(length).fill(0) });
    return handle;
  }

  objectAt(handle: number): HeapObject {
    const value = this.heap[handle];
    if (!value || !("fields" in value)) {
      throw new Error(`不是对象句柄：${handle}`);
    }
    return value;
  }

  arrayAt(handle: number): HeapArray {
    const value = this.heap[handle];
    if (!value || !("values" in value)) {
      throw new Error(`不是数组句柄：${handle}`);
    }
    return value;
  }

  classNameOf(handle: number): string {
    const value = this.heap[handle];
    if (!value) throw new Error(`空引用：${handle}`);
    return "className" in value ? value.className : `[${value.elementType}`;
  }

  getField(handle: number, key: string): number {
    return this.objectAt(handle).fields.get(key) ?? 0;
  }

  setField(handle: number, key: string, value: number): void {
    this.objectAt(handle).fields.set(key, value | 0);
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
