import { decodeTtl, type AudioOutput, type MidiSong } from "@gausszhou/j2me";

/** 只用到 WebAudio 的一小部分；抽成结构类型，测试可以塞假实现。 */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void> | void;
  suspend?(): Promise<void> | void;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceLike;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  /** 浏览器原生解码 MP3/AAC/Ogg 等编码音频；旧环境可能没有。 */
  decodeAudioData?(audioData: ArrayBuffer): Promise<AudioBufferLike>;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  connect(target: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
  disconnect(): void;
}

export interface OscillatorLike {
  type: string;
  readonly frequency: { value: number };
  connect(target: unknown): void;
  start(when: number): void;
  stop(when: number): void;
  disconnect(): void;
}

export interface GainLike {
  readonly gain: {
    value: number;
    setValueAtTime(value: number, when: number): void;
    linearRampToValueAtTime(value: number, when: number): void;
    exponentialRampToValueAtTime(value: number, when: number): void;
  };
  connect(target: unknown): void;
  disconnect(): void;
}

/** 同时存在的音效上限：超过就丢掉最老的，避免连续 `playTone` 把节点堆爆。 */
const MAX_SFX = 12;

/** 音频风格：现代、复古、8Bit、NES、GBA。 */
export type AudioStyle = "modern" | "retro" | "8bit" | "nes" | "gba";

/** UI 与持久化共用的风格列表。 */
export const AUDIO_STYLES: ReadonlyArray<{ id: AudioStyle; label: string }> = [
  { id: "modern", label: "现代" },
  { id: "retro", label: "复古" },
  { id: "8bit", label: "8Bit" },
  { id: "nes", label: "NES" },
  { id: "gba", label: "GBA" },
];

const AUDIO_STYLE_KEY = "j2me:audio-style";
const MASTER_VOLUME_KEY = "j2me:volume";

/** 从 localStorage 读取主音量（0–100）；缺失或非法值回落到 100。 */
export function loadVolume(): number {
  try {
    const raw = globalThis.localStorage?.getItem(MASTER_VOLUME_KEY);
    if (raw === null || raw === undefined) return 100;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 100;
  } catch {
    return 100;
  }
}

/** 写入 localStorage；隐私模式或测试环境静默忽略。 */
export function saveVolume(volume: number): void {
  try {
    globalThis.localStorage?.setItem(MASTER_VOLUME_KEY, String(Math.max(0, Math.min(100, Math.round(volume)))));
  } catch {
    // 没有可用的 localStorage
  }
}

/** 从 localStorage 读取用户选择的音频风格；不可用或非法时回退到 8Bit。 */
export function loadAudioStyle(): AudioStyle {
  try {
    const raw = globalThis.localStorage?.getItem(AUDIO_STYLE_KEY);
    return AUDIO_STYLES.some((item) => item.id === raw) ? (raw as AudioStyle) : "8bit";
  } catch {
    return "8bit";
  }
}

