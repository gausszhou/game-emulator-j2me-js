import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Graphics, installLcdui, Surface } from "../src/index.ts";

const PKG = "com/mascotcapsule/micro3d/v3";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const obj = (className: string) => runtime.allocateObject(`${PKG}/${className}`);
  const vector = (x: number, y: number, z: number) => {
    const v = obj("Vector3D");
    interpreter.invokeVirtual(v, "<init>", "(III)V", [x, y, z]);
    return v;
  };
  const array = (values: number[]) => {
    const handle = runtime.allocateArray("I", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  return { runtime, interpreter, host, obj, vector, array, caught };
}

function makeBmp(
  width: number,
  height: number,
  bpp: 16 | 24 | 32,
  pixels: ReadonlyArray<readonly number[]>,
): Uint8Array {
  const stride = Math.floor((bpp * width + 31) / 32) * 4;
  const bytes = new Uint8Array(54 + stride * height);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, -height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bpp, true);
  for (let y = 0; y < height; y += 1) {
    const row = 54 + y * stride;
    for (let x = 0; x < width; x += 1) {
      const pixel = pixels[y * width + x] ?? [0, 0, 0, 255];
      const [r, g, b, a = 255] = pixel;
      if (bpp === 32) {
        const index = row + x * 4;
        bytes[index] = b!;
        bytes[index + 1] = g!;
        bytes[index + 2] = r!;
        bytes[index + 3] = a;
      } else if (bpp === 24) {
        const index = row + x * 3;
        bytes[index] = b!;
        bytes[index + 1] = g!;
        bytes[index + 2] = r!;
      } else {
        const value = ((r! >> 3) << 10) | ((g! >> 3) << 5) | (b! >> 3);
        const index = row + x * 2;
        bytes[index] = value & 0xff;
        bytes[index + 1] = (value >> 8) & 0xff;
      }
    }
  }
  return bytes;
}

function makeScene(width = 64, height = 64) {
  const ctx = setup();
  const { runtime, interpreter, obj } = ctx;
  const surface = new Surface(width, height);
  const graphics = runtime.allocateNative(
    "javax/microedition/lcdui/Graphics",
    new Graphics(surface),
  );
  const g3d = obj("Graphics3D");
  interpreter.invokeVirtual(g3d, "<init>", "()V", []);
  interpreter.invokeVirtual(
    g3d,
    "bind",
    "(Ljavax/microedition/lcdui/Graphics;)V",
    [graphics],
  );
  const layout = obj("FigureLayout");
  interpreter.invokeVirtual(layout, "<init>", "()V", []);
  interpreter.invokeVirtual(layout, "setCenter", "(II)V", [
    Math.floor(width / 2),
    Math.floor(height / 2),
  ]);
  interpreter.invokeVirtual(layout, "setScale", "(II)V", [4096, 4096]);
  const effect = obj("Effect3D");
  interpreter.invokeVirtual(effect, "<init>", "()V", []);
  const array = (values: number[]) => {
    const handle = runtime.allocateArray("I", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const byteArray = (bytes: ArrayLike<number>) => {
    const handle = runtime.allocateArray("B", bytes.length);
    const values = Array.from(bytes, (value) => value & 0xff);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...values);
    return handle;
  };
  const at = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    return [
      surface.pixels[index],
      surface.pixels[index + 1],
      surface.pixels[index + 2],
      surface.pixels[index + 3],
    ];
  };
  const drawCommandList = (
    commands: number[],
    texture: number,
    layoutHandle = layout,
    effectHandle = effect,
  ) => {
    const list = array(commands);
    interpreter.invokeVirtual(
      g3d,
      "drawCommandList",
      "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;[I)V",
      [texture, 0, 0, layoutHandle, effectHandle, list],
    );
  };
  return {
    ...ctx,
    surface,
    graphics,
    g3d,
    layout,
    effect,
    array,
    byteArray,
    at,
    drawCommandList,
  };
}

