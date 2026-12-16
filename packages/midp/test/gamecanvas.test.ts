import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GAME_CANVAS = "javax/microedition/lcdui/game/GameCanvas";
const TILED_LAYER = "javax/microedition/lcdui/game/TiledLayer";
const LAYER = "javax/microedition/lcdui/game/Layer";
const LAYER_MANAGER = "javax/microedition/lcdui/game/LayerManager";
const IMAGE = "javax/microedition/lcdui/Image";

function buildCanvas() {
  return buildClassWithMethods({
    name: "TestGameCanvas",
    superClass: GAME_CANVAS,
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(GAME_CANVAS, "<init>", "()V"), 0xb1],
      },
      { name: "paint", descriptor: "(Ljavax/microedition/lcdui/Graphics;)V", maxStack: 0, maxLocals: 2, code: () => [0xb1] },
      {
        name: "tiled",
        descriptor: "()I",
        maxStack: 5,
        maxLocals: 2,
        code: ({ classIndex, methodRefTo }) => [
          0xbb, 0x00, classIndex(TILED_LAYER),
          0x59,
          0x05,
          0x05,
          0x10, 0x10,
          0x10, 0x10,
          0xb7, 0x00, methodRefTo(TILED_LAYER, "<init>", "(IIII)V"),
          0x4c,
          0x2b,
          0x03,
          0x03,
          0x04,
          0xb6, 0x00, methodRefTo(TILED_LAYER, "setCell", "(III)V"),
          0x2b,
          0x03,
          0x03,
          0xb6, 0x00, methodRefTo(TILED_LAYER, "getCell", "(II)I"),
          0xac,
        ],
      },
    ],
  });
}

function buildMidlet() {
  return buildClassWithMethods({
    name: "TestGameMidlet",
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
        maxStack: 3,
        maxLocals: 2,
        code: ({ classIndex, methodRefTo }) => [
          0xbb, 0x00, classIndex("TestGameCanvas"),
          0x59,
          0xb7, 0x00, methodRefTo("TestGameCanvas", "<init>", "()V"),
          0x4c,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      { name: "destroyApp", descriptor: "(Z)V", maxStack: 0, maxLocals: 2, code: () => [0xb1] },
    ],
  });
}

describe("GameCanvas（M4）", () => {
  it("getKeyStates 反映按下/释放的方向键", () => {
    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(buildCanvas().bytes));
    const host = new DisplayHost(32, 32);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
    const interpreter = new Interpreter(runtime);
    const midlet = runtime.allocateObject("TestGameMidlet");
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    expect(interpreter.invokeVirtual(host.current, "getKeyStates", "()I")).toBe(0);
    host.keyPressed(interpreter, -1);
    expect(interpreter.invokeVirtual(host.current, "getKeyStates", "()I")).toBe(2);
    host.keyReleased(interpreter, -1);
    expect(interpreter.invokeVirtual(host.current, "getKeyStates", "()I")).toBe(0);
    host.keyPressed(interpreter, -5);
    expect(interpreter.invokeVirtual(host.current, "getKeyStates", "()I")).toBe(256);
  });

  it("TiledLayer 的单元格读写", () => {
    const runtime = createRuntime();
    runtime.defineClass(ClassFile.parse(buildCanvas().bytes));
    const host = new DisplayHost(32, 32);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
    const interpreter = new Interpreter(runtime);
    const midlet = runtime.allocateObject("TestGameMidlet");
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    expect(interpreter.invokeVirtual(host.current, "tiled", "()I")).toBe(1);
  });
});

describe("LayerManager.insert", () => {
  it("参数顺序为 (Layer, int)，插入后可按索引取回", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    interpreter.invokeStatic(IMAGE, "createImage", "(II)Ljavax/microedition/lcdui/Image;", [2, 2]);
    const tiled = runtime.allocateObject(TILED_LAYER);
    interpreter.invokeVirtual(tiled, "<init>", "(IIII)V", [1, 1, 2, 2]);
    const manager = runtime.allocateObject(LAYER_MANAGER);
    interpreter.invokeVirtual(manager, "<init>", "()V", []);
    interpreter.invokeVirtual(manager, "insert", `(L${LAYER};I)V`, [tiled, 0]);
    expect(interpreter.invokeVirtual(manager, "getLayerAt", `(I)L${LAYER};`, [0])).toBe(tiled);
  });
});
