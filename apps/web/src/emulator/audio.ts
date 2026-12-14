import { decodeTtl, type AudioOutput, type MidiSong } from "@gausszhou/j2me-midp";

/** 只用到 WebAudio 的一小部分；抽成结构类型，测试可以塞假实现。 */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void> | void;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceLike;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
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
  /** 音乐声道的当前音源（PCM 或离线渲染的 MIDI）。 */
  private music: AudioBufferSourceLike | undefined;
  private midiTimer: ReturnType<typeof setInterval> | undefined;
  private readonly midiNodes: OscillatorLike[] = [];
  private readonly tones: OscillatorLike[] = [];

  constructor(factory?: () => AudioContextLike) {
    this.factory = factory ?? (() => new AudioContext() as unknown as AudioContextLike);
  }

  private ensure(): AudioContextLike {
    if (!this.context) this.context = this.factory();
    if (this.context.state === "suspended") void this.context.resume();
    return this.context;
  }

  playPcm(samples: Float32Array, sampleRate: number, loop: boolean): void {
    this.stopMusic();
    const context = this.ensure();
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(context.destination);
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
    let at = context.currentTime;
    for (const event of events) {
      const duration = Math.max(0.01, event.durationMs / 1000);
      if (event.frequency > 0) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "square";
        oscillator.frequency.value = event.frequency;
        const peak = (Math.max(0, Math.min(100, event.volume)) / 100) * 0.15;
        gain.gain.setValueAtTime(peak, at);
        oscillator.connect(gain);
        gain.connect(context.destination);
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
    const at = context.currentTime;
    const duration = Math.max(0.01, durationMs / 1000);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = frequency;
    const peak = (Math.max(0, Math.min(100, volume)) / 100) * 0.15;
    gain.gain.setValueAtTime(peak, at);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + duration);
    this.tones.push(oscillator);
    this.trimSfx();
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
    const context = this.ensure();
    const seconds = Math.max(0.1, song.duration / 1000);
    const startAt = context.currentTime + 0.06;
    this.scheduleMidiRound(song, startAt, 0);
    if (!loop) return;

    let round = 1;
    this.midiTimer = setInterval(
      () => {
        this.scheduleMidiRound(song, startAt, round * seconds);
        round += 1;
      },
      Math.max(250, seconds * 1000),
    );
  }

  /** 把一整轮的音符排到 `startAt + offset` 之后的固定时间轴上。 */
  private scheduleMidiRound(song: MidiSong, startAt: number, offset: number): void {
    const context = this.ensure();
    const now = context.currentTime;
    for (const note of song.notes) {
      // 时间轴锚在 startAt 上，所以本轮所有音符都在未来；
      // 定时器偶尔迟到时，把已过去的音符贴到「现在」，宁可晚一点也不要整段丢掉。
      const begin = Math.max(now, startAt + offset + note.at / 1000);
      const end = begin + Math.max(0.02, note.duration / 1000);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      // 简易配器：低音方波、中音三角、高音锯齿。
      oscillator.type = note.pitch < 48 ? "square" : note.pitch < 72 ? "triangle" : "sawtooth";
      oscillator.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
      const channelVolume = (song.channelVolume[note.channel] ?? 100) / 127;
      const peak = Math.max(0.01, (note.velocity / 127) * 0.12 * channelVolume);
      gain.gain.setValueAtTime(0, begin);
      gain.gain.linearRampToValueAtTime(peak, begin + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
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

  stop(): void {
    this.stopMusic();
    this.stopTone();
  }
}
