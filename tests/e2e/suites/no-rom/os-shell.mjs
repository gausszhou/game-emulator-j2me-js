import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Jar } from "../../../../packages/j2me/src/index.ts";
import { buildZip, textBytes } from "../../../../packages/j2me/test/helpers/zip.ts";
import { delay } from "../../lib/util.mjs";

export default {
  id: "os-shell",
  group: "no-rom",
  title: "OS 外壳端到端验收",
  timeoutMs: 180_000,
  requires: { web: true, chrome: true, roms: [] },
  async run(ctx) {
    const SHOTS = ctx.outDir;
    const baseUrl = new URL((await ctx.ensureWeb()).url);
    baseUrl.searchParams.set("os", "1");
    const URL_BASE = baseUrl.toString();
    await mkdir(SHOTS, { recursive: true });
    const { client } = await ctx.launchBrowser({ windowSize: "800,700" });
    const { send, evaluate } = client;
    let failures = 0;

// 第二个最小 JAR：与 hello-canvas 同字节码但 MIDlet 名不同，派生不同 uid，
// 用于在「无预置应用」的干净系统里验证多任务切换。演示包包含内部 Canvas 类，
// 必须把所有 class 条目一起复制，不能只拿主类。
const HELLO_JAR = new Jar(new Uint8Array(readFileSync(join(ctx.root, "apps/web/public/hello-canvas.jar"))));
const HELLO_CLASSES = HELLO_JAR.entryNames
  .filter((name) => name.endsWith(".class"))
  .map((name) => ({ name, data: HELLO_JAR.read(name) }));
const SECOND_JAR = buildZip([
  {
    name: "META-INF/MANIFEST.MF",
    data: textBytes(
      "Manifest-Version: 1.0\nMIDlet-Name: Hello Canvas 2\nMIDlet-Version: 1.0\n" +
        "MIDlet-Vendor: gausszhou\nMIDlet-1: Hello2, , HelloCanvas\n",
    ),
  },
  ...HELLO_CLASSES,
]);
const SECOND_JAR_BASE64 = Buffer.from(SECOND_JAR).toString("base64");

  /** 直接取 canvas 内容，避免被设置面板等 DOM 覆盖层挡住。 */
  const shot = async (name) => {
    const dataUrl = await evaluate(`(() => {
      const el = document.querySelector("canvas");
      return el ? el.toDataURL("image/png") : null;
    })()`);
    if (!dataUrl) throw new Error("找不到 canvas，无法截图");
    await writeFile(
      `${SHOTS}/${name}.png`,
      Buffer.from(dataUrl.split(",")[1] ?? "", "base64"),
    );
    ctx.artifact(`${SHOTS}/${name}.png`);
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

  /** 按快照逻辑坐标点击 canvas，走 zrender 的真实鼠标事件路径。 */
  const clickCanvas = async (x, y) => {
    const info = await evaluate(`(() => {
      const os = window.__os;
      const canvas = document.querySelector("canvas");
      if (!os || !canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const screen = os.shell.snapshot().screen;
      return {
        x: rect.x + (${x} / screen.width) * rect.width,
        y: rect.y + (${y} / screen.height) * rect.height,
      };
    })()`);
    if (!info) throw new Error("找不到可点击的 canvas");
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: info.x,
      y: info.y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: info.x,
      y: info.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await delay(250);
  };

  /** 点击设置面板内某个按钮组里的指定文案按钮，返回是否找到。 */
  const clickSettingButton = async (groupLabel, label) =>
    evaluate(`(() => {
      const group = document.querySelector('.settings__group[aria-label=${JSON.stringify(groupLabel)}]');
      const button = group
        ? [...group.querySelectorAll("button")].find((item) => item.textContent?.trim() === ${JSON.stringify(label)})
        : undefined;
      if (!button) return false;
      button.click();
      return true;
    })()`);

  /** 读取 OS 虚拟时钟在真实毫秒内的推进量（需应用正在运行）。 */
  const measureVirtualClock = (ms = 300) =>
    evaluate(`(async () => {
      const os = window.__os;
      const realStart = Date.now();
      const virtualStart = os?.virtualNow?.() ?? null;
      await new Promise((resolve) => setTimeout(resolve, ${ms}));
      return {
        realElapsed: Date.now() - realStart,
        virtualElapsed: virtualStart === null ? null : (os?.virtualNow?.() ?? 0) - virtualStart,
      };
    })()`);

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: URL_BASE });
  await delay(2500);

  console.log("1. 待机界面");
  await shot("01-standby");
  const fpsHiddenByDefault = await evaluate(`!document.querySelector(".device__fps")`);
  if (!fpsHiddenByDefault) {
    console.error("FPS 默认应隐藏");
    failures += 1;
  }

  console.log("2. 左软键进入主菜单");
  await press('[data-soft="left"]');
  await delay(600);
  await shot("02-menu");
  const view = await evaluate("window.__osDebug?.view ?? null");
  console.log(`   当前视图：${view ?? "（未暴露）"}`);

  console.log("2.1 zrender 画布点击：软键与菜单条目");
  const screen = await evaluate("window.__os?.shell.snapshot().screen ?? null");
  if (!screen) {
    console.error("无法读取当前屏幕尺寸");
    failures += 1;
  } else {
    // 菜单右软键 → 待机，待机左软键 → 菜单。
    await clickCanvas(screen.width - 20, screen.height - 12);
    const clickedBack = await evaluate("window.__os?.shell.currentView ?? null");
    if (clickedBack !== "standby") {
      console.error(`画布右软键应回待机，实际 ${clickedBack}`);
      failures += 1;
    }
    await clickCanvas(20, screen.height - 12);
    const clickedMenu = await evaluate("window.__os?.shell.currentView ?? null");
    if (clickedMenu !== "menu") {
      console.error(`画布左软键应进菜单，实际 ${clickedMenu}`);
      failures += 1;
    }
    // 菜单第一项是内建「应用商店」入口；点击应直接进入商店。
    await clickCanvas(120, 65);
    const clickedStore = await evaluate("window.__os?.shell.currentView ?? null");
    if (clickedStore !== "store") {
      console.error(`点击菜单条目应打开应用商店，实际 ${clickedStore}`);
      failures += 1;
    }
    await clickCanvas(screen.width - 20, screen.height - 12);
    const backToMenu = await evaluate("window.__os?.shell.currentView ?? null");
    if (backToMenu !== "menu") {
      console.error(`商店右软键应回菜单，实际 ${backToMenu}`);
      failures += 1;
    }
    console.log("   软键与菜单条目点击通过");
  }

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

  console.log("3.1 安装第二个最小 JAR（用于多任务验收）");
  const secondInstall = await evaluate(`(async () => {
    const binary = atob(${JSON.stringify(SECOND_JAR_BASE64)});
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    window.__osPendingInstall = window.__os.install(bytes);
    return "confirming";
  })()`);
  console.log(`   第二个安装对话框：${secondInstall}`);
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "confirm") break;
  }
  await evaluate("window.__os.shell.handleKey(-5)");
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "done" || phase === "error") break;
  }
  await evaluate("window.__os.shell.handleKey(-5)");
  await delay(400);
  console.log(`   两个应用安装完成：${await evaluate("window.__os?.shell.apps.length ?? 0")} 个应用`);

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
    failures += 1;
  }

  console.log("5. 右软键透传不退出，挂断键切到后台并保留任务");
  await press('[data-soft="right"]');
  await delay(300);
  const afterSoftRight = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   右软键后视图：${afterSoftRight}`);
  if (afterSoftRight !== "app") {
    console.error("右软键不应退出应用视图");
    failures += 1;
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
    failures += 1;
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
    failures += 1;
  }

  console.log("6. 多任务：回主菜单保留后台任务，启动第二个应用并切换");
  await evaluate(`document.querySelector('button[aria-label="主页"]')?.click()`);
  await delay(600);
  const homeView = await evaluate("window.__os?.shell.currentView ?? null");
  const afterHome = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   回主菜单视图：${homeView}，保留任务数：${afterHome}`);
  if (homeView !== "menu" || afterHome < 1) {
    console.error("回主菜单未保留后台任务");
    failures += 1;
  }
  await evaluate("(async () => { await window.__os?.launch(1); return window.__os?.shell.currentView ?? null; })()");
  await delay(900);
  const multiCount = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   启动第二个应用后任务数：${multiCount}`);
  if (multiCount !== 2) {
    console.error(`预期保留 2 个任务，实际 ${multiCount}`);
    failures += 1;
  }
  await evaluate(`document.querySelector('button[aria-label="任务列表"]')?.click()`);
  await delay(300);
  const tasksView = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   任务列表视图：${tasksView}`);
  if (tasksView !== "tasks") {
    console.error("未进入任务列表");
    failures += 1;
  }
  await evaluate("window.__os?.shell.handleKey(-5)");
  await delay(600);
  const switchedView = await evaluate("window.__os?.shell.currentView ?? null");
  const switchedCount = await evaluate("window.__os?.taskCount ?? -1");
  console.log(`   切换任务后视图：${switchedView}，任务数：${switchedCount}`);
  if (switchedView !== "app" || switchedCount !== 2) {
    console.error("任务切换后视图或任务数不正确");
    failures += 1;
  }

  console.log("7. 应用商店图标与安装中间过程（开始 → 下载进度 → 安装中 → 完成）");
  await evaluate("window.__os?.goHome?.()");
  await delay(300);
  const storeCatalog = await evaluate(`(() => {
    const os = window.__os;
    if (!os) return "no-hook";
    os.setStoreCatalog([
      {
        name: "商店样本",
        url: "hello-canvas.jar",
        uid: "e2e-store-sample",
        icon: "store-icons/1c17e4eca9969db4.png",
      },
    ]);
    os.openStore();
    return os.shell.currentView;
  })()`);
  console.log(`   打开商店后视图：${storeCatalog}`);
  if (storeCatalog !== "store") {
    console.error("未能打开应用商店");
    failures += 1;
  }
  let storeIconReady = false;
  for (let i = 0; i < 60; i += 1) {
    await delay(50);
    storeIconReady = await evaluate("Boolean(window.__os?.shell.currentStoreItems?.[0]?.icon)");
    if (storeIconReady) break;
  }
  console.log(`   商店条目图标已载入：${storeIconReady}`);
  if (!storeIconReady) {
    console.error("应用商店条目未载入图标");
    failures += 1;
  }
  await shot("06-store-icons");

  // 让 hello-canvas.jar 以慢速分块流返回，确保下载进度阶段可观察。
  await evaluate(`(() => {
    const originalFetch = window.fetch.bind(window);
    window.__storeOriginalFetch = originalFetch;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input?.url ?? "";
      if (url.includes("hello-canvas.jar")) {
        const response = await originalFetch(input, init);
        if (!response.ok) return response;
        const bytes = new Uint8Array(await response.arrayBuffer());
        const chunkSize = Math.max(1, Math.ceil(bytes.length / 4));
        let sent = 0;
        const stream = new ReadableStream({
          async pull(controller) {
            if (sent >= bytes.length) {
              controller.close();
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 150));
            const end = Math.min(bytes.length, sent + chunkSize);
            controller.enqueue(bytes.slice(sent, end));
            sent = end;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-length": String(bytes.length) },
        });
      }
      return originalFetch(input, init);
    };
  })()`);
  // 直接包裹 Shell 的安装阶段方法记录阶段与进度，避免短暂的 starting 阶段
  // 被定时采样漏掉；CDP 截图期间也不会丢中间状态。
  await evaluate(`(() => {
    window.__storePhases = [];
    window.__storeProgress = [];
    const shell = window.__os?.shell;
    if (!shell) return;
    for (const method of ["startInstall", "downloadInstall", "installProgress", "finishInstall", "showInstallError"]) {
      const original = shell[method];
      if (typeof original !== "function") continue;
      shell[method] = (...args) => {
        original.apply(shell, args);
        const phase = shell.currentInstall?.phase;
        if (phase && window.__storePhases[window.__storePhases.length - 1] !== phase) {
          window.__storePhases.push(phase);
        }
        if (method === "downloadInstall" && typeof args[1] === "number") {
          window.__storeProgress.push(args[1]);
        }
      };
    }
  })()`);
  await evaluate("window.__os.shell.handleKey(-5)");
  let shotStart = false;
  let shotDownload = false;
  let phaseState = null;
  for (let i = 0; i < 600; i += 1) {
    await delay(15);
    phaseState = await evaluate(`(() => {
      const install = window.__os?.shell.currentInstall;
      const phases = window.__storePhases ?? [];
      return install ? { phase: install.phase, seenStart: phases.includes("starting"), seenDownload: phases.includes("downloading") } : { phase: null, seenStart: false, seenDownload: false };
    })()`);
    if (phaseState.seenStart && !shotStart) {
      shotStart = true;
      await shot("07-install-start");
    }
    if (phaseState.seenDownload && !shotDownload) {
      shotDownload = true;
      await shot("07-install-download");
    }
    if (phaseState.phase === "done" || phaseState.phase === "error") break;
  }
  const phaseReport = await evaluate(`(() => {
    const phases = [...(window.__storePhases ?? [])];
    const current = window.__os?.shell.currentInstall?.phase;
    if (current && phases[phases.length - 1] !== current) phases.push(current);
    return { phases, progress: window.__storeProgress ?? [] };
  })()`);
  const seenPhases = new Set(phaseReport.phases);
  const downloadProgress = phaseReport.progress.filter((value) => typeof value === "number");
  console.log(`   安装阶段：${phaseReport.phases.join(" → ")}`);
  console.log(`   下载进度采样：${downloadProgress.map((value) => Math.round(value * 100)).join(", ")}`);
  await shot("07-install-done");
  for (const phase of ["starting", "downloading", "progress", "done"]) {
    if (!seenPhases.has(phase)) {
      console.error(`安装过程缺少阶段：${phase}`);
      failures += 1;
    }
  }
  if (!downloadProgress.some((value) => value > 0 && value < 1)) {
    console.error("下载进度没有出现 0 到 1 之间的中间值");
    failures += 1;
  }
  await evaluate("window.fetch = window.__storeOriginalFetch");
  // 完成页按确定返回商店
  await evaluate("window.__os.shell.handleKey(-5)");
  await delay(500);
  const afterStoreInstall = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   完成页关闭后视图：${afterStoreInstall}`);
  if (afterStoreInstall !== "store") {
    console.error("安装完成后应回到应用商店");
    failures += 1;
  }

  console.log("7.1 已安装商店条目：左软键为选项，点击进入选项页并可取消返回");
  // 上一步是「同包重新安装」的流程桩，商店条目先用了占位 uid；安装后把清单
  // 换成真实已安装应用的 uid，才能验证「已安装」状态的左软键语义。
  const catalogSwitched = await evaluate(`(() => {
    const os = window.__os;
    if (!os) return false;
    const app = os.apps.find((item) => item.midletName === "Hello Canvas") ?? os.apps[0];
    if (!app) return false;
    os.setStoreCatalog([{
      name: "商店样本",
      url: "hello-canvas.jar",
      uid: app.uid,
      icon: "store-icons/1c17e4eca9969db4.png",
    }]);
    return true;
  })()`);
  if (!catalogSwitched) {
    console.error("无法把商店条目切到真实已安装应用的 uid");
    failures += 1;
  }
  const installedStore = await evaluate(`(() => {
    const os = window.__os;
    if (!os) return null;
    const snapshot = os.shell.snapshot();
    return {
      view: snapshot.view,
      softkeys: snapshot.softkeys,
      installed: snapshot.view === "store" ? snapshot.store.items[0]?.installed ?? false : false,
    };
  })()`);
  console.log(
    `   已安装条目：软键=${installedStore?.softkeys?.left}/${installedStore?.softkeys?.right}`,
  );
  if (
    installedStore?.view !== "store" ||
    !installedStore.installed ||
    installedStore.softkeys?.left !== "选项"
  ) {
    console.error("已安装商店条目的左软键应为“选项”");
    failures += 1;
  }
  await shot("06b-store-installed");
  const storeScreen = await evaluate("window.__os?.shell.snapshot().screen ?? null");
  if (storeScreen) {
    await clickCanvas(20, storeScreen.height - 12);
    const optionsState = await evaluate(`(() => {
      const snapshot = window.__os?.shell.snapshot();
      if (!snapshot || snapshot.view !== "options") return { view: snapshot?.view ?? null };
      return {
        view: snapshot.view,
        source: snapshot.options.source,
        appLabel: snapshot.options.appLabel,
        softkeys: snapshot.softkeys,
      };
    })()`);
    console.log(`   选项页：${JSON.stringify(optionsState)}`);
    if (
      optionsState?.view !== "options" ||
      optionsState.source !== "store" ||
      optionsState.appLabel !== "商店样本" ||
      optionsState.softkeys?.left !== "选择"
    ) {
      console.error("商店选项页未作用于当前商店条目");
      failures += 1;
    }
    await shot("06c-store-options");
    // 第 4 行「取消」：44 + 3 × 42 + 21。
    await clickCanvas(60, 191);
    const afterCancel = await evaluate("window.__os?.shell.currentView ?? null");
    if (afterCancel !== "store") {
      console.error(`点击“取消”应回到商店，实际 ${afterCancel}`);
      failures += 1;
    }

    // 再从商店选项页卸载，验证商店条目回到未安装状态。
    await clickCanvas(20, storeScreen.height - 12);
    await clickCanvas(60, 107); // 第 2 行「卸载应用」
    let uninstalled = false;
    for (let i = 0; i < 40; i += 1) {
      await delay(100);
      uninstalled = await evaluate(`(() => {
        const snapshot = window.__os?.shell.snapshot();
        return snapshot?.view === "store" && snapshot.store.items[0]?.installed === false;
      })()`);
      if (uninstalled) break;
    }
    const afterStoreUninstall = await evaluate(`(() => {
      const snapshot = window.__os?.shell.snapshot();
      return {
        view: snapshot?.view ?? null,
        installed: snapshot?.view === "store" ? snapshot.store.items[0]?.installed ?? null : null,
        softkey: snapshot?.softkeys?.left ?? null,
      };
    })()`);
    console.log(`   商店卸载后：${JSON.stringify(afterStoreUninstall)}`);
    if (!uninstalled || afterStoreUninstall.softkey !== "安装") {
      console.error("商店选项页卸载后应留在商店并把条目恢复为“安装”");
      failures += 1;
    }
    await shot("06d-store-uninstalled");
  }

  console.log("8. 设置面板：设备档案自带分辨率（Nokia 6600 176×220 → Sony Ericsson S700 240×320）");
  await evaluate(`(() => {
    document.querySelector('button[aria-label="设置"]')?.click();
    return true;
  })()`);
  await delay(250);
  const fpsShown = await evaluate(`(async () => {
    const toggle = document.querySelector('.settings__switch[aria-labelledby="show-fps-label"]');
    if (!toggle) return null;
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return toggle.getAttribute("aria-checked");
  })()`);
  await delay(150);
  const fpsPosition = await evaluate(`(() => {
    const el = document.querySelector(".device__fps");
    if (!el) return null;
    const style = getComputedStyle(el);
    return { left: style.left, right: style.right, top: style.top, text: el.textContent?.trim() ?? "" };
  })()`);
  console.log(`   FPS 开关：${fpsShown}，位置：left=${fpsPosition?.left}, right=${fpsPosition?.right}, top=${fpsPosition?.top}`);
  if (
    !fpsPosition ||
    fpsPosition.left === "auto" ||
    fpsPosition.top === "auto" ||
    !/^FPS\s*\d+$/.test(fpsPosition.text)
  ) {
    console.error("FPS 开启后应位于页面左上角且只显示模拟器 IFPS");
    failures += 1;
  }
  const panelShape = await evaluate(`(() => {
    const sections = [...document.querySelectorAll('.settings__section')];
    const titles = sections.map((section) => section.querySelector('h3')?.textContent?.trim() ?? "");
    const gameSection = sections.find((section) => section.querySelector('h3')?.textContent?.trim() === "游戏设置");
    return {
      resolutionGroup: Boolean(document.querySelector('.settings__group[aria-label="屏幕分辨率"]')),
      fontSection: titles.includes("字体设置"),
      zoomGroup: Boolean(document.querySelector('.settings__group[aria-label="缩放"]')),
      zoomLabels: [...document.querySelectorAll('.settings__group[aria-label="缩放"] button')].map((button) => button.textContent?.trim() ?? ""),
      audioLabels: [...document.querySelectorAll('.settings__group[aria-label="音频风格"] button')].map((button) => button.textContent?.trim() ?? ""),
      toolbarZoomSelect: Boolean(document.querySelector('.toolbar select[aria-label="缩放"]')),
      networkSection: titles.includes("网络"),
      sectionTitles: titles,
      gameSpeedInGameSection: Boolean(gameSection?.querySelector('.settings__group[aria-label="游戏速度"]')),
      logicRateInGameSection: Boolean(gameSection?.querySelector('.settings__group[aria-label="逻辑帧率"]')),
    };
  })()`);
  console.log(`   设置面板结构：${JSON.stringify(panelShape)}`);
  if (panelShape.resolutionGroup || panelShape.toolbarZoomSelect || !panelShape.fontSection || !panelShape.zoomGroup) {
    console.error("设置面板结构不符合要求：分辨率独立切换应移除，字体独立分组，缩放为设置面板按钮组");
    failures += 1;
  }
  if (panelShape.networkSection) {
    console.error("设置面板不应再提供网络授权分组");
    failures += 1;
  }
  if (panelShape.zoomLabels.includes("0.5×")) {
    console.error(`缩放按钮组不应提供 0.5×，实际：${JSON.stringify(panelShape.zoomLabels)}`);
    failures += 1;
  }
  if (panelShape.audioLabels.join(",") !== "现代,复古,8Bit,NES,GBA") {
    console.error(`音频风格应提供现代、复古、8Bit、NES、GBA，实际：${JSON.stringify(panelShape.audioLabels)}`);
    failures += 1;
  }
  const modeSectionIndex = panelShape.sectionTitles.indexOf("运行模式");
  const gameSectionIndex = panelShape.sectionTitles.indexOf("游戏设置");
  const audioSectionIndex = panelShape.sectionTitles.indexOf("音效设置");
  if (
    modeSectionIndex < 0 ||
    gameSectionIndex !== modeSectionIndex + 1 ||
    audioSectionIndex !== gameSectionIndex + 1 ||
    !panelShape.gameSpeedInGameSection ||
    !panelShape.logicRateInGameSection
  ) {
    console.error("设置面板应在运行模式与音效设置之间提供游戏设置，包含游戏速度与逻辑帧率");
    failures += 1;
  }
  const modeState = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="运行模式"]');
    return group
      ? [...group.querySelectorAll("button")].map((item) => ({
          label: item.textContent?.trim() ?? "",
          pressed: item.getAttribute("aria-pressed") === "true",
        }))
      : null;
  })()`);
  console.log(`   运行模式按钮：${JSON.stringify(modeState)}`);
  if (
    !modeState ||
    modeState.length !== 2 ||
    modeState[0]?.label !== "OS 模式" ||
    modeState[0]?.pressed !== true ||
    modeState[1]?.label !== "直接模式" ||
    modeState[1]?.pressed !== false
  ) {
    console.error("设置面板应提供 OS 模式 / 直接模式切换，且当前 OS 模式应选中");
    failures += 1;
  }
  const zoomPicked = await clickSettingButton("缩放", "1.5×");
  await delay(150);
  const zoomValue = await evaluate(`document.querySelector('.device')?.style.zoom ?? null`);
  if (!zoomPicked || !String(zoomValue).includes("1.5")) {
    console.error(`设置面板缩放按钮组未生效：picked=${zoomPicked}, zoom=${zoomValue}`);
    failures += 1;
  }
  await clickSettingButton("缩放", "1×");
  await delay(150);
  const pickedNes = await clickSettingButton("音频风格", "NES");
  await delay(100);
  const nesStored = await evaluate(`localStorage.getItem("j2me:audio-style")`);
  if (!pickedNes || nesStored !== "nes") {
    console.error(`音频风格切换到 NES 未生效或未持久化：picked=${pickedNes}, stored=${nesStored}`);
    failures += 1;
  }
  const pickedGba = await clickSettingButton("音频风格", "GBA");
  await delay(100);
  const gbaStored = await evaluate(`localStorage.getItem("j2me:audio-style")`);
  if (!pickedGba || gbaStored !== "gba") {
    console.error(`音频风格切换到 GBA 未生效或未持久化：picked=${pickedGba}, stored=${gbaStored}`);
    failures += 1;
  }
  await clickSettingButton("音频风格", "8Bit");
  await delay(100);

  const speedLabels = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="游戏速度"]');
    return group ? [...group.querySelectorAll("button")].map((item) => item.textContent?.trim()) : null;
  })()`);
  if (!speedLabels || speedLabels.join(",") !== "1×,2×") {
    console.error(`游戏速度应提供 1× / 2× 两档，实际 ${JSON.stringify(speedLabels)}`);
    failures += 1;
  }
  const initialSpeed = await evaluate(`(() => ({
    host: window.__os?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  if (initialSpeed.host !== 1) {
    console.error(`游戏速度默认应为 1×，实际 ${JSON.stringify(initialSpeed)}`);
    failures += 1;
  }
  const pickedTwice = await clickSettingButton("游戏速度", "2×");
  await delay(150);
  const speedTwice = await evaluate(`(() => ({
    host: window.__os?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  console.log(`   游戏速度 2×：${JSON.stringify(speedTwice)}`);
  if (
    !pickedTwice ||
    speedTwice.host !== 2 ||
    speedTwice.stored !== "2"
  ) {
    console.error("游戏速度 2× 未生效或未持久化");
    failures += 1;
  }
  const pickedOnce = await clickSettingButton("游戏速度", "1×");
  await delay(150);
  const speedOnce = await evaluate(`(() => ({
    host: window.__os?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  if (!pickedOnce || speedOnce.host !== 1 || speedOnce.stored !== "1") {
    console.error("游戏速度未切回 1× 或未持久化", speedOnce);
    failures += 1;
  }

  const frameRateLabels = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="逻辑帧率"]');
    return group ? [...group.querySelectorAll("button")].map((item) => item.textContent?.trim()) : null;
  })()`);
  if (
    !frameRateLabels ||
    frameRateLabels.join(",") !== "10 Hz,15 Hz,30 Hz,60 Hz"
  ) {
    console.error(`逻辑帧率应提供 10 / 15 / 30 / 60 Hz 档位，实际 ${JSON.stringify(frameRateLabels)}`);
    failures += 1;
  }
  const initialFrameRate = await evaluate(`window.__os?.logicFrameRate ?? null`);
  if (initialFrameRate !== 60) {
    console.error(`逻辑帧率默认应为 60 Hz，实际 ${JSON.stringify(initialFrameRate)}`);
    failures += 1;
  }
  const pickedLowRate = await clickSettingButton("逻辑帧率", "15 Hz");
  await delay(150);
  const lowRateState = await evaluate(`(() => ({
    host: window.__os?.logicFrameRate ?? null,
    stored: localStorage.getItem("j2me:logic-fps"),
  }))()`);
  console.log(`   逻辑帧率 15 Hz：${JSON.stringify(lowRateState)}`);
  if (!pickedLowRate || lowRateState.host !== 15 || lowRateState.stored !== "15") {
    console.error("逻辑帧率 15 Hz 未生效或未持久化", lowRateState);
    failures += 1;
  }
  const pickedDefaultRate = await clickSettingButton("逻辑帧率", "60 Hz");
  await delay(150);
  const defaultRateState = await evaluate(`(() => ({
    host: window.__os?.logicFrameRate ?? null,
    stored: localStorage.getItem("j2me:logic-fps"),
  }))()`);
  if (
    !pickedDefaultRate ||
    defaultRateState.host !== 60 ||
    defaultRateState.stored !== "60"
  ) {
    console.error("逻辑帧率未切回 60 Hz 或未持久化", defaultRateState);
    failures += 1;
  }

  const pickProfile = async (profileId) => {
    const changed = await evaluate(`(() => {
      const select = document.querySelector('select[aria-label="设备档案"]');
      if (!select) return false;
      select.value = ${JSON.stringify(profileId)};
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return select.value === ${JSON.stringify(profileId)};
    })()`);
    await delay(350);
    return changed;
  };
  const readProfileState = async () =>
    evaluate(`(() => {
      const os = window.__os;
      const canvas = document.querySelector("canvas");
      const session = os?.currentSession;
      return {
        size: os?.screenSize ?? null,
        shellSize: os?.shell.screenSize ?? null,
        canvas: canvas ? [canvas.width, canvas.height] : null,
        canvasStyle: canvas ? [canvas.style.width, canvas.style.height] : null,
        sessionWidth: session?.surface.width ?? null,
        sessionHeight: session?.surface.height ?? null,
        fullscreen: session?.isFullscreen ?? null,
        platform: os?.currentPlatform ?? null,
        deviceProfile: os?.deviceProfile ?? null,
        storedDevice: localStorage.getItem("j2me:device-profile"),
        storedSize: localStorage.getItem("j2me:screen-size"),
      };
    })()`);
  const pickedNokia = await pickProfile("nokia-6600");
  const nokiaState = await readProfileState();
  console.log(`   Nokia 6600 切换结果：${JSON.stringify(nokiaState)}`);
  const nokiaExpectedHeight = nokiaState.fullscreen ? 220 : 172;
  if (
    !pickedNokia ||
    nokiaState.size?.width !== 176 ||
    nokiaState.size?.height !== 220 ||
    nokiaState.shellSize?.width !== 176 ||
    nokiaState.shellSize?.height !== 220 ||
    nokiaState.canvas?.[0] !== 176 ||
    nokiaState.canvas?.[1] !== 220 ||
    nokiaState.canvasStyle?.[0] !== "" ||
    nokiaState.canvasStyle?.[1] !== "" ||
    nokiaState.sessionWidth !== 176 ||
    nokiaState.sessionHeight !== nokiaExpectedHeight ||
    !String(nokiaState.platform ?? "").includes("Nokia6600") ||
    nokiaState.deviceProfile !== "nokia-6600" ||
    nokiaState.storedDevice !== "nokia-6600" ||
    nokiaState.storedSize !== null
  ) {
    console.error("设备档案切换未同步到平台串 / 分辨率 / 会话 / canvas，或残留独立分辨率持久化");
    failures += 1;
  }
  await shot("08-device-nokia-6600");
  const pickedS700 = await pickProfile("sony-ericsson-s700");
  const s700State = await readProfileState();
  console.log(`   S700 切换结果：${JSON.stringify(s700State)}`);
  const s700ExpectedHeight = s700State.fullscreen ? 320 : 272;
  if (
    !pickedS700 ||
    s700State.size?.width !== 240 ||
    s700State.size?.height !== 320 ||
    s700State.shellSize?.width !== 240 ||
    s700State.shellSize?.height !== 320 ||
    s700State.canvas?.[0] !== 240 ||
    s700State.canvas?.[1] !== 320 ||
    s700State.canvasStyle?.[0] !== "" ||
    s700State.canvasStyle?.[1] !== "" ||
    s700State.sessionWidth !== 240 ||
    s700State.sessionHeight !== s700ExpectedHeight ||
    !String(s700State.platform ?? "").includes("SonyEricsson") ||
    s700State.deviceProfile !== "sony-ericsson-s700" ||
    s700State.storedDevice !== "sony-ericsson-s700" ||
    s700State.storedSize !== null
  ) {
    console.error("设备档案切回 S700 未同步到平台串 / 分辨率 / 会话 / canvas，或残留独立分辨率持久化");
    failures += 1;
  }
  await evaluate(`document.querySelector('button[aria-label="关闭设置"]')?.click()`);
  await delay(150);

  console.log("8b. 任务列表：左软键关闭选中任务，主页键清空全部");
  // 刚才的商店卸载销毁了一个会话，这里重新装回 hello-canvas 以凑出两个任务。
  await evaluate(`window.__os?.shell.show("menu")`);
  await delay(150);
  await evaluate(`(async () => {
    const response = await fetch("hello-canvas.jar");
    const bytes = new Uint8Array(await response.arrayBuffer());
    window.__osPendingInstall = window.__os.install(bytes);
    return response.ok;
  })()`);
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "confirm") break;
  }
  await evaluate("window.__os.shell.handleKey(-5)");
  for (let i = 0; i < 50; i += 1) {
    await delay(100);
    const phase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    if (phase === "done" || phase === "error") break;
  }
  await evaluate("window.__os.shell.handleKey(-5)");
  await delay(400);
  const twoTasks = await evaluate(`(async () => {
    const os = window.__os;
    for (const name of ["Hello", "Hello2"]) {
      const index = os.apps.findIndex((app) => app.midletName === name);
      if (index >= 0) await os.launch(index);
    }
    return os.taskCount;
  })()`);
  if (twoTasks !== 2) {
    console.error(`准备两个任务失败，实际 ${twoTasks}`);
    failures += 1;
  }
  const baselineClock = await measureVirtualClock(300);
  console.log(`   1× 虚拟时钟推进：${JSON.stringify(baselineClock)}`);
  if (
    baselineClock.virtualElapsed === null ||
    baselineClock.realElapsed <= 0 ||
    baselineClock.virtualElapsed < baselineClock.realElapsed * 0.5
  ) {
    console.error("1× 下应用运行时虚拟时钟未随逻辑帧推进");
    failures += 1;
  }
  await evaluate(`document.querySelector('button[aria-label="设置"]')?.click()`);
  await delay(250);
  const twicePickedWhileRunning = await clickSettingButton("游戏速度", "2×");
  await delay(150);
  const twiceClock = await measureVirtualClock(300);
  console.log(`   2× 虚拟时钟推进：${JSON.stringify(twiceClock)}`);
  if (
    !twicePickedWhileRunning ||
    twiceClock.virtualElapsed === null ||
    twiceClock.virtualElapsed < twiceClock.realElapsed * 1.5
  ) {
    console.error("2× 下应用运行时虚拟时钟未按倍速推进");
    failures += 1;
  }
  await clickSettingButton("游戏速度", "1×");
  await delay(150);
  await evaluate(`document.querySelector('button[aria-label="关闭设置"]')?.click()`);
  await delay(150);
  await evaluate(`document.querySelector('button[aria-label="任务列表"]')?.click()`);
  await delay(300);
  const tasksViewForClear = await evaluate("window.__os?.shell.currentView ?? null");
  if (tasksViewForClear !== "tasks") {
    console.error("重新进入任务列表失败");
    failures += 1;
  }
  await evaluate("window.__os?.shell.handleKey(-6)");
  await delay(400);
  const closedState = await evaluate(`(() => ({
    view: window.__os?.shell.currentView ?? null,
    tasks: window.__os?.taskCount ?? -1,
    rows: window.__os?.shell.currentTasks?.length ?? -1,
    left: window.__os?.shell.snapshot()?.softkeys?.left ?? null,
  }))()`);
  console.log(`   左软键关闭后：${JSON.stringify(closedState)}`);
  if (
    closedState.view !== "tasks" ||
    closedState.tasks !== 1 ||
    closedState.rows !== 1 ||
    closedState.left !== "关闭"
  ) {
    console.error("左软键关闭选中任务后任务列表状态不正确");
    failures += 1;
  }
  await evaluate(`document.querySelector('button[aria-label="主页"]')?.click()`);
  await delay(400);
  const clearedState = await evaluate(`(() => ({
    view: window.__os?.shell.currentView ?? null,
    tasks: window.__os?.taskCount ?? -1,
    rows: window.__os?.shell.currentTasks?.length ?? -1,
    foreground: window.__os?.foregroundTaskId ?? null,
  }))()`);
  console.log(`   主页键清空后：${JSON.stringify(clearedState)}`);
  if (
    clearedState.view !== "tasks" ||
    clearedState.tasks !== 0 ||
    clearedState.rows !== 0 ||
    clearedState.foreground !== null
  ) {
    console.error("主页键清空后任务列表或前台引用不正确");
    failures += 1;
  }
  await evaluate("window.__os?.shell.handleKey(-7)");
  await delay(300);
  const afterClearBack = await evaluate("window.__os?.shell.currentView ?? null");
  console.log(`   清空后返回视图：${afterClearBack}`);
  if (afterClearBack !== "menu") {
    console.error("清空全部任务后返回应回到主菜单");
    failures += 1;
  }

  console.log("8c. OS 设置页：应用排序在按时间 / 按名称间切换并持久化");
  const sortState = await evaluate(`(async () => {
    const os = window.__os;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // 直接塞入有明确启动时间的条目，避免依赖前面安装流程留下的应用数量。
    const uid = "sort-test";
    const seed = [
      { midletName: "Zeta", lastLaunched: 300, midletIndex: 0 },
      { midletName: "alpha", lastLaunched: 200, midletIndex: 1 },
      { midletName: "Beta", lastLaunched: 100, midletIndex: 2 },
    ];
    for (const item of seed) {
      await os.storage.putApp({
        id: uid + ":" + item.midletIndex,
        uid,
        midletName: item.midletName,
        vendor: "测试",
        version: "1.0",
        className: "HelloCanvas",
        midletIndex: item.midletIndex,
        installedAt: 1,
        lastLaunched: item.lastLaunched,
      });
    }
    await os.load();
    os.shell.show("standby");
    os.shell.handleKey(-7);
    await wait(250);
    const readItems = () => os.shell.snapshot().settings?.items ?? [];
    const sortAt = () => readItems().findIndex((item) => item.key === "menuSort");
    const before = readItems()[sortAt()]?.value ?? null;
    const timeOrder = os.shell.apps.map((cell) => cell.label).filter((label) => ["Zeta", "alpha", "Beta"].includes(label));
    os.shell.activate("settings", sortAt());
    await wait(350);
    const toggled = readItems()[sortAt()]?.value ?? null;
    const nameOrder = os.shell.apps.map((cell) => cell.label).filter((label) => ["Zeta", "alpha", "Beta"].includes(label));
    os.shell.handleKey(-7);
    await wait(150);
    os.shell.handleKey(-7);
    await wait(250);
    const reopened = readItems()[sortAt()]?.value ?? null;
    os.shell.activate("settings", sortAt());
    await wait(350);
    const restored = readItems()[sortAt()]?.value ?? null;
    os.shell.handleKey(-7);
    for (const item of seed) await os.storage.deleteApp(uid + ":" + item.midletIndex);
    await os.load();
    return { before, toggled, reopened, restored, timeOrder, nameOrder };
  })()`);
  console.log(`   排序：${JSON.stringify(sortState)}`);
  if (
    sortState.before !== "按时间" ||
    sortState.toggled !== "按名称" ||
    sortState.reopened !== "按名称" ||
    sortState.restored !== "按时间" ||
    sortState.timeOrder.join(",") !== "Zeta,alpha,Beta" ||
    sortState.nameOrder.join(",") !== "alpha,Beta,Zeta"
  ) {
    console.error("OS 设置页应用排序切换、持久化或按名称刷新菜单顺序未生效");
    failures += 1;
  }

  const errors = await evaluate("window.__osErrors ? window.__osErrors.length : 0");
  console.log(`9. 控制台错误数：${errors}`);

    if (errors > 0) {
      console.error("存在运行时错误，验收失败");
      failures += 1;
    }
    ctx.check(
      "OS 外壳全流程验收通过",
      failures === 0,
      failures > 0 ? `${failures} 项断言失败` : undefined,
    );
    return { data: { failures } };
  },
};
