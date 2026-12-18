import { describe, expect, it } from "vitest";
// 只从平台入口取符号：symbian 的分层约束是「只许依赖 @gausszhou/j2me」。
import type { AudioSink, PersistedStore, RecordStorage } from "@gausszhou/j2me";
import { DEFAULT_DEVICE_PROFILE, findDeviceProfile } from "@gausszhou/j2me";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "../../j2me/test/helpers/zip.ts";
import { RuntimeSession, type SessionStorage } from "../src/runtime.ts";
import { SCREEN, appArea, type AppRecord, type PackageRecord } from "../src/types.ts";

/**
 * RuntimeSession（S3）：把一个真实 MIDlet 从 JAR 跑起来。
 *
 * 这里不用真实游戏 ROM，而是构造一个最小套件——S3 要验证的是编排
 * （建 Runtime → newInstance → startApp → step → 合成），不是游戏兼容性。
 */
const MIDLET = "javax/microedition/midlet/MIDLET".replace("MIDLET", "MIDlet");
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/** 画满整屏的 Canvas，并记录生命周期回调次数。 */
function canvasClass() {
  return buildClassWithMethods({
    name: "SessionCanvas",
    superClass: CANVAS,
    fields: [
      { name: "paints", descriptor: "I" },
      { name: "sizeCalls", descriptor: "I" },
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
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 6,
        maxLocals: 2,
        code: ({ fieldRef, methodRefTo, intConstant }) => [
          // paints++
          0x2a, 0x59, 0xb4, 0x00, fieldRef("paints", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("paints", "I"),
          // g.setColor(0x00ff00); g.fillRect(0,0,getWidth(),getHeight())
          0x2b, 0x13, 0x00, intConstant(0x00ff00), 0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b, 0x03, 0x03,
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getWidth", "()I"),
          0x2a, 0xb6, 0x00, methodRefTo(CANVAS, "getHeight", "()I"),
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0xb1,
        ],
      },
      {
        name: "sizeChanged",
        descriptor: "(II)V",
        maxStack: 4,
        maxLocals: 3,
        code: ({ fieldRef }) => [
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
          0x2a, 0x1b, 0xb6, 0x00, methodRefTo(CANVAS, "setFullScreenMode", "(Z)V"), 0xb1,
        ],
      },
      { name: "paints", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("paints", "I"), 0xac] },
      { name: "sizeCalls", descriptor: "()I", maxStack: 1, maxLocals: 1, code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("sizeCalls", "I"), 0xac] },
    ],
  });
}

function midletClass() {
  return buildClassWithMethods({
    name: "SessionMidlet",
    superClass: MIDLET,
    fields: [
      { name: "starts", descriptor: "I" },
      { name: "counter", descriptor: "I" },
    ],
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
        code: ({ classIndex, fieldRef, methodRefTo }) => [
          // starts++
          0x2a, 0x59, 0xb4, 0x00, fieldRef("starts", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("starts", "I"),
          0x2a, 0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0xbb, 0x00, classIndex("SessionCanvas"),
          0x59,
          0xb7, 0x00, methodRefTo("SessionCanvas", "<init>", "()V"),
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0x57, 0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
      {
        name: "starts",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("starts", "I"), 0xac],
      },
      {
        name: "bump",
        descriptor: "()V",
        maxStack: 3,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("counter", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("counter", "I"), 0xb1,
        ],
      },
      {
        name: "counter",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("counter", "I"), 0xac],
      },
    ],
  });
}

function buildJar(entries: { name: string; data: Uint8Array }[] = []): Uint8Array {
  const manifest = [
    "Manifest-Version: 1.0",
    "MIDlet-Name: Session Test",
    "MIDlet-Version: 1.0",
    "MIDlet-Vendor: Test",
    "MIDlet-1: Session, , SessionMidlet",
    "",
  ].join("\r\n");
  return buildZip([
    { name: "META-INF/MANIFEST.MF", data: textBytes(manifest), method: 0 },
    { name: "SessionCanvas.class", data: canvasClass().bytes },
    { name: "SessionMidlet.class", data: midletClass().bytes },
    ...entries,
  ]);
}

