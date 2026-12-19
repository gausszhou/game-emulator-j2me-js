import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import type { AudioSink, HostServices, NetworkBackend } from "@gausszhou/j2me-pal";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, Font, installLcdui, type TextPainter } from "../src/index.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const COMMAND = "javax/microedition/lcdui/Command";
const COMMAND_LISTENER = "javax/microedition/lcdui/CommandListener";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/** Canvas 子类：画第一帧、按键记录、Command 处理。 */
function buildCanvas() {
  return buildClassWithMethods({
    name: "TestCanvas",
    superClass: CANVAS,
    fields: [
      { name: "key", descriptor: "I" },
      { name: "hit", descriptor: "I" },
      { name: "action", descriptor: "I" },
    ],
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"),
          0xb1,
        ],
      },
      {
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 6,
        maxLocals: 2,
        code: ({ intConstant, methodRefTo }) => [
          0x2b,
          0x12, intConstant(0xff0000),
          0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b,
          0x03, 0x03, 0x10, 0x0a, 0x10, 0x0a,
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0xb1,
        ],
      },
      {
        name: "keyPressed",
        descriptor: "(I)V",
        maxStack: 2,
        maxLocals: 2,
        code: ({ fieldRef, methodRefTo }) => [
          0x2a,
          0x59,
          0x1b,
          0xb6, 0x00, methodRefTo(CANVAS, "getGameAction", "(I)I"),
          0xb5, 0x00, fieldRef("action", "I"),
          0x2a,
          0x1b,
          0xb5, 0x00, fieldRef("key", "I"),
          0xb1,
        ],
      },
      {
        name: "actionValue",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a,
          0xb4, 0x00, fieldRef("action", "I"),
          0xac,
        ],
      },
      {
        name: "upConstant",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRefTo }) => [
          0xb2, 0x00, fieldRefTo(CANVAS, "UP", "I"),
          0xac,
        ],
      },
      {
        name: "lastKey",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a,
          0xb4, 0x00, fieldRef("key", "I"),
          0xac,
        ],
      },
      {
        name: "setupCommands",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 1,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0x2a,
          0xbb, 0x00, classIndex(COMMAND),
          0x59,
          0x12, stringConstant("Back"),
          0x04,
          0x03,
          0xb7, 0x00, methodRefTo(COMMAND, "<init>", "(Ljava/lang/String;II)V"),
          0xb6, 0x00, methodRefTo(CANVAS, "addCommand", `(L${COMMAND};)V`),
          0x2a,
          0x2a,
          0xb6, 0x00, methodRefTo(CANVAS, "setCommandListener", `(L${COMMAND_LISTENER};)V`),
          0xb1,
        ],
      },
      {
        name: "setupTwoCommands",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 1,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0x2a,
          0xbb, 0x00, classIndex(COMMAND),
          0x59,
          0x12, stringConstant("Back"),
          0x04,
          0x03,
          0xb7, 0x00, methodRefTo(COMMAND, "<init>", "(Ljava/lang/String;II)V"),
          0xb6, 0x00, methodRefTo(CANVAS, "addCommand", `(L${COMMAND};)V`),
          0x2a,
          0xbb, 0x00, classIndex(COMMAND),
          0x59,
          0x12, stringConstant("Exit"),
          0x07,
          0x03,
          0xb7, 0x00, methodRefTo(COMMAND, "<init>", "(Ljava/lang/String;II)V"),
          0xb6, 0x00, methodRefTo(CANVAS, "addCommand", `(L${COMMAND};)V`),
          0x2a,
          0x2a,
          0xb6, 0x00, methodRefTo(CANVAS, "setCommandListener", `(L${COMMAND_LISTENER};)V`),
          0xb1,
        ],
      },
      {
        name: "commandAction",
        descriptor: `(L${COMMAND};L${DISPLAYABLE};)V`,
        maxStack: 2,
        maxLocals: 3,
        code: ({ fieldRef }) => [
          0x2a,
          0x04,
          0xb5, 0x00, fieldRef("hit", "I"),
          0xb1,
        ],
      },
      {
        name: "hit",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a,
          0xb4, 0x00, fieldRef("hit", "I"),
          0xac,
        ],
      },
    ],
  });
}