describe("Mascot Capsule Micro3D v3（M3D）", () => {
  it("Vector3D / AffineTrans / Util3D 定点数学与变换", () => {
    const { runtime, interpreter, obj, vector } = setup();
    const a = vector(3 * 4096, 4 * 4096, 0);
    const b = vector(0, 0, 4096);
    expect(interpreter.invokeVirtual(a, "getX", "()I")).toBe(3 * 4096);
    // innerProduct(instance, instance) 乘 4096 后取整
    expect(interpreter.invokeStatic(`${PKG}/Vector3D`, "innerProduct", "(Lcom/mascotcapsule/micro3d/v3/Vector3D;Lcom/mascotcapsule/micro3d/v3/Vector3D;)I", [a, b])).toBe(0);
    interpreter.invokeVirtual(a, "unit", "()V");
    expect(Math.abs(interpreter.invokeVirtual(a, "getX", "()I")! - 2458)).toBeLessThanOrEqual(1);
    expect(Math.abs(interpreter.invokeVirtual(a, "getY", "()I")! - 3277)).toBeLessThanOrEqual(1);
    interpreter.invokeVirtual(a, "outerProduct", "(Lcom/mascotcapsule/micro3d/v3/Vector3D;)V", [b]);
    expect(interpreter.invokeVirtual(a, "getX", "()I")).toBeGreaterThan(10_000_000);
    expect(interpreter.invokeVirtual(a, "getZ", "()I")).toBe(0);

    const t = obj("AffineTrans");
    interpreter.invokeVirtual(t, "<init>", "()V", []);
    expect(runtime.getField(t, "m00")).toBe(4096);
    expect(runtime.getField(t, "m11")).toBe(4096);
    expect(runtime.getField(t, "m22")).toBe(4096);
    const p = vector(4096, 0, 0);
    interpreter.invokeVirtual(t, "rotationZ", "(I)V", [1024]);
    // 旋转 90 度：+x 转到 +y
    const q = interpreter.invokeVirtual(t, "transform", "(Lcom/mascotcapsule/micro3d/v3/Vector3D;)Lcom/mascotcapsule/micro3d/v3/Vector3D;", [p])!;
    expect(Math.abs(interpreter.invokeVirtual(q, "getX", "()I")!)).toBeLessThanOrEqual(2);
    expect(Math.abs(interpreter.invokeVirtual(q, "getY", "()I")! - 4096)).toBeLessThanOrEqual(2);

    expect(interpreter.invokeStatic(`${PKG}/Util3D`, "sqrt", "(I)I", [81])).toBe(9);
    expect(Math.abs(interpreter.invokeStatic(`${PKG}/Util3D`, "sin", "(I)I", [1024])! - 4096)).toBeLessThanOrEqual(1);
    expect(Math.abs(interpreter.invokeStatic(`${PKG}/Util3D`, "cos", "(I)I", [0])! - 4096)).toBeLessThanOrEqual(1);
    expect(interpreter.invokeStatic(`${PKG}/Util3D`, "cos", "(I)I", [1024])).toBe(0);
  });

  it("Texture 解码 BMP、Figure 纹理选择与 Effect3D/FigureLayout 属性", () => {
    const { runtime, interpreter, obj, caught } = setup();
    const byteArray = (bytes: number[]) => {
      const handle = runtime.allocateArray("B", bytes.length);
      runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
      return handle;
    };
    // 2×2 24-bit BMP：上一行红绿、下一行蓝白（BGR 存盘）
    const bmp = new Uint8Array(54 + 16);
    const view = new DataView(bmp.buffer);
    bmp[0] = 0x42;
    bmp[1] = 0x4d;
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, 2, true);
    view.setInt32(22, 2, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    bmp.set([255, 0, 0, 0, 255, 0, 0, 0], 54); // 底行：红、绿
    bmp.set([255, 255, 255, 0, 0, 255, 0, 0], 62); // 顶行：白、蓝
    const texture = obj("Texture");
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [byteArray([...bmp]), 1]);
    const texState = runtime.hostAt<{ width: number; height: number; pixels: Uint8ClampedArray }>(texture);
    expect([texState.width, texState.height]).toEqual([2, 2]);
    // BMP 行序自下而上、像素为 BGR：文件前 8 字节是底行（蓝、绿），后 8 字节是顶行（白、红）。
    expect([...texState.pixels.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...texState.pixels.slice(8, 12)]).toEqual([0, 0, 255, 255]);
    expect([...texState.pixels.slice(12, 16)]).toEqual([0, 255, 0, 255]);

    const figure = obj("Figure");
    interpreter.invokeVirtual(figure, "<init>", "([B)V", [byteArray([1, 2, 3])]);
    expect(interpreter.invokeVirtual(figure, "getNumTextures", "()I")).toBe(0);
    interpreter.invokeVirtual(figure, "setTexture", "(Lcom/mascotcapsule/micro3d/v3/Texture;)V", [texture]);
    expect(interpreter.invokeVirtual(figure, "getNumTextures", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(figure, "getTexture", "()Lcom/mascotcapsule/micro3d/v3/Texture;")).toBe(texture);
    expect(interpreter.invokeVirtual(figure, "getNumPattern", "()I")).toBe(1);
    interpreter.invokeVirtual(figure, "setPattern", "(I)V", [2]);
    interpreter.invokeVirtual(figure, "selectTexture", "(I)V", [0]);
    expect(caught(() => interpreter.invokeVirtual(figure, "selectTexture", "(I)V", [5]))).toBe("java/lang/IllegalArgumentException");
    const action = obj("ActionTable");
    interpreter.invokeVirtual(action, "<init>", "([B)V", [byteArray([0, 0, 0, 0])]);
    expect(() => interpreter.invokeVirtual(figure, "setPosture", "(Lcom/mascotcapsule/micro3d/v3/ActionTable;II)V", [action, 0, 0])).not.toThrow();
    expect(interpreter.invokeVirtual(action, "getNumFrames", "(I)I", [0])).toBe(0);

    const layout = obj("FigureLayout");
    interpreter.invokeVirtual(layout, "<init>", "()V", []);
    interpreter.invokeVirtual(layout, "setCenter", "(II)V", [120, 160]);
    interpreter.invokeVirtual(layout, "setParallelSize", "(II)V", [96, 64]);
    interpreter.invokeVirtual(layout, "setScale", "(II)V", [4096, 4096]);
    interpreter.invokeVirtual(layout, "setPerspective", "(III)V", [1, 4096, 512]);
    expect(interpreter.invokeVirtual(layout, "getCenterX", "()I")).toBe(120);
    expect(interpreter.invokeVirtual(layout, "getCenterY", "()I")).toBe(160);
    expect(interpreter.invokeVirtual(layout, "getParallelWidth", "()I")).toBe(96);
    expect(interpreter.invokeVirtual(layout, "getParallelHeight", "()I")).toBe(64);

    const light = obj("Light");
    interpreter.invokeVirtual(light, "<init>", "(Lcom/mascotcapsule/micro3d/v3/Vector3D;II)V", [obj("Vector3D"), 4096, 1024]);
    expect(interpreter.invokeVirtual(light, "getDirIntensity", "()I")).toBe(4096);
    expect(interpreter.invokeVirtual(light, "getAmbIntensity", "()I")).toBe(1024);
    const effect = obj("Effect3D");
    interpreter.invokeVirtual(effect, "<init>", "(Lcom/mascotcapsule/micro3d/v3/Light;IZLcom/mascotcapsule/micro3d/v3/Texture;)V", [light, 1, 1, texture]);
    expect(interpreter.invokeVirtual(effect, "getLight", "()Lcom/mascotcapsule/micro3d/v3/Light;")).toBe(light);
    expect(interpreter.invokeVirtual(effect, "getShadingType", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(effect, "isTransparency", "()Z")).toBe(1);
    expect(interpreter.invokeVirtual(effect, "isSemiTransparentEnabled", "()Z")).toBe(1);
    interpreter.invokeVirtual(effect, "setThreshold", "(III)V", [10, 20, 30]);
    expect(interpreter.invokeVirtual(effect, "getToonThreshold", "()I")).toBe(10);
    expect(interpreter.invokeVirtual(effect, "getToonHigh", "()I")).toBe(20);
    expect(interpreter.invokeVirtual(effect, "getToonLow", "()I")).toBe(30);
  });

  it("Graphics3D 绑定 Graphics 后 renderPrimitives 写入 RGBA 像素", () => {
    const { runtime, interpreter, obj, caught } = setup();
    const surface = new Surface(64, 64);
    const graphics = runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    const g3d = obj("Graphics3D");
    interpreter.invokeVirtual(g3d, "<init>", "()V", []);
    interpreter.invokeVirtual(g3d, "bind", "(Ljavax/microedition/lcdui/Graphics;)V", [graphics]);

    const layout = obj("FigureLayout");
    interpreter.invokeVirtual(layout, "<init>", "()V", []);
    interpreter.invokeVirtual(layout, "setCenter", "(II)V", [32, 32]);
    interpreter.invokeVirtual(layout, "setScale", "(II)V", [4096, 4096]);
    const effect = obj("Effect3D");
    interpreter.invokeVirtual(effect, "<init>", "()V", []);

    const array = (values: number[]) => {
      const handle = runtime.allocateArray("I", values.length);
      runtime.arrayAt(handle).values.splice(0, values.length, ...values);
      return handle;
    };
    const vertices = array([
      -4096, -4096, 0,
      4096, -4096, 0,
      0, 4096, 0,
    ]);
    const empty = array([]);
    const colors = array([255, 0, 0]);
    interpreter.invokeVirtual(g3d, "renderPrimitives", "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;II[I[I[I[I)V", [
      0,
      0,
      0,
      layout,
      effect,
      0x03000000,
      1,
      vertices,
      empty,
      empty,
      colors,
    ]);
    const at = (x: number, y: number) => {
      const i = (y * 64 + x) * 4;
      return [surface.pixels[i], surface.pixels[i + 1], surface.pixels[i + 2], surface.pixels[i + 3]];
    };
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);
    // 三角形覆盖约 (0,0)-(64,0)-(32,64)，边角外仍保持透明。
    expect(at(0, 63)).toEqual([0, 0, 0, 0]);

    // renderFigure / drawFigure 在绑定目标后校验句柄并安全返回。
    const figure = obj("Figure");
    const bytes = runtime.allocateArray("B", 1);
    interpreter.invokeVirtual(figure, "<init>", "([B)V", [bytes]);
    const texture = obj("Texture");
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [bytes, 0]);
    interpreter.invokeVirtual(figure, "setTexture", "(Lcom/mascotcapsule/micro3d/v3/Texture;)V", [texture]);
    expect(() =>
      interpreter.invokeVirtual(g3d, "renderFigure", "(Lcom/mascotcapsule/micro3d/v3/Figure;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;)V", [
        figure,
        0,
        0,
        layout,
        effect,
      ]),
    ).not.toThrow();
    expect(() => interpreter.invokeVirtual(g3d, "flush", "()V", [])).not.toThrow();
    interpreter.invokeVirtual(g3d, "release", "(Ljavax/microedition/lcdui/Graphics;)V", [graphics]);
    expect(
      caught(() =>
        interpreter.invokeVirtual(g3d, "renderPrimitives", "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;II[I[I[I[I)V", [
          0, 0, 0, layout, effect, 0x03000000, 1, vertices, empty, empty, colors,
        ]),
      ),
    ).toBe("java/lang/IllegalStateException");
  });

  it("解析真实 MBAC/MTRA 格式并按骨骼动画渲染 Figure", () => {
    const { runtime, interpreter, obj } = setup();
    const pushU8 = (out: number[], value: number) => out.push(value & 0xff);
    const pushU16 = (out: number[], value: number) => out.push(value & 0xff, (value >> 8) & 0xff);
    const pushI16 = (out: number[], value: number) => pushU16(out, value & 0xffff);
    const pushI32 = (out: number[], value: number) => out.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);

    // 2×2 全红 BMP 纹理。
    const bmp = new Uint8Array(54 + 16);
    const view = new DataView(bmp.buffer);
    bmp[0] = 0x42;
    bmp[1] = 0x4d;
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, 2, true);
    view.setInt32(22, 2, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    bmp.set([0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0], 54);
    const byteArray = (bytes: ArrayLike<number>) => {
      const handle = runtime.allocateArray("B", bytes.length);
      runtime.arrayAt(handle).values.splice(0, bytes.length, ...Array.from(bytes, (value) => value & 0xff));
      return handle;
    };

    // MBAC v2：3 顶点单三角形 + 1 个根骨骼（单位矩阵）。
    const mbac: number[] = [];
    pushU8(mbac, 0x4d);
    pushU8(mbac, 0x42);
    pushU8(mbac, 2);
    pushU8(mbac, 0);
    pushU16(mbac, 3); // vertices
    pushU16(mbac, 1); // T3 polygons
    pushU16(mbac, 0);
    pushU16(mbac, 1); // bones
    for (const value of [-8192, -8192, 0, 8192, -8192, 0, 0, 8192, 0]) pushI16(mbac, value);
    pushU16(mbac, 0); // material
    pushU16(mbac, 0);
    pushU16(mbac, 1);
    pushU16(mbac, 2);
    for (const uv of [0, 0, 1, 0, 0, 1]) pushU8(mbac, uv);
    pushU16(mbac, 3); // 骨骼顶点数
    pushI16(mbac, -1); // parent
    for (const value of [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 4096, 0]) pushI16(mbac, value);

    // MTRA v2：单个动作 2 帧，骨骼在第 2 帧沿 x 平移 4 像素。
    const mtra: number[] = [];
    pushU8(mtra, 0x4d);
    pushU8(mtra, 0x54);
    pushU8(mtra, 2);
    pushU8(mtra, 0);
    pushU16(mtra, 1); // actions
    pushU16(mtra, 1); // bones
    for (let i = 0; i < 8; i += 1) pushU16(mtra, 0);
    pushI32(mtra, 0); // data size
    pushU16(mtra, 2); // key frames
    pushU8(mtra, 2); // bone anim type = translate + scale + rotate + roll
    pushU16(mtra, 2); // translate key count
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushI16(mtra, 2);
    pushI16(mtra, 4 * 4096);
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushU16(mtra, 1); // scale key count
    pushI16(mtra, 0);
    pushI16(mtra, 4096);
    pushI16(mtra, 4096);
    pushI16(mtra, 4096);
    pushU16(mtra, 1); // rotate key count
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushI16(mtra, 0);
    pushI16(mtra, 4096);
    pushU16(mtra, 1); // roll key count
    pushI16(mtra, 0);
    pushI16(mtra, 0);

    const surface = new Surface(64, 64);
    const graphics = runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    const g3d = obj("Graphics3D");
    interpreter.invokeVirtual(g3d, "<init>", "()V", []);
    interpreter.invokeVirtual(g3d, "bind", "(Ljavax/microedition/lcdui/Graphics;)V", [graphics]);
    const layout = obj("FigureLayout");
    interpreter.invokeVirtual(layout, "<init>", "()V", []);
    interpreter.invokeVirtual(layout, "setCenter", "(II)V", [32, 32]);
    interpreter.invokeVirtual(layout, "setScale", "(II)V", [4096, 4096]);
    const effect = obj("Effect3D");
    interpreter.invokeVirtual(effect, "<init>", "()V", []);
    const texture = obj("Texture");
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [byteArray(bmp), 1]);
    const figure = obj("Figure");
    interpreter.invokeVirtual(figure, "<init>", "([B)V", [byteArray(mbac)]);
    interpreter.invokeVirtual(figure, "setTexture", "(Lcom/mascotcapsule/micro3d/v3/Texture;)V", [texture]);
    expect(interpreter.invokeVirtual(figure, "getNumPattern", "()I")).toBe(1);
    const action = obj("ActionTable");
    interpreter.invokeVirtual(action, "<init>", "([B)V", [byteArray(mtra)]);
    expect(interpreter.invokeVirtual(action, "getNumActions", "()I")).toBe(1);
    expect(interpreter.invokeVirtual(action, "getNumFrames", "(I)I", [0])).toBe(2 << 16);
    interpreter.invokeVirtual(figure, "setPosture", "(Lcom/mascotcapsule/micro3d/v3/ActionTable;II)V", [action, 0, 0]);
    interpreter.invokeVirtual(g3d, "renderFigure", "(Lcom/mascotcapsule/micro3d/v3/Figure;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;)V", [
      figure, 0, 0, layout, effect,
    ]);
    const at = (x: number, y: number) => {
      const i = (y * 64 + x) * 4;
      return [surface.pixels[i], surface.pixels[i + 1], surface.pixels[i + 2], surface.pixels[i + 3]];
    };
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);

    surface.pixels.fill(0);
    interpreter.invokeVirtual(figure, "setPosture", "(Lcom/mascotcapsule/micro3d/v3/ActionTable;II)V", [action, 0, 2 << 16]);
    interpreter.invokeVirtual(g3d, "renderFigure", "(Lcom/mascotcapsule/micro3d/v3/Figure;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;)V", [
      figure, 0, 0, layout, effect,
    ]);
    expect(at(32, 32)).toEqual([0, 0, 0, 0]);
    expect(at(36, 32)).toEqual([255, 0, 0, 255]);
    const caught = (run: () => unknown): string => {
      try {
        run();
        return "none";
      } catch (error) {
        const handle = (error as { handle?: number }).handle ?? 0;
        return handle ? runtime.classNameOf(handle) : String(error);
      }
    };
    expect(caught(() => interpreter.invokeVirtual(action, "getNumFrames", "(I)I", [5]))).toBe("java/lang/IllegalArgumentException");
    expect(caught(() => interpreter.invokeVirtual(figure, "setPosture", "(Lcom/mascotcapsule/micro3d/v3/ActionTable;II)V", [action, 9, 0]))).toBe("java/lang/IllegalArgumentException");
  });

  it("drawCommandList 解析命令列表并渲染图元/颜色/中心/缩放", () => {
    const { runtime, interpreter, obj } = setup();
    const surface = new Surface(64, 64);
    const graphics = runtime.allocateNative("javax/microedition/lcdui/Graphics", new Graphics(surface));
    const g3d = obj("Graphics3D");
    interpreter.invokeVirtual(g3d, "<init>", "()V", []);
    interpreter.invokeVirtual(g3d, "bind", "(Ljavax/microedition/lcdui/Graphics;)V", [graphics]);
    const layout = obj("FigureLayout");
    interpreter.invokeVirtual(layout, "<init>", "()V", []);
    interpreter.invokeVirtual(layout, "setCenter", "(II)V", [32, 32]);
    const effect = obj("Effect3D");
    interpreter.invokeVirtual(effect, "<init>", "()V", []);
    const array = (values: number[]) => {
      const handle = runtime.allocateArray("I", values.length);
      runtime.arrayAt(handle).values.splice(0, values.length, ...values);
      return handle;
    };
    const commands = array([
      0xfe000001,
      0x81000001, 0, // NOP 跳过 1 个 int
      0x90000000, 4096, 4096, // PARALLEL_SCALE
      0x85000000, 32, 32, // CENTER
      0x03010400, // 1 个三角形，颜色按命令给出
      -4096, -4096, 0,
      4096, -4096, 0,
      0, 4096, 0,
      0x0000ff00, // 绿色
      0x80000000, // END
    ]);
    interpreter.invokeVirtual(
      g3d,
      "drawCommandList",
      "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;[I)V",
      [0, 0, 0, layout, effect, commands],
    );
    const at = (x: number, y: number) => {
      const i = (y * 64 + x) * 4;
      return [surface.pixels[i], surface.pixels[i + 1], surface.pixels[i + 2], surface.pixels[i + 3]];
    };
    expect(at(32, 32)).toEqual([0, 255, 0, 255]);
    expect(at(0, 63)).toEqual([0, 0, 0, 0]);
    const bad = array([0x12345678, 0x80000000]);
    const caught = (run: () => unknown): string => {
      try {
        run();
        return "none";
      } catch (error) {
        const handle = (error as { handle?: number }).handle ?? 0;
        return handle ? runtime.classNameOf(handle) : String(error);
      }
    };
    expect(
      caught(() =>
        interpreter.invokeVirtual(
          g3d,
          "drawCommandList",
          "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;[I)V",
          [0, 0, 0, layout, effect, bad],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });

  it("renderPrimitives 支持法线光照、顶点法线与卡通阈值", () => {
    const { interpreter, obj, vector, array, surface, g3d, layout, effect, at } = makeScene();
    const renderDesc =
      "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;II[I[I[I[I)V";
    const light = obj("Light");
    interpreter.invokeVirtual(
      light,
      "<init>",
      "(Lcom/mascotcapsule/micro3d/v3/Vector3D;II)V",
      [vector(0, 0, 4096), 4096, 1024],
    );
    interpreter.invokeVirtual(
      effect,
      "setLight",
      "(Lcom/mascotcapsule/micro3d/v3/Light;)V",
      [light],
    );
    const vertices = array([
      -40000, -40000, 0,
      40000, -40000, 0,
      0, 40000, 0,
    ]);
    const empty = array([]);
    const colors = array([0xff0000]);
    const render = (command: number, normals: number[]) => {
      surface.pixels.fill(0);
      interpreter.invokeVirtual(g3d, "renderPrimitives", renderDesc, [
        0,
        0,
        0,
        layout,
        effect,
        command,
        1,
        vertices,
        array(normals),
        empty,
        colors,
      ]);
    };
    // NORMAL_SHADING：背光面只剩 25% 环境光，正向面全亮。
    render(0x03010601, [0, 0, -4096]);
    expect(at(32, 32)).toEqual([64, 0, 0, 255]);
    render(0x03010601, [0, 0, 4096]);
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);
    // PER_VERTEX 法线同样参与光照。
    render(0x03010701, [0, 0, -4096, 0, 0, -4096, 0, 0, -4096]);
    expect(at(32, 32)).toEqual([64, 0, 0, 255]);
    // 未设置 PATTR_LIGHTING 时即使有法线与 Light 也保持原色。
    render(0x03010600, [0, 0, -4096]);
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);

    // TOON_SHADING：按 threshold 在 high/low 间切换。
    interpreter.invokeVirtual(effect, "setShading", "(I)V", [1]);
    interpreter.invokeVirtual(effect, "setThreshold", "(III)V", [128, 255, 32]);
    render(0x03010601, [0, 0, 4096]);
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);
    render(0x03010601, [0, 0, -4096]);
    expect(at(32, 32)).toEqual([32, 0, 0, 255]);
  });

  it("命令列表支持 COL：COLORKEY／HALF/ADD/SUB 混合与 sphere map", () => {
    const {
      interpreter,
      obj,
      byteArray,
      surface,
      effect,
      at,
      drawCommandList,
    } = makeScene();
    const texture = obj("Texture");
    const bmp = makeBmp(2, 2, 32, [
      [255, 0, 255, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 0],
      [255, 255, 255, 255],
    ]);
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [byteArray(bmp), 1]);
    const texturedQuad = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x04013010, // QUADS + PDATA_TEXURE_COORD + PATTR_COLORKEY
      -131072, 131072, 0,
      131072, 131072, 0,
      131072, -131072, 0,
      -131072, -131072, 0,
      0, 0, 2, 0, 2, 2, 0, 2,
      0x80000000,
    ];
    drawCommandList(texturedQuad, texture);
    // 左上品红色键与左下 alpha=0 像素跳过。
    expect(at(16, 16)).toEqual([0, 0, 0, 0]);
    expect(at(16, 48)).toEqual([0, 0, 0, 0]);
    expect(at(48, 16)).toEqual([0, 255, 0, 255]);
    expect(at(48, 48)).toEqual([255, 255, 255, 255]);

    const fillBackground = (r: number, g: number, b: number) => {
      for (let i = 0; i < surface.pixels.length; i += 4) {
        surface.pixels[i] = r;
        surface.pixels[i + 1] = g;
        surface.pixels[i + 2] = b;
        surface.pixels[i + 3] = 255;
      }
    };
    const blendTriangle = (pattr: number, color: number) => [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x03000000 | (1 << 16) | 0x400 | pattr,
      -20000, -20000, 0,
      20000, -20000, 0,
      0, 20000, 0,
      color,
      0x80000000,
    ];
    fillBackground(0, 100, 200);
    drawCommandList(blendTriangle(0x20, 0xff0032), 0);
    expect(at(32, 32)).toEqual([127, 50, 125, 255]);
    fillBackground(100, 150, 200);
    drawCommandList(blendTriangle(0x40, 0xff6464), 0);
    expect(at(32, 32)).toEqual([255, 250, 255, 255]);
    fillBackground(100, 150, 200);
    drawCommandList(blendTriangle(0x60, 0x32c850), 0);
    expect(at(32, 32)).toEqual([50, 0, 120, 255]);

    const sphere = obj("Texture");
    const sphereBmp = makeBmp(2, 2, 32, [
      [10, 200, 30, 255],
      [10, 200, 30, 255],
      [10, 200, 30, 255],
      [10, 200, 30, 255],
    ]);
    interpreter.invokeVirtual(sphere, "<init>", "([BZ)V", [
      byteArray(sphereBmp),
      1,
    ]);
    interpreter.invokeVirtual(
      effect,
      "setSphereTexture",
      "(Lcom/mascotcapsule/micro3d/v3/Texture;)V",
      [sphere],
    );
    surface.pixels.fill(0);
    const sphereTriangle = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x03010602, // TRIANGLES + NORMAL_PER_FACE + COLOR_PER_COMMAND + PATTR_SPHERE_MAP
      -20000, -20000, 0,
      20000, -20000, 0,
      0, 20000, 0,
      0, 0, 4096,
      0xffffff,
      0x80000000,
    ];
    drawCommandList(sphereTriangle, 0);
    expect(at(32, 32)).toEqual([10, 200, 30, 255]);
  });

  it("COMMAND_CLIP 裁剪后续三角形与线段", () => {
    const { surface, drawCommandList, at } = makeScene();
    const clipped = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x84000000, 8, 12, 40, 44,
      0x04010400, // QUADS + COLOR_PER_COMMAND
      -131072, 131072, 0,
      131072, 131072, 0,
      131072, -131072, 0,
      -131072, -131072, 0,
      0xff0000,
      0x80000000,
    ];
    drawCommandList(clipped, 0);
    expect(at(20, 20)).toEqual([255, 0, 0, 255]);
    expect(at(4, 20)).toEqual([0, 0, 0, 0]);
    expect(at(50, 20)).toEqual([0, 0, 0, 0]);
    expect(at(20, 4)).toEqual([0, 0, 0, 0]);
    expect(at(20, 50)).toEqual([0, 0, 0, 0]);

    surface.pixels.fill(0);
    const clippedLine = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x84000000, 8, 12, 40, 44,
      0x02010400, // LINES + COLOR_PER_COMMAND
      -131072, 0, 0,
      131072, 0, 0,
      0x00ff00,
      0x80000000,
    ];
    drawCommandList(clippedLine, 0);
    expect(at(20, 32)).toEqual([0, 255, 0, 255]);
    expect(at(4, 32)).toEqual([0, 0, 0, 0]);
    expect(at(50, 32)).toEqual([0, 0, 0, 0]);
  });

  it("PRIMITVE_LINES 按 numPrims*2 顶点绘制线段并参与深度测试", () => {
    const { drawCommandList, at } = makeScene();
    const commands = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      0x02040800, // 4 条线，颜色按面
      // 第一条：红色 z=0
      -49152, 0, 0,
      -28672, 0, 0,
      // 第二条：蓝色更远 z=2，应被深度拒绝
      -49152, 0, 8192,
      -28672, 0, 8192,
      // 第三条：红色 z=0
      12288, 0, 0,
      32768, 0, 0,
      // 第四条：蓝色更近 z=-2，应覆盖
      12288, 0, -8192,
      32768, 0, -8192,
      0xff0000,
      0x0000ff,
      0xff0000,
      0x0000ff,
      0x80000000,
    ];
    drawCommandList(commands, 0);
    expect(at(22, 32)).toEqual([255, 0, 0, 255]);
    expect(at(38, 32)).toEqual([0, 0, 255, 255]);
    expect(at(32, 32)).toEqual([0, 0, 0, 0]);
  });

  it("PRIMITVE_POINT_SPRITES 支持参数格式、像素/局部尺寸、旋转与纹理", () => {
    const {
      interpreter,
      obj,
      array,
      byteArray,
      surface,
      g3d,
      layout,
      effect,
      at,
      drawCommandList,
    } = makeScene();
    const texture = obj("Texture");
    const bmp = makeBmp(2, 2, 32, [
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ]);
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [byteArray(bmp), 1]);
    const spriteCommand = (count: number, paramsType: number) =>
      0x05000000 | (count << 16) | paramsType;
    // PER_CMD：8 个参数全精灵共用，像素尺寸。
    const perCmd = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      spriteCommand(1, 0x1000),
      0, 0, 0,
      20, 20, 0, 0, 0, 2, 2, 1,
      0x80000000,
    ];
    drawCommandList(perCmd, texture);
    expect(at(26, 26)).toEqual([255, 0, 0, 255]);
    expect(at(38, 26)).toEqual([0, 255, 0, 255]);
    expect(at(26, 38)).toEqual([0, 0, 255, 255]);
    expect(at(38, 38)).toEqual([255, 255, 255, 255]);

    // 旋转 90°：纹理角随之旋转。
    surface.pixels.fill(0);
    const rotated = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      spriteCommand(1, 0x1000),
      0, 0, 0,
      20, 20, 1024, 0, 0, 2, 2, 1,
      0x80000000,
    ];
    drawCommandList(rotated, texture);
    expect(at(26, 26)).toEqual([0, 0, 255, 255]);
    expect(at(38, 26)).toEqual([255, 0, 0, 255]);
    expect(at(26, 38)).toEqual([255, 255, 255, 255]);
    expect(at(38, 38)).toEqual([0, 255, 0, 255]);

    // 局部尺寸 + 透视标记（parallel scale 下 20*4096 = 20px）。
    surface.pixels.fill(0);
    const localSize = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      spriteCommand(1, 0x1000),
      0, 0, 0,
      20 * 4096, 20 * 4096, 0, 0, 0, 2, 2, 0,
      0x80000000,
    ];
    drawCommandList(localSize, texture);
    expect(at(26, 26)).toEqual([255, 0, 0, 255]);
    expect(at(38, 38)).toEqual([255, 255, 255, 255]);

    // PER_FACE：每个精灵各自 8 个参数（2 个精灵）。
    surface.pixels.fill(0);
    const perFace = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
      spriteCommand(2, 0x2000),
      -49152, 0, 0,
      49152, 0, 0,
      8, 8, 0, 0, 0, 2, 2, 1,
      8, 8, 0, 0, 0, 2, 2, 1,
      0x80000000,
    ];
    drawCommandList(perFace, texture);
    expect(at(18, 30)).toEqual([255, 0, 0, 255]);
    expect(at(42, 30)).toEqual([255, 0, 0, 255]);
    expect(at(32, 32)).toEqual([0, 0, 0, 0]);

    // renderPrimitives 的 textureCoords 每精灵 8 个参数。
    surface.pixels.fill(0);
    const vertexCoords = array([0, 0, 0]);
    const emptyNormals = array([]);
    const spriteParams = array([20, 20, 0, 0, 0, 2, 2, 1]);
    const emptyColors = array([]);
    interpreter.invokeVirtual(
      g3d,
      "renderPrimitives",
      "(Lcom/mascotcapsule/micro3d/v3/Texture;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;II[I[I[I[I)V",
      [
        texture,
        0,
        0,
        layout,
        effect,
        0x05000000,
        1,
        vertexCoords,
        emptyNormals,
        spriteParams,
        emptyColors,
      ],
    );
    expect(at(26, 26)).toEqual([255, 0, 0, 255]);
    expect(at(38, 38)).toEqual([255, 255, 255, 255]);
  });

  it("命令列表光照命令与 COMMAND_THRESHOLD 生效", () => {
    const { drawCommandList, at } = makeScene();
    const baseLighting = [
      0xfe000001,
      0x90000000, 4096, 4096,
      0x85000000, 32, 32,
    ];
    const triangle = (normalZ: number) => [
      0x03010601, // TRIANGLES + NORMAL_PER_FACE + COLOR_PER_COMMAND + PATTR_LIGHTING
      -40000, -40000, 0,
      40000, -40000, 0,
      0, 40000, 0,
      0, 0, normalZ,
      0xff0000,
      0x80000000,
    ];
    drawCommandList(
      [
        ...baseLighting,
        0x83000001, // ENV_ATTR_LIGHTING
        0xa0000000, 1024,
        0xa1000000, 0, 0, 4096, 4096,
        ...triangle(-4096),
      ],
      0,
    );
    expect(at(32, 32)).toEqual([64, 0, 0, 255]);
    drawCommandList(
      [
        ...baseLighting,
        0x83000001,
        0xa0000000, 1024,
        0xa1000000, 0, 0, 4096, 4096,
        ...triangle(4096),
      ],
      0,
    );
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);
    drawCommandList(
      [
        ...baseLighting,
        0x83000005, // ENV_ATTR_LIGHTING | ENV_ATTR_TOON_SHADING
        0xa0000000, 0,
        0xa1000000, 0, 0, 4096, 4096,
        0xaf000000, 128, 255, 40,
        ...triangle(4096),
      ],
      0,
    );
    expect(at(32, 32)).toEqual([255, 0, 0, 255]);
    drawCommandList(
      [
        ...baseLighting,
        0x83000005,
        0xa0000000, 0,
        0xa1000000, 0, 0, 4096, 4096,
        0xaf000000, 128, 255, 40,
        ...triangle(-4096),
      ],
      0,
    );
    expect(at(32, 32)).toEqual([40, 0, 0, 255]);
  });

  it("MBAC T4 材质位 2 正确映射为 PATTR_LIGHTING", () => {
    const { interpreter, obj, vector, byteArray, g3d, layout, effect, at } =
      makeScene();
    const pushU8 = (out: number[], value: number) => out.push(value & 0xff);
    const pushU16 = (out: number[], value: number) => {
      out.push(value & 0xff, (value >> 8) & 0xff);
    };
    const pushI16 = (out: number[], value: number) => pushU16(out, value & 0xffff);
    const mbac: number[] = [];
    pushU8(mbac, 0x4d);
    pushU8(mbac, 0x42);
    pushU8(mbac, 2);
    pushU8(mbac, 0);
    pushU16(mbac, 4); // vertices
    pushU16(mbac, 0); // T3
    pushU16(mbac, 1); // T4
    pushU16(mbac, 1); // bones
    // 面法线朝向 -z，受 +z 方向光照射时应有光照。
    for (const value of [
      -20000, -20000, 0,
      -20000, 20000, 0,
      20000, 20000, 0,
      20000, -20000, 0,
    ]) {
      pushI16(mbac, value);
    }
    pushU16(mbac, 2); // material bit 2 = lighting
    for (const index of [0, 1, 2, 3]) pushU16(mbac, index);
    for (let i = 0; i < 8; i += 1) pushU8(mbac, 0);
    pushU16(mbac, 4);
    pushI16(mbac, -1);
    for (const value of [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 4096, 0]) pushI16(mbac, value);
    const texture = obj("Texture");
    const bmp = makeBmp(2, 2, 24, [
      [255, 255, 255],
      [255, 255, 255],
      [255, 255, 255],
      [255, 255, 255],
    ]);
    interpreter.invokeVirtual(texture, "<init>", "([BZ)V", [byteArray(bmp), 1]);
    const figure = obj("Figure");
    interpreter.invokeVirtual(figure, "<init>", "([B)V", [byteArray(mbac)]);
    interpreter.invokeVirtual(
      figure,
      "setTexture",
      "(Lcom/mascotcapsule/micro3d/v3/Texture;)V",
      [texture],
    );
    const light = obj("Light");
    interpreter.invokeVirtual(
      light,
      "<init>",
      "(Lcom/mascotcapsule/micro3d/v3/Vector3D;II)V",
      [vector(0, 0, 4096), 4096, 0],
    );
    interpreter.invokeVirtual(
      effect,
      "setLight",
      "(Lcom/mascotcapsule/micro3d/v3/Light;)V",
      [light],
    );
    interpreter.invokeVirtual(
      g3d,
      "renderFigure",
      "(Lcom/mascotcapsule/micro3d/v3/Figure;IILcom/mascotcapsule/micro3d/v3/FigureLayout;Lcom/mascotcapsule/micro3d/v3/Effect3D;)V",
      [figure, 0, 0, layout, effect],
    );
    expect(at(32, 32)).toEqual([0, 0, 0, 255]);
  });
});