/** 写入 localStorage；存储不可用时静默忽略（风格仍在本次会话内生效）。 */
export function saveAudioStyle(style: AudioStyle): void {
  try {
    globalThis.localStorage?.setItem(AUDIO_STYLE_KEY, style);
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}

interface PcmTrack {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly loop: boolean;
}

interface MidiTrack {
  readonly song: MidiSong;
  readonly loop: boolean;
}

interface EncodedTrack {
  readonly data: Uint8Array;
  readonly contentType: string;
  readonly loop: boolean;
}

interface AudioStyleProfile {
  /** MIDI 音符按音高与 GM 音色（program）选择振荡器波形。 */
  midiWave(pitch: number, program: number): string;
  /** MIDI 起音时长（秒）。 */
  midiAttack: number;
  /** MIDI 峰值缩放。 */
  midiPeak: number;
  /** MIDI 包络是否用线性衰减（false 为指数衰减）。 */
  midiLinearDecay: boolean;
  /** 音效波形。 */
  sfxWave: string;
  /** 音效峰值缩放。 */
  sfxPeak: number;
  /** 音效是否在时长内线性衰减到 0。 */
  sfxDecay: boolean;
  /** PCM 重采样上限（Hz）；undefined 表示保持原采样率。 */
  pcmRateCap?: number;
  /** PCM 量化级：取整到 `[-levels, levels]`；undefined 表示不做位深压缩。 */
  pcmLevels?: number;
  /** 重采样时是否用最近邻（芯片音乐保留更多锯齿感）。 */
  pcmNearest?: boolean;
  /** 是否做三点平滑，模拟老式扬声器的低通滚降。 */
  pcmSmooth?: boolean;
}

/**
 * 五套声音风格。
 *
 * - 现代：保留宽频 PCM 与原有的方波/三角波/锯齿波配器；
 * - 复古：模拟 2000 年代功能机的单声道合弦，三角波低音 + 方波中高音，
 *   PCM 降到 22.05kHz / 12bit；
 * - 8Bit：芯片音乐，全部方波 + 线性衰减包络，PCM 降到 11.025kHz / 4bit。
 * - NES：2A03 式配器，三角波低音 + 方波中音 + 锯齿波高音，线性衰减包络，
 *   PCM 降到 11.025kHz / 4bit；
 * - GBA：方波/三角波混合配器与 8bit PCM，PCM 降到 32kHz / 8bit。
 */
/** 现代风格的 GM 音色族 → 振荡器近似；让 program change 听得出变化。 */
function modernMidiWave(pitch: number, program: number): string {
  const family = Math.floor((program & 0x7f) / 8);
  switch (family) {
    case 0: // piano
      return "triangle";
    case 1: // chromatic percussion
    case 9: // pipe
      return "sine";
    case 2: // organ
    case 4: // bass
    case 7: // brass
    case 10: // synth lead
    case 14: // percussive
      return "square";
    case 3: // guitar
    case 6: // ensemble
    case 8: // reed
    case 12: // synth effects
      return "sawtooth";
    case 5: // strings
    case 11: // synth pad
    case 13: // ethnic
      return "triangle";
    default:
      return pitch < 48 ? "square" : pitch < 72 ? "triangle" : "sawtooth";
  }
}

const STYLE_PROFILES: Record<AudioStyle, AudioStyleProfile> = {
  modern: {
    midiWave: modernMidiWave,
    midiAttack: 0.01,
    midiPeak: 0.12,
    midiLinearDecay: false,
    sfxWave: "square",
    sfxPeak: 0.15,
    sfxDecay: false,
  },
  retro: {
    midiWave: (pitch, _program) => (pitch < 48 ? "triangle" : "square"),
    midiAttack: 0.005,
    midiPeak: 0.1,
    midiLinearDecay: false,
    sfxWave: "triangle",
    sfxPeak: 0.12,
    sfxDecay: false,
    pcmRateCap: 22050,
    pcmLevels: 127,
    pcmSmooth: true,
  },
  "8bit": {
    midiWave: (_pitch, _program) => "square",
    midiAttack: 0.002,
    midiPeak: 0.09,
    midiLinearDecay: true,
    sfxWave: "square",
    sfxPeak: 0.13,
    sfxDecay: true,
    pcmRateCap: 11025,
    pcmLevels: 7,
    pcmNearest: true,
  },
  nes: {
    midiWave: (pitch, _program) => (pitch < 48 ? "triangle" : pitch < 72 ? "square" : "sawtooth"),
    midiAttack: 0.002,
    midiPeak: 0.1,
    midiLinearDecay: true,
    sfxWave: "square",
    sfxPeak: 0.14,
    sfxDecay: true,
    pcmRateCap: 11025,
    pcmLevels: 15,
    pcmNearest: true,
  },
  gba: {
    midiWave: (pitch, program) =>
      program >= 64 ? "triangle" : pitch < 48 ? "triangle" : "square",
    midiAttack: 0.003,
    midiPeak: 0.11,
    midiLinearDecay: false,
    sfxWave: "triangle",
    sfxPeak: 0.11,
    sfxDecay: false,
    pcmRateCap: 32768,
    pcmLevels: 127,
    pcmNearest: true,
  },
};

export interface TransformedPcm {
  samples: Float32Array;
  sampleRate: number;
}

/** 按音频风格处理 PCM：重采样 + 量化。导出供单测验证风格差异。 */
export function transformPcm(
  samples: Float32Array,
  sampleRate: number,
  style: AudioStyle,
): TransformedPcm {
  const profile = STYLE_PROFILES[style];
  let output = samples;
  let rate = sampleRate;
  if (profile.pcmRateCap !== undefined && sampleRate > profile.pcmRateCap) {
    const targetRate = profile.pcmRateCap;
    const ratio = sampleRate / targetRate;
    const length = Math.max(1, Math.floor(samples.length / ratio));
    const resampled = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const position = i * ratio;
      if (profile.pcmNearest) {
        resampled[i] = samples[Math.min(samples.length - 1, Math.round(position))] ?? 0;
      } else {
        const left = Math.floor(position);
        const right = Math.min(samples.length - 1, left + 1);
        const fraction = position - left;
        resampled[i] = (samples[left] ?? 0) * (1 - fraction) + (samples[right] ?? 0) * fraction;
      }
    }
    output = resampled;
    rate = targetRate;
  }
  if (profile.pcmSmooth && output.length > 2) {
    const smoothed = new Float32Array(output.length);
    for (let i = 0; i < output.length; i += 1) {
      const previous = output[Math.max(0, i - 1)] ?? 0;
      const current = output[i] ?? 0;
      const next = output[Math.min(output.length - 1, i + 1)] ?? 0;
      smoothed[i] = previous * 0.25 + current * 0.5 + next * 0.25;
    }
    output = smoothed;
  }
  if (profile.pcmLevels !== undefined) {
    const levels = profile.pcmLevels;
    const quantized = new Float32Array(output.length);
    for (let i = 0; i < output.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, output[i] ?? 0));
      quantized[i] = Math.round(clamped * levels) / levels;
    }
    output = quantized;
  }
  return { samples: output, sampleRate: rate };
}

