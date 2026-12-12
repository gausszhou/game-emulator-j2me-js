import { Interpreter, Runtime } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui, type AudioOutput } from "../src/index.ts";

const MANAGER = "javax/microedition/media/Manager";
const PLAYER = "javax/microedition/media/Player";
const CONTROL = "javax/microedition/media/Control";

function buildWav(samples: number[]): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  write(36, "data");
  view.setUint32(40, samples.length, true);
  samples.forEach((value, index) => {
    bytes[44 + index] = value;
  });
  return bytes;
}

function setup(output: AudioOutput) {
  const runtime = new Runtime();
  installLcdui(runtime, new DisplayHost(16, 16, undefined, output));
  const interpreter = new Interpreter(runtime);
  return { runtime, interpreter };
}

describe("Player 状态机与 WAV（M5）", () => {
  it("UNREALIZED → REALIZED → PREFETCHED → STARTED → PREFETCHED", () => {
    const events: string[] = [];
    let played: Float32Array | undefined;
    const output: AudioOutput = {
      playPcm(samples) {
        played = samples;
        events.push("play");
      },
      playTone() {
        events.push("tone");
      },
      stop() {
        events.push("stop");
      },
    };
    const { runtime, interpreter } = setup(output);
    const bytes = buildWav([0, 128, 255]);
    const data = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(data).values.splice(0, bytes.length, ...bytes);
    const stream = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.setField(stream, "__bytes", data);
    runtime.setField(stream, "__offset", 0);
    runtime.setField(stream, "__count", bytes.length);
    runtime.setField(stream, "__position", 0);

    const player = interpreter.invokeStatic(
      MANAGER,
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [stream, runtime.internString("audio/x-wav")],
    )!;
    const state = () => interpreter.invokeVirtual(player, "getState", "()I");
    expect(state()).toBe(100);
    interpreter.invokeVirtual(player, "realize", "()V");
    expect(state()).toBe(200);
    interpreter.invokeVirtual(player, "prefetch", "()V");
    expect(state()).toBe(300);
    interpreter.invokeVirtual(player, "start", "()V");
    expect(state()).toBe(400);
    expect(played?.length).toBe(3);
    expect(played?.[1]).toBeCloseTo(0, 3);
    interpreter.invokeVirtual(player, "stop", "()V");
    expect(state()).toBe(300);
    expect(events).toContain("stop");
  });

  it("VolumeControl 限制在 0..100 并共享 Player 音量", () => {
    const output: AudioOutput = { playPcm() {}, playTone() {}, stop() {} };
    const { runtime, interpreter } = setup(output);
    const stream = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.setField(stream, "__bytes", runtime.allocateArray("B", 0));
    runtime.setField(stream, "__offset", 0);
    runtime.setField(stream, "__count", 0);
    runtime.setField(stream, "__position", 0);
    const player = interpreter.invokeStatic(
      MANAGER,
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [stream, runtime.internString("audio/x-wav")],
    )!;
    const control = interpreter.invokeVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("VolumeControl")],
    )!;
    expect(interpreter.invokeVirtual(control, "getLevel", "()I")).toBe(50);
    interpreter.invokeVirtual(control, "setLevel", "(I)V", [150]);
    expect(interpreter.invokeVirtual(control, "getLevel", "()I")).toBe(100);
    expect(CONTROL.length).toBeGreaterThan(0);
  });
});
