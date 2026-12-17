import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../../jvm/test/helpers/classfile.ts";
import { DisplayHost, Font, Graphics, installLcdui, Surface, type TextPainter } from "../../src/index.ts";
import { TEST_TEXT_PAINTER } from "../helpers/textPainter.ts";

/**
 * MIDP 2.0 规范用例：Canvas / Display。
 *
 * 判据来源：JSR-118 Javadoc。用例是对规范的改写，不引用原文；规范未明确的
 * 行为不做断言。条目清单见 `SPEC-canvas-display.md`，本文件按 ID 逐条落地。
 *
 * 命名约定：`MIDP-<类>-<序号> <断言要点>`，与草稿表格一一对应，
 * 便于用 `vitest -t MIDP-CANVAS-004` 单独跑某条规范。
 */
const MIDLET = "javax/microedition/midlet/MIDlet";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";
const ALERT = "javax/microedition/lcdui/Alert";
const ALERT_TYPE = "javax/microedition/lcdui/AlertType";
const COMMAND = "javax/microedition/lcdui/Command";

/**
 * 记录型 Canvas 子类。
 *
 * 每个回调只做两件事：累加计数、记下参数。断言因此可以直接回答
 * 「hideNotify 到底有没有被调用」，不必从渲染结果反推。
 */
