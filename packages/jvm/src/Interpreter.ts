import {
  type ClassFile,
  type ExceptionHandler,
  type MethodInfo,
} from "./ClassFile.ts";
import * as diagnostics from "./Diagnostics.ts";
import {
  JavaException,
  MissingClassError,
  NativeWaitSignal,
  type HeapArray,
  type Runtime,
} from "./Runtime.ts";

/**
 * 单帧字节码预算：调度器每拍最多让解释器执行这么多条字节码。
 * 预算耗尽即挂起当前线程、让出给宿主或其他线程（ADR-0003 / ADR-0004）。
 */
export const INSTRUCTION_BUDGET = 10_000;

/** IEEE-754 位转换的共享缓冲区（单线程、同步使用）。 */
const BITS = new DataView(new ArrayBuffer(8));

/**
 * 单次同步回调（`<init>`、`paint`、`<clinit>`）的步数上限。
 *
 * 它不是「一帧」的预算，而是一整次 Java 方法的执行量。真实游戏会在
 * `paint` 里做全屏逐像素调色/缩放或批量生成精灵图：240×320 每像素几十条指令
 * 就要几百万步，狂野飙车 4 的加载流程单次 `paint` 约 2200 万步。
 * 1M / 8M 都会把这种正常计算误判成死循环；这里留出余量到 64M，
 * 同时仍保留上限，真正的死循环不会永久卡死宿主。
 */
const MAX_STEPS = 64_000_000;
/**
 * 单次 `runSlice` 里允许的 `serviceRepaints()` 次数。
 *
 * 游戏会用 `while (...) { repaint(); serviceRepaints(); }` 忙等。真机上
 * `serviceRepaints` 是阻塞的，循环速度受限于设备的绘制速度；在 JS 里它快得多，
 * 如果不设上限，一次 `runSlice` 会把整帧预算全花在同一个循环上，宿主拿不到
 * 控制权、画面反而更卡。所以达到上限就「中止本次切片」把控制权交还宿主，
 * Java 栈原样保留，下一帧从这里继续。
 */
const MAX_YIELDS_PER_SLICE = 4;
/** Java 显式调用栈深度上限；超出时抛可被 catch 的 StackOverflowError。 */
const MAX_FRAME_DEPTH = 2048;

/** 原生调用返回「线程已挂起」的控制流标记（与普通返回值区分）。 */
const SUSPENDED = Symbol("native-wait");

type NativeWaitOutcome =
  | { readonly ok: true; readonly value: number | undefined }
  | { readonly ok: false; readonly error: unknown };

interface PendingNativeWait {
  readonly promise: Promise<number | undefined>;
  readonly cancel?: () => void;
  readonly descriptor: string;
  readonly callPc: number;
  readonly className: string;
  readonly methodName: string;
  settled: boolean;
  outcome?: NativeWaitOutcome;
  cancelled: boolean;
}

interface ThreadState {
  readonly frames: Frame[];
  alive: boolean;
  readonly name: string;
  /** 对应 Java Thread 对象句柄；main 线程没有。 */
  handle?: number;
  /** `Thread.sleep` 的唤醒时间（运行时时钟毫秒）。 */
  sleepUntil: number;
  /** `Thread.join` 等待的目标线程句柄。 */
  waitingFor?: number;
  /** 当前线程正在等待的宿主异步操作。 */
  pendingWait?: PendingNativeWait;
}

interface Frame {
  readonly classFile: ClassFile;
  readonly method: MethodInfo;
  readonly code: Uint8Array;
  readonly view: DataView;
  readonly locals: number[];
  readonly stack: number[];
  /** 调用方 invoke 指令的 pc；异常向上传播时用来在调用方查异常表。 */
  readonly callerPc: number | undefined;
  /** 宿主入口帧：返回时不要把返回值压进下面被挂起的那一层栈。 */
  discardReturn?: boolean;
  /** `synchronized` 方法在进入时自动获取的监视器（实例对象或类名）。 */
  monitor?: number | string;
  /** 该帧的监视器是否已经拿到；竞争时在指令边界重试。 */
  monitorHeld?: boolean;
  pc: number;
}

interface ResolvedField {
  readonly className: string;
  readonly classFile: ClassFile | undefined;
  readonly name: string;
  readonly descriptor: string;
  /** 静态字段槽位键（含真正声明类）。 */
  readonly key: string;
  /** 实例字段槽位键（对象 Map 里按名字+描述符存）。 */
  readonly instanceKey: string;
}

interface MethodTarget {
  readonly classFile: ClassFile;
  readonly method: MethodInfo;
}

interface ResolvedMethodRef {
  readonly className: string;
  readonly name: string;
  readonly descriptor: string;
  readonly classFile: ClassFile | null;
  readonly slots: number;
  staticTarget?: MethodTarget | null;
}

/**
 * 字节码解释器（M1.3 起步版）。
 *
 * 只实现首批目标所需的整数子集：常量、局部变量、整数算术、分支/switch、
 * 静态字段与 `invokestatic`。Java 方法调用不递归进 JS 栈——每次调用压入
 * 一个新的显式帧（ADR-0003），`return` 只负责弹帧。
 *
 * 对象、数组、异常、虚分派与旧式子程序都由本类执行；不支持的操作码会抛错并指出方法。
 */
export class Interpreter {
  readonly runtime: Runtime;
  private readonly threads: ThreadState[] = [
    { frames: [], alive: true, name: "main", sleepUntil: 0 },
  ];
  private activeThread = 0;
  private readonly initialized = new Set<string>();
  /** 常量池字段/方法引用解析缓存：静态字节码引用只解析一次。 */
  private readonly fieldRefCache = new WeakMap<ClassFile, Map<number, ResolvedField>>();
  private readonly methodRefCache = new WeakMap<ClassFile, Map<number, ResolvedMethodRef>>();
  /** 按接收者实际类缓存虚方法查找结果（类定义后不会变化）。 */
  private readonly virtualLookupCache = new WeakMap<ClassFile, Map<string, MethodTarget>>();
  /** 方法字节码的只读 DataView 缓存：同一方法的帧共享，不再每次调用新建。 */
  private readonly codeViewCache = new WeakMap<Uint8Array, DataView>();
  private lastReturn: number | undefined;

  /**
   * 当前调用栈中有多少层是「原生实现通过 `Runtime.callVirtual` 回调 Java」。
   *
   * 这类嵌套回调不能把线程挂起：外层的原生实现正在等 Java 方法同步返回，
   * 没有地方保存它的续体（ADR-0047）。
   */
  private nativeCallbackDepth = 0;
  /** 合法让出点计数：noteYield 递增它，正在执行的批次据此清空死循环步数。 */
  private yieldEpoch = 0;
  /** 本次 runSlice 内的让出次数；超限就让线程睡一下，把控制权还给宿主。 */
  private yieldsInSlice = 0;
  /**
   * 打开后会把「被 MIDlet 捕获的 Java 异常」也写进诊断日志。
   * 默认关闭：热循环里 catch 很常见，全开会淹没真正的问题。
   */
  traceCaughtExceptions = false;

  /**
   * 方法调用探针：形如 `"n.b"`（类名简写）或 `"com/foo/Bar.baz"`。
   *
   * 命中时把「调用者帧 → 被调方法」写进诊断。排查「按键被谁消费」「资源被谁读取」
   * 这类只在运行时才清楚的问题时，比静态分析快得多。
   * 默认 undefined，零开销。
   */
  watchCall: string | undefined;

  /**
   * 探针命中时额外快照的实例字段，形如 `{ className: "y", fields: ["q", "b"] }`。
   * 只读第一个参数（this）。用于回答「命中时对象处于什么状态」。
   */
  watchSnapshot: { className: string; fields: string[] } | undefined;

  /** 探针命中时记录一条诊断（去重，避免热循环刷屏）。 */
  private readonly watchHits = new Set<string>();

  private noteWatch(frame: Frame, target: string): void {
    if (this.watchCall === undefined) return;
    const hit =
      target === this.watchCall ||
      target.endsWith(`/${this.watchCall}`) ||
      target.endsWith(this.watchCall);
    if (!hit) return;
    const caller = `${frame.classFile.name}.${frame.method.name}`;
    const key = `${caller}->${target}`;
    if (this.watchHits.has(key)) return;
    this.watchHits.add(key);

    // 可选：把 this 的若干字段一起记下来，便于判断「命中时处于什么状态」。
    let snapshot: Record<string, number> | undefined;
    const spec = this.watchSnapshot;
    if (spec && frame.classFile.name === spec.className) {
      const locals = frame.locals;
      const self = locals[0] ?? 0;
      if (self !== 0) {
        snapshot = {};
        for (const field of spec.fields) {
          try {
            snapshot[field] = this.runtime.getField(self, field);
          } catch {
            snapshot[field] = Number.NaN;
          }
        }
      }
    }

    diagnostics.warn("watch", `调用探针：${target}`, {
      caller,
      pc: frame.pc,
      ...(snapshot ? { snapshot } : {}),
      stack: this.runtime.stackTrace(),
    });
  }

  /** 累计执行的字节码指令数（含 paint / 生命周期回调等嵌套调用），供验收统计。 */
  private instructionsExecuted = 0;
  /** 累计的让出次数，用于判断游戏是否长期空转。 */
  private yieldThrottles = 0;
  /** 本次切片是否已因忙等被中止。 */
  private yieldAbort = false;
  /** 上一次 runSlice 是否因 serviceRepaints 忙等让出上限而中止。 */
  private lastYieldAborted = false;
  private lastYieldReport = 0;

  /** 当前线程的调用栈（所有既有帧操作都隐式作用于活动线程）。 */
  private get frames(): Frame[] {
    return this.threads[this.activeThread].frames;
  }

  constructor(runtime: Runtime) {
    this.runtime = runtime;
    runtime.setVirtualCaller((handle, name, descriptor, args) =>
      this.invokeFromNative(handle, name, descriptor, args),
    );
    runtime.setStackProvider(() =>
      this.frames
        .slice(-24)
        .map((frame) => `${frame.classFile.name}.${frame.method.name}${frame.method.descriptor}@${frame.pc}`)
        .join(" <- "),
    );
  }

  /** 当前显式调用栈深度（测试与调度器用）。 */
  get callDepth(): number {
    return this.frames.length;
  }

  /** 主线程是否仍有挂起帧（例如 startApp/主循环被预算切在中途）。 */
  get mainThreadBusy(): boolean {
    return (this.threads[0]?.frames.length ?? 0) > 0;
  }

  /** 当前活动线程是否正在等待宿主异步操作；宿主事件入口据此避免重入。 */
  get isWaiting(): boolean {
    return this.threads[this.activeThread]?.pendingWait !== undefined;
  }

  /** 累计执行的字节码条数（含嵌套 paint/生命周期调用）。 */
  get totalInstructions(): number {
    return this.instructionsExecuted;
  }

  /** 取运行期值的方法解析类：数组没有 ClassFile，按 JVM 规范其超类是 Object。 */
  private classOf(handle: number): ClassFile {
    const name = this.runtime.classNameOf(handle);
    return this.runtime.requireClass(name.startsWith("[") ? "java/lang/Object" : name);
  }

