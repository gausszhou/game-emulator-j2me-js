import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const TEXTBOX = "javax/microedition/lcdui/TextBox";
const ALERT = "javax/microedition/lcdui/Alert";
const LIST = "javax/microedition/lcdui/List";
const FORM = "javax/microedition/lcdui/Form";
const ITEM = "javax/microedition/lcdui/Item";
const STRING_ITEM = "javax/microedition/lcdui/StringItem";
const TEXT_FIELD = "javax/microedition/lcdui/TextField";
const CHOICE_GROUP = "javax/microedition/lcdui/ChoiceGroup";
const GAUGE = "javax/microedition/lcdui/Gauge";
const DATE_FIELD = "javax/microedition/lcdui/DateField";
const TICKER = "javax/microedition/lcdui/Ticker";

function buildMidlet() {
  return buildClassWithMethods({
    name: "TestMidlet",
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
        maxStack: 5,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(TEXTBOX),
          0x59,
          0x12, stringConstant("Title"),
          0x12, stringConstant("ab"),
          0x10, 0x14,
          0x03,
          0xb7, 0x00, methodRefTo(TEXTBOX, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V"),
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
      {
        name: "showAlert",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 2,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(ALERT),
          0x59,
          0x12, stringConstant("警告"),
          0x12, stringConstant("出错了"),
          0x01,
          0x07,
          0xb7, 0x00, methodRefTo(ALERT, "<init>", "(Ljava/lang/String;Ljava/lang/String;Ljavax/microedition/lcdui/Image;I)V"),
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
      {
        name: "startList",
        descriptor: "()V",
        maxStack: 4,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(LIST),
          0x59,
          0x12, stringConstant("Menu"),
          0x06,
          0xb7, 0x00, methodRefTo(LIST, "<init>", "(Ljava/lang/String;I)V"),
          0x4c,
          0x2b,
          0x12, stringConstant("One"),
          0xb6, 0x00, methodRefTo(LIST, "append", "(Ljava/lang/String;)I"),
          0x57,
          0x2b,
          0x12, stringConstant("Two"),
          0xb6, 0x00, methodRefTo(LIST, "append", "(Ljava/lang/String;)I"),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "startForm",
        descriptor: "()V",
        maxStack: 5,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(STRING_ITEM),
          0x59,
          0x12, stringConstant("L"),
          0x12, stringConstant("hello"),
          0xb7, 0x00, methodRefTo(STRING_ITEM, "<init>", "(Ljava/lang/String;Ljava/lang/String;)V"),
          0x4d,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "append", `(L${ITEM};)I`),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "startFormField",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(TEXT_FIELD),
          0x59,
          0x12, stringConstant("Name"),
          0x12, stringConstant(""),
          0x10, 0x08,
          0x03,
          0xb7, 0x00, methodRefTo(TEXT_FIELD, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V"),
          0x4d,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "append", `(L${ITEM};)I`),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "startChoice",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(CHOICE_GROUP),
          0x59,
          0x12, stringConstant("Pick"),
          0x04,
          0xb7, 0x00, methodRefTo(CHOICE_GROUP, "<init>", "(Ljava/lang/String;I)V"),
          0x4d,
          0x2c,
          0x12, stringConstant("One"),
          0x01,
          0xb6, 0x00, methodRefTo(CHOICE_GROUP, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I"),
          0x57,
          0x2c,
          0x12, stringConstant("Two"),
          0x01,
          0xb6, 0x00, methodRefTo(CHOICE_GROUP, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I"),
          0x57,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "append", `(L${ITEM};)I`),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "startGauge",
        descriptor: "()V",
        maxStack: 6,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(GAUGE),
          0x59,
          0x12, stringConstant("HP"),
          0x03,
          0x10, 0x64,
          0x10, 0x28,
          0xb7, 0x00, methodRefTo(GAUGE, "<init>", "(Ljava/lang/String;ZII)V"),
          0x4d,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "append", `(L${ITEM};)I`),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "startDateField",
        descriptor: "()V",
        maxStack: 5,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(DATE_FIELD),
          0x59,
          0x12, stringConstant("When"),
          0x04,
          0xb7, 0x00, methodRefTo(DATE_FIELD, "<init>", "(Ljava/lang/String;I)V"),
          0x4d,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "append", `(L${ITEM};)I`),
          0x57,
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "epochDate",
        descriptor: "()Ljava/util/Date;",
        maxStack: 4,
        maxLocals: 1,
        code: ({ classIndex, longConstant, methodRefTo }) => [
          0xbb, 0x00, classIndex("java/util/Date"),
          0x59,
          0x14, 0x00, longConstant(0, 0),
          0xb7, 0x00, methodRefTo("java/util/Date", "<init>", "(J)V"),
          0xb0,
        ],
      },
      {
        name: "startTicker",
        descriptor: "()V",
        maxStack: 5,
        maxLocals: 3,
        code: ({ classIndex, methodRefTo, stringConstant }) => [
          0xbb, 0x00, classIndex(FORM),
          0x59,
          0x12, stringConstant("Form"),
          0xb7, 0x00, methodRefTo(FORM, "<init>", "(Ljava/lang/String;)V"),
          0x4c,
          0xbb, 0x00, classIndex(TICKER),
          0x59,
          0x12, stringConstant("跑马灯"),
          0xb7, 0x00, methodRefTo(TICKER, "<init>", "(Ljava/lang/String;)V"),
          0x4d,
          0x2b,
          0x2c,
          0xb6, 0x00, methodRefTo(FORM, "setTicker", `(L${TICKER};)V`),
          0x2a,
          0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
          0x4d,
          0x2c,
          0x2b,
          0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
          0xb1,
        ],
      },
      {
        name: "destroyApp",
        descriptor: "(Z)V",
        maxStack: 0,
        maxLocals: 2,
        code: () => [0xb1],
      },
    ],
  });
}

