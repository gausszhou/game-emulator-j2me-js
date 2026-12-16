import { Interpreter, Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * `javax.microedition.lcdui.game` 覆盖。
 *
 * 这一层是动作游戏的地基：Sprite 的帧切换、变换、引用点、碰撞，
 * TiledLayer 的瓦片地图，LayerManager 的视窗与图层增删。
 * 碰撞判定错一格，游戏手感就完全不同，所以这里逐项断言。
 */
const SPRITE = "javax/microedition/lcdui/game/Sprite";
const TILED = "javax/microedition/lcdui/game/TiledLayer";
const LAYER_MANAGER = "javax/microedition/lcdui/game/LayerManager";
const IMAGE = "javax/microedition/lcdui/Image";

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(64, 64));
  const interpreter = new Interpreter(runtime);

  /** 造一张 RGBA 图片，帧宽 frameWidth。 */
  const makeImage = (width: number, height: number) => {
    const pixels = runtime.allocateArray("I", width * height);
    const values = runtime.arrayAt(pixels).values;
    for (let i = 0; i < values.length; i += 1) values[i] = 0xff0000;
    return interpreter.invokeStatic(IMAGE, "createImage", "(II)Ljavax/microedition/lcdui/Image;", [
      width,
      height,
    ])!;
  };

  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    interpreter.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  return { runtime, interpreter, makeImage, call, make };
}

