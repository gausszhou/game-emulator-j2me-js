import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { delay } from "../../lib/util.mjs";
import { captureCanvasPng } from "../../lib/pixels.mjs";
import { romPath } from "../../lib/roms.mjs";

export default {
  id: "browser-xianjian",
  group: "rom",
  title: "仙剑奇侠传浏览器分阶段与 30 秒长跑",
  timeoutMs: 120_000,
  requires: { web: true, chrome: true, roms: ["仙剑奇侠传"] },
  async run(ctx) {
    mkdirSync(ctx.outDir, { recursive: true });
    const server = await ctx.ensureWeb();
    server.addFile("/xianjian.jar", romPath("仙剑奇侠传"));
    const { client } = await ctx.launchBrowser();
    const { send, evaluate } = client;
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.navigate", {
      url: `${server.url}?theme=nokia216&jar=/xianjian.jar&v=${Date.now()}`,
    });
    await delay(9000);

    const fps = async () => Number(await evaluate("String(window.__j2me?.ifps ?? -1)"));
    const status = async () => evaluate('document.querySelector(".status")?.textContent');

    const shot = async (name) => {
      await captureCanvasPng(client, ctx.outDir, name, { scale: 2 });
      ctx.artifact(join(ctx.outDir, `${name}.png`));
    };
    const press = async (key) => {
      const raw = await evaluate(
        `(()=>{const el=document.querySelector('g[data-key="${key}"]'); if(!el) return "missing"; const b=el.getBoundingClientRect(); return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2});})()`,
      );
      if (raw === "missing") return false;
      const { x, y } = JSON.parse(raw);
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        clickCount: 1,
      });
      await delay(120);
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        clickCount: 1,
      });
      return true;
    };

    const log = [];
    const mark = async (label, name) => {
      const frameRate = await fps();
      const currentStatus = await status();
      await shot(name);
      log.push({ label, fps: frameRate, status: currentStatus });
      console.log(`${label.padEnd(14)} FPS=${frameRate} status=${currentStatus}`);
    };

    await mark("标题页", "01-title");
    await press("-5");
    await delay(1500);
    await mark("主菜单", "02-menu");
    await press("-4");
    await delay(700);
    await mark("菜单右移", "03-menu-right");
    await press("-3");
    await delay(700);
    await press("-6");
    await delay(2500);
    await mark("装载地图", "04-loading");
    for (let index = 0; index < 6; index += 1) {
      await press("-5");
      await delay(1800);
    }
    await mark("剧情对话1", "05-story-1");
    for (let index = 0; index < 6; index += 1) {
      await press("-5");
      await delay(1800);
    }
    await mark("剧情对话2", "06-story-2");

    let minFps = Number.POSITIVE_INFINITY;
    let samples = 0;
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      await delay(1000);
      const value = await fps();
      if (value >= 0) {
        samples += 1;
        minFps = Math.min(minFps, value);
      }
    }
    await mark("30秒长跑后", "07-stable");
    console.log(`30 秒长跑：${samples} 个采样，最低 FPS=${minFps}`);

    const diag = JSON.parse(
      await evaluate(
        '(()=>{const d=window.__j2meDiag; if(!d) return "null"; const e=d.snapshot(); const by={}; for(const x of e) by[x.category]=(by[x.category]||0)+1; return JSON.stringify({total:d.count(), by, errors:e.filter(x=>x.level==="error").map(x=>x.category+": "+x.message)});})()',
      ),
    );
    console.log("诊断:", diag);
    ctx.check("完成各阶段并生成截图", log.length === 7, `${log.length} 个阶段`);
    ctx.check("30 秒长跑 FPS 有效", samples > 0 && minFps > 0, `采样 ${samples}，最低 ${minFps}`);
    ctx.check(
      "无诊断错误",
      !diag || (Array.isArray(diag.errors) ? diag.errors.length === 0 : true),
      diag?.errors,
    );
    return { data: { stages: log, minFps, diag } };
  },
};
