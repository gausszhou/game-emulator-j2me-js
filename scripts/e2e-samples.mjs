#!/usr/bin/env node
/**
 * 应用商店样本与预装经典 JBenchmark 的通用端到端冒烟。
 *
 *   node scripts/e2e-samples.mjs [--seconds 6] [--only 关键字] [--json]
 *
 * 设计目标是「谁坏了都能说清楚」，不针对任何一款游戏：
 * 1. 从 samples.json 读取完整商店目录（与浏览器商店同一份清单）；
 * 2. 从预装清单读取随站点分发的 JBenchmark 系列，同样纳入验收；
 * 3. 缺商店样本时按 URL 下载到 .tmp/roms（商业 ROM 不进仓库）；
 * 4. 每个样本在 Node 里跑固定时长，推进线程、分发输入、渲染；
 * 5. 只要出现未捕获异常、缺类/缺原生方法、启动失败或完全没出帧，就判失败。
 *
 * Node 没有 CJK TextPainter，截图只用于判断「有没有画出东西」，不比较像素。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Interpreter,
  Jar,
  Suite,
  createRuntime,
  diagnostics,
} from "../packages/j2me/src/index.ts";
import { DisplayHost, encodePng, installLcdui } from "../packages/midp/src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROM_DIR = join(ROOT, ".tmp", "roms");
const OUT_DIR = join(ROOT, ".tmp", "e2e-samples");
const STORE_SAMPLES = JSON.parse(
  readFileSync(join(ROOT, "apps/web/public/samples.json"), "utf8"),
).games;
const PREINSTALLED_MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "apps/web/public/preinstalled.json"), "utf8"),
);
const PREINSTALLED_SAMPLES = Array.isArray(PREINSTALLED_MANIFEST.jars)
  ? PREINSTALLED_MANIFEST.jars
      .filter((entry) => entry && typeof entry.name === "string" && typeof entry.url === "string")
      .map((entry) => ({
        name: entry.name,
        url: entry.url,
        uid: `preinstalled:${entry.name}`,
        jarPath: join(ROOT, "apps/web/public", entry.url),
      }))
  : [];
const SAMPLES = [...STORE_SAMPLES, ...PREINSTALLED_SAMPLES];

const args = process.argv.slice(2);
const seconds = Number(args[args.indexOf("--seconds") + 1]) || 6;
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const asJson = args.includes("--json");

mkdirSync(ROM_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

function localPath(name) {
  return join(ROM_DIR, `${name}.jar`);
}

async function ensureJar(sample) {
  if (sample.jarPath && existsSync(sample.jarPath)) return sample.jarPath;
  const path = localPath(sample.name);
  if (existsSync(path)) return path;
  const response = await fetch(encodeURI(sample.url));
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("下载到空文件");
  writeFileSync(path, bytes);
  return path;
}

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

async function runSample(sample) {
  const path = await ensureJar(sample);
  const report = {
    name: sample.name,
    uid: sample.uid,
    jar: basename(path),
    ok: false,
    instructions: 0,
    frames: 0,
    colors: 0,
    threads: [],
    failures: [],
    screenshot: undefined,
  };
  diagnostics.clear();

  let suite;
  try {
    suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(path))));
  } catch (error) {
    report.failures.push(`解析 JAR 失败：${error instanceof Error ? error.message : String(error)}`);
    return report;
  }
  if (suite.midlets.length === 0) {
    report.failures.push("清单里没有 MIDlet");
    return report;
  }

  const runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  host.enableEventThread();
  installLcdui(runtime, host);
  for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
  runtime.loadSuite(suite);
  runtime.setOutputHandler(() => undefined);

  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  let inPump = false;
  host.onServiceRepaints = () => {
    if (inPump) return;
    inPump = true;
    try {
      host.dispatchEvents(interpreter);
      if (host.repaintRequested) host.render(interpreter);
    } finally {
      inPump = false;
    }
  };

  try {
    const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
    interpreter.beginVirtual(midlet, "startApp", "()V");
  } catch (error) {
    report.failures.push(`启动失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      interpreter.runSlice(20000);
      host.dispatchEvents(interpreter);
      host.render(interpreter);
      report.frames += 1;
    } catch (error) {
      report.failures.push(`运行失败：${error instanceof Error ? error.message : String(error)}`);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }

  // 模拟通用操作：FIRE、左软键打开 Command 菜单、FIRE 确认首项、右软键。
  // 高等级 UI（如带 Start 菜单的 Form）和 Canvas 游戏都靠这条路径进入内容页；
  // 每次按键后给几拍预算，让命令触发的 Thread/Canvas 有机会真正跑起来。
  for (const code of [-5, -6, -5, -7]) {
    try {
      host.keyPressed(interpreter, code);
      host.dispatchEvents(interpreter);
      host.keyReleased(interpreter, code);
      host.dispatchEvents(interpreter);
      interpreter.runSlice(20000);
      host.dispatchEvents(interpreter);
      host.render(interpreter);
      const until = Date.now() + 180;
      while (Date.now() < until) {
        interpreter.runSlice(20000);
        host.dispatchEvents(interpreter);
        if (host.repaintRequested) host.render(interpreter);
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    } catch (error) {
      report.failures.push(`按键失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  report.instructions = interpreter.totalInstructions;

  const colors = new Set();
  for (let i = 0; i < host.surface.pixels.length; i += 4) {
    colors.add(
      (host.surface.pixels[i] << 16) |
        (host.surface.pixels[i + 1] << 8) |
        host.surface.pixels[i + 2],
    );
  }
  report.colors = colors.size;
  report.threads = interpreter.describeThreads();
  report.failures.push(
    ...fatalDiagnostics().map((entry) => `${entry.category}: ${entry.message} ${JSON.stringify(entry.data ?? {})}`),
  );
  if (report.instructions < 1000) report.failures.push("几乎没执行字节码");
  if (report.colors <= 1) report.failures.push("画面只有一种颜色");

  const screenshot = join(OUT_DIR, `${sample.name}.png`);
  writeFileSync(screenshot, encodePng(240, 320, host.surface.pixels));
  report.screenshot = screenshot.replace(`${ROOT}/`, "");
  report.ok = report.failures.length === 0;
  return report;
}

const results = [];
for (const sample of SAMPLES) {
  if (only && !sample.name.includes(only) && !sample.uid.includes(only)) continue;
  const result = await runSample(sample);
  results.push(result);
  if (!asJson) {
    const mark = result.ok ? "✅" : "❌";
    console.log(
      `${mark} ${sample.name}  ${result.instructions.toLocaleString("en-US")} 步 · ` +
        `${result.frames} 帧 · ${result.colors} 色`,
    );
    for (const failure of result.failures) console.log(`   - ${failure}`);
    for (const thread of result.threads) console.log(`   · ${thread}`);
  }
}

if (asJson) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  console.log(`截图目录：${OUT_DIR.replace(`${ROOT}/`, "")}`);
}
process.exitCode = results.every((result) => result.ok) ? 0 : 1;
