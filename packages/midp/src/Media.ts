import {
  ClassFile,
  ConstantPool,
  diagnostics,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-jvm";
import type { AudioSink } from "@gausszhou/j2me-pal";
import { parseMidi } from "./midi.ts";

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
  /** ToneControl.setSequence 保存的 Java byte[] 句柄，供 getSequence 原样取回。 */
  sequenceHandle?: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  /** 监听器句柄；状态变化时回调 `playerUpdate`。 */
  listeners?: number[];
  /** 媒体时间（毫秒）。我们按「从 start 起算的播放时长」估算。 */
  mediaTime?: number;
  duration?: number;
}

interface WavData {
  samples: Float32Array;
  sampleRate: number;
  channels: number;
}

/** 解析 8/16-bit PCM WAV；无法识别时返回 undefined。 */
export function decodeWav(bytes: Uint8Array): WavData | undefined {
  if (bytes.length < 44) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag !== "RIFF" || String.fromCharCode(...bytes.subarray(8, 12)) !== "WAVE") return undefined;
  let offset = 12;
  let channels = 1;
  let sampleRate = 8000;
  let bits = 8;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bits = view.getUint16(offset + 22, true);
    } else if (id === "data") {
      dataOffset = offset + 8;
      dataLength = Math.min(size, bytes.length - dataOffset);
      break;
    }
    offset += 8 + size + (size & 1);
  }
  if (dataOffset < 0 || dataLength === 0 || (bits !== 8 && bits !== 16)) return undefined;
  const frames = dataLength / (channels * (bits / 8));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const at = dataOffset + (i * channels + c) * (bits / 8);
      sum += bits === 8 ? (view.getUint8(at) - 128) / 128 : view.getInt16(at, true) / 32768;
    }
    samples[i] = sum / channels;
  }
  return { samples, sampleRate, channels };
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
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: fields.map((field) => ({
      access: PUBLIC | STATIC | 0x0010 | 0x0008,
      name: field,
      descriptor: "I",
      attributes: [],
    })),
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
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

