import { ClassFile, ConstantPool, Interpreter, Runtime, type MethodInfo } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { createRuntime } from "@gausszhou/j2me-cldc";
import type { AudioSink } from "@gausszhou/j2me-pal";
import { DisplayHost, decodeTtl, decodeWav, installLcdui, sniffAudioType } from "../src/index.ts";
import { PLAYER_PREFETCHED, PLAYER_STARTED } from "../src/Media.ts";
import { writeVirtualFile } from "../src/FileSystem.ts";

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
  /** `Manager.createPlayer(InputStream, String)`：默认空字节流，可传任意音频字节。 */
  const createPlayer = (contentType: string, bytes: number[] = []) => {
    const input = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.callVirtual(input, "<init>", "([B)V", [byteArray(bytes)]);
    return interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [input, runtime.internString(contentType)],
    )!;
  };
  return { runtime, interpreter, host, createPlayer };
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

describe("音频格式扩展（MIDP-MEDIA-003）", () => {
  function wavBytes(options: {
    format?: number;
    channels?: number;
    sampleRate?: number;
    bits?: number;
    blockAlign?: number;
    extra?: number[];
    data: number[];
  }): Uint8Array {
    const format = options.format ?? 1;
    const channels = options.channels ?? 1;
    const sampleRate = options.sampleRate ?? 8000;
    const bits = options.bits ?? 8;
    const blockAlign = options.blockAlign ?? channels * Math.max(1, Math.ceil(bits / 8));
    const extra = options.extra ?? [];
    const fmt = [
      format & 0xff, (format >> 8) & 0xff,
      channels & 0xff, (channels >> 8) & 0xff,
      sampleRate & 0xff, (sampleRate >> 8) & 0xff, (sampleRate >> 16) & 0xff, (sampleRate >> 24) & 0xff,
      0, 0, 0, 0,
      blockAlign & 0xff, (blockAlign >> 8) & 0xff,
      bits & 0xff, (bits >> 8) & 0xff,
      ...extra,
    ];
    const data = options.data;
    const pad = data.length & 1 ? [0] : [];
    const total = 12 + 8 + fmt.length + 8 + data.length + pad.length;
    const bytes = new Uint8Array(total);
    const view = new DataView(bytes.buffer);
    const writeTag = (offset: number, tag: string) => {
      for (let i = 0; i < 4; i += 1) bytes[offset + i] = tag.charCodeAt(i);
    };
    writeTag(0, "RIFF");
    view.setUint32(4, total - 8, true);
    writeTag(8, "WAVE");
    writeTag(12, "fmt ");
    view.setUint32(16, fmt.length, true);
    bytes.set(fmt, 20);
    const dataAt = 20 + fmt.length;
    writeTag(dataAt, "data");
    view.setUint32(dataAt + 4, data.length, true);
    bytes.set(data, dataAt + 8);
    return bytes;
  }

  it("解码 24-bit PCM", () => {
    const max = [0xff, 0xff, 0x7f];
    const min = [0x00, 0x00, 0x80];
    const decoded = decodeWav(wavBytes({ bits: 24, data: [...max, ...min] }))!;
    expect(decoded.samples).toHaveLength(2);
    expect(decoded.samples[0]!).toBeCloseTo(1, 5);
    expect(decoded.samples[1]!).toBeCloseTo(-1, 5);
  });

  it("解码 32-bit float PCM", () => {
    const buf = new ArrayBuffer(8);
    const view = new DataView(buf);
    view.setFloat32(0, 0.5, true);
    view.setFloat32(4, -0.25, true);
    const decoded = decodeWav(wavBytes({ format: 3, bits: 32, data: [...new Uint8Array(buf)] }))!;
    expect(Array.from(decoded.samples)).toEqual([0.5, -0.25]);
  });

  it("解码 G.711 A-law / μ-law", () => {
    const alaw = decodeWav(wavBytes({ format: 6, bits: 8, data: [0xd5, 0x55] }))!;
    expect(alaw.samples).toHaveLength(2);
    expect(Math.abs(alaw.samples[0]!)).toBeGreaterThan(0);
    const mulaw = decodeWav(wavBytes({ format: 7, bits: 8, data: [0xff, 0x7f] }))!;
    expect(mulaw.samples).toHaveLength(2);
    expect(mulaw.samples[0]!).toBe(0);
    expect(mulaw.samples.every((value) => Math.abs(value) <= 1)).toBe(true);
  });

  it("解码 IMA ADPCM 单声道块", () => {
    // blockAlign=12：4 字节头 + 8 数据字节 = 17 个样本。
    const block = [
      0x00, 0x00, 0x00, 0x00,
      0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44,
    ];
    const decoded = decodeWav(wavBytes({ format: 0x11, bits: 4, blockAlign: 12, extra: [0x0c, 0x00, 0x00, 0x00], data: block }))!;
    expect(decoded.samples).toHaveLength(17);
    expect(decoded.samples.some((value) => value > 0)).toBe(true);
  });

  it("支持 WAVE_FORMAT_EXTENSIBLE 的 PCM 子格式", () => {
    const extra = [
      16, 0, // cbSize
      16, 0, // valid bits
      0, 0, 0, 0, // channel mask
      1, 0, // PCM GUID 前两字节
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    const decoded = decodeWav(
      wavBytes({
        format: 0xfffe,
        bits: 16,
        extra,
        data: [0x00, 0x40, 0x00, 0xc0],
      }),
    )!;
    expect(decoded.samples).toHaveLength(2);
    expect(decoded.samples[0]!).toBeCloseTo(0.5, 3);
    expect(decoded.samples[1]!).toBeCloseTo(-0.5, 3);
  });

  it("识别文件头优先于错误的声明类型", () => {
    const midi = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6]);
    expect(sniffAudioType(midi, "audio/x-wav")).toBe("audio/midi");
    const mp3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0]);
    expect(sniffAudioType(mp3, "application/octet-stream")).toBe("audio/mpeg");
    const wav = wavBytes({ data: [0] });
    expect(sniffAudioType(wav, "application/octet-stream")).toBe("audio/x-wav");
  });

  it("编码音频交给宿主的 playEncoded，并列出扩展支持类型", () => {
    const calls: string[] = [];
    const encoded: Array<{ data: Uint8Array; type: string; loop: boolean }> = [];
    const output: AudioSink = {
      playPcm: () => undefined,
      playTone: () => undefined,
      playEncoded: (data, type, loop) => {
        calls.push("playEncoded");
        encoded.push({ data, type, loop });
      },
      supportsContentType: () => true,
      stop: () => undefined,
    };
    const runtime = createRuntime();
    const host = new DisplayHost(240, 320, undefined, output);
    installLcdui(runtime, host);
    const interpreter = new Interpreter(runtime);
    const bytes = [0x49, 0x44, 0x33, 4, 0, 0, 0];
    const arr = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(arr).values.splice(0, bytes.length, ...bytes);
    const input = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.callVirtual(input, "<init>", "([B)V", [arr]);
    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [input, runtime.internString("audio/mpeg")],
    )!;
    runtime.callVirtual(player, "setLoopCount", "(I)V", [-1]);
    runtime.callVirtual(player, "start", "()V");
    expect(calls).toEqual(["playEncoded"]);
    expect(encoded[0]!.type).toBe("audio/mpeg");
    expect(Array.from(encoded[0]!.data)).toEqual(bytes);
    expect(encoded[0]!.loop).toBe(true);

    const typesHandle = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "getSupportedContentTypes",
      "(Ljava/lang/String;)[Ljava/lang/String;",
      [runtime.internString("")],
    )!;
    const types = runtime.arrayAt(typesHandle).values.map((handle) => runtime.stringAt(handle));
    expect(types).toContain("audio/mpeg");
    expect(types).toContain("audio/aac");
    expect(types).toContain("audio/ogg");
    expect(types).toContain("audio/x-wav");
  });
});

