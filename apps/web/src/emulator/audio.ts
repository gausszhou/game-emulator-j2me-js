import { decodeTtl, type AudioOutput } from "@gausszhou/midp";

/** 浏览器端音频输出：首次播放时才创建 AudioContext（受自动播放策略限制）。 */
export class BrowserAudio implements AudioOutput {
  private context: AudioContext | undefined;
  private source: AudioBufferSourceNode | undefined;
  private readonly tones: OscillatorNode[] = [];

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

  stop(): void {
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
