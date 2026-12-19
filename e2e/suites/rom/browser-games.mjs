import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { delay } from "../../lib/util.mjs";
import { captureCanvasPng, loadJarViaFileInput } from "../../lib/pixels.mjs";
import { romPath } from "../../lib/roms.mjs";

const GAMES = [
  {
    id: "xianjian",
    label: "仙剑奇侠传",
    rom: "仙剑奇侠传",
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
    rom: "彩虹城堡1-七彩宝石篇",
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
    rom: "彩虹城堡2-魔界双星篇",
    script: [
      { wait: 5000, shot: "01-title" },
      { key: "-5" },
      { wait: 2000, shot: "02-menu" },
    ],
  },
  {
    id: "rbc3",
    label: "彩虹城堡3",
    rom: "彩虹城堡3-命运的征程",
    script: [
      { wait: 6000, shot: "01-title" },
      { key: "-5" },
      { wait: 2000, shot: "02-menu" },
    ],
  },
];

const KEYS = {
  "-1": "ArrowUp",
  "-2": "ArrowDown",
  "-3": "ArrowLeft",
  "-4": "ArrowRight",
  "-5": "Enter",
  "-6": "F1",
  "-7": "F2",
};

async function press(client, code, holdMs = 1200) {
  const key = KEYS[String(code)] ?? String.fromCharCode(Number(code));
  await client.evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await delay(holdMs);
  await client.evaluate(
    `(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: ${JSON.stringify(key)}, bubbles: true })); return 1; })()`,
  );
  await delay(120);
}

export default {
  id: "browser-games",
  group: "rom",
  title: "四款游戏浏览器端到端验收",
  timeoutMs: 300_000,
  requires: {
    web: true,
    chrome: true,
    roms: GAMES.map((game) => game.rom),
  },
  async run(ctx) {
    mkdirSync(ctx.outDir, { recursive: true });
    const base = (await ctx.ensureWeb()).url;
    const { client } = await ctx.launchBrowser();
    const { send, evaluate } = client;
    await send("Page.enable");
    await send("DOM.enable");
    await send("Runtime.enable");

    const report = [];
    for (const game of GAMES) {
      const entry = { id: game.id, label: game.label, shots: [], errors: [], diagnostics: null, fps: [] };
      try {
        await send("Page.navigate", { url: base });
        await delay(1800);
        await loadJarViaFileInput(client, romPath(game.rom));
        await delay(2000);
        for (const step of game.script) {
          if (step.key !== undefined) await press(client, step.key);
          if (step.mash !== undefined) {
            for (let index = 0; index < (step.times ?? 5); index += 1) {
              await press(client, step.mash, 400);
              await delay(step.gap ?? 1200);
            }
          }
          if (step.wait) await delay(step.wait);
          if (step.shot) {
            const name = await captureCanvasPng(client, ctx.outDir, `${game.id}-${step.shot}`, {
              scale: 2,
            });
            entry.shots.push(name);
            ctx.artifact(join(ctx.outDir, `${game.id}-${step.shot}.png`));
          }
          const fps = await evaluate("window.__j2me?.fps ?? null");
          if (typeof fps === "number") entry.fps.push(Math.round(fps));
        }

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
        entry.errors.push(error instanceof Error ? error.message : String(error));
      }
      report.push(entry);
      const save = entry.save;
      console.log(
        `${game.label}: 截图 ${entry.shots.length} 张，诊断错误 ${entry.errors.length} 个` +
          (entry.fps.length ? `，FPS ${entry.fps.join("/")}` : "") +
          (save ? `，存档 写${save.writes}/建${save.creates}/读${save.reads}` : ""),
      );
      ctx.check(
        `${game.label}`,
        entry.errors.length === 0 && entry.shots.length > 0,
        entry.errors.length ? entry.errors.join("；") : `截图 ${entry.shots.length} 张`,
      );
    }
    const reportPath = resolve(ctx.outDir, "report.json");
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    ctx.artifact(reportPath);
    return { data: { games: report } };
  },
};
