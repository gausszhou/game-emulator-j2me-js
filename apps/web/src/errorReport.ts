/**
 * 运行期错误报告：把异常、页面环境与最近诊断日志整理成一段可复制的文本。
 *
 * 只依赖标准 DOM/JS 环境，便于单测；错误弹窗与未来调试面板可共用同一格式。
 */
const MAX_REPORT_LENGTH = 16_000;

export interface ErrorDetails {
  readonly summary: string;
  readonly context: string;
  readonly report: string;
}

export interface ErrorReportOptions {
  readonly context?: string;
  readonly timestamp?: Date;
  readonly href?: string;
  readonly userAgent?: string;
  readonly diagnosticsText?: string;
}

/** 把任意抛出的值折算成一行错误摘要。 */
export function errorSummary(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name && error.name !== "Error" ? `${error.name}: ` : "";
    return `${name}${error.message || "未知错误"}`;
  }
  if (typeof error === "string") return error || "未知错误";
  try {
    const text = String(error);
    return text && text !== "[object Object]" ? text : "未知错误";
  } catch {
    return "未知错误";
  }
}

function stackOf(error: unknown): string {
  if (error instanceof Error && error.stack) return error.stack;
  if (
    error !== null &&
    typeof error === "object" &&
    "stack" in error &&
    typeof (error as { stack?: unknown }).stack === "string"
  ) {
    return (error as { stack: string }).stack;
  }
  return "";
}

/** 生成便于用户复制、开发者排查的纯文本报告；过长时保留尾部日志并标记截断。 */
export function formatErrorReport(
  error: unknown,
  options: ErrorReportOptions = {},
): string {
  const summary = errorSummary(error);
  const timestamp = (options.timestamp ?? new Date()).toISOString();
  const href =
    options.href ??
    (typeof location !== "undefined" && typeof location.href === "string"
      ? location.href
      : "");
  const userAgent =
    options.userAgent ??
    (typeof navigator !== "undefined" && typeof navigator.userAgent === "string"
      ? navigator.userAgent
      : "");
  const lines = [
    "J2ME 模拟器错误报告",
    `时间：${timestamp}`,
    `场景：${options.context ?? "运行游戏"}`,
    `页面：${href || "未知"}`,
    `浏览器：${userAgent || "未知"}`,
    `错误：${summary}`,
  ];
  const stack = stackOf(error).trim();
  if (stack) {
    lines.push("", "堆栈：", stack);
  }
  const diagnostics = (options.diagnosticsText ?? "").trim();
  if (diagnostics) {
    lines.push("", "诊断日志（最近事件）：", diagnostics);
  }
  const report = lines.join("\n");
  if (report.length <= MAX_REPORT_LENGTH) return report;
  return `${report.slice(0, MAX_REPORT_LENGTH - 40)}\n…（报告过长，已截断）`;
}
