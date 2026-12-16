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
