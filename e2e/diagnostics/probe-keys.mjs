import { mkdirSync } from "node:fs";
import { delay } from "../lib/util.mjs";
import { captureCanvasPng, loadJarViaFileInput } from "../lib/pixels.mjs";
import { romPath } from "../lib/roms.mjs";

const CANDIDATES = [
  { key: "-5", label: "FIRE(-5)" },
  { key: "-6", label: "SOFT_LEFT(-6)" },
  { key: "-7", label: "SOFT_RIGHT(-7)" },
  { key: "53", label: "ASCII '5'(53)" },
  { key: "13", label: "ENTER(13)" },
  { key: "32", label: "SPACE(32)" },
  { key: "10", label: "LF(10)" },
];

export default {
  id: "probe-keys",
  group: "diagnostics",
  title: "诊断：主菜单逐键试探",
  timeoutMs: 120_000,
  requires: { web: true, chrome: true, roms: ["彩虹城堡2-魔界双星篇"] },
  async run(ctx) {
    mkdirSync(ctx.outDir, { recursive: true });
    const romName = process.env.PROBE_ROM ?? "彩虹城堡2-魔界双星篇";
    const splashSteps = Number(process.env.PROBE_SPLASH_STEPS ?? 12);
    const jarPath = romPath(romName);
    const base = await ctx.ensureWeb();
    const { client } = await ctx.launchBrowser();
    const { send, evaluate } = client;
    await send("Page.enable");
    await send("DOM.enable");
    await send("Runtime.enable");

    const press = async (key, holdMs = 140) => {
      await evaluate(
        `(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
      );
      await delay(holdMs);
      await evaluate(
        `(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
      );
      await delay(150);
    };

    const snapshot = (name) =>
      evaluate(`(() => {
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

    const diffRatio = (baseName, target) =>
      evaluate(`(() => {
        const a = window.__probeFrames[${JSON.stringify(baseName)}];
        const b = window.__probeFrames[${JSON.stringify(target)}];
        if (!a || !b) return -1;
        let changed = 0;
        const total = a.length / 4;
        for (let i = 0; i < a.length; i += 4) {
          if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed += 1;
        }
        return changed / total;
      })()`);

    console.log(`装载 ${romName}`);
    await send("Page.navigate", { url: base });
    await delay(1800);
    await loadJarViaFileInput(client, jarPath);
    await delay(2500);
    for (let index = 0; index < splashSteps; index += 1) {
      await press("-5");
      await delay(1200);
    }
    await captureCanvasPng(client, ctx.outDir, "00-menu-before", { scale: 2 });
    await snapshot("menu");
    await delay(1200);
    await snapshot("idle");
    const idleRatio = await diffRatio("menu", "idle");
    console.log(`到达主菜单；空转 1.2s 的像素差异基线 = ${(idleRatio * 100).toFixed(2)}%`);

    const probes = [];
    for (const candidate of CANDIDATES) {
      await press(candidate.key);
      await delay(1200);
      await snapshot("after");
      const ratio = await diffRatio("menu", "after");
      const entered = ratio > Math.max(0.2, idleRatio * 5);
      probes.push({ label: candidate.label, ratio, entered });
      console.log(
        `${candidate.label.padEnd(18)} → 差异 ${(ratio * 100).toFixed(2)}%  ${
          entered ? "★ 界面明显变化（可能已进入游戏）" : "（仅动画级变化）"
        }`,
      );
      await captureCanvasPng(
        client,
        ctx.outDir,
        `probe-${candidate.label.replace(/[^\w-]/g, "_")}`,
        { scale: 2 },
      );
      if (entered) {
        console.log("   ↑ 这个键让界面整体切换，停止试探");
        break;
      }
    }
    const log = await evaluate("window.__keyLog ? window.__keyLog.slice(-12) : null");
    console.log(`按键记录（若页面暴露）：${JSON.stringify(log)}`);
    ctx.artifact(ctx.outDir);
    return { data: { romName, idleRatio, probes, keyLog: log } };
  },
};
