import type { MidiNote, MidiSong } from "@gausszhou/j2me-pal";

export type { MidiNote, MidiSong };

/**
 * 标准 MIDI 文件（SMF）解析。
 *
 * J2ME 游戏的背景音乐几乎都是 `audio/midi`（.mid），所以这是「游戏有声音」
 * 的关键路径。这里只做解析：把文件拆成「音符事件 + 时间轴」，播放交给宿主
 * （浏览器用 WebAudio 调度，Node 里静音）。
 *
 * 覆盖 format 0 / 1、可变长量、running status、note on/off、program change、
 * control change（音量/声像/延音）、tempo 变化、以及常见的 meta 事件跳过。
 */

export class MidiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MidiError";
  }
}

interface TrackEvent {
  readonly tick: number;
  readonly status: number;
  readonly data1: number;
  readonly data2: number;
}

/** 读大端整数。 */
function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at]! << 8) | bytes[at + 1]!;
}

/** 可变长量：每字节 7 位，最高位表示继续。 */
function readVarLen(bytes: Uint8Array, cursor: { at: number }): number {
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    const byte = bytes[cursor.at++] ?? 0;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

/** 解析一条轨道，产出 (tick, status, data1, data2) 序列。 */
function parseTrack(bytes: Uint8Array, start: number, end: number): TrackEvent[] {
  const events: TrackEvent[] = [];
  const cursor = { at: start };
  let tick = 0;
  let runningStatus = 0;

  while (cursor.at < end) {
    tick += readVarLen(bytes, cursor);
    if (cursor.at >= end) break;
    let status = bytes[cursor.at]!;
    if (status === 0xff) {
      // meta 事件：type + 长度 + 数据，直接跳过。
      cursor.at += 1;
      const type = bytes[cursor.at++] ?? 0;
      const length = readVarLen(bytes, cursor);
      cursor.at += length;
      if (type === 0x2f) break; // End of Track
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      // SysEx：长度 + 数据。
      cursor.at += 1;
      const length = readVarLen(bytes, cursor);
      cursor.at += length;
      continue;
    }
    if ((status & 0x80) === 0) {
      // running status：沿用上一个 status。
      if (runningStatus === 0) throw new MidiError("MIDI 轨道缺少 status 字节");
      status = runningStatus;
    } else {
      cursor.at += 1;
      runningStatus = status;
    }

    const high = status & 0xf0;
    const channel = status & 0x0f;
    if (high === 0xc0 || high === 0xd0) {
      const program = bytes[cursor.at++] ?? 0;
      events.push({ tick, status: high | channel, data1: program, data2: 0 });
      continue;
    }
    const data1 = bytes[cursor.at++] ?? 0;
    const data2 = bytes[cursor.at++] ?? 0;
    events.push({ tick, status: high | channel, data1, data2 });
  }
  return events;
}

const DEFAULT_TEMPO = 500_000; // 微秒/四分音符 = 120 BPM

export function parseMidi(bytes: Uint8Array): MidiSong {
  // RIFF RMID 封装：取出其中的 data 块再按标准 SMF 解析。
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x52 &&
    bytes[9] === 0x4d &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x44
  ) {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const size = u32(bytes, offset + 4);
      if (bytes[offset] === 0x64 && bytes[offset + 1] === 0x61 && bytes[offset + 2] === 0x74 && bytes[offset + 3] === 0x61) {
        return parseMidi(bytes.subarray(offset + 8, Math.min(bytes.length, offset + 8 + size)));
      }
      offset += 8 + size + (size & 1);
    }
  }
  if (bytes.length < 14 || bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64) {
    throw new MidiError("不是 MIDI 文件（缺少 MThd）");
  }
  const headerLength = u32(bytes, 4);
  const format = u16(bytes, 8);
  const trackCount = u16(bytes, 10);
  const division = u16(bytes, 12);
  if ((division & 0x8000) !== 0) {
    throw new MidiError("不支持 SMPTE 时间格式的 MIDI");
  }
  const ticksPerQuarter = division;

  // 收集所有轨道的事件，并单独抽出 tempo 变化（format 1 通常全在第 0 轨）。
  const tempos: Array<{ tick: number; microseconds: number }> = [];
  const allEvents: TrackEvent[] = [];
  let cursor = 8 + headerLength;

  for (let index = 0; index < trackCount; index += 1) {
    if (cursor + 8 > bytes.length) break;
    const id = String.fromCharCode(
      bytes[cursor]!,
      bytes[cursor + 1]!,
      bytes[cursor + 2]!,
      bytes[cursor + 3]!,
    );
    const length = u32(bytes, cursor + 4);
    const start = cursor + 8;
    const end = Math.min(start + length, bytes.length);
    if (id === "MTrk") {
      // tempo 变化需要单独扫一遍 meta。
      scanTempos(bytes, start, end, tempos);
      allEvents.push(...parseTrack(bytes, start, end));
    }
    cursor = start + length;
  }
  void format;

  // 把 tick 换算成毫秒：按 tempo 分段累积。
  tempos.sort((a, b) => a.tick - b.tick);
  if (tempos.length === 0) tempos.push({ tick: 0, microseconds: DEFAULT_TEMPO });

  const toMilliseconds = (tick: number): number => {
    let milliseconds = 0;
    let previousTick = 0;
    let tempo = DEFAULT_TEMPO;
    for (const change of tempos) {
      if (change.tick > tick) break;
      milliseconds += ((change.tick - previousTick) * tempo) / ticksPerQuarter / 1000;
      previousTick = change.tick;
      tempo = change.microseconds;
    }
    milliseconds += ((tick - previousTick) * tempo) / ticksPerQuarter / 1000;
    return milliseconds;
  };

  // 逐声道跟踪 program / 音量，并把 note on/off 配成音符。
  const program: Record<number, number> = {};
  const channelVolume: Record<number, number> = {};
  const noteStart = new Map<number, { at: number; velocity: number; program: number }>();
  const notes: MidiNote[] = [];
  let maxTick = 0;

  for (const event of allEvents) {
    maxTick = Math.max(maxTick, event.tick);
    const channel = event.status & 0x0f;
    switch (event.status & 0xf0) {
      case 0xc0:
        program[channel] = event.data1;
        break;
      case 0xb0:
        // 控制器 7 = 主音量。
        if (event.data1 === 7) channelVolume[channel] = event.data2;
        break;
      case 0x90: {
        if (event.data2 === 0) {
          // 力度 0 的 note on 等价于 note off。
          const key = channel * 128 + event.data1;
          const started = noteStart.get(key);
          if (started) {
            notes.push({
              at: toMilliseconds(started.at),
              duration: Math.max(16, toMilliseconds(event.tick) - toMilliseconds(started.at)),
              pitch: event.data1,
              velocity: started.velocity,
              program: started.program,
              channel,
            });
            noteStart.delete(key);
          }
          break;
        }
        noteStart.set(channel * 128 + event.data1, {
          at: event.tick,
          velocity: event.data2,
          program: program[channel] ?? 0,
        });
        break;
      }
      case 0x80: {
        const key = channel * 128 + event.data1;
        const started = noteStart.get(key);
        if (started) {
          notes.push({
            at: toMilliseconds(started.at),
            duration: Math.max(16, toMilliseconds(event.tick) - toMilliseconds(started.at)),
            pitch: event.data1,
            velocity: started.velocity,
            program: started.program,
            channel,
          });
          noteStart.delete(key);
        }
        break;
      }
      default:
        break;
    }
  }

  // 没有显式 note off 的悬挂音符，按整首末尾截断。
  for (const [key, started] of noteStart) {
    notes.push({
      at: toMilliseconds(started.at),
      duration: Math.max(16, toMilliseconds(maxTick) - toMilliseconds(started.at)),
      pitch: key % 128,
      velocity: started.velocity,
      program: started.program,
      channel: Math.floor(key / 128),
    });
  }

  notes.sort((a, b) => a.at - b.at);
  const duration = notes.reduce((max, note) => Math.max(max, note.at + note.duration), 0);
  return { notes, duration, channelVolume };
}