const RECORD: PackageRecord = {
  uid: "aabbccdd11223344",
  name: "Session Test",
  version: "1.0",
  source: "install",
  installedAt: 1,
  lastLaunched: 1,
};

const APP: AppRecord = {
  id: "aabbccdd11223344:0",
  uid: RECORD.uid,
  midletName: "Session",
  vendor: "Test",
  version: "1.0",
  className: "SessionMidlet",
  midletIndex: 0,
  installedAt: 1,
  lastLaunched: 1,
};

/** 每应用独立的存档后端，按 `${uid}/${store}` 隔离。 */
function sessionStorage(): SessionStorage & { stores: Map<string, RecordStorage> } {
  const stores = new Map<string, RecordStorage>();
  return {
    stores,
    forApp(uid) {
      let store = stores.get(uid);
      if (!store) {
        const data = new Map<string, PersistedStore>();
        store = {
          load: (name) => data.get(name),
          save: (name, value) => void data.set(name, value),
          remove: (name) => void data.delete(name),
          list: () => [...data.keys()],
        };
        stores.set(uid, store);
      }
      return store;
    },
  };
}

function makeSession(jar = buildJar(), audio?: AudioSink) {
  const storage = sessionStorage();
  const session = new RuntimeSession({ record: RECORD, app: APP, jar, storage, audio });
  return { session, storage };
}

