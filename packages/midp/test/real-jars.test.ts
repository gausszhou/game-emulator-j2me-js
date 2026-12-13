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

  // 仙剑奇侠传的资源是私有容器（文件名叫 .png，内容是「自定义头 + GIF」或
  // 自定义压缩流），按 MIDP 规范 Image.createImage 只接受 PNG。现在解码失败
  // 会抛 IllegalArgumentException 被游戏自己的 try/catch 接住，所以不再崩在
  // 解码处；但它随后会对 null 图片调 drawImage，触发 NullPointerException。
  // 这条用例锁住现状：等私有容器被支持后它会失败，提醒更新结论。
  const xianjian = join(process.cwd(), ".tmp/roms/仙剑奇侠传.jar");
  it.skipIf(!existsSync(xianjian))("仙剑奇侠传：私有图片容器目前仍不支持", async () => {
    const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(xianjian))));
    const runtime = new Runtime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
    runtime.loadSuite(suite);
    const interpreter = new Interpreter(runtime);
    const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
    interpreter.beginVirtual(midlet, "startApp", "()V");
    let failure: Error | undefined;
    // 游戏线程靠 Thread.sleep 节流，必须让真实时间前进才会继续执行。
    for (let i = 0; i < 400 && failure === undefined; i += 1) {
      try {
        interpreter.runSlice(20000);
        host.dispatchSerial(interpreter);
        host.render(interpreter);
      } catch (error) {
        failure = error as Error;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
    expect(failure?.message).toMatch(/NullPointerException/);
  });
});
