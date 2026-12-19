import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MidiSong } from "@gausszhou/j2me";
import {
  AUDIO_STYLES,
  type AudioBufferLike,
  type AudioBufferSourceLike,
  type AudioContextLike,
  BrowserAudio,
  type GainLike,
  type OscillatorLike,
} from "../src/emulator/audio.ts";

/**
 * 音频连续性的回归测试。
 *
 * 用假的 AudioContext 记录所有节点操作，判据只有一条：
 * **音乐与音效是两条独立声道，互相不打断。**
 * 之前合成一条，结果每播一次音效就把 BGM 掐断，听感是「声音一顿一顿的」。
 */
class FakeSource implements AudioBufferSourceLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  started = false;
  stopped = false;

  connect(): void {}
  disconnect(): void {}
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeOscillator implements OscillatorLike {
  type = "sine";
  readonly frequency = { value: 0 };
  startedAt = 0;
  stoppedAt = Number.POSITIVE_INFINITY;
  connected: unknown[] = [];
  stopCalls = 0;

  connect(target: unknown): void {
    this.connected.push(target);
  }
  disconnect(): void {}
  start(when: number): void {
    this.startedAt = when;
  }
  stop(when: number): void {
    this.stoppedAt = when;
    this.stopCalls += 1;
  }
}

class FakeGain implements GainLike {
  readonly gain = {
    value: 0,
    setValueAtTime: (value: number) => {
      this.gain.value = value;
    },
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  };
  connect(): void {}
  disconnect(): void {}
}

class FakeContext implements AudioContextLike {
  currentTime = 0;
  state = "running";
  readonly destination = {};
  readonly sources: FakeSource[] = [];
  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  readonly buffers: Array<{ length: number; sampleRate: number; data: Float32Array }> = [];

  suspendCalls = 0;
  resumeCalls = 0;
  resume(): void {
    this.resumeCalls += 1;
    this.state = "running";
  }
  suspend(): void {
    this.suspendCalls += 1;
    this.state = "suspended";
  }
  createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    const data = new Float32Array(length);
    this.buffers.push({ length, sampleRate, data });
    return { getChannelData: () => data };
  }
  createBufferSource(): AudioBufferSourceLike {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  createOscillator(): OscillatorLike {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createGain(): GainLike {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
}

const song = (noteCount: number, durationMs: number): MidiSong =>
  ({
    notes: Array.from({ length: noteCount }, (_, index) => ({
      pitch: 60 + index,
      channel: 0,
      velocity: 100,
      // 故意把最后一个音符排在很靠后的位置：旧实现的「未来 2 秒窗口」会把它丢掉
      at: index === noteCount - 1 ? durationMs - 100 : index * 100,
      duration: 90,
    })),
    duration: durationMs,
    channelVolume: [100],
  }) as unknown as MidiSong;

describe("BrowserAudio 的声道隔离", () => {
  let context: FakeContext;
  let audio: BrowserAudio;

  beforeEach(() => {
    context = new FakeContext();
    audio = new BrowserAudio(() => context);
    vi.useFakeTimers();
  });

  it("音效不会打断正在播放的音乐", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    const music = context.sources[0]!;
    expect(music.started).toBe(true);

    audio.playTone(new Uint8Array([2, 0x14, 0x40, 0x15, 0x00, 0x50, 0x01]));
    // 旧实现这里会 stop() 掉音乐 source
    expect(music.stopped).toBe(false);
  });

  it("开始播放音乐会替换旧的音乐，但不影响音效", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    const first = context.sources[0]!;
    audio.playTone(new Uint8Array([2, 0x14, 0x40, 0x15, 0x00, 0x50, 0x01]));
    const sfxCount = context.oscillators.length;
    expect(sfxCount).toBeGreaterThan(0);

    audio.playPcm(new Float32Array(100), 8000, true);
    expect(first.stopped).toBe(true);
    // 音效节点没有被牵连停止
    for (const oscillator of context.oscillators) expect(oscillator.stopCalls).toBeLessThanOrEqual(1);
  });

  it("stopMusic 只停音乐，stopTone 只停音效", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    const music = context.sources[0]!;
    audio.playTone(new Uint8Array([2, 0x14, 0x40, 0x15, 0x00, 0x50, 0x01]));
    const sfx = context.oscillators[0]!;

    audio.stopTone();
    expect(sfx.stopCalls).toBeGreaterThan(0);
    expect(music.stopped).toBe(false);

    audio.playPcm(new Float32Array(100), 8000, true);
    const second = context.sources[1]!;
    audio.stopMusic();
    expect(second.stopped).toBe(true);
  });

  it("stop() 两条声道一起停", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    audio.playTone(new Uint8Array([2, 0x14, 0x40, 0x15, 0x00, 0x50, 0x01]));
    const music = context.sources[0]!;
    const sfx = context.oscillators[0]!;
    audio.stop();
    expect(music.stopped).toBe(true);
    expect(sfx.stopCalls).toBeGreaterThan(0);
  });

  it("playBeep 走音效声道，用给定频率发声且不停音乐", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    const music = context.sources[0]!;
    audio.playBeep(880, 50, 80);
    expect(context.oscillators.length).toBe(1);
    expect(context.oscillators[0]!.frequency.value).toBe(880);
    expect(music.stopped).toBe(false);
    // 时长为 0 或频率非正时不应该发声
    audio.playBeep(0, 50, 80);
    audio.playBeep(880, 0, 80);
    expect(context.oscillators.length).toBe(1);
  });

  it("循环 MIDI 每一轮的音符都排上，靠后的音符不会被窗口丢掉", () => {
    const tune = song(6, 4000);
    audio.playMidi(tune, true);
    expect(context.oscillators.length).toBe(6);

    // 走一整轮，触发下一轮的排布
    vi.advanceTimersByTime(4000);
    expect(context.oscillators.length).toBe(12);
  });

  it("stopMusic 会清掉循环 MIDI 的定时器，之后不再排新音符", () => {
    audio.playMidi(song(2, 1000), true);
    const scheduled = context.oscillators.length;
    audio.stopMusic();
    vi.advanceTimersByTime(5000);
    expect(context.oscillators.length).toBe(scheduled);
  });
});

