import {
  ClassFile,
  ConstantPool,
  diagnostics,
  JavaException,
  type Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { AudioSink, MediaBackend, MediaVideoFrame } from "@gausszhou/j2me-pal";
import { parseMidi } from "./midi.ts";
import { markPixelBufferDirty } from "./Canvas2DGraphics.ts";
import { normalizeFsPath, readVirtualFile, writeVirtualFile } from "./FileSystem.ts";
import { encodePng } from "./png.ts";

/**
 * MIDP 2.0 的最小 media 实现（M5）。
 *
 * 只处理首批目标用到的 `audio/x-wav` 与 `audio/x-tone-seq`：
 * `Manager.createPlayer(InputStream, type)` → 状态机 → `start()` 时把
 * 解析后的 PCM（或 TTL 字节）交给宿主 `AudioOutput`。
 * 音频解码/播放属于宿主能力，核心库仍然零 DOM。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

/** 抽象方法：没有方法体，由子类实现。 */
function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: PUBLIC | ABSTRACT, name, descriptor, attributes: [], code: null };
}

const MANAGER = "javax/microedition/media/Manager";
const PLAYER = "javax/microedition/media/Player";
const CONTROLLABLE = "javax/microedition/media/Controllable";
const CONTROL = "javax/microedition/media/Control";
const VOLUME = "javax/microedition/media/control/VolumeControl";
const TONE = "javax/microedition/media/control/ToneControl";
const TEMPO = "javax/microedition/media/control/TempoControl";
const PITCH = "javax/microedition/media/control/PitchControl";
const RATE = "javax/microedition/media/control/RateControl";
const MIDI = "javax/microedition/media/control/MIDIControl";
const GUICONTROL = "javax/microedition/media/control/GUIControl";
const VIDEO_CONTROL = "javax/microedition/media/control/VideoControl";
const RECORD_CONTROL = "javax/microedition/media/control/RecordControl";
const MEDIA_EXCEPTION = "javax/microedition/media/MediaException";
const PLAYER_LISTENER = "javax/microedition/media/PlayerListener";

export const PLAYER_UNREALIZED = 100;
export const PLAYER_REALIZED = 200;
export const PLAYER_PREFETCHED = 300;
export const PLAYER_STARTED = 400;
export const PLAYER_CLOSED = 0;

/** 宿主音频输出；浏览器用 Web Audio 实现，测试可注入假实现。 */
/** TTL 解码后的一个音，`frequency=0` 表示休止。 */
export interface ToneEvent {
  frequency: number;
  durationMs: number;
  volume: number;
}

/**
 * 解码 `ToneControl` 的 TTL 序列（MMAPI 1.2 扩展 BNF）。
 * 支持 VERSION / TEMPO / RESOLUTION / BLOCK_START / BLOCK_END / PLAY_BLOCK /
 * SET_VOLUME / REPEAT / SILENCE 与 note-duration 对。
 */
export function decodeTtl(sequence: ArrayLike<number>): ToneEvent[] {
  const bytes = Array.from(sequence, (value) => (value > 127 ? value - 256 : value));
  const events: ToneEvent[] = [];
  const blocks = new Map<number, number[]>();
  let tempo = 120;
  let resolution = 64;
  let volume = 100;
  let index = 0;

  const noteFrequency = (note: number): number => (note < 0 ? 0 : 8.176 * 2 ** (note / 12));
  const pushNote = (note: number, duration: number): void => {
    if (duration <= 0) return;
    const durationMs = (duration * 60 * 1000 * 4) / (resolution * tempo);
    events.push({ frequency: noteFrequency(note), durationMs, volume });
  };
  const playTokens = (tokens: number[]): void => {
    let at = 0;
    while (at < tokens.length) {
      const tag = tokens[at++];
      if (tag === -8) {
        volume = Math.max(0, Math.min(100, tokens[at++] ?? volume));
      } else if (tag === -9) {
        const multiplier = tokens[at++] ?? 1;
        const note = tokens[at++] ?? -1;
        const duration = tokens[at++] ?? 0;
        for (let repeat = 0; repeat < multiplier; repeat += 1) pushNote(note, duration);
      } else {
        pushNote(tag, tokens[at++] ?? 0);
      }
    }
  };

  while (index < bytes.length) {
    const tag = bytes[index++];
    if (tag === -2) {
      index += 1;
    } else if (tag === -3) {
      tempo = (bytes[index++] ?? 30) * 4;
    } else if (tag === -4) {
      resolution = bytes[index++] ?? 64;
    } else if (tag === -5) {
      const blockNumber = bytes[index++] ?? 0;
      const start = index;
      while (index < bytes.length && bytes[index] !== -6) index += 1;
      blocks.set(blockNumber, bytes.slice(start, index));
      // 只跳过当前的 BLOCK_END；旧实现多跳 1 字节会把紧随其后的 PLAY_BLOCK 吞掉。
      if (index < bytes.length) index += 1;
    } else if (tag === -7) {
      const block = blocks.get(bytes[index++] ?? 0);
      if (block) playTokens(block);
    } else if (tag === -8) {
      volume = Math.max(0, Math.min(100, bytes[index++] ?? volume));
    } else if (tag === -9) {
      const multiplier = bytes[index++] ?? 1;
      const note = bytes[index++] ?? -1;
      const duration = bytes[index++] ?? 0;
      for (let repeat = 0; repeat < multiplier; repeat += 1) pushNote(note, duration);
    } else {
      pushNote(tag, bytes[index++] ?? 0);
    }
  }
  return events;
}

/**
 * 宿主音频输出。
 *
 * 定义已上移到 `@gausszhou/j2me-pal`（PAL 层），这里保留别名以兼容既有代码。
 */
export type AudioOutput = AudioSink;

interface PlayerState {
  state: number;
  type: string;
  data: Uint8Array;
  /** Player 对象句柄；事件回调需要把它作为第一个参数传回 Java。 */
  handle?: number;
  /** ToneControl.setSequence 保存的 Java byte[] 句柄，供 getSequence 原样取回。 */
  sequenceHandle?: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  /** `setLoopCount` 预设次数：1 单次，大于 1 有限循环，-1 无限循环。 */
  loopCount: number;
  /** 本轮流媒体还要到达结尾的次数；undefined 表示尚未开始播放。 */
  playsRemaining?: number;
  /** 监听器句柄；状态变化时排入事件队列，由宿主调用 dispatchMediaEvents 回调。 */
  listeners?: number[];
  /** 媒体时间（毫秒）。我们按「从 start 起算的播放时长」估算。 */
  mediaTime?: number;
  duration?: number;
  /** 本次开始播放的时间戳（运行时时钟），用于估算媒体时间与 END_OF_MEDIA。 */
  startedAt?: number;
  /** 本次播放的预计总时长（毫秒）；未知为 -1。 */
  playDurationMs?: number;
  /** 创建播放器时的定位器（供宿主媒体后端回查视频帧/录制）。 */
  locator?: string;
  /** 是否已派发过 END_OF_MEDIA，避免重复触发。 */
  endEmitted?: boolean;
  /** 控制器状态（MMAPI 扩展）。 */
  tempo?: number;
  pitch?: number;
  rate?: number;
  programs?: Map<number, { bank: number; program: number }>;
  channelVolumes?: Map<number, number>;
}

interface VideoControlState {
  player: PlayerState;
  visible: boolean;
  displayMode: number;
  x: number;
  y: number;
  width: number;
  height: number;
  fullScreen: boolean;
}

interface RecordControlState {
  player: PlayerState;
  recording: boolean;
  stream: number;
  location: string;
  sizeLimit: number;
  captured?: Uint8Array;
}

interface WavData {
  samples: Float32Array;
  sampleRate: number;
  channels: number;
}

interface MediaEvent {
  readonly player: number;
  readonly listeners: number[];
  readonly event: number;
  readonly data: number;
}

interface MediaRuntimeState {
  readonly queue: MediaEvent[];
  readonly players: Map<number, PlayerState>;
  /** 已创建的 VideoControl，用于在绘制完成后把宿主视频帧覆盖到显示缓冲。 */
  readonly videos: Set<VideoControlState>;
  output?: AudioOutput;
  backend?: MediaBackend;
  requestRepaint?: () => void;
}

const mediaStates = new WeakMap<Runtime, MediaRuntimeState>();

function mediaStateOf(runtime: Runtime): MediaRuntimeState {
  let state = mediaStates.get(runtime);
  if (!state) {
    state = { queue: [], players: new Map(), videos: new Set() };
    mediaStates.set(runtime, state);
  }
  return state;
}

function requestMediaRepaint(runtime: Runtime): void {
  mediaStates.get(runtime)?.requestRepaint?.();
}

function isVideoType(type: string): boolean {
  return type.toLowerCase().startsWith("video/");
}

/** 通知宿主视频生命周期（失败不影响播放器状态机）。 */
function notifyVideoStart(runtime: Runtime, player: PlayerState): void {
  if (!isVideoType(player.type)) return;
  try {
    mediaStates.get(runtime)?.backend?.videoStart?.(player.locator ?? "", player.type);
  } catch {
    // 宿主动作失败不改变核心播放器状态
  }
}

function notifyVideoStop(runtime: Runtime, player: PlayerState): void {
  if (!isVideoType(player.type)) return;
  try {
    mediaStates.get(runtime)?.backend?.videoStop?.(player.locator ?? "", player.type);
  } catch {
    // 宿主动作失败不改变核心播放器状态
  }
}

function notifyVideoSeek(runtime: Runtime, player: PlayerState, timeMs: number): void {
  if (!isVideoType(player.type)) return;
  try {
    mediaStates.get(runtime)?.backend?.videoSeek?.(player.locator ?? "", player.type, timeMs);
  } catch {
    // 宿主动作失败不改变核心播放器状态
  }
}