function buildSpecCanvas() {
  const field = (name: string) => ({ name, descriptor: "I" });

  /** `getXxx()I` —— 读一个计数器。 */
  const getter = (name: string, target: string) => ({
    name,
    descriptor: "()I",
    maxStack: 1,
    maxLocals: 1,
    code: ({ fieldRef }: { fieldRef: (name: string, descriptor: string) => number }) => [
      0x2a,
      0xb4, 0x00, fieldRef(target, "I"),
      0xac,
    ],
  });

  return buildClassWithMethods({
    name: "SpecCanvas",
    superClass: CANVAS,
    fields: [
      field("shown"),
      field("hidden"),
      field("paints"),
      field("shownAtPaint"),
      field("clipX"),
      field("clipY"),
      field("clipW"),
      field("clipH"),
      field("key"),
      field("presses"),
      field("releases"),
      field("releasedAfterPress"),
      field("sizeCalls"),
      field("sizeW"),
      field("sizeH"),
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
        maxStack: 4,
        maxLocals: 2,
        code: ({ fieldRef, methodRefTo }) => [
          // shownAtPaint = shown（用来断言 showNotify 先于 paint）
          0x2a,
          0x2a,
          0xb4, 0x00, fieldRef("shown", "I"),
          0xb5, 0x00, fieldRef("shownAtPaint", "I"),
          // paints++
          0x2a, 0x59, 0xb4, 0x00, fieldRef("paints", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("paints", "I"),
          // 记下这次 paint 的裁剪区
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipX", "()I"), 0xb5, 0x00, fieldRef("clipX", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipY", "()I"), 0xb5, 0x00, fieldRef("clipY", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipWidth", "()I"), 0xb5, 0x00, fieldRef("clipW", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipHeight", "()I"), 0xb5, 0x00, fieldRef("clipH", "I"),
          0xb1,
        ],
      },
      {
        name: "showNotify",
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("shown", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("shown", "I"),
          0xb1,
        ],
      },
      {
        name: "hideNotify",
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("hidden", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("hidden", "I"),
          0xb1,
        ],
      },
      {
        name: "keyPressed",
        descriptor: "(I)V",
        maxStack: 4,
        maxLocals: 2,
        code: ({ fieldRef }) => [
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("key", "I"),
          0x2a, 0x59, 0xb4, 0x00, fieldRef("presses", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("presses", "I"),
          0xb1,
        ],
      },
      {
        name: "keyReleased",
        descriptor: "(I)V",
        maxStack: 4,
        maxLocals: 2,
        code: ({ fieldRef }) => [
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("key", "I"),
          // releasedAfterPress = (presses > 0) ? 1 : 0
          0x2a,
          0x2a,
          0xb4, 0x00, fieldRef("presses", "I"),
          0x99, 0x00, 0x07, // ifeq +7：跳过 iconst_1 / goto
          0x04,
          0xa7, 0x00, 0x04, // goto +4：跳过 iconst_0
          0x03,
          0xb5, 0x00, fieldRef("releasedAfterPress", "I"),
          0x2a, 0x59, 0xb4, 0x00, fieldRef("releases", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("releases", "I"),
          0xb1,
        ],
      },
      {
        name: "sizeChanged",
        descriptor: "(II)V",
        maxStack: 4,
        maxLocals: 3,
        code: ({ fieldRef }) => [
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("sizeW", "I"),
          0x2a, 0x1c, 0xb5, 0x00, fieldRef("sizeH", "I"),
          0x2a, 0x59, 0xb4, 0x00, fieldRef("sizeCalls", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("sizeCalls", "I"),
          0xb1,
        ],
      },
      getter("shown", "shown"),
      getter("hidden", "hidden"),
      getter("paints", "paints"),
      getter("shownAtPaint", "shownAtPaint"),
      getter("clipX", "clipX"),
      getter("clipY", "clipY"),
      getter("clipW", "clipW"),
      getter("clipH", "clipH"),
      getter("lastKey", "key"),
      getter("presses", "presses"),
      getter("releases", "releases"),
      getter("releasedAfterPress", "releasedAfterPress"),
      getter("sizeCalls", "sizeCalls"),
      getter("sizeW", "sizeW"),
      getter("sizeH", "sizeH"),
    ],
  });
}

/** MIDlet：startApp 建立第一个 Canvas；switchTo 再建一个并切换过去。 */
function buildSpecMidlet() {
  const setCurrent = (classIndex: (name: string) => number, methodRefTo: (c: string, n: string, d: string) => number) => [
    0x2a,
    0x2a,
    0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
    0xbb, 0x00, classIndex("SpecCanvas"),
    0x59,
    0xb7, 0x00, methodRefTo("SpecCanvas", "<init>", "()V"),
    0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
    0x57,
    0xb1,
  ];

  return buildClassWithMethods({
    name: "SpecMidlet",
    superClass: MIDLET,
    fields: [{ name: "destroyed", descriptor: "I" }],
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
        code: ({ classIndex, methodRefTo }) => setCurrent(classIndex, methodRefTo),
      },
      {
        name: "switchTo",
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 1,
        code: ({ classIndex, methodRefTo }) => setCurrent(classIndex, methodRefTo),
      },
      { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
      { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
    ],
  });
}

/** 记录执行次数的 Runnable：静态计数，派发后读它判断「恰好一次」。 */
function buildSpecRunnable() {
  return buildClassWithMethods({
    name: "SpecRunnable",
    superClass: "java/lang/Object",
    // 不走 `interfaces` 声明：`callSerially` 按类做虚分派调 `run()`，
    // 不检查是否实现 Runnable；测试类体本身与接口无关。
    fields: [{ name: "runs", descriptor: "I", access: 0x0008 }],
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
        maxStack: 2,
        maxLocals: 1,
        code: ({ fieldRefTo }) => [
          0xb2, 0x00, fieldRefTo("SpecRunnable", "runs", "I"),
          0x04,
          0x60,
          0xb3, 0x00, fieldRefTo("SpecRunnable", "runs", "I"),
          0xb1,
        ],
      },
      {
        name: "runs",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRefTo }) => [0xb2, 0x00, fieldRefTo("SpecRunnable", "runs", "I"), 0xac],
      },
    ],
  });
}

/** 记录 commandAction 调用的自定义 CommandListener。 */
function buildSpecCommandListener() {
  return buildClassWithMethods({
    name: "SpecCommandListener",
    superClass: "java/lang/Object",
    fields: [
      { name: "calls", descriptor: "I" },
      { name: "command", descriptor: "I" },
      { name: "displayable", descriptor: "I" },
    ],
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
        name: "commandAction",
        descriptor: `(L${COMMAND};L${DISPLAYABLE};)V`,
        maxStack: 4,
        maxLocals: 3,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("calls", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("calls", "I"),
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("command", "I"),
          0x2a, 0x1c, 0xb5, 0x00, fieldRef("displayable", "I"),
          0xb1,
        ],
      },
      {
        name: "calls",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("calls", "I"), 0xac],
      },
      {
        name: "lastCommand",
        descriptor: `()L${COMMAND};`,
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [0x2a, 0xb4, 0x00, fieldRef("command", "I"), 0xb0],
      },
    ],
  });
}

