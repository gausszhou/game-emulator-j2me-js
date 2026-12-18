import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../src/clipboard.ts";
import app from "../src/App.vue?raw";
import dialog from "../src/components/ErrorDialog.vue?raw";
import { errorSummary, formatErrorReport } from "../src/errorReport.ts";


describe("运行错误报告", () => {
  it("格式化摘要、堆栈与诊断日志", () => {
    const error = new TypeError("执行步数超限");
    const report = formatErrorReport(error, {
      context: "运行游戏",
      timestamp: new Date("2026-12-18T10:00:00.000Z"),
      href: "https://example.test/?jar=demo.jar",
      userAgent: "TestUA/1.0",
      diagnosticsText: "10:00:00 [error] jvm: boom",
    });
    expect(report).toContain("J2ME 模拟器错误报告");
    expect(report).toContain("时间：2026-12-18T10:00:00.000Z");
    expect(report).toContain("场景：运行游戏");
    expect(report).toContain("页面：https://example.test/?jar=demo.jar");
    expect(report).toContain("浏览器：TestUA/1.0");
    expect(report).toContain("错误：TypeError: 执行步数超限");
    expect(report).toContain("堆栈：");
    expect(report).toContain("诊断日志（最近事件）：");
    expect(report).toContain("jvm: boom");
  });

  it("任意抛出值都能得到摘要，超长报告截断并标记", () => {
    expect(errorSummary("直接字符串错误")).toBe("直接字符串错误");
    expect(errorSummary(null)).toBe("null");
    expect(errorSummary({ message: "x" })).toBe("未知错误");
    const long = formatErrorReport(new Error("boom"), {
      href: "",
      userAgent: "",
      diagnosticsText: "x".repeat(30_000),
    });
    expect(long.length).toBeLessThan(20_000);
    expect(long).toContain("报告过长，已截断");
  });
});

describe("剪贴板复制", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("优先使用 Clipboard API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyText("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("Clipboard API 不可用时回退 execCommand", async () => {
    vi.stubGlobal("navigator", {});
    const area = {
      value: "",
      style: { position: "", left: "", top: "", opacity: "" },
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn(),
    };
    const appendChild = vi.fn();
    const execCommand = vi.fn().mockReturnValue(true);
    vi.stubGlobal("document", {
      createElement: vi.fn().mockReturnValue(area),
      body: { appendChild },
      execCommand,
    });
    await expect(copyText("report")).resolves.toBe(true);
    expect(appendChild).toHaveBeenCalledWith(area);
    expect(area.setSelectionRange).toHaveBeenCalledWith(0, 6);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(area.remove).toHaveBeenCalled();
  });
});

describe("错误弹窗接入与移动端体验", () => {
  it("直接模式与 OS 模式错误回调都进入错误弹窗，运行按键在弹窗打开时被屏蔽", () => {
    expect(app).toContain('import ErrorDialog from "./components/ErrorDialog.vue";');
    expect(app).toContain("function showError(");
    expect(app).toContain('onError: (error) => showError(error, "运行游戏")');
    expect(app).toContain('showError(error, "OS 模式运行游戏")');
    expect(app).toContain('<ErrorDialog v-if="errorDetails" :details="errorDetails" @close="closeErrorDialog" />');
    expect(app).toContain('document.documentElement.classList.contains("error-dialog-open")');
  });

  it("弹窗提供大按钮复制、只读可选中文本与无障碍语义", () => {
    expect(dialog).toContain('<Teleport to="body">');
    expect(dialog).toContain('role="alertdialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('        readonly');
    expect(dialog).toContain('@focus="selectReport"');
    expect(dialog).toContain('@click="copyReport"');
    expect(dialog).toContain("复制错误信息");
    expect(dialog).toContain("自动复制失败，请长按上方文本手动复制");
    expect(dialog).toContain('window.addEventListener("keydown", onKeyDown)');
  });
});
