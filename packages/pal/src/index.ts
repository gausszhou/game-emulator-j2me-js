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

/** 一个持久化的虚拟目录元数据（可选；旧快照缺省时按默认元数据恢复）。 */
export interface PersistedVirtualDirectory {
  path: string;
  lastModified: number;
  hidden: boolean;
  readOnly: boolean;
}

/** 虚拟文件系统快照；宿主存储适配器只需要处理这个可 JSON 序列化的形状。 */
export interface PersistedFileSystem {
  version?: number;
  dirs: string[];
  dirMetadata?: PersistedVirtualDirectory[];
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

/** 一条持久化的 PIM 字段值（字符串/字符串数组/数字/二进制字节）。 */
export interface PersistedPimValue {
  value: number | string | Array<string | null> | number[];
  attributes: number;
}

/** 一条持久化的 PIM 联系人记录。 */
export interface PersistedPimItem {
  fields: Array<{ field: number; values: PersistedPimValue[] }>;
  categories: string[];
  committed: boolean;
}

/** 一类持久化 PIM 列表（联系人 / 事件 / 待办共用联系人字段形状）。 */
export interface PersistedPimList {
  categories: string[];
  items: PersistedPimItem[];
}

/**
 * 一个命名空间的 PIM 快照（JSR-75 CONTACT_LIST / EVENT_LIST / TODO_LIST）。
 *
 * `categories` / `items` 保持为联系人列表字段以兼容既有快照；events / todos 可选。
 */
export interface PersistedPimStore {
  version?: number;
  categories: string[];
  items: PersistedPimItem[];
  events?: PersistedPimList;
  todos?: PersistedPimList;
}

/**
 * JSR-75 PIM 联系人持久化适配器。
 *
 * 映射关系与 `FileStorage` / `RecordStorage` 一致：`name` 为应用或宿主命名空间，
 * 默认命名空间由宿主按应用 uid 隔离。
 */
export interface PimStorage {
  load(name: string): PersistedPimStore | undefined;
  save(name: string, snapshot: PersistedPimStore): void;
  remove(name: string): void;
}

/** 一个可被 JSR-82 发现的远端蓝牙设备。 */
export interface BluetoothDeviceInfo {
  /** 12 位十六进制地址（可带冒号/短横线）。 */
  address: string;
  friendlyName: string;
  majorClass?: number;
  minorClass?: number;
  serviceClasses?: number;
  trusted?: boolean;
  authenticated?: boolean;
  encrypted?: boolean;
}

/** 一条蓝牙服务记录（可用于服务发现结果与本地注册）。 */
export interface BluetoothServiceInfo {
  /** 例如 `btspp://001122334455:1;name=SPP`。 */
  url: string;
  deviceAddress?: string;
  serviceClasses?: number;
  attributes?: ReadonlyArray<{ id: number; value: string | number | boolean }>;
}

/** 宿主注入的蓝牙流通道（Inquiry/ServiceRecord/Connector btspp 共用）。 */
export interface BluetoothStream {
  /** 连接建立后可读入的数据；不提供视为空流。 */
  input?: Uint8Array;
  /** MIDlet 写出数据时回调。 */
  onWrite?(bytes: Uint8Array): void;
}

/**
 * JSR-82 蓝牙宿主后端。
 *
 * 浏览器/Node 默认没有无线电；宿主可注入该接口提供本地设备信息、发现结果、
 * 服务注册和 `btspp://` 连接，核心不访问真实硬件。
 */
export interface BluetoothBackend {
  readonly address: string;
  readonly friendlyName: string;
  readonly powerOn?: boolean;
  readonly deviceClass?: { major: number; minor: number; service: number };
  readonly discoverable?: number;
  readonly devices?: readonly BluetoothDeviceInfo[];
  readonly services?: readonly BluetoothServiceInfo[];
  setDiscoverable?(mode: number): boolean;
  getProperty?(name: string): string | undefined;
  setProperty?(name: string, value: string): boolean;
  registerService?(record: BluetoothServiceInfo): void;
  unregisterService?(url: string): void;
  openConnection?(url: string, mode: number): BluetoothStream | undefined;
}

/** 传感器单个通道描述。_dataType_ 使用 `ChannelInfo.TYPE_*` 数值。 */
export interface SensorChannelDescriptor {
  name: string;
  unit: string;
  dataType: number;
  scale?: number;
  range?: {
    smallest: number;
    largest: number;
    resolution: number;
    smallestExclusive?: boolean;
    largestExclusive?: boolean;
  };
}

/** 一次传感器采样：`values` 按通道名给出数值。 */
export interface SensorSample {
  timestamp?: number;
  valid?: boolean;
  values: Readonly<Record<string, number>>;
}

/** 一个可由 JSR-256 SensorManager 发现的传感器。 */
export interface SensorDescriptor {
  url: string;
  description: string;
  model?: number;
  quantity: string;
  context?: number;
  connectionType?: number;
  vendor?: string;
  latency?: number;
  maxRate?: number;
  availabilityPushSupported?: boolean;
  conditionPushSupported?: boolean;
  channels: readonly SensorChannelDescriptor[];
  /** 采样函数；SensorConnection.start 后由宿主事件队列周期调用。 */
  poll?(): SensorSample | undefined;
}

/** JSR-256 传感器宿主后端。 */
export interface SensorProvider {
  sensors(): readonly SensorDescriptor[];
  find?(url: string): SensorDescriptor | undefined;
}

/** WMA MultipartMessage 的单个 MessagePart 的宿主数据形状。 */
export interface MessagingGatewayMessagePart {
  contentID?: string;
  contentLocation?: string;
  contentType?: string;
  data?: Uint8Array | readonly number[];
  headers?: Readonly<Record<string, string>>;
}

/** WMA 网关消息（文本/二进制/多部分统一形状）。 */
export interface MessagingGatewayMessage {
  address: string;
  /** 协议名；缺省由 address 的 scheme 推断。 */
  protocol?: "sms" | "mms" | "cbs";
  /** 目标端口；缺省由 address 的 `:port` 后缀解析。 */
  port?: number;
  type: "text" | "binary" | "multipart";
  text?: string;
  payload?: Uint8Array;
  /** multipart 消息的 parts；收发时保留 contentID/contentLocation/contentType/字节与头部。 */
  parts?: readonly MessagingGatewayMessagePart[];
  /** multipart 消息的标题与内容类型。 */
  subject?: string;
  contentType?: string;
  timestamp?: number;
  headers?: Readonly<Record<string, string>>;
}

/** JSR-120/205 运营商消息宿主网关；默认未注入时走 Runtime 本地回环。 */
export interface MessagingGateway {
  send(message: MessagingGatewayMessage): void;
  /** 每次事件队列派发时轮询待投递的入站消息。 */
  receive?(): readonly MessagingGatewayMessage[] | MessagingGatewayMessage | undefined;
}

/** 一条有序的 HTTP 头字段。 */
export type NetworkHeader = readonly [name: string, value: string];

export interface NetworkRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: readonly NetworkHeader[];
  readonly body?: Uint8Array;
  /** 单次请求/响应的总预算；缺省由宿主决定默认值。 */
  readonly timeoutMs?: number;
}

