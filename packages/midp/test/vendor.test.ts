import { Interpreter } from "@gausszhou/j2me-jvm";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

describe("Nokia UI 垫片（M6）", () => {
  it("FullCanvas / DirectUtils / DirectGraphics 可实例化并绘制", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);

    const canvas = runtime.allocateObject("com/nokia/mid/ui/FullCanvas");
    interpreter.invokeVirtual(canvas, "<init>", "()V", []);

    const source = interpreter.invokeStatic(
      "com/nokia/mid/ui/DirectUtils",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [2, 2],
    )!;
    const graphics = interpreter.invokeVirtual(source, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    interpreter.invokeVirtual(graphics, "setColor", "(I)V", [0x00ff00]);
    interpreter.invokeVirtual(graphics, "fillRect", "(IIII)V", [0, 0, 2, 2]);

    const target = interpreter.invokeStatic(
      "com/nokia/mid/ui/DirectUtils",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [4, 4],
    )!;
    const targetGraphics = interpreter.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    const direct = interpreter.invokeStatic(
      "com/nokia/mid/ui/DirectUtils",
      "getDirectGraphics",
      "(Ljavax/microedition/lcdui/Graphics;)Lcom/nokia/mid/ui/DirectGraphics;",
      [targetGraphics],
    )!;
    expect(() => interpreter.invokeVirtual(direct, "drawImage", "(Ljavax/microedition/lcdui/Image;III)V", [source, 0, 0, 0])).not.toThrow();
    const pixel = runtime.hostAt<{ pixels: Uint8ClampedArray }>(target).pixels;
    expect([pixel[0], pixel[1], pixel[2]]).toEqual([0, 255, 0]);
  });
});