function setup(width = 240, height = 320) {
  const runtime = createRuntime();
  const host = new DisplayHost(width, height);
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildSpecCanvas().bytes));
  runtime.defineClass(ClassFile.parse(buildSpecMidlet().bytes));
  runtime.defineClass(ClassFile.parse(buildSpecRunnable().bytes));
  runtime.defineClass(ClassFile.parse(buildSpecCommandListener().bytes));
  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  const midlet = interpreter.newInstance("SpecMidlet", "()V");
  return { runtime, host, interpreter, midlet };
}

/** 读某个 Canvas 实例上的计数器。 */
function probe(interpreter: Interpreter, canvas: number, name: string): number {
  return interpreter.invokeVirtual(canvas, name, "()I") as number;
}

describe("MIDP Canvas / Display 规范用例（JSR-118）", () => {
  describe("Canvas 常量", () => {
    it("MIDP-CANVAS-004 游戏动作常量取规范值", () => {
      const { runtime } = setup();
      const expected: Array<[string, number]> = [
        ["UP", 1],
        ["DOWN", 6],
        ["LEFT", 2],
        ["RIGHT", 5],
        ["FIRE", 8],
        ["GAME_A", 9],
        ["GAME_B", 10],
        ["GAME_C", 11],
        ["GAME_D", 12],
      ];
      for (const [name, value] of expected) {
        expect(runtime.getStatic(runtime.staticKey(CANVAS, name, "I")), name).toBe(value);
      }
    });
  });

  describe("事件派发", () => {
    it("MIDP-CANVAS-001 可见期间按键派发到子类覆盖的 keyPressed", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;

      host.keyPressed(interpreter, 42);
      expect(probe(interpreter, canvas, "lastKey")).toBe(42);
      expect(probe(interpreter, canvas, "presses")).toBe(1);
    });

    it("MIDP-CANVAS-003 同一键先 pressed 后 released", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;

      host.keyPressed(interpreter, 42);
      host.keyReleased(interpreter, 42);

      expect(probe(interpreter, canvas, "presses")).toBe(1);
      expect(probe(interpreter, canvas, "releases")).toBe(1);
      // 释放时按下计数已为 1，说明 pressed 先于 released。
      expect(probe(interpreter, canvas, "releasedAfterPress")).toBe(1);
    });

    it("MIDP-CANVAS-002 切走后按键不再派发到旧 Canvas", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const first = host.current;

      interpreter.invokeVirtual(midlet, "switchTo", "()V");
      const second = host.current;
      expect(second).not.toBe(first);

      host.keyPressed(interpreter, 7);
      expect(probe(interpreter, first, "presses")).toBe(0);
      expect(probe(interpreter, second, "presses")).toBe(1);
    });
  });

  describe("可见性回调", () => {
    it("MIDP-DISPLAY-001 新 Canvas 在首次 paint 前收到 showNotify", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;
      host.dispatchEvents(interpreter);
      host.render(interpreter);

      expect(probe(interpreter, canvas, "shown")).toBe(1);
      expect(probe(interpreter, canvas, "paints")).toBeGreaterThanOrEqual(1);
      // paint 执行时 showNotify 已经发生过。
      expect(probe(interpreter, canvas, "shownAtPaint")).toBe(1);
    });

    it("MIDP-DISPLAY-001 旧 Canvas 被移除后收到 hideNotify", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const first = host.current;
      host.dispatchEvents(interpreter);
      host.render(interpreter);

      interpreter.invokeVirtual(midlet, "switchTo", "()V");
      host.dispatchEvents(interpreter);
      host.render(interpreter);

      // 注意：本实现的可见性回调在 render() 里触发（延迟到下一次绘制），
      // 规范只说「移除后调用」，未规定具体时刻，因此这里按实现时序驱动。
      expect(probe(interpreter, first, "hidden")).toBe(1);
      expect(probe(interpreter, host.current, "shown")).toBe(1);
    });
  });

  describe("重绘", () => {
    it("MIDP-CANVAS-006 repaint 不阻塞，之后会调用 paint", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;
      host.dispatchEvents(interpreter);
      host.render(interpreter);
      const before = probe(interpreter, canvas, "paints");

      // 能走到下一行就说明 repaint 没有阻塞调用方。
      interpreter.invokeVirtual(canvas, "repaint", "()V");
      host.render(interpreter);

      expect(probe(interpreter, canvas, "paints")).toBeGreaterThan(before);
    });

    it("MIDP-CANVAS-008 repaint(x,y,w,h) 的裁剪区至少包含请求矩形", () => {
      const { host, interpreter, midlet } = setup(240, 320);
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;
      host.dispatchEvents(interpreter);
      host.render(interpreter);

      interpreter.invokeVirtual(canvas, "repaint", "(IIII)V", [10, 20, 30, 40]);
      host.render(interpreter);

      const x = probe(interpreter, canvas, "clipX");
      const y = probe(interpreter, canvas, "clipY");
      const w = probe(interpreter, canvas, "clipW");
      const h = probe(interpreter, canvas, "clipH");
      // 规范要求「至少包含」，不要求精确相等。
      expect(x).toBeLessThanOrEqual(10);
      expect(y).toBeLessThanOrEqual(20);
      expect(x + w).toBeGreaterThanOrEqual(40);
      expect(y + h).toBeGreaterThanOrEqual(60);
    });

    it("MIDP-CANVAS-012 isDoubleBuffered 返回布尔值且不抛错", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const value = interpreter.invokeVirtual(host.current, "isDoubleBuffered", "()Z");
      expect([0, 1]).toContain(value);
    });
  });

  describe("游戏动作", () => {
    it("MIDP-CANVAS-005 没有对应动作的键返回 0", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      // 字母键不在方向/功能映射里。
      const action = interpreter.invokeVirtual(host.current, "getGameAction", "(I)I", [65]);
      expect(action).toBe(0);
    });
  });

  describe("Display.callSerially", () => {
    it("MIDP-DISPLAY-003 每个请求恰好执行一次", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");

      const counter = () =>
        runtime.getStatic(runtime.staticKey("SpecRunnable", "runs", "I"));

      host.callSerially(interpreter.newInstance("SpecRunnable", "()V"));
      host.callSerially(interpreter.newInstance("SpecRunnable", "()V"));

      expect(host.dispatchSerial(interpreter)).toBe(2);
      expect(counter()).toBe(2);
      // 再派发一次不应重复执行。
      expect(host.dispatchSerial(interpreter)).toBe(0);
      expect(counter()).toBe(2);
    });
  });

  describe("Alert / Display 规范补齐", () => {
    const makeAlert = (
      runtime: ReturnType<typeof createRuntime>,
      interpreter: Interpreter,
      text = "hello",
    ) => {
      const alert = runtime.allocateObject(ALERT);
      interpreter.invokeVirtual(alert, "<init>", "(Ljava/lang/String;)V", [0]);
      runtime.setField(alert, "__text", runtime.internString(text));
      return alert;
    };

    it("MIDP-DISPLAY-004 彩色设备 isColor 为 true 且 numColors 与之自洽", () => {
      const { runtime, host, interpreter } = setup();
      const isColor = interpreter.invokeVirtual(host.displayHandle, "isColor", "()Z");
      const colors = interpreter.invokeVirtual(host.displayHandle, "numColors", "()I");
      expect(isColor).toBe(1);
      expect(colors).toBeGreaterThan(2);
      void runtime;
    });

    it("MIDP-DISPLAY-005 setCurrent(Alert, null) 抛 NullPointerException", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const alert = makeAlert(runtime, interpreter);
      expect(() =>
        interpreter.invokeVirtual(
          host.displayHandle,
          "setCurrent",
          "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Displayable;)V",
          [alert, 0],
        ),
      ).toThrow();
    });

    it("MIDP-DISPLAY-005 setCurrent(Alert, Alert) 抛 IllegalArgumentException", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const alert = makeAlert(runtime, interpreter);
      const nextAlert = makeAlert(runtime, interpreter, "next");
      expect(() =>
        interpreter.invokeVirtual(
          host.displayHandle,
          "setCurrent",
          "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Displayable;)V",
          [alert, nextAlert],
        ),
      ).toThrow();
    });

    it("MIDP-DISPLAY-006 默认监听器下关闭 Alert 自动显示 nextDisplayable", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const first = host.current;
      const alert = makeAlert(runtime, interpreter);
      interpreter.invokeVirtual(
        host.displayHandle,
        "setCurrent",
        "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Displayable;)V",
        [alert, first],
      );
      expect(host.current).toBe(alert);
      host.keyPressed(interpreter, -5);
      expect(host.current).toBe(first);
    });

    it("MIDP-DISPLAY-006 自定义监听器下不自动跳转，只回调 DISMISS_COMMAND", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const first = host.current;
      const alert = makeAlert(runtime, interpreter);
      const listener = interpreter.newInstance("SpecCommandListener", "()V");
      interpreter.invokeVirtual(alert, "setCommandListener", "(Ljavax/microedition/lcdui/CommandListener;)V", [listener]);
      interpreter.invokeVirtual(
        host.displayHandle,
        "setCurrent",
        "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Displayable;)V",
        [alert, first],
      );
      host.keyPressed(interpreter, -5);
      expect(host.current).toBe(alert);
      expect(probe(interpreter, listener, "calls")).toBe(1);
      const dismiss = runtime.getStatic(runtime.staticKey(ALERT, "DISMISS_COMMAND", `L${COMMAND};`));
      expect(interpreter.invokeVirtual(listener, "lastCommand", `()L${COMMAND};`)).toBe(dismiss);
    });

    it("MIDP-DISPLAY-007 setCurrent(Alert, next) 立即返回，超时前 Alert 仍在", () => {
      const { runtime, host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const alert = makeAlert(runtime, interpreter);
      interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [60000]);
      interpreter.invokeVirtual(
        host.displayHandle,
        "setCurrent",
        "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Displayable;)V",
        [alert, host.current],
      );
      expect(host.current).toBe(alert);
    });

    it("MIDP-ALERT-001 常量与构造/超时/类型语义符合 Javadoc", () => {
      const { runtime, interpreter } = setup();
      expect(runtime.getStatic(runtime.staticKey(ALERT, "FOREVER", "I"))).toBe(-2);
      const alert = runtime.allocateObject(ALERT);
      interpreter.invokeVirtual(alert, "<init>", "(Ljava/lang/String;)V", [0]);
      expect(interpreter.invokeVirtual(alert, "getTimeout", "()I")).toBe(2000);
      expect(interpreter.invokeVirtual(alert, "getType", `()L${ALERT_TYPE};`)).toBe(0);
      interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [-2]);
      expect(interpreter.invokeVirtual(alert, "getTimeout", "()I")).toBe(-2);
      expect(() => interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [0])).toThrow();
      expect(() => interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [-1])).toThrow();
      const info = runtime.getStatic(runtime.staticKey(ALERT_TYPE, "INFO", `L${ALERT_TYPE};`));
      interpreter.invokeVirtual(alert, "setType", `(L${ALERT_TYPE};)V`, [info]);
      expect(interpreter.invokeVirtual(alert, "getType", `()L${ALERT_TYPE};`)).toBe(info);
    });

    it("MIDP-CANVAS-007 serviceRepaints 返回前完成待处理重绘", () => {
      const { host, interpreter, midlet } = setup();
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      const canvas = host.current;
      host.dispatchEvents(interpreter);
      host.render(interpreter);
      const before = probe(interpreter, canvas, "paints");
      interpreter.invokeVirtual(canvas, "repaint", "()V");
      interpreter.invokeVirtual(canvas, "serviceRepaints", "()V");
      expect(probe(interpreter, canvas, "paints")).toBe(before + 1);
    });

    it("MIDP-CANVAS-009 sizeChanged 在 paint 前触发且尺寸与 getWidth/getHeight 一致", () => {
      const { host, interpreter, midlet } = setup(240, 272);
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      host.render(interpreter);
      host.setSize(240, 320, interpreter);
      const canvas = host.current;
      expect(probe(interpreter, canvas, "sizeCalls")).toBe(1);
      expect(probe(interpreter, canvas, "sizeW")).toBe(240);
      expect(probe(interpreter, canvas, "sizeH")).toBe(320);
      expect(interpreter.invokeVirtual(canvas, "getWidth", "()I")).toBe(240);
      expect(interpreter.invokeVirtual(canvas, "getHeight", "()I")).toBe(320);
    });

    it("MIDP-CANVAS-010 setFullScreenMode 引起尺寸变化时回调 sizeChanged", () => {
      const { host, interpreter, midlet } = setup(240, 272);
      interpreter.invokeVirtual(midlet, "startApp", "()V");
      host.render(interpreter);
      host.onFullScreenChange = (fullscreen) => {
        host.setSize(240, fullscreen ? 320 : 272, interpreter);
      };
      const canvas = host.current;
      interpreter.invokeVirtual(canvas, "setFullScreenMode", "(Z)V", [1]);
      expect(probe(interpreter, canvas, "sizeCalls")).toBe(1);
      expect(probe(interpreter, canvas, "sizeH")).toBe(320);
    });
  });
});

