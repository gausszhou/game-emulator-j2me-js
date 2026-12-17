import type {
  BluetoothBackend,
  BluetoothDeviceInfo,
  BluetoothServiceInfo,
  BluetoothStream,
  HostServices,
  MediaBackend,
  MediaVideoFrame,
  MessagingGateway,
  SensorChannelDescriptor,
  SensorDescriptor,
  SensorProvider,
  SensorSample,
} from "@gausszhou/j2me";

/**
 * 浏览器默认硬件/服务映射（ADR-0024）。
 *
 * 只在浏览器 API 存在时启用对应能力，不伪造设备：
 * - 传感器：DeviceMotion / DeviceOrientation 事件（无事件时不产生采样）；
 * - 摄像头：`capture://video` 经 `getUserMedia` 取帧，`MediaRecorder` 尽力录制；
 * - 蓝牙：只暴露用户已授权 / 主动请求的 Web Bluetooth 设备；
 * - 消息：浏览器没有运营商短信 API，默认不注入 `MessagingGateway`。
 *
 * 所有适配器都不在加载时弹权限框：摄像头在 MIDlet 真正 start 采集播放器时才请求，
 * 蓝牙只有调用 `requestDevice()`（必须由用户手势触发）才会弹选择器。
 */

export interface BrowserHostServicesOptions {
  /** 注入自定义蓝牙后端；false 关闭默认蓝牙映射。 */
  readonly bluetooth?: boolean | BluetoothBackend;
  /** 注入自定义传感器后端；false 关闭默认传感器映射。 */
  readonly sensor?: boolean | SensorProvider;
  /** 注入自定义媒体后端；false 关闭默认媒体映射。 */
  readonly media?: boolean | MediaBackend;
  /** 浏览器没有短信 API，需显式注入消息网关。 */
  readonly messaging?: MessagingGateway;
  /** 测试/非浏览器环境可注入替代对象。 */
  readonly navigator?: unknown;
  readonly document?: unknown;
  readonly window?: unknown;
  readonly MediaRecorder?: unknown;
}

interface EventTargetLike {
  addEventListener(type: string, listener: (event: never) => void): void;
}

function resolveNavigator(override?: unknown): Record<string, unknown> | undefined {
  if (override) return override as Record<string, unknown>;
  const nav = (globalThis as { navigator?: unknown }).navigator;
  return nav ? (nav as Record<string, unknown>) : undefined;
}

function resolveDocument(override?: unknown): Record<string, unknown> | undefined {
  if (override) return override as Record<string, unknown>;
  const doc = (globalThis as { document?: unknown }).document;
  return doc ? (doc as Record<string, unknown>) : undefined;
}

function resolveWindow(override?: unknown): EventTargetLike | undefined {
  if (override) return override as EventTargetLike;
  const win = (globalThis as { window?: unknown }).window;
  return win && typeof (win as EventTargetLike).addEventListener === "function"
    ? (win as EventTargetLike)
    : undefined;
}

// ---------------------------------------------------------------------------
// JSR-256 传感器：DeviceMotion / DeviceOrientation
// ---------------------------------------------------------------------------

interface BrowserSensorOptions {
  readonly window?: unknown;
}

const ACCEL_RANGE = { smallest: -50, largest: 50, resolution: 0.001 };

