import { ClassFile, Interpreter, createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, Graphics, Image, Surface, installLcdui } from "../src/index.ts";

function pixel(surface: Surface, x: number, y: number): number[] {
  const index = (y * surface.width + x) * 4;
  return Array.from(surface.pixels.subarray(index, index + 4));
}

describe("Graphics 半透明合成与参数校验", () => {
  it("drawRGB(processAlpha=true) 对半透明像素做 Source Over 混合", () => {
    const surface = new Surface(2, 1);
    surface.fill(0, 0, 255, 255);
    const graphics = new Graphics(surface);
    graphics.drawRGB([0x80ff0000], 0, 1, 0, 0, 1, 1, true);
    const [red, green, blue, alpha] = pixel(surface, 0, 0);
    expect(red).toBeGreaterThan(120);
    expect(red).toBeLessThan(136);
    expect(green).toBe(0);
    expect(blue).toBeGreaterThan(120);
    expect(blue).toBeLessThan(136);
    expect(alpha).toBe(255);

    // processAlpha=false 时忽略高位 alpha，按完全不透明覆盖。
    graphics.drawRGB([0x0000ff00], 0, 1, 1, 0, 1, 1, false);
    expect(pixel(surface, 1, 0)).toEqual([0, 255, 0, 255]);
  });

  it("drawRegion 对半透明源像素做混合并保留目标不透明", () => {
    const surface = new Surface(1, 1);
    surface.fill(0, 0, 255, 255);
    const graphics = new Graphics(surface);
    const source = Image.fromRgba(1, 1, new Uint8ClampedArray([255, 0, 0, 128]));
    graphics.drawRegion(source, 0, 0, 1, 1, 0, 0, 0);
    const [red, green, blue, alpha] = pixel(surface, 0, 0);
    expect(red).toBeGreaterThan(120);
    expect(red).toBeLessThan(136);
    expect(green).toBe(0);
    expect(blue).toBeGreaterThan(120);
    expect(blue).toBeLessThan(136);
    expect(alpha).toBe(255);
  });

  it("overlay 表面保留直通 alpha 覆盖度供 GPU 场景合成", () => {
    const surface = new Surface(2, 1);
    surface.overlay = true;
    expect(surface.overlayEmpty).toBe(true);
    expect(surface.overlayRevision).toBe(0);
    const graphics = new Graphics(surface);
    graphics.setColor(0xff0000);
    graphics.setAlpha(128);
    graphics.fillRect(0, 0, 1, 1);
    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 128]);
    expect(surface.overlayEmpty).toBe(false);
    expect(surface.overlayDirty).toBe(true);
    expect(surface.overlayRevision).toBeGreaterThan(0);

    const revision = surface.overlayRevision;
    graphics.setAlpha(255);
    graphics.drawRGB([0x800000ff], 0, 1, 1, 0, 1, 1, true);
    expect(pixel(surface, 1, 0)).toEqual([0, 0, 255, 128]);
    expect(surface.overlayRevision).toBeGreaterThan(revision);
  });

  it("drawRegion 校验变换、锚点、源区域与同图绘制", () => {
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    const source = Image.fromRgba(2, 2, new Uint8ClampedArray(16).fill(255));
    expect(() => graphics.drawRegion(source, 0, 0, 1, 1, 8, 0, 0)).toThrow();
    expect(() => graphics.drawRegion(source, 0, 0, 1, 1, 0, 0, 0, Graphics.BASELINE)).toThrow();
    expect(() => graphics.drawRegion(source, 1, 0, 2, 1, 0, 0, 0)).toThrow();
    const mutable = Image.createImage(2, 2);
    expect(() => mutable.getGraphics().drawRegion(mutable, 0, 0, 1, 1, 0, 0, 0)).toThrow();
  });

  it("drawRGB 越界访问数组抛 ArrayIndexOutOfBoundsException（Java 侧可捕获）", () => {
    const runtime = createRuntime();
    installLcdui(runtime, new DisplayHost(16, 16));
    const interpreter = new Interpreter(runtime);
    const surface = new Surface(4, 4);
    const handle = runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    const array = runtime.allocateArray("I", 1);
    let errorClass = "";
    try {
      interpreter.invokeVirtual(handle, "drawRGB", "([IIIIIIIZ)V", [array, 0, 2, 0, 0, 2, 1, 0]);
    } catch (error) {
      const thrown = error as { handle?: number };
      errorClass = thrown.handle === undefined ? String(error) : runtime.classNameOf(thrown.handle);
    }
    expect(errorClass).toBe("java/lang/ArrayIndexOutOfBoundsException");
  });
});

function setup() {
  const runtime = createRuntime();
  const host = new DisplayHost(64, 64);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const intern = (text: string) => runtime.internString(text);
  return { runtime, host, interpreter, call, intern };
}

