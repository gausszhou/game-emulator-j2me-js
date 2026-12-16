import { Interpreter } from "@gausszhou/j2me-cldc";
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

describe("Nokia Sound 垫片", () => {
  it("FORMAT_TONE 播放/停止走音效声道，FORMAT_WAV 走 PCM 声道", () => {
    const calls: string[] = [];
    const pcm: Array<{ rate: number; loop: boolean }> = [];
    const audio = {
      playPcm: (_samples: Float32Array, sampleRate: number, loop: boolean) => {
        calls.push("playPcm");
        pcm.push({ rate: sampleRate, loop });
      },
      playTone: () => void calls.push("playTone"),
      stop: () => void calls.push("stop"),
      stopMusic: () => void calls.push("stopMusic"),
      stopTone: () => void calls.push("stopTone"),
    };
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320, undefined, audio);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    const byteArray = (bytes: number[]) => {
      const handle = runtime.allocateArray("B", bytes.length);
      runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
      return handle;
    };

    const tone = runtime.allocateObject("com/nokia/mid/sound/Sound");
    const toneClass = runtime.getClass("com/nokia/mid/sound/Sound")!;
    expect(toneClass).toBeDefined();
    interpreter.invokeVirtual(tone, "<init>", "([BI)V", [byteArray([0x15, 60, 4, 0]), 1]);
    interpreter.invokeVirtual(tone, "play", "(I)V", [1]);
    expect(calls).toContain("playTone");
    interpreter.invokeVirtual(tone, "stop", "()V", []);
    expect(calls).toContain("stopTone");
    expect(interpreter.invokeVirtual(tone, "getState", "()I", [])).toBe(0);

    // 最小 8-bit 8kHz 单声道 WAV：一个静音样本。
    const fmt = [1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0, 0, 0, 0, 1, 0, 8, 0];
    const wav = [
      0x52, 0x49, 0x46, 0x46, 37, 0, 0, 0, 0x57, 0x41, 0x56, 0x45,
      0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, ...fmt,
      0x64, 0x61, 0x74, 0x61, 1, 0, 0, 0, 128,
    ];
    const sound = runtime.allocateObject("com/nokia/mid/sound/Sound");
    interpreter.invokeVirtual(sound, "<init>", "([BI)V", [byteArray(wav), 5]);
    interpreter.invokeVirtual(sound, "play", "(I)V", [-1]);
    expect(calls).toContain("playPcm");
    expect(pcm[0]).toEqual({ rate: 8000, loop: true });
    interpreter.invokeVirtual(sound, "stop", "()V", []);
    expect(calls).toContain("stopMusic");
  });
});

