#!/usr/bin/env node
/**
 * 四款游戏的浏览器端到端验收。
 *
 *   node scripts/e2e-games.mjs <调试端口> <站点地址> <输出目录>
 *
 * 例：
 *   node scripts/e2e-games.mjs 9224 http://localhost:4174 .tmp/e2e-games
 *
 * 为什么必须在浏览器里跑：Node 侧没有 CJK 字体，中文会被绘制成 `?`，
 * 截图无法作为验收证据；浏览器装了 TextPainter 才看得到真实界面。
 *
 * 每个游戏做三件事：
 *   1. 通过隐藏的 file input 装载 JAR；
 *   2. 按脚本等待/按键，推进到主页面；
 *   3. 把 canvas 区域截图（2× 放大），并抓一次诊断快照。
 *
 * 产物：<out>/<游戏>-<阶段>.png 与 <out>/report.json。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const PORT = Number(process.argv[2] ?? 9224);
const BASE = process.argv[3] ?? "http://localhost:4174";
const OUT = resolve(process.argv[4] ?? ".tmp/acceptance/e2e-games");
mkdirSync(OUT, { recursive: true });

/** 每个游戏：装载后等待多久、按什么键、在哪些阶段截图。 */
const GAMES = [
  {
    id: "xianjian",
    label: "仙剑奇侠传",
    jar: ".tmp/roms/仙剑奇侠传.jar",
    // 标题 → 菜单 → 装载 → 剧情
    script: [
      { wait: 2500, shot: "01-title" },
      { key: "-5" },
      { wait: 1200 },
      { key: "-5" },
      { wait: 2500, shot: "02-menu" },
      { key: "-5" },
      { wait: 3000, shot: "03-ingame" },
    ],
  },
  {
    id: "rbc1",
    label: "彩虹城堡1",
    jar: ".tmp/roms/彩虹城堡1-七彩宝石篇.jar",
    // 标题 → 主菜单 → 「新的故事」→ 新游戏场景
    script: [
      { wait: 5000, shot: "01-title" },
      { mash: "-5", times: 4, gap: 1500 },
      { wait: 2000, shot: "02-menu" },
      { mash: "-5", times: 4, gap: 1500 },
      { wait: 3000, shot: "03-newgame" },
      { mash: "-5", times: 5, gap: 1200 },
      { wait: 3000, shot: "04-story" },
    ],
  },
  {
    id: "rbc2",
    label: "彩虹城堡2",
    jar: ".tmp/roms/彩虹城堡2-魔界双星篇.jar",
    script: [
      { wait: 5000, shot: "01-title" },
      { key: "-5" },
      { wait: 2000, shot: "02-menu" },
    ],
  },
  {
    id: "rbc3",
    label: "彩虹城堡3",
    jar: ".tmp/roms/彩虹城堡3-命运的征程.jar",
    script: [
      { wait: 6000, shot: "01-title" },
      { key: "-5" },
      { wait: 2000, shot: "02-menu" },
    ],
  },
];

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) {
  console.error(`端口 ${PORT} 上没有可用页面`);
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  }
});
const send = (method, params = {}) =>
  new Promise((resolvePending, reject) => {
    const id = nextId++;
    pending.set(id, (message) => {
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolvePending(message.result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text ?? "脚本执行失败");
  }
  return result.result.value;
}

/**
 * MIDP 键码 → DOM key。
 *
 * 用页面内合成 KeyboardEvent，而不是 CDP 的 Input.dispatchKeyEvent：
 * headless 下页面没有真实焦点，原生按键事件经常到不了 window 上的监听器，
 * 表现为「脚本按了键但游戏毫无反应」，很难排查。
 */
/**
 * 虚拟键码 → 宿主键盘键名。
 *
 * 必须与 MIDP 一致：-1=UP、-2=DOWN、-3=LEFT、-4=RIGHT。
 * 早先这张表把 -2/-3/-4 映射成了 Left/Right/Down，方向键整体错位，
 * 「按了没反应」的排查因此被误导过。
 */
const KEYS = {
  "-1": "ArrowUp",
  "-2": "ArrowDown",
  "-3": "ArrowLeft",
  "-4": "ArrowRight",
  "-5": "Enter",
  "-6": "F1",
  "-7": "F2",
};

/**
 * 按一个键。
 *
 * `holdMs` 必须足够长：不少 J2ME 游戏用 `Canvas.getKeyStates()` 轮询按键状态，
 * 而不是靠 `keyPressed()` 回调。80ms 的瞬时抖动会落在两帧之间，表现为
 * 「事件送到了但游戏毫无反应」。按住 350ms 能稳定跨越多帧。
 */
async function press(code, holdMs = 1200) {
  const key = KEYS[String(code)] ?? String.fromCharCode(Number(code));
  await evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await sleep(holdMs);
  await evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await sleep(120);
}

async function canvasRect() {
  return evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
}

async function screenshot(name) {
  const rect = await canvasRect();
  if (!rect || rect.width < 8) throw new Error("找不到 canvas");
  // 2× 放大，保证截图里的点阵清晰。
  const shot = await send("Page.captureScreenshot", {
    format: "png",
    clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 2 },
  });
  writeFileSync(resolve(OUT, `${name}.png`), Buffer.from(shot.data, "base64"));
  return `${name}.png`;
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
  const entry = { id: game.id, label: game.label, shots: [], errors: [], diagnostics: null, fps: [] };
  try {
    await send("Page.navigate", { url: BASE });
    await sleep(1800);
    await loadJar(resolve(game.jar));
    // 装载后等页面把套件跑起来，并让游戏走出初始化阶段。
    await sleep(2000);

    for (const step of game.script) {
      if (step.key !== undefined) await press(step.key);
      if (step.mash !== undefined) {
        // 「按任意键继续」这类界面活跃窗口很短，靠单次按键很容易错过。
        // 在时间窗内反复按，等价于真人连续点按。
        for (let index = 0; index < (step.times ?? 5); index += 1) {
          await press(step.mash, 400);
          await sleep(step.gap ?? 1200);
        }
      }
      if (step.wait) await sleep(step.wait);
      if (step.shot) entry.shots.push(await screenshot(`${game.id}-${step.shot}`));
      const fps = await evaluate("window.__j2me?.fps ?? null");
      if (typeof fps === "number") entry.fps.push(Math.round(fps));
    }

    // 「创建存档」的证据：游戏在流程中调用了 openRecordStore / addRecord。
    entry.save = await evaluate(`(() => {
      const diag = window.__j2meDiag;
      if (!diag) return null;
      const rms = diag.snapshot().filter((e) => e.category === "rms");
      const writes = rms.filter((e) => /写入记录/.test(e.message));
      const creates = rms.filter((e) => /新建存档/.test(e.message));
      const loads = rms.filter((e) => /从存储加载存档/.test(e.message));
      const reads = rms.filter((e) => /读取记录/.test(e.message));
      return {
        writes: writes.length,
        creates: creates.length,
        loads: loads.length,
        reads: reads.length,
        stores: [...new Set(creates.map((e) => e.data?.name).filter(Boolean))],
      };
    })()`);

    entry.diagnostics = await evaluate(`(() => {
      const diag = window.__j2meDiag;
      if (!diag) return null;
      const all = diag.snapshot();
      const byCategory = {};
      for (const event of all) byCategory[event.category] = (byCategory[event.category] ?? 0) + 1;
      return {
        total: all.length,
        byCategory,
        errors: all.filter((e) => e.level === "error").map((e) => e.message),
        resource: all.filter((e) => e.category === "resource").length,
        rms: all.filter((e) => e.category === "rms").map((e) => e.message),
        media: all.filter((e) => e.category === "media").map((e) => e.message),
      };
    })()`);
    entry.errors = entry.diagnostics?.errors ?? [];
  } catch (error) {
    entry.errors.push(error.message);
  }
  report.push(entry);
  const save = entry.save;
  console.log(
    `${game.label}: 截图 ${entry.shots.length} 张，诊断错误 ${entry.errors.length} 个` +
      (entry.fps.length ? `，FPS ${entry.fps.join("/")}` : "") +
      (save ? `，存档 写${save.writes}/建${save.creates}/读${save.reads}` : ""),
  );
}

writeFileSync(resolve(OUT, "report.json"), JSON.stringify(report, null, 2));
const totalErrors = report.reduce((sum, entry) => sum + entry.errors.length, 0);
console.log(`\n合计：${report.length} 个游戏，${totalErrors} 个错误；产物在 ${OUT}`);
process.exitCode = totalErrors === 0 ? 0 : 1;
ws.close();