/** MIDlet 子类：startApp 里创建 Canvas 并 setCurrent。 */
function buildMidlet() {
  return buildClassWithMethods({
    name: "TestMidlet",
    superClass: MIDLET,
    fields: [{ name: "destroyed", descriptor: "I" }],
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
        maxStack: 3,
        maxLocals: 1,
        code: ({ classIndex, methodRefTo }) => [
          0x2a,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0xbb, 0x00, classIndex("TestCanvas"),
          0x59,
          0xb7, 0x00, methodRefTo("TestCanvas", "<init>", "()V"),
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0x57,
          0xb1,
        ],
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      {
        name: "destroyApp",
        descriptor: "(Z)V",
        maxStack: 2,
        maxLocals: 2,
        code: ({ fieldRef }) => [
          0x2a,
          0x04,
          0xb5, 0x00, fieldRef("destroyed", "I"),
          0xb1,
        ],
      },
      {
        name: "destroyed",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a,
          0xb4, 0x00, fieldRef("destroyed", "I"),
          0xac,
        ],
      },
      {
        name: "name",
        descriptor: "()Ljava/lang/String;",
        maxStack: 2,
        maxLocals: 1,
        code: ({ stringConstant, methodRefTo }) => [
          0x2a,
          0x12, stringConstant("MIDlet-Name"),
          0xb6, 0x00, methodRefTo(MIDLET, "getAppProperty", "(Ljava/lang/String;)Ljava/lang/String;"),
          0xb0,
        ],
      },
      {
        name: "quit",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb6, 0x00, methodRefTo(MIDLET, "notifyDestroyed", "()V"),
          0xb1,
        ],
      },
    ],
  });
}

function setup(audio?: AudioSink, width = 32, height = 32, services?: HostServices) {
  const runtime = createRuntime();
  const host = new DisplayHost(
    width,
    height,
    undefined,
    audio,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    services,
  );
  host.properties.set("MIDlet-Name", "Test Suite");
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildCanvas().bytes));
  runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
  const interpreter = new Interpreter(runtime);
  const midlet = interpreter.newInstance("TestMidlet", "()V");
  return { runtime, host, interpreter, midlet };
}

describe("LCDUI 绑定", () => {
  it("MIDlet.startApp 创建 Canvas 并经 Display.setCurrent 设为主界面", () => {
    const { host, interpreter, midlet } = setup();
    expect(host.current).toBe(0);

    interpreter.invokeVirtual(midlet, "startApp", "()V");
    expect(host.current).not.toBe(0);
    expect(host.current).not.toBe(midlet);
    expect(runtimeClassName(interpreter, host.current)).toBe("TestCanvas");
  });

  it("Canvas.paint 画出第一帧", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    expect(host.render(interpreter)).toBe(true);

    const surface = host.surface;
    const at = (x: number, y: number) =>
      Array.from(surface.pixels.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4));
    expect(at(0, 0)).toEqual([255, 0, 0, 255]);
    expect(at(9, 9)).toEqual([255, 0, 0, 255]);
    expect(at(10, 10)).toEqual([0, 0, 0, 0]);
  });

  it("键事件分派到 Canvas 子类覆盖的 keyPressed", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    host.keyPressed(interpreter, 42);
    expect(interpreter.invokeVirtual(host.current, "lastKey", "()I")).toBe(42);
  });

  it("事件线程模式先入队，dispatchEvents 统一分派", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    host.enableEventThread();

    host.keyPressed(interpreter, 42);
    expect(interpreter.invokeVirtual(host.current, "lastKey", "()I")).toBe(0);
    expect(host.dispatchEvents(interpreter)).toBe(1);
    expect(interpreter.invokeVirtual(host.current, "lastKey", "()I")).toBe(42);
  });

  it("getGameAction 把方向键与数字键映射为动作", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    // 动作常量按 MIDP 2.0：UP=1、LEFT=2、RIGHT=5、DOWN=6、FIRE=8。
    host.keyPressed(interpreter, -1);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(1);
    host.keyPressed(interpreter, -3);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(2);
    host.keyPressed(interpreter, -4);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(5);
    host.keyPressed(interpreter, -2);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(6);
    host.keyPressed(interpreter, -5);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(8);
    host.keyPressed(interpreter, 53);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(8);
    host.keyPressed(interpreter, 55);
    expect(interpreter.invokeVirtual(host.current, "actionValue", "()I")).toBe(9);
  });

  it("Canvas.UP 等常量可读", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    expect(interpreter.invokeVirtual(host.current, "upConstant", "()I")).toBe(1);
  });

  it("MIDlet.getAppProperty 读取套件属性", () => {
    const { runtime, interpreter, midlet } = setup();
    const handle = interpreter.invokeVirtual(midlet, "name", "()Ljava/lang/String;");
    expect(handle).toBeDefined();
    expect(runtime.stringAt(handle!)).toBe("Test Suite");
  });

  it("notifyDestroyed 通知宿主并停止音频，不再重复调用 destroyApp", () => {
    const calls: string[] = [];
    const audio: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      stop: () => void calls.push("stop"),
    };
    const { host, interpreter, midlet } = setup(audio);
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    interpreter.invokeVirtual(midlet, "quit", "()V");
    expect(host.destroyed).toBe(true);
    expect(calls).toEqual(["stop"]);
    // notifyDestroyed 已经代表 MIDlet 完成清理，宿主不应再调 destroyApp
    expect(interpreter.invokeVirtual(midlet, "destroyed", "()I")).toBe(0);
  });
});