export function createBrowserSensorProvider(options: BrowserSensorOptions = {}): SensorProvider {
  const target = resolveWindow(options.window);
  const channels: SensorChannelDescriptor[] = [
    { name: "axis_x", unit: "m/s^2", dataType: 1, scale: 1, range: ACCEL_RANGE },
    { name: "axis_y", unit: "m/s^2", dataType: 1, scale: 1, range: ACCEL_RANGE },
    { name: "axis_z", unit: "m/s^2", dataType: 1, scale: 1, range: ACCEL_RANGE },
  ];
  const angularChannels: SensorChannelDescriptor[] = [
    { name: "axis_x", unit: "rad/s", dataType: 1, scale: 1, range: { smallest: -35, largest: 35, resolution: 0.001 } },
    { name: "axis_y", unit: "rad/s", dataType: 1, scale: 1, range: { smallest: -35, largest: 35, resolution: 0.001 } },
    { name: "axis_z", unit: "rad/s", dataType: 1, scale: 1, range: { smallest: -35, largest: 35, resolution: 0.001 } },
  ];
  const orientationChannels: SensorChannelDescriptor[] = [
    { name: "azimuth", unit: "deg", dataType: 1, scale: 1, range: { smallest: -180, largest: 360, resolution: 0.01 } },
    { name: "pitch", unit: "deg", dataType: 1, scale: 1, range: { smallest: -180, largest: 180, resolution: 0.01 } },
    { name: "roll", unit: "deg", dataType: 1, scale: 1, range: { smallest: -180, largest: 180, resolution: 0.01 } },
  ];

  let latestAcceleration: SensorSample | undefined;
  let latestAngular: SensorSample | undefined;
  let latestOrientation: SensorSample | undefined;

  if (target) {
    target.addEventListener("devicemotion", ((event: {
      accelerationIncludingGravity?: { x: number | null; y: number | null; z: number | null } | null;
      acceleration?: { x: number | null; y: number | null; z: number | null } | null;
      rotationRate?: { alpha: number | null; beta: number | null; gamma: number | null } | null;
      timeStamp?: number;
    }) => {
      const accel = event.accelerationIncludingGravity ?? event.acceleration;
      if (accel) {
        latestAcceleration = {
          timestamp: Math.round(event.timeStamp ?? Date.now()),
          valid: true,
          values: {
            axis_x: accel.x ?? 0,
            axis_y: accel.y ?? 0,
            axis_z: accel.z ?? 0,
          },
        };
      }
      const rotation = event.rotationRate;
      if (rotation) {
        const toRadians = (value: number | null | undefined): number =>
          ((value ?? 0) * Math.PI) / 180;
        latestAngular = {
          timestamp: Math.round(event.timeStamp ?? Date.now()),
          valid: true,
          values: {
            axis_x: toRadians(rotation.beta),
            axis_y: toRadians(rotation.gamma),
            axis_z: toRadians(rotation.alpha),
          },
        };
      }
    }) as (event: never) => void);
    target.addEventListener("deviceorientation", ((event: {
      alpha: number | null;
      beta: number | null;
      gamma: number | null;
      timeStamp?: number;
    }) => {
      latestOrientation = {
        timestamp: Math.round(event.timeStamp ?? Date.now()),
        valid: true,
        values: {
          azimuth: event.alpha ?? 0,
          pitch: event.beta ?? 0,
          roll: event.gamma ?? 0,
        },
      };
    }) as (event: never) => void);
  }

  const sensors: SensorDescriptor[] = [
    {
      url: "sensor:acceleration;context=ambient",
      description: "Device acceleration",
      quantity: "acceleration",
      context: 1,
      connectionType: 2,
      vendor: "Browser",
      latency: 16,
      maxRate: 60,
      channels,
      poll: () => latestAcceleration,
    },
    {
      url: "sensor:angular_velocity;context=ambient",
      description: "Device angular velocity",
      quantity: "angular_velocity",
      context: 1,
      connectionType: 2,
      vendor: "Browser",
      latency: 16,
      maxRate: 60,
      channels: angularChannels,
      poll: () => latestAngular,
    },
    {
      url: "sensor:orientation;context=ambient",
      description: "Device orientation",
      quantity: "orientation",
      context: 1,
      connectionType: 2,
      vendor: "Browser",
      latency: 16,
      maxRate: 60,
      channels: orientationChannels,
      poll: () => latestOrientation,
    },
  ];

  return {
    sensors: () => (target ? sensors : []),
    find: (url) => (target ? sensors.find((sensor) => sensor.url === url) : undefined),
  };
}

// ---------------------------------------------------------------------------
// 媒体：MediaDevices 摄像头采集 / MediaRecorder 录制
// ---------------------------------------------------------------------------

interface MediaTrackLike {
  stop?(): void;
}

interface MediaStreamLike {
  getTracks?(): MediaTrackLike[];
  getVideoTracks?(): MediaTrackLike[];
}