describe("RuntimeSession：启动与帧推进", () => {
  it("应用区按非全屏分配（240×272）", () => {
    const { session } = makeSession();
    const area = appArea(false);
    expect(session.surface.width).toBe(SCREEN.width);
    expect(session.surface.height).toBe(area.height);
    expect(session.isFullscreen).toBe(false);
  });

  it("start 后状态为 running，能解析出 MIDlet 类", () => {
    const { session } = makeSession();
    expect(session.status).toBe("created");
    session.start();
    expect(session.status).toBe("running");
    session.destroy();
  });

  it("step 推进一帧后画面被 paint 过（应用区出现绿色）", () => {
    const { session } = makeSession();
    session.start();
    const alive = session.step();
    expect(alive).toBe(true);
    expect(session.paintedLastStep).toBe(true);

    const pixels = session.surface.pixels;
    const at = (10 * SCREEN.width + 10) * 4;
    expect([pixels[at], pixels[at + 1], pixels[at + 2]]).toEqual([0, 255, 0]);
    session.destroy();
  });

  it("没有 repaint 请求的 step 不标记 paintedLastStep", () => {
    const { session } = makeSession();
    session.start();
    expect(session.paintedLastStep).toBe(false);
    session.step();
    expect(session.paintedLastStep).toBe(true);
    session.step();
    expect(session.paintedLastStep).toBe(false);
    session.destroy();
  });

  it("按键透传给应用，不抛错", () => {
    const { session } = makeSession();
    session.start();
    expect(session.keyPressed(-1)).toBe(true);
    expect(() => session.keyReleased(-1)).not.toThrow();
    session.destroy();
  });

  it("pause 后不再推进，resume 后恢复", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    session.pause();
    expect(session.status).toBe("paused");
    expect(session.step()).toBe(false);
    session.resume();
    expect(session.status).toBe("running");
    expect(session.step()).toBe(true);
    session.destroy();
  });

  it("serviceRepaints 由 step 末尾统一绘制，不在单拍内同步重绘", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    const interpreter = session.interpreterInstance!;
    const canvas = session.display.current;
    const paintsBefore = interpreter.invokeVirtual(canvas, "paints", "()I")!;
    interpreter.invokeVirtual(canvas, "repaint", "()V");
    interpreter.invokeVirtual(canvas, "serviceRepaints", "()V");
    // 回调不让出时同步 paint，绘制留给当前拍末尾的 step。
    expect(interpreter.invokeVirtual(canvas, "paints", "()I")).toBe(paintsBefore);
    expect(session.display.repaintRequested).toBe(true);
    session.step();
    expect(interpreter.invokeVirtual(canvas, "paints", "()I")).toBe(paintsBefore + 1);
    session.destroy();
  });

  it("startApp 还没执行到返回时也能 pause/resume（主线程有挂起帧）", () => {
    const { session } = makeSession();
    session.start();
    // 故意不 step：此时 startApp 帧还压在解释器栈上。
    expect(() => session.pause()).not.toThrow();
    expect(session.status).toBe("paused");
    expect(session.step()).toBe(false);
    expect(() => session.resume()).not.toThrow();
    expect(session.status).toBe("running");
    expect(session.step()).toBe(true);
    const interpreter = session.interpreterInstance!;
    // 恢复时继续原来的 startApp 挂起帧，不能再压一个 startApp 重复初始化。
    expect(interpreter.invokeVirtual(session.display.midlet, "starts", "()I")).toBe(1);
    session.destroy();
  });

  it("切后台保留 Java 堆状态与画面缓冲，恢复后继续运行", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    const interpreter = session.interpreterInstance!;
    const midlet = session.display.midlet;
    const surface = session.surface;
    const canvas = session.display.current;
    interpreter.invokeVirtual(midlet, "bump", "()V");
    expect(interpreter.invokeVirtual(midlet, "counter", "()I")).toBe(1);

    session.pause();
    expect(session.status).toBe("paused");
    expect(session.step()).toBe(false);
    // 后台不再接收输入，也不推进/销毁堆对象。
    expect(session.keyPressed(-1)).toBe(false);
    expect(session.step()).toBe(false);
    expect(interpreter.invokeVirtual(midlet, "counter", "()I")).toBe(1);
    expect(session.surface).toBe(surface);
    expect(session.display.current).not.toBe(0);

    session.resume();
    expect(session.status).toBe("running");
    expect(session.step()).toBe(true);
    expect(session.interpreterInstance).toBe(interpreter);
    expect(interpreter.invokeVirtual(midlet, "counter", "()I")).toBe(1);
    interpreter.invokeVirtual(midlet, "bump", "()V");
    expect(interpreter.invokeVirtual(midlet, "counter", "()I")).toBe(2);
    expect(canvas).not.toBe(0);
    session.destroy();
  });

  it("pause/resume 会挂起并恢复会话音频", () => {
    const calls: string[] = [];
    const audio: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      stop: () => void calls.push("stop"),
      suspend: () => void calls.push("suspend"),
      resume: () => void calls.push("resume"),
    };
    const { session } = makeSession(buildJar(), audio);
    session.start();
    session.step();
    session.pause();
    expect(calls).toEqual(["suspend"]);
    session.resume();
    expect(calls).toEqual(["suspend", "resume"]);
    session.destroy();
    expect(calls).toContain("stop");
  });

  it("destroy 后幂等，重复调用不抛错", () => {
    const { session } = makeSession();
    session.start();
    session.destroy();
    expect(session.status).toBe("destroyed");
    expect(() => session.destroy()).not.toThrow();
    expect(session.step()).toBe(false);
  });

  it("destroy 会退出 MIDlet 并停止宿主音频，避免退出后音乐继续播放", () => {
    const calls: string[] = [];
    const audio: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      stop: () => void calls.push("stop"),
    };
    const { session } = makeSession(buildJar(), audio);
    session.start();
    session.destroy();
    expect(calls).toContain("stop");
    expect(session.interpreterInstance).toBeUndefined();
  });

  it("存档按应用 uid 隔离：每个会话拿到独立 RecordStorage", () => {
    const storage = sessionStorage();
    const first = storage.forApp(RECORD.uid);
    const second = storage.forApp(RECORD.uid);
    // 同一应用多次取到同一份（否则重开会话会读不到旧存档）。
    expect(first).toBe(second);
    // 不同应用互相隔离。
    expect(storage.forApp("ffffffffffffffff")).not.toBe(first);
  });
});

