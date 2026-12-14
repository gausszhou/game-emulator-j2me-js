import { ClassFile, type MethodInfo } from "./ClassFile.ts";
import { createCoreClasses } from "./core/CoreClasses.ts";
import { registerCoreNatives, registerStringNatives } from "./core/CoreNatives.ts";
import * as diagnostics from "./Diagnostics.ts";
import { createExceptionClasses } from "./core/ExceptionClasses.ts";
import { registerExceptionNatives } from "./core/ExceptionNatives.ts";
import { createIoClasses } from "./core/IoClasses.ts";
import { registerIoNatives } from "./core/IoNatives.ts";
import { createUtilClasses } from "./core/UtilClasses.ts";
import { createBoxedClasses } from "./core/BoxedClasses.ts";
import { registerBoxedNatives } from "./core/BoxedNatives.ts";
import { createPrintClasses } from "./core/PrintClasses.ts";
import { createTextClasses } from "./core/TextClasses.ts";
import { registerTextNatives } from "./core/TextNatives.ts";
import { registerPrintNatives } from "./core/PrintNatives.ts";
import { createThreadClasses } from "./core/ThreadClasses.ts";
import { registerThreadNatives } from "./core/ThreadNatives.ts";
import { registerUtilNatives } from "./core/UtilNatives.ts";
import type { Suite } from "./midlet/Suite.ts";
import type { Jar } from "./Jar.ts";

/** 原生方法抛出的 Java 异常：携带堆上的异常对象句柄。 */
export class JavaException extends Error {
  readonly handle: number;

  constructor(handle: number) {
    super("Java exception");
    this.handle = handle;
  }
}

export type NativeFunction = (
  runtime: Runtime,
  args: readonly number[],
) => number | undefined;

export interface HeapObject {
  readonly className: string;
  readonly fields: Map<string, number>;
  /** 原生类库对象（midp 的 Graphics / Image / Font 等）的宿主实例。 */
  host?: unknown;
}

export interface HeapArray {
  readonly elementType: string;
  readonly values: number[];
}

export interface HeapString {
  value: string;
  readonly interned: boolean;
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
  private readonly systemProperties = new Map<string, string>([
    ["microedition.platform", "j2me-emulator"],
    ["microedition.encoding", "UTF-8"],
    ["microedition.configuration", "CLDC-1.1"],
    ["microedition.profiles", "MIDP-2.0"],
    ["microedition.locale", "zh-CN"],
    ["line.separator", "\n"],
  ]);
  private outputHandler: ((text: string) => void) | undefined;
  private jar: Jar | null = null;
  private threadStarts: number[] = [];
  private readonly timerEntries: { timer: number; task: number; due: number; period: number }[] = [];
  private readonly statics = new Map<string, number>();
  private readonly heap: Array<HeapObject | HeapArray | HeapString | null> = [
    null,
  ];
  private readonly internedStrings = new Map<string, number>();

  constructor() {
    for (const classFile of [
      ...createCoreClasses(),
      ...createExceptionClasses(),
      ...createIoClasses(),
      ...createUtilClasses(),
      ...createThreadClasses(),
      ...createBoxedClasses(),
      ...createPrintClasses(),
      ...createTextClasses(),
    ]) {
      this.core.set(classFile.name, classFile);
    }
    registerCoreNatives(this);
    registerStringNatives(this);
    registerExceptionNatives(this);
    registerIoNatives(this);
    registerUtilNatives(this);
    registerThreadNatives(this);
    registerBoxedNatives(this);
    registerPrintNatives(this);
    registerTextNatives(this);
  }

  defineClass(classFile: ClassFile): void {
    if (this.classes.has(classFile.name)) {
      throw new Error(`类重复定义：${classFile.name}`);
    }
    this.classes.set(classFile.name, classFile);
  }

