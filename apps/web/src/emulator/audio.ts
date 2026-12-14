import { decodeTtl, type AudioOutput, type MidiSong } from "@gausszhou/j2me-midp";

/** 浏览器端音频输出：首次播放时才创建 AudioContext（受自动播放策略限制）。 */
export class BrowserAudio implements AudioOutput {
  private context: AudioContext | undefined;
  private source: AudioBufferSourceNode | undefined;
  private readonly tones: OscillatorNode[] = [];
  /** MIDI 调度：定时器 + 已排的音符节点，stop() 时全部清掉。 */
  private midiTimer: number | undefined;
  private readonly midiNodes: OscillatorNode[] = [];

  private ensure(): AudioContext {
    this.context ??= new AudioContext();
    if (this.context.state === "suspended") void this.context.resume();
    return this.context;
  }

  playPcm(samples: Float32Array, sampleRate: number, loop: boolean): void {
    this.stop();
    const context = this.ensure();
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(context.destination);
    source.start();
    this.source = source;
  }

  playTone(sequence: Uint8Array): void {
    this.stop();
    const events = decodeTtl(sequence);
    if (events.length === 0) return;
    const context = this.ensure();
    let at = context.currentTime;
    for (const event of events) {
      const duration = event.durationMs / 1000;
      if (event.frequency > 0) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "square";
        oscillator.frequency.value = event.frequency;
        gain.gain.value = (Math.max(0, Math.min(100, event.volume)) / 100) * 0.15;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + duration);
        this.tones.push(oscillator);
      }
      at += duration;
    }
  }

  /**
   * 播放 MIDI。J2ME 的 BGM 基本都是 MIDI，这里用 WebAudio 调度。
   *
   * 音色用简化的 GM 分组（低音方波、中音三角、高音锯齿），不做 SoundFont——
   * 目标是「能听到旋律」，而不是还原设备音源。
   */
  playMidi(song: MidiSong, loop: boolean): void {
    this.stop();
    if (song.notes.length === 0) return;
    const context = this.ensure();
    const startAt = context.currentTime + 0.08;
    const seconds = Math.max(0.1, song.duration / 1000);

    const schedule = (offset: number): void => {
      for (const note of song.notes) {
        const begin = startAt + offset + note.at / 1000;
        // 只排未来 2 秒内的音符，避免一次性创建上千个节点。
        if (begin > context.currentTime + 2) continue;
        if (begin + note.duration / 1000 < context.currentTime) continue;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        // 简易配器：低音区方波、中音三角、高音锯齿。
        oscillator.type = note.pitch < 48 ? "square" : note.pitch < 72 ? "triangle" : "sawtooth";
        oscillator.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
        const channelVolume = (song.channelVolume[note.channel] ?? 100) / 127;
        const peak = Math.max(0.01, (note.velocity / 127) * 0.12 * channelVolume);
        const end = begin + Math.max(0.02, note.duration / 1000);
        gain.gain.setValueAtTime(0, begin);
        gain.gain.linearRampToValueAtTime(peak, begin + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(begin);
        oscillator.stop(end + 0.02);
        this.midiNodes.push(oscillator);
      }
    };

    schedule(0);
    if (!loop) {
      // 非循环：排完即可，节点自然结束。
      return;
    }
    // 循环：按整首长度重复排，每轮只排未来窗口内的音符。
    let round = 1;
    this.midiTimer = window.setInterval(() => {
      schedule(round * seconds);
      round += 1;
      // 清掉已经播完的节点引用，防止无限增长。
      while (this.midiNodes.length > 512) this.midiNodes.shift()?.disconnect();
    }, Math.max(500, seconds * 1000 - 2000));
  }

  stop(): void {
    if (this.midiTimer !== undefined) {
      window.clearInterval(this.midiTimer);
      this.midiTimer = undefined;
    }
    for (const node of this.midiNodes.splice(0)) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // 已结束的节点忽略
      }
    }
    for (const oscillator of this.tones.splice(0)) {
      try {
        oscillator.stop();
      } catch {
        // 已停止的振荡器忽略
      }
    }
    try {
      this.source?.stop();
    } catch {
      // 已停止的 source 会抛 InvalidStateError，忽略
    }
    this.source = undefined;
  }
}