describe("MMAPI 控制器（MIDP-MEDIA-004）", () => {
  it("Tempo/Pitch/Rate/MIDIControl 可获取并记录状态", () => {
    const { calls, output } = (() => {
      const calls: string[] = [];
      const output: AudioSink = {
        playPcm: () => undefined,
        playTone: () => undefined,
        playMidi: () => void calls.push("playMidi"),
        stop: () => undefined,
      };
      return { calls, output };
    })();
    const h = harness(output);
    const player = h.createPlayer("audio/midi");
    const tempo = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("TempoControl")],
    )!;
    expect(tempo).not.toBe(0);
    expect(h.runtime.callVirtual(tempo, "setTempo", "(I)I", [250000])).toBe(500000);
    expect(h.runtime.callVirtual(tempo, "getTempo", "()I")).toBe(250000);

    const pitch = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("PitchControl")],
    )!;
    expect(h.runtime.callVirtual(pitch, "setPitch", "(I)I", [1200])).toBe(0);
    expect(h.runtime.callVirtual(pitch, "getPitch", "()I")).toBe(1200);

    const rate = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("RateControl")],
    )!;
    expect(h.runtime.callVirtual(rate, "setRate", "(I)I", [150000])).toBe(100000);

    const midi = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("MIDIControl")],
    )!;
    expect(midi).not.toBe(0);
    h.runtime.callVirtual(midi, "setChannelVolume", "(II)V", [0, 64]);
    expect(h.runtime.callVirtual(midi, "getChannelVolume", "(I)I", [0])).toBe(64);
    h.runtime.callVirtual(midi, "setProgram", "(III)V", [0, 1, 42]);
    const program = h.runtime.callVirtual(midi, "getProgram", "(I)[I", [0])!;
    expect(h.runtime.arrayAt(program).values).toEqual([1, 42]);
    expect(h.runtime.callVirtual(midi, "isBankQuerySupported", "()Z")).toBe(0);
    // getControls 返回多个控制器，不再只有音量。
    const controls = h.runtime.callVirtual(player, "getControls", "()[Ljavax/microedition/media/Control;")!;
    expect(h.runtime.arrayAt(controls).values.length).toBeGreaterThanOrEqual(6);
    expect(calls).toEqual([]);
  });
});


