#!/usr/bin/env node
/**
 * 在「主菜单」状态上逐个试探键码，找出哪个键能让游戏前进。
 *
 *   node scripts/e2e-probe-keys.mjs <CDP 端口> <站点地址> <jar> <过片头按几次>
 *
 * 目的是把「按了没反应」拆成两种：键码没送到 / 送到了但游戏逻辑没动作。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const PORT = Number(process.argv[2] ?? 9400);
const BASE = process.argv[3] ?? "http://localhost:4175";
const JAR = process.argv[4] ?? ".tmp/roms/彩虹城堡2-魔界双星篇.jar";
const SPLASH_STEPS = Number(process.argv[5] ?? 12);
const OUT = resolve(".tmp/acceptance/probe-keys");
mkdirSync(OUT, { recursive: true });

/** 候选键码：虚拟游戏键与真机原始键码都试。 */
const CANDIDATES = [
  { key: "-5", label: "FIRE(-5)" },
  { key: "-6", label: "SOFT_LEFT(-6)" },
  { key: "-7", label: "SOFT_RIGHT(-7)" },
  { key: "53", label: "ASCII '5'(53)" },
  { key: "13", label: "ENTER(13)" },
  { key: "32", label: "SPACE(32)" },
  { key: "10", label: "LF(10)" },
];

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((target) => target.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolveOpen) => ws.addEventListener("open", resolveOpen, { once: true }));

let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  const resolvePending = pending.get(message.id);
  if (!resolvePending) return;
  pending.delete(message.id);
  resolvePending(message);
});
const send = (method, params = {}) =>
  new Promise((resolveSend, reject) => {
    const id = nextId++;
    pending.set(id, (message) => {
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolveSend(message.result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "求值失败");
  return result.result?.value;
};

async function press(key, holdMs = 140) {
  await evaluate(`(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`);
  await delay(holdMs);
  await evaluate(`(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`);
  await delay(150);
}

async function shot(name) {
  const rect = await evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
  const { data } = await send("Page.captureScreenshot", { format: "png", clip: { ...rect, scale: 2 } });
  writeFileSync(resolve(OUT, `${name}.png`), Buffer.from(data, "base64"));
}

/**
 * 截取当前画面的一份像素副本，存在页面里供后续比对。
 *
 * 用「差异像素比例」而不是哈希：星空/高亮之类的动画每帧都变，
 * 哈希永远不相等；而真正换界面会改掉绝大部分像素。
 */
async function snapshot(name) {
  return evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    const frame = window.__j2meFrame?.snapshot?.();
    const data = frame
      ? frame.pixels
      : canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data.slice();
    if (!data) return 0;
    window.__probeFrames = window.__probeFrames ?? {};
    window.__probeFrames[${JSON.stringify(name)}] = data;
    return frame ? frame.width * frame.height : canvas.width * canvas.height;
  })()`);
}

/** 与基准帧的差异像素比例（0..1）。 */
async function diffRatio(base, target) {
  return evaluate(`(() => {
    const a = window.__probeFrames[${JSON.stringify(base)}];
    const b = window.__probeFrames[${JSON.stringify(target)}];
    if (!a || !b) return -1;
    let changed = 0;
    const total = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed += 1;
    }
    return changed / total;
  })()`);
}

/** 读一次 Canvas 收到的按键记录（游戏自己的 keyPressed 是否被调用）。 */
async function keyLog() {
  return evaluate("window.__keyLog ? window.__keyLog.slice(-12) : null");
}

async function loadJar(absolutePath) {
  const { root } = await send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' });
  if (!nodeId) throw new Error("页面上没有 file input");
  await send("DOM.setFileInputFiles", { files: [absolutePath], nodeId });
}

await send("Page.enable");
await send("DOM.enable");
await send("Runtime.enable");

console.log(`装载 ${JAR}`);
await send("Page.navigate", { url: BASE });
await delay(1800);
await loadJar(resolve(JAR));
await delay(2500);

// 过片头：一路确认到主菜单。
for (let index = 0; index < SPLASH_STEPS; index += 1) {
  await press("-5");
  await delay(1200);
}
await shot("00-menu-before");
await snapshot("menu");
// 空转一次，用来量化「动画本身会改多少像素」，作为基线。
await delay(1200);
await snapshot("idle");
const idleRatio = await diffRatio("menu", "idle");
console.log(`到达主菜单；空转 1.2s 的像素差异基线 = ${(idleRatio * 100).toFixed(2)}%`);

for (const candidate of CANDIDATES) {
  await press(candidate.key);
  await delay(1200);
  await snapshot("after");
  const ratio = await diffRatio("menu", "after");
  const entered = ratio > Math.max(0.2, idleRatio * 5);
  console.log(
    `${candidate.label.padEnd(18)} → 差异 ${(ratio * 100).toFixed(2)}%  ${entered ? "★ 界面明显变化（可能已进入游戏）" : "（仅动画级变化）"}`,
  );
  await shot(`probe-${candidate.label.replace(/[^\w-]/g, "_")}`);
  if (entered) {
    console.log("   ↑ 这个键让界面整体切换，停止试探");
    break;
  }
}

const log = await keyLog();
console.log(`按键记录（若页面暴露）：${JSON.stringify(log)}`);
ws.close();