describe("Sprite：位置、帧与变换", () => {
  it("构造后位置为 0，setPosition / move 生效", () => {
    const h = harness();
    const image = h.makeImage(8, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);

    expect(h.call(sprite, "getX", "()I")).toBe(0);
    expect(h.call(sprite, "getY", "()I")).toBe(0);
    h.call(sprite, "setPosition", "(II)V", [5, 6]);
    expect(h.call(sprite, "getX", "()I")).toBe(5);
    expect(h.call(sprite, "getY", "()I")).toBe(6);
    h.call(sprite, "move", "(II)V", [2, -1]);
    expect(h.call(sprite, "getX", "()I")).toBe(7);
    expect(h.call(sprite, "getY", "()I")).toBe(5);
  });

  it("可见性与尺寸", () => {
    const h = harness();
    const image = h.makeImage(8, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    expect(h.call(sprite, "isVisible", "()Z")).toBe(1);
    h.call(sprite, "setVisible", "(Z)V", [0]);
    expect(h.call(sprite, "isVisible", "()Z")).toBe(0);
    expect(h.call(sprite, "getWidth", "()I")).toBe(8);
    expect(h.call(sprite, "getHeight", "()I")).toBe(8);
  });

  it("多帧图片的 getRawFrameCount / setFrame / nextFrame / prevFrame", () => {
    const h = harness();
    // 32×8 的图，帧宽 8 → 4 帧
    const image = h.makeImage(32, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    expect(h.call(sprite, "getRawFrameCount", "()I")).toBe(4);

    h.call(sprite, "setFrame", "(I)V", [2]);
    expect(h.call(sprite, "getFrame", "()I")).toBe(2);
    h.call(sprite, "nextFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(3);
    // 循环回第 0 帧
    h.call(sprite, "nextFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(0);
    h.call(sprite, "prevFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(3);
  });

  it("setFrame 越界抛异常", () => {
    const h = harness();
    const image = h.makeImage(16, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    expect(() => h.call(sprite, "setFrame", "(I)V", [99])).toThrow();
  });

  it("setTransform 的镜像与旋转取规范值", () => {
    const h = harness();
    const image = h.makeImage(8, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    // MIDP: TRANS_NONE=0, TRANS_MIRROR=2, TRANS_ROT90=5, TRANS_ROT180=3, TRANS_ROT270=6
    for (const transform of [0, 2, 5, 3, 6]) {
      h.call(sprite, "setTransform", "(I)V", [transform]);
      expect(h.call(sprite, "getTransform", "()I"), `transform ${transform}`).toBe(transform);
    }
  });

  it("非法 transform 抛 IllegalArgumentException", () => {
    const h = harness();
    const image = h.makeImage(8, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    expect(() => h.call(sprite, "setTransform", "(I)V", [42])).toThrow();
  });

  it("引用点位置影响绘制，setRefPixelPosition 可读回", () => {
    const h = harness();
    const image = h.makeImage(8, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    h.call(sprite, "setPosition", "(II)V", [10, 20]);
    h.call(sprite, "defineReferencePixel", "(II)V", [2, 3]);
    h.call(sprite, "setRefPixelPosition", "(II)V", [30, 40]);
    expect(h.call(sprite, "getRefPixelX", "()I")).toBe(30);
    expect(h.call(sprite, "getRefPixelY", "()I")).toBe(40);
  });

  it("frameSequence 非循环帧序列", () => {
    const h = harness();
    const image = h.makeImage(32, 8);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);
    const sequence = h.runtime.allocateArray("I", 2);
    h.runtime.arrayAt(sequence).values.splice(0, 2, 2, 0);
    h.call(sprite, "setFrameSequence", "([I)V", [sequence]);
    // 设置序列后，当前帧是序列的第 0 项（帧号是序列内索引，不是原始帧号）。
    expect(h.call(sprite, "getFrame", "()I")).toBe(0);
    // getFrame 返回的是**序列内索引**，不是原始帧号：序列 [2,0] 里走一步就是索引 1。
    h.call(sprite, "nextFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(1);
    h.call(sprite, "nextFrame", "()V");
    expect(h.call(sprite, "getFrame", "()I")).toBe(0);
  });
});

describe("Sprite 碰撞", () => {
  it("两个重叠的 Sprite 碰撞、分离后不碰撞", () => {
    const h = harness();
    const image = h.makeImage(16, 16);
    const a = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 16, 16]);
    const b = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 16, 16]);

    h.call(a, "setPosition", "(II)V", [0, 0]);
    h.call(b, "setPosition", "(II)V", [8, 8]);
    // 矩形碰撞：8×8 的重叠区
    expect(h.call(a, "collidesWith", `(L${SPRITE};Z)Z`, [b, 0])).toBe(1);

    h.call(b, "setPosition", "(II)V", [100, 100]);
    expect(h.call(a, "collidesWith", `(L${SPRITE};Z)Z`, [b, 0])).toBe(0);
  });

  it("定义碰撞矩形后按矩形判定", () => {
    const h = harness();
    const image = h.makeImage(16, 16);
    const a = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 16, 16]);
    const b = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 16, 16]);
    h.call(a, "setPosition", "(II)V", [0, 0]);
    // 只把 a 的碰撞区缩到左上 4×4
    h.call(a, "defineCollisionRectangle", "(IIII)V", [0, 0, 4, 4]);
    h.call(b, "setPosition", "(II)V", [10, 10]);
    expect(h.call(a, "collidesWith", `(L${SPRITE};Z)Z`, [b, 0])).toBe(0);
    h.call(b, "setPosition", "(II)V", [2, 2]);
    expect(h.call(a, "collidesWith", `(L${SPRITE};Z)Z`, [b, 0])).toBe(1);
  });
});

describe("TiledLayer 与 LayerManager", () => {
  it("TiledLayer 的单元格读写与尺寸", () => {
    const h = harness();
    const image = h.makeImage(16, 16);
    // 2 列 × 2 行、单元 8×8
    const layer = h.make(TILED, `(IIL${IMAGE};II)V`, [2, 2, image, 8, 8]);
    expect(h.call(layer, "getColumns", "()I")).toBe(2);
    expect(h.call(layer, "getRows", "()I")).toBe(2);
    expect(h.call(layer, "getCellWidth", "()I")).toBe(8);
    expect(h.call(layer, "getCellHeight", "()I")).toBe(8);

    h.call(layer, "setCell", "(III)V", [0, 0, 1]);
    expect(h.call(layer, "getCell", "(II)I", [0, 0])).toBe(1);
    // 0 表示空单元格
    h.call(layer, "setCell", "(III)V", [1, 1, 0]);
    expect(h.call(layer, "getCell", "(II)I", [1, 1])).toBe(0);
  });

  it("TiledLayer.fillCells 按 (col, row, numCols, numRows, tileIndex) 填充区域", () => {
    const h = harness();
    const image = h.makeImage(16, 16);
    const layer = h.make(TILED, `(IIL${IMAGE};II)V`, [4, 4, image, 8, 8]);
    h.call(layer, "fillCells", "(IIIII)V", [1, 1, 2, 3, 1]);
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const expected = row >= 1 && row < 4 && col >= 1 && col < 3 ? 1 : 0;
        expect(h.call(layer, "getCell", "(II)I", [col, row]), `cell(${col},${row})`).toBe(expected);
      }
    }
  });

  it("TiledLayer 支持负值动画瓦片", () => {
    const h = harness();
    const image = h.makeImage(16, 16);
    const layer = h.make(TILED, `(IIL${IMAGE};II)V`, [2, 2, image, 8, 8]);
    const animated = h.call(layer, "createAnimatedTile", "(I)I", [1]) ?? 0;
    expect(animated).toBeLessThan(0);
    h.call(layer, "setAnimatedTile", "(II)V", [animated, 1]);
    expect(h.call(layer, "getAnimatedTile", "(I)I", [animated])).toBe(1);
    h.call(layer, "setCell", "(III)V", [0, 0, animated]);
    expect(h.call(layer, "getCell", "(II)I", [0, 0])).toBe(animated);
  });

  it("LayerManager 增删图层、设置视窗与位置", () => {
    const h = harness();
    const manager = h.make(LAYER_MANAGER, "()V");
    const image = h.makeImage(16, 16);
    const sprite = h.make(SPRITE, `(L${IMAGE};II)V`, [image, 8, 8]);

    h.call(manager, "append", "(Ljavax/microedition/lcdui/game/Layer;)V", [sprite]);
    expect(h.call(manager, "getNumberOfLayers", "()I")).toBe(1);
    expect(h.call(manager, "getLayerAt", "(I)Ljavax/microedition/lcdui/game/Layer;", [0])).toBe(sprite);

    h.call(manager, "setViewWindow", "(IIII)V", [0, 0, 32, 32]);
    h.call(manager, "setViewWindow", "(IIII)V", [0, 0, 32, 32]);
    h.call(sprite, "setPosition", "(II)V", [4, 4]);
    expect(h.call(manager, "getViewX", "()I")).toBe(0);

    h.call(manager, "remove", "(Ljavax/microedition/lcdui/game/Layer;)V", [sprite]);
    expect(h.call(manager, "getNumberOfLayers", "()I")).toBe(0);
  });
});