interface VideoElementLike {
  srcObject?: unknown;
  src?: string;
  muted?: boolean;
  playsInline?: boolean;
  autoplay?: boolean;
  videoWidth?: number;
  videoHeight?: number;
  readyState?: number;
  duration?: number;
  paused?: boolean;
  currentTime?: number;
  play?(): Promise<void> | void;
  pause?(): void;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

interface CanvasLike {
  width: number;
  height: number;
  getContext(type: string): unknown;
}

interface MediaRecorderLike {
  state?: string;
  ondataavailable?: ((event: { data: unknown }) => void) | null;
  onstop?: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
  requestData?(): void;
}

interface MediaRecorderCtor {
  new (stream: MediaStreamLike, options?: { mimeType?: string }): MediaRecorderLike;
  isTypeSupported?(type: string): boolean;
}

interface MediaDevicesLike {
  getUserMedia?(constraints: { video?: boolean | Record<string, unknown>; audio?: boolean }): Promise<MediaStreamLike>;
}

interface BrowserMediaOptions {
  readonly navigator?: unknown;
  readonly document?: unknown;
  readonly MediaRecorder?: unknown;
}

interface MediaSourceState {
  locator: string;
  contentType: string;
  video?: VideoElementLike;
  stream?: MediaStreamLike;
  canvas?: CanvasLike;
  recorder?: MediaRecorderLike;
  chunks: Uint8Array[];
  mimeType?: string;
  started: boolean;
  starting?: Promise<void>;
}

function toBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  return undefined;
}

