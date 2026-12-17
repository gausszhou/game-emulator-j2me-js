import { createRuntime } from "@gausszhou/j2me-cldc";
import { Interpreter, JavaException, type Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

function setup(): { runtime: Runtime; interpreter: Interpreter } {
  const runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(240, 320));
  return { runtime, interpreter: new Interpreter(runtime) };
}

describe("LCDUI 原生方法自检", () => {
  it("所有声明的 native 方法都注册了实现", () => {
    const { runtime } = setup();
    const missing: string[] = [];
    for (const name of runtime.classNames()) {
      const classFile = runtime.getClass(name);
      for (const method of classFile?.methods ?? []) {
        if ((method.access & 0x0100) === 0) continue;
        if (!runtime.hasNative(name, method.name, method.descriptor)) {
          missing.push(`${name}.${method.name}${method.descriptor}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("stringAt(0) 抛可被 Java catch 的 NullPointerException", () => {
    const { runtime } = setup();
    let error: unknown;
    try {
      runtime.stringAt(0);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(JavaException);
    expect(runtime.classNameOf((error as JavaException).handle)).toBe(
      "java/lang/NullPointerException",
    );
  });
});

describe("ChoiceGroup 的完整方法面", () => {
  it("set/getImage、字体、fit policy 与 select command", () => {
    const { runtime, interpreter } = setup();
    const choice = runtime.allocateObject("javax/microedition/lcdui/ChoiceGroup");
    interpreter.invokeVirtual(choice, "<init>", "(Ljava/lang/String;I)V", [0, 2]);
    const label = runtime.internString("第一项");
    expect(
      interpreter.invokeVirtual(choice, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [
        label,
        0,
      ]),
    ).toBe(0);

    const replacement = runtime.internString("替换项");
    interpreter.invokeVirtual(choice, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [
      0,
      replacement,
      0,
    ]);
    expect(
      runtime.stringAt(interpreter.invokeVirtual(choice, "getString", "(I)Ljava/lang/String;", [0])!),
    ).toBe("替换项");
    expect(interpreter.invokeVirtual(choice, "getImage", "(I)Ljavax/microedition/lcdui/Image;", [0])).toBe(0);

    interpreter.invokeVirtual(choice, "setFitPolicy", "(I)V", [1]);
    expect(interpreter.invokeVirtual(choice, "getFitPolicy", "()I")).toBe(1);

    const defaultFont = interpreter.invokeVirtual(choice, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [0]);
    expect(defaultFont).not.toBe(0);
    interpreter.invokeVirtual(choice, "setFont", "(ILjavax/microedition/lcdui/Font;)V", [0, 0]);
    expect(interpreter.invokeVirtual(choice, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [0])).toBe(defaultFont);

    interpreter.invokeVirtual(choice, "setSelectCommand", "(Ljavax/microedition/lcdui/Command;)V", [0]);
    expect(runtime.getField(choice, "__selectCommand")).toBe(0);
  });
});

describe("Screen 层次与 ChoiceGroup 数组构造", () => {
  it("TextBox/Alert/List/Form 继承 Screen，Screen 继承 Displayable", () => {
    const { runtime } = setup();
    expect(runtime.getClass("javax/microedition/lcdui/Screen")?.superName).toBe(
      "javax/microedition/lcdui/Displayable",
    );
    for (const name of [
      "javax/microedition/lcdui/TextBox",
      "javax/microedition/lcdui/Alert",
      "javax/microedition/lcdui/List",
      "javax/microedition/lcdui/Form",
    ]) {
      expect(runtime.getClass(name)?.superName, name).toBe("javax/microedition/lcdui/Screen");
    }
  });

  it("ChoiceGroup(String,int,String[],Image[]) 与 setSelectedIndex(int,boolean)", () => {
    const { runtime, interpreter } = setup();
    const choice = runtime.allocateObject("javax/microedition/lcdui/ChoiceGroup");
    const a = runtime.internString("A");
    const b = runtime.internString("B");
    const strings = runtime.allocateArray("Ljava/lang/String;", 2);
    runtime.arrayAt(strings).values.splice(0, 2, a, b);
    const images = runtime.allocateArray("Ljavax/microedition/lcdui/Image;", 2);
    runtime.arrayAt(images).values.splice(0, 2, 0, 0);
    interpreter.invokeVirtual(
      choice,
      "<init>",
      "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V",
      [0, 2, strings, images],
    );
    expect(interpreter.invokeVirtual(choice, "size", "()I")).toBe(2);
    expect(runtime.stringAt(interpreter.invokeVirtual(choice, "getString", "(I)Ljava/lang/String;", [1])!)).toBe("B");
    interpreter.invokeVirtual(choice, "setSelectedIndex", "(IZ)V", [1, 1]);
    expect(interpreter.invokeVirtual(choice, "getSelectedIndex", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(choice, "isSelected", "(I)Z", [1])).toBe(1);
    interpreter.invokeVirtual(choice, "setSelectedIndex", "(IZ)V", [1, 0]);
    expect(interpreter.invokeVirtual(choice, "isSelected", "(I)Z", [1])).toBe(0);
  });
});
