import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Interpreter, Jar, Runtime, Suite } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

/** 本地免费 JAR；fixture 不进仓库，缺失时整组跳过。 */
const SAMPLES: { name: string; paths: string[] }[] = [
  { name: "FlappyPlane", paths: [".tmp/flappy/flappy-plane.jar"] },
  { name: "Shooter", paths: [".tmp/roms/free/shooter-fixed.jar"] },
  { name: "SudokuJ2ME", paths: [".tmp/roms/free/sudoku.jar"] },
];

function samplePath(paths: string[]): string | undefined {
  return paths.map((path) => join(process.cwd(), path)).find((path) => existsSync(path));
}

describe("真实 JAR 冒烟（本地存在才跑）", () => {
  for (const sample of SAMPLES) {
    const path = samplePath(sample.paths);
    it.skipIf(path === undefined)(`${sample.name} 能加载并跑 200 个切片`, () => {
      const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(path!))));
      expect(suite.midlets.length).toBeGreaterThan(0);
      const runtime = new Runtime();
      const host = new DisplayHost(240, 320);
      installLcdui(runtime, host);
      for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
      runtime.loadSuite(suite);
      const interpreter = new Interpreter(runtime);
      const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
      interpreter.beginVirtual(midlet, "startApp", "()V");
      for (let i = 0; i < 200; i += 1) {
        interpreter.runSlice(20000);
        host.dispatchSerial(interpreter);
        host.render(interpreter);
      }
      expect(interpreter.threadCount).toBeGreaterThanOrEqual(1);
    });
  }

  // 仙剑奇侠传的图片资源是 GIF（文件名却叫 .png）。MIDP 只要求 PNG，
  // 我们作为超集支持 GIF 解码，所以它能启动并画出标题画面。
  const xianjian = join(process.cwd(), ".tmp/roms/仙剑奇侠传.jar");
  it.skipIf(!existsSync(xianjian))("仙剑奇侠传 能启动并画出标题画面", async () => {
    const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(xianjian))));
    const runtime = new Runtime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
    runtime.loadSuite(suite);
    const interpreter = new Interpreter(runtime);
    host.interpreter = interpreter;
    const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
    interpreter.beginVirtual(midlet, "startApp", "()V");

    // 游戏用 repaint + serviceRepaints 写阻塞式等待，必须接上宿主让出点。
    let inPump = false;
    host.onServiceRepaints = () => {
      if (inPump) return;
      inPump = true;
      try {
        host.dispatchEvents(interpreter);
        if (host.repaintRequested) host.render(interpreter);
      } finally {
        inPump = false;
      }
    };

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      interpreter.runSlice(20000);
      host.dispatchEvents(interpreter);
      host.render(interpreter);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }

    // 画面不再是空白：标题 LOGO 是多色的 GIF 图像。
    const pixels = host.surface.pixels;
    const colors = new Set<number>();
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add(((pixels[index]! << 16) | (pixels[index + 1]! << 8) | pixels[index + 2]!) >>> 0);
    }
    expect(colors.size).toBeGreaterThan(8);
    expect(interpreter.threadCount).toBeGreaterThanOrEqual(2);
  }, 30000);
});