export function createBrowserMediaBackend(options: BrowserMediaOptions = {}): MediaBackend {
  const nav = resolveNavigator(options.navigator);
  const doc = resolveDocument(options.document);
  const mediaDevices = nav?.mediaDevices as MediaDevicesLike | undefined;
  const RecorderCtor =
    (options.MediaRecorder as MediaRecorderCtor | undefined) ??
    ((globalThis as { MediaRecorder?: unknown }).MediaRecorder as MediaRecorderCtor | undefined);
  const sources = new Map<string, MediaSourceState>();

  const supportsCapture = Boolean(mediaDevices?.getUserMedia);
  const createVideoElement = (): VideoElementLike | undefined => {
    if (!doc || typeof doc.createElement !== "function") return undefined;
    return (doc as { createElement(name: string): unknown }).createElement("video") as VideoElementLike;
  };
  const createCanvas = (): CanvasLike | undefined => {
    if (!doc || typeof doc.createElement !== "function") return undefined;
    const canvas = (doc as { createElement(name: string): unknown }).createElement("canvas") as CanvasLike;
    return canvas && typeof canvas.getContext === "function" ? canvas : undefined;
  };
  const stateOf = (locator: string, contentType: string): MediaSourceState => {
    let state = sources.get(locator);
    if (!state) {
      state = { locator, contentType, chunks: [], started: false };
      sources.set(locator, state);
    }
    return state;
  };
  const ensureVideo = (state: MediaSourceState): VideoElementLike | undefined => {
    if (state.video) return state.video;
    const video = createVideoElement();
    if (!video) return undefined;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    state.video = video;
    return video;
  };
  const ensureSource = (state: MediaSourceState): Promise<void> => {
    if (state.video && (state.stream || state.video.src)) return Promise.resolve();
    if (state.starting) return state.starting;
    const video = ensureVideo(state);
    if (!video) return Promise.resolve();
    const locator = state.locator;
    const start =
      /^capture:\/\//i.test(locator)
        ? (async () => {
            if (!mediaDevices?.getUserMedia) throw new Error("浏览器不支持 getUserMedia");
            const stream = await mediaDevices.getUserMedia({ video: true, audio: false });
            state.stream = stream;
            video.srcObject = stream;
            await video.play?.();
          })()
        : (async () => {
            if (!/^(https?|blob|data):/i.test(locator)) return;
            video.src = locator;
            await video.play?.();
          })();
    state.starting = start
      .catch((error: unknown) => {
        state.starting = undefined;
        throw error;
      })
      .then(() => {
        state.starting = undefined;
      });
    // 后台启动失败不产生未处理拒绝；videoFrame 会保持 undefined。
    state.starting.catch(() => undefined);
    return state.starting;
  };

  const chooseMimeType = (contentType: string): string | undefined => {
    const supported = (type: string): boolean =>
      !RecorderCtor?.isTypeSupported || RecorderCtor.isTypeSupported(type);
    const candidates = contentType.toLowerCase().startsWith("video/3gpp")
      ? ["video/3gpp", "video/mp4", "video/webm;codecs=vp8", "video/webm"]
      : ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
    return candidates.find((type) => supported(type));
  };
  const pushChunk = (state: MediaSourceState, data: unknown): void => {
    const direct = toBytes(data);
    if (direct) {
      state.chunks.push(direct);
      return;
    }
    const blob = data as { arrayBuffer?: () => Promise<ArrayBuffer> } | null;
    if (blob && typeof blob.arrayBuffer === "function") {
      void blob
        .arrayBuffer()
        .then((buffer) => {
          state.chunks.push(new Uint8Array(buffer));
        })
        .catch(() => undefined);
    }
  };
  const concatChunks = (chunks: readonly Uint8Array[]): Uint8Array => {
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  };

  return {
    captureContentTypes: () => (supportsCapture ? ["video/3gpp"] : []),
    captureContentType: (locator) => {
      if (!supportsCapture) return undefined;
      return /^capture:\/\/video(?:[?;/]|$)/i.test(locator) || /^capture:\/\/video$/i.test(locator)
        ? "video/3gpp"
        : undefined;
    },
    videoStart: (locator, contentType) => {
      const state = stateOf(locator, contentType);
      state.started = true;
      void ensureSource(state).then(() => {
        if (state.started) void state.video?.play?.();
      });
    },
    videoStop: (locator, contentType) => {
      const state = sources.get(locator) ?? stateOf(locator, contentType);
      state.started = false;
      state.video?.pause?.();
    },
    videoSeek: (locator, _contentType, timeMs) => {
      const video = sources.get(locator)?.video;
      if (video && Number.isFinite(timeMs) && timeMs >= 0) {
        video.currentTime = timeMs / 1000;
      }
    },
    videoDurationMs: (locator) => {
      const duration = sources.get(locator)?.video?.duration;
      return typeof duration === "number" && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration * 1000)
        : undefined;
    },
    videoFrame: (locator, contentType): MediaVideoFrame | undefined => {
      const state = sources.get(locator) ?? stateOf(locator, contentType);
      const video = state.video;
      if (!video || (video.readyState ?? 0) < 2 || !video.videoWidth || !video.videoHeight) {
        // 首次取帧时若已进入播放，顺手启动异步采集；本次仍返回 undefined。
        if (state.started && /^capture:\/\//i.test(locator)) void ensureSource(state);
        return undefined;
      }
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!state.canvas) state.canvas = createCanvas();
      const canvas = state.canvas;
      if (!canvas || canvas.width !== width || canvas.height !== height) {
        if (canvas) {
          canvas.width = width;
          canvas.height = height;
        }
      }
      const context = canvas?.getContext("2d") as
        | { drawImage?(source: unknown, x: number, y: number, w: number, h: number): void; getImageData?(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } }
        | null
        | undefined;
      if (!canvas || !context?.drawImage || !context.getImageData) return undefined;
      context.drawImage(video, 0, 0, width, height);
      const image = context.getImageData(0, 0, width, height);
      return { width, height, pixels: new Uint8ClampedArray(image.data) };
    },
    startRecording: ({ locator, contentType }) => {
      const state = stateOf(locator, contentType);
      void ensureSource(state)
        .then(() => {
          if (!state.stream || !RecorderCtor) return;
          const mimeType = chooseMimeType(contentType);
          const recorder = new RecorderCtor(state.stream, mimeType ? { mimeType } : undefined);
          state.chunks = [];
          state.mimeType = mimeType;
          recorder.ondataavailable = (event) => pushChunk(state, event.data);
          state.recorder = recorder;
          recorder.start(100);
        })
        .catch(() => undefined);
    },
    stopRecording: ({ locator, contentType }) => {
      const state = sources.get(locator) ?? stateOf(locator, contentType);
      if (state.recorder && state.recorder.state !== "inactive") {
        try {
          state.recorder.stop();
        } catch {
          // 录制器已停止时忽略
        }
      }
      if (state.chunks.length === 0) return undefined;
      const bytes = concatChunks(state.chunks);
      state.chunks = [];
      return bytes;
    },
  };
}

