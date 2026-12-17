import { describe, expect, it } from "vitest";
import type { PersistedStore, RecordStorage } from "@gausszhou/j2me";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "../../j2me/test/helpers/zip.ts";
import { Shell } from "../src/shell.ts";
import { KEY } from "../src/input.ts";
import { RuntimeSession, type SessionStorage } from "../src/runtime.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, appArea } from "../src/types.ts";
import type { AppRecord, PackageRecord } from "../src/types.ts";

/**
 * S3 端到端：OS 外壳 + 运行时协同。
 *
 * 走完整条链路——菜单选中 → 建会话 → 启动 MIDlet → 每帧推进并合成 →
 * 应用请求全屏 → 挂断退出回菜单。这是「点图标就能玩游戏」的最小证据，
 * 不依赖真实 ROM，因此可以在 CI 里跑。
 */
const MIDLET = "javax/microedition/midlet/MIDlet";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

function classes() {
  const canvas = buildClassWithMethods({
    name: "GameCanvas",
    superClass: CANVAS,
    fields: [
      { name: "paints", descriptor: "I" },
      { name: "wanted", descriptor: "I" },
    ],
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"), 0xb1],
      },
      {
        // 整屏填洋红；顺便记录 paint 次数。
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 6,
        maxLocals: 2,
        code: ({ fieldRef, methodRefTo, intConstant }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("paints", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("paints", "I"),
          0x2b, 0x13, 0x00, intConstant(0xff00ff),
          0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b, 0x03, 0x03,
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getWidth", "()I"),
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getHeight", "()I"),
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0xb1,
        ],
      },
      {
        name: "enterFullscreen",
        descriptor: "()V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a, 0x04, 0xb6, 0x00, methodRefTo(CANVAS, "setFullScreenMode", "(Z)V"), 0xb1,
        ],
      },
      {
        name: "paints",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("paints", "I"), 0xac],
      },
    ],
  });

  const midlet = buildClassWithMethods({
    name: "GameMidlet",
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
          0xbb, 0x00, classIndex("GameCanvas"),
          0x59, 0xb7, 0x00, methodRefTo("GameCanvas", "<init>", "()V"),
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0x57, 0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
    ],
  });

  return { canvas, midlet };
}

function jar(): Uint8Array {
  const { canvas, midlet } = classes();
  return buildZip([
    {
      name: "META-INF/MANIFEST.MF",
      data: textBytes(
        [
          "Manifest-Version: 1.0",
          "MIDlet-Name: E2E Game",
          "MIDlet-Version: 1.0",
          "MIDlet-Vendor: Test",
          "MIDlet-1: E2E, , GameMidlet",
          "",
        ].join("\r\n"),
      ),
      method: 0,
    },
    { name: "GameCanvas.class", data: canvas.bytes },
    { name: "GameMidlet.class", data: midlet.bytes },
  ]);
}

const RECORD: PackageRecord = {
  uid: "0011223344556677",
  name: "E2E Game",
  version: "1.0",
  source: "install",
  installedAt: 1,
  lastLaunched: 1,
};

const APP: AppRecord = {
  id: "0011223344556677:0",
  uid: RECORD.uid,
  midletName: "E2E",
  vendor: "Test",
  version: "1.0",
  className: "GameMidlet",
  midletIndex: 0,
  installedAt: 1,
  lastLaunched: 1,
};

function storage(): SessionStorage {
  const data = new Map<string, RecordStorage>();
  return {
    forApp(uid) {
      let store = data.get(uid);
      if (!store) {
        const box = new Map<string, PersistedStore>();
        store = {
          load: (name) => box.get(name),
          save: (name, value) => void box.set(name, value),
          remove: (name) => void box.delete(name),
          list: () => [...box.keys()],
        };
        data.set(uid, store);
      }
      return store;
    },
  };
}

/** 装配一个「OS 外壳 + 一个待启动应用」的完整环境。 */
function machine() {
  let shell: Shell | undefined;
  const select = (): void => {
    const session = new RuntimeSession({
      record: RECORD,
      app: APP,
      jar: jar(),
      storage: storage(),
    });
    session.start();
    shell!.launch(session);
  };
  shell = new Shell({
    clock: () => new Date(2026, 11, 14, 10, 30, 0),
    // Shell 会把选中索引传进来；本用例只有一个应用，忽略索引。
    onSelect: () => select(),
    onAppExit: () => {
      /* 真实宿主在这里丢弃会话 */
    },
  });
  shell.setApps([{ label: "E2E" }]);
  return shell;
}

