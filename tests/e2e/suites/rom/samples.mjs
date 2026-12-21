import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diagnostics } from "../../../../packages/j2me/src/index.ts";
import { encodePng } from "../../../../packages/midp/src/index.ts";
import { delay } from "../../lib/util.mjs";
import { HeadlessMidlet } from "../../lib/vmHarness.mjs";
import { STORE_SAMPLES, ensureSampleJar, missingSampleRoms } from "../../lib/roms.mjs";

const FAILURE_PATTERNS = [
  /找不到类/,
  /找不到原生方法/,
  /找不到虚方法/,
  /不是字符串句柄/,
  /执行步数超限/,
  /没有可执行帧/,
];

function fatalDiagnostics() {
  return diagnostics
    .snapshot()
    .filter((entry) => entry.level === "error" || entry.category === "thread")
    .filter((entry) => {
      const text = `${entry.message} ${JSON.stringify(entry.data ?? {})}`;
      return FAILURE_PATTERNS.some((pattern) => pattern.test(text));
    });
}

async function runSample(sample, ctx, seconds) {
  const path = await ensureSampleJar(sample, { allowDownload: ctx.downloadSamples });
  const report = {
    name: sample.name,
    uid: sample.uid,
    jar: sample.name,
    ok: false,
    instructions: 0,
    frames: 0,
    colors: 0,
    threads: [],
    failures: [],
  };
  diagnostics.clear();

  let session;
  try {
    session = new HeadlessMidlet({
      jarPath: path,
      midletIndex: 0,
      width: 240,
      height: 320,
      silentOutput: true,
    });
  } catch (error) {
    report.failures.push(`解析 JAR 失败：${error instanceof Error ? error.message : String(error)}`);
    return report;
  }
  if (session.suite.midlets.length === 0) {
    report.failures.push("清单里没有 MIDlet");
    return report;
  }

  try {
    session.start();
  } catch (error) {
    report.failures.push(`启动失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      session.interpreter.runSlice(20000);
      session.pumpEvents();
      session.render();
      report.frames += 1;
    } catch (error) {
      report.failures.push(`运行失败：${error instanceof Error ? error.message : String(error)}`);
      break;
    }
    await delay(1);
  }

  for (const code of [-5, -6, -5, -7]) {
    try {
      session.host.keyPressed(session.interpreter, code);
      session.pumpEvents();
      session.host.keyReleased(session.interpreter, code);
      session.pumpEvents();
      session.interpreter.runSlice(20000);
      session.pumpEvents();
      session.render();
      const until = Date.now() + 180;
      while (Date.now() < until) {
        session.interpreter.runSlice(20000);
        session.pumpEvents();
        if (session.host.repaintRequested) session.render();
        await delay(1);
      }
    } catch (error) {
      report.failures.push(`按键失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  report.instructions = session.interpreter.totalInstructions;

  const colors = new Set();
  const pixels = session.host.surface.pixels;
  for (let index = 0; index < pixels.length; index += 4) {
    colors.add(
      (pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2],
    );
  }
  report.colors = colors.size;
  report.threads = session.describeThreads();
  report.failures.push(
    ...fatalDiagnostics().map(
      (entry) => `${entry.category}: ${entry.message} ${JSON.stringify(entry.data ?? {})}`,
    ),
  );
  if (report.instructions < 1000) report.failures.push("几乎没执行字节码");
  if (report.colors <= 1) report.failures.push("画面只有一种颜色");

  const screenshot = join(ctx.outDir, `${sample.name}.png`);
  writeFileSync(screenshot, encodePng(240, 320, pixels));
  ctx.artifact(screenshot);
  report.ok = report.failures.length === 0;
  return report;
}

export default {
  id: "samples",
  group: "rom",
  title: "应用商店样本通用冒烟",
  timeoutMs: 600_000,
  requires: { web: false, chrome: false, roms: [], downloadable: true },
  missingRoms(options) {
    return options.downloadSamples ? [] : missingSampleRoms();
  },
  async run(ctx) {
    const seconds = Number(ctx.options.seconds) || 6;
    const only = ctx.options.sampleOnly;
    mkdirSync(ctx.outDir, { recursive: true });
    const results = [];
    for (const sample of STORE_SAMPLES) {
      if (only && !sample.name.includes(only) && !sample.uid.includes(only)) continue;
      console.log(`   ▶ ${sample.name}`);
      const result = await runSample(sample, ctx, seconds);
      results.push(result);
      ctx.check(
        `${sample.name}`,
        result.ok,
        result.ok
          ? `${result.instructions.toLocaleString("en-US")} 步 · ${result.frames} 帧 · ${result.colors} 色`
          : result.failures.join("；"),
      );
      for (const thread of result.threads) ctx.verbose(`     · ${thread}`);
    }
    ctx.check("匹配到商店样本", results.length > 0, `共 ${results.length} 个`);
    const failed = results.filter((result) => !result.ok);
    return {
      data: {
        passed: results.length - failed.length,
        total: results.length,
        results: results.map((result) => ({
          name: result.name,
          ok: result.ok,
          instructions: result.instructions,
          frames: result.frames,
          colors: result.colors,
          failures: result.failures,
        })),
      },
    };
  },
};
