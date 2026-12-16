import { describe, expect, it } from "vitest";
import { parseMidi } from "../src/index.ts";

/** 可变长量编码（delta tick）。 */
function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  let rest = value >> 7;
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80);
    rest >>= 7;
  }
  return bytes;
}

function smf(tracks: number[][], format = 0, division = 480): Uint8Array {
  const bytes: number[] = [
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
    (format >> 8) & 0xff, format & 0xff,
    (tracks.length >> 8) & 0xff, tracks.length & 0xff,
    (division >> 8) & 0xff, division & 0xff,
  ];
  for (const track of tracks) {
    bytes.push(0x4d, 0x54, 0x72, 0x6b, ...trackLength(track), ...track);
  }
  return Uint8Array.from(bytes);
}

function trackLength(track: number[]): number[] {
  const length = track.length;
  return [(length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff];
}

/** 带 tempo 变化、program change、通道音量与 SP-MIDI SysEx 的 SMF。 */
function spMidiBytes(): Uint8Array {
  const track: number[] = [
    // tempo 500000 (120 BPM)
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    // SP-MIDI MIP SysEx（解析器应跳过而不影响音符）
    0x00, 0xf0, 0x06, 0x7e, 0x7f, 0x09, 0x01, 0x00, 0xf7,
    // program change 64（Reed 族），channel volume 100
    0x00, 0xc0, 0x40,
    0x00, 0xb0, 0x07, 0x64,
    // note on C4 tick 0
    0x00, 0x90, 0x3c, 0x64,
    // 480 ticks 后 note off：500ms
    ...vlq(480), 0x80, 0x3c, 0x00,
    // tempo 250000 (240 BPM)
    0x00, 0xff, 0x51, 0x03, 0x03, 0xd0, 0x90,
    // note on E4 tick 480
    0x00, 0x90, 0x40, 0x50,
    // 480 ticks 后 note off：250ms
    ...vlq(480), 0x80, 0x40, 0x00,
    0x00, 0xff, 0x2f, 0x00,
  ];
  return smf([track]);
}

describe("SMF / SP-MIDI 解析（MIDP-MIDI-001）", () => {
  it("解析 program change、通道音量、tempo 变化与 SP-MIDI SysEx", () => {
    const song = parseMidi(spMidiBytes());
    expect(song.notes).toHaveLength(2);
    expect(song.notes[0]!.pitch).toBe(60);
    expect(song.notes[0]!.program).toBe(64);
    expect(song.notes[0]!.at).toBe(0);
    expect(song.notes[0]!.duration).toBeCloseTo(500, 3);
    expect(song.notes[1]!.pitch).toBe(64);
    expect(song.notes[1]!.program).toBe(64);
    expect(song.notes[1]!.at).toBeCloseTo(500, 3);
    expect(song.notes[1]!.duration).toBeCloseTo(250, 3);
    expect(song.channelVolume[0]).toBe(100);
    expect(song.duration).toBeCloseTo(750, 3);
  });

  it("解析 RIFF RMID 封装里的 SMF", () => {
    const midi = spMidiBytes();
    const padded = midi.length & 1 ? [...midi, 0] : [...midi];
    const total = 4 + 8 + padded.length;
    const rmid = new Uint8Array(12 + total);
    rmid.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    rmid.set([total & 0xff, (total >> 8) & 0xff, (total >> 16) & 0xff, (total >> 24) & 0xff], 4);
    rmid.set([0x52, 0x4d, 0x49, 0x44], 8); // RMID
    rmid.set([0x64, 0x61, 0x74, 0x61], 12); // data
    rmid.set([midi.length & 0xff, (midi.length >> 8) & 0xff, 0, 0], 16);
    rmid.set(midi, 20);
    const song = parseMidi(rmid);
    expect(song.notes).toHaveLength(2);
    expect(song.notes[0]!.program).toBe(64);
  });

  it("非法文件抛出 MidiError", () => {
    expect(() => parseMidi(Uint8Array.from([1, 2, 3]))).toThrow(/MThd|MIDI/);
  });
});