describe("S3 端到端：菜单 → 启动 → 合成 → 全屏 → 退出", () => {
  it("从待机进菜单、选中应用后进入应用视图", () => {
    const shell = machine();
    shell.handleKey(KEY.softLeft);
    expect(shell.currentView).toBe("menu");

    shell.handleKey(KEY.select);
    expect(shell.currentView).toBe("app");
    expect(shell.foreground).toBeDefined();
  });

  it("应用快照透传应用区与真实 surface，surface 像素是应用画的颜色", () => {
    const shell = machine();
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.select);

    const session = shell.foreground as RuntimeSession;
    session.step();

    const area = appArea(false);
    const snapshot = shell.snapshot();
    expect(snapshot.view).toBe("app");
    if (snapshot.view !== "app") return;
    expect(snapshot.app?.area).toEqual({
      x: 0,
      y: area.y,
      width: SCREEN.width,
      height: area.height,
    });
    expect(snapshot.app?.surface).toBe(session.surface);
    expect(snapshot.softkeys).toEqual({ left: "选项", right: "退出" });
    const pixels = snapshot.app!.surface.pixels;
    const at = (40 * SCREEN.width + 120) * 4;
    expect([pixels[at], pixels[at + 1], pixels[at + 2]]).toEqual([255, 0, 255]);
  });

  it("应用请求全屏后快照占满整屏，软键清空", () => {
    const shell = machine();
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.select);

    const session = shell.foreground as RuntimeSession;
    session.step();
    // 应用主动调 setFullScreenMode(true)。
    session.display.onFullScreenChange?.(true);
    session.step();

    expect(session.isFullscreen).toBe(true);
    const snapshot = shell.snapshot();
    expect(snapshot.view).toBe("app");
    if (snapshot.view !== "app") return;
    expect(snapshot.app?.fullscreen).toBe(true);
    expect(snapshot.app?.area).toEqual({
      x: 0,
      y: 0,
      width: SCREEN.width,
      height: SCREEN.height,
    });
    expect(snapshot.softkeys).toEqual({ left: "", right: "" });
  });

  it("挂断键暂停应用并切到后台回菜单，会话保留可恢复", () => {
    const shell = machine();
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.select);
    const session = shell.foreground as RuntimeSession;
    session.step();

    shell.hangup();
    expect(session.status).toBe("paused");
    expect(shell.foreground).toBeUndefined();
    expect(shell.currentView).toBe("menu");

    // 后台会话没有被销毁，重新进入时仍是同一个会话。
    session.resume();
    expect(session.status).toBe("running");
    shell.launch(session);
    expect(shell.currentView).toBe("app");
    expect(shell.foreground).toBe(session);
  });

  it("应用帧按需推进：没有 repaint 请求时不会每拍空转 paint", () => {
    const shell = machine();
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.select);
    const session = shell.foreground as RuntimeSession;
    const interpreter = session.interpreterInstance!;

    // `start()` 只是把 startApp 排进执行队列，Canvas 要到第一帧才被 setCurrent。
    session.step();
    const canvas = session.display.current;
    expect(canvas).not.toBe(0);
    const after1 = interpreter.invokeVirtual(canvas, "paints", "()I")!;
    session.step();
    expect(interpreter.invokeVirtual(canvas, "paints", "()I")).toBe(after1);

    session.display.repaintRequested = true;
    session.step();
    const afterRepaint = interpreter.invokeVirtual(canvas, "paints", "()I")!;
    expect(afterRepaint).toBeGreaterThan(after1);
  });

  it("应用区尺寸与整屏尺寸的和恒等于 320", () => {
    const normal = appArea(false);
    const full = appArea(true);
    expect(normal.y + normal.height + SOFTKEY_BAR_HEIGHT).toBe(SCREEN.height);
    expect(full.y).toBe(0);
    expect(full.height).toBe(SCREEN.height);
    expect(normal.y).toBe(STATUS_BAR_HEIGHT);
  });
});