describe("RuntimeSession：分辨率切换", () => {
  it("176×208 档案：普通模式 176×160，全屏 176×208", () => {
    const session = new RuntimeSession({
      record: RECORD,
      app: APP,
      jar: buildJar(),
      storage: sessionStorage(),
      screenSize: "176x208",
    });
    expect(session.currentScreenSize).toEqual({ width: 176, height: 208 });
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(160);

    session.start();
    session.step();
    const interpreter = session.interpreterInstance!;
    const canvas = session.display.current;
    session.display.onFullScreenChange?.(true);
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(208);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(1);

    session.display.onFullScreenChange?.(false);
    expect(session.surface.height).toBe(160);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(2);
    session.destroy();
  });

  it("setScreenSize 同步应用区并通知运行中的 Canvas，重复值返回 false", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    const interpreter = session.interpreterInstance!;
    const canvas = session.display.current;

    expect(session.setScreenSize("176x208")).toBe(true);
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(160);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(1);
    expect(session.setScreenSize("176x208")).toBe(false);

    session.display.onFullScreenChange?.(true);
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(208);
    expect(session.setScreenSize({ width: 240, height: 320 })).toBe(true);
    expect(session.surface.width).toBe(240);
    expect(session.surface.height).toBe(320);
    session.destroy();
  });

  it("后台暂停会话切分辨率只换缓冲，不重入 sizeChanged", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    const interpreter = session.interpreterInstance!;
    const canvas = session.display.current;
    session.pause();
    expect(session.setScreenSize("176x208")).toBe(true);
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(160);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(0);
    session.destroy();
  });
});

describe("RuntimeSession：全屏切换", () => {
  it("应用调 setFullScreenMode(true) 后 surface 变 240×320，并触发 sizeChanged", () => {
    const { session } = makeSession();
    session.start();
    session.step();

    const interpreter = session.interpreterInstance!;
    const canvas = session.display.current;
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(0);

    session.display.onFullScreenChange?.(true);
    expect(session.isFullscreen).toBe(true);
    expect(session.surface.height).toBe(SCREEN.height);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(1);

    session.display.onFullScreenChange?.(false);
    expect(session.isFullscreen).toBe(false);
    expect(session.surface.height).toBe(appArea(false).height);
    expect(interpreter.invokeVirtual(canvas, "sizeCalls", "()I")).toBe(2);
    session.destroy();
  });

  it("全屏后再 step，应用按新尺寸重排（getHeight 跟随）", () => {
    const { session } = makeSession();
    session.start();
    session.step();
    session.display.onFullScreenChange?.(true);
    expect(session.step()).toBe(true);
    // 全屏后整块 surface 都是应用画的绿色（含原本状态栏区域）。
    const pixels = session.surface.pixels;
    const top = 2 * SCREEN.width * 4 + 8;
    expect([pixels[top], pixels[top + 1], pixels[top + 2]]).toEqual([0, 255, 0]);
    session.destroy();
  });
});

describe("RuntimeSession：资源与清单", () => {
  it("套件属性进入 DisplayHost，getAppProperty 可读", () => {
    const { session } = makeSession();
    expect(session.display.properties.get("MIDlet-Name")).toBe("Session Test");
    session.destroy();
  });

  it("JAR 不是合法套件时构造抛错（不静默失败）", () => {
    expect(() => makeSession(new Uint8Array([1, 2, 3]))).toThrow();
  });

  it("className 不存在时 start 抛错", () => {
    const storage = sessionStorage();
    const session = new RuntimeSession({
      record: RECORD,
      app: { ...APP, className: "NoSuchMidlet" },
      jar: buildJar(),
      storage,
    });
    expect(() => session.start()).toThrow();
  });

  it("class 文件损坏时构造阶段就抛错，便于安装期拦下", () => {
    const bad = buildClassWithMethods({ name: "Broken", methods: [] });
    const jar = buildZip([
      {
        name: "META-INF/MANIFEST.MF",
        data: textBytes(
          [
            "Manifest-Version: 1.0",
            "MIDlet-Name: Bad",
            "MIDlet-Version: 1.0",
            "MIDlet-Vendor: T",
            "MIDlet-1: Bad, , Broken",
            "",
          ].join("\r\n"),
        ),
        method: 0,
      },
      { name: "Broken.class", data: bad.bytes.subarray(0, 12) },
    ]);
    // 套件本身能解析，但类在 loadProgram 时解析失败。
    expect(() => makeSession(jar)).toThrow();
  });
});

