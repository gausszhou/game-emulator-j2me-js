import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * `Alert.setTimeout`：到点后走与用户关闭相同的路径；FOREVER(-2) 永不自动关闭，
 * 自定义监听器只收到 `DISMISS_COMMAND`，且同一个 Alert 不会每拍重复触发。
 */
const ALERT = "javax/microedition/lcdui/Alert";
const CANVAS = "javax/microedition/lcdui/Canvas";
const COMMAND = "javax/microedition/lcdui/Command";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

function buildBaseCanvas() {
  return buildClassWithMethods({
    name: "BaseCanvas",
    superClass: CANVAS,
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
        maxStack: 1,
        maxLocals: 2,
        code: () => [0xb1],
      },
    ],
  });
}

function buildListener() {
  return buildClassWithMethods({
    name: "TimeoutListener",
    fields: [
      { name: "calls", descriptor: "I" },
      { name: "lastCommand", descriptor: `L${COMMAND};` },
      { name: "lastAlert", descriptor: `L${DISPLAYABLE};` },
    ],
    methods: [
      {
        name: "commandAction",
        descriptor: `(L${COMMAND};L${DISPLAYABLE};)V`,
        maxStack: 4,
        maxLocals: 3,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("calls", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("calls", "I"),
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("lastCommand", `L${COMMAND};`),
          0x2a, 0x1c, 0xb5, 0x00, fieldRef("lastAlert", `L${DISPLAYABLE};`),
          0xb1,
        ],
      },
    ],
  });
}

function setup() {
  const runtime = createRuntime();
  const host = new DisplayHost(64, 64);
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildBaseCanvas().bytes));
  runtime.defineClass(ClassFile.parse(buildListener().bytes));
  const interpreter = new Interpreter(runtime);
  host.enableEventThread();
  const fallback = interpreter.newInstance("BaseCanvas", "()V");
  const makeAlert = (text = "hello") => {
    const alert = runtime.allocateObject(ALERT);
    interpreter.invokeVirtual(alert, "<init>", "(Ljava/lang/String;)V", [runtime.internString(text)]);
    return alert;
  };
  const show = (alert: number, next = fallback) => {
    interpreter.invokeVirtual(
      host.displayHandle,
      "setCurrent",
      `(L${ALERT};L${DISPLAYABLE};)V`,
      [alert, next],
    );
  };
  const setCurrent = (alert: number) => {
    interpreter.invokeVirtual(
      host.displayHandle,
      "setCurrent",
      `(L${DISPLAYABLE};)V`,
      [alert],
    );
  };
  return { runtime, host, interpreter, fallback, makeAlert, show, setCurrent };
}

describe("Alert 超时", () => {
  it("到点前保持 Alert，到点后默认切回 nextDisplayable", () => {
    const originalNow = Date.now;
    let clock = 1_000;
    Date.now = () => clock;
    try {
      const { host, interpreter, fallback, makeAlert, show } = setup();
      const alert = makeAlert("timeout");
      interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [100]);
      show(alert, fallback);
      expect(host.current).toBe(alert);

      clock = 1_099;
      host.dispatchEvents(interpreter);
      expect(host.current).toBe(alert);

      clock = 1_100;
      host.dispatchEvents(interpreter);
      expect(host.current).toBe(fallback);

      // 已关闭后不再触发
      clock = 2_000;
      host.dispatchEvents(interpreter);
      expect(host.current).toBe(fallback);
    } finally {
      Date.now = originalNow;
    }
  });

  it("FOREVER(-2) 永不自动关闭；显示后修改 timeout 立即按新值生效", () => {
    const originalNow = Date.now;
    let clock = 5_000;
    Date.now = () => clock;
    try {
      // 情景 A：构造后先设 FOREVER 再显示，永远保持 Alert。
      const forever = setup();
      const foreverAlert = forever.makeAlert("forever");
      forever.interpreter.invokeVirtual(foreverAlert, "setTimeout", "(I)V", [-2]);
      forever.show(foreverAlert, forever.fallback);
      clock = 10_000_000;
      forever.host.dispatchEvents(forever.interpreter);
      expect(forever.host.current).toBe(foreverAlert);

      // 情景 B：显示后把超时改小，下一次 dispatch 按新值关闭。
      clock = 5_000;
      const short = setup();
      const alert = short.makeAlert("short");
      short.show(alert, short.fallback);
      short.interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [50]);
      clock = 5_050;
      short.host.dispatchEvents(short.interpreter);
      expect(short.host.current).toBe(short.fallback);
    } finally {
      Date.now = originalNow;
    }
  });

  it("自定义监听器只收到一次 DISMISS_COMMAND，不自动切换界面", () => {
    const originalNow = Date.now;
    let clock = 2_000;
    Date.now = () => clock;
    try {
      const { runtime, host, interpreter, fallback, makeAlert, show } = setup();
      const alert = makeAlert("custom");
      interpreter.invokeVirtual(alert, "setTimeout", "(I)V", [100]);
      const listener = runtime.allocateObject("TimeoutListener");
      interpreter.invokeVirtual(alert, "setCommandListener", "(Ljavax/microedition/lcdui/CommandListener;)V", [listener]);
      show(alert, fallback);

      clock = 2_100;
      host.dispatchEvents(interpreter);
      expect(host.current).toBe(alert);
      expect(runtime.getField(listener, "calls:I")).toBe(1);
      expect(runtime.getField(listener, "lastCommand:" + `L${COMMAND};`)).toBe(host.alertDismissCommand);
      expect(runtime.getField(listener, "lastAlert:" + `L${DISPLAYABLE};`)).toBe(alert);

      // 应用未切走时不能每拍重复回调。
      clock = 3_000;
      host.dispatchEvents(interpreter);
      expect(runtime.getField(listener, "calls:I")).toBe(1);
    } finally {
      Date.now = originalNow;
    }
  });
});
