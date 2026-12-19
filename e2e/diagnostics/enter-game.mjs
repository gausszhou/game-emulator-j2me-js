import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { delay } from "../lib/util.mjs";
import { captureCanvasPng, loadJarViaFileInput } from "../lib/pixels.mjs";
import { romPath } from "../lib/roms.mjs";

const GAMES = [
  { id: "rbc1", label: "彩虹城堡1", rom: "彩虹城堡1-七彩宝石篇" },
  { id: "rbc2", label: "彩虹城堡2", rom: "彩虹城堡2-魔界双星篇" },
  { id: "rbc3", label: "彩虹城堡3", rom: "彩虹城堡3-命运的征程" },
];

export default {
  id: "enter-game",
  group: "diagnostics",
  title: "诊断：彩虹城堡连续推进逐帧留证",
  timeoutMs: 180_000,
  requires: { web: true, chrome: true, roms: GAMES.map((game) => game.rom) },
  async run(ctx) {
    mkdirSync(ctx.outDir, { recursive: true });
    const base = await ctx.ensureWeb();
    const { client } = await ctx.launchBrowser();
    const { send, evaluate } = client;
    await send("Page.enable");
    await send("DOM.enable");
    await send("Runtime.enable");

    const press = async (key, holdMs = 90) => {
      await evaluate(
        `(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
      );
      await delay(holdMs);
      await evaluate(
        `(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
      );
      await delay(120);
    };

    const fingerprint = () =>
      evaluate(`(() => {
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

    const report = [];
    for (const game of GAMES) {
      const entry = { id: game.id, label: game.label, frames: [], stuckAt: null, inGame: false };
      try {
        await send("Page.navigate", { url: base });
        await delay(1800);
        await loadJarViaFileInput(client, romPath(game.rom));
        await delay(2500);
        entry.frames.push({
          step: "title",
          shot: await captureCanvasPng(client, ctx.outDir, `${game.id}-00-title`, { scale: 2 }),
        });
        let previous = await fingerprint();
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
            shot: await captureCanvasPng(
              client,
              ctx.outDir,
              `${game.id}-${String(index).padStart(2, "0")}-confirm`,
              { scale: 2 },
            ),
            changed,
          });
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
        `${entry.label}: 帧 ${entry.frames.length}，${
          entry.stuckAt === null ? "持续有变化" : `第 ${entry.stuckAt} 次确认后画面不再变化`
        }${entry.failure ? `，失败：${entry.failure}` : ""}`,
      );
      ctx.check(`${entry.label}诊断采集完成`, !entry.failure, entry.failure);
    }
    const reportPath = join(ctx.outDir, "report.json");
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    ctx.artifact(reportPath);
    return { data: { report } };
  },
};
