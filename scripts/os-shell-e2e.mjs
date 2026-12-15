/**
 * S3 验收：在真实浏览器里走一遍 OS 外壳 → 菜单 → 启动应用 → 全屏 → 退出。
 *
 * 用法：
 *   1. `pnpm build && pnpm --filter @gausszhou/j2me-web preview --port 4177`
 *   2. `node scripts/os-shell-e2e.mjs`
 *
 * 与应用无关的部分（待机/菜单/合成）在这里验收；
 * 具体游戏是否跑得起来由 `scripts/e2e-games.mjs` 负责。
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const PORT = process.env.CDP_PORT ?? "9333";
const URL_BASE = process.env.OS_URL ?? "http://127.0.0.1:4177/?os=1";
const SHOTS = ".tmp/accept/os";
const CHROME = process.env.CHROME ?? "google-chrome";

await mkdir(SHOTS, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    "--window-size=800,700",
    "about:blank",
  ],
  { stdio: "ignore" },
);

/** 等 DevTools 端口就绪。 */
async function waitForPort() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (response.ok) return;
    } catch {
      /* 还没起来 */
    }
    await delay(200);
  }
  throw new Error(`Chrome 调试端口 ${PORT} 未就绪`);
}

try {
  await waitForPort();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = targets.find((target) => target.type === "page");
  if (!page) throw new Error("没有可用页面");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const resolve = pending.get(message.id);
    if (!resolve) return;
    pending.delete(message.id);
    resolve(message);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (message) => {
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return result.result?.value;
  };

  /** 只截 canvas 元素，避免被视口裁掉。 */
  const shot = async (name) => {
    const rect = await evaluate(`(() => {
      const el = document.querySelector("canvas");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    const clip = rect ? { ...rect, scale: 1 } : undefined;
    const { data } = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
    await writeFile(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
    console.log(`  截图 ${name}.png`);
  };

  /** 在 canvas 上按下再松开某个虚拟键（走与触屏一致的路径）。 */
  const press = async (selector) => {
    await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return "missing";
      const rect = el.getBoundingClientRect();
      const opts = { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, pointerId: 1 };
      el.dispatchEvent(new PointerEvent("pointerdown", opts));
      el.dispatchEvent(new PointerEvent("pointerup", opts));
      return "ok";
    })()`);
    await delay(250);
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: URL_BASE });
  await delay(2500);

  console.log("1. 待机界面");
  await shot("01-standby");

  console.log("2. 左软键进入主菜单");
  await press('[data-soft="left"]');
  await delay(600);
  await shot("02-menu");
  const view = await evaluate("window.__osDebug?.view ?? null");
  console.log(`   当前视图：${view ?? "（未暴露）"}`);

  console.log("3. 装一个最小 JAR（仓库自带的 hello-canvas）");
  const installed = await evaluate(`(async () => {
    const os = window.__os;
    if (!os) return "no-hook";
    const response = await fetch("hello-canvas.jar");
    if (!response.ok) return "no-jar";
    const bytes = new Uint8Array(await response.arrayBuffer());
    window.__osPendingInstall = os.install(bytes);
    return "confirming";
  })()`);
  console.log(`   安装对话框：${installed}`);
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "confirm") break;
  }
  await shot("03-install-confirm");
  // 左软键确认安装
  await evaluate("window.__os.shell.handleKey(-5)");
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "done" || phase === "error") break;
  }
  await shot("03-install-done");
  // 结果页点确定返回菜单
  await evaluate("window.__os.shell.handleKey(-5)");
  await delay(400);
  console.log(`   安装结果：${await evaluate("window.__os?.shell.apps.length ?? 0")} 个应用`);
  await shot("03-installed");

  console.log("4. 从菜单启动应用");
  const launched = await evaluate(`(async () => {
    const os = window.__os;
    if (!os) return "no-hook";
    await os.launch(0);
    return os.currentSession ? "started" : "failed";
  })()`);
  console.log(`   启动结果：${launched}`);
  await delay(1500);
  await shot("04-app-running");

  const appView = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   当前视图：${appView}`);

  // 断言应用真的画了东西：统计应用 surface 里的不同颜色数。
  const painted = await evaluate(`(() => {
    const session = window.__os?.currentSession;
    if (!session) return null;
    const pixels = session.surface.pixels;
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
      if (colors.size > 8) break;
    }
    return { distinct: colors.size, width: session.surface.width, height: session.surface.height };
  })()`);
  console.log(`   应用画面：${painted?.width}×${painted?.height}，不同颜色 ${painted?.distinct} 种`);
  if (!painted || painted.distinct < 2) {
    console.error("应用区没有实际绘制内容，验收失败");
    process.exitCode = 1;
  }

  console.log("5. 右软键透传不退出，挂断键切到后台并保留任务");
  await press('[data-soft="right"]');
  await delay(300);
  const afterSoftRight = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   右软键后视图：${afterSoftRight}`);
  if (afterSoftRight !== "app") {
    console.error("右软键不应退出应用视图");
    process.exitCode = 1;
  }
  await press('[data-action="hangup"]');
  await delay(600);
  const hangupState = await evaluate(`(() => ({
    view: window.__os?.shell.currentView ?? null,
    tasks: window.__os?.taskCount ?? -1,
    status: window.__os?.currentSession?.status ?? null,
  }))()`);
  console.log(
    `   挂断后视图：${hangupState.view}，任务数：${hangupState.tasks}，会话状态：${hangupState.status}`,
  );
  if (hangupState.view !== "menu" || hangupState.tasks < 1 || hangupState.status !== "paused") {
    console.error("挂断键应切到后台并保留暂停任务，不能关闭应用");
    process.exitCode = 1;
  }
  await shot("05-back-menu");

  // 从菜单重新进入同一应用：应恢复原后台任务并继续运行，不新建第二个任务。
  await evaluate("(async () => { await window.__os?.launch(0); return window.__os?.shell.currentView ?? null; })()");
  await delay(900);
  const resumedState = await evaluate(`(() => ({
    tasks: window.__os?.taskCount ?? -1,
    status: window.__os?.currentSession?.status ?? null,
  }))()`);
  console.log(`   重新进入后任务数：${resumedState.tasks}，会话状态：${resumedState.status}`);
  if (resumedState.tasks !== 1 || resumedState.status !== "running") {
    console.error("重新进入应恢复挂起的后台任务");
    process.exitCode = 1;
  }

  console.log("6. 多任务：回主菜单保留后台任务，启动第二个应用并切换");
  await evaluate(`document.querySelector('[aria-label="返回主菜单（后台保留）"]')?.click()`);
  await delay(600);
  const homeView = await evaluate("window.__os?.shell.currentView ?? null");
  const afterHome = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   回主菜单视图：${homeView}，保留任务数：${afterHome}`);
  if (homeView !== "menu" || afterHome < 1) {
    console.error("回主菜单未保留后台任务");
    process.exitCode = 1;
  }
  await evaluate("(async () => { await window.__os?.launch(1); return window.__os?.shell.currentView ?? null; })()");
  await delay(900);
  const multiCount = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   启动第二个应用后任务数：${multiCount}`);
  if (multiCount !== 2) {
    console.error(`预期保留 2 个任务，实际 ${multiCount}`);
    process.exitCode = 1;
  }
  await evaluate("window.__os?.openTasks()");
  await delay(300);
  const tasksView = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   任务列表视图：${tasksView}`);
  if (tasksView !== "tasks") {
    console.error("未进入任务列表");
    process.exitCode = 1;
  }
  await evaluate("window.__os?.shell.handleKey(-5)");
  await delay(600);
  const switchedView = await evaluate("window.__os?.shell.currentView ?? null");
  const switchedCount = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   切换任务后视图：${switchedView}，任务数：${switchedCount}`);
  if (switchedView !== "app" || switchedCount !== 2) {
    console.error("任务切换后视图或任务数不正确");
    process.exitCode = 1;
  }

  const errors = await evaluate("window.__osErrors ? window.__osErrors.length : 0");
  console.log(`7. 控制台错误数：${errors}`);

  ws.close();
  if (errors > 0) {
    console.error("存在运行时错误，验收失败");
    process.exit(1);
  }
  console.log("S3 外壳验收通过");
} finally {
  chrome.kill("SIGTERM");
}