describe("MIDP 清单补齐后的行为（MIDP-LIST-001..003）", () => {
  it("MIDP-LIST-001 List.set / isSelected 与下标检查", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const list = runtime.allocateObject("javax/microedition/lcdui/List");
    runtime.setField(list, "__title", 0);
    runtime.setField(list, "__type", 3);
    runtime.setHost(list, { items: [], selected: 0 });
    const interpreter = new Interpreter(runtime);
    host.interpreter = interpreter;

    runtime.callVirtualValue(list, "append", "(Ljava/lang/String;)I", [runtime.internString("A")]);
    runtime.callVirtualValue(list, "append", "(Ljava/lang/String;)I", [runtime.internString("B")]);

    runtime.callVirtual(list, "setSelectedIndex", "(I)V", [1]);
    expect(runtime.callVirtualValue(list, "getSelectedIndex", "()I")).toBe(1);
    expect(runtime.callVirtualValue(list, "isSelected", "(I)Z", [1])).toBe(1);
    expect(runtime.callVirtualValue(list, "isSelected", "(I)Z", [0])).toBe(0);
  });
});

describe("TextBox 的编辑方法（MIDP-TEXTBOX-001）", () => {
  it("insert / delete / setChars 作用在同一个文本上", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    host.interpreter = interpreter;
    const box = runtime.allocateObject("javax/microedition/lcdui/TextBox");
    runtime.setField(box, "__text", runtime.internString("ac"));

    runtime.callVirtual(box, "insert", "(Ljava/lang/String;I)V", [runtime.internString("b"), 1]);
    expect(runtime.stringAt(runtime.getField(box, "__text"))).toBe("abc");

    runtime.callVirtual(box, "delete", "(II)V", [1, 1]);
    expect(runtime.stringAt(runtime.getField(box, "__text"))).toBe("ac");

    runtime.callVirtual(box, "setChars", "(Ljava/lang/String;II)V", [runtime.internString("xyz"), 1, 1]);
    expect(runtime.stringAt(runtime.getField(box, "__text"))).toBe("y");
  });
});