describe("BrowserAudio 的主音量与静音", () => {
  it("主增益随音量档位变化，0% 即静音", () => {
    const context = new FakeContext();
    const audio = new BrowserAudio(() => context, "8bit", 100);
    audio.playBeep(440, 80, 100);
    // 先创建音效自己的包络 Gain，再创建汇入 destination 的主增益节点。
    const master = context.gains.at(-1)!;
    expect(master.gain.value).toBe(1);

    audio.setVolume(40);
    expect(audio.volume).toBe(40);
    expect(master.gain.value).toBeCloseTo(0.4, 5);

    audio.setVolume(0);
    expect(master.gain.value).toBe(0);

    audio.setVolume(100);
    expect(audio.volume).toBe(100);
    expect(master.gain.value).toBe(1);
  });
});

describe("BrowserAudio 的音频风格", () => {
  let context: FakeContext;
  let audio: BrowserAudio;

  beforeEach(() => {
    context = new FakeContext();
    // 默认产品风格是 8Bit；这一组测试验证各风格之间的相对行为，从 modern 开始。
    audio = new BrowserAudio(() => context, "modern");
    vi.useFakeTimers();
  });

  it("音频风格列表包含现代、复古、8Bit、NES 与 GBA", () => {
    expect(AUDIO_STYLES.map((item) => item.id)).toEqual([
      "modern",
      "retro",
      "8bit",
      "nes",
      "gba",
    ]);
    expect(AUDIO_STYLES.slice(-2).map((item) => item.label)).toEqual(["NES", "GBA"]);
  });

  it("NES 风格：三角低音、方波中音、锯齿高音，PCM 降到 11.025kHz / 4bit", () => {
    audio.setStyle("nes");
    expect(audio.audioStyle).toBe("nes");
    const tune = {
      notes: [
        { at: 0, duration: 100, pitch: 36, velocity: 100, program: 0, channel: 0 },
        { at: 100, duration: 100, pitch: 60, velocity: 100, program: 0, channel: 0 },
        { at: 200, duration: 100, pitch: 84, velocity: 100, program: 0, channel: 0 },
      ],
      duration: 300,
      channelVolume: [100],
    } as unknown as MidiSong;
    audio.playMidi(tune, false);
    expect(context.oscillators.map((oscillator) => oscillator.type)).toEqual([
      "triangle",
      "square",
      "sawtooth",
    ]);
    audio.playBeep(440, 100, 80);
    expect(context.oscillators[3]!.type).toBe("square");

    const samples = new Float32Array(4416);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 7) * 0.9;
    audio.playPcm(samples, 44100, false);
    const buffer = context.buffers[0]!;
    expect(buffer.sampleRate).toBe(11025);
    expect(buffer.length).toBe(1104);
    for (const value of buffer.data) {
      expect(Math.abs(value * 15 - Math.round(value * 15))).toBeLessThan(1e-5);
    }
  });

  it("GBA 风格：常规方波、高 program 三角波，PCM 降到 32kHz / 8bit", () => {
    audio.setStyle("gba");
    expect(audio.audioStyle).toBe("gba");
    const tune = {
      notes: [
        { at: 0, duration: 100, pitch: 60, velocity: 100, program: 0, channel: 0 },
        { at: 100, duration: 100, pitch: 60, velocity: 100, program: 64, channel: 0 },
      ],
      duration: 200,
      channelVolume: [100],
    } as unknown as MidiSong;
    audio.playMidi(tune, false);
    expect(context.oscillators.map((oscillator) => oscillator.type)).toEqual([
      "square",
      "triangle",
    ]);
    audio.playBeep(440, 100, 80);
    expect(context.oscillators[2]!.type).toBe("triangle");

    const samples = new Float32Array(6554);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 9) * 0.9;
    audio.playPcm(samples, 65536, false);
    const buffer = context.buffers[0]!;
    expect(buffer.sampleRate).toBe(32768);
    expect(buffer.length).toBe(3277);
    for (const value of buffer.data) {
      expect(Math.abs(value * 127 - Math.round(value * 127))).toBeLessThan(1e-5);
    }
  });

  it("复古风格：MIDI 低音三角波、中高音方波", () => {
    audio.setStyle("retro");
    expect(audio.audioStyle).toBe("retro");
    const tune = {
      notes: [
        { at: 0, duration: 100, pitch: 36, velocity: 100, program: 0, channel: 0 },
        { at: 100, duration: 100, pitch: 60, velocity: 100, program: 0, channel: 0 },
        { at: 200, duration: 100, pitch: 84, velocity: 100, program: 0, channel: 0 },
      ],
      duration: 300,
      channelVolume: [100],
    } as unknown as MidiSong;
    audio.playMidi(tune, false);
    expect(context.oscillators.map((oscillator) => oscillator.type)).toEqual([
      "triangle",
      "square",
      "square",
    ]);
    // 复古风格音效走三角波，与现代的方波不同
    audio.playBeep(440, 100, 80);
    expect(context.oscillators[3]!.type).toBe("triangle");
  });

  it("8Bit 风格：MIDI 全部方波，PCM 降到 11.025kHz 并量化到 4bit", () => {
    audio.setStyle("8bit");
    const tune = song(3, 600);
    audio.playMidi(tune, false);
    expect(context.oscillators.every((oscillator) => oscillator.type === "square")).toBe(true);

    // 4416 个样本 @44.1kHz → 1104 个样本 @11.025kHz
    const samples = new Float32Array(4416);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 7) * 0.9;
    audio.playPcm(samples, 44100, false);
    const buffer = context.buffers[0]!;
    expect(buffer.sampleRate).toBe(11025);
    expect(buffer.length).toBe(1104);
    // 4bit 有符号量化：所有采样点都应落在 k/7 上
    for (const value of buffer.data) {
      expect(Math.abs(value * 7 - Math.round(value * 7))).toBeLessThan(1e-5);
    }
    const distinct = new Set(buffer.data).size;
    expect(distinct).toBeLessThanOrEqual(15);
  });

  it("复古风格：PCM 降到 22.05kHz / 8bit 并做平滑", () => {
    audio.setStyle("retro");
    const samples = new Float32Array(8820);
    for (let i = 0; i < samples.length; i += 1) samples[i] = (i % 2 === 0 ? 1 : -1) * 0.9;
    audio.playPcm(samples, 44100, false);
    const buffer = context.buffers[0]!;
    expect(buffer.sampleRate).toBe(22050);
    expect(buffer.length).toBe(4410);
    for (const value of buffer.data) {
      expect(Math.abs(value * 127 - Math.round(value * 127))).toBeLessThan(1e-5);
    }
  });

  it("现代风格保持原始 PCM 采样率与幅值", () => {
    const samples = new Float32Array([0.1234, -0.5678, 0.9]);
    audio.playPcm(samples, 44100, false);
    const buffer = context.buffers[0]!;
    expect(buffer.sampleRate).toBe(44100);
    expect(buffer.length).toBe(3);
    expect(Array.from(buffer.data)).toEqual(Array.from(samples));
  });

  it("切换风格会立即重播当前 PCM，而不是等下一首", () => {
    const samples = new Float32Array(4416);
    samples.fill(0)
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 7) * 0.9;
    audio.playPcm(samples, 44100, true);
    const first = context.sources[0]!;
    expect(context.buffers[0]!.sampleRate).toBe(44100);

    audio.setStyle("8bit");
    expect(first.stopped).toBe(true);
    expect(context.sources.length).toBe(2);
    expect(context.buffers[1]!.sampleRate).toBe(11025);
    expect(context.sources[1]!.loop).toBe(true);
  });

  it("切换风格会立即重排当前 MIDI，并停掉旧音效", () => {
    audio.playMidi(song(2, 1000), true);
    const firstNote = context.oscillators[0]!;
    audio.playBeep(440, 100, 80);
    const sfx = context.oscillators[2]!;

    audio.setStyle("8bit");
    expect(firstNote.stopCalls).toBeGreaterThan(0);
    expect(sfx.stopCalls).toBeGreaterThan(0);
    // 旧的两个 MIDI 音符 + 新排的两个 = 4 个节点；新节点都应是方波。
    expect(context.oscillators.length).toBe(5);
    expect(context.oscillators.slice(3).every((oscillator) => oscillator.type === "square")).toBe(true);
  });

  it("风格不变时不重复起播", () => {
    audio.playPcm(new Float32Array(100), 8000, true);
    audio.setStyle("modern");
    expect(context.sources.length).toBe(1);
  });
});


