#!/usr/bin/env node
/**
 * 目标验收：三个彩虹城堡能否进标题画面、能否按键进入游戏。
 *
 *   node scripts/e2e-enter-game.mjs <CDP 端口> <站点地址> <输出目录>
 *
 * 与 `e2e-games.mjs` 的区别：那个是「跑一遍留截图」，这个是
 * 「连续推进并把每一帧都存下来」，用来判断卡在哪一步——
 * 卡在标题、卡在菜单、还是已经进游戏。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const PORT = Number(process.argv[2] ?? 9400);
const BASE = process.argv[3] ?? "http://localhost:4175";
const OUT = resolve(process.argv[4] ?? ".tmp/acceptance/enter-game");
mkdirSync(OUT, { recursive: true });

const GAMES = [
  { id: "rbc1", label: "彩虹城堡1", jar: ".tmp/roms/彩虹城堡1-七彩宝石篇.jar" },
  { id: "rbc2", label: "彩虹城堡2", jar: ".tmp/roms/彩虹城堡2-魔界双星篇.jar" },
  { id: "rbc3", label: "彩虹城堡3", jar: ".tmp/roms/彩虹城堡3-命运的征程.jar" },
];

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((target) => target.type === "page");
if (!page) throw new Error(`端口 ${PORT} 上没有页面`);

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

/** 按下并松开一个虚拟键。 */
async function press(key, holdMs = 90) {
  await evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await delay(holdMs);
  await evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await delay(120);
}

async function screenshot(name) {
  const rect = await evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
  if (!rect) throw new Error("找不到 canvas");
  const shot = await send("Page.captureScreenshot", {
    format: "png",
    clip: { ...rect, scale: 2 },
  });
  const file = `${name}.png`;
  writeFileSync(resolve(OUT, file), Buffer.from(shot.data, "base64"));
  return file;
}

/** 画面指纹：用于判断两帧是否相同（粗粒度）。 */
async function fingerprint() {
  return evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    const frame = window.__j2meFrame?.snapshot?.();
    let data;
    if (frame) data = frame.pixels;
    else if (canvas) data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!data) return null;
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 16) {
      hash ^= data[i];
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  })()`);
}

async function loadJar(absolutePath) {
  const { root } = await send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: 'input[type="file"]',
  });
  if (!nodeId) throw new Error("页面上没有 file input");
  await send("DOM.setFileInputFiles", { files: [absolutePath], nodeId });
}

await send("Page.enable");
await send("DOM.enable");
await send("Runtime.enable");

const report = [];
for (const game of GAMES) {
  const entry = { id: game.id, label: game.label, frames: [], stuckAt: null, inGame: false };
  try {
    await send("Page.navigate", { url: BASE });
    await delay(1800);
    await loadJar(resolve(game.jar));
    await delay(2500);

    // 第一帧：标题。
    entry.frames.push({ step: "title", shot: await screenshot(`${game.id}-00-title`) });
    let previous = await fingerprint();

    // 连续确认键推进。片头 logo 有定时动画，「两帧相同」不等于卡死，
    // 因此不早停：走满 12 步，把每帧都留证，最后由人看尾帧判断在哪。
    let unchangedRun = 0;
    for (let index = 1; index <= 22; index += 1) {
      await press("-5", 120);
      await delay(1500);
      const hash = await fingerprint();
      const changed = hash !== previous;
      previous = hash;
      unchangedRun = changed ? 0 : unchangedRun + 1;
      entry.frames.push({
        step: `confirm-${index}`,
        shot: await screenshot(`${game.id}-${String(index).padStart(2, "0")}-confirm`),
        changed,
      });
      // 连续 4 帧完全不变，才认为真的停住了。
      if (unchangedRun >= 4) {
        entry.stuckAt = index;
        break;
      }
    }

    entry.inGame = entry.stuckAt === null;
    entry.diagnostics = await evaluate(`(() => {
      const diag = window.__j2meDiag;
      if (!diag) return null;
      const errors = diag.snapshot().filter((e) => e.level === "error");
      return { errors: errors.length, lastError: errors.at(-1)?.message ?? null };
    })()`);
  } catch (error) {
    entry.failure = error instanceof Error ? error.message : String(error);
  }
  report.push(entry);
  console.log(
    `${entry.label}: 帧 ${entry.frames.length}，${entry.stuckAt === null ? "持续有变化" : `第 ${entry.stuckAt} 次确认后画面不再变化`}` +
      `${entry.failure ? `，失败：${entry.failure}` : ""}`,
  );
}

writeFileSync(resolve(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(`产物在 ${OUT}`);
ws.close();