function setup() {
  const runtime = createRuntime();
  runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
  const host = new DisplayHost(32, 32);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const midlet = runtime.allocateObject("TestMidlet");
  return { runtime, host, interpreter, midlet };
}

describe("高层 UI（M3）", () => {
  it("TextBox 显示文本、接收字符并回写", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    expect(interpreter.runtime.classNameOf(host.current)).toBe(TEXTBOX);
    expect(host.render(interpreter)).toBe(true);
    expect(host.surface.pixels[0]).toBe(0x22);

    host.keyPressed(interpreter, 65);
    const value = interpreter.invokeVirtual(host.current, "getString", "()Ljava/lang/String;");
    expect(interpreter.runtime.stringAt(value!)).toBe("abA");
    expect(interpreter.invokeVirtual(host.current, "size", "()I")).toBe(3);
  });

  it("Alert 显示后按 FIRE 回到原 Displayable", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startApp", "()V");
    interpreter.invokeVirtual(midlet, "showAlert", "()V");
    expect(interpreter.runtime.classNameOf(host.current)).toBe(ALERT);
    expect(host.render(interpreter)).toBe(true);

    host.keyPressed(interpreter, -5);
    expect(interpreter.runtime.classNameOf(host.current)).toBe(TEXTBOX);
  });

  it("Form 追加 StringItem 并可读取与渲染", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startForm", "()V");
    expect(interpreter.runtime.classNameOf(host.current)).toBe(FORM);
    expect(interpreter.invokeVirtual(host.current, "size", "()I")).toBe(1);
    const item = interpreter.invokeVirtual(host.current, "get", `(I)L${ITEM};`, [0]);
    expect(interpreter.runtime.stringAt(
      interpreter.invokeVirtual(item!, "getText", "()Ljava/lang/String;")!,
    )).toBe("hello");
    expect(host.render(interpreter)).toBe(true);
    expect(host.surface.pixels[0]).toBe(0x22);
  });

  it("Form 内的 TextField 接收输入并回写", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startFormField", "()V");
    expect(host.render(interpreter)).toBe(true);
    host.keyPressed(interpreter, 65);
    host.keyPressed(interpreter, 66);
    const item = interpreter.invokeVirtual(host.current, "get", `(I)L${ITEM};`, [0])!;
    const text = interpreter.invokeVirtual(item, "getString", "()Ljava/lang/String;")!;
    expect(interpreter.runtime.stringAt(text)).toBe("AB");
  });

  it("ChoiceGroup EXCLUSIVE 选择与渲染", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startChoice", "()V");
    const group = interpreter.invokeVirtual(host.current, "get", `(I)L${ITEM};`, [0])!;
    expect(interpreter.invokeVirtual(group, "size", "()I")).toBe(2);
    interpreter.invokeVirtual(group, "setSelectedIndex", "(I)V", [1]);
    expect(interpreter.invokeVirtual(group, "getSelectedIndex", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(group, "isSelected", "(I)Z", [1])).toBe(1);
    expect(host.render(interpreter)).toBe(true);
  });

  it("Gauge 取值、夹取与渲染", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startGauge", "()V");
    const gauge = interpreter.invokeVirtual(host.current, "get", `(I)L${ITEM};`, [0])!;
    expect(interpreter.invokeVirtual(gauge, "getValue", "()I")).toBe(40);
    interpreter.invokeVirtual(gauge, "setValue", "(I)V", [150]);
    expect(interpreter.invokeVirtual(gauge, "getValue", "()I")).toBe(100);
    expect(host.render(interpreter)).toBe(true);
  });

  it("DateField 设置与读取 Date", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startDateField", "()V");
    const field = interpreter.invokeVirtual(host.current, "get", `(I)L${ITEM};`, [0])!;
    const date = interpreter.invokeVirtual(midlet, "epochDate", "()Ljava/util/Date;")!;
    interpreter.invokeVirtual(field, "setDate", "(Ljava/util/Date;)V", [date]);
    const got = interpreter.invokeVirtual(field, "getDate", "()Ljava/util/Date;")!;
    expect(interpreter.invokeVirtual(got, "getTime", "()J")).toBe(0);
    expect(host.render(interpreter)).toBe(true);
  });

  it("Ticker 挂到 Displayable 并渲染", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startTicker", "()V");
    const ticker = interpreter.invokeVirtual(host.current, "getTicker", `()L${TICKER};`)!;
    expect(
      interpreter.runtime.stringAt(
        interpreter.invokeVirtual(ticker, "getString", "()Ljava/lang/String;")!,
      ),
    ).toBe("跑马灯");
    expect(host.render(interpreter)).toBe(true);
  });

  it("List 方向键移动选中项", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "startList", "()V");
    expect(interpreter.invokeVirtual(host.current, "getSelectedIndex", "()I")).toBe(0);
    host.keyPressed(interpreter, -2);
    expect(interpreter.invokeVirtual(host.current, "getSelectedIndex", "()I")).toBe(1);
    expect(host.render(interpreter)).toBe(true);
  });
});