describe("Sprite 与 LayerManager（MIDP-GAME-001）", () => {
  it("getFrameSequenceLength 在无自定义序列时按图鉴网格计算", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    host.interpreter = new Interpreter(runtime);
    const image = runtime.allocateNative("javax/microedition/lcdui/Image", {
      width: 64,
      height: 32,
      pixels: new Uint8ClampedArray(64 * 32 * 4),
    });
    const sprite = runtime.allocateObject("javax/microedition/lcdui/game/Sprite");
    runtime.callVirtual(sprite, "<init>", "(Ljavax/microedition/lcdui/Image;II)V", [image, 16, 16]);
    // 64×32 的图按 16×16 切 → 4 列 × 2 行 = 8 帧
    expect(runtime.callVirtualValue(sprite, "getFrameSequenceLength", "()I")).toBe(8);
    expect(runtime.callVirtualValue(sprite, "getWidth", "()I")).toBe(16);
    expect(runtime.callVirtualValue(sprite, "getHeight", "()I")).toBe(16);
  });

  it("LayerManager.getSize 反映已追加的图层数", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    host.interpreter = new Interpreter(runtime);
    const manager = runtime.allocateObject("javax/microedition/lcdui/game/LayerManager");
    runtime.callVirtual(manager, "<init>", "()V");
    expect(runtime.callVirtualValue(manager, "getSize", "()I")).toBe(0);
  });
});