/** 构造一段 8-bit 8kHz 单声道 WAV，用于测试时长与 END_OF_MEDIA。 */
function wav8(sampleCount: number, sampleRate = 8000): number[] {
  const fmt = [1, 0, 1, 0, sampleRate & 0xff, (sampleRate >> 8) & 0xff, 0, 0, 0, 0, 0, 0, 1, 0, 8, 0];
  const data = Array.from({ length: sampleCount }, () => 128);
  const total = 44 + data.length;
  return [
    0x52, 0x49, 0x46, 0x46, (total - 8) & 0xff, ((total - 8) >> 8) & 0xff, 0, 0,
    0x57, 0x41, 0x56, 0x45,
    0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, ...fmt,
    0x64, 0x61, 0x74, 0x61, data.length & 0xff, (data.length >> 8) & 0xff, 0, 0, ...data,
  ];
}

const PLAYER_LISTENER_IMPL = "test/RecordingPlayerListener";

function definePlayerListener(runtime: Runtime): void {
  const nativeMethod: MethodInfo = {
    access: 0x0001 | 0x0100,
    name: "playerUpdate",
    descriptor: "(Ljavax/microedition/media/Player;Ljava/lang/String;Ljava/lang/Object;)V",
    attributes: [],
    code: null,
  };
  runtime.defineCoreClass(
    new ClassFile(PLAYER_LISTENER_IMPL, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: ["javax/microedition/media/PlayerListener"],
      fields: [],
      methods: [nativeMethod],
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  runtime.registerNative(
    PLAYER_LISTENER_IMPL,
    "playerUpdate",
    "(Ljavax/microedition/media/Player;Ljava/lang/String;Ljava/lang/Object;)V",
    (runtime_, args) => {
      const host = runtime_.hostAt<{ events: string[]; data: number[] }>(args[0]);
      host.events.push(runtime_.stringAt(args[2]));
      host.data.push(args[3]);
      return undefined;
    },
  );
}

describe("PlayerListener 事件队列（MIDP-MEDIA-005）", () => {
  it("started / stopped 走事件队列，不在原生调用中同步重入", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    const player = h.createPlayer("audio/x-tone-seq", [0x15, 60, 4, 0]);
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);

    h.runtime.callVirtual(player, "start", "()V");
    expect(record.events).toEqual([]);
    expect(h.host.dispatchEvents(h.interpreter)).toBeGreaterThan(0);
    expect(record.events).toEqual(["started"]);

    h.runtime.callVirtual(player, "stop", "()V");
    expect(record.events).toEqual(["started"]);
    h.host.dispatchEvents(h.interpreter);
    expect(record.events).toEqual(["started", "stopped"]);

    // 移除监听器后不再收到事件。
    h.runtime.callVirtual(player, "removePlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    h.runtime.callVirtual(player, "start", "()V");
    h.host.dispatchEvents(h.interpreter);
    expect(record.events).toEqual(["started", "stopped"]);
  });

  it("setLevel 触发 volumeChanged，eventData 是新的音量 Integer", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    const player = h.createPlayer("audio/x-tone-seq", [0x15, 60, 4, 0]);
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    const control = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("VolumeControl")],
    )!;
    h.runtime.callVirtual(control, "setLevel", "(I)I", [80]);
    expect(record.events).toEqual([]);
    h.host.dispatchEvents(h.interpreter);
    expect(record.events).toEqual(["volumeChanged"]);
    expect(h.runtime.getField(record.data[0]!, "__value")).toBe(80);
  });

  it("非循环播放到结尾触发一次 END_OF_MEDIA 并回到 PREFETCHED", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    // 80 个 8kHz 样本 = 10ms。
    const player = h.createPlayer("audio/x-wav", wav8(80));
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    const now = Date.now;
    let clock = 1_000;
    Date.now = () => clock;
    try {
      h.runtime.callVirtual(player, "start", "()V");
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started"]);
      clock = 1_011;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started", "endOfMedia"]);
      expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(PLAYER_PREFETCHED);
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started", "endOfMedia"]);
    } finally {
      Date.now = now;
    }
  });

  it("有限循环按 setLoopCount 次数发事件，最终停回 PREFETCHED 并停声道", () => {
    const { output, calls } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    const player = h.createPlayer("audio/x-wav", wav8(80)); // 10ms
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    h.runtime.callVirtual(player, "setLoopCount", "(I)V", [3]);
    const now = Date.now;
    let clock = 1_000;
    Date.now = () => clock;
    try {
      h.runtime.callVirtual(player, "start", "()V");
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started"]);

      clock = 1_011;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started", "endOfMedia", "started"]);
      expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(PLAYER_STARTED);
      expect(calls.filter((call) => call === "stopMusic")).toHaveLength(0);

      clock = 1_021;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual([
        "started", "endOfMedia", "started", "endOfMedia", "started",
      ]);
      expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(PLAYER_STARTED);

      clock = 1_031;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual([
        "started", "endOfMedia", "started", "endOfMedia", "started", "endOfMedia",
      ]);
      expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(PLAYER_PREFETCHED);
      expect(calls.filter((call) => call === "stopMusic")).toHaveLength(1);

      // 结束后不再重复发事件。
      clock = 1_100;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toHaveLength(6);
    } finally {
      Date.now = now;
    }
  });

  it("无限循环每次都发 END_OF_MEDIA 并重新 STARTED，保持 STARTED 状态", () => {
    const { output, calls } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    const player = h.createPlayer("audio/x-wav", wav8(80));
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    h.runtime.callVirtual(player, "setLoopCount", "(I)V", [-1]);
    const now = Date.now;
    let clock = 2_000;
    Date.now = () => clock;
    try {
      h.runtime.callVirtual(player, "start", "()V");
      h.host.dispatchEvents(h.interpreter);
      clock = 2_011;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual(["started", "endOfMedia", "started"]);
      clock = 2_021;
      h.host.dispatchEvents(h.interpreter);
      expect(record.events).toEqual([
        "started", "endOfMedia", "started", "endOfMedia", "started",
      ]);
      expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(PLAYER_STARTED);
      expect(calls.filter((call) => call === "stopMusic")).toHaveLength(0);
    } finally {
      Date.now = now;
    }
  });

  it("无效 MIDI 触发 error 事件，不静默吞掉", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    definePlayerListener(h.runtime);
    const listener = h.runtime.allocateObject(PLAYER_LISTENER_IMPL);
    const record = { events: [] as string[], data: [] as number[] };
    h.runtime.setHost(listener, record);
    const player = h.createPlayer("audio/midi", [1, 2, 3]);
    h.runtime.callVirtual(player, "addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V", [listener]);
    h.runtime.callVirtual(player, "start", "()V");
    h.host.dispatchEvents(h.interpreter);
    expect(record.events).toContain("error");
    expect(h.runtime.stringAt(record.data[record.events.indexOf("error")]!)).toContain("MIDI");
  });
});

