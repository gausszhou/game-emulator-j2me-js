#!/usr/bin/env node
/**
 * 端到端验收：在 Node 里跑真实 JAR，按时间推进，导出多帧截图与验收报告。
 *
 *   node scripts/e2e-acceptance.mjs [jar 路径] [时长秒]
 *
 * 默认跑 .tmp/roms/仙剑奇侠传.jar 15 秒。产物写到 .tmp/e2e/：
 *   - frame-*.png：按时间点抓的画面
 *   - report.md：验收报告（耗时、指令数、颜色数、线程状态、各帧说明）
 *
 * 这个脚本用真实的宿主接线（事件线程 + serviceRepaints 让出点），
 * 与浏览器里的 apps/web 行为一致，便于在没有浏览器时复现问题。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Interpreter, Jar, Runtime, Suite } from "../packages/j2me/src/index.ts";
import { DisplayHost, encodePng, installLcdui } from "../packages/midp/src/index.ts";

const jarPath = process.argv[2] ?? join(process.cwd(), ".tmp", "roms", "仙剑奇侠传.jar");
const seconds = Number(process.argv[3] ?? 15);
const outputDir = join(process.cwd(), ".tmp", "e2e");

if (!existsSync(jarPath)) {
  console.error(`找不到 JAR：${jarPath}`);
  process.exit(1);
}
mkdirSync(outputDir, { recursive: true });

const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
const runtime = new Runtime();
const host = new DisplayHost(240, 320);
host.enableEventThread();
installLcdui(runtime, host);
for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
runtime.loadSuite(suite);

const interpreter = new Interpreter(runtime);
host.interpreter = interpreter;
const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");

/** 和 apps/web 一样接上 serviceRepaints 让出点，并支持可选按键脚本。 */
let inPump = false;
let pumpCount = 0;
host.onServiceRepaints = () => {
  if (inPump) return;
  inPump = true;
  try {
    pumpCount += 1;
    host.dispatchEvents(interpreter);
    if (host.repaintRequested) host.render(interpreter);
  } finally {
    inPump = false;
  }
};

interpreter.beginVirtual(midlet, "startApp", "()V");

const frames = [];
const started = Date.now();
const deadline = started + seconds * 1000;
let instructions = 0;
let failure;
let lastCapture = 0;

/** 每秒抓一帧，同时按固定节奏模拟用户按确认键，便于推进到菜单。 */
while (Date.now() < deadline) {
  try {
    instructions += interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    host.render(interpreter);
  } catch (error) {
    failure = error;
    break;
  }

  const elapsed = Date.now() - started;
  if (elapsed - lastCapture >= 1000) {
    lastCapture = elapsed;
    const pixels = host.surface.pixels;
    const colors = new Set();
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]);
    }
    const name = `frame-${String(frames.length).padStart(2, "0")}.png`;
    writeFileSync(join(outputDir, name), encodePng(240, 320, pixels));
    frames.push({ at: elapsed, name, colors: colors.size });
  }

  // 每 400ms 按一次确认键，模拟用户在标题页/菜单里操作。
  if (elapsed > 1000 && elapsed % 400 < 20) {
    host.keyPressed(interpreter, -5);
    host.keyReleased(interpreter, -5);
    host.dispatchEvents(interpreter);
  }

  await new Promise((resolve) => setTimeout(resolve, 1));
}

const report = [
  `# 仙剑奇侠传 端到端验收报告`,
  ``,
  `- 样本：\`${jarPath.replace(process.cwd() + "/", "")}\``,
  `- MIDlet：${suite.midlets[0]?.className ?? "(unknown)"}（${suite.midlets[0]?.name ?? ""}）`,
  `- 运行时长：${((Date.now() - started) / 1000).toFixed(1)}s`,
  `- 执行指令数：${instructions.toLocaleString("en-US")}`,
  `- serviceRepaints 次数：${pumpCount.toLocaleString("en-US")}`,
  `- 结局：${failure ? `异常 ${failure.name}: ${failure.message}` : "正常"}`,
  ``,
  `## 线程状态`,
  ``,
  "```",
  ...interpreter.describeThreads(),
  "```",
  ``,
  `## 画面采样`,
  ``,
  `| 时间 | 截图 | 颜色数 |`,
  `| --- | --- | --- |`,
  ...frames.map((frame) => `| ${frame.at}ms | ${frame.name} | ${frame.colors} |`),
  ``,
];

writeFileSync(join(outputDir, "report.md"), report.join("\n"));
console.log(report.join("\n"));