// ---------------------------------------------------------------------------
// Web Bluetooth：只暴露已授权 / 主动请求的设备
// ---------------------------------------------------------------------------

interface BluetoothCharacteristicLike {
  uuid?: string;
  properties?: { write?: boolean; writeWithoutResponse?: boolean; notify?: boolean };
  writeValue?(value: Uint8Array): Promise<void>;
  writeValueWithoutResponse?(value: Uint8Array): Promise<void>;
}

interface BluetoothServiceLike {
  uuid?: string;
  getCharacteristics?(): Promise<BluetoothCharacteristicLike[]>;
}

interface BluetoothGattLike {
  connected?: boolean;
  connect(): Promise<unknown>;
  disconnect(): void;
  getPrimaryServices?(): Promise<BluetoothServiceLike[]>;
  getPrimaryService?(service: unknown): Promise<BluetoothServiceLike>;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothGattLike;
  addEventListener?(type: string, listener: () => void): void;
}

interface BluetoothApiLike {
  getAvailability?(): Promise<boolean>;
  getDevices?(): Promise<BluetoothDeviceLike[]>;
  requestDevice?(options: Record<string, unknown>): Promise<BluetoothDeviceLike>;
}

interface BrowserBluetoothOptions {
  readonly navigator?: unknown;
  readonly address?: string;
  readonly friendlyName?: string;
  readonly powerOn?: boolean;
  readonly acceptAllDevices?: boolean;
  readonly optionalServices?: readonly (string | number)[];
}

export interface BrowserBluetoothBackend extends BluetoothBackend {
  /** 刷新已授权设备列表（`navigator.bluetooth.getDevices()`）。 */
  refreshDevices(): Promise<BluetoothDeviceInfo[]>;
  /** 请求用户选择一台设备；必须在用户手势中调用。 */
  requestDevice(): Promise<BluetoothDeviceInfo | undefined>;
  /** 主动释放 GATT 连接。 */
  dispose(): void;
}

function hashDeviceId(id: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const a = (hash >>> 16).toString(16).padStart(4, "0");
  const b = (hash & 0xffff).toString(16).padStart(4, "0");
  return `${a}${b}${b}`;
}