/**
 * 浏览器端音频输出。
 *
 * **两条独立声道**：
 * - 音乐声道（PCM / MIDI）：同一时刻只放一首，新的会替换旧的；
 * - 音效声道（tone sequence / `Manager.playTone`）：可以与音乐叠加。
 *
 * 这两条必须分开。合成一条的话，游戏每按一次键、每打一次怪，
 * 音效的播放/停止都会把 BGM 掐断——听起来就是「声音一顿一顿的」。
 */
export class BrowserAudio implements AudioOutput {
  private context: AudioContextLike | undefined;
  private readonly factory: () => AudioContextLike;
  private style: AudioStyle;
  /** 宿主主音量（0–100），作用于音乐与音效两条声道。 */
  private masterVolume: number;
  /** 所有音源共用的主增益节点；延迟到首次 ensure 时创建。 */
  private masterGainNode: GainLike | undefined;
  /** 音乐声道的当前音源（PCM 或离线渲染的 MIDI）。 */
  private music: AudioBufferSourceLike | undefined;
  private midiTimer: ReturnType<typeof setInterval> | undefined;
  /** 是否被后台挂起：挂起期间不恢复上下文，也不继续排布循环 MIDI 的下一轮。 */
  private suspended = false;
  private readonly midiNodes: OscillatorLike[] = [];
  private readonly tones: OscillatorLike[] = [];
  /** 当前正在播放的音频，用于切换风格时按新音色重新起播。 */
  private currentPcm: PcmTrack | undefined;
  private currentMidi: MidiTrack | undefined;
  private currentEncoded: EncodedTrack | undefined;
  /** 异步解码的代数：停止/换曲后，旧解码结果不能再播放。 */
  private musicGeneration = 0;