/** 把 PlayerListener 事件排入队列；实际回调留给宿主事件循环，避免原生方法重入 Java。 */
function postPlayerEvent(
  runtime: Runtime,
  handle: number,
  player: PlayerState,
  event: string,
  data = 0,
): void {
  if (!player.listeners || player.listeners.length === 0) return;
  mediaStateOf(runtime).queue.push({
    player: handle,
    listeners: [...player.listeners],
    event: runtime.internString(event),
    data,
  });
}

/** 停止播放器对应的宿主声道（音效/音乐分流）。 */
function stopPlayerChannelFor(output: AudioOutput | undefined, player: PlayerState): void {
  if (player.type.toLowerCase().startsWith("video/")) return;
  if (!output) return;
  if (player.type.includes("tone")) {
    if (output.stopTone) output.stopTone();
    else output.stop();
    return;
  }
  if (output.stopMusic) output.stopMusic();
  else output.stop();
}

/**
 * 派发 Media 层的异步事件：先检查播放结束（END_OF_MEDIA），再回调 PlayerListener。
 *
 * 由 DisplayHost.dispatchEvents 每拍调用；回调使用 `invokeNested` 进入 Java，
 * 但不在 start()/stop() 等原生方法内部直接调用，保证不重入。
 */
export function dispatchMediaEvents(interpreter: Interpreter): number {
  const runtime = interpreter.runtime;
  const state = mediaStates.get(runtime);
  if (!state) return 0;
  const now = runtime.now();
  for (const [handle, player] of state.players) {
    if (player.state !== PLAYER_STARTED) continue;
    const duration = player.playDurationMs;
    if (
      duration === undefined ||
      duration < 0 ||
      player.startedAt === undefined ||
      now < player.startedAt + duration
    ) {
      continue;
    }
    if (duration === 0) {
      // 零时长媒体直接结束，不进入循环，避免无限循环里反复触发同一拍事件。
      postPlayerEvent(runtime, handle, player, "endOfMedia");
      player.state = PLAYER_PREFETCHED;
      player.mediaTime = 0;
      player.playsRemaining = 0;
      player.endEmitted = true;
      if (player.loop) stopPlayerChannelFor(state.output, player);
      notifyVideoStop(runtime, player);
      continue;
    }
    // 按规范：每次到达结尾都发 END_OF_MEDIA；若还有剩余循环次数，
    // 回到开头继续播放并再次发 STARTED，直到有限次数用完才停到 PREFETCHED。
    let guard = 0;
    while (
      player.state === PLAYER_STARTED &&
      player.startedAt !== undefined &&
      now >= player.startedAt + duration &&
      guard < 64
    ) {
      guard += 1;
      postPlayerEvent(runtime, handle, player, "endOfMedia");
      const remaining = player.playsRemaining ?? 1;
      if (remaining === -1 || remaining > 1) {
        if (remaining !== -1) player.playsRemaining = remaining - 1;
        player.mediaTime = 0;
        player.startedAt += duration;
        if (player.type.toLowerCase().startsWith("video/")) requestMediaRepaint(runtime);
        postPlayerEvent(runtime, handle, player, "started");
        continue;
      }
      player.playsRemaining = 0;
      player.state = PLAYER_PREFETCHED;
      player.mediaTime = duration;
      player.endEmitted = true;
      if (player.loop) stopPlayerChannelFor(state.output, player);
      notifyVideoStop(runtime, player);
      break;
    }
  }
  let count = 0;
  const threeArg = "(Ljavax/microedition/media/Player;Ljava/lang/String;Ljava/lang/Object;)V";
  const twoArg = "(Ljavax/microedition/media/Player;Ljava/lang/String;)V";
  while (state.queue.length > 0 && count < 64) {
    const event = state.queue.shift()!;
    for (const listener of event.listeners) {
      if (listener === 0) continue;
      if (interpreter.hasVirtual(listener, "playerUpdate", threeArg)) {
        interpreter.invokeNested(listener, "playerUpdate", threeArg, [
          event.player,
          event.event,
          event.data,
        ]);
      } else if (interpreter.hasVirtual(listener, "playerUpdate", twoArg)) {
        interpreter.invokeNested(listener, "playerUpdate", twoArg, [event.player, event.event]);
      }
    }
    count += 1;
  }
  return count;
}

/** 宿主销毁 MIDlet 时清空排队事件与播放器登记表。 */
export function clearMediaEvents(runtime: Runtime): void {
  const state = mediaStates.get(runtime);
  if (!state) return;
  state.queue.length = 0;
  state.players.clear();
  state.videos.clear();
}

/** 宿主视频帧可绘制到的最小目标（`Surface` 结构兼容）。 */
export interface VideoOverlayTarget {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

function drawVideoFrame(
  target: VideoOverlayTarget,
  frame: MediaVideoFrame,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  if (width <= 0 || height <= 0 || frame.width <= 0 || frame.height <= 0) return;
  const targetPixels = target.pixels;
  markPixelBufferDirty(target);
  const sourcePixels = frame.pixels;
  for (let row = 0; row < height; row += 1) {
    const ty = y + row;
    if (ty < 0 || ty >= target.height) continue;
    const sy = Math.min(frame.height - 1, Math.floor((row * frame.height) / height));
    for (let column = 0; column < width; column += 1) {
      const tx = x + column;
      if (tx < 0 || tx >= target.width) continue;
      const sx = Math.min(frame.width - 1, Math.floor((column * frame.width) / width));
      const sourceIndex = (sy * frame.width + sx) * 4;
      const sourceAlpha = (sourcePixels[sourceIndex + 3] ?? 255) / 255;
      if (sourceAlpha <= 0) continue;
      const targetIndex = (ty * target.width + tx) * 4;
      if (sourceAlpha >= 1) {
        targetPixels[targetIndex] = sourcePixels[sourceIndex] ?? 0;
        targetPixels[targetIndex + 1] = sourcePixels[sourceIndex + 1] ?? 0;
        targetPixels[targetIndex + 2] = sourcePixels[sourceIndex + 2] ?? 0;
        targetPixels[targetIndex + 3] = 255;
        continue;
      }
      const targetAlpha = (targetPixels[targetIndex + 3] ?? 0) / 255;
      const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha);
      const blend = (source: number, destination: number): number =>
        outAlpha <= 0
          ? 0
          : Math.round(
              ((source / 255) * sourceAlpha +
                (destination / 255) * targetAlpha * (1 - sourceAlpha)) /
                outAlpha *
                255,
            );
      targetPixels[targetIndex] = blend(sourcePixels[sourceIndex] ?? 0, targetPixels[targetIndex] ?? 0);
      targetPixels[targetIndex + 1] = blend(
        sourcePixels[sourceIndex + 1] ?? 0,
        targetPixels[targetIndex + 1] ?? 0,
      );
      targetPixels[targetIndex + 2] = blend(
        sourcePixels[sourceIndex + 2] ?? 0,
        targetPixels[targetIndex + 2] ?? 0,
      );
      targetPixels[targetIndex + 3] = Math.round(outAlpha * 255);
    }
  }
}

/**
 * 把 `VideoControl`（`USE_DIRECT_VIDEO`）的当前宿主帧按显示位置/尺寸画到显示缓冲。
 *
 * 返回本次实际绘制的视频控件数；由 `DisplayHost.render` 在应用绘制之后调用。
 * 没有注入 `MediaBackend.videoFrame`、未 `setVisible(true)` 或播放器未处于
 * `STARTED` 时跳过（保留上一次已绘制的内容）。
 */
export function renderVideoOverlays(runtime: Runtime, target: VideoOverlayTarget): number {
  const state = mediaStates.get(runtime);
  if (!state?.backend?.videoFrame) return 0;
  let drawn = 0;
  for (const control of [...state.videos]) {
    const player = control.player;
    if (player.state === PLAYER_CLOSED) {
      state.videos.delete(control);
      continue;
    }
    if (!control.visible || control.displayMode !== 1 || player.state !== PLAYER_STARTED) continue;
    let frame: MediaVideoFrame | undefined;
    try {
      frame = state.backend.videoFrame(player.locator ?? "", player.type);
    } catch {
      frame = undefined;
    }
    if (!frame || frame.width <= 0 || frame.height <= 0) continue;
    let x = control.x;
    let y = control.y;
    let width = control.width;
    let height = control.height;
    if (control.fullScreen) {
      x = 0;
      y = 0;
      width = target.width;
      height = target.height;
    } else {
      if (width <= 0) width = frame.width;
      if (height <= 0) height = frame.height;
    }
    drawVideoFrame(target, frame, x, y, width, height);
    drawn += 1;
  }
  return drawn;
}

const IMA_INDEX_TABLE = [
  -1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8,
];
const IMA_STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 370, 407, 449, 494, 544, 598, 658,
  724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024,
  3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

interface WavFormat {
  readonly format: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly blockAlign: number;
  readonly bits: number;
  readonly samplesPerBlock?: number;
}

/** G.711 A-law 8-bit 解码到 [-1, 1]。 */
function decodeALaw(value: number): number {
  const a = (value ^ 0x55) & 0xff;
  const sign = a & 0x80;
  const exponent = (a >> 4) & 0x07;
  let sample = (a & 0x0f) << 4;
  if (exponent === 0) sample += 8;
  else if (exponent === 1) sample += 0x108;
  else {
    sample += 0x108;
    sample <<= exponent - 1;
  }
  return (sign ? sample : -sample) / 32768;
}

/** G.711 μ-law 8-bit 解码到 [-1, 1]。 */
function decodeMuLaw(value: number): number {
  const u = (~value) & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let magnitude = ((mantissa << 3) + 0x84) << exponent;
  magnitude -= 0x84;
  return (sign ? -magnitude : magnitude) / 32768;
}

