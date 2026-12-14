#!/usr/bin/env node
/**
 * 存档验收：进入主页面 → 创建存档 → 读取存档 → BGM 播放。
 *
 *   node scripts/accept-save.mjs <jar> [秒数]
 *
 * 用「按键脚本」驱动：空格分隔的步骤，p=按下抬起、w=等待。
 * 例如 `w3000 p-5 p0 p0 w2000`。
 *
 * 判定依据来自诊断日志：
 *   rms  分类出现「新建存档」/「写入记录」→ 创建存档成功
 *   rms  分类出现「读取记录」（且存档已存在）→ 读取存档成功
 *   media 分类出现「开始播放 MIDI」→ BGM 播放
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Interpreter, Jar, Suite, createRuntime, diagnostics } from "../packages/j2me/src/index.ts";
import { DisplayHost, encodePng, installLcdui } from "../packages/midp/src/index.ts";

const jarPath = process.argv[2];
const seconds = Number(process.argv[3] ?? 20);
const steps = (process.argv[4] ?? "").split(/\s+/).filter(Boolean);
if (!jarPath || !existsSync(jarPath)) {
  console.error("用法：node scripts/accept-save.mjs <jar> [秒数] [按键脚本]");
  process.exit(1);
}

const outDir = join(process.cwd(), ".tmp", "accept");
mkdirSync(outDir, { recursive: true });
const stem = basename(jarPath).replace(/\.jar$/i, "");

/** 内存 RMS 存储：先跑一遍创建，再跑一遍验证读取。 */
function makeStorage() {
  const data = new Map();
  return {
    load: (name) => data.get(name),
    save: (name, value) => void data.set(name, value),
  };
}
const storage = makeStorage();

const played = [];
const output = {
  playPcm: () => played.push("pcm"),
  playTone: () => played.push("tone"),
  playMidi: (song) => played.push(`midi:${song.notes.length}/${Math.round(song.duration / 1000)}s`),
  stop: () => {},
};

async function run(label) {
  diagnostics.clear();
  const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320, storage, output);
  host.enableEventThread();
  installLcdui(runtime, host);
  for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
  runtime.loadSuite(suite);
  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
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
  interpreter.beginVirtual(midlet, "startApp", "()V");

  const press = (code) => {
    host.keyPressed(interpreter, code);
    host.keyReleased(interpreter, code);
    host.dispatchEvents(interpreter);
  };

  const deadline = Date.now() + seconds * 1000;
  let stepIndex = 0;
  let waitUntil = Date.now();
  let shot = false;
  while (Date.now() < deadline && !host.destroyed) {
    interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    host.render(interpreter);
    if (Date.now() >= waitUntil && stepIndex < steps.length) {
      const step = steps[stepIndex++];
      if (step.startsWith("w")) waitUntil = Date.now() + Number(step.slice(1));
      else if (step.startsWith("s")) {
        // 截图快照：s<名字>
        writeFileSync(join(outDir, `${stem}-${label}-${step.slice(1)}.png`), encodePng(240, 320, host.surface.pixels));
      }
      else if (step.startsWith("p")) press(Number(step.slice(1)));
    }
    if (!shot && Date.now() > deadline - 3000) {
      shot = true;
      writeFileSync(join(outDir, `${stem}-${label}.png`), encodePng(240, 320, host.surface.pixels));
    }
    await new Promise((r) => setTimeout(r, 1));
  }

  const events = diagnostics.snapshot().filter((e) => e.category === "rms" || e.category === "media");
  const colors = new Set();
  const px = host.surface.pixels;
  for (let i = 0; i < px.length; i += 4) colors.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
  return { label, destroyed: host.destroyed, colors: colors.size, events, playedCount: played.length };
}

// 第一遍：创建存档。
const first = await run("run1");
// 第二遍：同一份存储，验证读取。
const second = await run("run2");

function summarize(result) {
  const created = result.events.some((e) => /新建存档|写入记录/.test(e.message));
  const loaded = result.events.some((e) => /从存储加载存档/.test(e.message));
  const read = result.events.some((e) => /读取记录/.test(e.message));
  const bgm = result.events.some((e) => /开始播放 MIDI/.test(e.message));
  return { created, loaded, read, bgm };
}
const a = summarize(first);
const b = summarize(second);

console.log(`样本：${stem}`);
console.log(`  run1（创建）：destroyed=${first.destroyed} colors=${first.colors} 创建存档=${a.created} 读取记录=${a.read} BGM=${a.bgm}`);
console.log(`  run2（读取）：destroyed=${second.destroyed} colors=${second.colors} 从存储加载=${b.loaded} 读取记录=${b.read} BGM=${b.bgm}`);
const pass = a.created && a.read && b.loaded && b.read && (a.bgm || b.bgm);
console.log(`  结论：${pass ? "通过" : "未通过"}`);
process.exitCode = pass ? 0 : 1;