  constructor(
    factory?: () => AudioContextLike,
    style: AudioStyle = "8bit",
    volume = loadVolume(),
  ) {
    this.factory = factory ?? (() => new AudioContext() as unknown as AudioContextLike);
    this.style = style;
    this.masterVolume = Math.max(0, Math.min(100, Math.round(volume)));
  }

  get audioStyle(): AudioStyle {
    return this.style;
  }

  get volume(): number {
    return this.masterVolume;
  }

  private applyGain(): void {
    if (!this.masterGainNode) return;
    const gain = this.masterVolume / 100;
    this.masterGainNode.gain.value = gain;
    this.masterGainNode.gain.setValueAtTime(gain, this.context?.currentTime ?? 0);
  }

  /** 调整主音量（0 = 静音）；通过主增益节点立即作用于正在播放的音乐与音效。 */
  setVolume(volume: number): void {
    const next = Math.max(0, Math.min(100, Math.round(volume)));
    if (next === this.masterVolume) return;
    this.masterVolume = next;
    this.applyGain();
  }

  /**
   * 切换音频风格。
   *
   * 不能只影响「下一首」：游戏 BGM 往往一放就是几分钟，用户切换后应当立刻听到
   * 变化。因此保留当前正在播放的 PCM/MIDI 源，按新音色重排/重新起播；正在响的
   * 短音效直接停掉，避免两种音色叠在一起。
   */
  setStyle(style: AudioStyle): void {
    if (this.style === style) return;
    this.style = style;
    this.stopTone();
    const pcm = this.currentPcm;
    const midi = this.currentMidi;
    const encoded = this.currentEncoded;
    this.stopMusic();
    if (pcm) {
      this.currentPcm = pcm;
      this.startPcm(pcm);
    } else if (midi) {
      this.currentMidi = midi;
      this.startMidi(midi);
    } else if (encoded) {
      this.currentEncoded = encoded;
      this.startEncoded(encoded);
    }
  }

  private ensure(): AudioContextLike {
    if (!this.context) this.context = this.factory();
    if (!this.suspended && this.context.state === "suspended") void this.context.resume();
    return this.context;
  }

  /** 返回统一的主输出节点，所有音乐与音效都先汇入这里再进 destination。 */
  private output(context: AudioContextLike): unknown {
    if (!this.masterGainNode) {
      const node = context.createGain();
      node.gain.value = this.masterVolume / 100;
      node.connect(context.destination);
      this.masterGainNode = node;
    }
    return this.masterGainNode;
  }

  playPcm(samples: Float32Array, sampleRate: number, loop: boolean): void {
    this.stopMusic();
    this.currentPcm = { samples, sampleRate, loop };
    this.startPcm(this.currentPcm);
  }

  /** 用当前风格把一段 PCM 变成可播放的音源。 */
  private startPcm(track: PcmTrack): void {
    const context = this.ensure();
    const shaped = transformPcm(track.samples, track.sampleRate, this.style);
    const buffer = context.createBuffer(1, shaped.samples.length, shaped.sampleRate);
    buffer.getChannelData(0).set(shaped.samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = track.loop;
    source.connect(this.output(context));
    source.start();
    this.music = source;
  }

  /**
   * 音效：不与音乐互斥，也不打断音乐。
   *
   * tone sequence 的每个音符按累计时长排布，保证音与音之间无缝衔接。
   */
  playTone(sequence: Uint8Array): void {
    const events = decodeTtl(sequence);
    if (events.length === 0) return;
    const context = this.ensure();
    const profile = STYLE_PROFILES[this.style];
    let at = context.currentTime;
    for (const event of events) {
      const duration = Math.max(0.01, event.durationMs / 1000);
      if (event.frequency > 0) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = profile.sfxWave;
        oscillator.frequency.value = event.frequency;
        const peak = (Math.max(0, Math.min(100, event.volume)) / 100) * profile.sfxPeak;
        gain.gain.setValueAtTime(peak, at);
        if (profile.sfxDecay) gain.gain.linearRampToValueAtTime(0, at + duration);
        oscillator.connect(gain);
        gain.connect(this.output(context));
        oscillator.start(at);
        oscillator.stop(at + duration);
        this.tones.push(oscillator);
      }
      at += duration;
    }
    this.trimSfx();
  }