  /** 注册实现提供的核心类（LCDUI 等）；与套件类分开存放。 */
  defineCoreClass(classFile: ClassFile): void {
    if (this.classes.has(classFile.name) || this.core.has(classFile.name)) {
      throw new Error(`核心类重复定义：${classFile.name}`);
    }
    this.core.set(classFile.name, classFile);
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

  scheduleTimer(timer: number, task: number, delayMs: number, periodMs: number): void {
    this.timerEntries.push({ timer, task, due: Date.now() + Math.max(0, delayMs), period: periodMs });
  }

  cancelTimer(timer: number): void {
    for (let i = this.timerEntries.length - 1; i >= 0; i -= 1) {
      if (this.timerEntries[i]!.timer === timer) this.timerEntries.splice(i, 1);
    }
  }

  /** 取出到期的定时任务；周期任务顺延，单次任务移除。 */
  dueTimerTasks(now: number): number[] {
    const due: { task: number; due: number }[] = [];
    for (let i = this.timerEntries.length - 1; i >= 0; i -= 1) {
      const entry = this.timerEntries[i]!;
      if (entry.due > now) continue;
      due.push({ task: entry.task, due: entry.due });
      if (entry.period > 0) {
        entry.due += entry.period * Math.max(1, Math.floor((now - entry.due) / entry.period) + 1);
      } else {
        this.timerEntries.splice(i, 1);
      }
    }
    return due.sort((a, b) => a.due - b.due).map((entry) => entry.task);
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

  /** 已定义的类名（套件类 + 实现提供的核心类），供工具与测试枚举 API 面。 */
  classNames(): string[] {
    return [...this.classes.keys(), ...this.core.keys()];
  }

  // ---------------------------------------------------------------------------
  // 堆：对象与数组都用数字句柄引用，0 表示 null
  // ---------------------------------------------------------------------------

  allocateObject(className: string): number {
    const handle = this.heap.length;
    this.heap.push({ className, fields: new Map() });
    return handle;
  }

  /** 分配一个带宿主对象（midp 侧实例）的原生对象。 */
  allocateNative(className: string, host: unknown): number {
    const handle = this.heap.length;
    this.heap.push({ className, fields: new Map(), host });
    return handle;
  }

  hostAt<T>(handle: number): T {
    const entry = this.heap[handle];
    if (!entry || !("host" in entry) || entry.host === undefined) {
      throw new Error(`不是原生对象句柄：${handle}`);
    }
    return entry.host as T;
  }

  hasHost(handle: number): boolean {
    const entry = this.heap[handle];
    return Boolean(entry && "host" in entry && entry.host !== undefined);
  }

  allocateString(value: string, interned = false): number {
    const handle = this.heap.length;
    this.heap.push({ value, interned });
    return handle;
  }

  /** 字符串常量的驻留表：同一个字面量复用同一个句柄。 */
  internString(value: string): number {
    const existing = this.internedStrings.get(value);
    if (existing !== undefined) return existing;
    const handle = this.allocateString(value, true);
    this.internedStrings.set(value, handle);
    return handle;
  }

  stringAt(handle: number): string {
    const value = this.heap[handle];
    if (!value || !("value" in value)) {
      throw new Error(`不是字符串句柄：${handle}`);
    }
    return value.value;
  }

  setStringValue(handle: number, value: string): void {
    const entry = this.heap[handle];
    if (!entry || !("value" in entry)) {
      throw new Error(`不是字符串句柄：${handle}`);
    }
    if (entry.interned) {
      throw new Error("不能修改驻留字符串");
    }
    entry.value = value;
  }

  isStringHandle(handle: number): boolean {
    const entry = this.heap[handle];
    return Boolean(entry && "value" in entry);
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
    if ("className" in value) return value.className;
    if ("elementType" in value) return `[${value.elementType}`;
    return "java/lang/String";
  }

  getField(handle: number, key: string): number {
    return this.objectAt(handle).fields.get(key) ?? 0;
  }

  setField(handle: number, key: string, value: number): void {
    this.objectAt(handle).fields.set(key, value | 0);
  }

  /** 给已分配的对象挂宿主实例（Vector / Random 等原生类用）。 */
  setHost(handle: number, host: unknown): void {
    this.objectAt(handle).host = host;
  }

  /** 把套件里的类全部定义进来（解析失败会立即抛出，便于尽早暴露问题）。 */
  loadSuite(suite: Suite): void {
    this.jar = suite.jar;
    for (const name of suite.classes.names()) {
      this.defineClass(suite.classes.get(name));
    }
  }

  /** 设置系统属性（宿主可用 MIDlet 属性覆盖）。 */
  setSystemProperty(name: string, value: string): void {
    this.systemProperties.set(name, value);
  }

  systemProperty(name: string): string | undefined {
    return this.systemProperties.get(name);
  }

  /** `System.out` / `PrintStream` 的输出回调；缺省丢弃。 */
  setOutputHandler(handler: (text: string) => void): void {
    this.outputHandler = handler;
  }

  writeOut(text: string): void {
    this.outputHandler?.(text);
  }

  /** 线程 start() 请求：解释器在下一个调度点处理。 */
  requestThreadStart(handle: number): void {
    this.threadStarts.push(handle);
  }

  takeThreadStarts(): number[] {
    const starts = this.threadStarts;
    this.threadStarts = [];
    return starts;
  }

  private stackProvider: (() => string) | undefined;

  /**
   * 由解释器注入的「回调 Java 实例方法」能力。
   *
   * 少数核心方法（`InputStream.skip`、`OutputStream.write(byte[])`）的标准实现
   * 就是建立在子类覆盖的 `read()` / `write(int)` 之上的；原生实现必须能回调
   * 虚分派，否则只能对具体子类硬编码。
   */
  private virtualCaller:
    | ((handle: number, name: string, descriptor: string, args: number[]) => number | undefined)
    | undefined;

  setVirtualCaller(
    caller: (handle: number, name: string, descriptor: string, args: number[]) => number | undefined,
  ): void {
    this.virtualCaller = caller;
  }

  /** 调用一个 Java 实例方法（原生实现内部用）。 */
  callVirtual(
    handle: number,
    name: string,
    descriptor: string,
    args: number[] = [],
  ): number | undefined {
    if (!this.virtualCaller) {
      throw new Error(`没有可用的虚分派回调：${name}${descriptor}`);
    }
    return this.virtualCaller(handle, name, descriptor, args);
  }

  /** 调试用：由解释器注入当前 Java 帧摘要。 */
  setStackProvider(provider: () => string): void {
    this.stackProvider = provider;
  }

  stackTrace(): string {
    return this.stackProvider?.() ?? "";
  }

  /** 读取套件里的资源（`Class.getResourceAsStream` 用）。 */
  /** 读异常对象的 `__message`，用于日志与报错文本。 */
  messageOf(handle: number): string | undefined {
    if (handle === 0) return undefined;
    try {
      const value = this.getField(handle, "__message");
      if (value === 0) return undefined;
      return this.stringAt(value);
    } catch {
      return undefined;
    }
  }

  readResource(path: string): Uint8Array | undefined {
    const name = path.startsWith("/") ? path.slice(1) : path;
    if (this.jar === null || !this.jar.has(name)) {
      // 静默返回 undefined 会让「画面空白」无从排查：MIDlet 通常 catch 掉
      // 资源读取失败然后什么都不画。这里必须留下痕迹。
      const reason = this.jar === null ? "未加载套件" : "JAR 中不存在";
      diagnostics.warn("resource", `读取资源失败：${path}`, { normalized: name, reason });
      return undefined;
    }
    return this.jar.read(name);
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