describe("List 多选与图片元素", () => {
  it("MULTIPLE 列表按 Choice 语义维护选中标志与计数", () => {
    const h = setup();
    const list = h.runtime.allocateObject("javax/microedition/lcdui/List");
    h.call(list, "<init>", "(Ljava/lang/String;I)V", [h.intern("多选"), 2]);
    for (const label of ["A", "B", "C"]) {
      h.call(list, "append", "(Ljava/lang/String;)I", [h.intern(label)]);
    }
    expect(h.call(list, "getSelectedIndex", "()I")).toBe(-1);
    h.call(list, "setSelectedIndex", "(IZ)V", [0, 1]);
    h.call(list, "setSelectedIndex", "(IZ)V", [2, 1]);
    expect(h.call(list, "isSelected", "(I)Z", [0])).toBe(1);
    expect(h.call(list, "isSelected", "(I)Z", [1])).toBe(0);
    expect(h.call(list, "isSelected", "(I)Z", [2])).toBe(1);
    expect(h.call(list, "getSelectedIndex", "()I")).toBe(0);

    const flags = h.runtime.allocateArray("Z", 3);
    expect(h.call(list, "getSelectedFlags", "([Z)I", [flags])).toBe(2);
    expect(h.runtime.arrayAt(flags).values).toEqual([1, 0, 1]);

    const next = h.runtime.allocateArray("Z", 3);
    h.runtime.arrayAt(next).values.splice(0, 3, 0, 1, 1);
    h.call(list, "setSelectedFlags", "([Z)V", [next]);
    expect(h.call(list, "getSelectedIndex", "()I")).toBe(1);
    expect(h.call(list, "isSelected", "(I)Z", [1])).toBe(1);
    h.call(list, "setSelectedIndex", "(IZ)V", [1, 0]);
    expect(h.call(list, "isSelected", "(I)Z", [1])).toBe(0);
    expect(h.call(list, "getSelectedIndex", "()I")).toBe(2);
  });

  it("append/insert/set/getImage 保留图片并可读回", () => {
    const h = setup();
    const list = h.runtime.allocateObject("javax/microedition/lcdui/List");
    h.call(list, "<init>", "(Ljava/lang/String;I)V", [h.intern("列表"), 1]);
    const img1 = h.interpreter.invokeStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [1, 1])!;
    const img2 = h.interpreter.invokeStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [2, 2])!;
    expect(h.call(list, "append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I", [h.intern("A"), img1])).toBe(0);
    h.call(list, "insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [0, h.intern("B"), img2]);
    expect(h.runtime.stringAt(h.call(list, "getString", "(I)Ljava/lang/String;", [0])!)).toBe("B");
    expect(h.runtime.stringAt(h.call(list, "getString", "(I)Ljava/lang/String;", [1])!)).toBe("A");
    expect(h.call(list, "getImage", "(I)Ljavax/microedition/lcdui/Image;", [0])).toBe(img2);
    expect(h.call(list, "getImage", "(I)Ljavax/microedition/lcdui/Image;", [1])).toBe(img1);
    h.call(list, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [1, h.intern("C"), img2]);
    expect(h.call(list, "getImage", "(I)Ljavax/microedition/lcdui/Image;", [1])).toBe(img2);
  });

  it("非法列表类型与越界元素号抛可捕获的 Java 异常", () => {
    const h = setup();
    const list = h.runtime.allocateObject("javax/microedition/lcdui/List");
    const errorClass = (run: () => unknown): string => {
      try {
        run();
        return "";
      } catch (error) {
        const thrown = error as { handle?: number };
        return thrown.handle === undefined ? String(error) : h.runtime.classNameOf(thrown.handle);
      }
    };
    expect(errorClass(() => h.call(list, "<init>", "(Ljava/lang/String;I)V", [h.intern("bad"), 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    h.call(list, "<init>", "(Ljava/lang/String;I)V", [h.intern("ok"), 1]);
    h.call(list, "append", "(Ljava/lang/String;)I", [h.intern("A")]);
    expect(errorClass(() => h.call(list, "getString", "(I)Ljava/lang/String;", [2]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(
      errorClass(() => h.call(list, "insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", [5, h.intern("X"), 0])),
    ).toBe("java/lang/IndexOutOfBoundsException");
  });
});

describe("高层屏幕子类", () => {
  function buildTextBoxSubclass() {
    return buildClassWithMethods({
      name: "MyTextBox",
      superClass: "javax/microedition/lcdui/TextBox",
      methods: [
        {
          name: "<init>",
          descriptor: "(Ljava/lang/String;Ljava/lang/String;II)V",
          maxStack: 5,
          maxLocals: 5,
          code: ({ methodRefTo }) => [
            0x2a,
            0x2b,
            0x2c,
            0x1d,
            0x15, 0x04,
            0xb7, 0x00, methodRefTo(
              "javax/microedition/lcdui/TextBox",
              "<init>",
              "(Ljava/lang/String;Ljava/lang/String;II)V",
            ),
            0xb1,
          ],
        },
      ],
    });
  }

  it("继承 TextBox 的子类界面仍接收编辑按键", () => {
    const h = setup();
    h.runtime.defineClass(ClassFile.parse(buildTextBoxSubclass().bytes));
    const screen = h.runtime.allocateObject("MyTextBox");
    h.call(
      screen,
      "<init>",
      "(Ljava/lang/String;Ljava/lang/String;II)V",
      [h.intern("T"), h.intern(""), 8, 0],
    );
    h.host.current = screen;
    h.host.keyPressed(h.interpreter, 65);
    const text = h.call(screen, "getString", "()Ljava/lang/String;")!;
    expect(h.runtime.stringAt(text)).toBe("A");
  });
});