describe("宿主销毁生命周期", () => {
  it("shutdown 调用 destroyApp(true)、停止音频、清空事件队列且幂等", () => {
    const calls: string[] = [];
    const audio: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      stop: () => void calls.push("stop"),
    };
    const { host, interpreter, midlet } = setup(audio);
    let destroyedNotified = 0;
    host.onDestroy = () => {
      destroyedNotified += 1;
    };
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    host.enableEventThread();
    host.keyPressed(interpreter, 42);

    host.shutdown(interpreter);
    expect(host.destroyed).toBe(true);
    expect(interpreter.invokeVirtual(midlet, "destroyed", "()I")).toBe(1);
    expect(calls).toEqual(["stop"]);
    expect(destroyedNotified).toBe(1);
    expect(host.dispatchEvents(interpreter)).toBe(0);

    // 幂等：重复关闭不会再次调用 destroyApp / onDestroy
    host.shutdown(interpreter);
    expect(interpreter.invokeVirtual(midlet, "destroyed", "()I")).toBe(1);
    expect(destroyedNotified).toBe(1);
  });

  it("宿主关闭（挂断）会停止音频", () => {
    const calls: string[] = [];
    const audio: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      stop: () => void calls.push("stop"),
    };
    const { host, interpreter, midlet } = setup(audio);
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    host.shutdown(interpreter);
    expect(host.destroyed).toBe(true);
    expect(interpreter.invokeVirtual(midlet, "destroyed", "()I")).toBe(1);
    expect(calls).toEqual(["stop"]);
  });

  it("shutdown 与 notifyDestroyed 都会关闭网络后端，且只关闭一次", () => {
    let closed = 0;
    const network: NetworkBackend = {
      authorize: () => ({ decision: Promise.resolve(), cancel: () => undefined }),
      request: () => ({
        response: Promise.resolve({
          status: 200,
          statusText: "OK",
          headers: [],
          body: new Uint8Array(),
          url: "http://example.test/",
        }),
        cancel: () => undefined,
      }),
      close: () => {
        closed += 1;
      },
    };

    const hostA = setup(undefined, 32, 32, { network });
    hostA.interpreter.invokeVirtual(hostA.midlet, "startApp", "()V");
    hostA.host.shutdown(hostA.interpreter);
    hostA.host.shutdown(hostA.interpreter);
    expect(closed).toBe(1);

    const hostB = setup(undefined, 32, 32, { network });
    hostB.interpreter.invokeVirtual(hostB.midlet, "startApp", "()V");
    hostB.interpreter.invokeVirtual(hostB.midlet, "quit", "()V");
    expect(hostB.host.destroyed).toBe(true);
    expect(closed).toBe(2);
  });
});

