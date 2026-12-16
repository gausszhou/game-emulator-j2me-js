/**
 * 平台抽象层（PAL）：宿主必须提供的最小能力集。
 *
 * 这一层的存在只为回答一个问题：**换一个宿主（浏览器 / Node / Electron），
 * 需要改哪些代码？** 答案应该是「只实现这几个接口，一行平台代码都不用碰核心」。
 *
 * 三条硬规则：
 * 1. `pal` 不依赖任何其它包（纯接口 + 纯数据结构）；
 * 2. `midp` 只依赖 `pal` 的接口，不认识任何具体宿主；
 * 3. 宿主（`apps/web`、未来的 `apps/node`）只实现 `pal`，不反向被类库依赖。
 *
 * 由 `packages/jvm/test/layering.test.ts` 强制。
 */

/** 渲染目标：一块 RGBA 像素内存。 */
export interface RgbaSurface {
  readonly width: number;
  readonly height: number;
  /** 每像素 4 字节（R、G、B、A，0–255），行优先。 */
  readonly pixels: Uint8ClampedArray;
}

/** 平台时钟。浏览器与 Node 都用 `Date.now`，但接口化后便于测试注入假时间。 */
export interface Clock {
  now(): number;
}

/** 一条 MIDI 音符，已换算成绝对时间。 */
export interface MidiNote {
  readonly at: number;
  readonly duration: number;
  readonly pitch: number;
  readonly velocity: number;
  readonly program: number;
  readonly channel: number;
}

/** 一首解析好的 MIDI。 */
export interface MidiSong {
  readonly notes: readonly MidiNote[];
  readonly duration: number;
  readonly channelVolume: Readonly<Record<number, number>>;
}

/**
 * 音频输出。
 *
 * 所有方法都必须**非阻塞**：宿主内部排队播放，不能卡住解释器。
 * 没有音频设备的宿主可以实现空方法。
 */
export interface AudioSink {
  /** 线性 PCM（单声道）。 */
  playPcm(samples: Float32Array, sampleRate: number, loop: boolean): void;
  /** Nokia 的 tone sequence（TTL 字节）。 */
  playTone(sequence: Uint8Array): void;
  /**
   * 单个音符（`Manager.playTone(note, duration, volume)`）。
   *
   * 这条不能塞进 `playTone`：那个接口收的是 TTL 字节流，把「频率 + 音量」两个字节
   * 直接喂进去会被当命令解析，听起来是杂音或干脆没声。
   */
  playBeep?(frequency: number, durationMs: number, volume: number): void;
  /** 解析后的 MIDI；不支持时可以不实现。 */
  playMidi?(song: MidiSong, loop: boolean): void;
  /**
   * 播放宿主能解码的编码音频（MP3/AAC/MP4/Ogg/FLAC 等）。
   *
   * 核心只负责识别格式与播放器状态，具体解码交给宿主（浏览器用
   * `decodeAudioData`）。不实现时编码格式保持静音并记录诊断，不阻塞游戏。
   */
  playEncoded?(data: Uint8Array, contentType: string, loop: boolean): void;
  /** 宿主声明是否支持某个音频 MIME；不实现表示由宿主自由决定。 */
  supportsContentType?(contentType: string): boolean;
  /** 停止一切正在播放的声音。 */
  stop(): void;
  /**
   * 挂起输出（应用切到后台）：冻结当前音频时钟并保留播放状态，不销毁音源。
   * 不实现时等价于无操作。
   */
  suspend?(): void;
  /** 恢复输出（应用切回前台）。不实现时等价于无操作。 */
  resume?(): void;
  /**
   * 只停背景音乐（PCM / MIDI）。
   *
   * 游戏里 BGM 与音效是两条独立的声道：停掉一个音效播放器不能把 BGM 一起掐了，
   * 否则音乐会随着每一次按键、每一次攻击声中断——听起来就是「声音断断续续」。
   * 不实现时退化为 `stop()`。
   */
  stopMusic?(): void;
  /** 只停音效（tone sequence / `Manager.playTone`）；不实现时退化为 `stop()`。 */
  stopTone?(): void;
}

/**
 * 可选设备能力（振动/灯光/电量）。
 *
 * Nokia `DeviceControl` 等厂商 API 映射到这里；宿主不支持时省略对应方法，
 * MIDP 侧静默降级为 no-op，不抛异常打断游戏。
 */
export interface DeviceSink {
  setLights?(num: number, level: number): void;
  flashLights?(durationMs: number): void;
  startVibra?(frequency: number, durationMs: number): void;
  stopVibra?(): void;
  getBatteryLevel?(): number;
}
export type VibrationSink = DeviceSink;
export type DeviceControlSink = DeviceSink;

/** 一份可持久化的 RecordStore 快照。 */
export interface PersistedStore {
  /** 快照格式版本，后续迁移用。 */
  version?: number;
  nextId: number;
  lastModified: number;
  records: ReadonlyArray<{ id: number; data: number[] }>;
}

/**
 * RMS 存储。浏览器可用 `localStorage` / IndexedDB，Node 可用文件系统。
 *
 * 键是 RecordStore 名；实现必须保证 `save` 后 `load` 能读回同一份数据。
 */
export interface RecordStorage {
  load(name: string): PersistedStore | undefined;
  save(name: string, store: PersistedStore): void;
  remove(name: string): void;
  list(): string[];
}

/** 一个持久化的虚拟文件（JSR-75 FileConnection / MMAPI file:// 共用）。 */
export interface PersistedVirtualFile {
  path: string;
  bytes: number[];
  lastModified: number;
  hidden: boolean;
  readOnly: boolean;
}

/** 虚拟文件系统快照；宿主存储适配器只需要处理这个可 JSON 序列化的形状。 */
export interface PersistedFileSystem {
  version?: number;
  dirs: string[];
  files: PersistedVirtualFile[];
}

/**
 * JSR-75 虚拟盘持久化适配器。
 *
 * `name` 用于区分不同应用/宿主命名空间（浏览器直接模式为 `direct`，
 * OS 多任务按应用 uid 隔离）。未注入时 FileConnection 保持纯内存虚拟盘。
 */
export interface FileStorage {
  load(name: string): PersistedFileSystem | undefined;
  save(name: string, snapshot: PersistedFileSystem): void;
  remove(name: string): void;
}

/** 诊断日志的去处。宿主可打到 console、文件或远端。 */
export interface LogSink {
  write(level: "info" | "warn" | "error", message: string): void;
}

/**
 * 一个完整宿主需要提供的能力。
 *
 * 只需要渲染的宿主可以不实现 `audio` / `storage`（MIDP 会退化为静音与内存存档）。
 */
export interface Platform {
  readonly screen: RgbaSurface;
  readonly clock?: Clock;
  readonly audio?: AudioSink;
  readonly storage?: RecordStorage;
  readonly log?: LogSink;
}

export { Surface } from "./Surface.ts";
