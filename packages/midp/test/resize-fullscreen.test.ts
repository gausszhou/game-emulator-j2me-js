import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, Surface, installLcdui } from "../src/index.ts";

/**
 * 应用区尺寸可变 + 全屏切换（S3 的 midp 侧）。
 *
 * 平台层把「状态栏 24 + 软键栏 24」从 320 里扣掉，得到 272 的应用区；
 * 应用调 `setFullScreenMode(true)` 时要回到整屏。这里断言这条链路：
 *   应用调 native → 回调平台 → 平台调 setSize → surface 重建 + sizeChanged。
 */
const MIDLET = "javax/microedition/midlet/MIDlet";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/** 记录 sizeChanged 调用与最后一次 paint 的尺寸。 */
function buildCanvas() {
  return buildClassWithMethods({
    name: "ResizeCanvas",
    superClass: CANVAS,
    fields: [
      { name: "sizeCalls", descriptor: "I" },
      { name: "sizeW", descriptor: "I" },
      { name: "sizeH", descriptor: "I" },
      { name: "fullscreenFlag", descriptor: "I" },
    ],
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"), 0xb1],
      },
      { name: "paint", descriptor: `(L${GRAPHICS};)V`, maxStack: 1, maxLocals: 2, code: () => [0xb1] },
      {
        name: "sizeChanged",
        descriptor: "(II)V",
        maxStack: 4,
        maxLocals: 3,
        code: ({ fieldRef }) => [
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("sizeW", "I"),
          0x2a, 0x1c, 0xb5, 0x00, fieldRef("sizeH", "I"),
          0x2a, 0x59, 0xb4, 0x00, fieldRef("sizeCalls", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("sizeCalls", "I"),
          0xb1,
        ],
      },
      {
        name: "goFullscreen",
        descriptor: "(Z)V",
        maxStack: 2,
        maxLocals: 2,
        code: ({ methodRefTo }) => [
          0x2a, 0x1b, 0xb6, 0x00, methodRefTo(CANVAS, "setFullScreenMode", "(Z)V"),
          0xb1,
        ],
      },
      { name: "getW", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ methodRefTo }) => [0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getWidth", "()I"), 0xac] },
      { name: "getH", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ methodRefTo }) => [0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getHeight", "()I"), 0xac] },
      { name: "sizeCalls", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("sizeCalls", "I"), 0xac] },
      { name: "lastSizeW", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("sizeW", "I"), 0xac] },
      { name: "lastSizeH", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("sizeH", "I"), 0xac] },
    ],
  });
}

function buildMidlet() {
  return buildClassWithMethods({
    name: "ResizeMidlet",
    superClass: MIDLET,
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"), 0xb1],
      },
      {
        name: "startApp",
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 1,
        code: ({ classIndex, methodRefTo }) => [
          0x2a, 0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0xbb, 0x00, classIndex("ResizeCanvas"),
          0x59,
          0xb7, 0x00, methodRefTo("ResizeCanvas", "<init>", "()V"),
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0x57, 0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
    ],
  });
}

function setup(areaHeight = 272) {
  const runtime = createRuntime();
  const host = new DisplayHost(240, areaHeight);
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildCanvas().bytes));
  runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  const midlet = interpreter.newInstance("ResizeMidlet", "()V");
  interpreter.invokeVirtual(midlet, "startApp", "()V");
  const canvas = host.current;
  return { runtime, host, interpreter, midlet, canvas };
}

describe("midp：应用区尺寸可变", () => {
  it("默认按传入尺寸分配 surface", () => {
    const { host } = setup(272);
    expect(host.surface).toBeInstanceOf(Surface);
    expect(host.surface.width).toBe(240);
    expect(host.surface.height).toBe(272);
  });

  it("setSize 重建 surface 并置位重绘请求", () => {
    const { host } = setup(272);
    host.repaintRequested = false;
    const changed = host.setSize(240, 320);
    expect(changed).toBe(true);
    expect(host.width).toBe(240);
    expect(host.height).toBe(320);
    expect(host.surface.height).toBe(320);
    // 尺寸变了必须重绘，否则宿主一直上屏旧内容。
    expect(host.repaintRequested).toBe(true);
  });

  it("相同尺寸调用 setSize 不做任何事", () => {
    const { host } = setup(272);
    const before = host.surface;
    expect(host.setSize(240, 272)).toBe(false);
    expect(host.surface).toBe(before);
  });

  it("setSize 传入 interpreter 时触发 sizeChanged，且参数与 getWidth/getHeight 一致", () => {
    const { host, interpreter, canvas } = setup(272);
    host.setSize(240, 320, interpreter);

    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(canvas, "lastSizeW", "()I")).toBe(240);
    expect(interpreter.invokeVirtual(canvas, "lastSizeH", "()I")).toBe(320);
    // 规范要求 sizeChanged 的参数与 getWidth/getHeight 一致。
    expect(interpreter.invokeVirtual(canvas, "getH", "()I")).toBe(320);
  });
});

describe("midp：全屏切换转发", () => {
  it("Canvas.setFullScreenMode 触发宿主回调，携带布尔意图", () => {
    const { host, interpreter, canvas } = setup(272);
    const calls: boolean[] = [];
    host.onFullScreenChange = (fullscreen) => calls.push(fullscreen);

    interpreter.invokeVirtual(canvas, "goFullscreen", "(Z)V", [1]);
    interpreter.invokeVirtual(canvas, "goFullscreen", "(Z)V", [0]);

    expect(calls).toEqual([true, false]);
  });

  it("平台层响应回调改尺寸后，应用读到的 getHeight 同步变化", () => {
    const { host, interpreter, canvas } = setup(272);
    // 平台层策略：全屏 320，普通 272（状态栏 + 软键栏各 24）。
    host.onFullScreenChange = (fullscreen) => {
      host.setSize(240, fullscreen ? 320 : 272, interpreter);
    };

    interpreter.invokeVirtual(canvas, "goFullscreen", "(Z)V", [1]);
    expect(interpreter.invokeVirtual(canvas, "getH", "()I")).toBe(320);

    interpreter.invokeVirtual(canvas, "goFullscreen", "(Z)V", [0]);
    expect(interpreter.invokeVirtual(canvas, "getH", "()I")).toBe(272);
  });

  it("没有平台回调时 setFullScreenMode 不抛错（宿主可不支持）", () => {
    const { interpreter, canvas } = setup(272);
    expect(() => interpreter.invokeVirtual(canvas, "goFullscreen", "(Z)V", [1])).not.toThrow();
  });
});
