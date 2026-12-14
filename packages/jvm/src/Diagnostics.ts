/**
 * 运行时诊断日志。
 *
 * J2ME 游戏经常把异常吞掉、或者在某个状态里静默卡住，「游戏莫名退出/卡死」这类
 * 问题只看最终画面无法定位。这里提供一个进程内的结构化事件环形缓冲：
 *
 * - 核心层与 MIDP 层在关键节点调用 `record()`，不依赖 DOM；
 * - 宿主（Web / 测试）可以用 `setListener()` 把事件打到控制台；
 * - 任何时候都能用 `snapshot()` 取回最近的 N 条事件做离线分析。
 *
 * 设计上刻意做成「零依赖 + 有上限」，即使游戏疯狂刷事件也不会拖慢模拟。
 */
export type DiagLevel = "info" | "warn" | "error";

export interface DiagEvent {
  /** `Date.now()` 毫秒时间戳。 */
  readonly at: number;
  readonly level: DiagLevel;
  /** 分类，便于过滤，例如 `midlet` / `display` / `exception` / `resource`。 */
  readonly category: string;
  readonly message: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

type DiagListener = (event: DiagEvent) => void;

const MAX_EVENTS = 300;

const events: DiagEvent[] = [];
let listener: DiagListener | undefined;
let sequence = 0;

function push(event: DiagEvent): void {
  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  sequence += 1;
  if (listener) {
    try {
      listener(event);
    } catch {
      // 监听器自身出错不能影响模拟
    }
  }
}

/** 记录一条诊断事件。 */
export function record(
  level: DiagLevel,
  category: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  push({ at: Date.now(), level, category, message, data });
}

export function info(category: string, message: string, data?: Record<string, unknown>): void {
  record("info", category, message, data);
}

export function warn(category: string, message: string, data?: Record<string, unknown>): void {
  record("warn", category, message, data);
}

export function error(category: string, message: string, data?: Record<string, unknown>): void {
  record("error", category, message, data);
}

/** 取回最近的事件（浅拷贝，调用方可安全遍历）。 */
export function snapshot(): DiagEvent[] {
  return events.slice();
}

/** 按分类过滤。 */
export function snapshotOf(category: string): DiagEvent[] {
  return events.filter((event) => event.category === category);
}

/** 已记录的事件总数（含被环形缓冲丢弃的）。 */
export function count(): number {
  return sequence;
}

export function clear(): void {
  events.length = 0;
  sequence = 0;
}

/** 设置事件监听器；传 `undefined` 取消。 */
export function setListener(next: DiagListener | undefined): void {
  listener = next;
}

/** 把事件格式化成一行文本，便于 `console.log` 与报告里直接粘贴。 */
export function format(event: DiagEvent): string {
  const time = new Date(event.at).toISOString().slice(11, 23);
  const detail = event.data ? ` ${JSON.stringify(event.data)}` : "";
  return `${time} [${event.level}] ${event.category}: ${event.message}${detail}`;
}

/** 导出为可粘贴的多行文本。 */
export function dump(): string {
  return events.map(format).join("\n");
}