describe("Command / 软键", () => {
  it("左软键触发第一个 Command 的 commandAction", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    interpreter.invokeVirtual(host.current, "setupCommands", "()V");

    expect(host.softKeyLeft(interpreter)).toBe(true);
    expect(interpreter.invokeVirtual(host.current, "hit", "()I")).toBe(1);
  });

  it("addCommand 按 Command 优先级插入，菜单与软键取排序后的首尾项", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    const canvas = host.current;
    const runtime = interpreter.runtime;
    const add = (label: string, priority: number): number => {
      const command = runtime.allocateObject(COMMAND);
      interpreter.invokeVirtual(command, "<init>", "(Ljava/lang/String;II)V", [
        runtime.internString(label),
        1,
        priority,
      ]);
      interpreter.invokeVirtual(canvas, "addCommand", `(L${COMMAND};)V`, [command]);
      return command;
    };
    add("Low", 7);
    add("High", 1);
    const middle = add("Mid", 4);

    const labels = () => {
      const list = (
        host as unknown as { commands: Map<number, number[]> }
      ).commands.get(canvas)!;
      return list.map((command) => runtime.stringAt(runtime.getField(command, "__label")));
    };
    expect(labels()).toEqual(["High", "Mid", "Low"]);

    interpreter.invokeVirtual(canvas, "removeCommand", `(L${COMMAND};)V`, [middle]);
    expect(labels()).toEqual(["High", "Low"]);
  });

  it("多个 Command 时 F1 展开菜单，方向键选择并触发", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    interpreter.invokeVirtual(host.current, "setupTwoCommands", "()V");

    expect(host.softKeyLeft(interpreter)).toBe(true);
    expect(host.render(interpreter)).toBe(true);
    const bottom = (host.height - 1) * host.width * 4;
    expect(host.surface.pixels[bottom]).toBe(0x22);

    host.keyPressed(interpreter, -2);
    host.keyPressed(interpreter, -5);
    expect(interpreter.invokeVirtual(host.current, "hit", "()I")).toBe(1);
  });

  it("render 消费待处理重绘请求，避免宿主每帧重复 paint", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    host.repaintRequested = true;
    expect(host.render(interpreter)).toBe(true);
    expect(host.repaintRequested).toBe(false);
  });

  it("底部命令栏与菜单按当前字体高度排版，不裁掉大字号文字", () => {
    const painter: TextPainter = {
      measure: (text) => text.length * 7,
      charWidth: () => 7,
      height: () => 14,
      baseline: () => 13,
      paint(buffer, _text, x, y, rgb, _font, clip) {
        const clipX = clip?.x ?? 0;
        const clipY = clip?.y ?? 0;
        const clipRight = clip ? clip.x + clip.width : buffer.width;
        const clipBottom = clip ? clip.y + clip.height : buffer.height;
        const red = (rgb >>> 16) & 0xff;
        const green = (rgb >>> 8) & 0xff;
        const blue = rgb & 0xff;
        for (let row = 0; row < 14; row += 1) {
          const targetY = y + row;
          if (targetY < clipY || targetY >= clipBottom || targetY >= buffer.height) continue;
          for (let column = 0; column < 7; column += 1) {
            const targetX = x + column;
            if (targetX < clipX || targetX >= clipRight || targetX >= buffer.width) continue;
            const index = (targetY * buffer.width + targetX) * 4;
            buffer.pixels[index] = red;
            buffer.pixels[index + 1] = green;
            buffer.pixels[index + 2] = blue;
            buffer.pixels[index + 3] = 255;
          }
        }
      },
    };
    const previous = Font.getTextPainter();
    Font.setTextPainter(painter);
    try {
      const { host, interpreter, midlet } = setup(undefined, 240, 320);
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      interpreter.invokeVirtual(host.current, "setupTwoCommands", "()V");
      host.render(interpreter);

      const at = (x: number, y: number) =>
        Array.from(host.surface.pixels.subarray((y * host.width + x) * 4, (y * host.width + x) * 4 + 4));
      // 14px 字体 → 18px 命令栏，文字上下各留 2px；最后一行字像素仍在栏内。
      const barTop = host.height - 18;
      expect(at(0, barTop - 1)).toEqual([0, 0, 0, 0]);
      expect(at(0, barTop)).toEqual([0x22, 0x22, 0x22, 255]);
      expect(at(4, barTop + 2)).toEqual([255, 255, 255, 255]);
      expect(at(4, barTop + 15)).toEqual([255, 255, 255, 255]);
      expect(at(4, host.height - 1)).toEqual([0x22, 0x22, 0x22, 255]);

      // 展开两项菜单：行高 16px，末项文字完整位于白色菜单框与命令栏之间。
      host.keyPressed(interpreter, -6);
      host.render(interpreter);
      const itemHeight = 16;
      const boxHeight = 2 * itemHeight + 4;
      const boxTop = barTop - boxHeight;
      const secondTop = boxTop + 2 + itemHeight;
      expect(at(8, secondTop)).toEqual([255, 255, 255, 255]);
      expect(at(8, secondTop + 1)).toEqual([0, 0, 0, 255]);
      expect(at(8, secondTop + 14)).toEqual([0, 0, 0, 255]);
      expect(at(8, secondTop + 15)).toEqual([255, 255, 255, 255]);
      expect(at(200, barTop)).toEqual([0x22, 0x22, 0x22, 255]);
    } finally {
      Font.setTextPainter(previous);
    }
  });

  it("透传的 -6/-7 按键也按 Command 语义处理（OS 外壳路径）", () => {
    const h = setup();
    h.interpreter.invokeVirtual(h.midlet, "startApp", "()V");
    h.interpreter.invokeVirtual(h.host.current, "setupTwoCommands", "()V");

    // -6 打开命令菜单，方向键选中第二项 Exit，FIRE 触发。
    h.host.keyPressed(h.interpreter, -6);
    h.host.keyPressed(h.interpreter, -2);
    h.host.keyPressed(h.interpreter, -5);
    expect(h.interpreter.invokeVirtual(h.host.current, "hit", "()I")).toBe(1);

    const other = setup();
    other.interpreter.invokeVirtual(other.midlet, "startApp", "()V");
    other.interpreter.invokeVirtual(other.host.current, "setupTwoCommands", "()V");
    // -7 直接触发 Exit Command，而不是当普通键交给 Canvas。
    other.host.keyPressed(other.interpreter, -7);
    expect(other.host.destroyed).toBe(false);
    expect(other.interpreter.invokeVirtual(other.host.current, "hit", "()I")).toBe(1);
  });

  it("右软键优先触发 Exit 命令而不是直接退出", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    interpreter.invokeVirtual(host.current, "setupTwoCommands", "()V");

    host.softKeyRight(interpreter);
    expect(host.destroyed).toBe(false);
    expect(interpreter.invokeVirtual(host.current, "hit", "()I")).toBe(1);
  });

  it("左软键没有 Command 时透传 -6 给 Canvas，不销毁 MIDlet", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    expect(host.softKeyLeft(interpreter)).toBe(false);
    expect(host.destroyed).toBe(false);
    expect(interpreter.invokeVirtual(host.current, "lastKey", "()I")).toBe(-6);
  });

  it("右软键没有 Exit Command 时透传 -7 给 Canvas，不退出游戏", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");

    host.softKeyRight(interpreter);
    expect(host.destroyed).toBe(false);
    expect(interpreter.invokeVirtual(midlet, "destroyed", "()I")).toBe(0);
    expect(interpreter.invokeVirtual(host.current, "lastKey", "()I")).toBe(-7);
  });
});

