import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import type { MediaBackend } from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

function setup(media?: MediaBackend) {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(
    240,
    320,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    media ? { media } : undefined,
  );
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  const stringArray = (handle: number) =>
    runtime.arrayAt(handle).values.map((value) => runtime.stringAt(value));
  return { runtime, host, interpreter, caught, stringArray };
}

describe("MMAPI 宿主媒体能力扩展", () => {
  it("capture:// 定位器、协议/类型查询与视频生命周期回调", () => {
    const starts: string[] = [];
    const stops: string[] = [];
    const seeks: Array<[string, number]> = [];
    const framePixels = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
    const media: MediaBackend = {
      videoFrame: () => ({ width: 2, height: 1, pixels: framePixels }),
      videoDurationMs: () => 1000,
      videoStart: (locator, type) => starts.push(`${locator}:${type}`),
      videoStop: (locator, type) => stops.push(`${locator}:${type}`),
      videoSeek: (locator, _type, time) => seeks.push([locator, time]),
      captureContentTypes: () => ["video/3gpp"],
      captureContentType: (locator) => (/^capture:\/\/video/i.test(locator) ? "video/3gpp" : undefined),
    };
    const { runtime, interpreter, caught, stringArray } = setup(media);

    const protocols = stringArray(
      interpreter.invokeStatic(
        "javax/microedition/media/Manager",
        "getSupportedProtocols",
        "(Ljava/lang/String;)[Ljava/lang/String;",
        [0],
      )!,
    );
    expect(protocols).toEqual(expect.arrayContaining(["device", "file", "resource", "capture"]));

    const captureTypes = stringArray(
      interpreter.invokeStatic(
        "javax/microedition/media/Manager",
        "getSupportedContentTypes",
        "(Ljava/lang/String;)[Ljava/lang/String;",
        [runtime.internString("capture")],
      )!,
    );
    expect(captureTypes).toEqual(["video/3gpp"]);

    const videoProtocols = stringArray(
      interpreter.invokeStatic(
        "javax/microedition/media/Manager",
        "getSupportedProtocols",
        "(Ljava/lang/String;)[Ljava/lang/String;",
        [runtime.internString("video/3gpp")],
      )!,
    );
    expect(videoProtocols).toEqual(expect.arrayContaining(["file", "resource", "capture"]));

    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("capture://video")],
    )!;
    expect(runtime.stringAt(runtime.callVirtual(player, "getContentType", "()Ljava/lang/String;")!)).toBe(
      "video/3gpp",
    );
    runtime.callVirtual(player, "start", "()V");
    expect(starts).toEqual(["capture://video:video/3gpp"]);
    expect(runtime.callVirtual(player, "setMediaTime", "(J)J", [0, 500])).toBe(500);
    expect(seeks).toEqual([["capture://video", 500]]);
    runtime.callVirtual(player, "stop", "()V");
    expect(stops).toEqual(["capture://video:video/3gpp"]);
    runtime.callVirtual(player, "close", "()V");
    expect(stops).toEqual([
      "capture://video:video/3gpp",
      "capture://video:video/3gpp",
    ]);

    expect(
      caught(() =>
        interpreter.invokeStatic(
          "javax/microedition/media/Manager",
          "createPlayer",
          "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
          [runtime.internString("capture://audio")],
        ),
      ),
    ).toBe("java/io/IOException");
  });

  it("没有 MediaBackend 时不暴露 capture 协议，setMediaTime 在关闭后抛异常", () => {
    const { runtime, interpreter, caught, stringArray } = setup();
    const protocols = stringArray(
      interpreter.invokeStatic(
        "javax/microedition/media/Manager",
        "getSupportedProtocols",
        "(Ljava/lang/String;)[Ljava/lang/String;",
        [0],
      )!,
    );
    expect(protocols).not.toContain("capture");
    expect(
      caught(() =>
        interpreter.invokeStatic(
          "javax/microedition/media/Manager",
          "createPlayer",
          "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
          [runtime.internString("capture://video")],
        ),
      ),
    ).toBe("java/io/IOException");

    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("device://tone")],
    )!;
    runtime.callVirtual(player, "close", "()V");
    expect(
      caught(() => runtime.callVirtual(player, "setMediaTime", "(J)J", [0, 100])),
    ).toBe("java/lang/IllegalStateException");
  });

  it("视频播放结束回调 videoStop，负时间跳到结尾并通知 videoSeek", () => {
    const starts: string[] = [];
    const stops: string[] = [];
    const seeks: Array<[string, number]> = [];
    const media: MediaBackend = {
      videoFrame: () => ({ width: 1, height: 1, pixels: new Uint8ClampedArray(4) }),
      videoDurationMs: () => 40,
      videoStart: () => starts.push("start"),
      videoStop: () => stops.push("stop"),
      videoSeek: (_locator, _type, time) => seeks.push(["seek", time]),
      captureContentTypes: () => ["video/3gpp"],
      captureContentType: () => "video/3gpp",
    };
    const { runtime, host, interpreter } = setup(media);
    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("capture://video")],
    )!;
    const now = Date.now;
    let clock = 5_000;
    Date.now = () => clock;
    try {
      runtime.callVirtual(player, "start", "()V");
      expect(starts).toEqual(["start"]);
      // 负时间表示跳到媒体结尾。
      expect(runtime.callVirtual(player, "setMediaTime", "(J)J", [-1, -1])).toBe(40);
      expect(seeks).toEqual([["seek", 40]]);
      // 回到开头后播放到结束。
      runtime.callVirtual(player, "setMediaTime", "(J)J", [0, 0]);
      // start 时 startedAt = 5000；setMediaTime(0) 重置 startedAt = 5000。
      clock = 5_041;
      host.dispatchEvents(interpreter);
      expect(runtime.callVirtual(player, "getState", "()I")).toBe(300);
      expect(stops).toEqual(["stop"]);
    } finally {
      Date.now = now;
    }
  });
});