describe("BrowserAudio 前后台挂起", () => {
  it("suspend/resume 冻结并恢复上下文，保留当前音乐", () => {
    const context = new FakeContext();
    const audio = new BrowserAudio(() => context);
    audio.playPcm(new Float32Array(100), 8000, true);
    const music = context.sources[0]!;

    audio.suspend();
    expect(context.state).toBe("suspended");
    expect(context.suspendCalls).toBe(1);
    expect(music.stopped).toBe(false);

    audio.resume();
    expect(context.state).toBe("running");
    expect(context.resumeCalls).toBe(1);
    expect(music.started).toBe(true);
    expect(music.stopped).toBe(false);
    audio.stop();
  });
});

describe("BrowserAudio 的编码音频解码（MP3/AAC/Ogg 等）", () => {
  it("playEncoded 走 decodeAudioData，支持循环，并声明常见类型", async () => {
    const context = new FakeContext();
    const decodedBuffer = { getChannelData: () => new Float32Array(4) };
    const decode = vi.fn(async (_data: ArrayBuffer) => decodedBuffer);
    (context as unknown as { decodeAudioData: typeof decode }).decodeAudioData = decode;
    const audio = new BrowserAudio(() => context);
    expect(audio.supportsContentType("audio/mpeg")).toBe(true);
    expect(audio.supportsContentType("audio/aac")).toBe(true);
    expect(audio.supportsContentType("text/plain")).toBe(false);

    audio.playEncoded(new Uint8Array([1, 2, 3, 4]), "audio/mpeg", true);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(decode.mock.calls[0]![0])).toEqual(new Uint8Array([1, 2, 3, 4]));
    await Promise.resolve();
    await Promise.resolve();
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0]!.loop).toBe(true);
    expect(context.sources[0]!.started).toBe(true);
    expect(context.sources[0]!.buffer).toBe(decodedBuffer);
  });

  it("异步解码完成前换了曲目，旧结果被拦截不播放", async () => {
    const context = new FakeContext();
    let resolveDecode: ((buffer: AudioBufferLike) => void) | undefined;
    const decode = vi.fn(
      () =>
        new Promise<AudioBufferLike>((resolve) => {
          resolveDecode = resolve;
        }),
    );
    (context as unknown as { decodeAudioData: typeof decode }).decodeAudioData = decode;
    const audio = new BrowserAudio(() => context);
    audio.playEncoded(new Uint8Array([1, 2]), "audio/mpeg", false);
    // 未等解码完成就切到 PCM 音乐。
    audio.playPcm(new Float32Array(10), 8000, true);
    resolveDecode!({ getChannelData: () => new Float32Array(2) });
    await Promise.resolve();
    await Promise.resolve();
    // 只应该有 PCM 那一个 source，旧 MP3 解码结果不能覆盖。
    expect(context.sources).toHaveLength(1);
    expect(audio.audioStyle).toBe("8bit");
  });

  it("缺少 decodeAudioData 时静默降级并给出警告", () => {
    const context = new FakeContext();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const audio = new BrowserAudio(() => context);
    expect(() => audio.playEncoded(new Uint8Array([1]), "audio/mpeg", false)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("BrowserAudio 的 MIDI 音色选择", () => {
  it("现代风格按 GM program 族选择不同的近似波形", () => {
    const context = new FakeContext();
    const audio = new BrowserAudio(() => context, "modern");
    const tune = {
      notes: [
        { at: 0, duration: 100, pitch: 60, velocity: 100, program: 0, channel: 0 },
        { at: 100, duration: 100, pitch: 60, velocity: 100, program: 64, channel: 0 },
      ],
      duration: 200,
      channelVolume: [100],
    } as unknown as MidiSong;
    audio.playMidi(tune, false);
    // program 0 = Piano 族（triangle），program 64 = Reed 族（sawtooth）。
    expect(context.oscillators.map((oscillator) => oscillator.type)).toEqual([
      "triangle",
      "sawtooth",
    ]);
  });
});
