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
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      for (let i = 0; i < 200; i += 1) {
        interpreter.runSlice(20000);
        host.dispatchSerial(interpreter);
        host.render(interpreter);
      }
      expect(interpreter.threadCount).toBeGreaterThanOrEqual(1);
    });
  }
});
