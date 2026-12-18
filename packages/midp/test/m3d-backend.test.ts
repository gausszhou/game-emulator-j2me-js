import { createRuntime, Interpreter } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import {
  DisplayHost,
  Graphics,
  Surface,
  installLcdui,
  type M3dRenderBackend,
  type M3dRenderFrame,
} from "../src/index.ts";

const PKG = "com/mascotcapsule/micro3d/v3";
const DRAW_COMMAND_LIST =
  `(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;` +
  `Lcom/mascotcapsule/micro3d/v3/Effect3D;[I)V`;

function setup(backend: M3dRenderBackend) {
  const runtime = createRuntime();
  const host = new DisplayHost(
    64,
    64,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    backend,
  );
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const obj = (className: string) => runtime.allocateObject(`${PKG}/${className}`);
  const array = (values: number[]) => {
    const handle = runtime.allocateArray("I", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const surface = new Surface(64, 64);
  const graphics = runtime.allocateNative(
    "javax/microedition/lcdui/Graphics",
    new Graphics(surface),
  );
  const g3d = obj("Graphics3D");
  interpreter.invokeVirtual(g3d, "<init>", "()V", []);
  interpreter.invokeVirtual(g3d, "bind", "(Ljavax/microedition/lcdui/Graphics;)V", [graphics]);
  const layout = obj("FigureLayout");
  interpreter.invokeVirtual(layout, "<init>", "()V", []);
  interpreter.invokeVirtual(layout, "setCenter", "(II)V", [32, 32]);
  interpreter.invokeVirtual(layout, "setScale", "(II)V", [4096, 4096]);
  const effect = obj("Effect3D");
  interpreter.invokeVirtual(effect, "<init>", "()V", []);
  const drawTriangle = (commands: number) => {
    const handle = array([
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      commands,
      -4096, -4096, 0,
      4096, -4096, 0,
      0, 4096, 0,
      0x0000ff00,
      0x80000000,
    ]);
    interpreter.invokeVirtual(g3d, "drawCommandList", DRAW_COMMAND_LIST, [
      0, 0, 0, layout, effect, handle,
    ]);
  };
  return { surface, drawTriangle };
}

describe("Micro3D GPU 后端", () => {
  it("收集投影后的图元并交给后端渲染，成功时不再走软件光栅", () => {
    const frames: M3dRenderFrame[] = [];
    const backend: M3dRenderBackend = {
      kind: "fake",
      renderFrame(frame) {
        frames.push(frame);
        return true;
      },
      dispose: () => undefined,
    };
    const { surface, drawTriangle } = setup(backend);
    drawTriangle(0x03010400);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.target.width).toBe(64);
    expect(frames[0]!.primitives).toHaveLength(1);
    const primitive = frames[0]!.primitives[0]!;
    expect(primitive.kind).toBe("triangle");
    if (primitive.kind !== "triangle") return;
    expect(primitive.a.tint).toBe(0x00ff00);
    expect(primitive.a.x).toBeCloseTo(31, 5);
    expect(primitive.a.y).toBeCloseTo(33, 5);
    // 成功路径由后端负责写回像素，核心软件光栅器不应再写入。
    expect([...surface.pixels.slice(0, 4)]).toEqual([0, 0, 0, 0]);
  });

  it("后端返回 false 或抛错时回退软件光栅器输出像素", () => {
    const backend: M3dRenderBackend = {
      kind: "fake",
      renderFrame() {
        return false;
      },
      dispose: () => undefined,
    };
    const { surface, drawTriangle } = setup(backend);
    drawTriangle(0x03010400);
    const at = (y: number, x: number) => {
      const index = (y * 64 + x) * 4;
      return [surface.pixels[index], surface.pixels[index + 1], surface.pixels[index + 2], surface.pixels[index + 3]];
    };
    expect(at(32, 32)).toEqual([0, 255, 0, 255]);
  });

  it("后端失败时先释放直接合成 GPU 帧再回退软件光栅器", () => {
    const released: Uint8ClampedArray[] = [];
    const backend: M3dRenderBackend = {
      kind: "fake-direct",
      renderFrame() {
        return false;
      },
      releaseGpuFrame(pixels) {
        released.push(pixels);
      },
      dispose: () => undefined,
    };
    const { surface, drawTriangle } = setup(backend);
    drawTriangle(0x03010400);
    expect(released).toEqual([surface.pixels]);
    const index = (32 * 64 + 32) * 4;
    expect([...surface.pixels.slice(index, index + 4)]).toEqual([0, 255, 0, 255]);
  });

  it("后端抛错时回退软件光栅器", () => {
    const backend: M3dRenderBackend = {
      kind: "fake",
      renderFrame() {
        throw new Error("gpu lost");
      },
      dispose: () => undefined,
    };
    const { surface, drawTriangle } = setup(backend);
    drawTriangle(0x03010400);
    const index = (32 * 64 + 32) * 4;
    expect([...surface.pixels.slice(index, index + 4)]).toEqual([0, 255, 0, 255]);
  });

  it("GPU 图元收集模式不触发 surface.pixels 同步，仅把懒同步回调交给后端", () => {
    const frames: M3dRenderFrame[] = [];
    const backend: M3dRenderBackend = {
      kind: "fake",
      renderFrame(frame) {
        frames.push(frame);
        return true;
      },
      dispose: () => undefined,
    };
    const { surface, drawTriangle } = setup(backend);
    let syncCalls = 0;
    surface.setPixelSync(() => {
      syncCalls += 1;
    });
    drawTriangle(0x03010400);
    expect(syncCalls).toBe(0);
    expect(frames).toHaveLength(1);
    expect(typeof frames[0]!.target.syncPixels).toBe("function");
    frames[0]!.target.syncPixels?.();
    // 无隐藏 Canvas2D 后端时懒同步为空操作；普通读取 pixels 才会触发 setPixelSync。
    expect(syncCalls).toBe(0);
    void surface.pixels;
    expect(syncCalls).toBe(1);
  });
});
