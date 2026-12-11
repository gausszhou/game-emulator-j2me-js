import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Interpreter, Jar, Runtime, Suite } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../j2me/test/helpers/classfile.ts";
import { buildZip, textBytes } from "../../j2me/test/helpers/zip.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/** 生成一个最小 hello-canvas MIDlet 类。 */
function helloCanvasClass(): Uint8Array {
  return buildClassWithMethods({
    name: "HelloCanvas",
    superClass: MIDLET,
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"),
          0xb1,
        ],
      },
      {
        name: "startApp",
        descriptor: "()V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x2a,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
      {
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 7,
        maxLocals: 2,
        code: ({ intConstant, stringConstant, methodRefTo }) => [
          0x2b,
          0x12, intConstant(0x102030),
          0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b,
          0x03, 0x03,
          0x11, 0x00, 0xf0,
          0x11, 0x01, 0x40,
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0x2b,
          0x12, intConstant(0xffffff),
          0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b,
          0x12, stringConstant("HI"),
          0x10, 0x08,
          0x10, 0x08,
          0x10, 0x14,
          0xb6, 0x00, methodRefTo(GRAPHICS, "drawString", `(Ljava/lang/String;III)V`),
          0xb1,
        ],
      },
      { name: "keyPressed", descriptor: "(I)V", code: () => [0xb1] },
      { name: "keyReleased", descriptor: "(I)V", code: () => [0xb1] },
    ],
  }).bytes;
}

function buildHelloJar(): Uint8Array {
  const manifest = [
    "Manifest-Version: 1.0",
    "MIDlet-Name: Hello Canvas",
    "MIDlet-Version: 1.0",
    "MIDlet-Vendor: Test",
    "MIDlet-1: Hello, , HelloCanvas",
    "",
  ].join("\r\n");

  return buildZip([
    { name: "META-INF/MANIFEST.MF", data: textBytes(manifest), method: 0 },
    { name: "HelloCanvas.class", data: helloCanvasClass() },
  ]);
}

describe("应用启动（JAR → 第一帧）", () => {
  it("从 JAR 载入套件、实例化 MIDlet 并画出 hello-canvas", () => {
    const jar = new Jar(buildHelloJar());
    const suite = Suite.fromJar(jar);
    expect(suite.midlets).toHaveLength(1);
    expect(suite.midlets[0].className).toBe("HelloCanvas");

    const runtime = new Runtime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    for (const [key, value] of suite.attributes.entries()) {
      host.properties.set(key, value);
    }
    runtime.loadSuite(suite);

    const interpreter = new Interpreter(runtime);
    const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    expect(host.current).not.toBe(0);
    expect(host.render(interpreter)).toBe(true);

    const at = (x: number, y: number) =>
      Array.from(host.surface.pixels.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 4));

    expect(at(0, 0)).toEqual([0x10, 0x20, 0x30, 255]);
    expect(at(239, 319)).toEqual([0x10, 0x20, 0x30, 255]);
    // 'H' 的第 0 列 = 0x7F，从 (8,8) 开始
    expect(at(8, 8)).toEqual([255, 255, 255, 255]);
  });
});

const demoPath = join(process.cwd(), "apps/web/public/hello-canvas.jar");

describe.skipIf(!existsSync(demoPath))("内置演示 JAR（hello-canvas）", () => {
  function bootDemo() {
    const jar = new Jar(new Uint8Array(readFileSync(demoPath)));
    const suite = Suite.fromJar(jar);
    const runtime = new Runtime();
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

  it("ASCII 文字居中，按键切换文字颜色", () => {
    const { host, interpreter } = bootDemo();
    host.render(interpreter);

    const pixel = (x: number, y: number) =>
      Array.from(host.surface.pixels.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 4));

    // "HI" 宽 12、高 8，(120,160) 以 HCENTER|VCENTER 锚点居中 → 左上角 (114,156)
    expect(pixel(114, 156)).toEqual([255, 255, 255, 255]);

    host.keyPressed(interpreter, 32);
    host.render(interpreter);
    expect(pixel(114, 156)).toEqual([0, 0, 0, 255]);
  });
});