/** 单个 IMA ADPCM nibble 解码，返回样本值并就地更新预测器/步长索引。 */
function decodeImaNibble(
  nibble: number,
  state: { predictor: number; index: number },
): number {
  const step = IMA_STEP_TABLE[state.index] ?? 7;
  let diff = step >> 3;
  if (nibble & 1) diff += step >> 2;
  if (nibble & 2) diff += step >> 1;
  if (nibble & 4) diff += step;
  if (nibble & 8) diff = -diff;
  state.predictor = Math.max(-32768, Math.min(32767, state.predictor + diff));
  state.index = Math.max(
    0,
    Math.min(88, state.index + (IMA_INDEX_TABLE[nibble & 0x0f] ?? 0)),
  );
  return state.predictor / 32768;
}

function decodeWavPcm(
  view: DataView,
  dataOffset: number,
  dataLength: number,
  format: WavFormat,
  floating: boolean,
): WavData | undefined {
  const { channels, bits } = format;
  if (channels < 1) return undefined;
  const bytesPerSample = bits / 8;
  if (!Number.isInteger(bytesPerSample) || bytesPerSample <= 0) return undefined;
  const frameBytes = bytesPerSample * channels;
  const frames = Math.floor(dataLength / frameBytes);
  const samples = new Float32Array(frames);
  const readSample = (at: number): number => {
    if (floating) {
      if (bits === 32) return view.getFloat32(at, true);
      if (bits === 64) return view.getFloat64(at, true);
      return 0;
    }
    switch (bits) {
      case 8:
        return (view.getUint8(at) - 128) / 128;
      case 16:
        return view.getInt16(at, true) / 32768;
      case 24: {
        const raw =
          view.getUint8(at) |
          (view.getUint8(at + 1) << 8) |
          (view.getUint8(at + 2) << 16);
        const signed = raw & 0x800000 ? raw - 0x1000000 : raw;
        return signed / 8388608;
      }
      case 32:
        return view.getInt32(at, true) / 2147483648;
      default:
        return 0;
    }
  };
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    const base = dataOffset + frame * frameBytes;
    for (let c = 0; c < channels; c += 1) sum += readSample(base + c * bytesPerSample);
    samples[frame] = sum / channels;
  }
  return { samples, sampleRate: format.sampleRate, channels };
}

function decodeWavG711(
  bytes: Uint8Array,
  dataOffset: number,
  dataLength: number,
  format: WavFormat,
  alaw: boolean,
): WavData | undefined {
  const channels = format.channels;
  if (channels < 1) return undefined;
  const frames = Math.floor(dataLength / channels);
  const samples = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const byte = bytes[dataOffset + frame * channels + c]!;
      sum += alaw ? decodeALaw(byte) : decodeMuLaw(byte);
    }
    samples[frame] = sum / channels;
  }
  return { samples, sampleRate: format.sampleRate, channels };
}

function decodeWavImaAdpcm(
  bytes: Uint8Array,
  view: DataView,
  dataOffset: number,
  dataLength: number,
  format: WavFormat,
): WavData | undefined {
  const channels = format.channels;
  const blockAlign = format.blockAlign;
  if ((channels !== 1 && channels !== 2) || blockAlign <= channels * 4) return undefined;
  const blocks = Math.floor(dataLength / blockAlign);
  if (blocks === 0) return undefined;
  const samplesPerBlock =
    format.samplesPerBlock && format.samplesPerBlock > 0
      ? format.samplesPerBlock
      : Math.floor(((blockAlign - 4 * channels) * 2) / channels) + 1;
  const samples = new Float32Array(blocks * samplesPerBlock);
  let out = 0;

  for (let block = 0; block < blocks; block += 1) {
    const base = dataOffset + block * blockAlign;
    if (channels === 1) {
      const state = {
        predictor: view.getInt16(base, true),
        index: Math.max(0, Math.min(88, bytes[base + 2] ?? 0)),
      };
      let written = 0;
      samples[out++] = state.predictor / 32768;
      written += 1;
      const end = base + blockAlign;
      for (let pos = base + 4; pos < end; pos += 1) {
        const byte = bytes[pos]!;
        if (written < samplesPerBlock) {
          samples[out++] = decodeImaNibble(byte & 0x0f, state);
          written += 1;
        }
        if (written < samplesPerBlock) {
          samples[out++] = decodeImaNibble((byte >> 4) & 0x0f, state);
          written += 1;
        }
      }
      out += Math.max(0, samplesPerBlock - written);
    } else {
      const left = {
        predictor: view.getInt16(base, true),
        index: Math.max(0, Math.min(88, bytes[base + 2] ?? 0)),
      };
      const right = {
        predictor: view.getInt16(base + 4, true),
        index: Math.max(0, Math.min(88, bytes[base + 6] ?? 0)),
      };
      let written = 0;
      samples[out++] = (left.predictor + right.predictor) / 65536;
      written += 1;
      const end = base + blockAlign;
      let pos = base + 8;
      while (pos + 8 <= end && written + 8 <= samplesPerBlock) {
        const leftSamples: number[] = [];
        const rightSamples: number[] = [];
        for (let i = 0; i < 4; i += 1) {
          const byte = bytes[pos + i]!;
          leftSamples.push(decodeImaNibble(byte & 0x0f, left));
          leftSamples.push(decodeImaNibble((byte >> 4) & 0x0f, left));
        }
        for (let i = 0; i < 4; i += 1) {
          const byte = bytes[pos + 4 + i]!;
          rightSamples.push(decodeImaNibble(byte & 0x0f, right));
          rightSamples.push(decodeImaNibble((byte >> 4) & 0x0f, right));
        }
        for (let i = 0; i < 8 && written < samplesPerBlock; i += 1) {
          samples[out++] = (leftSamples[i]! + rightSamples[i]!) / 2;
          written += 1;
        }
        pos += 8;
      }
      out += Math.max(0, samplesPerBlock - written);
    }
  }
  return { samples: samples.subarray(0, out), sampleRate: format.sampleRate, channels };
}

/**
 * 解析 WAV：PCM 8/16/24/32-bit、32/64-bit float、G.711 A-law/μ-law、
 * IMA ADPCM，以及 WAVE_FORMAT_EXTENSIBLE；多声道下混为单声道。
 * 无法识别时返回 undefined。
 */
export function decodeWav(bytes: Uint8Array): WavData | undefined {
  if (bytes.length < 12) return undefined;
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (tag !== "RIFF" || String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!) !== "WAVE") {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let format: WavFormat | undefined;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!,
    );
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) return undefined;
      let formatTag = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const blockAlign = view.getUint16(body + 12, true);
      const bits = view.getUint16(body + 14, true);
      const extended = formatTag === 0xfffe;
      if (extended && size >= 40 && body + 26 <= bytes.length) {
        formatTag = view.getUint16(body + 24, true);
      }
      let samplesPerBlock: number | undefined;
      if (!extended && formatTag === 0x11 && size >= 20 && body + 20 <= bytes.length) {
        const maybe = view.getUint16(body + 18, true);
        if (maybe > 0) samplesPerBlock = maybe;
      }
      format = { format: formatTag, channels, sampleRate, blockAlign, bits, samplesPerBlock };
    } else if (id === "data") {
      dataOffset = body;
      dataLength = Math.min(size, bytes.length - body);
    }
    offset = body + size + (size & 1);
    if (size === 0xffffffff) break;
  }
  if (!format || dataOffset < 0 || dataLength <= 0) return undefined;
  if (format.channels < 1 || format.sampleRate <= 0) return undefined;

  switch (format.format) {
    case 0:
    case 1:
      if (format.bits !== 8 && format.bits !== 16 && format.bits !== 24 && format.bits !== 32) {
        return undefined;
      }
      return decodeWavPcm(view, dataOffset, dataLength, format, false);
    case 3:
      if (format.bits !== 32 && format.bits !== 64) return undefined;
      return decodeWavPcm(view, dataOffset, dataLength, format, true);
    case 6:
      return decodeWavG711(bytes, dataOffset, dataLength, format, true);
    case 7:
      return decodeWavG711(bytes, dataOffset, dataLength, format, false);
    case 0x11:
      return decodeWavImaAdpcm(bytes, view, dataOffset, dataLength, format);
    default:
      return undefined;
  }
}

/** 按文件头识别常见音频格式；返回规范 MIME，便于宿主解码器选择。 */
export function sniffAudioType(data: Uint8Array, declared?: string): string {
  const declaredLower = (declared ?? "").toLowerCase();
  if (declaredLower.includes("tone")) return "audio/x-tone-seq";
  const ascii = (start: number, length: number): string =>
    String.fromCharCode(...data.subarray(start, start + length));
  if (data.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE") return "audio/x-wav";
  if (data.length >= 4 && ascii(0, 4) === "MThd") return "audio/midi";
  if (data.length >= 4 && ascii(0, 4) === "OggS") return "audio/ogg";
  if (data.length >= 4 && ascii(0, 4) === "fLaC") return "audio/flac";
  if (data.length >= 6 && ascii(0, 6).startsWith("#!AMR")) return "audio/amr";
  if (data.length >= 8 && ascii(4, 4) === "ftyp") return "audio/mp4";
  if (
    (data.length >= 3 && data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) ||
    (data.length >= 2 && data[0] === 0xff && (data[1]! & 0xe0) === 0xe0)
  ) {
    return declaredLower.includes("aac") ? "audio/aac" : "audio/mpeg";
  }
  if (declaredLower.includes("midi") || declaredLower.includes("spmidi")) return "audio/midi";
  if (declaredLower.includes("wav") || declaredLower.includes("wave")) return "audio/x-wav";
  if (declaredLower.includes("mpeg") || declaredLower.includes("mp3")) return "audio/mpeg";
  if (declaredLower.includes("aac")) return "audio/aac";
  if (declaredLower.includes("mp4") || declaredLower.includes("m4a")) return "audio/mp4";
  if (declaredLower.includes("ogg") || declaredLower.includes("vorbis")) return "audio/ogg";
  if (declaredLower.includes("flac")) return "audio/flac";
  if (declaredLower.includes("amr") || declaredLower.includes("3gpp")) return "audio/amr";
  return declaredLower || "application/octet-stream";
}

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  fields: string[] = [],
  stringFields: string[] = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: [
      ...fields.map((field) => ({
        access: PUBLIC | STATIC | 0x0010 | 0x0008,
        name: field,
        descriptor: "I",
        attributes: [],
      })),
      ...stringFields.map((field) => ({
        access: PUBLIC | STATIC | 0x0010 | 0x0008,
        name: field,
        descriptor: "Ljava/lang/String;",
        attributes: [],
      })),
    ],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function throwMediaJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function throwMediaState(runtime: Runtime, method: string): never {
  throwMediaJava(runtime, "java/lang/IllegalStateException", `Player 已关闭，不能调用 ${method}`);
}

/** 从 InputStream（ByteArrayInputStream / DataInputStream）读出全部剩余字节。 */
function streamBytes(runtime: Runtime, stream: number): Uint8Array {
  let current = stream;
  if (runtime.classNameOf(current) === "java/io/DataInputStream") {
    current = runtime.getField(current, "__in");
  }
  if (current === 0 || runtime.classNameOf(current) !== "java/io/ByteArrayInputStream") {
    return new Uint8Array(0);
  }
  const bytesHandle = runtime.getField(current, "__bytes");
  if (bytesHandle === 0) return new Uint8Array(0);
  const values = runtime.arrayAt(bytesHandle).values;
  const offset = runtime.getField(current, "__offset");
  const count = runtime.getField(current, "__count");
  const position = runtime.getField(current, "__position");
  return Uint8Array.from(values.slice(offset + position, offset + count), (value) => value & 0xff);
}

const CORE_CONTENT_TYPES = [
  "audio/x-tone-seq",
  "audio/x-wav",
  "audio/wav",
  "audio/midi",
  "audio/spmidi",
  "audio/sp-midi",
] as const;

const VIDEO_CONTENT_TYPES = [
  "video/3gpp",
  "video/mp4",
  "video/mpeg",
  "video/h263",
] as const;

const ENCODED_CONTENT_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/aac",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
  "audio/x-vorbis",
  "audio/flac",
  "audio/amr",
  "audio/3gpp",
  "audio/basic",
] as const;