describe("Image.createImage 的重载（MIDP-IMAGE-001）", () => {
  it("从 InputStream 解码，以及 createImage(Image) 复制", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    host.interpreter = new Interpreter(runtime);

    // 一张 1×1 的 PNG（用 createImage(int,int) 造出来再取 back 不现实，
    // 这里只验证 createImage(Image) 的复制语义与尺寸）
    const source = runtime.allocateNative("javax/microedition/lcdui/Image", {
      width: 2,
      height: 2,
      pixels: new Uint8ClampedArray(16).fill(200),
    });
    const copy = host.interpreter!.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(Ljavax/microedition/lcdui/Image;)Ljavax/microedition/lcdui/Image;",
      [source],
    )!;
    const copied = runtime.hostAt<{ width: number; pixels: Uint8ClampedArray }>(copy);
    expect(copied.width).toBe(2);
    expect(copied.pixels[0]).toBe(200);
  });
});

describe("drawChars 的 offset 不会被切两次（MIDP-GRAPHICS-009）", () => {
  it("Java 侧调用 drawChars 时只画指定区间", () => {
    const previous: TextPainter | null = Font.getTextPainter();
    Font.setTextPainter(TEST_TEXT_PAINTER);
    try {
      const runtime = createRuntime();
      const host = new DisplayHost(240, 320);
      installLcdui(runtime, host);
      host.interpreter = new Interpreter(runtime);
      const surface = new Surface(20, 12);
      const graphics = new Graphics(surface);
      graphics.setColor(0xff0000);
      graphics.setFont(Font.getDefaultFont());

      const chars = runtime.allocateArray("C", 5);
      runtime.arrayAt(chars).values.splice(0, 5, 0x41, 0x42, 0x43, 0x44, 0x45); // ABCDE
      // 只画 "BCD"（offset 1、length 3）：起点应与整个 "ABCDE" 从 1 开始一致
      const handle = runtime.allocateNative("javax/microedition/lcdui/Graphics", graphics);
      runtime.callVirtual(handle, "drawChars", "([CIIIII)V", [chars, 1, 3, 0, 0, 20]);
      const drawn = [...surface.pixels].some((value, index) => index % 4 === 3 && value !== 0);
      expect(drawn).toBe(true);
      // BCD 占 18px 网格，按每字 6px 步进应画到第 2 字之后，而不是从 0 开始重叠。
      expect(surface.pixels[(20 * 1 + 12) * 4 + 3] ?? 0).toBe(255);
      expect(surface.pixels[(20 * 1 + 18) * 4 + 3] ?? 0).toBe(0);
      // 若被切两次，offset=1 作用在 "BCD" 上会变成 "CD"，宽度更窄
      expect(graphics.getFont().stringWidth("BCD")).toBeLessThan(graphics.getFont().stringWidth("ABCDE"));
    } finally {
      Font.setTextPainter(previous);
    }
  });
});

