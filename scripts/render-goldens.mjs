/**
 * 渲染 golden 截图：读内置 hello-canvas.jar，跑首帧与按键后的帧，
 * 写成 tests/goldens/*.png。运行：pnpm goldens
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Interpreter, Jar, Suite, createRuntime } from "../packages/j2me/src/index.ts";
import {
  DisplayHost,
  Font,
  encodePng,
  installLcdui,
} from "../packages/midp/src/index.ts";
import { TEST_TEXT_PAINTER } from "../packages/midp/test/helpers/textPainter.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const jarPath = join(root, "apps/web/public/hello-canvas.jar");
const jar = new Jar(new Uint8Array(readFileSync(jarPath)));
const suite = Suite.fromJar(jar);

Font.setTextPainter(TEST_TEXT_PAINTER);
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

const output = join(root, "tests/goldens");
mkdirSync(output, { recursive: true });

host.render(interpreter);
writeFileSync(
  join(output, "hello-canvas.png"),
  encodePng(host.width, host.height, host.surface.pixels),
);

host.keyPressed(interpreter, 32);
host.render(interpreter);
writeFileSync(
  join(output, "hello-canvas-key.png"),
  encodePng(host.width, host.height, host.surface.pixels),
);

console.log(`写入 ${output}/hello-canvas.png 与 hello-canvas-key.png`);
