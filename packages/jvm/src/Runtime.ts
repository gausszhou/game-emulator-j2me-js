import { ClassFile, type MethodInfo } from "./ClassFile.ts";
import * as diagnostics from "./Diagnostics.ts";
import type { ClassLibrary } from "./ClassLibrary.ts";
import type { ProgramSource, ResourceSource } from "./ProgramSource.ts";

/** 类路径中找不到类时由 Runtime.requireClass 抛出的宿主信号，解释器会转成 NoClassDefFoundError。 */
export class MissingClassError extends Error {
  readonly className: string;

  constructor(className: string) {
    super(`找不到类：${className}`);
    this.className = className;
  }
}

/** 原生方法抛出的 Java 异常：携带堆上的异常对象句柄。 */
export class JavaException extends Error {
  readonly handle: number;

  constructor(handle: number) {
    super("Java exception");
    this.handle = handle;
  }
}

/** 原生方法交给解释器等待的外部操作。 */
export interface NativeWaitOperation {
  /** 结果值；拒绝时必须携带 `JavaException`。 */
  readonly promise: Promise<number | undefined>;
  /** 宿主取消在途操作；实现应保证 promise 最终结算。 */
  readonly cancel?: () => void;
}

/**
 * 原生等待控制流信号。
 *
 * 只应由 `Runtime.suspend` 抛出，并由 `Interpreter` 在原生调用点接住。
 * 它不是 Java 异常，不能被 Java 的 `catch` 捕获，也不能在原生回调的
 * 同步嵌套调用中穿透。
 */
export class NativeWaitSignal {
  readonly promise: Promise<number | undefined>;
  readonly cancel?: () => void;