export function createBrowserBluetoothBackend(
  options: BrowserBluetoothOptions = {},
): BrowserBluetoothBackend {
  const nav = resolveNavigator(options.navigator);
  const api = nav?.bluetooth as BluetoothApiLike | undefined;
  const entries = new Map<string, { device: BluetoothDeviceLike; info: BluetoothDeviceInfo }>();
  const localServices: BluetoothServiceInfo[] = [];
  const properties = new Map<string, string>([
    ["bluetooth.api.version", "1.0"],
    ["bluetooth.sd.trans.max", "1"],
    ["bluetooth.sd.attr.retrievable.max", "16"],
    ["bluetooth.connected.devices.max", "1"],
  ]);
  let localAddress = options.address ?? "000000000000";
  const localName = options.friendlyName ?? "Web Bluetooth";
  let discoverable = 0;
  let connectedCharacteristic: BluetoothCharacteristicLike | undefined;
  let connectedDevice: BluetoothDeviceLike | undefined;
  const pendingWrites: Promise<void>[] = [];

  const registerDevice = (device: BluetoothDeviceLike): BluetoothDeviceInfo => {
    const existing = entries.get(device.id);
    if (existing) {
      existing.device = device;
      if (device.name) existing.info = { ...existing.info, friendlyName: device.name };
      return existing.info;
    }
    const info: BluetoothDeviceInfo = {
      address: hashDeviceId(device.id),
      friendlyName: device.name || `Bluetooth ${hashDeviceId(device.id).slice(-4)}`,
      majorClass: 0x0200,
      minorClass: 0,
      serviceClasses: 0,
      trusted: true,
      authenticated: true,
      encrypted: false,
    };
    entries.set(device.id, { device, info });
    if (!localAddress || localAddress === "000000000000") {
      // 浏览器不暴露本机蓝牙地址，用首个已授权设备 ID 派生稳定伪地址并保留可读性。
      void localAddress;
    }
    return info;
  };
  const deviceByAddress = (address: string): BluetoothDeviceLike | undefined => {
    const clean = address.replace(/[^0-9a-f]/gi, "").toLowerCase();
    for (const entry of entries.values()) {
      if (entry.info.address.replace(/[^0-9a-f]/gi, "").toLowerCase() === clean) return entry.device;
    }
    return undefined;
  };
  const refreshDevices = async (): Promise<BluetoothDeviceInfo[]> => {
    if (!api?.getDevices) return [...entries.values()].map((entry) => entry.info);
    try {
      const devices = await api.getDevices();
      for (const device of devices) registerDevice(device);
    } catch {
      // 权限/适配器不可用时保留已有设备
    }
    return [...entries.values()].map((entry) => entry.info);
  };
  const requestDevice = async (): Promise<BluetoothDeviceInfo | undefined> => {
    if (!api?.requestDevice) return undefined;
    const selectors = (options.optionalServices ?? []).map((service) =>
      typeof service === "number"
        ? service
        : /^[0-9a-f]{4}$/i.test(service)
          ? parseInt(service, 16) & 0xffff
          : service,
    );
    const device = await api.requestDevice({
      acceptAllDevices: options.acceptAllDevices ?? true,
      ...(selectors.length > 0 ? { optionalServices: selectors } : {}),
    });
    return registerDevice(device);
  };
  const characteristicFor = async (device: BluetoothDeviceLike): Promise<BluetoothCharacteristicLike> => {
    if (connectedDevice === device && connectedCharacteristic) return connectedCharacteristic;
    const gatt = device.gatt;
    if (!gatt) throw new Error("设备没有 GATT 服务");
    if (!gatt.connected) await gatt.connect();
    const services =
      (await gatt.getPrimaryServices?.().catch(() => [])) ??
      (gatt.getPrimaryService ? [await gatt.getPrimaryService("generic_access")] : []);
    let fallback: BluetoothCharacteristicLike | undefined;
    for (const service of services) {
      const characteristics = (await service.getCharacteristics?.().catch(() => [])) ?? [];
      for (const characteristic of characteristics) {
        if (!fallback) fallback = characteristic;
        if (characteristic.properties?.write || characteristic.properties?.writeWithoutResponse) {
          connectedDevice = device;
          connectedCharacteristic = characteristic;
          return characteristic;
        }
      }
    }
    if (fallback) {
      connectedDevice = device;
      connectedCharacteristic = fallback;
      return fallback;
    }
    throw new Error("未找到可写 GATT 特征");
  };

  const backend: BrowserBluetoothBackend = {
    address: localAddress,
    friendlyName: localName,
    deviceClass: { major: 0x0200, minor: 0, service: 0 },
    get powerOn() {
      return options.powerOn ?? Boolean(api);
    },
    get discoverable() {
      return discoverable;
    },
    get devices() {
      return [...entries.values()].map((entry) => entry.info);
    },
    get services() {
      const discovered: BluetoothServiceInfo[] = [...entries.values()].map((entry) => ({
        url: `btspp://${entry.info.address}:1;name=${encodeURIComponent(entry.info.friendlyName)}`,
        deviceAddress: entry.info.address,
        serviceClasses: 0x1101,
        attributes: [
          { id: 0x0001, value: 0x1101 },
          { id: 0x0100, value: entry.info.friendlyName },
        ],
      }));
      return [...localServices, ...discovered];
    },
    setDiscoverable(mode: number) {
      discoverable = mode & 0xffff;
      return true;
    },
    getProperty(name: string) {
      return properties.get(name);
    },
    setProperty(name: string, value: string) {
      properties.set(name, value);
      return true;
    },
    registerService(record: BluetoothServiceInfo) {
      const index = localServices.findIndex((candidate) => candidate.url === record.url);
      if (index >= 0) localServices[index] = record;
      else localServices.push(record);
    },
    unregisterService(url: string) {
      const index = localServices.findIndex((candidate) => candidate.url === url);
      if (index >= 0) localServices.splice(index, 1);
    },
    openConnection(url: string): BluetoothStream | undefined {
      const match = /^btspp:\/\/([^/:;]+)/i.exec(url);
      if (!match) return undefined;
      const device = deviceByAddress(match[1]!);
      if (!device) return undefined;
      const queueWrites: number[][] = [];
      let draining = false;
      const drain = (): void => {
        if (draining) return;
        draining = true;
        const run = async (): Promise<void> => {
          while (queueWrites.length > 0) {
            const next = Uint8Array.from(queueWrites.shift()!, (value) => value & 0xff);
            try {
              const characteristic = await characteristicFor(device);
              if (characteristic.properties?.writeWithoutResponse && characteristic.writeValueWithoutResponse) {
                await characteristic.writeValueWithoutResponse(next);
              } else if (characteristic.writeValue) {
                await characteristic.writeValue(next);
              }
            } catch {
              // Web Bluetooth 写失败无法同步反馈给 Java 流；保持队列可继续
            }
          }
          draining = false;
        };
        const promise = run();
        pendingWrites.push(promise);
        void promise.then(() => {
          const index = pendingWrites.indexOf(promise);
          if (index >= 0) pendingWrites.splice(index, 1);
        });
      };
      return {
        onWrite: (bytes) => {
          queueWrites.push([...bytes]);
          drain();
        },
      };
    },
    refreshDevices,
    requestDevice,
    dispose() {
      connectedCharacteristic = undefined;
      if (connectedDevice?.gatt?.connected) {
        try {
          connectedDevice.gatt.disconnect();
        } catch {
          // 已断开时忽略
        }
      }
      connectedDevice = undefined;
    },
  };

  // 启动时读取已有权限设备，不触发任何权限提示。
  if (api?.getDevices) void refreshDevices();
  return backend;
}