function normalizeContentType(type: string): string {
  return type.split(";")[0]!.trim().toLowerCase();
}

function captureContentTypesOf(mediaBackend?: MediaBackend): string[] {
  try {
    return (mediaBackend?.captureContentTypes?.() ?? [])
      .map((type) => normalizeContentType(type))
      .filter((type) => type.length > 0);
  } catch {
    return [];
  }
}

function supportedContentTypes(output?: AudioOutput, mediaBackend?: MediaBackend): string[] {
  const supported: string[] = [...CORE_CONTENT_TYPES];
  for (const type of ENCODED_CONTENT_TYPES) {
    if (!output?.supportsContentType || output.supportsContentType(type)) supported.push(type);
  }
  if (mediaBackend) supported.push(...VIDEO_CONTENT_TYPES);
  for (const type of captureContentTypesOf(mediaBackend)) {
    if (!supported.includes(type)) supported.push(type);
  }
  return supported;
}

/** 按协议过滤 `Manager.getSupportedContentTypes` 的结果。 */
function typesForProtocol(
  protocol: string,
  output?: AudioOutput,
  mediaBackend?: MediaBackend,
): string[] {
  const normalized = protocol.trim().toLowerCase().replace(/:$/, "");
  if (!normalized) return supportedContentTypes(output, mediaBackend);
  if (normalized === "capture") return captureContentTypesOf(mediaBackend);
  if (normalized === "device") {
    return supportedContentTypes(output, mediaBackend).filter((type) => type === "audio/x-tone-seq");
  }
  if (normalized === "file" || normalized === "resource") {
    const capture = new Set(captureContentTypesOf(mediaBackend));
    return supportedContentTypes(output, mediaBackend).filter((type) => !capture.has(type));
  }
  return [];
}

function protocolsForContentType(
  contentType: string,
  output?: AudioOutput,
  mediaBackend?: MediaBackend,
): string[] {
  const types = supportedContentTypes(output, mediaBackend);
  const normalized = normalizeContentType(contentType);
  if (!normalized) {
    const protocols = ["device", "file", "resource"];
    if (captureContentTypesOf(mediaBackend).length > 0) protocols.push("capture");
    return protocols;
  }
  const protocols: string[] = [];
  if (normalized === "audio/x-tone-seq") protocols.push("device");
  if (types.includes(normalized)) protocols.push("file", "resource");
  if (captureContentTypesOf(mediaBackend).includes(normalized)) protocols.push("capture");
  return protocols;
}

