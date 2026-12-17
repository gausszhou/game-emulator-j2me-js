import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * MIDP 2.0 高层组件的边界语义：ChoiceGroup / Form 的下标与所有权、
 * Image 区域读写与变换尺寸。
 */
const CHOICE = "javax/microedition/lcdui/ChoiceGroup";
const FORM = "javax/microedition/lcdui/Form";
const STRING_ITEM = "javax/microedition/lcdui/StringItem";
const ITEM = "javax/microedition/lcdui/Item";
const IMAGE = "javax/microedition/lcdui/Image";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(64, 64);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  const intern = (text: string) => runtime.internString(text);
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  const text = (handle: number | undefined) => runtime.stringAt(handle ?? 0);
  const makeChoice = (type: number, labels: string[] = []) => {
    const choice = runtime.allocateObject(CHOICE);
    call(choice, "<init>", "(Ljava/lang/String;I)V", [intern("choice"), type]);
    for (const label of labels) {
      call(choice, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [intern(label), 0]);
    }
    return choice;
  };
  return { runtime, host, interpreter, call, callStatic, intern, errorClass, text, makeChoice };
}

describe("ChoiceGroup 的选中与边界语义", () => {
  it("构造类型与数组长度校验", () => {
    const h = setup();
    const choice = h.runtime.allocateObject(CHOICE);
    expect(
      h.errorClass(() => h.call(choice, "<init>", "(Ljava/lang/String;I)V", [h.intern("x"), 0])),
    ).toBe("java/lang/IllegalArgumentException");

    const strings = h.runtime.allocateArray("Ljava/lang/String;", 2);
    h.runtime.arrayAt(strings).values.splice(0, 2, h.intern("A"), h.intern("B"));
    const images = h.runtime.allocateArray("Ljavax/microedition/lcdui/Image;", 1);
    expect(
      h.errorClass(() =>
        h.call(choice, "<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V", [
          h.intern("x"),
          1,
          strings,
          images,
        ]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });

  it("MULTIPLE 的 flags、选中计数与游标", () => {
    const h = setup();
    const choice = h.makeChoice(2, ["A", "B", "C"]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(-1);
    h.call(choice, "setSelectedIndex", "(IZ)V", [0, 1]);
    h.call(choice, "setSelectedIndex", "(IZ)V", [2, 1]);
    expect(h.call(choice, "isSelected", "(I)Z", [0])).toBe(1);
    expect(h.call(choice, "isSelected", "(I)Z", [2])).toBe(1);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(0);

    const flags = h.runtime.allocateArray("Z", 3);
    expect(h.call(choice, "getSelectedFlags", "([Z)I", [flags])).toBe(2);
    expect(h.runtime.arrayAt(flags).values).toEqual([1, 0, 1]);

    const next = h.runtime.allocateArray("Z", 3);
    h.runtime.arrayAt(next).values.splice(0, 3, 0, 1, 1);
    h.call(choice, "setSelectedFlags", "([Z)V", [next]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(1);
    expect(h.call(choice, "isSelected", "(I)Z", [1])).toBe(1);
    h.call(choice, "setSelectedIndex", "(IZ)V", [1, 0]);
    expect(h.call(choice, "isSelected", "(I)Z", [1])).toBe(0);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(2);

    const shortFlags = h.runtime.allocateArray("Z", 1);
    expect(h.errorClass(() => h.call(choice, "getSelectedFlags", "([Z)I", [shortFlags]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(choice, "setSelectedFlags", "([Z)V", [shortFlags]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(h.errorClass(() => h.call(choice, "getSelectedFlags", "([Z)I", [0]))).toBe(
      "java/lang/NullPointerException",
    );
  });

  it("EXCLUSIVE 保持单选：setSelectedIndex(i,false) 无效，setSelectedFlags 取第一个 true", () => {
    const h = setup();
    const choice = h.makeChoice(1, ["A", "B", "C"]);
    expect(h.call(choice, "isSelected", "(I)Z", [0])).toBe(1);
    h.call(choice, "setSelectedIndex", "(IZ)V", [2, 1]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(2);
    expect(h.call(choice, "isSelected", "(I)Z", [2])).toBe(1);
    expect(h.call(choice, "isSelected", "(I)Z", [0])).toBe(0);
    h.call(choice, "setSelectedIndex", "(IZ)V", [2, 0]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(2);
    expect(h.call(choice, "isSelected", "(I)Z", [2])).toBe(1);

    const next = h.runtime.allocateArray("Z", 3);
    h.runtime.arrayAt(next).values.splice(0, 3, 0, 1, 1);
    h.call(choice, "setSelectedFlags", "([Z)V", [next]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(1);
    expect(h.call(choice, "isSelected", "(I)Z", [1])).toBe(1);
    expect(h.call(choice, "isSelected", "(I)Z", [2])).toBe(0);
  });

  it("insert/delete 调整游标并校验越界", () => {
    const h = setup();
    const choice = h.makeChoice(1, ["A", "B"]);
    h.call(choice, "setSelectedIndex", "(I)V", [1]);
    h.call(choice, "insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [0, h.intern("X"), 0]);
    expect(h.call(choice, "size", "()I")).toBe(3);
    // 原选中项 B 现在在下标 2
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(2);
    expect(h.text(h.call(choice, "getString", "(I)Ljava/lang/String;", [1]))).toBe("A");
    h.call(choice, "delete", "(I)V", [0]);
    expect(h.call(choice, "getSelectedIndex", "()I")).toBe(1);

    expect(
      h.errorClass(() =>
        h.call(choice, "insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [9, h.intern("X"), 0]),
      ),
    ).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(choice, "delete", "(I)V", [-1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(choice, "getString", "(I)Ljava/lang/String;", [5]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(choice, "isSelected", "(I)Z", [5]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(
      h.errorClass(() => h.call(choice, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [5, h.intern("X"), 0])),
    ).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(choice, "getImage", "(I)Ljavax/microedition/lcdui/Image;", [5]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(choice, "getFont", "(I)Ljavax/microedition/lcdui/Font;", [5]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
  });
});

describe("Form 的所有权与下标语义", () => {
  const makeItem = (h: ReturnType<typeof setup>, text = "item") => {
    const item = h.runtime.allocateObject(STRING_ITEM);
    h.call(item, "<init>", "(Ljava/lang/String;Ljava/lang/String;)V", [h.intern("L"), h.intern(text)]);
    return item;
  };
  const makeForm = (h: ReturnType<typeof setup>) => {
    const form = h.runtime.allocateObject(FORM);
    h.call(form, "<init>", "(Ljava/lang/String;)V", [h.intern("form")]);
    return form;
  };

  it("append/insert/set/get/delete 校验下标、null 与重复归属", () => {
    const h = setup();
    const form = makeForm(h);
    const other = makeForm(h);
    const a = makeItem(h, "a");
    const b = makeItem(h, "b");

    expect(h.errorClass(() => h.call(form, "append", `(L${ITEM};)I`, [0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.call(form, "append", `(L${ITEM};)I`, [a])).toBe(0);
    expect(h.errorClass(() => h.call(form, "append", `(L${ITEM};)I`, [a]))).toBe(
      "java/lang/IllegalStateException",
    );
    expect(h.errorClass(() => h.call(other, "append", `(L${ITEM};)I`, [a]))).toBe(
      "java/lang/IllegalStateException",
    );
    h.call(form, "append", `(L${ITEM};)I`, [b]);
    expect(h.call(form, "size", "()I")).toBe(2);

    expect(h.errorClass(() => h.call(form, "get", `(I)L${ITEM};`, [2]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(form, "delete", "(I)V", [-1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(form, "insert", `(IL${ITEM};)V`, [3, makeItem(h)]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(form, "set", `(I L${ITEM};)V`.replace(" ", ""), [2, makeItem(h)]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );

    // set 替换后旧 Item 不再属于 Form，可以重新 append 到另一个 Form。
    const replacement = makeItem(h, "replacement");
    h.call(form, "set", `(I L${ITEM};)V`.replace(" ", ""), [0, replacement]);
    expect(h.call(other, "append", `(L${ITEM};)I`, [a])).toBe(0);
    expect(h.errorClass(() => h.call(form, "set", `(I L${ITEM};)V`.replace(" ", ""), [0, replacement]))).not.toBe(
      "",
    );
    h.call(form, "delete", "(I)V", [0]);
    expect(h.call(other, "append", `(L${ITEM};)I`, [replacement])).toBe(1);
  });

  it("append(Image) 对 null 抛 NullPointerException", () => {
    const h = setup();
    const form = makeForm(h);
    expect(h.errorClass(() => h.call(form, "append", "(Ljavax/microedition/lcdui/Image;)I", [0]))).toBe(
      "java/lang/NullPointerException",
    );
  });
});

describe("Image 的区域读写与变换校验", () => {
  const makeImage = (h: ReturnType<typeof setup>, width: number, height: number, pixels: number[]) => {
    const rgb = h.runtime.allocateArray("I", pixels.length);
    h.runtime.arrayAt(rgb).values.splice(0, pixels.length, ...pixels);
    return h.callStatic(IMAGE, "createRGBImage", `([IIIZ)L${IMAGE};`, [rgb, width, height, 1])!;
  };

  it("createImage(byte[],off,len) 与 createRGBImage 的数组边界", () => {
    const h = setup();
    const bytes = h.runtime.allocateArray("B", 4);
    h.runtime.arrayAt(bytes).values.splice(0, 4, 1, 2, 3, 4);
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createImage", `([BII)L${IMAGE};`, [0, 0, 1]),
      ),
    ).toBe("java/lang/NullPointerException");
    for (const [off, len] of [[-1, 1], [0, 0], [0, 5], [5, 1], [3, 2]] as const) {
      expect(
        h.errorClass(() => h.callStatic(IMAGE, "createImage", `([BII)L${IMAGE};`, [bytes, off, len])),
        `(${off},${len})`,
      ).toBe("java/lang/ArrayIndexOutOfBoundsException");
    }

    // 区间合法但内容不是图片：解码失败按规范抛 IllegalArgumentException。
    expect(
      h.errorClass(() => h.callStatic(IMAGE, "createImage", `([BII)L${IMAGE};`, [bytes, 0, 4])),
    ).toBe("java/lang/IllegalArgumentException");

    const shortRgb = h.runtime.allocateArray("I", 3);
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createRGBImage", `([IIIZ)L${IMAGE};`, [shortRgb, 2, 2, 1]),
      ),
    ).toBe("java/lang/ArrayIndexOutOfBoundsException");
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createRGBImage", `([IIIZ)L${IMAGE};`, [shortRgb, 0, 2, 1]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });

  it("getRGB 校验 null、源区域、scanlength 与目标越界（越界不改数组）", () => {
    const h = setup();
    const image = makeImage(h, 2, 2, [
      0xffff0000, 0xff00ff00,
      0xff0000ff, 0xffffffff,
    ]);
    expect(h.call(image, "getWidth", "()I")).toBe(2);
    expect(h.call(image, "getHeight", "()I")).toBe(2);

    expect(
      h.errorClass(() => h.call(image, "getRGB", "([IIIIIII)V", [0, 0, 2, 0, 0, 1, 1])),
    ).toBe("java/lang/NullPointerException");
    expect(
      h.errorClass(() =>
        h.call(image, "getRGB", "([IIIIIII)V", [h.runtime.allocateArray("I", 4), 0, 2, 1, 0, 2, 1]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      h.errorClass(() =>
        h.call(image, "getRGB", "([IIIIIII)V", [h.runtime.allocateArray("I", 4), 0, 1, 0, 0, 2, 1]),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const target = h.runtime.allocateArray("I", 4);
    h.runtime.arrayAt(target).values.splice(0, 4, 11, 22, 33, 44);
    expect(
      h.errorClass(() =>
        h.call(image, "getRGB", "([IIIIIII)V", [target, 2, 2, 0, 0, 2, 2]),
      ),
    ).toBe("java/lang/ArrayIndexOutOfBoundsException");
    expect(h.runtime.arrayAt(target).values).toEqual([11, 22, 33, 44]);

    // 正常读取：scanlength=2，从 offset=0 写入 4 个像素
    h.call(image, "getRGB", "([IIIIIII)V", [target, 0, 2, 0, 0, 2, 2]);
    expect(h.runtime.arrayAt(target).values).toEqual([
      0xffff0000 | 0,
      0xff00ff00 | 0,
      0xff0000ff | 0,
      0xffffffff | 0,
    ]);

    // 负 scanlength 合法；width<=0 不修改目标也不抛异常。
    const negTarget = h.runtime.allocateArray("I", 4);
    h.call(image, "getRGB", "([IIIIIII)V", [negTarget, 2, -2, 0, 0, 2, 2]);
    expect(h.runtime.arrayAt(negTarget).values).toEqual([
      0xff0000ff | 0,
      0xffffffff | 0,
      0xffff0000 | 0,
      0xff00ff00 | 0,
    ]);
    const untouched = h.runtime.allocateArray("I", 1);
    h.runtime.arrayAt(untouched).values[0] = 7;
    h.call(image, "getRGB", "([IIIIIII)V", [untouched, 0, 0, 0, 0, 0, 1]);
    expect(h.runtime.arrayAt(untouched).values[0]).toBe(7);
  });

  it("createImage(Image,...) 校验参数，并在旋转变换下交换输出宽高", () => {
    const h = setup();
    const source = makeImage(h, 2, 1, [0xffff0000, 0xff00ff00]);
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createImage", `(L${IMAGE};IIIII)L${IMAGE};`, [0, 0, 0, 1, 1, 0]),
      ),
    ).toBe("java/lang/NullPointerException");
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createImage", `(L${IMAGE};IIIII)L${IMAGE};`, [source, 0, 0, 1, 1, 8]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createImage", `(L${IMAGE};IIIII)L${IMAGE};`, [source, 1, 0, 2, 1, 0]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      h.errorClass(() =>
        h.callStatic(IMAGE, "createImage", `(L${IMAGE};IIIII)L${IMAGE};`, [source, 0, 0, 0, 1, 0]),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const rotated = h.callStatic(IMAGE, "createImage", `(L${IMAGE};IIIII)L${IMAGE};`, [
      source,
      0,
      0,
      2,
      1,
      5, // TRANS_ROT90
    ])!;
    expect(h.call(rotated, "getWidth", "()I")).toBe(1);
    expect(h.call(rotated, "getHeight", "()I")).toBe(2);
    const target = h.runtime.allocateArray("I", 2);
    h.call(rotated, "getRGB", "([IIIIIII)V", [target, 0, 1, 0, 0, 1, 2]);
    expect(h.runtime.arrayAt(target).values).toEqual([0xffff0000 | 0, 0xff00ff00 | 0]);
  });
});
