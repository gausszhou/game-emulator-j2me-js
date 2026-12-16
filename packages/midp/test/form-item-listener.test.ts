import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * `Form.setItemStateListener`：ChoiceGroup / TextField 的交互式修改要回调
 * `itemStateChanged(Item)`，并且是表单级监听器收到发生变化的那个 Item。
 */
const FORM = "javax/microedition/lcdui/Form";
const CHOICE_GROUP = "javax/microedition/lcdui/ChoiceGroup";
const TEXT_FIELD = "javax/microedition/lcdui/TextField";
const ITEM = "javax/microedition/lcdui/Item";

function buildListener() {
  return buildClassWithMethods({
    name: "FormListener",
    fields: [
      { name: "calls", descriptor: "I" },
      { name: "lastItem", descriptor: `L${ITEM};` },
    ],
    methods: [
      {
        name: "itemStateChanged",
        descriptor: `(L${ITEM};)V`,
        maxStack: 4,
        maxLocals: 2,
        code: ({ fieldRef }) => [
          0x2a, 0x59, 0xb4, 0x00, fieldRef("calls", "I"), 0x04, 0x60,
          0xb5, 0x00, fieldRef("calls", "I"),
          0x2a, 0x1b, 0xb5, 0x00, fieldRef("lastItem", `L${ITEM};`),
          0xb1,
        ],
      },
    ],
  });
}

function setup() {
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildListener().bytes));
  const interpreter = new Interpreter(runtime);
  const intern = (text: string) => runtime.internString(text);

  const form = runtime.allocateObject(FORM);
  interpreter.invokeVirtual(form, "<init>", "(Ljava/lang/String;)V", [intern("form")]);
  const choice = runtime.allocateObject(CHOICE_GROUP);
  interpreter.invokeVirtual(choice, "<init>", "(Ljava/lang/String;I)V", [intern("choice"), 2]);
  interpreter.invokeVirtual(choice, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [intern("A"), 0]);
  interpreter.invokeVirtual(choice, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [intern("B"), 0]);
  interpreter.invokeVirtual(form, "append", `(L${ITEM};)I`, [choice]);
  const field = runtime.allocateObject(TEXT_FIELD);
  interpreter.invokeVirtual(field, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", [
    intern("name"),
    intern(""),
    12,
    0,
  ]);
  interpreter.invokeVirtual(form, "append", `(L${ITEM};)I`, [field]);
  const listener = runtime.allocateObject("FormListener");
  interpreter.invokeVirtual(form, "setItemStateListener", "(Ljavax/microedition/lcdui/ItemStateListener;)V", [listener]);
  host.current = form;
  return { runtime, host, interpreter, form, choice, field, listener };
}

describe("Form ItemStateListener", () => {
  it("ChoiceGroup 选中项变化时回调 itemStateChanged(choice)", () => {
    const h = setup();
    h.host.keyPressed(h.interpreter, -5);
    expect(h.runtime.getField(h.listener, "calls:I")).toBe(1);
    expect(h.runtime.getField(h.listener, `lastItem:L${ITEM};`)).toBe(h.choice);
    h.host.keyPressed(h.interpreter, -5);
    expect(h.runtime.getField(h.listener, "calls:I")).toBe(2);
  });

  it("TextField 文本变化时回调 itemStateChanged(field) 并更新内容", () => {
    const h = setup();
    // 方向键把焦点移到第二个 Item（TextField）。
    h.host.keyPressed(h.interpreter, -2);
    h.host.keyPressed(h.interpreter, 65);
    expect(h.runtime.getField(h.listener, "calls:I")).toBe(1);
    expect(h.runtime.getField(h.listener, `lastItem:L${ITEM};`)).toBe(h.field);
    const text = h.interpreter.invokeVirtual(h.field, "getString", "()Ljava/lang/String;")!;
    expect(h.runtime.stringAt(text)).toBe("A");
  });

  it("未设置 ItemStateListener 时交互修改不报错", () => {
    const h = setup();
    h.interpreter.invokeVirtual(h.form, "setItemStateListener", "(Ljavax/microedition/lcdui/ItemStateListener;)V", [0]);
    expect(() => h.host.keyPressed(h.interpreter, -5)).not.toThrow();
  });

  it("Item.notifyStateChanged 回调所属 Form 的监听器，移除 Item 后不再通知", () => {
    const h = setup();
    h.interpreter.invokeVirtual(h.field, "notifyStateChanged", "()V");
    expect(h.runtime.getField(h.listener, "calls:I")).toBe(1);
    expect(h.runtime.getField(h.listener, `lastItem:L${ITEM};`)).toBe(h.field);

    // 从 Form 删除后不再是任何表单的 Item，通知应静默无事发生。
    h.interpreter.invokeVirtual(h.form, "delete", "(I)V", [1]);
    h.interpreter.invokeVirtual(h.field, "notifyStateChanged", "()V");
    expect(h.runtime.getField(h.listener, "calls:I")).toBe(1);
  });
});