export interface NetworkResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: readonly NetworkHeader[];
  /** 第一版由宿主把响应体完整缓冲后交给 MIDP 同步流。 */
  readonly body: Uint8Array;
  /** 重定向后的最终 URL。 */
  readonly url: string;
}

export type NetworkErrorKind =
  | "denied"
  | "timeout"
  | "network"
  | "tls"
  | "too-large"
  | "unsupported";

/** 宿主网络失败分类；MIDP 据此映射 SecurityException / IOException 等。 */
export class NetworkError extends Error {
  readonly kind: NetworkErrorKind;

  constructor(kind: NetworkErrorKind, message: string) {
    super(message);
    this.name = "NetworkError";
    this.kind = kind;
  }
}

export interface NetworkOperation {
  readonly response: Promise<NetworkResponse>;
  /** 取消在途请求；实现必须让 `response` 最终拒绝。 */
  cancel(): void;
}

/**
 * 一次等待中的联网授权询问。
 *
 * `decision` 兑现表示允许，拒绝表示用户拒绝、被撤销或会话结束；`cancel()`
 * 供解释器在 `Thread.interrupt`、连接/会话销毁时撤销仍停留在用户面前的询问。
 * 若 `decision` 尚未完成，实现必须保证 `cancel()` 使其最终拒绝；`cancel()`
 * 可重复调用，已经完成的结果不再改变。
 */
