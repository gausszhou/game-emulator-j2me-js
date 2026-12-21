import {
  DisplayHost,
  Font,
  Interpreter,
  Jar,
  Suite,
  createRuntime,
  decodePng,
  installLcdui,
  type TextPainter,
} from "../src/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TEXT_PAINTER } from "../../midp/test/helpers/textPainter.ts";

const jarPath = join(process.cwd(), "apps/web/public/hello-canvas.jar");
const goldens = join(process.cwd(), "tests/goldens");

let previousPainter: TextPainter | null = null;

beforeEach(() => {
  previousPainter = Font.getTextPainter();
  Font.setTextPainter(TEST_TEXT_PAINTER);
});

afterEach(() => {
  Font.setTextPainter(previousPainter);
});

function boot() {
  const jar = new Jar(new Uint8Array(readFileSync(jarPath)));
  const suite = Suite.fromJar(jar);
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  for (const [key, value] of suite.attributes.entries()) {
    host.properties.set(key, value);
  }
  runtime.loadSuite(suite);
  const interpreter = new Interpreter(runtime);
  const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
  interpreter.invokeVirtual(midlet, "startApp", "()V");
  return { host, interpreter };
}

function firstMismatch(live: Uint8ClampedArray, golden: Uint8ClampedArray): number {
  for (let i = 0; i < live.length; i += 1) {
    if (live[i] !== golden[i]) return i;
  }
  return -1;
}

describe.skipIf(!existsSync(join(goldens, "hello-canvas.png")))("hello-canvas golden", () => {
  it("首帧与 golden 逐像素一致", () => {
    const { host, interpreter } = boot();
    host.render(interpreter);

    const golden = decodePng(new Uint8Array(readFileSync(join(goldens, "hello-canvas.png"))));
    expect(golden.width).toBe(240);
    expect(golden.height).toBe(320);
    expect(firstMismatch(host.surface.pixels, golden.pixels)).toBe(-1);
  });

  it("按键后的帧与 golden 逐像素一致", () => {
    const { host, interpreter } = boot();
    host.render(interpreter);
    host.keyPressed(interpreter, 32);
    host.render(interpreter);

    const golden = decodePng(new Uint8Array(readFileSync(join(goldens, "hello-canvas-key.png"))));
    expect(firstMismatch(host.surface.pixels, golden.pixels)).toBe(-1);
  });
});