describe("Player 状态机关闭语义（MIDP-MEDIA-006）", () => {
  it("close 后再 start/stop/realize/prefetch 抛 IllegalStateException", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    const player = h.createPlayer("audio/x-tone-seq", [0x15, 60, 4, 0]);
    h.runtime.callVirtual(player, "close", "()V");
    expect(h.runtime.callVirtual(player, "getState", "()I")).toBe(0);
    for (const method of ["realize", "prefetch", "start", "stop", "deallocate"]) {
      try {
        h.runtime.callVirtual(player, method, "()V");
        throw new Error(`${method} 没有抛异常`);
      } catch (error) {
        const handle = (error as { handle?: number }).handle ?? 0;
        expect(h.runtime.classNameOf(handle)).toBe("java/lang/IllegalStateException");
      }
    }
  });
});

describe("MMAPI 定位器与 Video/Record 控制（MIDP-MEDIA-007）", () => {
  function classOf(runtime: Runtime, run: () => unknown): string {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  }

  it("resource:// 与 file:// 定位器可创建播放器，缺失资源抛 IOException", () => {
    const { calls, output } = recordingOutput();
    const h = harness(output);
    h.runtime.loadProgram({
      classes: { names: () => [], get: () => { throw new Error("no classes"); } },
      resources: {
        has: (path) => path === "clips/bgm.wav",
        read: (_path) => Uint8Array.from(wav8(80)),
      },
    });
    const fromResource = h.interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [h.runtime.internString("resource://clips/bgm.wav")],
    )!;
    expect(h.runtime.callVirtual(fromResource, "getContentType", "()Ljava/lang/String;")).toBeTruthy();
    expect(h.runtime.stringAt(h.runtime.callVirtual(fromResource, "getContentType", "()Ljava/lang/String;")!)).toBe("audio/x-wav");
    h.runtime.callVirtual(fromResource, "start", "()V");
    expect(calls).toContain("playPcm");

    // 通过共享虚拟盘写文件，再用 file:// 定位器创建播放器。
    const runtime = h.runtime;
    const path = "/music/test.mid";
    const midi = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 0, 0, 0]);
    void runtime;
    // 直接写入共享虚拟盘（后续 JSR-75 FileConnection 也操作同一份存储）。
    writeVirtualFile(runtime, path, midi);
    const fromFile = h.interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("file:///music/test.mid")],
    )!;
    expect(runtime.stringAt(runtime.callVirtual(fromFile, "getContentType", "()Ljava/lang/String;")!)).toBe("audio/midi");

    expect(
      classOf(runtime, () =>
        h.interpreter.invokeStatic(
          "javax/microedition/media/Manager",
          "createPlayer",
          "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
          [runtime.internString("resource://missing.wav")],
        ),
      ),
    ).toBe("java/io/IOException");
    expect(
      classOf(runtime, () =>
        h.interpreter.invokeStatic(
          "javax/microedition/media/Manager",
          "createPlayer",
          "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
          [runtime.internString("file:///missing.wav")],
        ),
      ),
    ).toBe("java/io/IOException");
  });

  it("TONE_DEVICE_LOCATOR 与 VideoControl / RecordControl 形状可操作", () => {
    const { output } = recordingOutput();
    const h = harness(output);
    const tone = h.interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [h.runtime.internString("device://tone")],
    )!;
    expect(h.runtime.stringAt(h.runtime.callVirtual(tone, "getContentType", "()Ljava/lang/String;")!)).toBe("audio/x-tone-seq");

    const player = h.createPlayer("audio/x-wav");
    const video = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("VideoControl")],
    )!;
    expect(video).not.toBe(0);
    expect(h.runtime.callVirtual(video, "initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;", [1, 0])).toBe(0);
    h.runtime.callVirtual(video, "setDisplayLocation", "(II)V", [12, 14]);
    h.runtime.callVirtual(video, "setDisplaySize", "(II)V", [176, 144]);
    h.runtime.callVirtual(video, "setDisplayFullScreen", "(Z)V", [1]);
    expect(h.runtime.callVirtual(video, "getDisplayX", "()I")).toBe(12);
    expect(h.runtime.callVirtual(video, "getDisplayY", "()I")).toBe(14);
    expect(h.runtime.callVirtual(video, "getDisplayWidth", "()I")).toBe(176);
    expect(h.runtime.callVirtual(video, "getDisplayHeight", "()I")).toBe(144);
    expect(classOf(h.runtime, () => h.runtime.callVirtual(video, "initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;", [2, 0]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(classOf(h.runtime, () => h.runtime.callVirtual(video, "getSnapshot", "(Ljava/lang/String;)[B", [h.runtime.internString("gif")]))).toBe(
      "javax/microedition/media/MediaException",
    );

    const record = h.runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [h.runtime.internString("RecordControl")],
    )!;
    expect(record).not.toBe(0);
    expect(h.runtime.callVirtual(record, "setRecordSizeLimit", "(I)I", [4096])).toBe(0);
    expect(h.runtime.callVirtual(record, "setRecordSizeLimit", "(I)I", [8192])).toBe(4096);
    h.runtime.callVirtual(record, "setRecordLocation", "(Ljava/lang/String;)V", [h.runtime.internString("file:///out.wav")]);
    h.runtime.callVirtual(record, "startRecord", "()V");
    h.runtime.callVirtual(record, "stopRecord", "()V");
    h.runtime.callVirtual(record, "commit", "()V");
    h.runtime.callVirtual(record, "reset", "()V");
    expect(h.runtime.stringAt(h.runtime.callVirtual(record, "getContentType", "()Ljava/lang/String;")!)).toBe("audio/x-wav");
  });
});
