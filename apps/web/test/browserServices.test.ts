import { describe, expect, it } from "vitest";
import {
  createBrowserBluetoothBackend,
  createBrowserHostServices,
  createBrowserMediaBackend,
  createBrowserSensorProvider,
} from "../src/emulator/browserServices.ts";

class FakeWindow {
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener as (event: unknown) => void);
    this.listeners.set(type, list);
  }
  dispatch(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class FakeCanvas {
  width = 0;
  height = 0;
  lastImage = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]);
  getContext() {
    return {
      drawImage: () => undefined,
      getImageData: () => ({ data: this.lastImage }),
    };
  }
}

class FakeVideo {
  srcObject: unknown = null;
  src = "";
  muted = false;
  playsInline = false;
  autoplay = false;
  videoWidth = 2;
  videoHeight = 1;
  readyState = 4;
  duration = 2.5;
  currentTime = 0;
  paused = false;
  playCalls = 0;
  pauseCalls = 0;
  play(): void {
    this.playCalls += 1;
  }
  pause(): void {
    this.pauseCalls += 1;
  }
}

describe("浏览器默认 HostServices 适配器", () => {
  it("传感器从 DeviceMotion/DeviceOrientation 事件产生采样", () => {
    const win = new FakeWindow();
    const provider = createBrowserSensorProvider({ window: win });
    expect(provider.sensors().map((sensor) => sensor.url)).toEqual([
      "sensor:acceleration;context=ambient",
      "sensor:angular_velocity;context=ambient",
      "sensor:orientation;context=ambient",
    ]);
    const accel = provider.find!("sensor:acceleration;context=ambient")!;
    expect(accel.poll?.()).toBeUndefined();
    win.dispatch("devicemotion", {
      accelerationIncludingGravity: { x: 1, y: -2, z: 9.8 },
      rotationRate: { alpha: 180, beta: 90, gamma: 0 },
      timeStamp: 123,
    });
    expect(accel.poll?.()).toEqual({
      timestamp: 123,
      valid: true,
      values: { axis_x: 1, axis_y: -2, axis_z: 9.8 },
    });
    const angular = provider.find!("sensor:angular_velocity;context=ambient")!;
    expect(angular.poll?.()?.values.axis_x).toBeCloseTo(Math.PI / 2);
    win.dispatch("deviceorientation", { alpha: 10, beta: 20, gamma: 30, timeStamp: 456 });
    expect(provider.find!("sensor:orientation;context=ambient")!.poll?.()?.values).toEqual({
      azimuth: 10,
      pitch: 20,
      roll: 30,
    });
    expect(createBrowserSensorProvider().sensors()).toEqual([]);
  });

  it("媒体适配器支持 capture://video 取帧、定位、暂停与录制", async () => {
    const streams: unknown[] = [];
    const videos: FakeVideo[] = [];
    const canvases: FakeCanvas[] = [];
    const recorders: FakeRecorder[] = [];
    class FakeRecorder {
      state = "inactive";
      ondataavailable: ((event: { data: unknown }) => void) | null = null;
      onstop: (() => void) | null = null;
      readonly stream: unknown;
      readonly options?: { mimeType?: string };
      constructor(stream: unknown, options?: { mimeType?: string }) {
        this.stream = stream;
        this.options = options;
        recorders.push(this);
      }
      static isTypeSupported(type: string): boolean {
        return type === "video/webm";
      }
      start(): void {
        this.state = "recording";
      }
      stop(): void {
        this.state = "inactive";
      }
      emit(bytes: number[]): void {
        this.ondataavailable?.({ data: Uint8Array.from(bytes) });
      }
    }
    const fakeDocument = {
      createElement(tag: string): unknown {
        if (tag === "video") {
          const video = new FakeVideo();
          videos.push(video);
          return video;
        }
        if (tag === "canvas") {
          const canvas = new FakeCanvas();
          canvases.push(canvas);
          return canvas;
        }
        return {};
      },
    };
    const backend = createBrowserMediaBackend({
      navigator: {
        mediaDevices: {
          getUserMedia: async () => {
            const stream = { getTracks: () => [{ stop: () => undefined }] };
            streams.push(stream);
            return stream;
          },
        },
      },
      document: fakeDocument,
      MediaRecorder: FakeRecorder,
    });
    expect(backend.captureContentTypes?.()).toEqual(["video/3gpp"]);
    expect(backend.captureContentType?.("capture://video")).toBe("video/3gpp");
    expect(backend.captureContentType?.("capture://video?width=320")).toBe("video/3gpp");
    expect(backend.captureContentType?.("capture://audio")).toBeUndefined();

    backend.videoStart?.("capture://video", "video/3gpp");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(streams).toHaveLength(1);
    expect(videos).toHaveLength(1);
    expect(videos[0]!.playCalls).toBeGreaterThan(0);
    const frame = backend.videoFrame?.("capture://video", "video/3gpp");
    expect(frame).toEqual({
      width: 2,
      height: 1,
      pixels: new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]),
    });
    expect(canvases[0]!.width).toBe(2);
    expect(canvases[0]!.height).toBe(1);
    expect(backend.videoDurationMs?.("capture://video", "video/3gpp")).toBe(2500);
    backend.videoSeek?.("capture://video", "video/3gpp", 1500);
    expect(videos[0]!.currentTime).toBe(1.5);
    backend.videoStop?.("capture://video", "video/3gpp");
    expect(videos[0]!.pauseCalls).toBe(1);

    backend.startRecording?.({ locator: "capture://video", contentType: "video/3gpp" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(recorders).toHaveLength(1);
    expect(recorders[0]!.options?.mimeType).toBe("video/webm");
    expect(recorders[0]!.state).toBe("recording");
    recorders[0]!.emit([1, 2]);
    recorders[0]!.emit([3]);
    const recorded = backend.stopRecording?.({
      locator: "capture://video",
      contentType: "video/3gpp",
      sizeLimit: 0,
    });
    expect([...(recorded ?? [])]).toEqual([1, 2, 3]);
    expect(recorders[0]!.state).toBe("inactive");
  });

  it("蓝牙适配器只枚举授权设备，支持请求设备、服务注册与 GATT 写入", async () => {
    const written: number[][] = [];
    const fakeDevice = {
      id: "device-1",
      name: "Headset",
      gatt: {
        connected: false,
        async connect() {
          this.connected = true;
          return this;
        },
        disconnect() {
          this.connected = false;
        },
        async getPrimaryServices() {
          return [
            {
              uuid: "spp",
              async getCharacteristics() {
                return [
                  {
                    uuid: "tx",
                    properties: { writeWithoutResponse: true },
                    async writeValueWithoutResponse(value: Uint8Array) {
                      written.push([...value]);
                    },
                  },
                ];
              },
            },
          ];
        },
      },
    };
    let requested: unknown;
    const backend = createBrowserBluetoothBackend({
      navigator: {
        bluetooth: {
          async getDevices() {
            return [fakeDevice];
          },
          async requestDevice(options: unknown) {
            requested = options;
            return { id: "device-2", name: "Watch" };
          },
        },
      },
      friendlyName: "Test Phone",
      address: "aabbccddeeff",
    });
    expect(backend.powerOn).toBe(true);
    expect(backend.address).toBe("aabbccddeeff");
    expect(backend.friendlyName).toBe("Test Phone");
    expect(await backend.refreshDevices()).toHaveLength(1);
    expect(backend.devices?.map((device) => device.friendlyName)).toEqual(["Headset"]);
    const deviceInfo = backend.devices![0]!;
    expect(deviceInfo.address).toMatch(/^[0-9a-f]{12}$/);
    expect(backend.services?.some((service) => service.url.startsWith("btspp://"))).toBe(true);

    backend.registerService?.({ url: "btspp://aabbccddeeff:2;name=Local" });
    expect(backend.services?.some((service) => service.url === "btspp://aabbccddeeff:2;name=Local")).toBe(true);
    backend.unregisterService?.("btspp://aabbccddeeff:2;name=Local");
    expect(backend.services?.some((service) => service.url === "btspp://aabbccddeeff:2;name=Local")).toBe(false);

    const requestedInfo = await backend.requestDevice();
    expect(requestedInfo?.friendlyName).toBe("Watch");
    expect(requested).toMatchObject({ acceptAllDevices: true });
    expect(backend.devices).toHaveLength(2);

    const stream = backend.openConnection?.(`btspp://${deviceInfo.address}:1`, 3);
    expect(stream).toBeDefined();
    stream!.onWrite?.(Uint8Array.from([4, 5, 6]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(written).toEqual([[4, 5, 6]]);
    expect(backend.getProperty?.("bluetooth.api.version")).toBe("1.0");
    backend.setProperty?.("custom", "1");
    expect(backend.getProperty?.("custom")).toBe("1");
    expect(backend.setDiscoverable?.(0x9e8b33)).toBe(true);
    backend.dispose();
  });

  it("HostServices 组合支持显式覆盖与关闭默认项", () => {
    const win = new FakeWindow();
    const messaging = { send: () => undefined };
    const services = createBrowserHostServices({
      window: win,
      messaging,
      bluetooth: false,
      media: false,
      navigator: { bluetooth: undefined, mediaDevices: undefined },
    });
    expect(services.bluetooth).toBeUndefined();
    expect(services.media).toBeUndefined();
    expect(services.sensor?.sensors()).toHaveLength(3);
    expect(services.messaging).toBe(messaging);

    const sensor = { sensors: () => [] };
    const media = { captureContentTypes: () => [] };
    const overridden = createBrowserHostServices({ sensor, media, bluetooth: false });
    expect(overridden.sensor).toBe(sensor);
    expect(overridden.media).toBe(media);
  });
});