function runtimeClassName(interpreter: Interpreter, handle: number): string {
  return interpreter.runtime.classNameOf(handle);
}

describe("Displayable 生命周期", () => {
  it("切换 current 时调用 hideNotify / showNotify", () => {
    const built = buildClassWithMethods({
      name: "NotifyCanvas",
      superClass: CANVAS,
      fields: [
        { name: "shown", descriptor: "I" },
        { name: "hidden", descriptor: "I" },
      ],
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "showNotify",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef }) => [0x2a, 0x04, 0xb5, 0x00, fieldRef("shown", "I"), 0xb1],
        },
        {
          name: "hideNotify",
          descriptor: "()V",
          maxStack: 2,
          maxLocals: 1,
          code: ({ fieldRef }) => [0x2a, 0x04, 0xb5, 0x00, fieldRef("hidden", "I"), 0xb1],
        },
        {
          name: "paint",
          descriptor: `(L${GRAPHICS};)V`,
          maxStack: 0,
          maxLocals: 2,
          code: () => [0xb1],
        },
      ],
    });

    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);

    const first = interpreter.newInstance("NotifyCanvas", "()V");
    host.current = first;
    host.render(interpreter);
    expect(runtime.getField(first, "shown:I")).toBe(1);

    const second = interpreter.newInstance("NotifyCanvas", "()V");
    host.current = second;
    host.render(interpreter);
    expect(runtime.getField(first, "hidden:I")).toBe(1);
    expect(runtime.getField(second, "shown:I")).toBe(1);
  });
});

