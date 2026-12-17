import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * MIDP 规范：每次 Canvas.paint 拿到的 Graphics 裁剪区必须覆盖整个 Canvas，
 * 且不保证上一帧或上一个 Displayable 的绘制状态会保留。宿主复用 Graphcs
 * 对象时必须在 paint 前复位，否则上一帧的 translate/setClip 会污染下一帧。
 */
const CANVAS = "javax/microedition/lcdui/Canvas";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

function buildPaintStateCanvas() {
  return buildClassWithMethods({
    name: "PaintStateCanvas",
    superClass: CANVAS,
    fields: [
      { name: "clipX", descriptor: "I" },
      { name: "clipY", descriptor: "I" },
      { name: "clipW", descriptor: "I" },
      { name: "clipH", descriptor: "I" },
      { name: "tx", descriptor: "I" },
      { name: "ty", descriptor: "I" },
      { name: "color", descriptor: "I" },
      { name: "alpha", descriptor: "I" },
      { name: "stroke", descriptor: "I" },
      { name: "gray", descriptor: "I" },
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
          // 记录 paint 开始时的 Graphics 状态
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipX", "()I"), 0xb5, 0x00, fieldRef("clipX", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipY", "()I"), 0xb5, 0x00, fieldRef("clipY", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipWidth", "()I"), 0xb5, 0x00, fieldRef("clipW", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getClipHeight", "()I"), 0xb5, 0x00, fieldRef("clipH", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getTranslateX", "()I"), 0xb5, 0x00, fieldRef("tx", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getTranslateY", "()I"), 0xb5, 0x00, fieldRef("ty", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getColor", "()I"), 0xb5, 0x00, fieldRef("color", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getAlpha", "()I"), 0xb5, 0x00, fieldRef("alpha", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getStrokeStyle", "()I"), 0xb5, 0x00, fieldRef("stroke", "I"),
          0x2a, 0x2b, 0xb6, 0x00, methodRefTo(GRAPHICS, "getGrayScale", "()I"), 0xb5, 0x00, fieldRef("gray", "I"),
          // 模拟一个不还原状态的游戏 paint：改裁剪、平移、颜色、透明度、描边、灰度
          0x2b, 0x05, 0x05, 0x04, 0x04, 0xb6, 0x00, methodRefTo(GRAPHICS, "setClip", "(IIII)V"),
          0x2b, 0x10, 0x09, 0x10, 0x07, 0xb6, 0x00, methodRefTo(GRAPHICS, "translate", "(II)V"),
          0x2b, 0x11, 0xff, 0xff, 0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b, 0x10, 0x40, 0xb6, 0x00, methodRefTo(GRAPHICS, "setAlpha", "(I)V"),
          0x2b, 0x04, 0xb6, 0x00, methodRefTo(GRAPHICS, "setStrokeStyle", "(I)V"),
          0x2b, 0x11, 0x00, 0x80, 0xb6, 0x00, methodRefTo(GRAPHICS, "setGrayScale", "(I)V"),
          0xb1,
        ],
      },
    ],
  });
}

function setup() {
  const runtime = createRuntime();
  const host = new DisplayHost(20, 12);
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildPaintStateCanvas().bytes));
  const interpreter = new Interpreter(runtime);
  const canvas = interpreter.newInstance("PaintStateCanvas", "()V");
  host.current = canvas;
  const field = (name: string) => runtime.getField(canvas, `${name}:I`);
  const snapshot = () => ({
    clipX: field("clipX"),
    clipY: field("clipY"),
    clipW: field("clipW"),
    clipH: field("clipH"),
    tx: field("tx"),
    ty: field("ty"),
    color: field("color"),
    alpha: field("alpha"),
    stroke: field("stroke"),
    gray: field("gray"),
  });
  return { runtime, host, interpreter, canvas, snapshot };
}

describe("Canvas.paint 的 Graphics 状态复位（MIDP-CANVAS-011）", () => {
  it("首帧拿到完整裁剪区与默认样式，下一帧不继承上一帧的修改", () => {
    const h = setup();
    expect(h.host.render(h.interpreter)).toBe(true);
    expect(h.snapshot()).toEqual({
      clipX: 0, clipY: 0, clipW: 20, clipH: 12,
      tx: 0, ty: 0, color: 0, alpha: 255, stroke: 0, gray: 0,
    });
    // paint 内部确实改脏了共享的 Graphics
    expect(h.host.graphics.getTranslateX()).toBe(9);
    expect(h.host.graphics.getColor()).toBe(0x808080);
    expect(h.host.graphics.getClipWidth()).toBe(1);

    expect(h.host.render(h.interpreter)).toBe(true);
    expect(h.snapshot()).toEqual({
      clipX: 0, clipY: 0, clipW: 20, clipH: 12,
      tx: 0, ty: 0, color: 0, alpha: 255, stroke: 0, gray: 0,
    });
  });
});
