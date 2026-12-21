import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { delay } from "../../lib/util.mjs";
import { BRIGHTNESS_PROBE, captureCanvasPng } from "../../lib/pixels.mjs";
import { romPath } from "../../lib/roms.mjs";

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

export default {
  id: "rbc-acceptance",
  group: "rom",
  title: "彩虹城堡三款进游戏验收",
  timeoutMs: 420_000,
  requires: {
    web: true,
    chrome: true,
    roms: targets.map((target) => target.rom),
  },
  async run(ctx) {
    mkdirSync(ctx.outDir, { recursive: true });
    const baseUrl = new URL((await ctx.ensureWeb()).url);
    baseUrl.searchParams.set("os", "0");
    const origin = baseUrl.origin;
    const { client } = await ctx.launchBrowser();
    const { send, evaluate } = client;
    await send("Page.enable");
    await send("DOM.enable");
    await send("Runtime.enable");

    const capture = async (name) => {
      await captureCanvasPng(client, ctx.outDir, name, { scale: 2 });
      ctx.artifact(join(ctx.outDir, `${name}.png`));
    };
    const tap = async () => {
      await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
      await delay(200);
      await evaluate(`window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }))`);
    };

    const report = [];
    for (const target of targets) {
      const rom = target.rom;
      const jar = romPath(rom);
      await send("Storage.clearDataForOrigin", {
        origin,
        storageTypes: "indexeddb,localstorage",
      });
      const pageUrl = new URL(baseUrl);
      pageUrl.searchParams.set("e2e", `${rom}:${Date.now()}`);
      await send("Page.navigate", { url: pageUrl.toString() });
      const marker = pageUrl.searchParams.get("e2e");
      for (let attempt = 0; attempt < 100; attempt += 1) {
        await delay(200);
        const loaded = await evaluate(
          `location.search.includes(${JSON.stringify(marker)}) && document.readyState === "complete"`,
        );
        if (loaded) break;
      }
      for (let attempt = 0; attempt < 25; attempt += 1) {
        if (await evaluate("Boolean(window.__os)")) break;
        await delay(200);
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
          await delay(200);
          const installed = await evaluate("window.__os?.shell.apps.length ?? 0");
          if (installed > 0) break;
        }
        await evaluate("window.__os.shell.handleKey(-6);");
        await delay(300);
        await evaluate("window.__os.shell.handleKey(-5);");
        for (let attempt = 0; attempt < 50; attempt += 1) {
          await delay(100);
          if (await evaluate("Boolean(window.__os?.currentSession)")) break;
        }
        await delay(10500);
      } else {
        await delay(13000);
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
        await delay(3200);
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
      ctx.check(
        `${rom}进入游戏画面`,
        entered,
        entered ? `标题非黑像素 ${title.bright}` : failReason,
      );
    }

    return {
      data: {
        results: report.map((entry) => ({
          rom: entry.rom,
          passed: entry.passed,
          failReason: entry.failReason,
          titleBright: entry.titleBright,
          steps: entry.steps,
        })),
      },
    };
  },
};