  /**
   * 单音（`Manager.playTone`）：走音效声道，不打断音乐。
   *
   * 旧实现把「频率 + 音量」两个字节当 TTL 序列喂给 `playTone`，
   * 解码器会把它们当命令解析——听起来是杂音或者干脆没声。
   */
  playBeep(frequency: number, durationMs: number, volume: number): void {
    if (!(frequency > 0) || !(durationMs > 0)) return;
    const context = this.ensure();
    const profile = STYLE_PROFILES[this.style];
    const at = context.currentTime;
    const duration = Math.max(0.01, durationMs / 1000);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = profile.sfxWave;
    oscillator.frequency.value = frequency;
    const peak = (Math.max(0, Math.min(100, volume)) / 100) * profile.sfxPeak;
    gain.gain.setValueAtTime(peak, at);
    if (profile.sfxDecay) gain.gain.linearRampToValueAtTime(0, at + duration);
    oscillator.connect(gain);
    gain.connect(this.output(context));
    oscillator.start(at);
    oscillator.stop(at + duration);
    this.tones.push(oscillator);
    this.trimSfx();
  }

  /**
   * 播放宿主可解码的编码音频（MP3/AAC/MP4/Ogg/FLAC/AMR 等）。
   *
   * 核心只识别格式与声道，真正解码交给 WebAudio `decodeAudioData`。
   * 解码是异步的：期间如果换了曲目或 stopMusic，旧的 Promise 结果会被代数拦掉。
   */
  playEncoded(data: Uint8Array, contentType: string, loop: boolean): void {
    this.stopMusic();
    const track: EncodedTrack = {
      data: new Uint8Array(data),
      contentType,
      loop,
    };
    this.currentEncoded = track;
    this.startEncoded(track);
  }

  private startEncoded(track: EncodedTrack): void {
    const context = this.ensure();
    const token = ++this.musicGeneration;
    const decode = context.decodeAudioData;
    if (typeof decode !== "function") {
      console.warn(`[j2me] 当前环境不支持解码 ${track.contentType}`);
      return;
    }
    const copy = new Uint8Array(track.data);
    const promise = decode.call(context, copy.buffer);
    void promise
      .then((buffer) => {
        if (token !== this.musicGeneration || !this.currentEncoded) return;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = track.loop;
        source.connect(this.output(context));
        source.start();
        this.music = source;
      })
      .catch((error: unknown) => {
        if (token !== this.musicGeneration) return;
        console.warn(`[j2me] 编码音频解码失败（${track.contentType}）：`, error);
      });
  }

  /** 宿主能力声明：WebAudio 的 decodeAudioData 覆盖常见音频 MIME。 */
  supportsContentType(contentType: string): boolean {
    const lower = contentType.toLowerCase();
    return (
      lower.startsWith("audio/") ||
      lower === "application/ogg" ||
      lower === "application/octet-stream"
    );
  }

  /**
   * 音乐：MIDI 按「整轮」排布在一条固定时间轴上。
   *
   * 旧实现每轮只排「未来 2 秒内」的音符，窗口外的音符**永远不会再被排到**，
   * 于是循环播放时会随机丢音——听感同样是不连续。现在每轮的所有音符一次排完，
   * 下一轮在上一轮结束前整体排好。
   */
  playMidi(song: MidiSong, loop: boolean): void {
    this.stopMusic();
    if (song.notes.length === 0) return;
    this.currentMidi = { song, loop };
    this.startMidi(this.currentMidi);
  }