describe("Display.callSerially", () => {
  it("排队的 Runnable 在 dispatchSerial 时执行", () => {
    const built = buildClassWithMethods({
      name: "QueuedTask",
      superClass: "java/lang/Object",
      fields: [{ name: "flag", descriptor: "I", access: 0x0009 }],
      methods: [
        {
          name: "<init>",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0xb1,
          ],
        },
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          code: ({ fieldRef }) => [0x04, 0xb3, 0x00, fieldRef("flag", "I"), 0xb1],
        },
      ],
    });

    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    const task = interpreter.newInstance("QueuedTask", "()V");
    const display = runtime.allocateNative(DISPLAY, host);

    interpreter.invokeVirtual(display, "callSerially", "(Ljava/lang/Runnable;)V", [task]);
    expect(runtime.getStatic(runtime.staticKey("QueuedTask", "flag", "I"))).toBe(0);
    expect(host.dispatchSerial(interpreter)).toBe(1);
    expect(runtime.getStatic(runtime.staticKey("QueuedTask", "flag", "I"))).toBe(1);
  });

  it("run() 内重新 callSerially(this) 只留到下一拍执行，不在同一次派发里饿死渲染", () => {
    const built = buildClassWithMethods({
      name: "RequeueTask",
      superClass: "java/lang/Object",
      fields: [
        { name: "display", descriptor: `L${DISPLAY};` },
        { name: "runs", descriptor: "I", access: 0x0009 },
      ],
      methods: [
        {
          name: "<init>",
          descriptor: `(L${DISPLAY};)V`,
          maxStack: 2,
          maxLocals: 2,
          code: ({ fieldRef, methodRefTo }) => [
            0x2a,
            0xb7, 0x00, methodRefTo("java/lang/Object", "<init>", "()V"),
            0x2a,
            0x2b,
            0xb5, 0x00, fieldRef("display", `L${DISPLAY};`),
            0xb1,
          ],
        },
        {
          name: "run",
          descriptor: "()V",
          maxStack: 3,
          maxLocals: 1,
          code: ({ fieldRef, fieldRefTo, methodRefTo }) => [
            0xb2, 0x00, fieldRefTo("RequeueTask", "runs", "I"),
            0x04,
            0x60,
            0xb3, 0x00, fieldRefTo("RequeueTask", "runs", "I"),
            0x2a,
            0xb4, 0x00, fieldRef("display", `L${DISPLAY};`),
            0x2a,
            0xb6, 0x00, methodRefTo(DISPLAY, "callSerially", "(Ljava/lang/Runnable;)V"),
            0xb1,
          ],
        },
      ],
    });

    const runtime = createRuntime();
    const host = new DisplayHost(16, 16);
    installLcdui(runtime, host);
    runtime.defineClass(ClassFile.parse(built.bytes));
    const interpreter = new Interpreter(runtime);
    const display = runtime.allocateNative(DISPLAY, host);
    const task = interpreter.newInstance("RequeueTask", `(L${DISPLAY};)V`, [display]);
    const runsKey = runtime.staticKey("RequeueTask", "runs", "I");

    host.callSerially(task);
    expect(host.dispatchSerial(interpreter)).toBe(1);
    expect(runtime.getStatic(runsKey)).toBe(1);
    // 新入队的那一次必须留到下一拍，而不是在当前 while 循环里继续跑。
    expect(host.dispatchSerial(interpreter)).toBe(1);
    expect(runtime.getStatic(runsKey)).toBe(2);
  });
});