  /** 判断对象是否可虚分派到某个方法（宿主生命周期钩子用）。 */
  hasVirtual(handle: number, name: string, descriptor: string): boolean {
    try {
      const classFile = this.classOf(handle);
      this.findVirtual(classFile, name, descriptor);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 调试用：列出每个 Java 线程的状态与当前帧。
   * 「不崩但画面空白」这类问题需要看线程是否卡在 sleep/wait。
   */
  describeThreads(): string[] {
    return this.threads.map((thread, index) => {
      const frame = thread.frames[thread.frames.length - 1];
      const now = this.runtime.now();
      const where = frame
        ? `${frame.classFile.name}.${frame.method.name}${frame.method.descriptor}@${frame.pc}`
        : "(empty)";
      const flags = [
        thread.alive ? "alive" : "dead",
        thread.sleepUntil > now ? `sleep:${thread.sleepUntil - now}ms` : "",
        thread.waitingFor !== undefined ? `waiting:${thread.waitingFor}` : "",
        thread.pendingWait
          ? `io-wait:${thread.pendingWait.settled ? "ready" : "pending"}:${thread.pendingWait.className}.${thread.pendingWait.methodName}`
          : "",
      ].filter(Boolean);
      return `#${index} ${thread.name} [${flags.join(" ")}] depth=${thread.frames.length} at ${where}`;
    });
  }

  /** 上一次 runSlice 是否因 serviceRepaints 忙等让出上限而提前返回。 */
  get lastSliceYielded(): boolean {
    return this.lastYieldAborted;
  }

  /** 当前存活的 Java 线程数（含 main）。 */
  get threadCount(): number {
    return this.threads.length;
  }

  /**
   * 从静态方法入口开始执行，直到调用栈清空；返回 `int` / 引用返回值。
   * 这是给测试与「单帧跑完」场景用的同步入口；宿主调度会用 `step()`。
   */
  invokeStatic(
    className: string,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    this.activeThread = 0;
    if (this.frames.length !== 0) {
      throw new Error("invokeStatic 只能在调用栈为空时使用");
    }

    const classFile = this.runtime.requireClass(className);
    this.ensureInitialized(classFile);

    const method = findMethod(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${className}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }

    this.lastReturn = undefined;
    if (this.runtime.isNative(method)) {
      this.lastReturn = this.invokeNativeEntry(className, methodName, descriptor, args);
      return this.lastReturn;
    }
    this.pushFrame(classFile, method, args);
    this.runToDepth(0);
    this.drainThreadStarts();
    return this.lastReturn;
  }

  /**
   * 从某个对象的实例方法入口开始执行（宿主调 MIDlet/Canvas 的入口）。
   * 与 `invokeStatic` 一样要求调用栈为空。
   */
  invokeVirtual(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    // 宿主可能在别的线程的 Java 执行过程中回调用它（例如 serviceRepaints
    // 里同步刷帧），所以先记下当前线程，结束后必须还原，否则外层 runSlice
    // 会用错的线程去找帧。
    const previousThread = this.activeThread;
    this.activeThread = 0;
    if (this.frames.length !== 0) {
      this.activeThread = previousThread;
      throw new Error("invokeVirtual 只能在调用栈为空时使用");
    }
    try {
      return this.invokeVirtualOnThread0(handle, methodName, descriptor, args);
    } finally {
      this.activeThread = previousThread;
    }
  }

  private invokeVirtualOnThread0(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[],
  ): number | undefined {

    const classFile = this.classOf(handle);
    this.ensureInitialized(classFile);
    const target = this.findVirtual(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }

    this.lastReturn = undefined;
    if (this.runtime.isNative(target.method)) {
      this.lastReturn = this.invokeNativeEntry(
        target.classFile.name,
        methodName,
        descriptor,
        [handle, ...args],
      );
      return this.lastReturn;
    }
    this.pushFrame(target.classFile, target.method, [handle, ...args], 0);
    this.runToDepth(0);
    this.drainThreadStarts();
    return this.lastReturn;
  }

  /**
   * 宿主同步调用主线程上的实例方法，允许主线程已有挂起帧。
   *
   * 应用的 `startApp` 或 `runSlice` 可能在预算耗尽后留下未返回的帧栈，
   * 这时从宿主调用 `pauseApp` 不能要求栈为空：在主线程栈顶压入一个
   * 宿主入口帧，执行到它返回后丢弃返回值，再恢复外层帧。
   */
  invokeVirtualOnMainThread(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    const previousThread = this.activeThread;
    this.activeThread = 0;
    try {
      if (this.threads[0]?.pendingWait) return undefined;
      if (this.frames.length === 0) {
        return this.invokeVirtualOnThread0(handle, methodName, descriptor, args);
      }
      const depth = this.frames.length;
      const previousReturn = this.lastReturn;
      const previousYieldAbort = this.yieldAbort;
      this.lastReturn = undefined;
      this.yieldAbort = false;
      try {
        const classFile = this.classOf(handle);
        this.ensureInitialized(classFile);
        const target = this.findVirtual(classFile, methodName, descriptor);
        const expected = argumentSlots(descriptor);
        if (args.length !== expected) {
          throw new Error(
            `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
          );
        }
        if (this.runtime.isNative(target.method)) {
          this.lastReturn = this.invokeNativeEntry(
            target.classFile.name,
            methodName,
            descriptor,
            [handle, ...args],
          );
          return this.lastReturn;
        }
        this.pushFrame(target.classFile, target.method, [handle, ...args], 0, true);
        this.runToDepth(depth);
        return this.lastReturn;
      } finally {
        this.lastReturn = previousReturn;
        this.yieldAbort = previousYieldAbort;
      }
    } finally {
      this.activeThread = previousThread;
    }
  }

  /**
   * 把实例方法作为宿主入口帧压到主线程上，不立即执行到返回。
   *
   * 用于恢复前台时的 `startApp`：它既可能很快返回，也可能是整帧主循环；
   * 交给 `runSlice` 按帧预算执行，避免同步跑死宿主。返回值会被丢弃，
   * 不会污染下面可能仍挂起的外层帧。
   */
  beginVirtualOnMainThread(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): void {
    const previousThread = this.activeThread;
    this.activeThread = 0;
    try {
      if (this.threads[0]?.pendingWait) return;
      const classFile = this.classOf(handle);
      this.ensureInitialized(classFile);
      const target = this.findVirtual(classFile, methodName, descriptor);
      const expected = argumentSlots(descriptor);
      if (args.length !== expected) {
        throw new Error(
          `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
        );
      }
      if (this.runtime.isNative(target.method)) {
        this.invokeNativeEntry(
          target.classFile.name,
          methodName,
          descriptor,
          [handle, ...args],
        );
        return;
      }
      const frame = this.createFrame(target.classFile, target.method, [handle, ...args], 0);
      frame.discardReturn = true;
      this.frames.push(frame);
    } finally {
      this.activeThread = previousThread;
    }
  }

  /**
   * 只压入实例方法帧，不立即执行到返回。
   * 用于 `startApp` 这类可能永远不返回的游戏主循环，交给 `runSlice` 协作调度。
   */
  beginVirtual(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): void {
    this.activeThread = 0;
    if (this.frames.length !== 0) {
      throw new Error("beginVirtual 只能在调用栈为空时使用");
    }
    const classFile = this.classOf(handle);
    this.ensureInitialized(classFile);
    const target = this.findVirtual(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }
    if (this.runtime.isNative(target.method)) {
      this.invokeNativeEntry(target.classFile.name, methodName, descriptor, [handle, ...args]);
      return;
    }
    this.pushFrame(target.classFile, target.method, [handle, ...args], 0);
  }

  /**
   * 在**当前线程已有调用栈**的前提下，嵌套调用一个实例方法并等它返回。
   *
   * `Canvas.serviceRepaints()` 需要在 Java 执行过程中同步跑一次 `paint`，
   * 这天然是嵌套调用；用它就不必切 `activeThread`，也不会破坏外层帧栈。
   */
  invokeNested(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    // 等待期间不从宿主事件入口重入 Java；等待结算后由 runSlice 统一恢复，
    // 事件留在各自的宿主队列里。
    if (this.threads[this.activeThread]?.pendingWait) return undefined;
    const classFile = this.classOf(handle);
    this.ensureInitialized(classFile);
    const target = this.findVirtual(classFile, methodName, descriptor);
    const expected = argumentSlots(descriptor);
    if (args.length !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.${methodName}${descriptor} 需要 ${expected}，收到 ${args.length}`,
      );
    }
    const depth = this.frames.length;
    const previousReturn = this.lastReturn;
    this.lastReturn = undefined;
    try {
      if (this.runtime.isNative(target.method)) {
        return this.nativeCallbackDepth > 0
          ? this.invokeNativeFromCallback(
              target.classFile.name,
              methodName,
              descriptor,
              [handle, ...args],
            )
          : this.invokeNativeEntry(
              target.classFile.name,
              methodName,
              descriptor,
              [handle, ...args],
            );
      }
      // 入口帧的返回值归 lastReturn，不进调用者的操作数栈；标记在帧上，
      // 这样入口挂起后由 runSlice 恢复时也能保持同样的返回归属。
      this.pushFrame(target.classFile, target.method, [handle, ...args], 0, true);
      this.runToDepth(depth);
      return this.lastReturn;
    } finally {
      this.lastReturn = previousReturn;
    }
  }

  /**
   * 宿主（paint / 按键 / callSerially）或原生实现回调 Java 方法。
   *
   * 只有来自原生实现的路径会标记 `nativeCallbackDepth`，该路径内的等待会被
   * 拒绝；宿主入口之外的调用方仍需自己处理 `pendingWait`，不能把未返回的
   * 方法值当成正常返回值（ADR-0047）。
   */
  private invokeFromNative(
    handle: number,
    methodName: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number | undefined {
    this.nativeCallbackDepth += 1;
    try {
      return this.invokeNested(handle, methodName, descriptor, args);
    } finally {
      this.nativeCallbackDepth -= 1;
    }
  }

  /**
   * 宿主同步入口调用原生方法：没有 Java 调用帧可挂起，因此等待必须显式失败。
   */
  private invokeNativeEntry(
    className: string,
    methodName: string,
    descriptor: string,
    args: readonly number[],
  ): number | undefined {
    try {
      return this.runtime.invokeNative(className, methodName, descriptor, args);
    } catch (error) {
      if (error instanceof NativeWaitSignal) {
        error.cancel?.();
        throw new Error(
          `宿主同步入口不能等待原生方法 ${className}.${methodName}${descriptor}（ADR-0047）`,
        );
      }
      throw error;
    }
  }

  /**
   * 原生回调的 Java 方法里再次进入原生方法并尝试等待：同步嵌套栈上没有续体，
   * 按设计拒绝，取消已经开始的操作并抛出可被 Java 捕获的 IOException。
   */
  private invokeNativeFromCallback(
    className: string,
    methodName: string,
    descriptor: string,
    args: readonly number[],
  ): number | undefined {
    try {
      return this.runtime.invokeNative(className, methodName, descriptor, args);
    } catch (error) {
      if (error instanceof NativeWaitSignal) {
        error.cancel?.();
        throw this.makeJavaException(
          "java/io/IOException",
          `原生回调内部不能等待 ${className}.${methodName}${descriptor}`,
        );
      }
      throw error;
    }
  }

  private makeJavaException(className: string, message: string): JavaException {
    const handle = this.runtime.allocateObject(className);
    this.runtime.setField(handle, "__message", this.runtime.internString(message));
    return new JavaException(handle);
  }

  /** 分配对象并调用构造器，返回对象句柄（宿主创建 MIDlet 用）。 */
  newInstance(
    className: string,
    descriptor: string,
    args: readonly number[] = [],
  ): number {
    this.activeThread = 0;
    if (this.frames.length !== 0) {
      throw new Error("newInstance 只能在调用栈为空时使用");
    }

    const classFile = this.runtime.requireClass(className);
    this.ensureInitialized(classFile);
    const method = findMethod(classFile, "<init>", descriptor);
    const expected = argumentSlots(descriptor) + 1;
    if (args.length + 1 !== expected) {
      throw new Error(
        `参数个数不符：${classFile.name}.<init>${descriptor} 需要 ${expected - 1}，收到 ${args.length}`,
      );
    }

    const handle = this.runtime.allocateObject(classFile.name);
    if (this.runtime.isNative(method)) {
      this.invokeNativeEntry(classFile.name, "<init>", descriptor, [handle, ...args]);
      return handle;
    }
    this.pushFrame(classFile, method, [handle, ...args], 0);
    this.runToDepth(0);
    this.drainThreadStarts();
    return handle;
  }

  /** 执行最多 `budget` 条字节码，返回实际执行条数。调用栈为空时返回 0。 */
  step(budget: number = INSTRUCTION_BUDGET): number {
    if (budget <= 0) return 0;
    return this.runBatch(this.threads[this.activeThread], budget, 0, false, false, false);
  }

  /**
   * 协作调度：在所有可运行线程之间轮转执行，总共最多 `budget` 条字节码。
   * 宿主每个动画帧调用一次，`Thread.start()` 的 run 会在这里真正跑起来。
   */
  runSlice(budget: number = INSTRUCTION_BUDGET): number {
    this.yieldsInSlice = 0;
    this.yieldAbort = false;
    this.lastYieldAborted = false;
    try {
      return this.runSliceInner(budget);
    } finally {
      // 让出中止只对本次切片有效，不能泄漏给切片后的宿主回调。
      // 否则紧接着的 paint/keyPressed/各类事件回调走 invokeNested 时，会因为
      // yieldAbort 仍为 true 而一条指令都不执行，却把待执行帧留在游戏线程栈上，
      // 下一拍再被 runSlice 中途打断——表现为画面只画一半、来回闪屏。
      this.lastYieldAborted = this.yieldAbort;
      this.yieldAbort = false;
      this.yieldsInSlice = 0;
    }
  }

  private runSliceInner(budget: number): number {
    for (const task of this.runtime.dueTimerTasks(this.runtime.now())) {
      try {
        this.invokeVirtual(task, "run", "()V");
      } catch (error) {
        // 定时任务异常不终止其他线程，但必须可见——静默会让「莫名退出」无从排查。
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.error("thread", "TimerTask 执行失败", { message });
        console.error(`[j2me] TimerTask 执行失败：${message}`);
      }
    }
    let executed = 0;
    while (executed < budget && !this.yieldAbort) {
      this.drainThreadStarts();
      const now = this.runtime.now();
      const runnable = this.threads.filter((thread) => this.isRunnable(thread, now));
      if (runnable.length === 0) break;

      const slice = Math.max(1, Math.ceil((budget - executed) / runnable.length));
      let progressed = false;
      for (let index = 0; index < this.threads.length && executed < budget && !this.yieldAbort; index += 1) {
        const thread = this.threads[index];
        if (!this.isRunnable(thread, now)) continue;
        this.activeThread = index;
        const sliceLimit = Math.min(slice, budget - executed);
        if (sliceLimit > 0 && thread.frames.length > 0 && !this.yieldAbort) {
          try {
            executed += this.runBatch(thread, sliceLimit, 0, true, true, false);
          } catch (error) {
            // JVM 语义：未捕获异常只终止该线程，VM 继续跑。
            // 让整个模拟器崩掉会把「一个线程出错」放大成「游戏退出」。
            if (index === 0) throw error;
            const message = error instanceof Error ? error.message : String(error);
            diagnostics.error("thread", `线程 ${thread.name} 因未捕获异常终止`, {
              message,
              stack: this.runtime.stackTrace(),
            });
            console.error(`[j2me] 线程 ${thread.name} 因未捕获异常终止：${message}`);
            thread.frames.length = 0;
            thread.alive = false;
            thread.waitingFor = undefined;
            this.releaseThreadMonitors(index);
          }
        }
        progressed = true;
        if (thread.frames.length === 0 && index !== 0) {
          thread.alive = false;
          thread.waitingFor = undefined;
          diagnostics.info("thread", `线程结束 ${thread.name}`, { index });
        }
      }
      if (!progressed) break;
    }
    return executed;
  }

  private isRunnable(thread: ThreadState, now: number): boolean {
    if (!thread.alive || thread.frames.length === 0) return false;
    // 原生等待只有结算后才重新可运行；完成回调本身不执行 Java。
    if (thread.pendingWait) return thread.pendingWait.settled;
    if (thread.sleepUntil !== 0) {
      if (thread.sleepUntil > now) return false;
      thread.sleepUntil = 0;
    }
    if (thread.waitingFor !== undefined) {
      const target = this.threads.find((candidate) => candidate.handle === thread.waitingFor);
      if (target && target.alive && target.frames.length > 0) return false;
      thread.waitingFor = undefined;
    }
    return true;
  }

  private threadByHandle(handle: number): ThreadState | undefined {
    return this.threads.find((thread) => thread.handle === handle);
  }

  private drainThreadStarts(): void {
    for (const handle of this.runtime.takeThreadStarts()) {
      let classFile = this.runtime.requireClass(this.runtime.classNameOf(handle));
      let target = this.findVirtual(classFile, "run", "()V");
      if (!target.method.code) {
        // Thread.run 的默认实现：转去执行构造时传入的 Runnable。
        const runnable = this.runtime.getField(handle, "__runnable");
        if (runnable === 0) continue;
        classFile = this.runtime.requireClass(this.runtime.classNameOf(runnable));
        target = this.findVirtual(classFile, "run", "()V");
        if (!target.method.code) continue;
        this.threads.push({
          frames: [this.createFrame(target.classFile, target.method, [runnable])],
          alive: true,
          name: classFile.name,
          handle,
          sleepUntil: 0,
        });
        continue;
      }
      this.threads.push({
        frames: [this.createFrame(target.classFile, target.method, [handle])],
        alive: true,
        name: classFile.name,
        handle,
        sleepUntil: 0,
      });
      diagnostics.info("thread", `线程启动 ${classFile.name}.run`, {
        handle,
        total: this.threads.length,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 帧管理
  // ---------------------------------------------------------------------------

  private pushFrame(
    classFile: ClassFile,
    method: MethodInfo,
    args: readonly number[],
    callerPc?: number,
    discardReturn = false,
  ): void {
    if (this.frames.length >= MAX_FRAME_DEPTH) {
      const pc = callerPc ?? this.frames.at(-1)?.pc ?? 0;
      this.raiseJava(
        "java/lang/StackOverflowError",
        `调用栈深度超过上限 ${MAX_FRAME_DEPTH}`,
        pc,
      );
      return;
    }
    const frame = this.createFrame(classFile, method, args, callerPc);
    if (discardReturn) frame.discardReturn = true;
    this.frames.push(frame);
  }

  private createFrame(
    classFile: ClassFile,
    method: MethodInfo,
    args: readonly number[],
    callerPc?: number,
  ): Frame {
    const codeInfo = method.code;
    if (!codeInfo) {
      throw new Error(`方法没有字节码：${classFile.name}.${method.name}${method.descriptor}`);
    }
    const locals = new Array<number>(Math.max(codeInfo.maxLocals, args.length)).fill(0);
    for (let i = 0; i < args.length; i += 1) {
      locals[i] = args[i] | 0;
    }
    let monitor: number | string | undefined;
    if ((method.access & 0x0020) !== 0) {
      monitor = (method.access & 0x0008) !== 0 ? `static:${classFile.name}` : (args[0] ?? 0);
      if (monitor === 0) monitor = undefined;
    }
    let view = this.codeViewCache.get(codeInfo.code);
    if (view === undefined) {
      view = new DataView(
        codeInfo.code.buffer,
        codeInfo.code.byteOffset,
        codeInfo.code.byteLength,
      );
      this.codeViewCache.set(codeInfo.code, view);
    }
    return {
      classFile,
      method,
      code: codeInfo.code,
      view,
      locals,
      stack: [],
      callerPc,
      monitor,
      monitorHeld: monitor === undefined,
      pc: 0,
    };
  }

  /** 当前返回是否正好落在嵌套调用的边界上。 */
  /** 释放在帧退出/展开时持有的 synchronized 方法监视器。 */
  private releaseFrameMonitor(frame: Frame | undefined): void {
    if (!frame || !frame.monitorHeld || frame.monitor === undefined) return;
    this.releaseMonitor(frame.monitor);
    frame.monitorHeld = false;
  }

  /** 线程终止时释放它仍持有的全部监视器，避免其他线程永久等待。 */
  private releaseThreadMonitors(threadIndex: number): void {
    for (const [key, entry] of [...this.monitors.entries()]) {
      if (entry.owner === threadIndex) this.monitors.delete(key);
    }
  }

  private finishFrame(value: number | undefined): void {
    const frame = this.frames.pop();
    this.releaseFrameMonitor(frame);
    if (frame?.discardReturn) {
      this.lastReturn = value;
      return;
    }
    const caller = this.frames.at(-1);
    if (caller) {
      if (value !== undefined) {
        caller.stack.push(value);
      }
    } else {
      this.lastReturn = value;
    }
  }

  /** long 的调用帧返回值：高 32 位先入栈，低 32 位在栈顶。 */
  private finishFrameLong(high: number, low: number): void {
    const frame = this.frames.pop();
    this.releaseFrameMonitor(frame);
    if (frame?.discardReturn) {
      this.lastReturn = low | 0;
      return;
    }
    const caller = this.frames.at(-1);
    if (caller) {
      caller.stack.push(high | 0);
      caller.stack.push(low | 0);
    } else {
      this.lastReturn = low | 0;
    }
  }

  private pushLong(stack: number[], high: number, low: number): void {
    stack.push(high | 0);
    stack.push(low | 0);
  }

  private popLong(stack: number[]): [number, number] {
    const low = stack.pop() ?? 0;
    const high = stack.pop() ?? 0;
    return [high, low];
  }

  private doubleFromSlots(high: number, low: number): number {
    BITS.setUint32(0, high >>> 0);
    BITS.setUint32(4, low >>> 0);
    return BITS.getFloat64(0);
  }

  private pushDouble(stack: number[], value: number): void {
    BITS.setFloat64(0, value);
    stack.push(BITS.getUint32(0) | 0);
    stack.push(BITS.getUint32(4) | 0);
  }

  private popDouble(stack: number[]): [number, number] {
    return this.popLong(stack);
  }

  private longFromNumber(value: number): [number, number] {
    const high = Math.floor(value / 4294967296);
    const low = value % 4294967296;
    return [high | 0, low >>> 0];
  }

  private intFromNumber(value: number): number {
    if (Number.isNaN(value)) return 0;
    if (value >= 2147483647) return 2147483647;
    if (value <= -2147483648) return -2147483648;
    return Math.trunc(value) | 0;
  }

  /** double 的调用帧返回值：高 32 位先入栈，低 32 位在栈顶。 */
  private finishFrameDouble(high: number, low: number): void {
    const frame = this.frames.pop();
    this.releaseFrameMonitor(frame);
    if (frame?.discardReturn) {
      this.lastReturn = low | 0;
      return;
    }
    const caller = this.frames.at(-1);
    if (caller) {
      caller.stack.push(high | 0);
      caller.stack.push(low | 0);
    } else {
      this.lastReturn = low | 0;
    }
  }

  private pushNativeResult(
    stack: number[],
    descriptor: string,
    result: number,
  ): void {
    const returnType = descriptor.slice(descriptor.indexOf(")") + 1);
    if (returnType === "J") {
      this.pushLong(
        stack,
        Math.floor(result / 4294967296),
        result >>> 0,
      );
      return;
    }
    if (returnType === "D") {
      this.pushDouble(stack, result);
      return;
    }
    if (returnType === "F") {
      stack.push(Math.fround(result));
      return;
    }
    stack.push(result);
  }

  /**
   * 合法的「让出点」：宿主在 `Canvas.serviceRepaints()` 里调用。
   *
   * 不少国产游戏用阻塞式等键：`while (U == key) { repaint(); serviceRepaints(); }`。
   * 真机上 serviceRepaints 会刷帧并处理事件队列，属于正常的等待，不是死循环，
   * 所以这里把步数预算清零，避免被 MAX_STEPS 误判。
   */
  noteYield(): void {
    this.yieldEpoch += 1;
    this.yieldsInSlice += 1;
    if (this.yieldsInSlice < MAX_YIELDS_PER_SLICE) return;
    // 达到上限：中止本次切片，让宿主去出帧。不 sleep——睡 16ms 等于白扔一帧。
    this.yieldAbort = true;
    this.yieldThrottles += 1;
    // 每秒最多记一条，避免忙等把日志刷爆。
    const now = Date.now();
    if (now - this.lastYieldReport >= 1000) {
      this.lastYieldReport = now;
      diagnostics.info("yield", "忙等循环把控制权交还宿主", {
        thread: this.threads[this.activeThread].name,
        yields: this.yieldThrottles,
        at: this.runtime.stackTrace(),
      });
    }
  }

  private runToDepth(depth: number): void {
    this.runBatch(
      this.threads[this.activeThread],
      Number.POSITIVE_INFINITY,
      depth,
      true,
      false,
      true,
    );
  }

  private readonly initializing = new Set<string>();

  private ensureInitialized(classFile: ClassFile, callerPc?: number): void {
    if (this.initialized.has(classFile.name) || this.initializing.has(classFile.name)) return;

    // 先标记「正在初始化」：既避免 <clinit> 递归初始化自身，也挡住
    // 测试/畸形类文件里 Object.superName 自引用导致的无限递归。
    this.initializing.add(classFile.name);
    try {
      // JVM 规定初始化类之前必须先初始化其直接父类；接口不初始化父类
      // （class 文件里接口的 super_class 指向 Object，但不是它的父类）。
      const isInterface = (classFile.accessFlags & 0x0200) !== 0;
      if (!isInterface && classFile.superName) {
        const superClass = this.runtime.getClass(classFile.superName);
        if (superClass) this.ensureInitialized(superClass, callerPc);
      }
      const clinit = classFile.methods.find(
        (method) => method.name === "<clinit>" && method.descriptor === "()V",
      );
      if (clinit?.code) {
        // <clinit> 由当前字节码指令触发：进入嵌套执行前把调用帧 pc 对齐到
        // 这条指令，异常展开与 stackTrace 看到的才是触发点。
        if (callerPc !== undefined) {
          const caller = this.frames[this.frames.length - 1];
          if (caller) caller.pc = callerPc;
        }
        const depth = this.frames.length;
        this.pushFrame(classFile, clinit, []);
        this.runToDepth(depth);
      }
      this.initialized.add(classFile.name);
    } finally {
      this.initializing.delete(classFile.name);
    }
  }

  // ---------------------------------------------------------------------------
  // 指令
  // ---------------------------------------------------------------------------

  /**
   * 连续执行一段字节码，直到调度/帧边界条件满足。
   *
   * 热路径把当前帧的 code/view/stack/locals 与 pc 留在局部变量里，只在换帧、
   * 异常、宿主回调或退出时同步回 Frame；外层循环负责换帧和监视器，内层
   * dispatch 循环停留在同一帧内执行，避免每执行一条字节码调用一次
   * executeOneGuarded → executeOne 并重复读取 this.frames.at(-1)。
   */
  private runBatch(
    thread: ThreadState,
    limit: number,
    minDepth: number,
    checkYield: boolean,
    checkSleep: boolean,
    trackSteps: boolean,
  ): number {
    const frames = thread.frames;
    let executed = 0;
    let stepsSinceYield = 0;
    let seenYieldEpoch = this.yieldEpoch;

    if (thread.pendingWait) {
      if (!thread.pendingWait.settled) return 0;
      this.resumePendingWait(thread);
    }

    try {
      retry: for (;;) {
        try {
          for (;;) {
            if (executed >= limit || frames.length <= minDepth) return executed;
            if (checkYield && this.yieldAbort) return executed;
            if (checkSleep && thread.sleepUntil !== 0) {
              if (thread.sleepUntil > this.runtime.now()) return executed;
              thread.sleepUntil = 0;
            }
            if (checkSleep && thread.waitingFor !== undefined) {
              const target = this.threadByHandle(thread.waitingFor);
              if (target && target.alive && target.frames.length > 0) return executed;
              thread.waitingFor = undefined;
            }
            if (trackSteps && seenYieldEpoch !== this.yieldEpoch) {
              stepsSinceYield = 0;
              seenYieldEpoch = this.yieldEpoch;
            }

            const frame = frames[frames.length - 1];
            if (!frame) return executed;
            if (!frame.monitorHeld && frame.monitor !== undefined) {
              if (!this.acquireMonitor(frame.monitor)) {
                thread.sleepUntil = this.runtime.now() + 1;
                // runSlice/step 没有可运行的持锁线程时就交还宿主/调用方，
                // 不能在单线程 JS 里原地重试；同步回调由下面的步数上限兜底。
                if (!trackSteps) return executed;
                stepsSinceYield += 1;
                if (stepsSinceYield > MAX_STEPS) {
                  throw new Error(`执行步数超限：可能存在死循环\n${this.describeThreads().join("\n")}\n${this.runtime.stackTrace()}`);
                }
                continue;
              }
              frame.monitorHeld = true;
            }

            const code = frame.code;
            const view = frame.view;
            const stack = frame.stack;
            const locals = frame.locals;
            let pc = frame.pc;

            dispatch: while (true) {
              if (executed >= limit) {
                frame.pc = pc;
                return executed;
              }
              if (checkYield && this.yieldAbort) {
                frame.pc = pc;
                return executed;
              }
              if (trackSteps) {
                stepsSinceYield += 1;
                if (stepsSinceYield > MAX_STEPS) {
                  frame.pc = pc;
                  throw new Error(`执行步数超限：可能存在死循环\n${this.describeThreads().join("\n")}\n${this.runtime.stackTrace()}`);
                }
              }
              executed += 1;
              const opcode = code[pc];
              switch (opcode) {
                case 0x00: // nop
                  pc = pc + 1;
                  continue dispatch;

                case 0x01: // aconst_null
                  stack.push(0);
                  pc = pc + 1;
                  continue dispatch;

                case 0x02:
                case 0x03:
                case 0x04:
                case 0x05:
                case 0x06:
                case 0x07:
                case 0x08: // iconst_m1..5
                  stack.push(opcode - 0x03);
                  pc = pc + 1;
                  continue dispatch;

                case 0x10: // bipush
                  stack.push((code[pc + 1] << 24) >> 24);
                  pc = pc + 2;
                  continue dispatch;

                case 0x11: // sipush
                  stack.push(view.getInt16(pc + 1));
                  pc = pc + 3;
                  continue dispatch;

                case 0x12: { // ldc
                  stack.push(this.loadConstant(frame, code[pc + 1], pc));
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x13: { // ldc_w
                  stack.push(this.loadConstant(frame, (code[pc + 1] << 8) | code[pc + 2], pc));
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0x15: // iload
                  stack.push(locals[code[pc + 1]]);
                  pc = pc + 2;
                  continue dispatch;

                case 0x19: // aload（引用在我们的模型里也是数字句柄）
                  stack.push(locals[code[pc + 1]]);
                  pc = pc + 2;
                  continue dispatch;

                case 0x1a:
                case 0x1b:
                case 0x1c:
                case 0x1d: // iload_0..3
                  stack.push(locals[opcode - 0x1a]);
                  pc = pc + 1;
                  continue dispatch;

                case 0x2a:
                case 0x2b:
                case 0x2c:
                case 0x2d: // aload_0..3
                  stack.push(locals[opcode - 0x2a]);
                  pc = pc + 1;
                  continue dispatch;

                case 0x36: // istore
                  locals[code[pc + 1]] = stack.pop() ?? 0;
                  pc = pc + 2;
                  continue dispatch;

                case 0x3a: // astore
                  locals[code[pc + 1]] = stack.pop() ?? 0;
                  pc = pc + 2;
                  continue dispatch;

                case 0x3b:
                case 0x3c:
                case 0x3d:
                case 0x3e: // istore_0..3
                  locals[opcode - 0x3b] = stack.pop() ?? 0;
                  pc = pc + 1;
                  continue dispatch;

                case 0x4b:
                case 0x4c:
                case 0x4d:
                case 0x4e: // astore_0..3
                  locals[opcode - 0x4b] = stack.pop() ?? 0;
                  pc = pc + 1;
                  continue dispatch;

                case 0x57: // pop
                  stack.pop();
                  pc = pc + 1;
                  continue dispatch;

                case 0x58: // pop2（本模型里 int 都是单槽；按单槽处理）
                  stack.pop();
                  stack.pop();
                  pc = pc + 1;
                  continue dispatch;

                case 0x59: // dup
                  stack.push(stack[stack.length - 1]);
                  pc = pc + 1;
                  continue dispatch;

                case 0x5a: { // dup_x1
                  const value1 = stack.pop() ?? 0;
                  const value2 = stack.pop() ?? 0;
                  stack.push(value1, value2, value1);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x5b: { // dup_x2
                  const value1 = stack.pop() ?? 0;
                  const value2 = stack.pop() ?? 0;
                  const value3 = stack.pop() ?? 0;
                  stack.push(value1, value3, value2, value1);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x5d: { // dup2_x1（category 1 形式）
                  const value1 = stack.pop() ?? 0;
                  const value2 = stack.pop() ?? 0;
                  const value3 = stack.pop() ?? 0;
                  stack.push(value2, value1, value3, value2, value1);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x5e: { // dup2_x2（category 1 形式）
                  const value1 = stack.pop() ?? 0;
                  const value2 = stack.pop() ?? 0;
                  const value3 = stack.pop() ?? 0;
                  const value4 = stack.pop() ?? 0;
                  stack.push(value2, value1, value4, value3, value2, value1);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x5c: { // dup2（复制栈顶两个槽位，兼容 long）
                  const first = stack[stack.length - 2];
                  const second = stack[stack.length - 1];
                  stack.push(first, second);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x91:
                case 0x92:
                case 0x93: { // i2b / i2c / i2s
                  const value = stack.pop() ?? 0;
                  stack.push(
                    opcode === 0x91 ? (value << 24) >> 24 : opcode === 0x92 ? value & 0xffff : (value << 16) >> 16,
                  );
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x74: { // ineg
                  stack.push(-(stack.pop() ?? 0) | 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x78:
                case 0x7a:
                case 0x7c: { // ishl / ishr / iushr
                  const shift = (stack.pop() ?? 0) & 0x1f;
                  const value = stack.pop() ?? 0;
                  stack.push(
                    opcode === 0x78
                      ? value << shift
                      : opcode === 0x7a
                        ? value >> shift
                        : (value >>> shift) | 0,
                  );
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x7e:
                case 0x80:
                case 0x82: { // iand / ior / ixor
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(opcode === 0x7e ? a & b : opcode === 0x80 ? a | b : a ^ b);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x5f: { // swap
                  const top = stack.pop() ?? 0;
                  const below = stack.pop() ?? 0;
                  stack.push(top, below);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x60: { // iadd
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push((a + b) | 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x64: { // isub
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push((a - b) | 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x68: { // imul
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.imul(a, b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x6c: { // idiv
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  if (b === 0) {
                    this.raiseJava("java/lang/ArithmeticException", "整数除数为 0", pc);
                    break dispatch;
                  }
                  stack.push((a / b) | 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x70: { // irem
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  if (b === 0) {
                    this.raiseJava("java/lang/ArithmeticException", "整数取余除数为 0", pc);
                    break dispatch;
                  }
                  stack.push((a % b) | 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x84: { // iinc
                  const index = code[pc + 1];
                  const delta = (code[pc + 2] << 24) >> 24;
                  locals[index] = (locals[index] + delta) | 0;
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0x99:
                case 0x9a:
                case 0x9b:
                case 0x9c:
                case 0x9d:
                case 0x9e: { // ifeq..ifle
                  const value = stack.pop() ?? 0;
                  const offset = view.getInt16(pc + 1);
                  pc = this.testIf(opcode, value) ? pc + offset : pc + 3;
                  continue dispatch;
                }

                case 0x9f:
                case 0xa0:
                case 0xa1:
                case 0xa2:
                case 0xa3:
                case 0xa4: { // if_icmpeq..if_icmple
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  const offset = view.getInt16(pc + 1);
                  pc = this.testIfInt(opcode, a, b) ? pc + offset : pc + 3;
                  continue dispatch;
                }

                case 0xa5:
                case 0xa6: { // if_acmpeq / if_acmpne
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  const offset = view.getInt16(pc + 1);
                  const equal = a === b;
                  pc = (opcode === 0xa5 ? equal : !equal) ? pc + offset : pc + 3;
                  continue dispatch;
                }

                case 0xc6:
                case 0xc7: { // ifnull / ifnonnull
                  const reference = stack.pop() ?? 0;
                  const offset = view.getInt16(pc + 1);
                  const isNull = reference === 0;
                  pc = (opcode === 0xc6 ? isNull : !isNull) ? pc + offset : pc + 3;
                  continue dispatch;
                }

                case 0xa7: { // goto
                  pc = pc + view.getInt16(pc + 1);
                  continue dispatch;
                }

                case 0xc8: { // goto_w
                  // 方法体超过 32KB 分支距离时 javac 会生成 goto_w；
                  // 大型游戏方法（几千条指令的脚本 VM）确实会用到。
                  pc = pc + view.getInt32(pc + 1);
                  continue dispatch;
                }

                case 0xaa: { // tableswitch
                  const base = pc + 1 + ((4 - ((pc + 1) % 4)) % 4);
                  const defaultOffset = view.getInt32(base);
                  const low = view.getInt32(base + 4);
                  const high = view.getInt32(base + 8);
                  const key = stack.pop() ?? 0;
                  const target =
                    key >= low && key <= high
                      ? view.getInt32(base + 12 + (key - low) * 4)
                      : defaultOffset;
                  pc = pc + target;
                  continue dispatch;
                }

                case 0xab: { // lookupswitch
                  const base = pc + 1 + ((4 - ((pc + 1) % 4)) % 4);
                  const defaultOffset = view.getInt32(base);
                  const pairs = view.getInt32(base + 4);
                  const key = stack.pop() ?? 0;
                  let target = defaultOffset;
                  for (let i = 0; i < pairs; i += 1) {
                    const match = view.getInt32(base + 8 + i * 8);
                    if (match === key) {
                      target = view.getInt32(base + 12 + i * 8);
                      break;
                    }
                  }
                  pc = pc + target;
                  continue dispatch;
                }

                case 0xb2: { // getstatic
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const field = this.resolveField(frame, index);
                  let fieldClass = field.classFile;
                  if (fieldClass === undefined) {
                    frame.pc = pc;
                    fieldClass = this.runtime.requireClass(field.className);
                  }
                  this.ensureInitialized(fieldClass, pc);
                  if (field.descriptor === "J" || field.descriptor === "D") {
                    this.pushLong(stack, this.runtime.getStatic(field.key), this.runtime.getStatic(`${field.key}$lo`));
                  } else {
                    stack.push(this.runtime.getStatic(field.key));
                  }
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xb3: { // putstatic
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const field = this.resolveField(frame, index);
                  let fieldClass = field.classFile;
                  if (fieldClass === undefined) {
                    frame.pc = pc;
                    fieldClass = this.runtime.requireClass(field.className);
                  }
                  this.ensureInitialized(fieldClass, pc);
                  if (field.descriptor === "J" || field.descriptor === "D") {
                    const low = stack.pop() ?? 0;
                    const high = stack.pop() ?? 0;
                    this.runtime.setStatic(field.key, high);
                    this.runtime.setStatic(`${field.key}$lo`, low);
                  } else if (field.descriptor === "F") {
                    this.runtime.setStaticRaw(field.key, Math.fround(stack.pop() ?? 0));
                  } else {
                    this.runtime.setStatic(field.key, stack.pop() ?? 0);
                  }
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xb4: { // getfield
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const field = this.resolveField(frame, index);
                  const receiver = stack.pop() ?? 0;
                  if (receiver === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：getfield", pc);
                    break dispatch;
                  }
                  const key = field.instanceKey;
                  if (field.descriptor === "J" || field.descriptor === "D") {
                    this.pushLong(stack, this.runtime.getField(receiver, key), this.runtime.getField(receiver, `${key}$lo`));
                  } else {
                    stack.push(this.runtime.getField(receiver, key));
                  }
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xb5: { // putfield
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const field = this.resolveField(frame, index);
                  const key = field.instanceKey;
                  let value: number;
                  let low: number | undefined;
                  if (field.descriptor === "J" || field.descriptor === "D") {
                    low = stack.pop() ?? 0;
                    value = stack.pop() ?? 0;
                  } else {
                    value = stack.pop() ?? 0;
                  }
                  const receiver = stack.pop() ?? 0;
                  if (receiver === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：putfield", pc);
                    break dispatch;
                  }
                  this.runtime.setField(receiver, key, value);
                  if (low !== undefined) this.runtime.setField(receiver, `${key}$lo`, low);
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xb8: { // invokestatic
                  frame.pc = pc;
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const ref = this.resolveMethodRef(frame, index);
                  const { className, name, descriptor } = ref;
                  this.noteWatch(frame, `${className}.${name}`);

                  const classFile = ref.classFile ?? this.runtime.requireClass(className);
                  this.ensureInitialized(classFile, pc);
                  let resolved = ref.staticTarget;
                  if (resolved === undefined) {
                    resolved = this.lookupMethodInHierarchy(classFile, name, descriptor) ?? null;
                    ref.staticTarget = resolved;
                  }
                  if (!resolved) {
                    this.raiseJava(
                      "java/lang/NoSuchMethodError",
                      `找不到方法：${className}.${name}${descriptor}`,
                      pc,
                    );
                    break dispatch;
                  }
                  const method = resolved.method;
                  if ((method.access & 0x0008) === 0) {
                    this.raiseJava(
                      "java/lang/IncompatibleClassChangeError",
                      `调用非静态方法：${className}.${name}${descriptor}`,
                      pc,
                    );
                    break dispatch;
                  }
                  if (resolved.classFile !== classFile) this.ensureInitialized(resolved.classFile, pc);

                  const slots = ref.slots;
                  const args: number[] = [];
                  for (let i = 0; i < slots; i += 1) {
                    args.push(stack.pop() ?? 0);
                  }
                  args.reverse();

                  frame.pc = pc + 3;
                  if (
                    className === "java/lang/Thread" &&
                    name === "currentThread" &&
                    descriptor === "()Ljava/lang/Thread;"
                  ) {
                    // 规范：**每个 Java 线程**的 currentThread 返回各自的 Thread 对象，
                    // 且同一线程内多次调用返回同一实例。交给原生的话只能按运行时缓存
                    // 一个句柄，多线程下两个线程会拿到同一个对象——身份判定全错。
                    const thread = this.threads[this.activeThread];
                    if (thread.handle === undefined) {
                      thread.handle = this.runtime.allocateObject("java/lang/Thread");
                    }
                    stack.push(thread.handle);
                    break dispatch;
                  }

                  if (className === "java/lang/Thread" && name === "activeCount" && descriptor === "()I") {
                    // 规范：返回当前存活线程数（含当前线程）
                    stack.push(this.threads.filter((thread) => thread.alive).length);
                    break dispatch;
                  }
                  if (className === "java/lang/Thread" && name === "sleep" && descriptor === "(J)V") {
                    const millis = (args[0] ?? 0) * 4294967296 + ((args[1] ?? 0) >>> 0);
                    // 规范：负值抛 IllegalArgumentException。静默当成 0 会让
                    // 「参数算错」这类 bug 无声无息地变成「卡一帧就继续」。
                    if (args[0] < 0 || millis < 0) {
                      this.raiseJava("java/lang/IllegalArgumentException", "Thread.sleep 的毫秒数为负", pc);
                      break dispatch;
                    }
                    this.threads[this.activeThread].sleepUntil = this.runtime.now() + millis;
                    break dispatch;
                  }
                  if (this.runtime.isNative(method)) {
                    const result = this.callNative(
                      frame,
                      resolved.classFile.name,
                      name,
                      descriptor,
                      args,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  this.pushFrame(resolved.classFile, method, args, pc);
                  break dispatch;
                }

                case 0xb7: { // invokespecial
                  frame.pc = pc;
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const ref = this.resolveMethodRef(frame, index);
                  const { className, name, descriptor } = ref;

                  const slots = ref.slots;
                  const args = new Array<number>(slots + 1).fill(0);
                  for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
                  args[0] = stack.pop() ?? 0;
                  frame.pc = pc + 3;

                  if (args[0] === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：invokespecial", pc);
                    break dispatch;
                  }

                  const classFile = ref.classFile ?? this.runtime.requireClass(className);
                  this.ensureInitialized(classFile, pc);
                  let resolved = ref.staticTarget;
                  if (resolved === undefined) {
                    const lookupClass = this.invokespecialLookupClass(
                      frame,
                      index,
                      className,
                      name,
                      classFile,
                    );
                    resolved = this.lookupMethodInHierarchy(lookupClass, name, descriptor) ?? null;
                    ref.staticTarget = resolved;
                  }
                  if (!resolved) {
                    this.raiseJava(
                      "java/lang/NoSuchMethodError",
                      `找不到方法：${className}.${name}${descriptor}`,
                      pc,
                    );
                    break dispatch;
                  }
                  if (resolved.classFile !== classFile) this.ensureInitialized(resolved.classFile, pc);
                  const method = resolved.method;
                  if (this.runtime.isNative(method)) {
                    const result = this.callNative(
                      frame,
                      resolved.classFile.name,
                      name,
                      descriptor,
                      args,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  this.pushFrame(resolved.classFile, method, args, pc);
                  break dispatch;
                }

                case 0xb6: { // invokevirtual
                  frame.pc = pc;
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const ref = this.resolveMethodRef(frame, index);
                  const { className, name, descriptor } = ref;
                  this.noteWatch(frame, `${className}.${name}`);

                  const slots = ref.slots;
                  const args = new Array<number>(slots + 1).fill(0);
                  for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
                  args[0] = stack.pop() ?? 0;
                  frame.pc = pc + 3;

                  if (args[0] === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：invokevirtual", pc);
                    break dispatch;
                  }

                  // 数组的 clone() 由 JVM 隐式提供，字节码里是 invokevirtual [I.clone
                  // 之类的调用；数组没有 ClassFile，不能走普通的方法查找。
                  if (
                    name === "clone" &&
                    descriptor === "()Ljava/lang/Object;" &&
                    this.runtime.arrayElementTypeOf(args[0]) !== undefined
                  ) {
                    const source = this.runtime.arrayAt(args[0]);
                    const copy = this.runtime.allocateArray(
                      source.elementType,
                      source.values.length,
                    );
                    const target = this.runtime.arrayAt(copy);
                    for (let i = 0; i < source.values.length; i += 1) {
                      target.values[i] = source.values[i] ?? 0;
                    }
                    stack.push(copy);
                    break dispatch;
                  }

                  const receiverClass = this.classOf(args[0]);
                  const target = this.lookupVirtualCached(receiverClass, name, descriptor);
                  if (!target) {
                    this.raiseJava(
                      "java/lang/NoSuchMethodError",
                      `找不到虚方法：${receiverClass.name}.${name}${descriptor}`,
                      pc,
                    );
                    break dispatch;
                  }
                  // 历史字节码可能用 invokevirtual 调用现在是 static 的方法（例如
                  // Canvas.getGameAction）；兼容这种写法，调用时丢掉 receiver。
                  const targetIsStatic = (target.method.access & 0x0008) !== 0;
                  const callArgs = targetIsStatic ? args.slice(1) : args;
                  if (target.classFile.name === "java/lang/Thread") {
                    const targetThread = this.threadByHandle(args[0]);
                    if (name === "isAlive" && descriptor === "()Z") {
                      stack.push(targetThread && targetThread.alive && targetThread.frames.length > 0 ? 1 : 0);
                      break dispatch;
                    }
                    if (name === "exit" && descriptor === "()V") {
                      // 规范：终止**这个**线程（等价于 stop()）。清空帧栈并标记死亡，
                      // 调度循环的 isRunnable 会跳过它。没有匹配到线程对象时退化为
                      // 终止当前线程——总比静默无操作更接近语义。
                      const victim = targetThread ?? this.threads[this.activeThread];
                      const victimIndex = this.threads.indexOf(victim);
                      this.cancelPendingWait(victim);
                      victim.frames.length = 0;
                      victim.alive = false;
                      if (victimIndex >= 0) this.releaseThreadMonitors(victimIndex);
                      diagnostics.info("thread", `线程 ${victim.name} 被 exit() 终止`, {});
                      break dispatch;
                    }
                    if (name === "interrupt" && descriptor === "()V") {
                      if (targetThread) {
                        targetThread.sleepUntil = 0;
                        if (targetThread.pendingWait) {
                          this.cancelPendingWait(
                            targetThread,
                            this.makeJavaException(
                              "java/io/InterruptedIOException",
                              "等待原生操作时被中断",
                            ),
                          );
                        }
                      }
                      break dispatch;
                    }
                    if (name === "join" && descriptor === "()V") {
                      if (
                        targetThread &&
                        targetThread.alive &&
                        targetThread.frames.length > 0 &&
                        targetThread !== this.threads[this.activeThread]
                      ) {
                        this.threads[this.activeThread].waitingFor = args[0];
                      }
                      break dispatch;
                    }
                  }
                  if (target.classFile.name === "java/lang/Thread" && name === "start") {
                    // start 仍交给原生：把句柄交给调度队列。
                    const result = this.callNative(
                      frame,
                      target.classFile.name,
                      name,
                      descriptor,
                      callArgs,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  if (this.runtime.isNative(target.method)) {
                    const result = this.callNative(
                      frame,
                      target.classFile.name,
                      name,
                      descriptor,
                      callArgs,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  this.pushFrame(target.classFile, target.method, callArgs, pc);
                  break dispatch;
                }

                case 0xb9: { // invokeinterface
                  frame.pc = pc;
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const ref = this.resolveMethodRef(frame, index);
                  const { name, descriptor } = ref;

                  const slots = ref.slots;
                  const args = new Array<number>(slots + 1).fill(0);
                  for (let i = slots; i >= 1; i -= 1) args[i] = stack.pop() ?? 0;
                  args[0] = stack.pop() ?? 0;
                  frame.pc = pc + 5;

                  if (args[0] === 0) {
                    this.raiseJava("java/lang/NullPointerException", `空指针：invokeinterface ${name}${descriptor}`, pc);
                    break dispatch;
                  }

                  const receiverClass = this.classOf(args[0]);
                  const target = this.lookupVirtualCached(receiverClass, name, descriptor);
                  if (!target) {
                    this.raiseJava(
                      "java/lang/NoSuchMethodError",
                      `找不到接口方法：${receiverClass.name}.${name}${descriptor}`,
                      pc,
                    );
                    break dispatch;
                  }
                  const targetIsStatic = (target.method.access & 0x0008) !== 0;
                  const callArgs = targetIsStatic ? args.slice(1) : args;
                  if (target.classFile.name === "java/lang/Thread") {
                    const targetThread = this.threadByHandle(args[0]);
                    if (name === "isAlive" && descriptor === "()Z") {
                      stack.push(targetThread && targetThread.alive && targetThread.frames.length > 0 ? 1 : 0);
                      break dispatch;
                    }
                    if (name === "exit" && descriptor === "()V") {
                      // 规范：终止**这个**线程（等价于 stop()）。清空帧栈并标记死亡，
                      // 调度循环的 isRunnable 会跳过它。没有匹配到线程对象时退化为
                      // 终止当前线程——总比静默无操作更接近语义。
                      const victim = targetThread ?? this.threads[this.activeThread];
                      const victimIndex = this.threads.indexOf(victim);
                      this.cancelPendingWait(victim);
                      victim.frames.length = 0;
                      victim.alive = false;
                      if (victimIndex >= 0) this.releaseThreadMonitors(victimIndex);
                      diagnostics.info("thread", `线程 ${victim.name} 被 exit() 终止`, {});
                      break dispatch;
                    }
                    if (name === "interrupt" && descriptor === "()V") {
                      if (targetThread) {
                        targetThread.sleepUntil = 0;
                        if (targetThread.pendingWait) {
                          this.cancelPendingWait(
                            targetThread,
                            this.makeJavaException(
                              "java/io/InterruptedIOException",
                              "等待原生操作时被中断",
                            ),
                          );
                        }
                      }
                      break dispatch;
                    }
                    if (name === "join" && descriptor === "()V") {
                      if (
                        targetThread &&
                        targetThread.alive &&
                        targetThread.frames.length > 0 &&
                        targetThread !== this.threads[this.activeThread]
                      ) {
                        this.threads[this.activeThread].waitingFor = args[0];
                      }
                      break dispatch;
                    }
                  }
                  if (target.classFile.name === "java/lang/Thread" && name === "start") {
                    // start 仍交给原生：把句柄交给调度队列。
                    const result = this.callNative(
                      frame,
                      target.classFile.name,
                      name,
                      descriptor,
                      callArgs,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  if (this.runtime.isNative(target.method)) {
                    const result = this.callNative(
                      frame,
                      target.classFile.name,
                      name,
                      descriptor,
                      callArgs,
                      pc,
                    );
                    if (result === SUSPENDED) return executed;
                    if (result !== undefined) this.pushNativeResult(stack, descriptor, result);
                    break dispatch;
                  }
                  this.pushFrame(target.classFile, target.method, callArgs, pc);
                  break dispatch;
                }

                case 0xbb: { // new
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  frame.pc = pc;
                  const className = frame.classFile.constantPool.className(index);
                  const classFile = this.runtime.requireClass(className);
                  this.ensureInitialized(classFile, pc);
                  stack.push(
                    className === "java/lang/String"
                      ? this.runtime.allocateString("")
                      : this.runtime.allocateObject(className),
                  );
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xbc: { // newarray
                  const atype = code[pc + 1];
                  const length = stack.pop() ?? 0;
                  if (length < 0) {
                    this.raiseJava("java/lang/NegativeArraySizeException", `负数数组长度：${length}`, pc);
                    break dispatch;
                  }
                  stack.push(this.runtime.allocateArray(arrayElementType(atype), length));
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0xbd: { // anewarray
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const className = frame.classFile.constantPool.className(index);
                  const length = stack.pop() ?? 0;
                  if (length < 0) {
                    this.raiseJava("java/lang/NegativeArraySizeException", `负数数组长度：${length}`, pc);
                    break dispatch;
                  }
                  // `anewarray` 的类名本身可能已经是数组描述符（`anewarray [I`），
                  // 此时元素类型就是 `[I`，不能再套一层 `L...;`。
                  stack.push(
                    this.runtime.allocateArray(
                      className.startsWith("[") ? className : `L${className};`,
                      length,
                    ),
                  );
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xc4: { // wide
                  // 局部变量下标或 iinc 增量超过 8 位时使用：wide <opcode> <u2 index> [<s2 const>]
                  const inner = code[pc + 1];
                  const index = (code[pc + 2] << 8) | code[pc + 3];
                  switch (inner) {
                    case 0x15: // iload
                    case 0x17: // fload
                    case 0x19: // aload
                      stack.push(locals[index]);
                      pc = pc + 4;
                      continue dispatch;
                    case 0x16: { // lload
                      const high = locals[index];
                      const low = locals[index + 1];
                      stack.push(high);
                      stack.push(low);
                      pc = pc + 4;
                      continue dispatch;
                    }
                    case 0x18: { // dload
                      const high = locals[index];
                      const low = locals[index + 1];
                      stack.push(high);
                      stack.push(low);
                      pc = pc + 4;
                      continue dispatch;
                    }
                    case 0x36: // istore
                    case 0x38: // fstore
                    case 0x3a: // astore
                      locals[index] = stack.pop() ?? 0;
                      pc = pc + 4;
                      continue dispatch;
                    case 0x37: { // lstore
                      const low = stack.pop() ?? 0;
                      const high = stack.pop() ?? 0;
                      locals[index] = high;
                      locals[index + 1] = low;
                      pc = pc + 4;
                      continue dispatch;
                    }
                    case 0x39: { // dstore
                      const low = stack.pop() ?? 0;
                      const high = stack.pop() ?? 0;
                      locals[index] = high;
                      locals[index + 1] = low;
                      pc = pc + 4;
                      continue dispatch;
                    }
                    case 0x84: { // iinc
                      // 增量的高字节在前：wide 下是 16 位有符号数
                      const raw = ((code[pc + 4] & 0xff) << 8) | (code[pc + 5] & 0xff);
                      const delta = (raw << 16) >> 16;
                      locals[index] = (locals[index] + delta) | 0;
                      pc = pc + 6;
                      continue dispatch;
                    }
                    case 0xa9: // ret
                      pc = this.retTarget(frame, locals[index], pc);
                      continue dispatch;
                    default:
                      frame.pc = pc;
                      throw new Error(this.context(frame, `wide 不支持的操作码 0x${inner.toString(16)}`));
                  }
                }

                case 0xc2: { // monitorenter
                  const objectref = stack.pop() ?? 0;
                  if (objectref === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：monitorenter", pc);
                    break dispatch;
                  }
                  if (this.acquireMonitor(objectref)) {
                    pc = pc + 1;
                    continue dispatch;
                  }
                  // 被别的线程占着：让出这一片时间片，pc 不动，下轮重试。
                  frame.pc = pc;
                  this.threads[this.activeThread]!.sleepUntil = this.runtime.now() + 1;
                  break dispatch;
                }

                case 0xc3: { // monitorexit
                  const objectref = stack.pop() ?? 0;
                  if (objectref === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：monitorexit", pc);
                    break dispatch;
                  }
                  if (!this.releaseMonitor(objectref)) {
                    this.raiseJava("java/lang/IllegalMonitorStateException", "monitorexit 时未持有该对象的监视器", pc);
                    break dispatch;
                  }
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0xc5: { // multianewarray
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const className = frame.classFile.constantPool.className(index);
                  const dimensions = code[pc + 3];
                  const lengths = new Array<number>(dimensions);
                  let negative: number | undefined;
                  for (let i = dimensions - 1; i >= 0; i -= 1) {
                    const length = stack.pop() ?? 0;
                    lengths[i] = length;
                    if (length < 0) negative = length;
                  }
                  if (negative !== undefined) {
                    this.raiseJava(
                      "java/lang/NegativeArraySizeException",
                      `负数数组长度：${negative}`,
                      pc,
                    );
                    break dispatch;
                  }
                  // 每一层的元素类型就是描述符去掉当前这一维：
                  // `[[B` 的第一层元素是 `[B`，第二层是 `B`；不能统一写成 `L[[B;`，
                  // 否则 System.arraycopy 会认为源/目标元素类型不兼容而误抛 ArrayStoreException。
                  const build = (level: number): number => {
                    const handle = this.runtime.allocateArray(
                      className.slice(level + 1),
                      lengths[level] ?? 0,
                    );
                    if (level + 1 < dimensions) {
                      const values = this.runtime.arrayAt(handle).values;
                      for (let i = 0; i < values.length; i += 1) values[i] = build(level + 1);
                    }
                    return handle;
                  };
                  stack.push(build(0));
                  pc = pc + 4;
                  continue dispatch;
                }

                case 0xbe: { // arraylength
                  const reference = stack.pop() ?? 0;
                  if (reference === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：arraylength", pc);
                    break dispatch;
                  }
                  stack.push(this.runtime.arrayAt(reference).values.length);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x2e: // iaload
                case 0x32: // aaload
                case 0x33: // baload
                case 0x34: // caload
                case 0x35: { // saload
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  const raw = array.values[index] ?? 0;
                  if (opcode === 0x33) {
                    // boolean[] 只保存 0/1；byte[] 读取时按有符号 8 位扩展。
                    stack.push(array.elementType === "Z" ? raw & 1 : (raw << 24) >> 24);
                  } else if (opcode === 0x34) {
                    stack.push(raw & 0xffff);
                  } else if (opcode === 0x35) {
                    stack.push((raw << 16) >> 16);
                  } else {
                    // iaload 与 aaload 都保持 32 位有符号整数 / 引用句柄。
                    stack.push(opcode === 0x2e ? raw | 0 : raw);
                  }
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x2f: { // laload：数组里按 JS number 存 long 值
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  const [high, low] = this.longFromNumber(array.values[index] ?? 0);
                  this.pushLong(stack, high, low);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x30: { // faload
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  stack.push(Math.fround(array.values[index] ?? 0));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x31: { // daload
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  this.pushDouble(stack, array.values[index] ?? 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x4f: // iastore
                case 0x54: // bastore
                case 0x55: // castore
                case 0x56: { // sastore
                  const value = stack.pop() ?? 0;
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  if (opcode === 0x54) {
                    // boolean[] 按规范只留最低位；byte[] 截断到有符号 8 位。
                    array.values[index] = array.elementType === "Z" ? value & 1 : (value << 24) >> 24;
                  } else if (opcode === 0x55) {
                    array.values[index] = value & 0xffff;
                  } else if (opcode === 0x56) {
                    array.values[index] = (value << 16) >> 16;
                  } else {
                    array.values[index] = value | 0;
                  }
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x53: { // aastore
                  const value = stack.pop() ?? 0;
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  if (value !== 0) {
                    const elementType = array.elementType;
                    const target =
                      elementType.startsWith("L") && elementType.endsWith(";")
                        ? elementType.slice(1, -1)
                        : elementType;
                    if (!this.isAssignable(this.runtime.classNameOf(value), target)) {
                      this.raiseJava(
                        "java/lang/ArrayStoreException",
                        `数组元素类型不兼容：${this.runtime.classNameOf(value)} → ${array.elementType}`,
                        pc,
                      );
                      break dispatch;
                    }
                  }
                  array.values[index] = value;
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x50: { // lastore
                  const low = stack.pop() ?? 0;
                  const high = stack.pop() ?? 0;
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  array.values[index] = high * 4294967296 + (low >>> 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x51: { // fastore
                  const value = stack.pop() ?? 0;
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  array.values[index] = Math.fround(value);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x52: { // dastore
                  const [high, low] = this.popDouble(stack);
                  const index = stack.pop() ?? 0;
                  const reference = stack.pop() ?? 0;
                  const array = this.arrayElement(frame, reference, index);
                  if (!array) break dispatch;
                  array.values[index] = this.doubleFromSlots(high, low);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0xc0: { // checkcast
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const target = frame.classFile.constantPool.className(index);
                  const reference = stack.pop() ?? 0;
                  if (reference !== 0 && !this.isAssignable(this.runtime.classNameOf(reference), target)) {
                    this.raiseJava(
                      "java/lang/ClassCastException",
                      `类型转换失败：${this.runtime.classNameOf(reference)} → ${target}`,
                      pc,
                    );
                    break dispatch;
                  }
                  stack.push(reference);
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xc1: { // instanceof
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const target = frame.classFile.constantPool.className(index);
                  const reference = stack.pop() ?? 0;
                  stack.push(
                    reference !== 0 && this.isAssignable(this.runtime.classNameOf(reference), target) ? 1 : 0,
                  );
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0xbf: { // athrow
                  const reference = stack.pop() ?? 0;
                  if (reference === 0) {
                    this.raiseJava("java/lang/NullPointerException", "空指针：athrow", pc);
                    break dispatch;
                  }
                  this.throwException(reference, pc);
                  break dispatch;
                }

                // float / double ---------------------------------------------------
                case 0x0b: // fconst_0
                case 0x0c: // fconst_1
                case 0x0d: { // fconst_2
                  stack.push(opcode - 0x0b);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x0e: // dconst_0
                  this.pushDouble(stack, 0);
                  pc = pc + 1;
                  continue dispatch;

                case 0x0f: // dconst_1
                  this.pushDouble(stack, 1);
                  pc = pc + 1;
                  continue dispatch;

                case 0x17: { // fload
                  stack.push(Math.fround(locals[code[pc + 1]] ?? 0));
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x18: { // dload
                  const index = code[pc + 1];
                  this.pushDouble(stack, this.doubleFromSlots(locals[index] ?? 0, locals[index + 1] ?? 0));
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x22:
                case 0x23:
                case 0x24:
                case 0x25: { // fload_0..3
                  stack.push(Math.fround(locals[opcode - 0x22] ?? 0));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x26:
                case 0x27:
                case 0x28:
                case 0x29: { // dload_0..3
                  const index = opcode - 0x26;
                  this.pushDouble(stack, this.doubleFromSlots(locals[index] ?? 0, locals[index + 1] ?? 0));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x38: { // fstore
                  frame.locals[code[pc + 1]] = Math.fround(stack.pop() ?? 0);
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x39: { // dstore
                  const index = code[pc + 1];
                  const [high, low] = this.popDouble(stack);
                  frame.locals[index] = high;
                  frame.locals[index + 1] = low;
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x43:
                case 0x44:
                case 0x45:
                case 0x46: // fstore_0..3
                  frame.locals[opcode - 0x43] = Math.fround(stack.pop() ?? 0);
                  pc = pc + 1;
                  continue dispatch;

                case 0x47:
                case 0x48:
                case 0x49:
                case 0x4a: { // dstore_0..3
                  const index = opcode - 0x47;
                  const [high, low] = this.popDouble(stack);
                  frame.locals[index] = high;
                  frame.locals[index + 1] = low;
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x62: { // fadd
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.fround(a + b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x63: { // dadd
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  this.pushDouble(stack, this.doubleFromSlots(aHigh, aLow) + this.doubleFromSlots(bHigh, bLow));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x66: { // fsub
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.fround(a - b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x67: { // dsub
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  this.pushDouble(stack, this.doubleFromSlots(aHigh, aLow) - this.doubleFromSlots(bHigh, bLow));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x6a: { // fmul
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.fround(a * b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x6b: { // dmul
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  this.pushDouble(stack, this.doubleFromSlots(aHigh, aLow) * this.doubleFromSlots(bHigh, bLow));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x6e: { // fdiv
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.fround(a / b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x6f: { // ddiv
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  this.pushDouble(stack, this.doubleFromSlots(aHigh, aLow) / this.doubleFromSlots(bHigh, bLow));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x72: { // frem
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  stack.push(Math.fround(a % b));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x73: { // drem
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  this.pushDouble(stack, this.doubleFromSlots(aHigh, aLow) % this.doubleFromSlots(bHigh, bLow));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x76: // fneg
                  stack.push(Math.fround(-(stack.pop() ?? 0)));
                  pc = pc + 1;
                  continue dispatch;

                case 0x77: { // dneg
                  const [high, low] = this.popDouble(stack);
                  this.pushDouble(stack, -this.doubleFromSlots(high, low));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x86: // i2f
                  stack.push(Math.fround(stack.pop() ?? 0));
                  pc = pc + 1;
                  continue dispatch;

                case 0x87: { // i2d
                  this.pushDouble(stack, stack.pop() ?? 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x89: { // l2f
                  const [high, low] = this.popLong(stack);
                  stack.push(Math.fround(high * 4294967296 + (low >>> 0)));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x8a: { // l2d
                  const [high, low] = this.popLong(stack);
                  this.pushDouble(stack, high * 4294967296 + (low >>> 0));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x8b: // f2i
                  stack.push(this.intFromNumber(stack.pop() ?? 0));
                  pc = pc + 1;
                  continue dispatch;

                case 0x8c: { // f2l
                  const [high, low] = this.longFromNumber(stack.pop() ?? 0);
                  this.pushLong(stack, high, low);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x8d: { // f2d
                  this.pushDouble(stack, stack.pop() ?? 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x8e: { // d2i
                  const [high, low] = this.popDouble(stack);
                  stack.push(this.intFromNumber(this.doubleFromSlots(high, low)));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x8f: { // d2l
                  const [high, low] = this.popDouble(stack);
                  const [outHigh, outLow] = this.longFromNumber(this.doubleFromSlots(high, low));
                  this.pushLong(stack, outHigh, outLow);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x90: { // d2f
                  const [high, low] = this.popDouble(stack);
                  stack.push(Math.fround(this.doubleFromSlots(high, low)));
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x95:
                case 0x96: { // fcmpl / fcmpg
                  const b = stack.pop() ?? 0;
                  const a = stack.pop() ?? 0;
                  if (Number.isNaN(a) || Number.isNaN(b)) {
                    stack.push(opcode === 0x95 ? -1 : 1);
                  } else {
                    stack.push(a < b ? -1 : a > b ? 1 : 0);
                  }
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x97:
                case 0x98: { // dcmpl / dcmpg
                  const [bHigh, bLow] = this.popDouble(stack);
                  const [aHigh, aLow] = this.popDouble(stack);
                  const a = this.doubleFromSlots(aHigh, aLow);
                  const b = this.doubleFromSlots(bHigh, bLow);
                  if (Number.isNaN(a) || Number.isNaN(b)) {
                    stack.push(opcode === 0x97 ? -1 : 1);
                  } else {
                    stack.push(a < b ? -1 : a > b ? 1 : 0);
                  }
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0xae: // freturn
                  this.finishFrame(Math.fround(stack.pop() ?? 0));
                  break dispatch;

                case 0xaf: { // dreturn
                  const [high, low] = this.popDouble(stack);
                  this.finishFrameDouble(high, low);
                  break dispatch;
                }

                case 0x09: { // lconst_0
                  this.pushLong(stack, 0, 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x0a: { // lconst_1
                  this.pushLong(stack, 0, 1);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x14: { // ldc2_w
                  const index = (code[pc + 1] << 8) | code[pc + 2];
                  const entry = frame.classFile.constantPool.entry(index);
                  if (entry.tag !== 5 && entry.tag !== 6) {
                    frame.pc = pc;
                    throw new Error(this.context(frame, "ldc2_w 只支持 long / double 常量"));
                  }
                  this.pushLong(stack, entry.high ?? 0, entry.low ?? 0);
                  pc = pc + 3;
                  continue dispatch;
                }

                case 0x16: { // lload
                  const index = code[pc + 1];
                  this.pushLong(stack, frame.locals[index] ?? 0, frame.locals[index + 1] ?? 0);
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x1e:
                case 0x1f:
                case 0x20:
                case 0x21: { // lload_0..3
                  const index = opcode - 0x1e;
                  this.pushLong(stack, frame.locals[index] ?? 0, frame.locals[index + 1] ?? 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x37: { // lstore
                  const index = code[pc + 1];
                  const [high, low] = this.popLong(stack);
                  frame.locals[index] = high;
                  frame.locals[index + 1] = low;
                  pc = pc + 2;
                  continue dispatch;
                }

                case 0x3f:
                case 0x40:
                case 0x41:
                case 0x42: { // lstore_0..3
                  const index = opcode - 0x3f;
                  const [high, low] = this.popLong(stack);
                  frame.locals[index] = high;
                  frame.locals[index + 1] = low;
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x61:
                case 0x65:
                case 0x69:
                case 0x6d:
                case 0x71: { // ladd / lsub / lmul / ldiv / lrem
                  const [bHigh, bLow] = this.popLong(stack);
                  const [aHigh, aLow] = this.popLong(stack);
                  const b = bHigh * 4294967296 + (bLow >>> 0);
                  const a = aHigh * 4294967296 + (aLow >>> 0);
                  let value: number;
                  if (opcode === 0x61) value = a + b;
                  else if (opcode === 0x65) value = a - b;
                  else if (opcode === 0x69) value = a * b;
                  else if (opcode === 0x6d) {
                    if (b === 0) {
                      this.raiseJava("java/lang/ArithmeticException", "long 除数为 0", pc);
                      break dispatch;
                    }
                    value = Math.trunc(a / b);
                  } else {
                    if (b === 0) {
                      this.raiseJava("java/lang/ArithmeticException", "long 取余除数为 0", pc);
                      break dispatch;
                    }
                    value = a % b;
                  }
                  const high = Math.floor(value / 4294967296);
                  this.pushLong(stack, high, value >>> 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x75: { // lneg
                  const [high, low] = this.popLong(stack);
                  const value = -(high * 4294967296 + (low >>> 0));
                  this.pushLong(stack, Math.floor(value / 4294967296), value >>> 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x79:
                case 0x7b:
                case 0x7d: { // lshl / lshr / lushr
                  const shift = (stack.pop() ?? 0) & 0x3f;
                  const [high, low] = this.popLong(stack);
                  let newHigh: number;
                  let newLow: number;
                  if (opcode === 0x79) {
                    if (shift === 0) {
                      newHigh = high;
                      newLow = low;
                    } else if (shift < 32) {
                      newHigh = (high << shift) | (low >>> (32 - shift));
                      newLow = low << shift;
                    } else {
                      newHigh = low << (shift - 32);
                      newLow = 0;
                    }
                  } else if (opcode === 0x7b) {
                    if (shift === 0) {
                      newHigh = high;
                      newLow = low;
                    } else if (shift < 32) {
                      newLow = (low >>> shift) | (high << (32 - shift));
                      newHigh = high >> shift;
                    } else {
                      newLow = high >> (shift - 32);
                      newHigh = high < 0 ? -1 : 0;
                    }
                  } else {
                    if (shift === 0) {
                      newHigh = high;
                      newLow = low;
                    } else if (shift < 32) {
                      newLow = (low >>> shift) | (high << (32 - shift));
                      newHigh = high >>> shift;
                    } else {
                      newLow = high >>> (shift - 32);
                      newHigh = 0;
                    }
                  }
                  this.pushLong(stack, newHigh, newLow);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x7f:
                case 0x81:
                case 0x83: { // land / lor / lxor
                  const [bHigh, bLow] = this.popLong(stack);
                  const [aHigh, aLow] = this.popLong(stack);
                  const high =
                    opcode === 0x7f ? aHigh & bHigh : opcode === 0x81 ? aHigh | bHigh : aHigh ^ bHigh;
                  const low =
                    opcode === 0x7f ? aLow & bLow : opcode === 0x81 ? aLow | bLow : aLow ^ bLow;
                  this.pushLong(stack, high, low);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x85: { // i2l
                  const value = stack.pop() ?? 0;
                  this.pushLong(stack, value < 0 ? -1 : 0, value);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x88: { // l2i
                  const [, low] = this.popLong(stack);
                  stack.push(low);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0x94: { // lcmp
                  const [bHigh, bLow] = this.popLong(stack);
                  const [aHigh, aLow] = this.popLong(stack);
                  const a = aHigh * 4294967296 + (aLow >>> 0);
                  const b = bHigh * 4294967296 + (bLow >>> 0);
                  stack.push(a < b ? -1 : a > b ? 1 : 0);
                  pc = pc + 1;
                  continue dispatch;
                }

                case 0xad: { // lreturn
                  const [high, low] = this.popLong(stack);
                  this.finishFrameLong(high, low);
                  break dispatch;
                }

                case 0xac: // ireturn
                case 0xb0: { // areturn
                  this.finishFrame(stack.pop() ?? 0);
                  break dispatch;
                }

                case 0xb1: // return
                  this.finishFrame(undefined);
                  break dispatch;

                case 0xa8: // jsr
                  // 老 javac 的 finally / synchronized 会生成子程序：把返回地址压栈后跳转。
                  stack.push(pc + 3);
                  pc = pc + view.getInt16(pc + 1);
                  continue dispatch;

                case 0xc9: // jsr_w
                  stack.push(pc + 5);
                  pc = pc + view.getInt32(pc + 1);
                  continue dispatch;

                case 0xa9: // ret
                  pc = this.retTarget(frame, locals[code[pc + 1]], pc);
                  continue dispatch;

                default:
                  frame.pc = pc;
                  throw new Error(
                    this.context(frame, `不支持的操作码 0x${opcode.toString(16)}`),
                  );
              }
            }
          }
        } catch (error) {
          if (error instanceof MissingClassError) {
            const frame = frames[frames.length - 1];
            if (!frame) throw error;
            this.raiseJava("java/lang/NoClassDefFoundError", error.message, frame.pc);
            continue retry;
          }
          throw error;
        }
      }
    } finally {
      this.instructionsExecuted += executed;
    }
  }

  // ---------------------------------------------------------------------------
  // 辅助
  // ---------------------------------------------------------------------------

  private loadConstant(frame: Frame, index: number, pc: number): number {
    const entry = frame.classFile.constantPool.entry(index);
    if (entry.tag === 3 && entry.value !== undefined) {
      return entry.value | 0;
    }
    if (entry.tag === 4 && entry.value !== undefined) {
      BITS.setUint32(0, entry.value);
      return BITS.getFloat32(0);
    }
    if (entry.tag === 8 && entry.stringIndex !== undefined) {
      return this.runtime.internString(frame.classFile.constantPool.utf8(entry.stringIndex));
    }
    if (entry.tag === 7 && entry.nameIndex !== undefined) {
      return this.runtime.classObject(frame.classFile.constantPool.utf8(entry.nameIndex));
    }
    if (entry.tag === 5 || entry.tag === 6) {
      throw new Error(this.context(frame, "ldc 不能加载 long / double 常量（应使用 ldc2_w）", pc));
    }
    throw new Error(
      this.context(frame, `ldc 暂不支持常量池 tag ${entry.tag}`, pc),
    );
  }

  /**
   * 按 JVMS 字段解析规则沿继承链找到真正声明该字段的类。
   *
   * 字节码里的 Fieldref 常常用子类名引用继承来的静态字段（`Sub.CONST`），
   * 若不解析到声明类，putstatic/getstatic 会落在两个不同的槽位，且 `<clinit>`
   * 也会初始化错类。实例字段的键仍按名字+描述符存储，保持兼容。
   */
  private fieldDeclaringClass(
    className: string,
    name: string,
    descriptor: string,
  ): ClassFile | undefined {
    const visited = new Set<string>();
    const visit = (currentName: string): ClassFile | undefined => {
      if (visited.has(currentName)) return undefined;
      visited.add(currentName);
      const classFile = this.runtime.getClass(currentName);
      if (!classFile) return undefined;
      if (
        classFile.fields.some(
          (field) => field.name === name && field.descriptor === descriptor,
        )
      ) {
        return classFile;
      }
      // 规范顺序：先父接口，再父类。
      for (const iface of classFile.interfaces) {
        const found = visit(iface);
        if (found) return found;
      }
      return classFile.superName ? visit(classFile.superName) : undefined;
    };
    return visit(className);
  }

  private resolveField(frame: Frame, index: number): ResolvedField {
    const owner = frame.classFile;
    let cache = this.fieldRefCache.get(owner);
    if (!cache) {
      cache = new Map();
      this.fieldRefCache.set(owner, cache);
    }
    const cached = cache.get(index);
    if (cached) return cached;
    const pool = owner.constantPool;
    const entry = pool.entry(index);
    if (entry.tag !== 9 || entry.classIndex === undefined || entry.nameAndTypeIndex === undefined) {
      throw new Error(this.context(frame, `常量池 ${index} 不是 Fieldref`));
    }
    const referencedClass = pool.className(entry.classIndex);
    const nameAndType = pool.entry(entry.nameAndTypeIndex);
    const name = pool.utf8(nameAndType.nameIndex ?? 0);
    const descriptor = pool.utf8(nameAndType.nameAndTypeIndex ?? 0);
    const declaring = this.fieldDeclaringClass(referencedClass, name, descriptor);
    const className = declaring?.name ?? referencedClass;
    const resolved: ResolvedField = {
      className,
      classFile: declaring ?? this.runtime.getClass(referencedClass),
      name,
      descriptor,
      key: this.runtime.staticKey(className, name, descriptor),
      instanceKey: `${name}:${descriptor}`,
    };
    cache.set(index, resolved);
    return resolved;
  }

  private resolveMethodRef(frame: Frame, index: number): ResolvedMethodRef {
    const owner = frame.classFile;
    let cache = this.methodRefCache.get(owner);
    if (!cache) {
      cache = new Map();
      this.methodRefCache.set(owner, cache);
    }
    const cached = cache.get(index);
    if (cached) return cached;
    const pool = owner.constantPool;
    const entry = pool.entry(index);
    if (
      (entry.tag !== 10 && entry.tag !== 11) ||
      entry.classIndex === undefined ||
      entry.nameAndTypeIndex === undefined
    ) {
      throw new Error(this.context(frame, `常量池 ${index} 不是方法引用`));
    }
    const className = pool.className(entry.classIndex);
    const nameAndType = pool.entry(entry.nameAndTypeIndex);
    const name = pool.utf8(nameAndType.nameIndex ?? 0);
    const descriptor = pool.utf8(nameAndType.nameAndTypeIndex ?? 0);
    const resolved: ResolvedMethodRef = {
      className,
      name,
      descriptor,
      classFile: this.runtime.getClass(className) ?? null,
      slots: argumentSlots(descriptor),
    };
    cache.set(index, resolved);
    return resolved;
  }

  /**
   * 抛一个**可被 MIDlet 捕获**的 Java 异常。
   *
   * JVM 级错误（空指针、数组越界、除零、类型转换）在真机上都是 Java 异常，
   * MIDlet 的 try/catch 能接住并降级。如果抛 JS Error，异常表永远不会命中，
   * 整个模拟器会被一个本可恢复的错误带崩——「彩虹城堡2」的 aj.b() 空指针
   * 就是这样从「音乐加载失败」变成「游戏直接退出」的。
   */
  private raiseJava(className: string, message: string, pc: number): void {
    const reference = this.runtime.allocateObject(className);
    this.runtime.setField(reference, "__message", this.runtime.internString(message));
    const frame = this.frames.at(-1);
    if (frame) frame.pc = pc;
    // throwException 找到处理器时会改写 pc 并正常返回；找不到时会抛出未捕获异常。
    this.throwException(reference, pc);
  }

  private throwException(reference: number, pc: number): void {
    const exceptionClass = this.runtime.classNameOf(reference);

    let searchFrame: Frame | undefined = this.frames.at(-1);
    let searchPc = pc;

    while (searchFrame) {
      const handler = this.findHandler(searchFrame, searchPc, exceptionClass);
      if (handler) {
        // 异常被 MIDlet 自己的 catch 接住时也要留下痕迹：
        // 「游戏莫名退出」往往就是它 catch 之后走了退出分支。
        if (this.traceCaughtExceptions) {
          const message = this.runtime.messageOf(reference) ?? "";
          diagnostics.warn("exception", "Java 异常被就地捕获", {
            type: exceptionClass,
            message,
            handler: `${searchFrame.classFile.name}@${handler.handlerPc}`,
            throwStack: this.runtime.stackTrace(),
          });
        }
        searchFrame.stack.length = 0;
        searchFrame.stack.push(reference);
        searchFrame.pc = handler.handlerPc;
        return;
      }

      const callerPc = searchFrame.callerPc;
      this.frames.pop();
      this.releaseFrameMonitor(searchFrame);
      searchFrame = this.frames.at(-1);
      if (searchFrame) {
        searchPc = callerPc ?? searchFrame.pc;
      }
    }

    const message = this.runtime.messageOf(reference) ?? "";
    diagnostics.error("exception", "未捕获的 Java 异常", {
      type: exceptionClass,
      message,
      stack: this.runtime.stackTrace(),
    });
    throw new Error(
      `未捕获异常：${exceptionClass}${message ? `（${message}）` : ""}\n${this.runtime.stackTrace()}`,
    );
  }

  private findHandler(
    frame: Frame,
    pc: number,
    exceptionClass: string,
  ): ExceptionHandler | undefined {
    const exceptionTable = frame.method.code?.exceptionTable ?? [];
    return exceptionTable.find((handler) => {
      if (pc < handler.startPc || pc >= handler.endPc) return false;
      if (handler.catchType === 0) return true;
      const catchClass = frame.classFile.constantPool.className(handler.catchType);
      return this.isAssignable(exceptionClass, catchClass);
    });
  }

  private lookupVirtual(
    classFile: ClassFile,
    name: string,
    descriptor: string,
  ): { classFile: ClassFile; method: MethodInfo } | undefined {
    let current: ClassFile | undefined = classFile;
    const visited = new Set<string>();
    while (current && !visited.has(current.name)) {
      visited.add(current.name);
      const method = current.methods.find(
        (candidate) => candidate.name === name && candidate.descriptor === descriptor,
      );
      if (method) return { classFile: current, method };
      current = current.superName ? this.runtime.getClass(current.superName) : undefined;
    }
    return undefined;
  }

  private lookupVirtualCached(
    classFile: ClassFile,
    name: string,
    descriptor: string,
  ): MethodTarget | undefined {
    let cache = this.virtualLookupCache.get(classFile);
    if (!cache) {
      cache = new Map();
      this.virtualLookupCache.set(classFile, cache);
    }
    const key = `${name}${descriptor}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const found = this.lookupVirtual(classFile, name, descriptor);
    if (found) cache.set(key, found);
    return found;
  }

  private findVirtual(
    classFile: ClassFile,
    name: string,
    descriptor: string,
  ): { classFile: ClassFile; method: MethodInfo } {
    const target = this.lookupVirtual(classFile, name, descriptor);
    if (!target) throw new Error(`找不到虚方法：${classFile.name}.${name}${descriptor}`);
    return target;
  }

  /** 解析静态/特殊调用目标：沿父类链查找（调用才能落到子类继承的静态方法上）。 */
  private lookupMethodInHierarchy(
    classFile: ClassFile,
    name: string,
    descriptor: string,
  ): { classFile: ClassFile; method: MethodInfo } | undefined {
    let current: ClassFile | undefined = classFile;
    const visited = new Set<string>();
    while (current && !visited.has(current.name)) {
      visited.add(current.name);
      const method = current.methods.find(
        (candidate) => candidate.name === name && candidate.descriptor === descriptor,
      );
      if (method) return { classFile: current, method };
      current = current.superName ? this.runtime.getClass(current.superName) : undefined;
    }
    return undefined;
  }

  /**
   * 取数组并校验边界。发生 Java 异常时返回 `undefined`——
   * 此时 `throwException` 已经把 pc 改到处理器，调用方必须直接 return，
   * 否则会继续用非法引用执行下一条指令。
   */
  private arrayElement(
    frame: Frame,
    reference: number,
    index: number,
    pc = frame.pc,
  ): HeapArray | undefined {
    // 这两类错误在 JVM 上都是 Java 异常，必须能被 MIDlet 的 catch 接住。
    if (reference === 0) {
      this.raiseJava("java/lang/NullPointerException", "空指针：数组访问", pc);
      return undefined;
    }
    const array = this.runtime.arrayAt(reference);
    if (!Number.isInteger(index) || index < 0 || index >= array.values.length) {
      this.raiseJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `数组越界：${index} / ${array.values.length}`,
        pc,
      );
      return undefined;
    }
    return array;
  }

  /** 类型可赋值判定：规则在 `Runtime` 里，解释器与类库共用同一份。 */
  private isAssignable(actual: string, target: string): boolean {
    return this.runtime.isAssignable(actual, target);
  }

  /**
   * `invokespecial` 里 `ACC_SUPER` 的查找起点。
   *
   * JVMS 规定：当前类带 `ACC_SUPER`、方法引用指向当前类的某个父类且调用的
   * 不是 `<init>` 时，实际查找要从**直接父类**开始。早期编译器（以及一些
   * 混淆器）会发出指向非直接父类的方法引用；如果直接从引用的类开始找，
   * 可能跳过直接父类的覆盖方法，调用到错误的实现。
   */
  private invokespecialLookupClass(
    frame: Frame,
    refIndex: number,
    referencedName: string,
    methodName: string,
    referencedClass: ClassFile,
  ): ClassFile {
    const owner = frame.classFile;
    if (
      methodName === "<init>" ||
      (owner.accessFlags & 0x0020) === 0 ||
      owner.constantPool.entry(refIndex).tag === 11 || // InterfaceMethodref
      !this.isSuperclass(referencedName, owner)
    ) {
      return referencedClass;
    }
    const directSuper = owner.superName ? this.runtime.getClass(owner.superName) : undefined;
    return directSuper ?? referencedClass;
  }

  /** `candidate` 是否当前类（不含自身）沿父类链可达的祖先。 */
  private isSuperclass(candidate: string, current: ClassFile): boolean {
    let superName = current.superName;
    const visited = new Set<string>();
    while (superName && !visited.has(superName)) {
      visited.add(superName);
      if (superName === candidate) return true;
      superName = this.runtime.getClass(superName)?.superName ?? null;
    }
    return false;
  }

  /**
   * `ret` / `wide ret` 的跳转目标校验。
   *
   * 我们不做字节码类型校验（ADR-0004），所以 `ret` 读到的局部变量可能不是
   * `jsr` 压入的返回地址；至少把越界目标拦成可读错误，避免 pc 跑到字节码外后
   * 表现为一个莫名其妙的「不支持的操作码」。
   */
  private retTarget(frame: Frame, target: number | undefined, pc: number): number {
    if (
      target === undefined ||
      !Number.isInteger(target) ||
      target < 0 ||
      target >= frame.code.length
    ) {
      frame.pc = pc;
      throw new Error(this.context(frame, `ret 返回地址非法：${target}`, pc));
    }
    return target;
  }

  private testIf(opcode: number, value: number): boolean {
    switch (opcode) {
      case 0x99: return value === 0;
      case 0x9a: return value !== 0;
      case 0x9b: return value < 0;
      case 0x9c: return value >= 0;
      case 0x9d: return value > 0;
      default: return value <= 0;
    }
  }

  private testIfInt(opcode: number, a: number, b: number): boolean {
    switch (opcode) {
      case 0x9f: return a === b;
      case 0xa0: return a !== b;
      case 0xa1: return a < b;
      case 0xa2: return a >= b;
      case 0xa3: return a > b;
      default: return a <= b;
    }
  }

  /**
   * 对象监视器（`synchronized`）。
   *
   * 我们的对象是句柄，没有地方挂锁，所以单独用一张表：对象句柄 → 持有线程 + 重入计数。
   * 只做「互斥 + 可重入」，不做规范里的等待队列（CLDC 没有 `Object.wait/notify`，
   * 游戏靠 `Thread.sleep` 轮询，争用时让出时间片即可）。
   * 键是对象句柄；`synchronized static` 方法的锁是类，用 `static:<类名>` 字符串作键。
   */
  private readonly monitors = new Map<number | string, { owner: number; count: number }>();

  private acquireMonitor(objectref: number | string): boolean {
    const existing = this.monitors.get(objectref);
    if (!existing) {
      this.monitors.set(objectref, { owner: this.activeThread, count: 1 });
      return true;
    }
    if (existing.owner === this.activeThread) {
      existing.count += 1;
      return true;
    }
    return false;
  }

  private releaseMonitor(objectref: number | string): boolean {
    const existing = this.monitors.get(objectref);
    if (!existing || existing.owner !== this.activeThread) return false;
    existing.count -= 1;
    if (existing.count === 0) this.monitors.delete(objectref);
    return true;
  }

  private callNative(
    frame: Frame,
    className: string,
    name: string,
    descriptor: string,
    args: readonly number[],
    callPc = frame.pc,
  ): number | undefined | typeof SUSPENDED {
    try {
      return this.runtime.invokeNative(className, name, descriptor, args);
    } catch (error) {
      if (error instanceof NativeWaitSignal) {
        if (this.nativeCallbackDepth > 0) {
          error.cancel?.();
          this.raiseJava(
            "java/io/IOException",
            `原生回调内部不能等待 ${className}.${name}${descriptor}`,
            callPc,
          );
          return undefined;
        }
        this.suspendNative(className, name, descriptor, callPc, error);
        return SUSPENDED;
      }
      if (error instanceof JavaException) {
        this.captureStack(error.handle, callPc);
        this.throwException(error.handle, callPc);
        return undefined;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(this.context(frame, `${message}（原生 ${className}.${name}）`));
    }
  }

  /** 在原生调用点挂起当前线程，只记录结果，不在这里恢复 Java。 */
  private suspendNative(
    className: string,
    methodName: string,
    descriptor: string,
    callPc: number,
    signal: NativeWaitSignal,
  ): void {
    const thread = this.threads[this.activeThread];
    if (thread.pendingWait) {
      throw new Error(
        `线程 ${thread.name} 已有未完成的原生等待，拒绝再次挂起：${className}.${methodName}${descriptor}`,
      );
    }
    const pending: PendingNativeWait = {
      promise: signal.promise,
      cancel: signal.cancel,
      descriptor,
      callPc,
      className,
      methodName,
      settled: false,
      cancelled: false,
    };
    thread.pendingWait = pending;
    signal.promise.then(
      (value) => {
        if (pending.cancelled) return;
        pending.outcome = { ok: true, value };
        pending.settled = true;
      },
      (error: unknown) => {
        if (pending.cancelled) return;
        pending.outcome = { ok: false, error };
        pending.settled = true;
      },
    );
  }

  /** 在调度器选中线程后，把已结算的原生等待结果送回调用点。 */
  private resumePendingWait(thread: ThreadState): void {
    const pending = thread.pendingWait;
    if (!pending) return;
    if (!pending.settled || !pending.outcome) {
      throw new Error(
        `原生等待状态异常：${pending.className}.${pending.methodName}${pending.descriptor}`,
      );
    }
    thread.pendingWait = undefined;
    if (pending.outcome.ok) {
      const frame = thread.frames[thread.frames.length - 1];
      if (!frame) {
        throw new Error(
          `原生等待恢复时没有 Java 帧：${pending.className}.${pending.methodName}${pending.descriptor}`,
        );
      }
      if (pending.outcome.value !== undefined) {
        this.pushNativeResult(frame.stack, pending.descriptor, pending.outcome.value);
      }
      return;
    }
    const error = pending.outcome.error;
    if (error instanceof JavaException) {
      this.captureStack(error.handle, pending.callPc);
      this.throwException(error.handle, pending.callPc);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `原生等待失败：${pending.className}.${pending.methodName}${pending.descriptor}：${message}`,
    );
  }

  /** 取消线程上的原生等待；`error` 存在时确保线程以该 Java 异常恢复。 */
  private cancelPendingWait(thread: ThreadState, error?: JavaException): void {
    const pending = thread.pendingWait;
    if (!pending || pending.settled) return;
    pending.cancelled = true;
    try {
      pending.cancel?.();
    } catch {
      // 取消回调由宿主实现；失败不能阻塞线程结束或异常恢复。
    }
    if (error) {
      pending.outcome = { ok: false, error };
      pending.settled = true;
    }
  }

  /** 在异常第一次冒泡时记录 Java 帧，供 `printStackTrace` 还原调用链。 */
  private captureStack(handle: number, callerPc: number): void {
    if (this.runtime.getField(handle, "__stack") !== 0) return;
    const frames = this.frames
      .slice()
      .reverse()
      .map((item, index) => {
        const pc = index === 0 ? callerPc : item.pc;
        return `${item.classFile.name}.${item.method.name}${item.method.descriptor}@${pc}`;
      })
      .join("\n\tat ");
    this.runtime.setField(handle, "__stack", this.runtime.internString(frames));
  }

  private context(frame: Frame, message: string, pc = frame.pc): string {
    return `${message}（${frame.classFile.name}.${frame.method.name}${frame.method.descriptor} pc=${pc}）`;
  }
}

function findMethod(
  classFile: ClassFile,
  name: string,
  descriptor: string,
): MethodInfo {
  const method = classFile.methods.find(
    (candidate) => candidate.name === name && candidate.descriptor === descriptor,
  );
  if (!method) {
    throw new Error(`找不到方法：${classFile.name}.${name}${descriptor}`);
  }
  return method;
}

/** 参数占的局部变量槽数（long/double 为 2；本模型只支持 int/引用）。 */
function argumentSlots(descriptor: string): number {
  if (!descriptor.startsWith("(")) {
    throw new Error(`非法方法描述符：${descriptor}`);
  }
  let index = 1;
  let slots = 0;

  while (descriptor[index] !== ")") {
    const type = descriptor[index];
    if (type === undefined) {
      throw new Error(`方法描述符截断：${descriptor}`);
    }
    if (type === "J" || type === "D") {
      slots += 2;
      index += 1;
    } else if (type === "F") {
      slots += 1;
      index += 1;
    } else if (type === "L") {
      const end = descriptor.indexOf(";", index);
      if (end < 0) throw new Error(`方法描述符截断：${descriptor}`);
      index = end + 1;
      slots += 1;
    } else if (type === "[") {
      index += 1;
      while (descriptor[index] === "[") index += 1;
      if (descriptor[index] === "L") {
        const end = descriptor.indexOf(";", index);
        if (end < 0) throw new Error(`方法描述符截断：${descriptor}`);
        index = end + 1;
      } else {
        index += 1;
      }
      slots += 1;
    } else {
      index += 1;
      slots += 1;
    }
  }

  return slots;
}


function arrayElementType(atype: number): string {
  switch (atype) {
    case 4: return "Z";
    case 5: return "C";
    case 6: return "F";
    case 7: return "D";
    case 8: return "B";
    case 9: return "S";
    case 10: return "I";
    case 11: return "J";
    default: throw new Error(`非法 newarray 类型：${atype}`);
  }
}
