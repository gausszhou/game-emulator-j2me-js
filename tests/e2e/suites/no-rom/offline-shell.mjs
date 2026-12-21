import { mkdir, writeFile } from "node:fs/promises";
import { delay } from "../../lib/util.mjs";

/**
 * 离线应用外壳验收。
 *
 * 关键路径：首次在线访问完成预缓存 → 刷新让页面被 Service Worker 接管 →
 * 装一个会写入 IndexedDB 的游戏 → CDP 断网并刷新 → 外壳与已安装游戏仍可运行。
 * 最后用 `?sw=0` 验证应急注销与缓存清理。
 */
export default {
  id: "offline-shell",
  group: "no-rom",
  title: "Service Worker 离线外壳验收",
  timeoutMs: 180_000,
  requires: { web: true, chrome: true, roms: [] },
  async run(ctx) {
    const shots = ctx.outDir;
    const base = new URL((await ctx.ensureWeb()).url);
    base.searchParams.set("os", "1");
    const appUrl = base.toString();
    const cleanupUrl = new URL(appUrl);
    cleanupUrl.searchParams.set("sw", "0");
    await mkdir(shots, { recursive: true });

    const { client } = await ctx.launchBrowser({ windowSize: "800,700" });
    const { send, evaluate, waitFor } = client;

    function expect(condition, message, detail) {
      ctx.check(message, condition, detail);
      if (!condition) {
        throw new Error(
          detail === undefined ? message : `${message}：${JSON.stringify(detail)}`,
        );
      }
    }

    async function screenshot(name) {
      const dataUrl = await evaluate(`(() => {
        const el = document.querySelector("canvas");
        return el ? el.toDataURL("image/png") : null;
      })()`);
      if (!dataUrl) return;
      await writeFile(`${shots}/${name}.png`, Buffer.from(dataUrl.split(",")[1] ?? "", "base64"));
      ctx.artifact(`${shots}/${name}.png`);
    }

    // 1. 在线首次访问，等待 Service Worker 激活并完成预缓存。
    await send("Page.navigate", { url: appUrl });
    await waitFor(
      "navigator.serviceWorker.getRegistration().then((registration) => Boolean(registration?.active))",
      "Service Worker 激活",
      60_000,
      200,
    );
    expect(true, "首次访问后 Service Worker 已激活并缓存外壳");

    // 2. 重新导航一次，确保当前页面处于 Service Worker 控制之下。
    // 无头 Chrome 下 Page.reload({ ignoreCache: true }) 后 controller 仍可能为空；
    // 同 URL 导航会走正常的 fetch 事件并让新激活的 worker 接管。
    await send("Page.navigate", { url: appUrl });
    await waitFor(
      "Boolean(navigator.serviceWorker.controller)",
      "Service Worker 接管页面",
      20_000,
      100,
    );

    const cacheState = await evaluate(`(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith("j2me-shell-"));
      names.sort((left, right) => right.localeCompare(left));
      if (names.length === 0) return { names, paths: [] };
      const cache = await caches.open(names[0]);
      const requests = await cache.keys();
      return {
        names,
        paths: requests.map((request) => new URL(request.url).pathname),
      };
    })()`);
    const paths = cacheState.paths;
    expect(cacheState.names.length >= 1, "存在 j2me-shell 缓存", cacheState.names);
    expect(paths.includes("/index.html"), "预缓存包含 index.html", paths);
    expect(paths.includes("/samples.json"), "预缓存包含样机清单", paths);
    expect(paths.includes("/hello-canvas.jar"), "预缓存包含内置示例 JAR", paths);
    expect(paths.some((path) => path.startsWith("/assets/")), "预缓存包含构建资源", paths);
    expect(paths.some((path) => path.startsWith("/fonts/")), "预缓存包含字体", paths);
    expect(paths.some((path) => path.startsWith("/store-icons/")), "预缓存包含商店图标", paths);
    expect(paths.every((path) => !path.endsWith(".map")), "预缓存排除 sourcemap", paths);
    expect(!paths.includes("/sw.js"), "Service Worker 不自缓存", paths);

    // 3. 等 OS 外壳就绪，安装 hello-canvas；它会写入 IndexedDB 游戏库。
    await waitFor("Boolean(window.__os?.shell)", "OS 外壳加载", 30_000);
    const installStarted = await evaluate(`(async () => {
      const os = window.__os;
      if (!os) return "no-hook";
      const response = await fetch("hello-canvas.jar");
      if (!response.ok) return "no-jar";
      const bytes = new Uint8Array(await response.arrayBuffer());
      window.__osPendingInstall = os.install(bytes);
      return "confirming";
    })()`);
    expect(installStarted === "confirming", "安装对话框启动", installStarted);

    await waitFor(
      "window.__os?.shell.currentInstall?.phase === 'confirm'",
      "等待安装确认",
      10_000,
    );
    await evaluate("window.__os.shell.handleKey(-5)");
    await waitFor(
      "['done', 'error'].includes(window.__os?.shell.currentInstall?.phase)",
      "等待安装完成",
      15_000,
    );
    const installPhase = await evaluate("window.__os?.shell.currentInstall?.phase ?? null");
    expect(installPhase === "done", "hello-canvas 安装成功", installPhase);
    await evaluate("window.__os.shell.handleKey(-5)");
    await delay(400);
    const appCount = await evaluate("window.__os?.shell.apps.length ?? 0");
    expect(appCount >= 1, "游戏已进入 IndexedDB 游戏库", appCount);

    // 4. CDP 完全断网后刷新，页面必须由 Service Worker 从缓存提供。
    await send("Network.enable");
    await send("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
    await send("Page.navigate", { url: appUrl });
    await waitFor("Boolean(window.__os?.shell)", "离线外壳重新加载", 30_000);
    await waitFor(
      "(window.__os?.shell.apps.length ?? 0) >= 1",
      "离线读取已安装游戏",
      15_000,
    );

    const offlineView = await evaluate("window.__os?.shell.currentView ?? null");
    expect(offlineView === "standby" || offlineView === "menu", "离线进入 OS 外壳", offlineView);

    const launchResult = await evaluate(`(async () => {
      const os = window.__os;
      if (!os) return "no-hook";
      await os.launch(0);
      return os.currentSession ? "started" : "failed";
    })()`);
    expect(launchResult === "started", "离线启动已安装游戏", launchResult);
    await waitFor(
      "window.__os?.shell.currentView === 'app' && Boolean(window.__os?.currentSession)",
      "离线游戏进入应用视图",
      15_000,
    );
    const clockBefore = await evaluate("window.__os?.virtualNow?.() ?? null");
    await delay(400);
    const clockAfter = await evaluate("window.__os?.virtualNow?.() ?? null");
    expect(
      typeof clockBefore === "number" &&
        typeof clockAfter === "number" &&
        clockAfter > clockBefore,
      "离线游戏虚拟时钟继续推进",
      { clockBefore, clockAfter },
    );
    await screenshot("offline-running");

    // 5. 恢复网络，用应急开关注销并清理缓存。
    await send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await send("Page.navigate", { url: cleanupUrl.toString() });
    await waitFor(
      "navigator.serviceWorker.getRegistrations().then((registrations) => registrations.length === 0)",
      "?sw=0 注销 Service Worker",
      20_000,
      200,
    );
    const cleanupState = await evaluate(`(async () => ({
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
      controller: Boolean(navigator.serviceWorker.controller),
      caches: (await caches.keys()).filter((name) => name.startsWith("j2me-shell-")),
    }))()`);
    expect(cleanupState.registrations === 0, "Service Worker 注册已清理", cleanupState);
    expect(cleanupState.caches.length === 0, "离线外壳缓存已清理", cleanupState);

    await screenshot("cleanup-page");
    console.log("   离线刷新、已安装游戏启动与 ?sw=0 清理通过");
  },
};