export function installMedia(
  runtime: Runtime,
  output?: AudioOutput,
  mediaBackend?: MediaBackend,
  requestRepaint?: () => void,
): void {
  if (runtime.getClass(PLAYER)) return;
  const runtimeMediaState = mediaStateOf(runtime);
  runtimeMediaState.output = output;
  runtimeMediaState.backend = mediaBackend;
  runtimeMediaState.requestRepaint = requestRepaint;

  runtime.defineCoreClass(
    classDef(CONTROL, "java/lang/Object", []),
  );
  // MediaException 是 MMAPI 的检查型异常，按其规范继承 java.lang.Exception。
  runtime.defineCoreClass(
    classDef(MEDIA_EXCEPTION, "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  );
  runtime.registerNative(MEDIA_EXCEPTION, "<init>", "()V", () => undefined);
  runtime.registerNative(MEDIA_EXCEPTION, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  // PlayerListener 是接口：标准签名为 playerUpdate(Player, String, Object)，由游戏覆盖。
  runtime.defineCoreClass(
    classDef(PLAYER_LISTENER, "java/lang/Object", [
      abstractMethod(
        "playerUpdate",
        "(Ljavax/microedition/media/Player;Ljava/lang/String;Ljava/lang/Object;)V",
      ),
    ]),
  );
  runtime.defineCoreClass(
    classDef(GUICONTROL, "java/lang/Object", [
      nativeMethod("initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("setVisible", "(Z)V"),
    ], ["USE_DIRECT_VIDEO"]),
  );
  runtime.setStatic(runtime.staticKey(GUICONTROL, "USE_DIRECT_VIDEO", "I"), 1);
  runtime.defineCoreClass(
    classDef(VIDEO_CONTROL, GUICONTROL, [
      nativeMethod("getDisplayHeight", "()I"),
      nativeMethod("getDisplayWidth", "()I"),
      nativeMethod("getDisplayX", "()I"),
      nativeMethod("getDisplayY", "()I"),
      nativeMethod("getSnapshot", "(Ljava/lang/String;)[B"),
      nativeMethod("getSourceHeight", "()I"),
      nativeMethod("getSourceWidth", "()I"),
      nativeMethod("initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("setDisplayFullScreen", "(Z)V"),
      nativeMethod("setDisplayLocation", "(II)V"),
      nativeMethod("setDisplaySize", "(II)V"),
      nativeMethod("setVisible", "(Z)V"),
    ], ["USE_DIRECT_VIDEO"]),
  );
  runtime.setStatic(runtime.staticKey(VIDEO_CONTROL, "USE_DIRECT_VIDEO", "I"), 1);
  runtime.defineCoreClass(
    classDef(RECORD_CONTROL, CONTROL, [
      nativeMethod("commit", "()V"),
      nativeMethod("getContentType", "()Ljava/lang/String;"),
      nativeMethod("reset", "()V"),
      nativeMethod("setRecordLocation", "(Ljava/lang/String;)V"),
      nativeMethod("setRecordSizeLimit", "(I)I"),
      nativeMethod("setRecordStream", "(Ljava/io/OutputStream;)V"),
      nativeMethod("startRecord", "()V"),
      nativeMethod("stopRecord", "()V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(VOLUME, CONTROL, [
      nativeMethod("setLevel", "(I)I"),
      nativeMethod("getLevel", "()I"),
      // MMAPI 1.0 的 setMute 返回 void，1.1 改成返回 boolean；两个重载都保留，
      // 否则按 1.0 编译的游戏会在运行时才报「找不到虚方法」。
      nativeMethod("setMute", "(Z)V"),
      nativeMethod("setMute", "(Z)Z"),
      nativeMethod("isMuted", "()Z"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(TONE, CONTROL, [
      nativeMethod("setSequence", "([B)V"),
      nativeMethod("getSequence", "()[B"),
    ], ["VERSION", "BLOCKING", "NON_BLOCKING"]),
  );
  runtime.defineCoreClass(
    classDef(TEMPO, CONTROL, [
      nativeMethod("setTempo", "(I)I"),
      nativeMethod("getTempo", "()I"),
      nativeMethod("getMinTempo", "()I"),
      nativeMethod("getMaxTempo", "()I"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(PITCH, CONTROL, [
      nativeMethod("setPitch", "(I)I"),
      nativeMethod("getPitch", "()I"),
      nativeMethod("getMinPitch", "()I"),
      nativeMethod("getMaxPitch", "()I"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(RATE, CONTROL, [
      nativeMethod("setRate", "(I)I"),
      nativeMethod("getRate", "()I"),
      nativeMethod("getMinRate", "()I"),
      nativeMethod("getMaxRate", "()I"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(MIDI, CONTROL, [
      nativeMethod("isBankQuerySupported", "()Z"),
      nativeMethod("getProgram", "(I)[I"),
      nativeMethod("getChannelVolume", "(I)I"),
      nativeMethod("setProgram", "(III)V"),
      nativeMethod("setChannelVolume", "(II)V"),
      nativeMethod("getBankList", "(Z)[I"),
      nativeMethod("getProgramList", "(I)[I"),
      nativeMethod("getProgramName", "(II)Ljava/lang/String;"),
      nativeMethod("getKeyName", "(III)Ljava/lang/String;"),
      nativeMethod("shortMidiEvent", "(III)V"),
      nativeMethod("longMidiEvent", "([BII)I"),
    ], ["NOTE_ON", "CONTROL_CHANGE"]),
  );
  runtime.setStatic(runtime.staticKey(MIDI, "NOTE_ON", "I"), 0x90);
  runtime.setStatic(runtime.staticKey(MIDI, "CONTROL_CHANGE", "I"), 0xb0);
  runtime.defineCoreClass(
    classDef(CONTROLLABLE, "java/lang/Object", [
      abstractMethod("getControl", "(Ljava/lang/String;)Ljavax/microedition/media/Control;"),
      abstractMethod("getControls", "()[Ljavax/microedition/media/Control;"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(PLAYER, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("getState", "()I"),
      nativeMethod("realize", "()V"),
      nativeMethod("prefetch", "()V"),
      nativeMethod("start", "()V"),
      nativeMethod("stop", "()V"),
      nativeMethod("deallocate", "()V"),
      nativeMethod("close", "()V"),
      nativeMethod("getControl", "(Ljava/lang/String;)Ljavax/microedition/media/Control;"),
      nativeMethod("getControls", "()[Ljavax/microedition/media/Control;"),
      nativeMethod("setLoopCount", "(I)V"),
      nativeMethod("addPlayerListener", "(Ljavax/microedition/media/PlayerListener;)V"),
      nativeMethod("removePlayerListener", "(Ljavax/microedition/media/PlayerListener;)V"),
      nativeMethod("getContentType", "()Ljava/lang/String;"),
      nativeMethod("getDuration", "()J"),
      nativeMethod("getMediaTime", "()J"),
      nativeMethod("setMediaTime", "(J)J"),
    ], [
      "UNREALIZED",
      "REALIZED",
      "PREFETCHED",
      "STARTED",
      "CLOSED",
    ], [
      "STARTED",
      "STOPPED",
      "END_OF_MEDIA",
      "VOLUME_CHANGED",
      "ERROR",
      "CLOSED",
      "DEVICE_AVAILABLE",
      "DEVICE_UNAVAILABLE",
      "DURATION_UPDATED",
    ]),
  );
  runtime.defineCoreClass(
    classDef(MANAGER, "java/lang/Object", [
      nativeMethod(
        "createPlayer",
        "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
        true,
      ),
      nativeMethod("createPlayer", "(Ljava/lang/String;)Ljavax/microedition/media/Player;", true),
      nativeMethod("playTone", "(III)Z", true),
      nativeMethod("getSupportedContentTypes", "(Ljava/lang/String;)[Ljava/lang/String;", true),
      nativeMethod("getSupportedProtocols", "(Ljava/lang/String;)[Ljava/lang/String;", true),
    ]),
  );

  runtime.setStatic(runtime.staticKey(MANAGER, "TONE_DEVICE_LOCATOR", "Ljava/lang/String;"), runtime.internString("device://tone"));
  for (const [name, value] of [
    ["UNREALIZED", PLAYER_UNREALIZED],
    ["REALIZED", PLAYER_REALIZED],
    ["PREFETCHED", PLAYER_PREFETCHED],
    ["STARTED", PLAYER_STARTED],
    ["CLOSED", PLAYER_CLOSED],
  ] as const) {
    runtime.setStatic(runtime.staticKey(PLAYER, name, "I"), value);
  }
  for (const [name, value] of [
    ["STARTED", "started"],
    ["STOPPED", "stopped"],
    ["END_OF_MEDIA", "endOfMedia"],
    ["VOLUME_CHANGED", "volumeChanged"],
    ["ERROR", "error"],
    ["CLOSED", "closed"],
    ["DEVICE_AVAILABLE", "deviceAvailable"],
    ["DEVICE_UNAVAILABLE", "deviceUnavailable"],
    ["DURATION_UPDATED", "durationUpdated"],
  ] as const) {
    runtime.setStatic(
      runtime.staticKey(PLAYER, name, "Ljava/lang/String;"),
      runtime.internString(value),
    );
  }
  for (const [name, value] of [
    ["VERSION", -2],
    ["TEMPO", -3],
    ["RESOLUTION", -4],
    ["BLOCK_START", -5],
    ["BLOCK_END", -6],
    ["PLAY_BLOCK", -7],
    ["SET_VOLUME", -8],
    ["REPEAT", -9],
    ["C4", 60],
    ["SILENCE", -1],
    ["BLOCKING", 1],
    ["NON_BLOCKING", 0],
  ] as const) {
    runtime.setStatic(runtime.staticKey(TONE, name, "I"), value);
  }

  const playerOf = (runtime_: Runtime, handle: number): PlayerState =>
    runtime_.hostAt<PlayerState>(handle);
  const mediaBytes = (runtime_: Runtime, bytes: Uint8Array): number => {
    const array = runtime_.allocateArray("B", bytes.length);
    const values = runtime_.arrayAt(array).values;
    for (let index = 0; index < bytes.length; index += 1) values[index] = bytes[index]! & 0xff;
    return array;
  };
  const createPlayer = (runtime_: Runtime, data: Uint8Array, type: string, locator = ""): number => {
    const state: PlayerState = {
      state: PLAYER_UNREALIZED,
      type,
      data,
      locator,
      volume: 50,
      muted: false,
      loop: false,
      loopCount: 1,
    };
    const handle = runtime_.allocateNative(PLAYER, state);
    state.handle = handle;
    mediaStateOf(runtime_).players.set(handle, state);
    return handle;
  };
  const postError = (
    runtime_: Runtime,
    handle: number,
    player: PlayerState,
    message: string,
  ): void => {
    postPlayerEvent(runtime_, handle, player, "error", runtime_.internString(message));
  };

  runtime.registerNative(MANAGER, "playTone", "(III)Z", (_runtime, args) => {
    // 音符 → 频率：MIDI 音高 60 = C5 = 261.63Hz
    const note = args[0];
    const duration = args[1];
    const volume = args[2];
    if (note < 0 || duration < 0) return 0;
    const frequency = 440 * Math.pow(2, (note - 69) / 12);
    if (output?.playBeep) {
      output.playBeep(frequency, duration, volume);
    } else {
      // 退路：拼一条最短的 TTL（音长 1、音高 note）
      output?.playTone(new Uint8Array([0x15, note & 0x7f, 0x01, 0x00]));
    }
    return 1;
  });
  runtime.registerNative(
    MANAGER,
    "getSupportedContentTypes",
    "(Ljava/lang/String;)[Ljava/lang/String;",
    (runtime_, args) => {
      const protocol = args[0] ? runtime_.stringAt(args[0]) : "";
      const types = typesForProtocol(protocol, output, mediaBackend);
      const array = runtime_.allocateArray("Ljava/lang/String;", types.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < types.length; i += 1) values[i] = runtime_.internString(types[i]!);
      return array;
    },
  );
  runtime.registerNative(
    MANAGER,
    "getSupportedProtocols",
    "(Ljava/lang/String;)[Ljava/lang/String;",
    (runtime_, args) => {
      const contentType = args[0] ? runtime_.stringAt(args[0]) : "";
      const protocols = protocolsForContentType(contentType, output, mediaBackend);
      const array = runtime_.allocateArray("Ljava/lang/String;", protocols.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < protocols.length; i += 1) values[i] = runtime_.internString(protocols[i]!);
      return array;
    },
  );

  runtime.registerNative(
    MANAGER,
    "createPlayer",
    "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
    (runtime_, args) => {
      if (args[0] === 0) {
        throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "Manager.createPlayer 的流为 null");
      }
      if (args[1] === 0) {
        throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "Manager.createPlayer 的内容类型为 null");
      }
      const type = runtime_.stringAt(args[1]);
      const normalized = normalizeContentType(type);
      if (!supportedContentTypes(output, mediaBackend).includes(normalized)) {
        throwMediaJava(
          runtime_,
          "java/lang/IllegalArgumentException",
          `不支持的音频内容类型：${type}`,
        );
      }
      return createPlayer(runtime_, streamBytes(runtime_, args[0]), type);
    },
  );
  const inferContentType = (locator: string, data: Uint8Array): string => {
    const path = locator.split("?")[0]!.split("#")[0]!.toLowerCase();
    if (path.endsWith(".mid") || path.endsWith(".midi")) return "audio/midi";
    if (path.endsWith(".wav") || path.endsWith(".wave")) return "audio/x-wav";
    if (path.endsWith(".ttl") || path.endsWith(".tone")) return "audio/x-tone-seq";
    if (path.endsWith(".3gp") || path.endsWith(".3g2")) return "video/3gpp";
    if (path.endsWith(".m4v")) return "video/mp4";
    if (path.endsWith(".mp3")) return "audio/mpeg";
    if (path.endsWith(".aac")) return "audio/aac";
    if (path.endsWith(".mp4") || path.endsWith(".m4a")) return "audio/mp4";
    if (path.endsWith(".ogg") || path.endsWith(".oga")) return "audio/ogg";
    if (path.endsWith(".flac")) return "audio/flac";
    if (path.endsWith(".amr")) return "audio/amr";
    const sniffed = sniffAudioType(data, "");
    return sniffed === "application/octet-stream" ? "audio/x-wav" : sniffed;
  };
  runtime.registerNative(
    MANAGER,
    "createPlayer",
    "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
    (runtime_, args) => {
      if (args[0] === 0) {
        throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "Manager.createPlayer 的定位器为 null");
      }
      const rawLocator = runtime_.stringAt(args[0]);
      if (rawLocator.length === 0) {
        throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "Manager.createPlayer 的定位器为空");
      }
      const lower = rawLocator.toLowerCase();
      if (lower === "device://tone") {
        return createPlayer(runtime_, new Uint8Array(0), "audio/x-tone-seq", rawLocator);
      }
      if (rawLocator.startsWith("resource://")) {
        let path = rawLocator.slice("resource://".length);
        try {
          path = decodeURIComponent(path);
        } catch {
          // 保留原始路径
        }
        path = path.replace(/^\/+/, "");
        const bytes = runtime_.readResource(path);
        if (bytes === undefined) {
          throwMediaJava(runtime_, "java/io/IOException", `找不到资源：${rawLocator}`);
        }
        return createPlayer(runtime_, bytes, inferContentType(path, bytes), rawLocator);
      }
      if (rawLocator.startsWith("file://")) {
        let path = rawLocator.slice("file://".length);
        try {
          path = decodeURIComponent(path);
        } catch {
          // 保留原始路径
        }
        if (!path.startsWith("/")) path = `/${path}`;
        const bytes = readVirtualFile(runtime_, path);
        if (bytes === undefined) {
          throwMediaJava(runtime_, "java/io/IOException", `找不到文件：${rawLocator}`);
        }
        return createPlayer(runtime_, bytes, inferContentType(path, bytes), rawLocator);
      }
      if (/^capture:\/\//i.test(rawLocator)) {
        let type: string | undefined;
        try {
          type = mediaBackend?.captureContentType?.(rawLocator);
        } catch {
          type = undefined;
        }
        if (!type) {
          throwMediaJava(runtime_, "java/io/IOException", `不支持的采集源：${rawLocator}`);
        }
        return createPlayer(runtime_, new Uint8Array(0), normalizeContentType(type), rawLocator);
      }
      // 其余定位器保持占位语义（网络协议明确不支持，不打开连接）。
      return createPlayer(runtime_, new Uint8Array(0), "audio/x-wav", rawLocator);
    },
  );

  runtime.registerNative(PLAYER, "<init>", "()V", () => undefined);
  runtime.registerNative(PLAYER, "getState", "()I", (runtime_, args) =>
    playerOf(runtime_, args[0]).state,
  );
  runtime.registerNative(PLAYER, "realize", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "realize");
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    return undefined;
  });
  runtime.registerNative(PLAYER, "prefetch", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "prefetch");
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    if (player.state === PLAYER_REALIZED) player.state = PLAYER_PREFETCHED;
    return undefined;
  });
  const currentMediaTime = (player: PlayerState): number => {
    if (player.state === PLAYER_STARTED && player.startedAt !== undefined) {
      const elapsed = Math.max(0, runtime.now() - player.startedAt);
      const duration = player.playDurationMs;
      return Math.floor(duration !== undefined && duration >= 0 ? Math.min(duration, elapsed) : elapsed);
    }
    return Math.floor(player.mediaTime ?? 0);
  };
  const videoDurationMs = (player: PlayerState): number | undefined => {
    if (!player.type.toLowerCase().startsWith("video/")) return undefined;
    try {
      const value = mediaBackend?.videoDurationMs?.(player.locator ?? "", player.type);
      return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined;
    } catch {
      return undefined;
    }
  };

  runtime.registerNative(PLAYER, "start", "()V", (runtime_, args) => {
    const handle = args[0];
    const player = playerOf(runtime_, handle);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "start");
    // 真机/规范允许 start() 隐式完成 realize + prefetch，而且这很常见：
    // 只判断 PREFETCHED 会让「直接 start()」的游戏音效完全静音。
    const wasStarted = player.state === PLAYER_STARTED;
    const reachedEnd = player.endEmitted === true;
    if (reachedEnd) player.mediaTime = 0;
    if (wasStarted || reachedEnd || player.playsRemaining === undefined) {
      player.playsRemaining = player.loopCount === -1 ? -1 : player.loopCount;
    }
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    if (player.state === PLAYER_REALIZED) player.state = PLAYER_PREFETCHED;
    player.state = PLAYER_STARTED;
    player.startedAt = runtime_.now() - Math.max(0, player.mediaTime ?? 0);
    player.endEmitted = false;
    player.playDurationMs = -1;
    const kind = sniffAudioType(player.data, player.type);
    if (kind === "audio/x-tone-seq" || player.type.toLowerCase().includes("tone")) {
      // ToneControl.setSequence 会更新 player.data；旧实现只读构造时的空流。
      // 复用的播放器再次 start 时先停旧音效再重播，避免第二次起播静音。
      if (wasStarted && output?.stopTone) output.stopTone();
      output?.playTone(player.data);
      const total = decodeTtl(player.data).reduce((sum, event) => sum + event.durationMs, 0);
      player.playDurationMs = total;
      player.duration = Math.round(total);
    } else if (kind === "audio/x-wav") {
      const wav = decodeWav(player.data);
      if (wav) {
        output?.playPcm(wav.samples, wav.sampleRate, player.loop);
        const durationMs = (wav.samples.length / wav.sampleRate) * 1000;
        player.playDurationMs = durationMs;
        player.duration = Math.round(durationMs);
      } else {
        diagnostics.warn("media", "WAV 解码失败", { bytes: player.data.length });
        postError(runtime_, handle, player, "WAV 解码失败");
      }
    } else if (kind === "audio/midi") {
      // 解析失败要打出来，不要静默无声——很多游戏只在 createPlayer 时判断类型。
      try {
        const song = parseMidi(player.data);
        output?.playMidi?.(song, player.loop);
        player.playDurationMs = song.duration;
        player.duration = Math.round(song.duration);
        diagnostics.info("media", "开始播放 MIDI", {
          notes: song.notes.length,
          seconds: Math.round(song.duration / 1000),
          loop: player.loop,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.error("media", "MIDI 解析失败", { message, bytes: player.data.length });
        console.error(`[j2me] MIDI 解析失败：${message}`);
        postError(runtime_, handle, player, message);
      }
    } else if (player.type.toLowerCase().startsWith("video/")) {
      // 视频帧由宿主 MediaBackend 驱动；播放器只维护状态机与控制面，不送入音频解码。
      if (!mediaBackend?.videoFrame) {
        diagnostics.warn("media", "宿主未提供视频后端", {
          type: player.type,
          locator: player.locator ?? "",
        });
        postError(runtime_, handle, player, `不支持的视频来源：${player.type}`);
      }
      const durationMs = videoDurationMs(player);
      if (durationMs !== undefined) {
        player.playDurationMs = durationMs;
        player.duration = durationMs;
      } else {
        player.playDurationMs = -1;
        player.duration = -1;
      }
      notifyVideoStart(runtime_, player);
      requestMediaRepaint(runtime_);
    } else if (output?.playEncoded) {
      output.playEncoded(player.data, kind, player.loop);
    } else {
      diagnostics.warn("media", "宿主未提供编码音频解码能力", {
        type: player.type,
        detected: kind,
        bytes: player.data.length,
      });
      postError(runtime_, handle, player, `不支持的音频格式：${player.type}`);
    }
    if (!wasStarted) postPlayerEvent(runtime_, handle, player, "started");
    return undefined;
  });
  /**
   * 停止这个播放器所占用**那一条**声道。
   *
   * 旧实现一律调 `output.stop()`：停掉一个音效播放器会把正在放的 BGM 一起掐了，
   * 于是每次按键/攻击都让音乐断一下。BGM 与音效在宿主里是两套声道，这里按类型分流。
   */
  const stopPlayerChannel = (player: PlayerState): void =>
    stopPlayerChannelFor(output, player);
  runtime.registerNative(PLAYER, "stop", "()V", (runtime_, args) => {
    const handle = args[0];
    const player = playerOf(runtime_, handle);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "stop");
    if (player.state === PLAYER_STARTED) {
      player.state = PLAYER_PREFETCHED;
      player.mediaTime = currentMediaTime(player);
      stopPlayerChannel(player);
      notifyVideoStop(runtime_, player);
      postPlayerEvent(runtime_, handle, player, "stopped");
      if (isVideoType(player.type)) requestMediaRepaint(runtime_);
    }
    return undefined;
  });
  runtime.registerNative(PLAYER, "deallocate", "()V", (runtime_, args) => {
    const handle = args[0];
    const player = playerOf(runtime_, handle);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "deallocate");
    const wasStarted = player.state === PLAYER_STARTED;
    stopPlayerChannel(player);
    if (wasStarted) {
      player.mediaTime = currentMediaTime(player);
      notifyVideoStop(runtime_, player);
      postPlayerEvent(runtime_, handle, player, "stopped");
    }
    if (player.state === PLAYER_REALIZED || player.state === PLAYER_PREFETCHED || player.state === PLAYER_STARTED) {
      player.state = PLAYER_UNREALIZED;
    }
    if (isVideoType(player.type)) requestMediaRepaint(runtime_);
    return undefined;
  });
  runtime.registerNative(PLAYER, "close", "()V", (runtime_, args) => {
    const handle = args[0];
    const player = playerOf(runtime_, handle);
    const wasClosed = player.state === PLAYER_CLOSED;
    stopPlayerChannel(player);
    if (!wasClosed) notifyVideoStop(runtime_, player);
    player.state = PLAYER_CLOSED;
    if (!wasClosed) postPlayerEvent(runtime_, handle, player, "closed");
    if (isVideoType(player.type)) requestMediaRepaint(runtime_);
    return undefined;
  });
  const controlHandle = (
    runtime_: Runtime,
    player: PlayerState,
    name: string,
  ): number => {
    const base = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
    switch (base) {
      case "VolumeControl":
        return runtime_.allocateNative(VOLUME, { player });
      case "ToneControl":
        return runtime_.allocateNative(TONE, { player });
      case "TempoControl":
        return runtime_.allocateNative(TEMPO, { player });
      case "PitchControl":
        return runtime_.allocateNative(PITCH, { player });
      case "RateControl":
        return runtime_.allocateNative(RATE, { player });
      case "MIDIControl":
        return runtime_.allocateNative(MIDI, { player });
      case "VideoControl":
        {
          const video: VideoControlState = {
          player,
          visible: false,
          displayMode: 0,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          fullScreen: false,
          };
          mediaStateOf(runtime_).videos.add(video);
          return runtime_.allocateNative(VIDEO_CONTROL, video);
        }
      case "RecordControl":
        return runtime_.allocateNative(RECORD_CONTROL, {
          player,
          recording: false,
          stream: 0,
          location: "",
          sizeLimit: 0,
        } satisfies RecordControlState);
      default:
        return 0;
    }
  };
  runtime.registerNative(
    PLAYER,
    "getControl",
    "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
    (runtime_, args) => {
      if (args[1] === 0) return 0;
      return controlHandle(runtime_, playerOf(runtime_, args[0]), runtime_.stringAt(args[1]));
    },
  );
  runtime.registerNative(
    PLAYER,
    "getControls",
    "()[Ljavax/microedition/media/Control;",
    (runtime_, args) => {
      const player = playerOf(runtime_, args[0]);
      const names = [
        "VolumeControl",
        "ToneControl",
        "TempoControl",
        "PitchControl",
        "RateControl",
        "MIDIControl",
        "VideoControl",
        "RecordControl",
      ];
      const array = runtime_.allocateArray("Ljavax/microedition/media/Control;", names.length);
      const values = runtime_.arrayAt(array).values;
      for (let i = 0; i < names.length; i += 1) values[i] = controlHandle(runtime_, player, names[i]!);
      return array;
    },
  );
  const videoOf = (runtime_: Runtime, handle: number): VideoControlState =>
    runtime_.hostAt<VideoControlState>(handle);
  const recordOf = (runtime_: Runtime, handle: number): RecordControlState =>
    runtime_.hostAt<RecordControlState>(handle);
  runtime.registerNative(GUICONTROL, "initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;", () => 0);
  runtime.registerNative(GUICONTROL, "setVisible", "(Z)V", () => undefined);
  runtime.registerNative(VIDEO_CONTROL, "initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;", (runtime_, args) => {
    const state = videoOf(runtime_, args[0]);
    const mode = args[1] ?? 0;
    if (mode !== 1) {
      throwMediaJava(runtime_, "java/lang/IllegalArgumentException", `不支持的显示模式：${mode}`);
    }
    state.displayMode = mode;
    requestMediaRepaint(runtime_);
    return 0;
  });
  runtime.registerNative(VIDEO_CONTROL, "setVisible", "(Z)V", (runtime_, args) => {
    videoOf(runtime_, args[0]).visible = args[1] !== 0;
    requestMediaRepaint(runtime_);
    return undefined;
  });
  runtime.registerNative(VIDEO_CONTROL, "getDisplayWidth", "()I", (runtime_, args) =>
    videoOf(runtime_, args[0]).width,
  );
  runtime.registerNative(VIDEO_CONTROL, "getDisplayHeight", "()I", (runtime_, args) =>
    videoOf(runtime_, args[0]).height,
  );
  runtime.registerNative(VIDEO_CONTROL, "getDisplayX", "()I", (runtime_, args) =>
    videoOf(runtime_, args[0]).x,
  );
  runtime.registerNative(VIDEO_CONTROL, "getDisplayY", "()I", (runtime_, args) =>
    videoOf(runtime_, args[0]).y,
  );
  runtime.registerNative(VIDEO_CONTROL, "setDisplayLocation", "(II)V", (runtime_, args) => {
    const state = videoOf(runtime_, args[0]);
    state.x = args[1] ?? 0;
    state.y = args[2] ?? 0;
    requestMediaRepaint(runtime_);
    return undefined;
  });
  runtime.registerNative(VIDEO_CONTROL, "setDisplaySize", "(II)V", (runtime_, args) => {
    const state = videoOf(runtime_, args[0]);
    if ((args[1] ?? 0) < 0 || (args[2] ?? 0) < 0) {
      throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "显示尺寸不能为负");
    }
    state.width = args[1] ?? 0;
    state.height = args[2] ?? 0;
    requestMediaRepaint(runtime_);
    return undefined;
  });
  runtime.registerNative(VIDEO_CONTROL, "setDisplayFullScreen", "(Z)V", (runtime_, args) => {
    videoOf(runtime_, args[0]).fullScreen = args[1] !== 0;
    requestMediaRepaint(runtime_);
    return undefined;
  });
  const videoFrameOf = (player: PlayerState) => {
    try {
      return mediaBackend?.videoFrame?.(player.locator ?? "", player.type);
    } catch {
      return undefined;
    }
  };
  runtime.registerNative(VIDEO_CONTROL, "getSourceWidth", "()I", (runtime_, args) => {
    const player = videoOf(runtime_, args[0]).player;
    return videoFrameOf(player)?.width ?? 0;
  });
  runtime.registerNative(VIDEO_CONTROL, "getSourceHeight", "()I", (runtime_, args) => {
    const player = videoOf(runtime_, args[0]).player;
    return videoFrameOf(player)?.height ?? 0;
  });
  runtime.registerNative(VIDEO_CONTROL, "getSnapshot", "(Ljava/lang/String;)[B", (runtime_, args) => {
    const player = videoOf(runtime_, args[0]).player;
    const imageType = args[1] === 0 ? "" : runtime_.stringAt(args[1]).toLowerCase();
    if (imageType !== "png" && imageType !== "jpeg" && imageType !== "jpg") {
      throwMediaJava(runtime_, "javax/microedition/media/MediaException", `不支持的截图格式：${imageType}`);
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = mediaBackend?.videoSnapshot?.(player.locator ?? "", player.type, imageType);
    } catch {
      bytes = undefined;
    }
    if (!bytes && imageType === "png") {
      const frame = videoFrameOf(player);
      if (frame) {
        try {
          bytes = encodePng(frame.width, frame.height, frame.pixels);
        } catch {
          bytes = undefined;
        }
      }
    }
    return mediaBytes(runtime_, bytes ?? new Uint8Array(0));
  });

  runtime.registerNative(RECORD_CONTROL, "setRecordStream", "(Ljava/io/OutputStream;)V", (runtime_, args) => {
    recordOf(runtime_, args[0]).stream = args[1] ?? 0;
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "setRecordLocation", "(Ljava/lang/String;)V", (runtime_, args) => {
    recordOf(runtime_, args[0]).location = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "setRecordSizeLimit", "(I)I", (runtime_, args) => {
    const state = recordOf(runtime_, args[0]);
    const limit = args[1] ?? 0;
    if (limit < 0) throwMediaJava(runtime_, "java/lang/IllegalArgumentException", "录制大小限制不能为负");
    const previous = state.sizeLimit;
    state.sizeLimit = limit;
    return previous;
  });
  const recordingInfo = (state: RecordControlState) => ({
    locator: state.player.locator ?? "",
    contentType: state.player.type,
  });
  const stopRecordingState = (runtime_: Runtime, state: RecordControlState): Uint8Array => {
    if (!state.recording && state.captured) return state.captured;
    state.recording = false;
    let captured: Uint8Array | undefined;
    if (mediaBackend?.stopRecording) {
      try {
        captured = mediaBackend.stopRecording({
          ...recordingInfo(state),
          sizeLimit: state.sizeLimit,
        });
      } catch (error) {
        throwMediaJava(
          runtime_,
          "javax/microedition/media/MediaException",
          error instanceof Error ? error.message : "宿主录制失败",
        );
      }
    }
    if (!captured && state.player.data.length > 0) {
      captured = state.player.data.slice();
    }
    state.captured = captured ?? new Uint8Array(0);
    return state.captured;
  };
  runtime.registerNative(RECORD_CONTROL, "startRecord", "()V", (runtime_, args) => {
    const state = recordOf(runtime_, args[0]);
    if (state.player.state === PLAYER_CLOSED) throwMediaState(runtime_, "RecordControl.startRecord");
    if (state.recording) return undefined;
    state.captured = undefined;
    if (mediaBackend?.startRecording) {
      try {
        mediaBackend.startRecording(recordingInfo(state));
      } catch (error) {
        throwMediaJava(
          runtime_,
          "javax/microedition/media/MediaException",
          error instanceof Error ? error.message : "宿主开始录制失败",
        );
      }
    }
    state.recording = true;
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "stopRecord", "()V", (runtime_, args) => {
    const state = recordOf(runtime_, args[0]);
    if (state.player.state === PLAYER_CLOSED) throwMediaState(runtime_, "RecordControl.stopRecord");
    stopRecordingState(runtime_, state);
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "commit", "()V", (runtime_, args) => {
    const state = recordOf(runtime_, args[0]);
    if (state.player.state === PLAYER_CLOSED) throwMediaState(runtime_, "RecordControl.commit");
    if (state.recording) stopRecordingState(runtime_, state);
    let bytes = state.captured ?? state.player.data.slice();
    if (state.sizeLimit > 0 && bytes.length > state.sizeLimit) bytes = bytes.slice(0, state.sizeLimit);
    if (state.stream !== 0) {
      const array = mediaBytes(runtime_, bytes);
      runtime_.callVirtual(state.stream, "write", "([BII)V", [array, 0, bytes.length]);
    } else if (state.location.startsWith("file://")) {
      let path = state.location.slice("file://".length);
      try {
        path = decodeURIComponent(path);
      } catch {
        // 保留原始路径
      }
      if (!path.startsWith("/")) path = `/${path}`;
      writeVirtualFile(runtime_, normalizeFsPath(path), bytes);
    }
    state.captured = new Uint8Array(0);
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "reset", "()V", (runtime_, args) => {
    const state = recordOf(runtime_, args[0]);
    state.recording = false;
    state.stream = 0;
    state.location = "";
    state.sizeLimit = 0;
    state.captured = undefined;
    return undefined;
  });
  runtime.registerNative(RECORD_CONTROL, "getContentType", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(recordOf(runtime_, args[0]).player.type),
  );

  runtime.registerNative(
    PLAYER,
    "addPlayerListener",
    "(Ljavax/microedition/media/PlayerListener;)V",
    (runtime_, args) => {
      const player = playerOf(runtime_, args[0]);
      player.listeners ??= [];
      if (!player.listeners.includes(args[1])) player.listeners.push(args[1]);
      return undefined;
    },
  );
  runtime.registerNative(
    PLAYER,
    "removePlayerListener",
    "(Ljavax/microedition/media/PlayerListener;)V",
    (runtime_, args) => {
      const player = playerOf(runtime_, args[0]);
      player.listeners = (player.listeners ?? []).filter((handle) => handle !== args[1]);
      return undefined;
    },
  );
  runtime.registerNative(PLAYER, "getContentType", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(playerOf(runtime_, args[0]).type),
  );
  runtime.registerNative(PLAYER, "getDuration", "()J", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.type.toLowerCase().startsWith("video/")) {
      if (player.duration === undefined || player.duration < 0) {
        const durationMs = videoDurationMs(player);
        if (durationMs !== undefined) player.duration = durationMs;
      }
      return player.duration ?? -1;
    }
    // WAV/MIDI 能离线算时长；编码格式交给宿主解码，未知时回 TIME_UNKNOWN = -1。
    if (player.duration !== undefined) return player.duration;
    const kind = sniffAudioType(player.data, player.type);
    let duration = -1;
    if (kind === "audio/x-wav") {
      const wav = decodeWav(player.data);
      if (wav) duration = Math.round((wav.samples.length / wav.sampleRate) * 1000);
    } else if (kind === "audio/midi") {
      try {
        duration = Math.round(parseMidi(player.data).duration);
      } catch {
        duration = -1;
      }
    }
    player.duration = duration;
    return player.duration;
  });
  runtime.registerNative(PLAYER, "getMediaTime", "()J", (runtime_, args) =>
    currentMediaTime(playerOf(runtime_, args[0])),
  );
  runtime.registerNative(PLAYER, "setMediaTime", "(J)J", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_CLOSED) throwMediaState(runtime_, "setMediaTime");
    // 参数是 long（hi/lo 两槽），返回设置后的时间；负值表示跳到结尾。
    const requested = args[1] * 4294967296 + (args[2] >>> 0);
    const duration = player.playDurationMs ?? player.duration;
    const resolved =
      requested < 0 && duration !== undefined && duration >= 0 ? duration : Math.max(0, requested);
    const target =
      duration !== undefined && duration >= 0 ? Math.min(duration, resolved) : resolved;
    player.mediaTime = target;
    if (player.state === PLAYER_STARTED) player.startedAt = runtime_.now() - target;
    player.endEmitted = false;
    player.playsRemaining = player.loopCount === -1 ? -1 : player.loopCount;
    notifyVideoSeek(runtime_, player, target);
    return target;
  });

  runtime.registerNative(PLAYER, "setLoopCount", "(I)V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    const count = args[1] ?? 0;
    if (count === 0 || count < -1) {
      throwMediaJava(runtime_, "java/lang/IllegalArgumentException", `非法循环次数：${count}`);
    }
    player.loopCount = count;
    player.loop = count === -1 || count > 1;
    player.playsRemaining = count;
    return undefined;
  });

  const postVolumeChanged = (
    runtime_: Runtime,
    player: PlayerState,
  ): void => {
    if (!player.listeners || player.listeners.length === 0) return;
    const data = runtime_.allocateObject("java/lang/Integer");
    runtime_.setField(data, "__value", player.muted ? 0 : player.volume);
    postPlayerEvent(runtime_, player.handle ?? 0, player, "volumeChanged", data);
  };
  runtime.registerNative(VOLUME, "setLevel", "(I)I", (runtime_, args) => {
    const target = runtime_.hostAt<{ player: PlayerState }>(args[0]);
    const level = args[1];
    if (level < 0 || level > 100) {
      throwMediaJava(runtime_, "java/lang/IllegalArgumentException", `音量必须在 0-100：${level}`);
    }
    const previous = target.player.volume;
    const next = level;
    if (next !== previous) {
      target.player.volume = next;
      postVolumeChanged(runtime_, target.player);
    }
    return previous;
  });
  runtime.registerNative(VOLUME, "getLevel", "()I", (runtime_, args) =>
    runtime_.hostAt<{ player: PlayerState }>(args[0]).player.volume,
  );
  runtime.registerNative(VOLUME, "setMute", "(Z)V", (runtime_, args) => {
    const player = runtime_.hostAt<{ player: PlayerState }>(args[0]).player;
    const next = args[1] !== 0;
    if (next !== player.muted) {
      player.muted = next;
      postVolumeChanged(runtime_, player);
    }
    return undefined;
  });
  runtime.registerNative(VOLUME, "setMute", "(Z)Z", (runtime_, args) => {
    const player = runtime_.hostAt<{ player: PlayerState }>(args[0]).player;
    const previous = player.muted;
    const next = args[1] !== 0;
    if (next !== previous) {
      player.muted = next;
      postVolumeChanged(runtime_, player);
    }
    return previous ? 1 : 0;
  });
  runtime.registerNative(VOLUME, "isMuted", "()Z", (runtime_, args) =>
    runtime_.hostAt<{ player: PlayerState }>(args[0]).player.muted ? 1 : 0,
  );

  runtime.registerNative(TONE, "setSequence", "([B)V", (runtime_, args) => {
    const target = runtime_.hostAt<{ player: PlayerState }>(args[0]);
    const sequence = args[1];
    if (sequence === 0) {
      target.player.data = new Uint8Array(0);
      target.player.sequenceHandle = 0;
      return undefined;
    }
    const values = runtime_.arrayAt(sequence).values;
    target.player.data = Uint8Array.from(values, (value) => value & 0xff);
    target.player.sequenceHandle = sequence;
    return undefined;
  });
  runtime.registerNative(TONE, "getSequence", "()[B", (runtime_, args) => {
    const target = runtime_.hostAt<{ player: PlayerState }>(args[0]);
    return target.player.sequenceHandle ?? 0;
  });

  const playerControl = (runtime_: Runtime, handle: number): PlayerState =>
    runtime_.hostAt<{ player: PlayerState }>(handle).player;
  const intArray = (runtime_: Runtime, values: number[]): number => {
    const array = runtime_.allocateArray("I", values.length);
    const target = runtime_.arrayAt(array).values;
    for (let i = 0; i < values.length; i += 1) target[i] = values[i]!;
    return array;
  };

  runtime.registerNative(TEMPO, "getTempo", "()I", (runtime_, args) =>
    playerControl(runtime_, args[0]).tempo ?? 500_000,
  );
  runtime.registerNative(TEMPO, "setTempo", "(I)I", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const previous = player.tempo ?? 500_000;
    if (args[1] > 0) player.tempo = args[1];
    return previous;
  });
  runtime.registerNative(TEMPO, "getMinTempo", "()I", () => 10_000);
  runtime.registerNative(TEMPO, "getMaxTempo", "()I", () => 30_000_000);

  runtime.registerNative(PITCH, "getPitch", "()I", (runtime_, args) =>
    playerControl(runtime_, args[0]).pitch ?? 0,
  );
  runtime.registerNative(PITCH, "setPitch", "(I)I", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const previous = player.pitch ?? 0;
    player.pitch = Math.max(-12_000, Math.min(12_000, args[1]));
    return previous;
  });
  runtime.registerNative(PITCH, "getMinPitch", "()I", () => -12_000);
  runtime.registerNative(PITCH, "getMaxPitch", "()I", () => 12_000);

  runtime.registerNative(RATE, "getRate", "()I", (runtime_, args) =>
    playerControl(runtime_, args[0]).rate ?? 100_000,
  );
  runtime.registerNative(RATE, "setRate", "(I)I", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const previous = player.rate ?? 100_000;
    player.rate = Math.max(0, Math.min(400_000, args[1]));
    return previous;
  });
  runtime.registerNative(RATE, "getMinRate", "()I", () => 0);
  runtime.registerNative(RATE, "getMaxRate", "()I", () => 400_000);

  runtime.registerNative(MIDI, "isBankQuerySupported", "()Z", () => 0);
  runtime.registerNative(MIDI, "getProgram", "(I)[I", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const channel = args[1] & 0x0f;
    const current = player.programs?.get(channel) ?? { bank: 0, program: 0 };
    return intArray(runtime_, [current.bank, current.program]);
  });
  runtime.registerNative(MIDI, "getChannelVolume", "(I)I", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    return player.channelVolumes?.get(args[1] & 0x0f) ?? 100;
  });
  runtime.registerNative(MIDI, "setProgram", "(III)V", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const channel = args[1] & 0x0f;
    player.programs ??= new Map();
    player.programs.set(channel, {
      bank: args[2] < 0 ? 0 : args[2] & 0x3fff,
      program: args[3] & 0x7f,
    });
    return undefined;
  });
  runtime.registerNative(MIDI, "setChannelVolume", "(II)V", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const channel = args[1] & 0x0f;
    player.channelVolumes ??= new Map();
    player.channelVolumes.set(channel, Math.max(0, Math.min(127, args[2])));
    return undefined;
  });
  runtime.registerNative(MIDI, "getBankList", "(Z)[I", (runtime_) => intArray(runtime_, []));
  runtime.registerNative(MIDI, "getProgramList", "(I)[I", (runtime_) => intArray(runtime_, []));
  runtime.registerNative(MIDI, "getProgramName", "(II)Ljava/lang/String;", (runtime_) =>
    runtime_.internString(""),
  );
  runtime.registerNative(MIDI, "getKeyName", "(III)Ljava/lang/String;", () => 0);
  runtime.registerNative(MIDI, "shortMidiEvent", "(III)V", (runtime_, args) => {
    const player = playerControl(runtime_, args[0]);
    const status = args[1] & 0xff;
    if ((status & 0xf0) === 0xb0 && args[2] === 7) {
      const channel = status & 0x0f;
      player.channelVolumes ??= new Map();
      player.channelVolumes.set(channel, Math.max(0, Math.min(127, args[3])));
    } else if ((status & 0xf0) === 0xc0) {
      const channel = status & 0x0f;
      player.programs ??= new Map();
      const previous = player.programs.get(channel) ?? { bank: 0, program: 0 };
      player.programs.set(channel, { bank: previous.bank, program: args[2] & 0x7f });
    }
    return undefined;
  });
  runtime.registerNative(MIDI, "longMidiEvent", "([BII)I", (_runtime, args) => {
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0) return -1;
    return length;
  });
}