/** 只扫 meta 0x51（tempo）。 */
function scanTempos(
  bytes: Uint8Array,
  start: number,
  end: number,
  tempos: Array<{ tick: number; microseconds: number }>,
): void {
  const cursor = { at: start };
  let tick = 0;
  let runningStatus = 0;
  while (cursor.at < end) {
    tick += readVarLen(bytes, cursor);
    if (cursor.at >= end) break;
    let status = bytes[cursor.at]!;
    if (status === 0xff) {
      cursor.at += 1;
      const type = bytes[cursor.at++] ?? 0;
      const length = readVarLen(bytes, cursor);
      if (type === 0x51 && length === 3) {
        const microseconds =
          ((bytes[cursor.at]! << 16) | (bytes[cursor.at + 1]! << 8) | bytes[cursor.at + 2]!) >>> 0;
        tempos.push({ tick, microseconds: microseconds || DEFAULT_TEMPO });
      }
      cursor.at += length;
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      cursor.at += 1;
      const length = readVarLen(bytes, cursor);
      cursor.at += length;
      continue;
    }
    if ((status & 0x80) === 0) {
      status = runningStatus;
    } else {
      cursor.at += 1;
      runningStatus = status;
    }
    const high = status & 0xf0;
    cursor.at += high === 0xc0 || high === 0xd0 ? 1 : 2;
  }
}
