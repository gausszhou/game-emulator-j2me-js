import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * MIDP 2.0 LCDUI 公共常量、缺失构造器/方法与高层组件边界语义。
 * 依据 JSR-118 Javadoc 的公开契约编写。
 */
const FORM = "javax/microedition/lcdui/Form";
const ITEM = "javax/microedition/lcdui/Item";
const STRING_ITEM = "javax/microedition/lcdui/StringItem";
const IMAGE_ITEM = "javax/microedition/lcdui/ImageItem";
const TEXT_FIELD = "javax/microedition/lcdui/TextField";
const TEXTBOX = "javax/microedition/lcdui/TextBox";
const CHOICE_GROUP = "javax/microedition/lcdui/ChoiceGroup";
const LIST = "javax/microedition/lcdui/List";
const GAUGE = "javax/microedition/lcdui/Gauge";
const DATE_FIELD = "javax/microedition/lcdui/DateField";
const SPACER = "javax/microedition/lcdui/Spacer";
const ALERT = "javax/microedition/lcdui/Alert";
const COMMAND = "javax/microedition/lcdui/Command";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const CANVAS = "javax/microedition/lcdui/Canvas";
const FONT = "javax/microedition/lcdui/Font";
const IMAGE = "javax/microedition/lcdui/Image";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    call(handle, "<init>", descriptor, args);
    return handle;
  };
  const intern = (text: string) => runtime.internString(text);
  const text = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  const staticInt = (owner: string, name: string) =>
    runtime.getStatic(runtime.staticKey(owner, name, "I"));
  return { runtime, host, interpreter, call, callStatic, make, intern, text, errorClass, staticInt };
}

