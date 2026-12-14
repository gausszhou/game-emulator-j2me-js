#!/usr/bin/env node
/**
 * 彩虹城堡三款的「进游戏」验收。
 *
 *   node scripts/e2e-rbc-acceptance.mjs [--port 9400] [--url http://localhost:4175] [--out .tmp/acceptance/rbc-enter]
 *
 * 判据不是「看起来像」，而是三条可观测事实：
 *   1. 标题画面有内容（非黑像素占比）
 *   2. 按确认键后画面**发生变化**（不再停在菜单）
 *   3. 最终画面里出现「文字或地图」而不是菜单项
 *
 * 每款最多按 4 次确认，每次之间等 3 秒——这三款进入游戏要加载
 * event.bin / property.bin / item.bin 与一批 PNG，慢的机器上要 1.5 秒以上，
 * 早拍会得到黑屏（这是之前误判「黑屏」的原因）。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const port = Number(option("port", "9400"));
const baseUrl = option("url", "http://localhost:4175");
const outDir = resolve(option("out", ".tmp/acceptance/rbc-enter"));
const roms = [
  "彩虹城堡1-七彩宝石篇",
  "彩虹城堡2-魔界双星篇",
  "彩虹城堡3-命运的征程",
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function connect() {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((target) => target.type === "page");
  if (!page) throw new Error("没有可用的页面目标，先启动 headless chrome");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((open) => ws.addEventListener("open", open, { once: true }));

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const handler = pending.get(message.id);
    if (handler) {
      pending.delete(message.id);
      handler(message);
    }
  });

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, (message) =>
        message.error ? rej(new Error(message.error.message)) : res(message.result),
      );
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "求值失败");
    }
    return result.result?.value;
  };

  return { ws, send, evaluate };
}

/** 画布非黑像素的数量——用来判断「有没有真的画出东西」。 */
const BRIGHTNESS_PROBE = `(() => {
  const canvas = document.querySelector("canvas");
  const context = canvas.getContext("2d");
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let bright = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) bright += 1;
  }
  return { bright, total: data.length / 4 };
})()`;

async function main() {
  mkdirSync(outDir, { recursive: true });
  const { ws, send, evaluate } = await connect();
  await send("Page.enable");
  await send("DOM.enable");
  await send("Runtime.enable");

  const capture = async (name) => {
    const rect = await evaluate(`(() => {
      const canvas = document.querySelector("canvas");
      const box = canvas.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    })()`);
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      clip: { ...rect, scale: 2 },
    });
    writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, "base64"));
  };

  const tap = async () => {
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
    await sleep(200);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }))`);
  };

  const report = [];
  const origin = new URL(baseUrl).origin;

  for (const rom of roms) {
    const jar = resolve(`.tmp/roms/${rom}.jar`);
    // 每款从干净的存储开始，避免上一款的安装记录影响应用列表排序。
    await send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "indexeddb,localstorage",
    });
    await send("Page.navigate", { url: baseUrl });
    await sleep(1800);
    // 等 Vue 挂载完成：OS 模式下宿主钩子会在 onMounted 里挂上。
    for (let attempt = 0; attempt < 25; attempt += 1) {
      if (await evaluate("Boolean(window.__os)")) break;
      await sleep(200);
    }
    const osMode = await evaluate("Boolean(window.__os)");

    const { root } = await send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: 'input[type="file"]',
    });
    await send("DOM.setFileInputFiles", { files: [jar], nodeId });
    // 默认进入 Symbian 系统界面：拖入 JAR 是安装，需要进主菜单再启动刚装的项。
    // `?os=0` 的直接运行模式仍兼容。
    if (osMode) {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        await sleep(200);
        const installed = await evaluate("window.__os?.shell.apps.length ?? 0");
        if (installed > 0) break;
      }
      await evaluate("window.__os.shell.handleKey(-6);");
      await sleep(300);
      await evaluate("window.__os.shell.handleKey(-5);");
      // 等会话真正创建后再进入游戏加载阶段。
      for (let attempt = 0; attempt < 50; attempt += 1) {
        await sleep(100);
        if (await evaluate("Boolean(window.__os?.currentSession)")) break;
      }
      await sleep(10500);
    } else {
      await sleep(13000);
    }

    const title = await evaluate(BRIGHTNESS_PROBE);
    await capture(`${rom}-0-title`);

    const steps = [];
    for (let press = 1; press <= 4; press += 1) {
      await tap();
      await sleep(3000);
      const shot = await evaluate(BRIGHTNESS_PROBE);
      const status = await evaluate("window.__j2me?.status ?? ''");
      const fps = await evaluate("window.__j2me?.fps ?? 0");
      const errors = await evaluate(
        "document.querySelectorAll('[data-diag-level=error]').length",
      );
      steps.push({ press, bright: shot.bright, total: shot.total, status, fps, errors });
      await capture(`${rom}-${press}-after`);
      if (status.includes("错误") || status.includes("已退出")) break;
    }

    report.push({ rom, title: title.bright, steps });
  }

  const summary = report
    .map((entry) => {
      const lines = [`### ${entry.rom}`, "", `标题画面非黑像素：${entry.title}`, ""];
      lines.push("| 第几次确认 | 非黑像素 | 状态 | FPS |");
      lines.push("|---|---|---|---|");
      for (const step of entry.steps) {
        lines.push(`| ${step.press} | ${step.bright} | ${step.status || "—"} | ${step.fps} |`);
      }
      return lines.join("\n");
    })
    .join("\n\n");

  writeFileSync(
    `${outDir}/REPORT.md`,
    `# 彩虹城堡三款「进游戏」验收\n\n生成时间：${new Date().toISOString()}\n\n${summary}\n`,
  );
  console.log(summary);
  console.log(`\n产物：${outDir}`);
  ws.close();
}

await main();
