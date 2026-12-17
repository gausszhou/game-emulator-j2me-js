import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Graphics, Image, Surface, installLcdui } from "../src/index.ts";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(64, 64);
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
  const errorClass = (run: () => unknown): string => {
    try {
      run();
      return "";
    } catch (error) {
      const handle = (error as { handle?: number }).handle;
      return handle === undefined ? String(error) : runtime.classNameOf(handle);
    }
  };
  return { runtime, host, interpreter, call, callStatic, make, errorClass };
}

function pixel(surface: Surface, x: number, y: number): number[] {
  const index = (y * surface.width + x) * 4;
  return Array.from(surface.pixels.subarray(index, index + 4));
}

describe("Graphics 灰度、虚线描边与 copyArea 边界", () => {
  it("setGrayScale 直接改当前颜色，getGrayScale 由当前颜色亮度计算", () => {
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    graphics.setGrayScale(100);
    expect(graphics.getColor()).toBe(0x646464);
    expect(graphics.getGrayScale()).toBe(100);
    graphics.setColor(0xffffff);
    expect(graphics.getGrayScale()).toBe(255);
    graphics.setColor(0x000000);
    expect(graphics.getGrayScale()).toBe(0);
    expect(() => graphics.setGrayScale(-1)).toThrow();
    expect(() => graphics.setGrayScale(256)).toThrow();
  });

  it("DOTTED 描边跳过部分像素，SOLID 全画", () => {
    const solid = new Surface(10, 2);
    const gs = new Graphics(solid);
    gs.setColor(0xffffff);
    gs.drawLine(0, 0, 9, 0);
    for (let x = 0; x < 10; x += 1) expect(pixel(solid, x, 0)[3]).toBe(255);

    const dotted = new Surface(10, 2);
    const gd = new Graphics(dotted);
    gd.setColor(0xffffff);
    gd.setStrokeStyle(Graphics.DOTTED);
    gd.drawLine(0, 0, 9, 0);
    const drawn = Array.from({ length: 10 }, (_, x) => pixel(dotted, x, 0)[3]);
    expect(drawn).toContain(255);
    expect(drawn).toContain(0);
  });

  it("copyArea 源区域越界与非法锚点抛 IllegalArgumentException", () => {
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    expect(() => graphics.copyArea(-1, 0, 2, 1, 0, 0)).toThrow();
    expect(() => graphics.copyArea(3, 0, 2, 1, 0, 0)).toThrow();
    expect(() => graphics.copyArea(0, 0, 2, 1, 0, 0, Graphics.BASELINE)).toThrow();
    expect(() => graphics.copyArea(0, 0, 2, 1, 0, 0)).not.toThrow();
  });

  it("drawChars null 数组抛 NPE；setFont null 抛 NPE", () => {
    const h = setup();
    const surface = new Surface(4, 4);
    const handle = h.runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    expect(h.errorClass(() => h.call(handle, "drawChars", "([CIIIII)V", [0, 0, 0, 0, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(handle, "setFont", "(Ljavax/microedition/lcdui/Font;)V", [0]))).toBe(
      "java/lang/NullPointerException",
    );
  });
});

describe("lcdui.game 帧序列、碰撞与图层校验", () => {
  it("Sprite 帧序列：getRawFrameCount 不随序列改变，绘制使用序列映射", () => {
    const h = setup();
    const image = h.callStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [16, 4])!;
    const graphics = h.call(image, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    // 4 帧各 4×4：帧 0 红、帧 1 绿、帧 2 蓝、帧 3 白。
    const colors = [0xffff0000, 0xff00ff00, 0xff0000ff, 0xffffffff];
    for (let i = 0; i < 4; i += 1) {
      h.call(graphics, "setColor", "(I)V", [colors[i]]);
      h.call(graphics, "fillRect", "(IIII)V", [i * 4, 0, 4, 4]);
    }
    const sprite = h.make("javax/microedition/lcdui/game/Sprite", "(Ljavax/microedition/lcdui/Image;II)V", [image, 4, 4]);
    expect(h.call(sprite, "getRawFrameCount", "()I")).toBe(4);
    const sequence = h.runtime.allocateArray("I", 2);
    h.runtime.arrayAt(sequence).values.splice(0, 2, 2, 1);
    h.call(sprite, "setFrameSequence", "([I)V", [sequence]);
    expect(h.call(sprite, "getRawFrameCount", "()I")).toBe(4);
    expect(h.call(sprite, "getFrameSequenceLength", "()I")).toBe(2);
    h.call(sprite, "nextFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(1);

    const target = new Surface(4, 4);
    const graphicsHandle = h.runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(target));
    h.call(sprite, "paint", "(Ljavax/microedition/lcdui/Graphics;)V", [graphicsHandle]);
    // 序列索引 1 → 原始帧 1（绿色）
    expect(pixel(target, 0, 0)).toEqual([0, 255, 0, 255]);

    expect(h.errorClass(() => h.call(sprite, "setFrameSequence", "([I)V", [0]))).toBe("");
    // 空序列非法；null 恢复默认序列
    const empty = h.runtime.allocateArray("I", 0);
    expect(h.errorClass(() => h.call(sprite, "setFrameSequence", "([I)V", [empty]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    const bad = h.runtime.allocateArray("I", 1);
    h.runtime.arrayAt(bad).values[0] = 9;
    expect(h.errorClass(() => h.call(sprite, "setFrameSequence", "([I)V", [bad]))).toBe(
      "java/lang/ArrayIndexOutOfBoundsException",
    );
    h.call(sprite, "setFrameSequence", "([I)V", [0]);
    expect(h.call(sprite, "getFrameSequenceLength", "()I")).toBe(4);
  });

  it("Sprite 对 Image 的矩形/像素级碰撞与 null 校验", () => {
    const h = setup();
    const blank = h.callStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [4, 4])!;
    const sprite = h.make("javax/microedition/lcdui/game/Sprite", "(Ljavax/microedition/lcdui/Image;II)V", [blank, 4, 4]);
    // blank 初始全透明；先用 createRGBImage 造一个完全不透明图片
    const rgb = h.runtime.allocateArray("I", 16);
    h.runtime.arrayAt(rgb).values.fill(0xffffffff);
    const opaque = h.callStatic(
      "javax/microedition/lcdui/Image",
      "createRGBImage",
      "([IIIZ)Ljavax/microedition/lcdui/Image;",
      [rgb, 4, 4, 1],
    )!;
    const spriteOpaque = h.make("javax/microedition/lcdui/game/Sprite", "(Ljavax/microedition/lcdui/Image;II)V", [opaque, 4, 4]);
    h.call(spriteOpaque, "setPosition", "(II)V", [2, 2]);
    expect(h.call(spriteOpaque, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", [opaque, 0, 0, 0])).toBe(1);
    expect(h.call(spriteOpaque, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", [opaque, 10, 10, 0])).toBe(0);
    // 像素级：全透明 Sprite 不与不透明图片碰撞，矩形检测仍碰撞。
    h.call(sprite, "setPosition", "(II)V", [0, 0]);
    expect(h.call(sprite, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", [opaque, 0, 0, 0])).toBe(1);
    expect(h.call(sprite, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", [opaque, 0, 0, 1])).toBe(0);
    expect(h.errorClass(() => h.call(sprite, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", [0, 0, 0, 0]))).toBe(
      "java/lang/NullPointerException",
    );
  });

  it("TiledLayer 构造/setCell/fillCells/动画瓦片边界校验", () => {
    const h = setup();
    const image = h.callStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [16, 16])!;
    expect(
      h.errorClass(() =>
        h.make("javax/microedition/lcdui/game/TiledLayer", "(IILjavax/microedition/lcdui/Image;II)V", [0, 2, image, 8, 8]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      h.errorClass(() =>
        h.make("javax/microedition/lcdui/game/TiledLayer", "(IILjavax/microedition/lcdui/Image;II)V", [2, 2, image, 0, 8]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      h.errorClass(() =>
        h.make("javax/microedition/lcdui/game/TiledLayer", "(IILjavax/microedition/lcdui/Image;II)V", [2, 2, 0, 8, 8]),
      ),
    ).toBe("java/lang/NullPointerException");
    const odd = h.callStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [10, 8])!;
    expect(
      h.errorClass(() =>
        h.make("javax/microedition/lcdui/game/TiledLayer", "(IILjavax/microedition/lcdui/Image;II)V", [2, 2, odd, 8, 8]),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const layer = h.make("javax/microedition/lcdui/game/TiledLayer", "(IILjavax/microedition/lcdui/Image;II)V", [2, 2, image, 8, 8]);
    expect(h.errorClass(() => h.call(layer, "setCell", "(III)V", [2, 0, 1]))).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(layer, "getCell", "(II)I", [0, 2]))).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(layer, "setCell", "(III)V", [0, 0, 9]))).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(layer, "fillCells", "(IIIII)V", [0, 0, -1, 1, 1]))).toBe("java/lang/IllegalArgumentException");
    expect(h.errorClass(() => h.call(layer, "fillCells", "(IIIII)V", [1, 1, 2, 2, 1]))).toBe("java/lang/IndexOutOfBoundsException");
    const animated = h.call(layer, "createAnimatedTile", "(I)I", [1])!;
    expect(animated).toBe(-1);
    expect(h.errorClass(() => h.call(layer, "createAnimatedTile", "(I)I", [99]))).toBe("java/lang/IndexOutOfBoundsException");
    expect(h.errorClass(() => h.call(layer, "getAnimatedTile", "(I)I", [-2]))).toBe("java/lang/IndexOutOfBoundsException");
    h.call(layer, "setAnimatedTile", "(II)V", [animated, 2]);
    expect(h.call(layer, "getAnimatedTile", "(I)I", [animated])).toBe(2);
  });

  it("LayerManager 参数校验与默认视窗", () => {
    const h = setup();
    const manager = h.make("javax/microedition/lcdui/game/LayerManager");
    expect(h.call(manager, "getViewWidth", "()I")).toBe(0x7fffffff);
    const image = h.callStatic("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [8, 8])!;
    const sprite = h.make("javax/microedition/lcdui/game/Sprite", "(Ljavax/microedition/lcdui/Image;II)V", [image, 8, 8]);
    expect(h.errorClass(() => h.call(manager, "append", "(Ljavax/microedition/lcdui/game/Layer;)V", [0]))).toBe(
      "java/lang/NullPointerException",
    );
    expect(h.errorClass(() => h.call(manager, "insert", "(Ljavax/microedition/lcdui/game/Layer;I)V", [sprite, 1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    h.call(manager, "append", "(Ljavax/microedition/lcdui/game/Layer;)V", [sprite]);
    h.call(manager, "append", "(Ljavax/microedition/lcdui/game/Layer;)V", [sprite]);
    expect(h.call(manager, "getSize", "()I")).toBe(1);
    expect(h.errorClass(() => h.call(manager, "getLayerAt", "(I)Ljavax/microedition/lcdui/game/Layer;", [1]))).toBe(
      "java/lang/IndexOutOfBoundsException",
    );
    expect(h.errorClass(() => h.call(manager, "setViewWindow", "(IIII)V", [0, 0, -1, 10]))).toBe(
      "java/lang/IllegalArgumentException",
    );
  });
});