export interface NetworkAuthorization {
  readonly decision: Promise<void>;
  cancel(): void;
}

/**
 * 宿主网络后端（按 ADR-0048 由宿主按运行中的应用绑定）。
 *
 * `authorize` 在 `Connector.open` 阶段询问权限；`request` 只负责一次完整
 * 请求并返回可取消的操作。`close` 由宿主在会话销毁时调用，负责取消该会话
 * 尚未完成的授权询问与在途请求；它必须幂等，并且之后不能再把迟到结果交给
 * 已经结束的会话。三者都只接受/返回纯数据，不暴露宿主运行时类型。
 */
export interface NetworkBackend {
  authorize(url: string): NetworkAuthorization;
  request(request: NetworkRequest): NetworkOperation;
  /** 会话销毁时的清理钩子；取消未决授权与在途请求，幂等。 */
  close?(): void;
}

/** 视频帧（RGBA）。 */
export interface MediaVideoFrame {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

/** MMAPI 视频/录制宿主后端（可选）。 */
export interface MediaBackend {
  /** 返回当前视频帧（用于源尺寸与 PNG 截图）。 */
  videoFrame?(locator: string, contentType: string): MediaVideoFrame | undefined;
  /** 可选：返回视频总时长（毫秒）；未知或不实现时 Player.getDuration 返回 TIME_UNKNOWN。 */
  videoDurationMs?(locator: string, contentType: string): number | undefined;
  /** 宿主可直接提供截图编码（PNG/JPEG）；不实现则用 videoFrame 编 PNG。 */
  videoSnapshot?(locator: string, contentType: string, imageType: string): Uint8Array | undefined;
  /** 播放器进入 STARTED 时通知宿主开始/恢复视频源播放。 */
  videoStart?(locator: string, contentType: string): void;
  /** 播放器离开 STARTED（stop/deallocate/close/播放结束）时通知宿主暂停或释放视频源。 */
  videoStop?(locator: string, contentType: string): void;
  /** Player.setMediaTime 对视频跳转时通知宿主。 */
  videoSeek?(locator: string, contentType: string, timeMs: number): void;
  /** 可采集的内容类型列表（例如 `["video/3gpp"]`）；不实现则不支持 `capture://`。 */
  captureContentTypes?(): readonly string[];
  /** 把 `capture://...` 定位器解析为内容类型；undefined 表示不支持该采集源。 */
  captureContentType?(locator: string): string | undefined;
  /** RecordControl.startRecord 时通知宿主开始录制。 */
  startRecording?(info: { locator: string; contentType: string }): void;
  /** RecordControl.stopRecord 时取回录制字节。 */
  stopRecording?(info: {
    locator: string;
    contentType: string;
    sizeLimit: number;
  }): Uint8Array | undefined;
}

/** 宿主注入的可选硬件/服务能力集合（DisplayHost 构造时传入）。 */
export interface HostServices {
  readonly bluetooth?: BluetoothBackend;
  readonly sensor?: SensorProvider;
  readonly messaging?: MessagingGateway;
  readonly media?: MediaBackend;
  readonly network?: NetworkBackend;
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
