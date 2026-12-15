import { Interpreter, Runtime } from "@gausszhou/j2me-jvm";
import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import type { AudioSink } from "@gausszhou/j2me-pal";
import { DisplayHost, decodeTtl, installLcdui } from "../src/index.ts";

/**
 * 播放器停止时只能停自己那条声道。
 *
 * 旧实现一律调 `output.stop()`：停掉一个音效播放器会把正在放的 BGM 一起掐了，
 * 每次按键、每次攻击都让音乐断一下。这里用假的 AudioSink 把调用记下来。
 */
function recordingOutput() {
  const calls: string[] = [];
  const sequences: Uint8Array[] = [];
  const output: AudioSink = {
    playPcm: () => void calls.push("playPcm"),
    playTone: (sequence) => {
      calls.push("playTone");
      sequences.push(Uint8Array.from(sequence));
    },
    playMidi: () => void calls.push("playMidi"),
    stop: () => void calls.push("stop"),
    stopMusic: () => void calls.push("stopMusic"),
    stopTone: () => void calls.push("stopTone"),
  };
  const beeps: { frequency: number; durationMs: number; volume: number }[] = [];
  output.playBeep = (frequency, durationMs, volume) => {
    calls.push("playBeep");
    beeps.push({ frequency, durationMs, volume });
  };
  return { calls, output, beeps, sequences };
}

function harness(output: AudioSink) {
  const runtime: Runtime = createRuntime();
  // 音频从 DisplayHost 传进去：installLcdui 内部会用 host.audio 装 Media
  const host = new DisplayHost(240, 320, undefined, output);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const byteArray = (bytes: number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
    return handle;
  };
  /** `Manager.createPlayer(InputStream, String)`：造一个空的字节流播放器。 */
  const createPlayer = (contentType: string) => {
    const input = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.callVirtual(input, "<init>", "([B)V", [byteArray([])]);
    return interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [input, runtime.internString(contentType)],
    )!;
  };
  return { runtime, interpreter, createPlayer };
}

describe("MP3 之外的播放器声道（MIDP-MEDIA-001）", () => {
  it("音效播放器 stop 只调 stopTone，不动音乐", () => {
    const { calls, output } = recordingOutput();
    const h = harness(output);
    const player = h.createPlayer("audio/x-tone-seq");
    // 规范流程：realize → prefetch → start
    h.runtime.callVirtual(player, "realize", "()V");
    h.runtime.callVirtual(player, "prefetch", "()V");
    h.runtime.callVirtual(player, "start", "()V");
    h.runtime.callVirtual(player, "stop", "()V");
    expect(calls).toContain("playTone");
    expect(calls).toContain("stopTone");
    // 关键：不能出现 stopMusic 或 stop
    expect(calls).not.toContain("stopMusic");
    expect(calls).not.toContain("stop");
  });

  it("Manager.playTone 走单音接口，频率按 MIDI 音高换算", () => {
    const { calls, beeps, output } = recordingOutput();
    const h = harness(output);
    // A4 = MIDI 69 = 440Hz；时长 200ms、音量 80
    const ok = h.interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "playTone",
      "(III)Z",
      [69, 200, 80],
    );
    expect(ok).toBe(1);
    expect(calls).toContain("playBeep");
    expect(beeps[0]!.frequency).toBeCloseTo(440, 3);
    expect(beeps[0]!.durationMs).toBe(200);
    expect(beeps[0]!.volume).toBe(80);
  });

  it("音乐播放器 stop 只调 stopMusic，不动音效", () => {
    const { calls, output } = recordingOutput();
    const h = harness(output);
    const player = h.createPlayer("audio/x-wav");
    h.runtime.callVirtual(player, "realize", "()V");
    h.runtime.callVirtual(player, "prefetch", "()V");
    h.runtime.callVirtual(player, "start", "()V");
    h.runtime.callVirtual(player, "stop", "()V");
    expect(calls).toContain("stopMusic");
    expect(calls).not.toContain("stopTone");
    expect(calls).not.toContain("stop");
  });
});

describe("TTL 与音效播放（MIDP-MEDIA-002）", () => {
  it("BLOCK_END 后紧跟的 PLAY_BLOCK 不会被吞掉", () => {
    // VERSION=1, TEMPO=30(120BPM), RESOLUTION=64, BLOCK_START 0 [C4,4], BLOCK_END, PLAY_BLOCK 0
    const events = decodeTtl(
      new Uint8Array([0xfe, 1, 0xfd, 30, 0xfc, 64, 0xfb, 0, 60, 4, 0xfa, 0xf9, 0]),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.frequency).toBeCloseTo(261.63, 2);
    expect(events[0]!.durationMs).toBe(125);
  });

  it("ToneControl.setSequence 设置的序列会交给宿主播放", () => {
    const { calls, output, sequences } = recordingOutput();
    const h = harness(output);
    const player = h.createPlayer("audio/x-tone-seq");
    const tone = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("ToneControl")],
    )!;
    const seq = h.runtime.allocateArray("B", 2);
    h.runtime.arrayAt(seq).values.splice(0, 2, 60, 4);
    h.runtime.callVirtual(tone, "setSequence", "([B)V", [seq]);
    // 不调用 realize/prefetch 直接 start，也应能播出并带上 setSequence 的数据。
    h.runtime.callVirtual(player, "start", "()V");
    expect(calls).toContain("playTone");
    expect(Array.from(sequences.at(-1)!)).toEqual([60, 4]);
  });

  it("复用同一个播放器再次 start 会重新触发音效", () => {
    const { calls, output } = recordingOutput();
    const h = harness(output);
    const player = h.createPlayer("audio/x-tone-seq");
    h.runtime.callVirtual(player, "start", "()V");
    h.runtime.callVirtual(player, "start", "()V");
    expect(calls.filter((call) => call === "playTone")).toHaveLength(2);
  });
});