describe("DirectGraphics 像素运算与设备能力", () => {
  it("setARGBColor / drawPixels alpha 混合与 getPixels 回读", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    // 用公开的 Image 取得同一 Graphics 上下文。
    const image = interpreter.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [4, 4],
    )!;
    const graphics = interpreter.invokeVirtual(image, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    const g = host.surface.pixels;
    void g;
    const gImpl = runtime.hostAt<{ surface: { pixels: Uint8ClampedArray }; setColor: (v: number) => void; fillRect: (x: number, y: number, w: number, h: number) => void }>(graphics);
    gImpl.setColor(0xffffff);
    gImpl.fillRect(0, 0, 4, 4);
    const direct = interpreter.invokeStatic(
      "com/nokia/mid/ui/DirectUtils",
      "getDirectGraphics",
      "(Ljavax/microedition/lcdui/Graphics;)Lcom/nokia/mid/ui/DirectGraphics;",
      [graphics],
    )!;
    interpreter.invokeVirtual(direct, "setARGBColor", "(I)V", [0x80ff0000]);
    expect(interpreter.invokeVirtual(direct, "getAlphaComponent", "()I", [])).toBe(128);
    expect(interpreter.invokeVirtual(direct, "getNativePixelFormat", "()I", [])).toBe(8888);

    const pixels = runtime.allocateArray("I", 4);
    runtime.arrayAt(pixels).values.splice(0, 4, 0x8000ff00, 0x00000000, 0xffff0000, 0x000000ff);
    interpreter.invokeVirtual(
      direct,
      "drawPixels",
      "([IZIIIIIIII)V",
      [pixels, 1, 0, 2, 0, 0, 2, 2, 0, 8888],
    );
    const imagePixels = runtime.hostAt<{ pixels: Uint8ClampedArray }>(image).pixels;
    // 左上：半透明绿覆盖白色 -> (127,255,127)
    expect([imagePixels[0], imagePixels[1], imagePixels[2]]).toEqual([127, 255, 127]);
    // 右上：alpha=0 跳过，维持白色
    expect([imagePixels[4], imagePixels[5], imagePixels[6]]).toEqual([255, 255, 255]);
    // 左下：不透明红
    expect([imagePixels[16], imagePixels[17], imagePixels[18]]).toEqual([255, 0, 0]);

    const out = runtime.allocateArray("I", 4);
    interpreter.invokeVirtual(
      direct,
      "getPixels",
      "([IIIIIIII)V",
      [out, 0, 2, 0, 0, 2, 2, 8888],
    );
    const values = runtime.arrayAt(out).values;
    expect(values[0]! >>> 24).toBe(255);
    expect(values[0]! & 0xffffff).toBe(0x7fff7f);
    expect(values[2]! & 0xffffff).toBe(0xff0000);
    expect(values[3]! >>> 24).toBe(255);
    expect(values[3]! & 0xffffff).toBe(0xffffff);
  });

  it("多边形、三角形与 short/byte 格式，以及 getPixels 回读", () => {
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    const image = interpreter.invokeStatic(
      "javax/microedition/lcdui/Image",
      "createImage",
      "(II)Ljavax/microedition/lcdui/Image;",
      [8, 8],
    )!;
    const graphics = interpreter.invokeVirtual(image, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
    const direct = interpreter.invokeStatic(
      "com/nokia/mid/ui/DirectUtils",
      "getDirectGraphics",
      "(Ljavax/microedition/lcdui/Graphics;)Lcom/nokia/mid/ui/DirectGraphics;",
      [graphics],
    )!;
    interpreter.invokeVirtual(direct, "fillTriangle", "(IIIIIII)V", [1, 1, 6, 1, 1, 6, 0xffff0000]);
    const imagePixels = runtime.hostAt<{ pixels: Uint8ClampedArray }>(image).pixels;
    expect([imagePixels[(2 * 8 + 2) * 4], imagePixels[(2 * 8 + 2) * 4 + 1], imagePixels[(2 * 8 + 2) * 4 + 2]]).toEqual([255, 0, 0]);
    expect(imagePixels[(7 * 8 + 7) * 4 + 3]).toBe(0);

    // 565 short 像素与回读
    const shorts = runtime.allocateArray("S", 1);
    runtime.arrayAt(shorts).values[0] = ((31 << 11) | (0 << 5) | 0) & 0xffff;
    interpreter.invokeVirtual(direct, "drawPixels", "([SZIIIIIIII)V", [
      shorts, 0, 0, 1, 0, 0, 1, 1, 0, 565,
    ]);
    const read = runtime.allocateArray("S", 1);
    interpreter.invokeVirtual(direct, "getPixels", "([SIIIIIII)V", [read, 0, 1, 0, 0, 1, 1, 565]);
    expect(runtime.arrayAt(read).values[0]).toBe((31 << 11) & 0xffff);

    // 332 byte 像素与回读
    const bytes = runtime.allocateArray("B", 1);
    runtime.arrayAt(bytes).values[0] = 0x1f; // r=0,g=7,b=3
    interpreter.invokeVirtual(direct, "drawPixels", "([B[BIIIIIIII)V", [
      bytes, 0, 0, 1, 0, 1, 1, 1, 0, 332,
    ]);
    const out = runtime.allocateArray("B", 1);
    runtime.arrayAt(out).values[0] = 0;
    interpreter.invokeVirtual(direct, "getPixels", "([B[BIIIIIII)V", [out, 0, 0, 1, 0, 1, 1, 1, 332]);
    expect(runtime.arrayAt(out).values[0]).toBe(0x1f);

    // fillPolygon
    const xs = runtime.allocateArray("I", 4);
    const ys = runtime.allocateArray("I", 4);
    runtime.arrayAt(xs).values.splice(0, 4, 2, 6, 6, 2);
    runtime.arrayAt(ys).values.splice(0, 4, 2, 2, 6, 6);
    interpreter.invokeVirtual(direct, "fillPolygon", "([II[IIII)V", [xs, 0, ys, 0, 4, 0xff00ff00]);
    expect([imagePixels[(4 * 8 + 4) * 4], imagePixels[(4 * 8 + 4) * 4 + 1]]).toEqual([0, 255]);
  });

  it("FullCanvas 切换自动全屏并恢复；DeviceControl 映射到 PAL 且缺失时降级", () => {
    const calls: string[] = [];
    const device = {
      setLights: (num: number, level: number) => calls.push(`lights:${num}:${level}`),
      flashLights: (duration: number) => calls.push(`flash:${duration}`),
      startVibra: (freq: number, duration: number) => calls.push(`vibra:${freq}:${duration}`),
      stopVibra: () => calls.push("stopVibra"),
      getBatteryLevel: () => 42,
    };
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320, undefined, undefined, device);
    const fullscreenCalls: boolean[] = [];
    host.onFullScreenChange = (value) => fullscreenCalls.push(value);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    host.interpreter = interpreter;
    const full = runtime.allocateObject("com/nokia/mid/ui/FullCanvas");
    interpreter.invokeVirtual(full, "<init>", "()V", []);
    interpreter.invokeVirtual(host.displayHandle, "setCurrent", "(Ljavax/microedition/lcdui/Displayable;)V", [full]);
    expect(fullscreenCalls).toEqual([true]);
    expect(runtime.getClass("com/nokia/mid/ui/SoftkeyCodes")).toBeDefined();
    expect(interpreter.invokeStatic("com/nokia/mid/ui/DeviceControl", "getBatteryLevel", "()I", [])).toBe(42);
    interpreter.invokeStatic("com/nokia/mid/ui/DeviceControl", "setLights", "(II)V", [1, 80]);
    interpreter.invokeStatic("com/nokia/mid/ui/DeviceControl", "flashLights", "(J)V", [0, 1500]);
    interpreter.invokeStatic("com/nokia/mid/ui/DeviceControl", "startVibra", "(IJ)V", [50, 0, 2000]);
    interpreter.invokeStatic("com/nokia/mid/ui/DeviceControl", "stopVibra", "()V", []);
    expect(calls).toEqual(["lights:1:80", "flash:1500", "vibra:50:2000", "stopVibra"]);

    const plain = runtime.allocateObject("javax/microedition/lcdui/Canvas");
    interpreter.invokeVirtual(plain, "<init>", "()V", []);
    interpreter.invokeVirtual(host.displayHandle, "setCurrent", "(Ljavax/microedition/lcdui/Displayable;)V", [plain]);
    expect(fullscreenCalls).toEqual([true, false]);

    // 没有设备 sink 时 DeviceControl 不抛错
    const runtime2 = createRuntime();
    const host2 = new DisplayHost(16, 16);
    installLcdui(runtime2, host2);
    const interpreter2 = new Interpreter(runtime2);
    expect(() => interpreter2.invokeStatic("com/nokia/mid/ui/DeviceControl", "setLights", "(II)V", [1, 0])).not.toThrow();
    expect(() => interpreter2.invokeStatic("com/nokia/mid/ui/DeviceControl", "stopVibra", "()V", [])).not.toThrow();
  });
});
