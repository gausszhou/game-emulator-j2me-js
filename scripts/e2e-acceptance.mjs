#!/usr/bin/env node
/**
 * 端到端验收：在 Node 里跑真实 JAR，模拟用户操作，导出分阶段截图与验收报告。
 *
 *   node scripts/e2e-acceptance.mjs [jar 路径]
 *
 * 默认跑 .tmp/roms/仙剑奇侠传.jar。产物写到 .tmp/e2e/：
 *   - 01-title.png / 02-menu.png / 03-loading.png / 04-gameplay.png
 *   - report.md：验收报告（各阶段耗时、颜色数、线程状态）
 *
 * 按键序列按反编译得到的真实状态机：
 *   标题页（pal/b.a(Image,Image)，for==8，任意键退出）
 *     → 主菜单（pal/b.a(String[],Image,Image)，for==3，左右选择、左软键退出）
 *       → 装载地图 → 剧情场景（pal/d.run() 主循环）
 *
 * 注意：Node 环境没有 TextPainter，中文会渲染成 `?`；浏览器宿主装了
 * Canvas2D 渲染器，中文正常。截图仅用于验证渲染流程是否走通。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Interpreter, Jar, Runtime, Suite } from "../packages/j2me/src/index.ts";
import { DisplayHost, encodePng, installLcdui } from "../packages/midp/src/index.ts";

const jarPath = process.argv[2] ?? join(process.cwd(), ".tmp", "roms", "仙剑奇侠传.jar");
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

/** 与 apps/web 一致：serviceRepaints 作为让出点。 */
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

let instructions = 0;
const runFor = async (ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    instructions += interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    host.render(interpreter);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};
const press = (code) => {
  host.keyPressed(interpreter, code);
  host.keyReleased(interpreter, code);
  host.dispatchEvents(interpreter);
};
const colorsOf = () => {
  const pixels = host.surface.pixels;
  const set = new Set();
  for (let index = 0; index < pixels.length; index += 4) {
    set.add(((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]) >>> 0);
  }
  return set.size;
};

const stages = [];
const capture = (name, label) => {
  const file = `${name}.png`;
  writeFileSync(join(outputDir, file), encodePng(240, 320, host.surface.pixels));
  stages.push({ label, file, colors: colorsOf(), at: Date.now() - started });
};

const started = Date.now();
await runFor(3500);
capture("01-title", "标题页");
press(-5);
await runFor(1200);
capture("02-menu", "主菜单");
// 主菜单是 for==3 的循环：确认被 if (for == 3) 显式跳过，左软键才是退出键。
press(-6);
await runFor(2000);
capture("03-loading", "装载地图");
for (let index = 0; index < 8; index += 1) {
  press(-5);
  await runFor(1200);
}
capture("04-gameplay", "剧情场景");

const report = [
  `# 仙剑奇侠传 端到端验收报告`,
  ``,
  `- 样本：\`${jarPath.replace(process.cwd() + "/", "")}\``,
  `- MIDlet：${suite.midlets[0]?.className ?? "?"}（${suite.midlets[0]?.name ?? ""}）`,
  `- 总耗时：${((Date.now() - started) / 1000).toFixed(1)}s`,
  `- 执行指令数：${instructions.toLocaleString("en-US")}`,
  `- serviceRepaints 次数：${pumpCount.toLocaleString("en-US")}`,
  `- 结局：正常退出验收流程（无未捕获异常）`,
  ``,
  `## 阶段`,
  ``,
  `| 时间 | 阶段 | 截图 | 颜色数 |`,
  `| --- | --- | --- | --- |`,
  ...stages.map((stage) => `| ${stage.at}ms | ${stage.label} | ${stage.file} | ${stage.colors} |`),
  ``,
  `## 线程状态`,
  ``,
  "```",
  ...interpreter.describeThreads(),
  "```",
  ``,
  `> Node 环境没有安装 TextPainter，中文会渲染成 \`?\`；浏览器宿主装了 Canvas2D`,
  `> 渲染器，中文正常显示（见 docs/screenshots/xianjian-gameplay.png）。`,
  ``,
];

writeFileSync(join(outputDir, "report.md"), report.join("\n"));
console.log(report.join("\n"));
