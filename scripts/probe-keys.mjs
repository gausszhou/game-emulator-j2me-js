#!/usr/bin/env node
/**
 * 按键探测：对同一个 JAR 逐个试按键，报告每种按键是否改变了画面或触发了存档操作。
 *
 *   node scripts/probe-keys.mjs <jar> [前置脚本]
 *
 * 前置脚本先跑到菜单（例如 `w4000 p-5`），随后依次试 -1/-2/-3/-4/-5/-6/-7 与
 * 数字键，看哪一种会让画布变化或产生 RMS 写入。
 */
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { Interpreter, Jar, Suite, createRuntime, diagnostics } from "../packages/j2me/src/index.ts";
import { DisplayHost, installLcdui } from "../packages/midp/src/index.ts";

const jarPath = process.argv[2];
const prelude = (process.argv[3] ?? "").split(/\s+/).filter(Boolean);
if (!jarPath || !existsSync(jarPath)) {
  console.error("用法：node scripts/probe-keys.mjs <jar> [前置脚本]");
  process.exit(1);
}

const data = new Map();
const storage = { load: (n) => data.get(n), save: (n, v) => void data.set(n, v) };
const output = { playPcm: () => {}, playTone: () => {}, playMidi: () => {}, stop: () => {} };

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

const hash = () => {
  let value = 0;
  const px = host.surface.pixels;
  for (let i = 0; i < px.length; i += 17) value = (value * 31 + px[i]) >>> 0;
  return value;
};
const runFor = async (ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !host.destroyed) {
    interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    host.render(interpreter);
    await new Promise((r) => setTimeout(r, 1));
  }
};
const press = (code) => {
  host.keyPressed(interpreter, code);
  host.keyReleased(interpreter, code);
  host.dispatchEvents(interpreter);
};

// 前置：到菜单
let stepIndex = 0;
let waitUntil = Date.now();
const preludeEnd = Date.now() + 8000;
while (Date.now() < preludeEnd && stepIndex < prelude.length) {
  await runFor(50);
  if (Date.now() < waitUntil) continue;
  const step = prelude[stepIndex++];
  if (step.startsWith("w")) waitUntil = Date.now() + Number(step.slice(1));
  else if (step.startsWith("p")) press(Number(step.slice(1)));
}

console.log(`样本：${basename(jarPath)}`);
const keys = [-1, -2, -3, -4, -5, -6, -7];
for (const code of keys) {
  const before = hash();
  const writesBefore = diagnostics.snapshotOf("rms").filter((e) => /写入记录/.test(e.message)).length;
  const storesBefore = diagnostics.snapshotOf("rms").filter((e) => /新建存档/.test(e.message)).length;
  press(code);
  await runFor(1200);
  const after = hash();
  const writesAfter = diagnostics.snapshotOf("rms").filter((e) => /写入记录/.test(e.message)).length;
  const storesAfter = diagnostics.snapshotOf("rms").filter((e) => /新建存档/.test(e.message)).length;
  const changed = before !== after ? "画面变化" : "无变化";
  const saved = writesAfter > writesBefore ? `写记录+${writesAfter - writesBefore}` : "";
  const created = storesAfter > storesBefore ? `新建存档+${storesAfter - storesBefore}` : "";
  console.log(`  key ${String(code).padStart(3)}  ${changed} ${saved} ${created}`.trimEnd());
}
