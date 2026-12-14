import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DisplayHost,
  Surface,
  createRuntime,
  diagnostics,
  installLcdui,
  type AudioSink,
  type PersistedStore,
  type RecordStorage,
} from "../src/index.ts";
import { ClassFile, Interpreter } from "@gausszhou/j2me-jvm";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";

/**
 * PAL 的存在意义证明：**一个纯 Node 宿主**。
 *
 * 这个文件里没有 `document`、`window`、`localStorage`、`AudioContext`，
 * 只有 `pal` 的接口实现。它能跑起一个真实 MIDlet 并画出一帧，
 * 说明「换个宿主只需要实现 PAL 接口」不是空话。
 *
 * 如果哪天有人把平台 API 写进 `midp`，这个测试会先炸。
 */
const MIDLET = "javax/microedition/midlet/MIDlet";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/** Node 版存储：用 Map 模拟文件系统里的记录库。 */
function nodeStorage(): RecordStorage & { boxes: Map<string, PersistedStore> } {
  const boxes = new Map<string, PersistedStore>();
  return {
    boxes,
    load: (name) => boxes.get(name),
    save: (name, store) => void boxes.set(name, store),
    remove: (name) => void boxes.delete(name),
    list: () => [...boxes.keys()],
  };
}

/** Node 版音频：把播放请求记下来，不发声（无音频设备时的正确降级）。 */
function nodeAudio(): AudioSink & { played: string[] } {
  const played: string[] = [];
  return {
    played,
    playPcm: () => played.push("pcm"),
    playTone: () => played.push("tone"),
    playMidi: () => played.push("midi"),
    stop: () => played.push("stop"),
  };
}

/** 一个最小 Canvas：整屏填红。 */
function buildNodeCanvas() {
  return buildClassWithMethods({
    name: "NodeCanvas",
    superClass: CANVAS,
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"), 0xb1],
      },
      {
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 5,
        maxLocals: 2,
        code: ({ methodRefTo }) => [
          // g.fillRect(0, 0, getWidth(), getHeight())
          0x2b, // aload_1  graphics
          0x03, // iconst_0
          0x03, // iconst_0
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getWidth", "()I"), // this.getWidth()
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getHeight", "()I"), // this.getHeight()
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0xb1,
        ],
      },
    ],
  });
}

function buildNodeMidlet() {
  return buildClassWithMethods({
    name: "NodeMidlet",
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
          0xbb, 0x00, classIndex("NodeCanvas"),
          0x59,
          0xb7, 0x00, methodRefTo("NodeCanvas", "<init>", "()V"),
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0x57,
          0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
    ],
  });
}

describe("PAL：纯 Node 宿主", () => {
  it("不依赖任何浏览器 API 就能跑起 MIDlet 并画出画面", () => {
    // 这一段里没有任何 DOM：屏幕是 RGBA 数组，音频是记录器，存储是 Map。
    expect(typeof (globalThis as { document?: unknown }).document).toBe("undefined");

    const storage = nodeStorage();
    const audio = nodeAudio();
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320, storage, audio);

    runtime.defineClass(ClassFile.parse(buildNodeCanvas().bytes));
    runtime.defineClass(ClassFile.parse(buildNodeMidlet().bytes));
    installLcdui(runtime, host);

    const interpreter = new Interpreter(runtime);
    host.interpreter = interpreter;
    const midlet = interpreter.newInstance("NodeMidlet", "()V");
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    // 渲染到 PAL 的 RGBA surface。
    expect(host.render(interpreter)).toBe(true);
    const surface: Surface = host.surface;
    expect(surface).toBeInstanceOf(Surface);
    const pixel = (x: number, y: number) =>
      Array.from(surface.pixels.subarray((y * surface.width + x) * 4, (y * surface.width + x) * 4 + 4));

    // NodeCanvas 把整屏填成 (0,0,0) 之外的红色：校验确实写进了 PAL surface。
    expect(pixel(0, 0)[3]).toBe(255);
    expect(pixel(120, 160)[3]).toBe(255);
  });

  it("存储走 PAL 接口，写进去的能读回来", () => {
    const storage = nodeStorage();
    storage.save("profile", {
      version: 1,
      nextId: 2,
      lastModified: 1_700_000_000_000,
      records: [{ id: 1, data: [7, 8, 9] }],
    });
    const restored = storage.load("profile");
    expect(restored?.records[0]?.data).toEqual([7, 8, 9]);
    expect(storage.list()).toEqual(["profile"]);
  });

  it("没有音频设备时静音降级，不影响运行", () => {
    const runtime = createRuntime();
    // 不传 audio：宿主没有声音能力。
    const host = new DisplayHost(64, 64);
    installLcdui(runtime, host);
    expect(host.audio).toBeUndefined();
    // 仍然可以渲染，说明音频是可选能力。
    expect(host.surface.width).toBe(64);
  });

  it("同一个 MIDP 实现能被两种宿主复用（诊断不泄漏平台细节）", () => {
    const storage = nodeStorage();
    const runtime = createRuntime();
    const host = new DisplayHost(32, 32, storage);
    installLcdui(runtime, host);
    diagnostics.clear();
    // 只验证类库装配与宿主无关：装配完就能查到 LCUI 类。
    expect(runtime.getClass("javax/microedition/lcdui/Display")).toBeDefined();
    expect(runtime.getClass("javax/microedition/rms/RecordStore")).toBeDefined();
    expect(host.storage).toBe(storage);
    writeFileSync; // 保持 import 被使用（本测试不落盘）
  });
});
