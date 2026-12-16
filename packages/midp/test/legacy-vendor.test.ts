import { Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import type { AudioSink } from "@gausszhou/j2me-pal";
import { DisplayHost, installLcdui } from "../src/index.ts";

function wav8(): number[] {
  const fmt = [1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0, 0, 0, 0, 1, 0, 8, 0];
  const data = Array.from({ length: 80 }, () => 128);
  const total = 44 + data.length;
  return [
    0x52, 0x49, 0x46, 0x46, (total - 8) & 0xff, ((total - 8) >> 8) & 0xff, 0, 0,
    0x57, 0x41, 0x56, 0x45,
    0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, ...fmt,
    0x64, 0x61, 0x74, 0x61, data.length & 0xff, (data.length >> 8) & 0xff, 0, 0, ...data,
  ];
}

function setup() {
  const calls: string[] = [];
  const audio: AudioSink = {
    playPcm: () => void calls.push("playPcm"),
    playTone: () => void calls.push("playTone"),
    playMidi: () => void calls.push("playMidi"),
    stop: () => void calls.push("stop"),
    stopMusic: () => void calls.push("stopMusic"),
    stopTone: () => void calls.push("stopTone"),
    suspend: () => void calls.push("suspend"),
    resume: () => void calls.push("resume"),
  };
  const device = {
    startVibra: (freq: number, duration: number) => void calls.push(`vibra:${freq}:${duration}`),
    stopVibra: () => void calls.push("stopVibra"),
    setLights: (num: number, level: number) => void calls.push(`lights:${num}:${level}`),
  };
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320, undefined, audio, device);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const byteArray = (bytes: number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
    return handle;
  };
  return { calls, runtime, interpreter, host, byteArray };
}

describe("Stage 12 Sprint/Samsung 厂商 API", () => {
  it("Sprint Clip/Player 播放复合 WAV 并触发 PAL 音频", () => {
    const { calls, runtime, interpreter, byteArray } = setup();
    const clip = interpreter.newInstance(
      "com/sprintpcs/media/Clip",
      "([BIILjava/lang/String;)V",
      [byteArray(wav8()), 0, wav8().length, runtime.internString("audio/x-wav")],
    );
    expect(runtime.callVirtual(clip, "getDuration", "()I")).toBeGreaterThan(0);
    const player = interpreter.newInstance("com/sprintpcs/media/Player", "(Lcom/sprintpcs/media/Clip;)V", [clip]);
    runtime.callVirtual(player, "setVolume", "(I)V", [80]);
    expect(runtime.callVirtual(player, "getVolume", "()I")).toBe(80);
    runtime.callVirtual(player, "play", "(Lcom/sprintpcs/media/Clip;)V", [clip]);
    expect(calls).toContain("playPcm");
    expect(runtime.callVirtual(player, "getState", "()I")).toBe(1);
    runtime.callVirtual(player, "stop", "()V");
    expect(calls).toContain("stopMusic");
    expect(runtime.callVirtual(player, "getState", "()I")).toBe(0);
    runtime.callVirtual(clip, "dispose", "()V");
    expect(runtime.callVirtual(clip, "getDuration", "()I")).toBe(0);
  });

  it("Samsung AudioClip/Vibration/LCDLight/SMS/SM 形状与降级", () => {
    const { calls, runtime, interpreter, byteArray } = setup();
    const clip = interpreter.newInstance(
      "com/samsung/util/AudioClip",
      "(I[BII)V",
      [4, byteArray(wav8()), 0, wav8().length],
    );
    expect(interpreter.invokeStatic("com/samsung/util/AudioClip", "isSupported", "()Z", [])).toBe(1);
    runtime.callVirtual(clip, "play", "(II)V", [1, 100]);
    expect(calls).toContain("playPcm");
    runtime.callVirtual(clip, "pause", "()V");
    runtime.callVirtual(clip, "resume", "()V");
    expect(calls).toContain("suspend");
    expect(calls).toContain("resume");
    runtime.callVirtual(clip, "stop", "()V");

    expect(interpreter.invokeStatic("com/samsung/util/Vibration", "isSupported", "()Z", [])).toBe(1);
    interpreter.invokeStatic("com/samsung/util/Vibration", "start", "(II)V", [500, 100]);
    interpreter.invokeStatic("com/samsung/util/Vibration", "stop", "()V", []);
    expect(calls).toContain("vibra:0:500");
    expect(calls).toContain("stopVibra");
    interpreter.invokeStatic("com/samsung/util/LCDLight", "on", "(I)V", [300]);
    interpreter.invokeStatic("com/samsung/util/LCDLight", "off", "()V", []);
    expect(calls).toContain("lights:1:100");
    expect(calls).toContain("lights:0:0");

    expect(interpreter.invokeStatic("com/samsung/util/SMS", "isSupported", "()Z", [])).toBe(0);
    const sm = interpreter.newInstance(
      "com/samsung/util/SM",
      "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
      [runtime.internString("10086"), runtime.internString("10010"), runtime.internString("hello")],
    );
    expect(runtime.stringAt(runtime.callVirtual(sm, "getDestAddress", "()Ljava/lang/String;")!)).toBe("10086");
    expect(runtime.stringAt(runtime.callVirtual(sm, "getData", "()Ljava/lang/String;")!)).toBe("hello");
    let caught = "";
    try {
      interpreter.invokeStatic("com/samsung/util/SMS", "send", "(Lcom/samsung/util/SM;)V", [sm]);
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      caught = handle ? runtime.classNameOf(handle) : "host";
    }
    expect(caught).toBe("java/io/IOException");
  });
});