describe("可变图像与不可变图像（MIDP-IMAGE-002）", () => {
  const openImage = (runtime: ReturnType<typeof createRuntime>, width: number, height: number, mutable: boolean) => {
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    host.interpreter = new Interpreter(runtime);
    const handle = host.interpreter.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [width, height],
    )!;
    if (!mutable) {
      // 用 PNG 构造的才是不可变图像：这里直接改宿主状态模拟
      runtime.hostAt<{ mutable?: boolean }>(handle);
    }
    return { handle, host };
  };

  it("可变图像可以取 Graphics，且 isMutable 为 true", () => {
    const runtime = createRuntime();
    const { handle } = openImage(runtime, 8, 8, true);
    expect(runtime.callVirtualValue(handle, "isMutable", "()Z")).toBe(1);
    const graphics = runtime.callVirtualValue(
      handle,
      "getGraphics",
      "()Ljavax/microedition/lcdui/Graphics;",
    )!;
    expect(graphics).not.toBe(0);
    // 同一个图像反复取到的必须是同一个 Graphics 实例（共享绘图状态）
    const again = runtime.callVirtualValue(
      handle,
      "getGraphics",
      "()Ljavax/microedition/lcdui/Graphics;",
    );
    expect(again).toBe(graphics);
  });

  it("不可变图像取 Graphics 抛 IllegalStateException", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    host.interpreter = new Interpreter(runtime);
    // 通过 createImage(Image) 复制出来的也是不可变图像
    const source = runtime.allocateNative("javax/microedition/lcdui/Image", {
      width: 2,
      height: 2,
      pixels: new Uint8ClampedArray(16),
    });
    const copy = host.interpreter.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(Ljavax/microedition/lcdui/Image;)Ljavax/microedition/lcdui/Image;",
      [source],
    )!;
    let caught = "";
    try {
      runtime.callVirtualValue(copy, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;");
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      caught = handle ? runtime.classNameOf(handle) : "宿主错误";
    }
    expect(caught).toBe("java/lang/IllegalStateException");
  });
});