export function installMedia(runtime: Runtime, output?: AudioOutput): void {
  if (runtime.getClass(PLAYER)) return;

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
  // PlayerListener 是接口：只有抽象方法，由游戏的实现类覆盖。
  runtime.defineCoreClass(
    classDef(PLAYER_LISTENER, "java/lang/Object", [
      abstractMethod("playerUpdate", "(Ljavax/microedition/media/Player;Ljava/lang/String;)V"),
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
  const createPlayer = (runtime_: Runtime, data: Uint8Array, type: string): number =>
    runtime_.allocateNative(PLAYER, {
      state: PLAYER_UNREALIZED,
      type,
      data,
      volume: 50,
      muted: false,
      loop: false,
    } satisfies PlayerState);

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
    (runtime_) => {
      const types = ["audio/x-wav", "audio/midi", "audio/x-tone-seq"];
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
    (runtime_) => {
      // 离线模拟器不打开任何协议
      const array = runtime_.allocateArray("Ljava/lang/String;", 0);
      return array;
    },
  );

  runtime.registerNative(
    MANAGER,
    "createPlayer",
    "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
    (runtime_, args) =>
      createPlayer(runtime_, streamBytes(runtime_, args[0]), runtime_.stringAt(args[1])),
  );
  runtime.registerNative(
    MANAGER,
    "createPlayer",
    "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
    (runtime_) =>
      runtime_.allocateNative(PLAYER, {
        state: PLAYER_UNREALIZED,
        type: "audio/x-wav",
        data: new Uint8Array(0),
        volume: 50,
        muted: false,
        loop: false,
      } satisfies PlayerState),
  );

  runtime.registerNative(PLAYER, "<init>", "()V", () => undefined);
  runtime.registerNative(PLAYER, "getState", "()I", (runtime_, args) =>
    playerOf(runtime_, args[0]).state,
  );
  runtime.registerNative(PLAYER, "realize", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    return undefined;
  });
  runtime.registerNative(PLAYER, "prefetch", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    if (player.state === PLAYER_REALIZED) player.state = PLAYER_PREFETCHED;
    return undefined;
  });
  runtime.registerNative(PLAYER, "start", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_CLOSED) return undefined;
    // 真机/规范允许 start() 隐式完成 realize + prefetch，而且这很常见：
    // 只判断 PREFETCHED 会让「直接 start()」的游戏音效完全静音。
    const wasStarted = player.state === PLAYER_STARTED;
    if (player.state === PLAYER_UNREALIZED) player.state = PLAYER_REALIZED;
    if (player.state === PLAYER_REALIZED) player.state = PLAYER_PREFETCHED;
    player.state = PLAYER_STARTED;
    if (player.type.includes("tone")) {
      // ToneControl.setSequence 会更新 player.data；旧实现只读构造时的空流。
      // 复用的播放器再次 start 时先停旧音效再重播，避免第二次起播静音。
      if (wasStarted && output?.stopTone) output.stopTone();
      output?.playTone(player.data);
    } else if (player.type.includes("wav")) {
      const wav = decodeWav(player.data);
      if (wav) output?.playPcm(wav.samples, wav.sampleRate, player.loop);
    } else if (player.type.includes("midi")) {
      // 解析失败要打出来，不要静默无声——很多游戏只在 createPlayer 时判断类型。
      try {
        const song = parseMidi(player.data);
        output?.playMidi?.(song, player.loop);
        diagnostics.info("media", "开始播放 MIDI", {
          notes: song.notes.length,
          seconds: Math.round(song.duration / 1000),
          loop: player.loop,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.error("media", "MIDI 解析失败", { message, bytes: player.data.length });
        console.error(`[j2me] MIDI 解析失败：${message}`);
      }
    }
    return undefined;
  });
  /**
   * 停止这个播放器所占用**那一条**声道。
   *
   * 旧实现一律调 `output.stop()`：停掉一个音效播放器会把正在放的 BGM 一起掐了，
   * 于是每次按键/攻击都让音乐断一下。BGM 与音效在宿主里是两套声道，这里按类型分流。
   */
  const stopPlayerChannel = (player: PlayerState): void => {
    if (!output) return;
    const isTone = player.type.includes("tone");
    if (isTone) {
      if (output.stopTone) output.stopTone();
      else output.stop();
      return;
    }
    if (output.stopMusic) output.stopMusic();
    else output.stop();
  };
  runtime.registerNative(PLAYER, "stop", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    if (player.state === PLAYER_STARTED) {
      player.state = PLAYER_PREFETCHED;
      stopPlayerChannel(player);
    }
    return undefined;
  });
  runtime.registerNative(PLAYER, "deallocate", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    stopPlayerChannel(player);
    if (player.state === PLAYER_REALIZED || player.state === PLAYER_PREFETCHED || player.state === PLAYER_STARTED) {
      player.state = PLAYER_UNREALIZED;
    }
    return undefined;
  });
  runtime.registerNative(PLAYER, "close", "()V", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    stopPlayerChannel(player);
    player.state = PLAYER_CLOSED;
    return undefined;
  });
  runtime.registerNative(
    PLAYER,
    "getControl",
    "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
    (runtime_, args) => {
      const player = playerOf(runtime_, args[0]);
      const name = runtime_.stringAt(args[1]);
      if (name === "VolumeControl") {
        return runtime_.allocateNative(VOLUME, { player });
      }
      if (name === "ToneControl") {
        return runtime_.allocateNative(TONE, { player });
      }
      return 0;
    },
  );
  runtime.registerNative(
    PLAYER,
    "getControls",
    "()[Ljavax/microedition/media/Control;",
    (runtime_, args) => {
      const array = runtime_.allocateArray("Ljavax/microedition/media/Control;", 1);
      runtime_.arrayAt(array).values[0] = runtime_.allocateNative(VOLUME, {
        player: playerOf(runtime_, args[0]),
      });
      return array;
    },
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
    // WAV 能从采样率算时长；其它格式回 TIME_UNKNOWN = -1
    if (player.duration !== undefined) return player.duration;
    const wav = player.type.includes("wav") ? decodeWav(player.data) : undefined;
    player.duration = wav ? Math.round((wav.samples.length / wav.sampleRate) * 1000) : -1;
    return player.duration;
  });
  runtime.registerNative(PLAYER, "getMediaTime", "()J", (runtime_, args) =>
    playerOf(runtime_, args[0]).mediaTime ?? 0,
  );
  runtime.registerNative(PLAYER, "setMediaTime", "(J)J", (runtime_, args) => {
    const player = playerOf(runtime_, args[0]);
    // 参数是 long（hi/lo 两槽），返回设置后的时间
    player.mediaTime = args[1] * 4294967296 + (args[2] >>> 0);
    return player.mediaTime;
  });

  runtime.registerNative(PLAYER, "setLoopCount", "(I)V", (runtime_, args) => {
    playerOf(runtime_, args[0]).loop = args[1] === -1 || args[1] > 1;
    return undefined;
  });

  runtime.registerNative(VOLUME, "setLevel", "(I)I", (runtime_, args) => {
    const target = runtime_.hostAt<{ player: PlayerState }>(args[0]);
    const previous = target.player.volume;
    target.player.volume = Math.max(0, Math.min(100, args[1]));
    return previous;
  });
  runtime.registerNative(VOLUME, "getLevel", "()I", (runtime_, args) =>
    runtime_.hostAt<{ player: PlayerState }>(args[0]).player.volume,
  );
  runtime.registerNative(VOLUME, "setMute", "(Z)V", (runtime_, args) => {
    runtime_.hostAt<{ player: PlayerState }>(args[0]).player.muted = args[1] !== 0;
    return undefined;
  });
  runtime.registerNative(VOLUME, "setMute", "(Z)Z", (runtime_, args) => {
    const player = runtime_.hostAt<{ player: PlayerState }>(args[0]).player;
    const previous = player.muted;
    player.muted = args[1] !== 0;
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
}
