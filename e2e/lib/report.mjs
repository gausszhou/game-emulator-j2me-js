import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ROOT } from "./util.mjs";

export function prepareOutDir(outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  return outDir;
}

export function createRecorder({ onCheck } = {}) {
  const checks = [];
  const artifacts = [];
  return {
    checks,
    artifacts,
    check(name, ok, detail) {
      const item = {
        name,
        ok: Boolean(ok),
        ...(detail === undefined ? {} : { detail }),
      };
      checks.push(item);
      onCheck?.(item);
      return item.ok;
    },
    artifact(path) {
      artifacts.push(path);
      return path;
    },
    get failed() {
      return checks.filter((item) => !item.ok);
    },
  };
}

export function renderSuiteReport(suite, result) {
  const lines = [
    `# ${suite.title}`,
    "",
    `- 套件：\`${suite.id}\``,
    `- 分组：\`${suite.group}\``,
    `- 状态：${result.ok ? "✅ 通过" : "❌ 失败"}`,
    `- 耗时：${(result.durationMs / 1000).toFixed(2)}s`,
    `- 生成时间：${new Date().toISOString()}`,
    "",
  ];
  if (result.error) {
    lines.push("## 错误", "", "```", result.error, "```", "");
  }
  if (result.checks.length > 0) {
    lines.push("## 判据", "", "| 判据 | 结果 | 详情 |", "|---|---|---|");
    for (const check of result.checks) {
      const detail =
        check.detail === undefined
          ? ""
          : typeof check.detail === "string"
            ? check.detail
            : JSON.stringify(check.detail);
      lines.push(
        `| ${check.name} | ${check.ok ? "✅" : "❌"} | ${detail.replaceAll("|", "\\|").replaceAll("\n", " ")} |`,
      );
    }
    lines.push("");
  }
  if (result.data && Object.keys(result.data).length > 0) {
    lines.push("## 数据", "", "```json", JSON.stringify(result.data, null, 2), "```", "");
  }
  if (result.artifacts.length > 0) {
    lines.push(
      "## 产物",
      "",
      ...result.artifacts.map((path) => `- \`${relative(ROOT, path)}\``),
      "",
    );
  }
  return lines.join("\n");
}

export function writeSuiteReport(outDir, suite, result) {
  const text = renderSuiteReport(suite, result);
  writeFileSync(join(outDir, "REPORT.md"), text);
  return text;
}

export function writeSummary(outRoot, results) {
  const summary = {
    generated: new Date().toISOString(),
    total: results.length,
    passed: results.filter((item) => item.status === "passed").length,
    failed: results.filter((item) => item.status === "failed").length,
    skipped: results.filter((item) => item.status === "skipped").length,
    suites: results.map((item) => ({
      id: item.id,
      group: item.group,
      title: item.title,
      status: item.status,
      durationMs: item.durationMs,
      checks: item.checks?.length ?? 0,
      failedChecks: item.checks?.filter((check) => !check.ok).length ?? 0,
      error: item.error,
      skipReason: item.skipReason,
      outDir: item.outDir ? relative(ROOT, item.outDir) : undefined,
    })),
  };
  writeFileSync(join(outRoot, "summary.json"), JSON.stringify(summary, null, 2));
  const icon = { passed: "✅", failed: "❌", skipped: "⏭️" };
  const lines = [
    "# E2E 验收汇总",
    "",
    `- 生成时间：${summary.generated}`,
    `- 通过 ${summary.passed} · 失败 ${summary.failed} · 跳过 ${summary.skipped}`,
    "",
    "| 套件 | 分组 | 状态 | 耗时 | 判据 | 说明 |",
    "|---|---|---|---|---|---|",
    ...results.map((item) => {
      const failed = item.checks?.filter((check) => !check.ok) ?? [];
      const note =
        item.error ??
        item.skipReason ??
        (failed.length > 0
          ? failed.map((check) => check.name).join("；")
          : "");
      return `| ${item.title}（\`${item.id}\`） | ${item.group} | ${icon[item.status]} ${item.status} | ${
        (item.durationMs / 1000).toFixed(2)
      }s | ${item.checks ? `${item.checks.length - failed.length}/${item.checks.length}` : "—"} | ${String(
        note,
      )
        .replaceAll("|", "\\|")
        .replaceAll("\n", " ")} |`;
    }),
    "",
  ];
  writeFileSync(join(outRoot, "REPORT.md"), lines.join("\n"));
  return summary;
}
