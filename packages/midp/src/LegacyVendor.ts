import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { AudioSink, DeviceSink } from "@gausszhou/j2me-pal";
import { decodeWav, sniffAudioType } from "./Media.ts";
import { parseMidi } from "./midi.ts";

/**
 * 老机型厂商扩展：Sprint PCS Media API 与 Samsung API 1.0。
 *
 * 只做常用类形状与复用宿主音频/设备能力的实际播放/振动映射；
 * 无对应硬件能力时按文档降级为 no-op 或明确 IOException，不伪造成功。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const SPRINT_EXCEPTION = "com/sprintpcs/media/MediaException";
const SPRINT_CLIP = "com/sprintpcs/media/Clip";
const SPRINT_PLAYER = "com/sprintpcs/media/Player";
const SPRINT_LISTENER = "com/sprintpcs/media/PlayerListener";
const SAMSUNG_AUDIO = "com/samsung/util/AudioClip";
const SAMSUNG_VIBRATION = "com/samsung/util/Vibration";
const SAMSUNG_LIGHT = "com/samsung/util/LCDLight";
const SAMSUNG_SM = "com/samsung/util/SM";
const SAMSUNG_SMS = "com/samsung/util/SMS";

interface SprintClipState {
  readonly audio?: AudioSink;
  data: Uint8Array;
  type: number;
  uri: string;
  playing: boolean;
}

interface SprintPlayerState {
  readonly audio?: AudioSink;
  clip: number;
  volume: number;
  loopCount: number;
  state: number;
  listeners: Map<number, number>;
  playerHandle: number;
}

interface SamsungAudioState {
  readonly audio?: AudioSink;
  data: Uint8Array;
  type: number;
  playing: boolean;
  paused: boolean;
}

interface SamsungSmState {
  dest: string;
  callback: string;
  data: string;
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
  fields: Record<string, number> = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: Object.keys(fields).map((name) => ({
      access: PUBLIC | STATIC | FINAL,
      name,
      descriptor: "I",
      attributes: [],
    })),
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function setInts(runtime: Runtime, className: string, values: Record<string, number>): void {
  for (const [name, value] of Object.entries(values)) {
    runtime.setStatic(runtime.staticKey(className, name, "I"), value);
  }
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function bytesOf(runtime: Runtime, handle: number): Uint8Array {
  if (handle === 0) return new Uint8Array(0);
  return Uint8Array.from(runtime.arrayAt(handle).values, (value) => value & 0xff);
}

function playBytes(audio: AudioSink | undefined, data: Uint8Array, type: string): void {
  if (!audio) return;
  const sniffed = sniffAudioType(data, type);
  if (sniffed === "audio/x-wav") {
    const wav = decodeWav(data);
    if (wav) {
      audio.playPcm(wav.samples, wav.sampleRate, false);
      return;
    }
  }
  if (sniffed === "audio/midi") {
    try {
      audio.playMidi?.(parseMidi(data), false);
      return;
    } catch {
      // fall through to tone fallback
    }
  }
  if (sniffed === "application/octet-stream") {
    audio.playTone(data);
    return;
  }
  if (audio.playEncoded) audio.playEncoded(data, sniffed, false);
  else audio.playTone(data);
}

function stopChannel(audio: AudioSink | undefined, type: string): void {
  if (!audio) return;
  if (type.includes("tone") || type.includes("mmf")) {
    if (audio.stopTone) audio.stopTone();
    else audio.stop();
  } else if (audio.stopMusic) audio.stopMusic();
  else audio.stop();
}

export function installLegacyVendor(
  runtime: Runtime,
  audio?: AudioSink,
  device?: DeviceSink,
): void {
  if (runtime.getClass(SAMSUNG_AUDIO)) return;

  // ---- Sprint PCS Media API ------------------------------------------------
  runtime.defineCoreClass(
    classDef(SPRINT_EXCEPTION, "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  );
  runtime.registerNative(SPRINT_EXCEPTION, "<init>", "()V", () => undefined);
  runtime.registerNative(SPRINT_EXCEPTION, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  runtime.defineCoreClass(
    classDef(SPRINT_LISTENER, "java/lang/Object", [
      {
        access: PUBLIC | ABSTRACT,
        name: "playerUpdate",
        descriptor: "(Lcom/sprintpcs/media/Player;Ljava/lang/String;Ljava/lang/Object;)V",
        attributes: [],
        code: null,
      },
    ]),
  );
  runtime.defineCoreClass(
    classDef(SPRINT_CLIP, "java/lang/Object", [
      nativeMethod("<init>", "([BIILjava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("play", "(II)V"),
      nativeMethod("stop", "()V"),
      nativeMethod("dispose", "()V"),
      nativeMethod("getType", "()I"),
      nativeMethod("getDuration", "()I"),
    ], { TYPE_TONE: 1, TYPE_MIDI: 2, TYPE_WAV: 3, TYPE_MP3: 4 }),
  );
  setInts(runtime, SPRINT_CLIP, { TYPE_TONE: 1, TYPE_MIDI: 2, TYPE_WAV: 3, TYPE_MP3: 4 });
  runtime.registerNative(SPRINT_CLIP, "<init>", "([BIILjava/lang/String;)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Clip 数据为 null");
    const all = bytesOf(runtime_, args[1]);
    const offset = args[2] ?? 0;
    const length = args[3] ?? 0;
    if (offset < 0 || length < 0 || offset + length > all.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "Clip 数据区间非法");
    }
    const uri = args[4] === 0 ? "" : runtime_.stringAt(args[4]);
    runtime_.setHost(args[0], {
      audio,
      data: all.slice(offset, offset + length),
      type: 0,
      uri,
      playing: false,
    } satisfies SprintClipState);
    return undefined;
  });
  runtime.registerNative(SPRINT_CLIP, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Clip URI 为 null");
    const uri = runtime_.stringAt(args[1]);
    // 支持 resource:// 读取，其余 URI 保持空剪辑但可构造。
    let data: Uint8Array = new Uint8Array(0);
    if (uri.startsWith("resource://")) {
      const path = uri.slice("resource://".length).replace(/^\/+/, "");
      data = runtime_.readResource(path) ?? new Uint8Array(0);
    }
    runtime_.setHost(args[0], {
      audio,
      data,
      type: 0,
      uri,
      playing: false,
    } satisfies SprintClipState);
    return undefined;
  });
  runtime.registerNative(SPRINT_CLIP, "play", "(II)V", (runtime_, args) => {
    const state = runtime_.hostAt<SprintClipState>(args[0]);
    if (state.data.length === 0) return undefined;
    state.playing = true;
    playBytes(state.audio, state.data, state.uri.toLowerCase().endsWith(".mmf") ? "audio/mmf" : "");
    return undefined;
  });
  runtime.registerNative(SPRINT_CLIP, "stop", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<SprintClipState>(args[0]);
    state.playing = false;
    stopChannel(state.audio, "midi");
    return undefined;
  });
  runtime.registerNative(SPRINT_CLIP, "dispose", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<SprintClipState>(args[0]);
    state.playing = false;
    state.data = new Uint8Array(0);
    return undefined;
  });
  runtime.registerNative(SPRINT_CLIP, "getType", "()I", (runtime_, args) => runtime_.hostAt<SprintClipState>(args[0]).type);
  runtime.registerNative(SPRINT_CLIP, "getDuration", "()I", (runtime_, args) => {
    const state = runtime_.hostAt<SprintClipState>(args[0]);
    if (!state.data.length) return 0;
    const sniff = sniffAudioType(state.data, "");
    if (sniff === "audio/x-wav") {
      const wav = decodeWav(state.data);
      return wav ? Math.round((wav.samples.length / wav.sampleRate) * 1000) : 0;
    }
    if (sniff === "audio/midi") {
      try {
        return Math.round(parseMidi(state.data).duration);
      } catch {
        return 0;
      }
    }
    return 0;
  });

  runtime.defineCoreClass(
    classDef(SPRINT_PLAYER, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Lcom/sprintpcs/media/Clip;)V"),
      nativeMethod("play", "(Lcom/sprintpcs/media/Clip;)V"),
      nativeMethod("stop", "()V"),
      nativeMethod("close", "()V"),
      nativeMethod("setVolume", "(I)V"),
      nativeMethod("getVolume", "()I"),
      nativeMethod("setLoopCount", "(I)V"),
      nativeMethod("getLoopCount", "()I"),
      nativeMethod("getState", "()I"),
      nativeMethod("addPlayerListener", "(Lcom/sprintpcs/media/PlayerListener;)V"),
      nativeMethod("removePlayerListener", "(Lcom/sprintpcs/media/PlayerListener;)V"),
    ], { STOPPED: 0, PLAYING: 1, ERROR: 2 }),
  );
  setInts(runtime, SPRINT_PLAYER, { STOPPED: 0, PLAYING: 1, ERROR: 2 });
  const initPlayer = (runtime_: Runtime, handle: number, clip: number): void => {
    runtime_.setHost(handle, {
      audio,
      clip,
      volume: 100,
      loopCount: 1,
      state: 0,
      listeners: new Map(),
      playerHandle: handle,
    } satisfies SprintPlayerState);
  };
  runtime.registerNative(SPRINT_PLAYER, "<init>", "()V", (runtime_, args) => {
    initPlayer(runtime_, args[0], 0);
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "<init>", "(Lcom/sprintpcs/media/Clip;)V", (runtime_, args) => {
    initPlayer(runtime_, args[0], args[1] ?? 0);
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "play", "(Lcom/sprintpcs/media/Clip;)V", (runtime_, args) => {
    const player = runtime_.hostAt<SprintPlayerState>(args[0]);
    player.clip = args[1] ?? 0;
    player.state = 1;
    if (player.clip !== 0) {
      runtime_.callVirtual(player.clip, "play", "(II)V", [player.loopCount, player.volume]);
    }
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "stop", "()V", (runtime_, args) => {
    const player = runtime_.hostAt<SprintPlayerState>(args[0]);
    player.state = 0;
    if (player.clip !== 0) runtime_.callVirtual(player.clip, "stop", "()V");
    else stopChannel(player.audio, "midi");
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "close", "()V", (runtime_, args) => {
    const player = runtime_.hostAt<SprintPlayerState>(args[0]);
    player.state = 0;
    player.clip = 0;
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "setVolume", "(I)V", (runtime_, args) => {
    const player = runtime_.hostAt<SprintPlayerState>(args[0]);
    const volume = args[1] ?? 0;
    if (volume < 0 || volume > 100) throwJava(runtime_, "java/lang/IllegalArgumentException", "音量必须在 0..100");
    player.volume = volume;
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "getVolume", "()I", (runtime_, args) => runtime_.hostAt<SprintPlayerState>(args[0]).volume);
  runtime.registerNative(SPRINT_PLAYER, "setLoopCount", "(I)V", (runtime_, args) => {
    runtime_.hostAt<SprintPlayerState>(args[0]).loopCount = args[1] ?? 1;
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "getLoopCount", "()I", (runtime_, args) => runtime_.hostAt<SprintPlayerState>(args[0]).loopCount);
  runtime.registerNative(SPRINT_PLAYER, "getState", "()I", (runtime_, args) => runtime_.hostAt<SprintPlayerState>(args[0]).state);
  runtime.registerNative(SPRINT_PLAYER, "addPlayerListener", "(Lcom/sprintpcs/media/PlayerListener;)V", (runtime_, args) => {
    const player = runtime_.hostAt<SprintPlayerState>(args[0]);
    if (args[1] !== 0) player.listeners.set(args[1], args[1]);
    return undefined;
  });
  runtime.registerNative(SPRINT_PLAYER, "removePlayerListener", "(Lcom/sprintpcs/media/PlayerListener;)V", (runtime_, args) => {
    runtime_.hostAt<SprintPlayerState>(args[0]).listeners.delete(args[1]);
    return undefined;
  });

  // ---- Samsung API 1.0 -----------------------------------------------------
  runtime.defineCoreClass(
    classDef(
      SAMSUNG_AUDIO,
      "java/lang/Object",
      [
        nativeMethod("<init>", "(I[BII)V"),
        nativeMethod("<init>", "(ILjava/lang/String;)V"),
        nativeMethod("isSupported", "()Z", true),
        nativeMethod("play", "(II)V"),
        nativeMethod("pause", "()V"),
        nativeMethod("resume", "()V"),
        nativeMethod("stop", "()V"),
      ],
      { TYPE_MMF: 1, TYPE_MP3: 2, TYPE_MIDI: 3, TYPE_WAV: 4 },
    ),
  );
  setInts(runtime, SAMSUNG_AUDIO, { TYPE_MMF: 1, TYPE_MP3: 2, TYPE_MIDI: 3, TYPE_WAV: 4 });
  runtime.registerNative(SAMSUNG_AUDIO, "<init>", "(I[BII)V", (runtime_, args) => {
    if (args[2] === 0) throwJava(runtime_, "java/lang/NullPointerException", "AudioClip 数据为 null");
    const all = bytesOf(runtime_, args[2]);
    const offset = args[3] ?? 0;
    const length = args[4] ?? 0;
    if (offset < 0 || length < 0 || offset + length > all.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "AudioClip 数据区间非法");
    }
    runtime_.setHost(args[0], {
      audio,
      type: args[1] ?? 0,
      data: all.slice(offset, offset + length),
      playing: false,
      paused: false,
    } satisfies SamsungAudioState);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_AUDIO, "<init>", "(ILjava/lang/String;)V", (runtime_, args) => {
    if (args[2] === 0) throwJava(runtime_, "java/lang/NullPointerException", "AudioClip 文件名为 null");
    const name = runtime_.stringAt(args[2]);
    const data = runtime_.readResource(name) ?? new Uint8Array(0);
    runtime_.setHost(args[0], {
      audio,
      type: args[1] ?? 0,
      data,
      playing: false,
      paused: false,
    } satisfies SamsungAudioState);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_AUDIO, "isSupported", "()Z", () => 1);
  runtime.registerNative(SAMSUNG_AUDIO, "play", "(II)V", (runtime_, args) => {
    const state = runtime_.hostAt<SamsungAudioState>(args[0]);
    const type =
      state.type === 3 ? "audio/midi" : state.type === 4 ? "audio/x-wav" : state.type === 1 ? "audio/mmf" : "audio/mpeg";
    state.playing = true;
    state.paused = false;
    if (state.data.length > 0) playBytes(state.audio, state.data, type);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_AUDIO, "pause", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<SamsungAudioState>(args[0]);
    if (state.playing) {
      state.paused = true;
      state.audio?.suspend?.();
    }
    return undefined;
  });
  runtime.registerNative(SAMSUNG_AUDIO, "resume", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<SamsungAudioState>(args[0]);
    if (state.paused) {
      state.paused = false;
      state.audio?.resume?.();
    }
    return undefined;
  });
  runtime.registerNative(SAMSUNG_AUDIO, "stop", "()V", (runtime_, args) => {
    const state = runtime_.hostAt<SamsungAudioState>(args[0]);
    state.playing = false;
    state.paused = false;
    stopChannel(state.audio, "midi");
    return undefined;
  });

  runtime.defineCoreClass(
    classDef(SAMSUNG_VIBRATION, "java/lang/Object", [
      nativeMethod("isSupported", "()Z", true),
      nativeMethod("start", "(II)V", true),
      nativeMethod("stop", "()V", true),
    ]),
  );
  runtime.registerNative(SAMSUNG_VIBRATION, "isSupported", "()Z", () => 1);
  runtime.registerNative(SAMSUNG_VIBRATION, "start", "(II)V", (_runtime, args) => {
    const duration = args[0] ?? 0;
    const strength = args[1] ?? 0;
    if (duration < 0 || strength < 0) {
      throwJava(_runtime, "java/lang/IllegalArgumentException", "Vibration 参数不能为负");
    }
    device?.startVibra?.(0, duration);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_VIBRATION, "stop", "()V", () => {
    device?.stopVibra?.();
    return undefined;
  });

  runtime.defineCoreClass(
    classDef(SAMSUNG_LIGHT, "java/lang/Object", [
      nativeMethod("isSupported", "()Z", true),
      nativeMethod("on", "(I)V", true),
      nativeMethod("off", "()V", true),
    ]),
  );
  runtime.registerNative(SAMSUNG_LIGHT, "isSupported", "()Z", () => 1);
  runtime.registerNative(SAMSUNG_LIGHT, "on", "(I)V", (_runtime, args) => {
    const duration = args[0] ?? 0;
    if (duration < 0) throwJava(_runtime, "java/lang/IllegalArgumentException", "LCDLight 时长不能为负");
    device?.setLights?.(1, 100);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_LIGHT, "off", "()V", () => {
    device?.setLights?.(0, 0);
    return undefined;
  });

  runtime.defineCoreClass(
    classDef(SAMSUNG_SM, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V"),
      nativeMethod("getCallbackAddress", "()Ljava/lang/String;"),
      nativeMethod("setCallbackAddress", "(Ljava/lang/String;)V"),
      nativeMethod("getData", "()Ljava/lang/String;"),
      nativeMethod("setData", "(Ljava/lang/String;)V"),
      nativeMethod("getDestAddress", "()Ljava/lang/String;"),
      nativeMethod("setDestAddress", "(Ljava/lang/String;)V"),
    ]),
  );
  runtime.registerNative(SAMSUNG_SM, "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], { dest: "", callback: "", data: "" } satisfies SamsungSmState);
    return undefined;
  });
  runtime.registerNative(SAMSUNG_SM, "<init>", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      dest: args[1] === 0 ? "" : runtime_.stringAt(args[1]),
      callback: args[2] === 0 ? "" : runtime_.stringAt(args[2]),
      data: args[3] === 0 ? "" : runtime_.stringAt(args[3]),
    } satisfies SamsungSmState);
    return undefined;
  });
  for (const [method, field] of [
    ["getCallbackAddress", "callback"],
    ["getData", "data"],
    ["getDestAddress", "dest"],
  ] as const) {
    runtime.registerNative(SAMSUNG_SM, method, "()Ljava/lang/String;", (runtime_, args) =>
      runtime_.internString((runtime_.hostAt<SamsungSmState>(args[0])[field] as string) ?? ""),
    );
  }
  for (const [method, field] of [
    ["setCallbackAddress", "callback"],
    ["setData", "data"],
    ["setDestAddress", "dest"],
  ] as const) {
    runtime.registerNative(SAMSUNG_SM, method, "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.hostAt<SamsungSmState>(args[0])[field] = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
      return undefined;
    });
  }

  runtime.defineCoreClass(
    classDef(SAMSUNG_SMS, "java/lang/Object", [
      nativeMethod("isSupported", "()Z", true),
      nativeMethod("send", "(Lcom/samsung/util/SM;)V", true),
    ]),
  );
  runtime.registerNative(SAMSUNG_SMS, "isSupported", "()Z", () => 0);
  runtime.registerNative(SAMSUNG_SMS, "send", "(Lcom/samsung/util/SM;)V", (runtime_) => {
    throwJava(runtime_, "java/io/IOException", "SMS 发送不可用");
  });
}