describe("RuntimeSession：设备档案与扩展分辨率", () => {
  it("deviceProfile 写入平台串、键码表、软键码与字体集，setDeviceProfile 可同步已有会话", () => {
    const storage = sessionStorage();
    const session = new RuntimeSession({
      record: RECORD,
      app: APP,
      jar: buildJar(),
      storage,
      screenSize: "176x220",
      deviceProfile: DEFAULT_DEVICE_PROFILE,
    });
    const runtime = (session as unknown as { runtime: { systemProperty(name: string): string | undefined } }).runtime;
    expect(session.platform).toBe("SonyEricssonS700");
    expect(runtime.systemProperty("j2me.key.up")).toBe("-1");
    expect(runtime.systemProperty("j2me.key.fire")).toBe("-5");
    expect(runtime.systemProperty("j2me.softkey.left")).toBe("-6");
    expect(runtime.systemProperty("j2me.softkey.right")).toBe("-7");
    expect(runtime.systemProperty("j2me.font.set")).toBe("ark-pixel");
    expect(runtime.systemProperty("j2me.font.small")).toBe("12");
    expect(runtime.systemProperty("j2me.font.medium")).toBe("14");
    expect(runtime.systemProperty("j2me.font.large")).toBe("16");
    // 实际整屏尺寸覆盖档案原生尺寸
    expect(runtime.systemProperty("j2me.screen.width")).toBe("176");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("220");
    session.setDeviceProfile(findDeviceProfile("nokia-ngage")!);
    expect(session.platform).toContain("NokiaN-Gage");
    expect(runtime.systemProperty("j2me.key.key5")).toBe("53");
    expect(runtime.systemProperty("j2me.font.large")).toBe("16");
    session.destroy();
  });

  it("platform 选项写入 microedition.platform，setPlatform 可更新已创建会话", () => {
    const storage = sessionStorage();
    const session = new RuntimeSession({
      record: RECORD,
      app: APP,
      jar: buildJar(),
      storage,
      screenSize: "176x220",
      platform: "Nokia6600/2.0 (4.03.38) Profile/MIDP-2.0 Configuration/CLDC-1.1",
    });
    const runtime = (session as unknown as { runtime: { systemProperty(name: string): string | undefined } }).runtime;
    expect(runtime.systemProperty("microedition.platform")).toContain("Nokia6600");
    expect(session.platform).toContain("Nokia6600");
    expect(runtime.systemProperty("j2me.screen.width")).toBe("176");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("220");
    session.setPlatform("SonyEricssonW900i");
    expect(session.platform).toBe("SonyEricssonW900i");
    expect(session.surface.width).toBe(176);
    expect(session.surface.height).toBe(220 - 48);
    session.setScreenSize("208x208");
    expect(runtime.systemProperty("j2me.screen.width")).toBe("208");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("208");
    expect(session.surface.width).toBe(208);
    expect(session.surface.height).toBe(208 - 48);
    session.destroy();
  });

  it("128×160 应用区为 128×112，176×220 应用区为 176×172", () => {
    const storage = sessionStorage();
    const small = new RuntimeSession({
      record: RECORD,
      app: APP,
      jar: buildJar(),
      storage,
      screenSize: "128x160",
    });
    expect([small.surface.width, small.surface.height]).toEqual([128, 112]);
    small.setScreenSize("176x220");
    expect([small.surface.width, small.surface.height]).toEqual([176, 172]);
    small.destroy();
  });
});