  private startMidi(track: MidiTrack): void {
    const context = this.ensure();
    const seconds = Math.max(0.1, track.song.duration / 1000);
    const startAt = context.currentTime + 0.06;
    this.scheduleMidiRound(track.song, startAt, 0);
    if (!track.loop) return;

    let round = 1;
    this.midiTimer = setInterval(
      () => {
        // 挂起时 context.currentTime 不再推进；跳过排布，恢复后按上下文时间轴继续。
        if (this.suspended) return;
        this.scheduleMidiRound(track.song, startAt, round * seconds);
        round += 1;
      },
      Math.max(250, seconds * 1000),
    );
  }

  /** 把一整轮的音符排到 `startAt + offset` 之后的固定时间轴上。 */
  private scheduleMidiRound(song: MidiSong, startAt: number, offset: number): void {
    const context = this.ensure();
    const profile = STYLE_PROFILES[this.style];
    const now = context.currentTime;
    for (const note of song.notes) {
      // 时间轴锚在 startAt 上，所以本轮所有音符都在未来；
      // 定时器偶尔迟到时，把已过去的音符贴到「现在」，宁可晚一点也不要整段丢掉。
      const begin = Math.max(now, startAt + offset + note.at / 1000);
      const end = begin + Math.max(0.02, note.duration / 1000);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = profile.midiWave(note.pitch, note.program ?? 0);
      oscillator.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
      const channelVolume = (song.channelVolume[note.channel] ?? 100) / 127;
      const peak = Math.max(0.01, (note.velocity / 127) * profile.midiPeak * channelVolume);
      gain.gain.setValueAtTime(0, begin);
      gain.gain.linearRampToValueAtTime(peak, begin + profile.midiAttack);
      if (profile.midiLinearDecay) gain.gain.linearRampToValueAtTime(0, end);
      else gain.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.connect(gain);
      gain.connect(this.output(context));
      oscillator.start(begin);
      oscillator.stop(end + 0.02);
      this.midiNodes.push(oscillator);
    }
    this.trimMidi();
  }

  private trimMidi(): void {
    // 节点播完就断开，避免长循环里无限增长。
    while (this.midiNodes.length > 2048) this.midiNodes.shift()?.disconnect();
  }

  private trimSfx(): void {
    while (this.tones.length > MAX_SFX) {
      const oldest = this.tones.shift();
      try {
        oldest?.stop(0);
      } catch {
        // 已结束的振荡器忽略
      }
      oldest?.disconnect();
    }
  }

  /** 只停音乐。 */
  stopMusic(): void {
    this.musicGeneration += 1;
    if (this.midiTimer !== undefined) {
      clearInterval(this.midiTimer);
      this.midiTimer = undefined;
    }
    for (const node of this.midiNodes.splice(0)) {
      try {
        node.stop(0);
      } catch {
        // 已结束的节点忽略
      }
      node.disconnect();
    }
    try {
      this.music?.stop();
    } catch {
      // 已停止的 source 会抛 InvalidStateError，忽略
    }
    this.music?.disconnect();
    this.music = undefined;
    this.currentPcm = undefined;
    this.currentMidi = undefined;
    this.currentEncoded = undefined;
  }

  /** 只停音效。 */
  stopTone(): void {
    for (const oscillator of this.tones.splice(0)) {
      try {
        oscillator.stop(0);
      } catch {
        // 已停止的振荡器忽略
      }
      oscillator.disconnect();
    }
  }

  /** 挂起音频（应用切后台）：冻结 WebAudio 时钟与已排程音符，保留当前音乐/音效状态。 */
  suspend(): void {
    if (this.suspended) return;
    this.suspended = true;
    if (this.context?.state === "running" && this.context.suspend) {
      void this.context.suspend();
    }
  }

  /** 恢复音频（应用切回前台）：从挂起处继续播放。 */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (!this.context) return;
    if (this.context.state === "suspended") void this.context.resume();
  }

  stop(): void {
    this.suspended = false;
    this.stopMusic();
    this.stopTone();
  }
}