/**
 * 构建浏览器默认 HostServices。未显式传入的后端按能力探测启用。
 */
export function createBrowserHostServices(options: BrowserHostServicesOptions = {}): HostServices {
  const bluetooth =
    options.bluetooth === false
      ? undefined
      : options.bluetooth && typeof options.bluetooth === "object"
        ? options.bluetooth
        : createBrowserBluetoothBackend({
            ...(options.navigator ? { navigator: options.navigator } : {}),
          });
  const sensor =
    options.sensor === false
      ? undefined
      : options.sensor && typeof options.sensor === "object"
        ? options.sensor
        : createBrowserSensorProvider({
            ...(options.window ? { window: options.window } : {}),
          });
  const media =
    options.media === false
      ? undefined
      : options.media && typeof options.media === "object"
        ? options.media
        : createBrowserMediaBackend({
            ...(options.navigator ? { navigator: options.navigator } : {}),
            ...(options.document ? { document: options.document } : {}),
            ...(options.MediaRecorder ? { MediaRecorder: options.MediaRecorder } : {}),
          });
  return {
    ...(bluetooth ? { bluetooth } : {}),
    ...(sensor ? { sensor } : {}),
    ...(media ? { media } : {}),
    ...(options.messaging ? { messaging: options.messaging } : {}),
  };
}

/**
 * iOS 等平台要求 DeviceMotion/DeviceOrientation 权限在用户手势中请求。
 * 无权限 API 的浏览器直接返回 `"granted"`。
 */
export async function requestBrowserSensorPermission(): Promise<"granted" | "denied"> {
  const global = globalThis as {
    DeviceMotionEvent?: { requestPermission?: () => Promise<"granted" | "denied"> };
    DeviceOrientationEvent?: { requestPermission?: () => Promise<"granted" | "denied"> };
  };
  for (const ctor of [global.DeviceMotionEvent, global.DeviceOrientationEvent]) {
    if (typeof ctor?.requestPermission === "function") {
      try {
        const result = await ctor.requestPermission();
        if (result !== "granted") return "denied";
      } catch {
        return "denied";
      }
    }
  }
  return "granted";
}

let sharedServices: HostServices | undefined;

/** 浏览器会话共享的一套默认服务适配器（避免每次启动重复挂传感器监听）。 */
export function getBrowserHostServices(): HostServices {
  sharedServices ??= createBrowserHostServices();
  return sharedServices;
}