  constructor(operation: NativeWaitOperation) {
    this.promise = operation.promise;
    this.cancel = operation.cancel;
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
/**
 * 从数组描述符里取元素类型名：`[Ljava/lang/String;` → `java/lang/String`，
 * `[[I` → `[I`（嵌套数组的元素仍是数组类型，名字就是它自己的描述符）。
 * 基本类型元素（`[I`、`[B` …）返回 `null`——它们不参与协变。
 */
function elementTypeName(arrayDescriptor: string): string | null {
  const rest = arrayDescriptor.slice(1);
  if (rest.startsWith("[")) return rest;
  if (rest.startsWith("L") && rest.endsWith(";")) return rest.slice(1, -1);
  return null;
}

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
    ["file.separator", "/"],
  ]);
  private outputHandler: ((text: string) => void) | undefined;
  private resources: ResourceSource | null = null;
  private threadStarts: number[] = [];
  private readonly timerEntries: { timer: number; task: number; due: number; period: number }[] = [];
  private readonly timerScheduled = new Map<number, number>();
  private readonly statics = new Map<string, number>();
  private readonly heap: Array<HeapObject | HeapArray | HeapString | null> = [
    null,
  ];
  private readonly internedStrings = new Map<string, number>();
  private readonly classObjects = new Map<string, number>();

  /**
   * @param libraries 要装进来的类库。默认为空，得到**裸 JVM**——
   *   内核不认识任何 `java.*` 具体类，装哪些由上层决定
   *   （CLDC 侧用 `@gausszhou/j2me-cldc` 的 `createRuntime()`）。
   */
  constructor(libraries: readonly ClassLibrary[] = []) {
    for (const library of libraries) {
      for (const classFile of library.classes()) {
        this.core.set(classFile.name, classFile);
      }
    }
    for (const library of libraries) {
      library.install(this);
    }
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

  /** 是否已经为该原生方法注册了实现（用于类库自检，避免运行到才报错）。 */
  hasNative(className: string, name: string, descriptor: string): boolean {
    return this.natives.has(`${normalize(className)}.${name}${descriptor}`);
  }

  /** 已装载的核心类名快照，供类库自检与诊断使用。 */
  coreClassNames(): string[] {
    return [...this.core.keys()];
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

  /**
   * 暂停当前 Java 线程，等待宿主完成一个异步操作。
   *
   * 原生方法通过 `return runtime.suspend({ promise })` 使用；解释器在调用点
   * 接住控制流信号并保留显式帧栈，`promise` 完成后再恢复。不能在
   * `Runtime.callVirtual` 的原生回调路径或宿主同步原生入口中使用。
   */
  suspend(operation: NativeWaitOperation): never {
    throw new NativeWaitSignal(operation);
  }

  /**
   * 时钟。默认 `Date.now`，测试可注入固定值让时间相关断言变成确定性的。
   *
   * 之所以需要它：`scheduleTimer` 内部读时间，而测试也读时间，
   * 两次读取之间真实时间会前进，导致「按到期时间触发」这类用例偶发失败。
   */
  private clock: () => number = () => Date.now();

  /** 注入时钟（传 `() => 0` 即冻结时间）。 */
  setClock(clock: () => number): void {
    this.clock = clock;
  }

  /** 当前时间（毫秒），来自注入的时钟。 */
  now(): number {
    return this.clock();
  }

  scheduleTimer(timer: number, task: number, delayMs: number, periodMs: number): void {
    const due = this.clock() + Math.max(0, delayMs);
    this.timerEntries.push({
      timer,
      task,
      due,
      period: periodMs,
    });
    this.timerScheduled.set(task, due);
  }

  /** 取消某个 TimerTask 的全部调度；返回是否确实取消过。 */
  cancelTimerTask(task: number): boolean {
    let removed = false;
    for (let i = this.timerEntries.length - 1; i >= 0; i -= 1) {
      if (this.timerEntries[i]!.task === task) {
        this.timerEntries.splice(i, 1);
        removed = true;
      }
    }
    this.timerScheduled.delete(task);
    return removed;
  }

  /** 最近一次调度该任务的到期时间；未调度过返回 0。 */
  scheduledExecutionTime(task: number): number {
    return this.timerScheduled.get(task) ?? 0;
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
        this.timerScheduled.set(entry.task, entry.due);
      } else {
        this.timerEntries.splice(i, 1);
        this.timerScheduled.set(entry.task, entry.due);
      }
    }
    return due.sort((a, b) => a.due - b.due).map((entry) => entry.task);
  }

  requireClass(name: string): ClassFile {
    const classFile = this.getClass(name);
    if (!classFile) {
      throw new MissingClassError(name);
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

  /** 类对象缓存：同一个类名（含数组描述符）返回同一个 java.lang.Class 实例。 */
  classObject(className: string): number {
    const name = normalize(className);
    const existing = this.classObjects.get(name);
    if (existing !== undefined) return existing;
    const handle = this.allocateNative("java/lang/Class", name);
    this.classObjects.set(name, handle);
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
      if (handle === 0) {
        // Java 的 null 字符串必须是可被 MIDlet 捕获的 NPE，而不是宿主 JS Error。
        // 否则 `Image.createImage(null)`、`String.concat(null)` 这类调用
        // 会绕过游戏的 `catch`，直接终止线程（表现为黑屏/卡加载）。
        const reference = this.allocateObject("java/lang/NullPointerException");
        this.setField(reference, "__message", this.internString("字符串为 null"));
        throw new JavaException(reference);
      }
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

  /** 数组的元素类型描述符（`I`、`Ljava/lang/String;`、`[I`…）；非数组返回 undefined。 */
  arrayElementTypeOf(handle: number): string | undefined {
    const value = this.heap[handle];
    return value && "elementType" in value ? value.elementType : undefined;
  }

  arrayAt(handle: number): HeapArray {
    const value = this.heap[handle];
    if (!value || !("values" in value)) {
      throw new Error(`不是数组句柄：${handle}`);
    }
    return value;
  }

  /**
   * 类型可赋值判定：`instanceof`、`checkcast`、异常匹配、`System.arraycopy`
   * 都走这一份规则。
   *
   * 数组有自己的类型关系（JVM 规范）：
   * - 任何数组都是 `Object`、`Cloneable`、`java.io.Serializable`；
   * - 引用类型数组协变：`String[] <: Object[]`；
   * - 基本类型数组**不**协变：`int[]` 不是 `Object[]`。
   */
  isAssignable(actual: string, target: string): boolean {
    if (actual === target) return true;

    const actualArray = actual.startsWith("[");
    const targetArray = target.startsWith("[");
    if (actualArray && targetArray) {
      const from = elementTypeName(actual);
      const to = elementTypeName(target);
      // 基本类型元素只在完全相同（上面的 === 已处理）时可赋值
      if (from === null || to === null) return false;
      return this.isAssignable(from, to);
    }
    if (actualArray) {
      return (
        target === "java/lang/Object" ||
        target === "java/lang/Cloneable" ||
        target === "java/io/Serializable"
      );
    }
    if (targetArray) return false;

    // 类型可赋值同时沿父类与接口链遍历，并做带环检测：
    // 自引用或成环的类文件不该让模拟器陷入死循环。
    const queue = [actual];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const name = queue.pop()!;
      if (name === target) return true;
      if (visited.has(name)) continue;
      visited.add(name);
      const current = this.getClass(name);
      if (!current) continue;
      if (current.superName) queue.push(current.superName);
      for (const iface of current.interfaces) queue.push(iface);
    }
    return false;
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

  /**
   * 装载一个程序单元：登记资源来源，并把其中的类全部定义进来。
   *
   * 参数是结构化接口 `ProgramSource`，不是具体的 `Suite`——内核不认识
   * JAR/清单，只认识「有类和资源的东西」。`loadSuite` 是旧名，保留为别名。
   */
  loadProgram(source: ProgramSource): void {
    this.resources = source.resources;
    for (const name of source.classes.names()) {
      this.defineClass(source.classes.get(name));
    }
  }

  /** @deprecated 用 `loadProgram`；保留别名以兼容既有调用点。 */
  loadSuite(source: ProgramSource): void {
    this.loadProgram(source);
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

  /**
   * 与 `callVirtual` 相同，但**要求被调方法有返回值**。
   *
   * 用于「回调结果一定是个整数」的场合（`read()` 返回读到的字节数、
   * `hashCode()` 返回哈希、`equals()` 返回布尔）。如果这里拿不到值，
   * 说明嵌套调用协议出了问题——宁可当场报错，也不要拿一个默认值继续跑：
   * `?? -1` 这种写法会把「回调失败」伪装成「流已结束」，排查成本极高。
   */
  callVirtualValue(
    handle: number,
    name: string,
    descriptor: string,
    args: number[] = [],
  ): number {
    const value = this.callVirtual(handle, name, descriptor, args);
    if (value === undefined) {
      throw new Error(`虚分派没有返回值：${name}${descriptor}`);
    }
    return value;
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
    if (this.resources === null || !this.resources.has(name)) {
      // 静默返回 undefined 会让「画面空白」无从排查：MIDlet 通常 catch 掉
      // 资源读取失败然后什么都不画。这里必须留下痕迹。
      const reason = this.resources === null ? "未装载程序" : "资源不存在";
      diagnostics.warn("resource", `读取资源失败：${path}`, { normalized: name, reason });
      return undefined;
    }
    return this.resources.read(name);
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

  /** 写入原始数值（不截断为 int32），供 float 静态常量与宿主直接注入使用。 */
  setStaticRaw(key: string, value: number): void {
    this.statics.set(key, value);
  }
}

function normalize(name: string): string {
  // 字节码里的内部类名本来就带 `/`；只有宿主/清单传入的点分名才需要转换。
  return name.includes(".") ? name.replace(/\./g, "/") : name;
}
