import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { afterEach, describe, expect, it } from "vitest";
import {
  DisplayHost,
  Image,
  installLcdui,
  setCanvas2DFactory,
  type Canvas2DContext,
  type Canvas2DFactory,
} from "../src/index.ts";

const P = "javax/microedition/m3g";

class FakeCanvas2DContext {
  readonly canvas: unknown;
  fillStyle: unknown = "";
  strokeStyle: unknown = "";
  font = "";
  textAlign = "left";
  textBaseline = "top";
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  lineWidth = 1;
  imageSmoothingEnabled = false;
  backing: Uint8ClampedArray;
  getImageDataCalls = 0;
  putImageDataCalls = 0;

  constructor(canvas: unknown, width: number, height: number) {
    this.canvas = canvas;
    this.backing = new Uint8ClampedArray(width * height * 4);
  }

  save(): void {}
  restore(): void {}
  beginPath(): void {}
  closePath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  arc(): void {}
  rect(): void {}
  clip(): void {}
  fill(): void {}
  stroke(): void {}
  fillRect(): void {}
  clearRect(): void {}
  fillText(): void {}
  measureText(text: string): { width: number } { return { width: text.length * 6 }; }
  translate(): void {}
  rotate(): void {}
  scale(): void {}
  transform(): void {}
  drawImage(): void {}
  putImageData(image: { data: Uint8ClampedArray }, x: number, y: number): void {
    this.putImageDataCalls += 1;
    if (x === 0 && y === 0) this.backing.set(image.data);
  }
  getImageData(_x: number, _y: number, width: number, height: number) {
    this.getImageDataCalls += 1;
    return { width, height, data: new Uint8ClampedArray(this.backing) };
  }
  createImageData(width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
}

function installFakeCanvas2D(): { created: FakeCanvas2DContext[] } {
  const created: FakeCanvas2DContext[] = [];
  const factory: Canvas2DFactory = {
    createSurface(width, height) {
      const canvas = { width, height };
      const context = new FakeCanvas2DContext(canvas, width, height);
      created.push(context);
      return { canvas, context: context as unknown as Canvas2DContext };
    },
  };
  setCanvas2DFactory(factory);
  return { created };
}

function harness() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(16, 16));
  const vm = new Interpreter(runtime);
  const make = (className: string, descriptor = "()V", args: number[] = []) => {
    const handle = runtime.allocateObject(className);
    vm.invokeVirtual(handle, "<init>", descriptor, args);
    return handle;
  };
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeVirtual(handle, name, descriptor, args);
  const stat = (className: string, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeStatic(className, name, descriptor, args);
  const array = (type: string, values: number[]) => {
    const handle = runtime.allocateArray(type, values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  return { runtime, vm, make, call, stat, array };
}

function makeJavaImageTarget(h: ReturnType<typeof harness>) {
  const image = h.stat("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [16, 16])!;
  const graphics = h.call(image, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
  const pixels = h.runtime.hostAt<Image>(image).peekPixels();
  return { image, graphics, pixels };
}

function buildWorld(h: ReturnType<typeof harness>) {
  const positions = h.make(`${P}/VertexArray`, "(III)V", [4, 3, 2]);
  h.call(positions, "set", "(II[S)V", [
    0,
    4,
    h.array("S", [-100, -100, -300, 100, -100, -300, -100, 100, -300, 100, 100, -300]),
  ]);
  const vb = h.make(`${P}/VertexBuffer`);
  h.call(vb, "setPositions", `(L${P}/VertexArray;F[F)V`, [positions, 0.03, 0]);
  h.call(vb, "setDefaultColor", "(I)V", [0xffffff00]);
  const ib = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
  const appearance = h.make(`${P}/Appearance`);
  const mesh = h.make(`${P}/Mesh`, `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`, [vb, ib, appearance]);
  const camera = h.make(`${P}/Camera`);
  h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 1, 10]);
  const background = h.make(`${P}/Background`);
  h.call(background, "setColor", "(I)V", [0xff0000ff]);
  const world = h.make(`${P}/World`);
  h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
  h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);
  h.call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
  h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
  return { world, vb, ib, appearance, camera };
}

afterEach(() => {
  setCanvas2DFactory(null);
});

describe("M3G 软件光栅器与隐藏 Canvas2D 的按需同步", () => {
  it("整屏 clear 的 World 渲染不回读隐藏 canvas，渲染后再按需上传", () => {
    const { created } = installFakeCanvas2D();
    const h = harness();
    const target = makeJavaImageTarget(h);
    // 2D 绘制创建隐藏 canvas 并使其像素领先于 CPU 缓冲。
    h.call(target.graphics, "setColor", "(I)V", [0x0000ff00]);
    h.call(target.graphics, "fillRect", "(IIII)V", [0, 0, 16, 16]);
    const ctx = created[0]!;
    expect(ctx.getImageDataCalls).toBe(0);
    ctx.putImageDataCalls = 0;

    const { world } = buildWorld(h);
    const g3d = h.stat(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
    h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [target.graphics]);
    h.call(g3d, "render", `(L${P}/World;)V`, [world]);
    h.call(g3d, "releaseTarget", "()V");

    // 整屏清屏覆写全部像素，bind/render 均无需 getImageData。
    expect(ctx.getImageDataCalls).toBe(0);
    const center = (8 * 16 + 8) * 4;
    expect([...target.pixels.slice(center, center + 4)]).toEqual([255, 255, 0, 255]);

    // 之后的 2D 绘制需要最新 3D 像素：上传 putImageData，但不回读 canvas。
    h.call(target.graphics, "setColor", "(I)V", [0xff0000ff]);
    h.call(target.graphics, "fillRect", "(IIII)V", [15, 15, 1, 1]);
    expect(ctx.putImageDataCalls).toBe(1);
    expect(ctx.getImageDataCalls).toBe(0);
    expect([...ctx.backing.slice(center, center + 4)]).toEqual([255, 255, 0, 255]);
  });

  it("无清屏的即时 render 仍先同步隐藏 canvas 的最新像素", () => {
    const { created } = installFakeCanvas2D();
    const h = harness();
    const target = makeJavaImageTarget(h);
    h.call(target.graphics, "setColor", "(I)V", [0x0000ff00]);
    h.call(target.graphics, "fillRect", "(IIII)V", [0, 0, 16, 16]);
    const ctx = created[0]!;
    // 模拟 2D 在隐藏 canvas 上写入、CPU 像素尚未同步。
    ctx.backing.set([11, 22, 33, 255]);

    const positions = h.make(`${P}/VertexArray`, "(III)V", [4, 3, 2]);
    h.call(positions, "set", "(II[S)V", [
      0,
      4,
      h.array("S", [-100, -100, -300, 100, -100, -300, -100, 100, -300, 100, 100, -300]),
    ]);
    const vb = h.make(`${P}/VertexBuffer`);
    h.call(vb, "setPositions", `(L${P}/VertexArray;F[F)V`, [positions, 0.03, 0]);
    h.call(vb, "setDefaultColor", "(I)V", [0xffff0000]);
    const ib = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
    const appearance = h.make(`${P}/Appearance`);
    const camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 1, 10]);
    const g3d = h.stat(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
    h.call(g3d, "setCamera", `(L${P}/Camera;L${P}/Transform;)V`, [camera, 0]);
    h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [target.graphics]);
    h.call(
      g3d,
      "render",
      `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;L${P}/Transform;)V`,
      [vb, ib, appearance, 0],
    );
    h.call(g3d, "releaseTarget", "()V");
    expect(ctx.getImageDataCalls).toBe(1);
  });
});
