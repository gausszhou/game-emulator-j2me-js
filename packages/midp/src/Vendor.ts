import {
  ClassFile,
  ConstantPool,
  JavaException,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { AudioSink } from "@gausszhou/j2me-pal";
import { Graphics, JavaError } from "./Graphics.ts";
import { Image } from "./Image.ts";
import { decodeWav } from "./Media.ts";

const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const FULL_CANVAS = "com/nokia/mid/ui/FullCanvas";
const DIRECT_UTILS = "com/nokia/mid/ui/DirectUtils";
const DIRECT_GRAPHICS = "com/nokia/mid/ui/DirectGraphics";
const UI = "com/nokia/mid/ui/UI";
const CANVAS = "javax/microedition/lcdui/Canvas";
const GRAPHICS = "javax/microedition/lcdui/Graphics";
const IMAGE = "javax/microedition/lcdui/Image";
const SOUND = "com/nokia/mid/sound/Sound";
const SOUND_LISTENER = "com/nokia/mid/sound/SoundListener";

const TRANS_NONE = 0;
const TRANS_MIRROR_ROT180 = 1;
const TRANS_MIRROR = 2;
const TRANS_ROT180 = 3;
const TRANS_ROT90 = 5;
const TRANS_ROT270 = 6;

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(name: string, superName: string, methods: MethodInfo[], fields: FieldInfo[] = []): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    methods,
    fields,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

interface SoundState {
  data: Uint8Array;
  type: number;
  state: number;
  gain: number;
  listener: number;
  playing: boolean;
}

function arrayBytes(runtime: Runtime, handle: number): Uint8Array {
  if (handle === 0) return new Uint8Array(0);
  const values = runtime.arrayAt(handle).values;
  return Uint8Array.from(values, (value) => value & 0xff);
}

/** Nokia UI API 的最小垫片：FullCanvas / DirectUtils / DirectGraphics / UI / Sound。 */
export function installVendor(runtime: Runtime, audio?: AudioSink): void {
  if (runtime.getClass(FULL_CANVAS)) return;
  runtime.defineCoreClass(classDef(FULL_CANVAS, CANVAS, [nativeMethod("<init>", "()V")]));
  runtime.defineCoreClass(
    classDef(DIRECT_UTILS, "java/lang/Object", [
      nativeMethod("createImage", `(II)L${IMAGE};`, true),
      nativeMethod("createImage", `([BII)L${IMAGE};`, true),
      nativeMethod("getDirectGraphics", `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`, true),
    ]),
  );
  runtime.defineCoreClass(
    classDef(DIRECT_GRAPHICS, "java/lang/Object", [
      nativeMethod("drawImage", `(L${IMAGE};III)V`),
      nativeMethod("drawImage", `(L${IMAGE};IIII)V`),
      nativeMethod("setARGBColor", "(I)V"),
      nativeMethod("getAlphaComponent", "()I"),
      nativeMethod("fillTriangle", "(IIIIIIIII)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(UI, "java/lang/Object", [
      nativeMethod("getSoftkeyLabel", "(I)Ljava/lang/String;", true),
      nativeMethod("setSoftkeyLabel", "(ILjava/lang/String;)V", true),
    ]),
  );

  const throwVendorJava = (runtime_: Runtime, className: string, message: string): never => {
    const handle = runtime_.allocateObject(className);
    runtime_.setField(handle, "__message", runtime_.internString(message));
    throw new JavaException(handle);
  };
  const javaGuardedVendor = <T,>(runtime_: Runtime, run: () => T): T => {
    try {
      return run();
    } catch (error) {
      if (error instanceof JavaError) {
        throwVendorJava(runtime_, error.javaClass, error.message);
      }
      throw error;
    }
  };

  runtime.registerNative(FULL_CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(DIRECT_UTILS, "createImage", `(II)L${IMAGE};`, (runtime_, args) =>
    runtime_.allocateNative(
      IMAGE,
      javaGuardedVendor(runtime_, () => Image.createImage(args[0], args[1])),
    ),
  );
  runtime.registerNative(DIRECT_UTILS, "createImage", `([BII)L${IMAGE};`, (runtime_, args) => {
    const values = runtime_.arrayAt(args[0]).values;
    const bytes = Uint8Array.from(values.slice(args[1], args[1] + args[2]), (value) => value & 0xff);
    try {
      return runtime_.allocateNative(IMAGE, Image.createImage(bytes));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return throwVendorJava(runtime_, "java/lang/IllegalArgumentException", message);
    }
  });
  runtime.registerNative(
    DIRECT_UTILS,
    "getDirectGraphics",
    `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`,
    (runtime_, args) => runtime_.allocateNative(DIRECT_GRAPHICS, runtime_.hostAt<Graphics>(args[0])),
  );

  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};III)V`, (runtime_, args) => {
    const image = runtime_.hostAt<Image>(args[1]);
    runtime_
      .hostAt<Graphics>(args[0])
      .drawRegion(image, 0, 0, image.width, image.height, TRANS_NONE, args[2], args[3], 0);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};IIII)V`, (runtime_, args) => {
    const image = runtime_.hostAt<Image>(args[1]);
    runtime_
      .hostAt<Graphics>(args[0])
      .drawRegion(image, 0, 0, image.width, image.height, transformOf(args[4]), args[2], args[3], 0);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "setARGBColor", "(I)V", (runtime_, args) => {
    runtime_.hostAt<Graphics>(args[0]).setColor(args[1] & 0xffffff);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "getAlphaComponent", "()I", () => 255);
  runtime.registerNative(DIRECT_GRAPHICS, "fillTriangle", "(IIIIIIIII)V", () => undefined);
  runtime.registerNative(UI, "getSoftkeyLabel", "(I)Ljava/lang/String;", (runtime_) =>
    runtime_.internString(""),
  );
  runtime.registerNative(UI, "setSoftkeyLabel", "(ILjava/lang/String;)V", () => undefined);

  // Nokia Sound：不少国产 KJava/J2ME 游戏用旧版 Sound API 播放 TTL/合成音与 WAV。
  runtime.defineCoreClass(
    classDef(SOUND_LISTENER, "java/lang/Object", [
      {
        access: PUBLIC | 0x0400,
        name: "soundStateChanged",
        descriptor: `(L${SOUND};I)V`,
        attributes: [],
        code: null,
      },
    ]),
  );
  runtime.defineCoreClass(
    classDef(SOUND, "java/lang/Object", [
      nativeMethod("<init>", "([BI)V"),
      nativeMethod("getState", "()I"),
      nativeMethod("getGain", "()I"),
      nativeMethod("setGain", "(I)V"),
      nativeMethod("play", "(I)V"),
      nativeMethod("stop", "()V"),
      nativeMethod("release", "()V"),
      nativeMethod("setSoundListener", `(L${SOUND_LISTENER};)V`),
      nativeMethod("getConcurrentSoundCount", "(I)I", true),
    ]),
  );
  for (const [name, value] of [
    ["FORMAT_TONE", 1],
    ["FORMAT_WAV", 5],
    ["SOUND_STOPPED", 0],
    ["SOUND_PLAYING", 1],
    ["SOUND_UNINITIALIZED", -1],
  ] as const) {
    runtime.setStatic(runtime.staticKey(SOUND, name, "I"), value);
  }
  const soundOf = (runtime_: Runtime, handle: number): SoundState =>
    runtime_.hostAt<SoundState>(handle);
  const soundIsTone = (sound: SoundState): boolean => {
    if (sound.type === 1) return true;
    if (sound.type === 2 || sound.type === 5) return false;
    // 其它常量值兼容：能解成 WAV 就按 WAV，否则按 TTL 音序。
    return decodeWav(sound.data) === undefined;
  };
  runtime.registerNative(SOUND, "<init>", "([BI)V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      data: arrayBytes(runtime_, args[1]),
      type: args[2],
      state: 0,
      gain: 100,
      listener: 0,
      playing: false,
    } satisfies SoundState);
    return undefined;
  });
  runtime.registerNative(SOUND, "getState", "()I", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    return sound.state < 0 ? -1 : sound.playing ? 1 : 0;
  });
  runtime.registerNative(SOUND, "getGain", "()I", (runtime_, args) => soundOf(runtime_, args[0]).gain);
  runtime.registerNative(SOUND, "setGain", "(I)V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    sound.gain = Math.max(0, Math.min(100, args[1]));
    return undefined;
  });
  runtime.registerNative(SOUND, "play", "(I)V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    if (sound.state < 0 || !audio) return undefined;
    const loop = args[1] < 0 || args[1] > 1;
    sound.playing = true;
    sound.state = 1;
    if (soundIsTone(sound)) {
      audio.playTone(sound.data);
    } else {
      const wav = decodeWav(sound.data);
      if (wav) audio.playPcm(wav.samples, wav.sampleRate, loop);
      else audio.playTone(sound.data);
    }
    return undefined;
  });
  runtime.registerNative(SOUND, "stop", "()V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    if (!sound.playing) return undefined;
    sound.playing = false;
    if (sound.state >= 0) sound.state = 0;
    if (soundIsTone(sound)) {
      if (audio?.stopTone) audio.stopTone();
      else audio?.stop();
    } else {
      if (audio?.stopMusic) audio.stopMusic();
      else audio?.stop();
    }
    return undefined;
  });
  runtime.registerNative(SOUND, "release", "()V", (runtime_, args) => {
    const sound = soundOf(runtime_, args[0]);
    sound.playing = false;
    sound.state = -1;
    sound.data = new Uint8Array(0);
    return undefined;
  });
  runtime.registerNative(SOUND, "setSoundListener", `(L${SOUND_LISTENER};)V`, (runtime_, args) => {
    soundOf(runtime_, args[0]).listener = args[1];
    return undefined;
  });
  runtime.registerNative(SOUND, "getConcurrentSoundCount", "(I)I", () => 1);
}

function transformOf(manipulation: number): number {
  switch (manipulation) {
    case 90:
      return TRANS_ROT90;
    case 180:
      return TRANS_ROT180;
    case 270:
      return TRANS_ROT270;
    case 0x2000:
      return TRANS_MIRROR;
    case 0x4000:
      return TRANS_MIRROR_ROT180;
    default:
      return TRANS_NONE;
  }
}
