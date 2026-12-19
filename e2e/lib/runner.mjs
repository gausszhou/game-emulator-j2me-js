import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openBrowserPage } from "./chrome.mjs";
import { createRecorder, prepareOutDir, writeSummary, writeSuiteReport } from "./report.mjs";
import { missingRoms } from "./roms.mjs";
import { ROOT } from "./util.mjs";
import { buildWeb, startWebServer } from "./webServer.mjs";

const DEFAULT_TIMEOUT_MS = 180_000;

async function runCleanups(cleanups) {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {
      /* 清理失败不覆盖主失败 */
    }
  }
}

export async function runSuites(suites, options) {
  const outRoot = join(ROOT, ".tmp", "e2e");
  mkdirSync(outRoot, { recursive: true });
  const results = [];
  let sharedWebServer = null;
  let webPromise = null;

  const ensureWeb = async () => {
    if (!webPromise) {
      webPromise = (async () => {
        if (!options.skipBuild) {
          console.log("构建 Web 产物…");
          await buildWeb({ root: ROOT });
        }
        sharedWebServer = await startWebServer({ root: ROOT });
        return sharedWebServer;
      })();
    }
    return webPromise;
  };

  try {
    for (const suite of suites) {
      const outDir = join(outRoot, suite.id);
      const started = Date.now();
      const missing =
        typeof suite.missingRoms === "function"
          ? suite.missingRoms(options)
          : missingRoms(suite.requires?.roms ?? []);

      if (missing.length > 0) {
        const reason = `缺少 ROM：${missing.join("、")}`;
        if (!options.strict) {
          console.log(`⏭️  ${suite.id}：${reason}`);
          results.push({
            id: suite.id,
            group: suite.group,
            title: suite.title,
            status: "skipped",
            durationMs: 0,
            skipReason: reason,
            checks: [],
            artifacts: [],
            outDir: undefined,
          });
          continue;
        }
        const recorder = createRecorder();
        recorder.check("ROM 预检", false, reason);
        const result = {
          ok: false,
          error: reason,
          durationMs: Date.now() - started,
          checks: recorder.checks,
          artifacts: [],
          data: {},
        };
        prepareOutDir(outDir);
        writeSuiteReport(outDir, suite, result);
        results.push({
          ...suite,
          status: "failed",
          ...result,
          outDir,
        });
        console.log(`❌ ${suite.id}：${reason}`);
        continue;
      }

      console.log(`▶️  ${suite.id}（${suite.title}）`);
      prepareOutDir(outDir);
      const cleanups = [];
      const recorder = createRecorder({
        onCheck(item) {
          if (!item.ok || options.verbose) {
            const detail =
              item.detail === undefined
                ? ""
                : `：${typeof item.detail === "string" ? item.detail : JSON.stringify(item.detail)}`;
            console.log(`   ${item.ok ? "✅" : "❌"} ${item.name}${detail}`);
          }
        },
      });
      const ctx = {
        root: ROOT,
        outDir,
        options,
        strict: options.strict,
        downloadSamples: options.downloadSamples,
        check: (name, ok, detail) => recorder.check(name, ok, detail),
        artifact: (path) => recorder.artifact(path),
        log: (...args) => console.log(...args),
        verbose: (...args) => {
          if (options.verbose) console.log(...args);
        },
        onCleanup: (cleanup) => cleanups.push(cleanup),
        ensureWeb,
        async launchBrowser(browserOptions = {}) {
          const opened = await openBrowserPage(browserOptions);
          ctx.onCleanup(() => opened.close());
          return opened;
        },
      };

      let error;
      let data = {};
      let returnedArtifacts = [];
      let timeoutHandle;
      try {
        const returned = await Promise.race([
          Promise.resolve().then(() => suite.run(ctx)),
          new Promise((_, reject) => {
            timeoutHandle = setTimeout(
              () =>
                reject(
                  new Error(
                    `套件超时（${((suite.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000).toFixed(0)}s）`,
                  ),
                ),
              suite.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            );
          }),
        ]);
        if (returned?.data) data = returned.data;
        if (returned?.artifacts) returnedArtifacts = returned.artifacts;
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
        console.error(`   ❌ ${error}`);
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        await runCleanups(cleanups);
      }

      const failed = recorder.failed;
      const result = {
        ok: !error && failed.length === 0,
        error,
        durationMs: Date.now() - started,
        checks: recorder.checks,
        artifacts: [...recorder.artifacts, ...returnedArtifacts],
        data,
      };
      writeSuiteReport(outDir, suite, result);
      results.push({
        id: suite.id,
        group: suite.group,
        title: suite.title,
        status: result.ok ? "passed" : "failed",
        ...result,
        outDir,
      });
      console.log(
        `${result.ok ? "✅" : "❌"} ${suite.id}：${(result.durationMs / 1000).toFixed(2)}s`,
      );
    }
  } finally {
    if (sharedWebServer) await sharedWebServer.close();
  }

  const summary = writeSummary(outRoot, results);
  console.log(
    `\nE2E 汇总：通过 ${summary.passed} · 失败 ${summary.failed} · 跳过 ${summary.skipped}（${(
      results.reduce((sum, item) => sum + item.durationMs, 0) / 1000
    ).toFixed(2)}s）`,
  );
  console.log(`产物：${join(".tmp", "e2e", "REPORT.md")}`);
  return { summary, results };
}
