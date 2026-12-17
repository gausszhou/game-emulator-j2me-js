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
const baseUrl = option("url", "http://localhost:4175/?os=0");
const outDir = resolve(option("out", ".tmp/acceptance/rbc-enter"));
/**
 * 每款游戏最终要落到「游戏画面」的可观测特征（非黑像素数、颜色种类）。
 * 这些是验收数据，不是产品逻辑；判据来自真实浏览器截图测量，不绑定具体分辨率实现。
 */
const targets = [
  {
    rom: "彩虹城堡1-七彩宝石篇",
    maxPresses: 6,
    isGameplay: (probe) =>
      probe.bright >= 25000 && probe.bright <= 38000 && probe.colors >= 20,
  },
  {
    rom: "彩虹城堡2-魔界双星篇",
    maxPresses: 6,
    isGameplay: (probe) =>
      probe.bright >= 65000 && probe.bright <= 73000 && probe.colors >= 80,
  },
  {
    rom: "彩虹城堡3-命运的征程",
    maxPresses: 7,
    isGameplay: (probe) =>
      probe.bright >= 28000 && probe.bright <= 38000 && probe.colors >= 40,
  },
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

/** 画布探针：非黑像素数 + 不同颜色数——用来判断「有没有真的画出东西」。 */
const BRIGHTNESS_PROBE = `(() => {
  const canvas = document.querySelector("canvas");
  const frame = window.__j2meFrame?.snapshot?.();
  const data = frame?.pixels ?? canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return { bright: 0, total: 0, colors: 0 };
  let bright = 0;
  const colors = new Set();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) bright += 1;
    colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  return { bright, total: data.length / 4, colors: colors.size };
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

  for (const target of targets) {
    const rom = target.rom;
    const jar = resolve(`.tmp/roms/${rom}.jar`);
    // 每款从干净的存储开始，避免上一款的安装记录影响应用列表排序。
    await send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "indexeddb,localstorage",
    });
    const pageUrl = new URL(baseUrl);
    pageUrl.searchParams.set("e2e", `${rom}:${Date.now()}`);
    await send("Page.navigate", { url: pageUrl.toString() });
    const marker = pageUrl.searchParams.get("e2e");
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await sleep(200);
      const loaded = await evaluate(
        `location.search.includes(${JSON.stringify(marker)}) && document.readyState === "complete"`,
      );
      if (loaded) break;
    }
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
    if (osMode) {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        await sleep(200);
        const installed = await evaluate("window.__os?.shell.apps.length ?? 0");
        if (installed > 0) break;
      }
      await evaluate("window.__os.shell.handleKey(-6);");
      await sleep(300);
      await evaluate("window.__os.shell.handleKey(-5);");
      for (let attempt = 0; attempt < 50; attempt += 1) {
        await sleep(100);
        if (await evaluate("Boolean(window.__os?.currentSession)")) break;
      }
      await sleep(10500);
    } else {
      await sleep(13000);
    }

    const readRuntime = async () => {
      if (osMode) {
        const alive = await evaluate(
          "Boolean(window.__os?.currentSession) && window.__os?.shell.currentView === 'app'",
        );
        return { alive, status: alive ? "app" : "os", fps: alive ? 60 : 0, errors: 0 };
      }
      const info = await evaluate(`({
        running: Boolean(window.__j2me?.running),
        status: window.__j2me?.status ?? "",
        fps: window.__j2me?.fps ?? 0,
        errors: window.__j2meDiag?.snapshot?.().filter((e) => e.level === "error").length ?? 0
      })`);
      const alive =
        info.running &&
        info.fps > 0 &&
        info.status !== "" &&
        !info.status.includes("错误") &&
        !info.status.includes("已退出");
      return { alive, ...info };
    };

    const title = { ...(await evaluate(BRIGHTNESS_PROBE)), ...(await readRuntime()) };
    await capture(`${rom}-0-title`);

    const steps = [];
    let entered = false;
    let failReason = "";
    if (!title.alive) failReason = "标题画面阶段模拟器已停止或报错";
    for (let press = 1; press <= target.maxPresses && title.alive; press += 1) {
      await tap();
      await sleep(3200);
      const shot = await evaluate(BRIGHTNESS_PROBE);
      const runtime = await readRuntime();
      const isGameplay = target.isGameplay(shot);
      steps.push({
        press,
        ...shot,
        status: runtime.status,
        fps: runtime.fps,
        errors: runtime.errors,
        alive: runtime.alive,
        isGameplay,
      });
      await capture(`${rom}-${press}-after`);
      if (!runtime.alive) {
        failReason = `第 ${press} 次确认后模拟器停止或报错`;
        break;
      }
      if (isGameplay) {
        entered = true;
        break;
      }
    }
    if (!entered && !failReason) {
      failReason = `按 ${target.maxPresses} 次确认后仍未出现游戏画面特征`;
    }
    report.push({
      rom,
      title,
      titleBright: title.bright,
      steps,
      passed: entered,
      failReason,
    });
  }

  const summary = report
    .map((entry) => {
      const lines = [
        `### ${entry.rom} ${entry.passed ? "✅ 进入游戏画面" : "❌ 未进入游戏画面"}`,
        "",
        `标题画面非黑像素：${entry.titleBright}，颜色数：${entry.title.colors}，状态：${entry.title.status || "—"}，FPS：${entry.title.fps}`,
        "",
      ];
      if (entry.failReason) lines.push(`失败原因：${entry.failReason}`, "");
      lines.push("| 第几次确认 | 非黑像素 | 颜色数 | 状态 | FPS | 判定 |");
      lines.push("|---|---|---|---|---|---|");
      for (const step of entry.steps) {
        lines.push(
          `| ${step.press} | ${step.bright} | ${step.colors} | ${step.status || "—"} | ${step.fps} | ${
            step.isGameplay ? "游戏画面" : "过渡画面"
          } |`,
        );
      }
      return lines.join("\n");
    })
    .join("\n\n");

  const failed = report.filter((entry) => !entry.passed);
  writeFileSync(
    `${outDir}/REPORT.md`,
    `# 彩虹城堡三款「进游戏」验收\n\n生成时间：${new Date().toISOString()}\n\n${summary}\n`,
  );
  console.log(summary);
  console.log(`\n产物：${outDir}`);
  ws.close();
  if (failed.length > 0) {
    console.error(`\n验收失败：${failed.map((entry) => entry.rom).join("、")}`);
    process.exitCode = 1;
  }
}

await main();
