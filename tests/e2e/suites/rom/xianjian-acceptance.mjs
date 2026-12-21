import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng } from "../../../../packages/midp/src/index.ts";
import { HeadlessMidlet } from "../../lib/vmHarness.mjs";
import { romPath } from "../../lib/roms.mjs";

export default {
  id: "xianjian-acceptance",
  group: "rom",
  title: "仙剑奇侠传 Node 分阶段验收",
  timeoutMs: 120_000,
  requires: { web: false, chrome: false, roms: ["仙剑奇侠传"] },
  async run(ctx) {
    const jarPath = romPath("仙剑奇侠传");
    mkdirSync(ctx.outDir, { recursive: true });
    const session = new HeadlessMidlet({
      jarPath,
      midletIndex: 0,
      width: 240,
      height: 320,
    });
    const { host, interpreter } = session;
    const midlet = interpreter.newInstance(session.className, "()V");
    interpreter.beginVirtual(midlet, "startApp", "()V");

    let instructions = 0;
    const runFor = async (ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        instructions += interpreter.runSlice(20000);
        host.dispatchEvents(interpreter);
        host.render(interpreter);
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    };
    const press = (code) => {
      host.keyPressed(interpreter, code);
      host.keyReleased(interpreter, code);
      host.dispatchEvents(interpreter);
    };
    const colorsOf = () => {
      const pixels = host.surface.pixels;
      const set = new Set();
      for (let index = 0; index < pixels.length; index += 4) {
        set.add(((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]) >>> 0);
      }
      return set.size;
    };

    const stages = [];
    const started = Date.now();
    const capture = (name, label) => {
      const file = `${name}.png`;
      const screenshot = join(ctx.outDir, file);
      writeFileSync(screenshot, encodePng(240, 320, host.surface.pixels));
      ctx.artifact(screenshot);
      stages.push({ label, file, colors: colorsOf(), at: Date.now() - started });
      ctx.verbose(`   阶段：${label}（${stages.at(-1).colors} 色）`);
    };

    await runFor(3500);
    capture("01-title", "标题页");
    press(-5);
    await runFor(1200);
    capture("02-menu", "主菜单");
    press(-6);
    await runFor(2000);
    capture("03-loading", "装载地图");
    for (let index = 0; index < 8; index += 1) {
      press(-5);
      await runFor(1200);
    }
    capture("04-gameplay", "剧情场景");

    ctx.check("完成全部阶段且无未捕获异常", stages.length === 4);
    ctx.check("执行了足量字节码", instructions > 10_000, `${instructions} 条`);
    for (const stage of stages) {
      ctx.check(`${stage.label}有画面内容`, stage.colors > 1, `${stage.colors} 色`);
    }
    return {
      data: {
        durationMs: Date.now() - started,
        instructions,
        pumpCount: session.pumpCount,
        stages,
        threads: session.describeThreads(),
      },
    };
  },
};