describe("LCDUI 常量与 API 面", () => {
  it("Choice/List/ChoiceGroup/Command/Item/Gauge/Display/Font/Graphics 常量值符合规范", () => {
    const h = setup();
    const choice: Array<[string, number]> = [
      ["EXCLUSIVE", 1], ["MULTIPLE", 2], ["IMPLICIT", 3], ["POPUP", 4],
      ["TEXT_WRAP_DEFAULT", 0], ["TEXT_WRAP_ON", 1], ["TEXT_WRAP_OFF", 2],
    ];
    for (const owner of ["javax/microedition/lcdui/Choice", LIST, CHOICE_GROUP]) {
      for (const [name, value] of choice) expect(h.staticInt(owner, name), `${owner}.${name}`).toBe(value);
    }
    for (const [name, value] of [
      ["SCREEN", 1], ["BACK", 2], ["CANCEL", 3], ["OK", 4],
      ["HELP", 5], ["STOP", 6], ["EXIT", 7], ["ITEM", 8],
    ] as const) expect(h.staticInt(COMMAND, name)).toBe(value);
    for (const [name, value] of [
      ["LAYOUT_DEFAULT", 0], ["LAYOUT_LEFT", 1], ["LAYOUT_RIGHT", 2], ["LAYOUT_CENTER", 3],
      ["LAYOUT_TOP", 16], ["LAYOUT_BOTTOM", 32], ["LAYOUT_VCENTER", 48],
      ["LAYOUT_NEWLINE_BEFORE", 256], ["LAYOUT_NEWLINE_AFTER", 512],
      ["LAYOUT_SHRINK", 1024], ["LAYOUT_EXPAND", 2048],
      ["LAYOUT_VSHRINK", 4096], ["LAYOUT_VEXPAND", 8192], ["LAYOUT_2", 16384],
      ["PLAIN", 0], ["HYPERLINK", 1], ["BUTTON", 2],
    ] as const) expect(h.staticInt(ITEM, name), name).toBe(value);
    expect(h.staticInt(STRING_ITEM, "HYPERLINK")).toBe(1);
    expect(h.staticInt(STRING_ITEM, "BUTTON")).toBe(2);
    for (const [name, value] of [
      ["INDEFINITE", -1], ["CONTINUOUS_IDLE", 0], ["INCREMENTAL_IDLE", 1],
      ["CONTINUOUS_RUNNING", 2], ["INCREMENTAL_UPDATING", 3],
    ] as const) expect(h.staticInt(GAUGE, name), name).toBe(value);
    expect(h.staticInt(DISPLAY, "COLOR_BACKGROUND")).toBe(0);
    expect(h.staticInt(DISPLAY, "COLOR_HIGHLIGHTED_BORDER")).toBe(5);
    expect(h.staticInt(DISPLAY, "LIST_ELEMENT")).toBe(1);
    expect(h.staticInt(FONT, "FACE_MONOSPACE")).toBe(32);
    expect(h.staticInt(FONT, "FACE_PROPORTIONAL")).toBe(64);
    expect(h.staticInt(FONT, "FONT_INPUT_TEXT")).toBe(1);
    expect(h.staticInt("javax/microedition/lcdui/Graphics", "BASELINE")).toBe(64);
    const select = h.runtime.getStatic(
      h.runtime.staticKey(LIST, "SELECT_COMMAND", `L${COMMAND};`),
    );
    expect(select).not.toBe(0);
    expect(h.call(select, "getCommandType", "()I")).toBe(1);
    expect(h.call(select, "getLabel", "()Ljava/lang/String;")).not.toBe(0);
  });

  it("Command 构造器校验 null/非法类型，并支持 long label 构造器", () => {
    const h = setup();
    const cmd = h.runtime.allocateObject(COMMAND);
    expect(h.errorClass(() => h.call(cmd, "<init>", "(Ljava/lang/String;II)V", [0, 4, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(cmd, "<init>", "(Ljava/lang/String;II)V", [h.intern("x"), 99, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(cmd, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [
      h.intern("OK"), h.intern("Confirm"), 4, 2,
    ]);
    expect(h.text(h.call(cmd, "getLabel", "()Ljava/lang/String;"))).toBe("OK");
    expect(h.text(h.call(cmd, "getLongLabel", "()Ljava/lang/String;"))).toBe("Confirm");
    expect(h.call(cmd, "getCommandType", "()I")).toBe(4);
    expect(h.call(cmd, "getPriority", "()I")).toBe(2);
  });

  it("Choice 接口形状与 List/ChoiceGroup 实现关系", () => {
    const h = setup();
    const choice = h.runtime.getClass("javax/microedition/lcdui/Choice")!;
    expect(choice).toBeDefined();
    expect(h.runtime.isAssignable(LIST, "javax/microedition/lcdui/Choice")).toBe(true);
    expect(h.runtime.isAssignable(CHOICE_GROUP, "javax/microedition/lcdui/Choice")).toBe(true);
  });
});

describe("Form/List/ChoiceGroup 的构造与元素语义", () => {
  it("Form(String, Item[]) 构造器校验 null 元素与重复归属", () => {
    const h = setup();
    const a = h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;)V", [h.intern("A"), h.intern("a")]);
    const b = h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;)V", [h.intern("B"), h.intern("b")]);
    const items = h.runtime.allocateArray(`L${ITEM};`, 2);
    h.runtime.arrayAt(items).values.splice(0, 2, a, b);
    const form = h.make(FORM, "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V", [h.intern("F"), items]);
    expect(h.call(form, "size", "()I")).toBe(2);
    expect(h.call(form, "get", `(I)L${ITEM};`, [1])).toBe(b);

    const emptyForm = h.make(FORM, "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V", [h.intern("E"), 0]);
    expect(h.call(emptyForm, "size", "()I")).toBe(0);
    const withNull = h.runtime.allocateArray(`L${ITEM};`, 1);
    expect(
      h.errorClass(() => h.make(FORM, "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V", [h.intern("N"), withNull])),
    ).toBe("java/lang/NullPointerException");
    const reuse = h.runtime.allocateArray(`L${ITEM};`, 1);
    h.runtime.arrayAt(reuse).values[0] = a;
    expect(
      h.errorClass(() => h.make(FORM, "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V", [h.intern("R"), reuse])),
    ).toBe("java/lang/IllegalStateException");
  });

  it("List(String,int,String[],Image[]) 校验数组与类型，支持 SELECT_COMMAND 与字体默认值", () => {
    const h = setup();
    const strings = h.runtime.allocateArray("Ljava/lang/String;", 2);
    h.runtime.arrayAt(strings).values.splice(0, 2, h.intern("A"), h.intern("B"));
    const images = h.runtime.allocateArray(`L${IMAGE};`, 2);
    const list = h.make(
      LIST,
      "(Ljava/lang/String;I[Ljava/lang/String;[L${IMAGE};)V".replace("L${IMAGE}", "Ljavax/microedition/lcdui/Image"),
      [h.intern("L"), 1, strings, images],
    );
    expect(h.call(list, "size", "()I")).toBe(2);
    expect(h.text(h.call(list, "getString", "(I)Ljava/lang/String;", [1]))).toBe("B");
    expect(h.call(list, "getSelectedIndex", "()I")).toBe(0);
    expect(h.call(list, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [0])).not.toBe(0);

    const badType = h.runtime.allocateObject(LIST);
    expect(
      h.errorClass(() => h.call(badType, "<init>", "(Ljava/lang/String;I)V", [h.intern("x"), 4])),
    ).toBe("java/lang/IllegalArgumentException");
    const nullStrings = h.runtime.allocateObject(LIST);
    expect(
      h.errorClass(() =>
        h.call(nullStrings, "<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V", [
          h.intern("x"), 1, 0, 0,
        ]),
      ),
    ).toBe("java/lang/NullPointerException");
    const nullElem = h.runtime.allocateArray("Ljava/lang/String;", 1);
    expect(
      h.errorClass(() =>
        h.call(nullStrings, "<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V", [
          h.intern("x"), 1, nullElem, 0,
        ]),
      ),
    ).toBe("java/lang/NullPointerException");
    const mismatchImages = h.runtime.allocateArray(`L${IMAGE};`, 1);
    expect(
      h.errorClass(() =>
        h.call(nullStrings, "<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V", [
          h.intern("x"), 1, strings, mismatchImages,
        ]),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    // List 的 MULTIPLE 常量是 2，字符串 null 必须抛 NPE，fit policy 只允许 0..2。
    const multi = h.make(LIST, "(Ljava/lang/String;I)V", [h.intern("M"), 2]);
    expect(h.call(multi, "append", "(Ljava/lang/String;)I", [h.intern("A")])).toBe(0);
    expect(h.errorClass(() => h.call(multi, "append", "(Ljava/lang/String;)I", [0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(multi, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(multi, "setFitPolicy", "(I)V", [3]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(multi, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [5]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
  });

  it("ChoiceGroup 数组构造与 POPUP 常量、null 字符串、默认字体", () => {
    const h = setup();
    const strings = h.runtime.allocateArray("Ljava/lang/String;", 1);
    h.runtime.arrayAt(strings).values[0] = h.intern("A");
    const choice = h.make(
      CHOICE_GROUP,
      "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V",
      [h.intern("C"), 4, strings, 0],
    );
    expect(h.call(choice, "getType", "()I")).toBe(4);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(0);
    expect(h.call(choice, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [0])).not.toBe(0);
    const bad = h.runtime.allocateObject(CHOICE_GROUP);
    expect(h.errorClass(() => h.call(bad, "<init>", "(Ljava/lang/String;I)V", [h.intern("x"), 3]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(
      h.errorClass(() =>
        h.call(bad, "<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V", [
          h.intern("x"), 1, 0, 0,
        ]),
      ),
    ).toBe("java/lang/NullPointerException");
    expect(
      h.errorClass(() => h.call(choice, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [0, 0, 0])),
    ).toBe("java/lang/NullPointerException");
    expect(h.errorClass(() => h.call(choice, "setFitPolicy", "(I)V", [9]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });
});

describe("TextBox/TextField 的约束、容量与编辑 API", () => {
  it("TextBox 构造/容量/约束/字符数组读写与编辑边界", () => {
    const h = setup();
    const box = h.runtime.allocateObject(TEXTBOX);
    expect(h.errorClass(() => h.call(box, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("t"), h.intern("a"), 0, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(box, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("t"), h.intern("a"), 4, 99]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(box, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("t"), h.intern("abc"), 2, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(box, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("t"), h.intern("abc"), 4, 2]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(box, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("t"), h.intern("123"), 5, 2]);
    expect(h.call(box, "size", "()I")).toBe(3);
    expect(h.call(box, "getCaretPosition", "()I")).toBe(3);
    expect(h.errorClass(() => h.call(box, "setString", "(Ljava/lang/String;)V", [h.intern("12a")]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(box, "setString", "(Ljava/lang/String;)V", [h.intern("123456")]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(box, "setString", "(Ljava/lang/String;)V", [0]);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("");
    h.call(box, "setString", "(Ljava/lang/String;)V", [h.intern("12345")]);
    expect(h.call(box, "setMaxSize", "(I)I", [3])).toBe(3);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("123");
    expect(h.errorClass(() => h.call(box, "setMaxSize", "(I)I", [0]))).toBe("java/lang/IllegalArgumentException");

    const chars = h.runtime.allocateArray("C", 3);
    expect(h.call(box, "getChars", "([C)I", [chars])).toBe(3);
    expect(h.runtime.arrayAt(chars).values).toEqual([49, 50, 51]);
    expect(h.errorClass(() => h.call(box, "getChars", "([C)I", [0]))).toBe("java/lang/NullPointerException");
    const tooShort = h.runtime.allocateArray("C", 1);
    expect(h.errorClass(() => h.call(box, "getChars", "([C)I", [tooShort]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    h.call(box, "setChars", "([CII)V", [chars, 1, 2]);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("23");
    h.call(box, "insert", "(Ljava/lang/String;I)V", [h.intern("1"), 0]);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("123");
    h.call(box, "delete", "(II)V", [1, 1]);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("13");
    expect(h.errorClass(() => h.call(box, "delete", "(II)V", [2, 2]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    h.call(box, "setConstraints", "(I)V", [0]);
    expect(h.call(box, "getConstraints", "()I")).toBe(0);
    h.call(box, "setString", "(Ljava/lang/String;)V", [h.intern("abc")]);
    h.call(box, "setConstraints", "(I)V", [2]);
    expect(h.text(h.call(box, "getString", "()Ljava/lang/String;"))).toBe("");
    expect(h.errorClass(() => h.call(box, "setConstraints", "(I)V", [0xffff]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });

  it("TextField 具备与 TextBox 同等的构造/编辑/约束/字体字段 API", () => {
    const h = setup();
    const field = h.runtime.allocateObject(TEXT_FIELD);
    expect(h.errorClass(() => h.call(field, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("L"), 0, 4, 2]))).toBe("");
    h.call(field, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [h.intern("L"), h.intern("123"), 5, 2]);
    const chars = h.runtime.allocateArray("C", 3);
    expect(h.call(field, "getChars", "([C)I", [chars])).toBe(3);
    h.call(field, "setChars", "([CII)V", [chars, 0, 2]);
    expect(h.text(h.call(field, "getString", "()Ljava/lang/String;"))).toBe("12");
    h.call(field, "insert", "(Ljava/lang/String;I)V", [h.intern("3"), 2]);
    expect(h.text(h.call(field, "getString", "()Ljava/lang/String;"))).toBe("123");
    h.call(field, "delete", "(II)V", [0, 1]);
    expect(h.text(h.call(field, "getString", "()Ljava/lang/String;"))).toBe("23");
    expect(h.call(field, "size", "()I")).toBe(2);
    expect(h.call(field, "getCaretPosition", "()I")).toBe(2);
    expect(h.call(field, "setMaxSize", "(I)I", [1])).toBe(1);
    expect(h.text(h.call(field, "getString", "()Ljava/lang/String;"))).toBe("2");
    h.call(field, "setMaxSize", "(I)I", [4]);
    h.call(field, "setConstraints", "(I)V", [0]);
    h.call(field, "setString", "(Ljava/lang/String;)V", [h.intern("a1")]);
    expect(h.errorClass(() => h.call(field, "insert", "(Ljava/lang/String;I)V", [0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    h.call(field, "setInitialInputMode", "(Ljava/lang/String;)V", [h.intern("MIDP_UPPERCASE_LATIN")]);
    expect(h.text(h.call(field, "getString", "()Ljava/lang/String;"))).toBe("a1");
  });
});

describe("Alert/Gauge/DateField/Spacer/Item 的边界语义", () => {
  it("Alert 构造器保存图片，setIndicator 校验 Gauge 限制", () => {
    const h = setup();
    const image = h.callStatic(IMAGE, "createImage", "(II)Ljavax/microedition/lcdui/Image;", [2, 2])!;
    const alert = h.make(ALERT, "(Ljava/lang/String;Ljava/lang/String;Ljavax/microedition/lcdui/Image;I)V", [
      h.intern("T"), h.intern("M"), image, 1,
    ]);
    expect(h.call(alert, "getImage", "()Ljavax/microedition/lcdui/Image;")).toBe(image);
    const gauge = h.make(GAUGE, "(Ljava/lang/String;ZII)V", [0, 0, 10, 3]);
    h.call(alert, "setIndicator", "(Ljavax/microedition/lcdui/Gauge;)V", [gauge]);
    expect(h.call(alert, "getIndicator", "()Ljavax/microedition/lcdui/Gauge;")).toBe(gauge);
    const interactive = h.make(GAUGE, "(Ljava/lang/String;ZII)V", [0, 1, 10, 3]);
    expect(h.errorClass(() => h.call(alert, "setIndicator", "(Ljavax/microedition/lcdui/Gauge;)V", [interactive]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const labeled = h.make(GAUGE, "(Ljava/lang/String;ZII)V", [h.intern("x"), 0, 10, 3]);
    expect(h.errorClass(() => h.call(alert, "setIndicator", "(Ljavax/microedition/lcdui/Gauge;)V", [labeled]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });

  it("Gauge 构造/无限状态/setMaxValue 规则", () => {
    const h = setup();
    const bad = h.runtime.allocateObject(GAUGE);
    expect(h.errorClass(() => h.call(bad, "<init>", "(Ljava/lang/String;ZII)V", [0, 1, 0, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(bad, "<init>", "(Ljava/lang/String;ZII)V", [0, 0, -2, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(bad, "<init>", "(Ljava/lang/String;ZII)V", [0, 0, -1, 4]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const indefinite = h.make(GAUGE, "(Ljava/lang/String;ZII)V", [0, 0, -1, 2]);
    expect(h.call(indefinite, "getValue", "()I")).toBe(2);
    h.call(indefinite, "setValue", "(I)V", [0]);
    expect(h.errorClass(() => h.call(indefinite, "setValue", "(I)V", [9]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(indefinite, "setMaxValue", "(I)V", [10]);
    expect(h.call(indefinite, "getMaxValue", "()I")).toBe(10);
    expect(h.call(indefinite, "getValue", "()I")).toBe(0);
    h.call(indefinite, "setValue", "(I)V", [8]);
    h.call(indefinite, "setMaxValue", "(I)V", [5]);
    expect(h.call(indefinite, "getValue", "()I")).toBe(5);
    expect(() => h.call(indefinite, "setMaxValue", "(I)V", [-1])).not.toThrow();
    expect(h.call(indefinite, "getMaxValue", "()I")).toBe(-1);
    expect(h.call(indefinite, "getValue", "()I")).toBe(0);

    const interactive = h.make(GAUGE, "(Ljava/lang/String;ZII)V", [0, 1, 5, 99]);
    expect(h.call(interactive, "getValue", "()I")).toBe(5);
    expect(h.errorClass(() => h.call(interactive, "setMaxValue", "(I)V", [0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });

  it("DateField 模式校验与 TimeZone 构造器；Spacer 尺寸与限制；Item 布局/首选尺寸", () => {
    const h = setup();
    const badDate = h.runtime.allocateObject(DATE_FIELD);
    expect(h.errorClass(() => h.call(badDate, "<init>", "(Ljava/lang/String;I)V", [0, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const date = h.make(DATE_FIELD, "(Ljava/lang/String;I)V", [0, 2]);
    expect(h.call(date, "getInputMode", "()I")).toBe(2);
    h.call(date, "setInputMode", "(I)V", [3]);
    expect(h.call(date, "getInputMode", "()I")).toBe(3);
    expect(h.errorClass(() => h.call(date, "setInputMode", "(I)V", [9]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const zone = h.callStatic("java/util/TimeZone", "getDefault", "()Ljava/util/TimeZone;")!;
    const date2 = h.make(DATE_FIELD, "(Ljava/lang/String;ILjava/util/TimeZone;)V", [0, 1, zone]);
    expect(h.call(date2, "getDate", "()Ljava/util/Date;")).toBe(0);

    expect(h.errorClass(() => h.make(SPACER, "(II)V", [-1, 0]))).toBe("java/lang/IllegalArgumentException");
    const spacer = h.make(SPACER, "(II)V", [3, 4]);
    expect(h.call(spacer, "getMinimumWidth", "()I")).toBe(3);
    expect(h.call(spacer, "getMinimumHeight", "()I")).toBe(4);
    h.call(spacer, "setMinimumSize", "(II)V", [5, 6]);
    expect(h.call(spacer, "getMinimumWidth", "()I")).toBe(5);
    expect(h.errorClass(() => h.call(spacer, "setLabel", "(Ljava/lang/String;)V", [h.intern("x")]))).toBe(
      "java/lang/IllegalStateException",
    );
    expect(h.errorClass(() => h.call(spacer, "addCommand", `(L${COMMAND};)V`, [0]))).toBe(
      "java/lang/IllegalStateException",
    );

    const item = h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;)V", [0, h.intern("x")]);
    expect(h.errorClass(() => h.call(item, "setLayout", "(I)V", [0x8000]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(item, "setLayout", "(I)V", [0x300]); // NEWLINE_BEFORE|NEWLINE_AFTER
    expect(h.call(item, "getLayout", "()I")).toBe(0x300);
    expect(h.errorClass(() => h.call(item, "setPreferredSize", "(II)V", [-2, 10]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(item, "setPreferredSize", "(II)V", [10, 20]);
    expect(h.call(item, "getPreferredWidth", "()I")).toBe(10);
    expect(h.call(item, "getPreferredHeight", "()I")).toBe(20);
    const cmd = h.make(COMMAND, "(Ljava/lang/String;II)V", [h.intern("Go"), 8, 1]);
    h.call(item, "setDefaultCommand", `(L${COMMAND};)V`, [cmd]);
    expect(h.runtime.getField(item, "__defaultCommand")).toBe(cmd);
  });

  it("StringItem/ImageItem 外观模式与字体 API", () => {
    const h = setup();
    expect(h.errorClass(() => h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;I)V", [0, h.intern("x"), 3]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const item = h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;I)V", [0, h.intern("x"), 1]);
    expect(h.call(item, "getAppearanceMode", "()I")).toBe(1);
    expect(h.call(item, "getFont", "()Ljavax/microedition/lcdui/Font;")).not.toBe(0);
    const font = h.callStatic(FONT, "getFont", "(III)Ljavax/microedition/lcdui/Font;", [0, 1, 0])!;
    h.call(item, "setFont", "(Ljavax/microedition/lcdui/Font;)V", [font]);
    expect(h.call(item, "getFont", "()Ljavax/microedition/lcdui/Font;")).toBe(font);

    const image = h.callStatic(IMAGE, "createImage", "(II)Ljavax/microedition/lcdui/Image;", [1, 1])!;
    const imgItem = h.make(
      IMAGE_ITEM,
      "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;I)V",
      [h.intern("L"), image, 3, h.intern("alt"), 2],
    );
    expect(h.call(imgItem, "getAppearanceMode", "()I")).toBe(2);
    expect(h.call(imgItem, "getLayout", "()I")).toBe(3);
    expect(h.errorClass(() => h.make(IMAGE_ITEM, "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;I)V", [0, image, 0, 0, 9]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.make(IMAGE_ITEM, "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;)V", [0, image, 0x8000, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });
});

describe("Display/Canvas/Font 的 API 校验", () => {
  it("Display.setCurrent(null) 不改变当前界面，setCurrentItem 与 getColor 等校验", () => {
    const h = setup();
    const midlet = h.runtime.allocateObject("javax/microedition/midlet/MIDlet");
    h.call(midlet, "<init>", "()V");
    const display = h.callStatic(DISPLAY, "getDisplay", "(Ljavax/microedition/midlet/MIDlet;)Ljavax/microedition/lcdui/Display;", [midlet])!;
    expect(h.errorClass(() => h.callStatic(DISPLAY, "getDisplay", "(Ljavax/microedition/midlet/MIDlet;)Ljavax/microedition/lcdui/Display;", [0]))).toBe(
      "java/lang/NullPointerException",
    );
    const form = h.make(FORM, "(Ljava/lang/String;)V", [h.intern("F")]);
    h.call(display, "setCurrent", `(L${DISPLAYABLE};)V`, [form]);
    h.call(display, "setCurrent", `(L${DISPLAYABLE};)V`, [0]);
    expect(h.call(display, "getCurrent", `()L${DISPLAYABLE};`)).toBe(form);

    expect(h.errorClass(() => h.call(display, "setCurrentItem", "(Ljavax/microedition/lcdui/Item;)V", [0]))).toBe(
      "java/lang/NullPointerException",
    );
    const item = h.make(STRING_ITEM, "(Ljava/lang/String;Ljava/lang/String;)V", [0, h.intern("x")]);
    expect(h.errorClass(() => h.call(display, "setCurrentItem", "(Ljavax/microedition/lcdui/Item;)V", [item]))).toBe(
      "java/lang/IllegalStateException",
    );
    h.call(form, "append", `(L${ITEM};)I`, [item]);
    h.call(display, "setCurrent", `(L${DISPLAYABLE};)V`, [0]);
    h.call(display, "setCurrentItem", "(Ljavax/microedition/lcdui/Item;)V", [item]);
    expect(h.call(display, "getCurrent", `()L${DISPLAYABLE};`)).toBe(form);

    expect(h.call(display, "getColor", "(I)I", [0])).toBe(0xffffff);
    expect(h.call(display, "getColor", "(I)I", [1])).toBe(0x000000);
    expect(h.errorClass(() => h.call(display, "getColor", "(I)I", [6]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(display, "getBestImageWidth", "(I)I", [0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.call(display, "getBestImageWidth", "(I)I", [1])).toBeGreaterThan(0);
    expect(h.errorClass(() => h.call(display, "vibrate", "(I)Z", [-1]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.call(display, "vibrate", "(I)Z", [0])).toBe(0);
  });

  it("Canvas.repaint(x,y,w,h) 对不可见/非正宽高无效；Displayable.addCommand(null) 抛 NPE", () => {
    const h = setup();
    const canvas = h.runtime.allocateObject(CANVAS);
    h.call(canvas, "<init>", "()V");
    h.host.current = canvas;
    h.host.repaintRequested = false;
    h.call(canvas, "repaint", "(IIII)V", [0, 0, 0, 10]);
    expect(h.host.repaintRequested).toBe(false);
    h.call(canvas, "repaint", "(IIII)V", [0, 0, 10, 0]);
    expect(h.host.repaintRequested).toBe(false);
    h.call(canvas, "repaint", "(IIII)V", [0, 0, 10, 10]);
    expect(h.host.repaintRequested).toBe(true);
    h.host.repaintRequested = false;
    h.host.current = 0;
    h.call(canvas, "repaint", "(IIII)V", [0, 0, 10, 10]);
    expect(h.host.repaintRequested).toBe(false);

    expect(h.errorClass(() => h.call(canvas, "addCommand", `(L${COMMAND};)V`, [0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(() => h.call(canvas, "removeCommand", `(L${COMMAND};)V`, [0])).not.toThrow();
    const cmd = h.make(COMMAND, "(Ljava/lang/String;II)V", [h.intern("A"), 1, 1]);
    h.call(canvas, "addCommand", `(L${COMMAND};)V`, [cmd]);
    h.call(canvas, "addCommand", `(L${COMMAND};)V`, [cmd]);
    const list = (h.host as unknown as { commands: Map<number, number[]> }).commands.get(canvas)!;
    expect(list.filter((c) => c === cmd)).toHaveLength(1);
  });

  it("Font.getFont 与 charsWidth/substringWidth 参数校验", () => {
    const h = setup();
    expect(h.errorClass(() => h.callStatic(FONT, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [2]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.callStatic(FONT, "getFont", "(III)Ljavax/microedition/lcdui/Font;", [1, 0, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.callStatic(FONT, "getFont", "(III)Ljavax/microedition/lcdui/Font;", [0, 8, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.callStatic(FONT, "getFont", "(III)Ljavax/microedition/lcdui/Font;", [0, 0, 1]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const font = h.callStatic(FONT, "getFont", "(III)Ljavax/microedition/lcdui/Font;", [32, 1, 16])!;
    const chars = h.runtime.allocateArray("C", 2);
    expect(h.errorClass(() => h.call(font, "charsWidth", "([CII)I", [chars, 0, 3]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(font, "charsWidth", "([CII)I", [0, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(font, "substringWidth", "(Ljava/lang/String;II)I", [h.intern("ab"), 1, 2]))).toBe(
      "java/lang/StringIndexOutOfBoundsException",
    );
    expect(h.call(font, "substringWidth", "(Ljava/lang/String;II)I", [h.intern("ab"), 0, 2])).toBeGreaterThan(0);
  });
});
