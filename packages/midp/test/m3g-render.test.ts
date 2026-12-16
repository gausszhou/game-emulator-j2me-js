import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Image, installLcdui } from "../src/index.ts";

const P = "javax/microedition/m3g";
const GRAPHICS3D = `${P}/Graphics3D`;
const TRANSFORM = `${P}/Transform`;
const CAMERA = `${P}/Camera`;
const VERTEX_ARRAY = `${P}/VertexArray`;
const VERTEX_BUFFER = `${P}/VertexBuffer`;
const TRIANGLE_STRIP = `${P}/TriangleStripArray`;
const APPEARANCE = `${P}/Appearance`;
const WORLD = `${P}/World`;
const GROUP = `${P}/Group`;
const MESH = `${P}/Mesh`;
const BACKGROUND = `${P}/Background`;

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
  const shortArray = (values: number[]) => {
    const handle = runtime.allocateArray("S", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const intArray = (values: number[]) => {
    const handle = runtime.allocateArray("I", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const byteArray = (values: number[]) => {
    const handle = runtime.allocateArray("B", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const floatArray = (values: number[]) => {
    const handle = runtime.allocateArray("F", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  return { runtime, vm, make, call, stat, shortArray, intArray, byteArray, floatArray };
}

function makeGraphicsTarget(h: ReturnType<typeof harness>, width: number, height: number) {
  const image = h.stat("javax/microedition/lcdui/Image", "createImage", "(II)Ljavax/microedition/lcdui/Image;", [width, height])!;
  const graphics = h.call(image, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
  return { image, graphics, pixels: h.runtime.hostAt<Image>(image).pixels };
}

describe("M3G-2 变换、场景图与软件光栅器", () => {
  it("Transform：平移/旋转/缩放/求逆/变换 float[] 与 VertexArray", () => {
    const h = harness();
    const transform = h.make(TRANSFORM);
    const vectors = h.floatArray([0, 0, 0, 1]);
    h.call(transform, "postTranslate", "(FFF)V", [10, 20, 30]);
    h.call(transform, "transform", "([F)V", [vectors]);
    expect(h.runtime.arrayAt(vectors).values.slice(0, 4).map((v) => Math.round(v))).toEqual([10, 20, 30, 1]);

    // 90° 绕 Z 轴：X 轴单位向量 → (0,1,0)
    h.call(transform, "setIdentity", "()V");
    h.call(transform, "postRotate", "(FFFF)V", [90, 0, 0, 1]);
    const rotated = h.floatArray([1, 0, 0, 0]);
    h.call(transform, "transform", "([F)V", [rotated]);
    const rv = h.runtime.arrayAt(rotated).values;
    expect(rv[0]).toBeCloseTo(0, 5);
    expect(rv[1]).toBeCloseTo(1, 5);

    // 逆矩阵抵销平移
    h.call(transform, "setIdentity", "()V");
    h.call(transform, "postTranslate", "(FFF)V", [3, -4, 5]);
    const inverse = h.make(TRANSFORM);
    h.call(transform, "set", `(L${TRANSFORM};)V`, [inverse]);
    h.call(inverse, "invert", "()V");
    h.call(inverse, "postMultiply", `(L${TRANSFORM};)V`, [transform]);
    const out = h.floatArray(new Array(16).fill(0));
    h.call(inverse, "get", "([F)V", [out]);
    const m = h.runtime.arrayAt(out).values;
    for (let i = 0; i < 4; i += 1) {
      for (let j = 0; j < 4; j += 1) {
        expect(m[i * 4 + j]).toBeCloseTo(i === j ? 1 : 0, 5);
      }
    }

    // Transform.transform(VertexArray, float[], true)
    const va2 = h.make(VERTEX_ARRAY, "(III)V", [2, 3, 2]);
    h.call(va2, "set", "(II[S)V", [0, 2, h.shortArray([1, 2, 3, 4, 5, 6])]);
    const t2 = h.make(TRANSFORM);
    h.call(t2, "postTranslate", "(FFF)V", [1, 1, 1]);
    const out4 = h.floatArray(new Array(8).fill(0));
    h.call(t2, "transform", `(L${VERTEX_ARRAY};[FZ)V`, [va2, out4, 1]);
    expect(h.runtime.arrayAt(out4).values.slice(0, 4).map((v) => Math.round(v))).toEqual([2, 3, 4, 1]);
  });

  it("Transformable / Camera / Group / World 基本语义", () => {
    const h = harness();
    const camera = h.make(CAMERA);
    const params = h.floatArray([0, 0, 0, 0]);
    expect(h.call(camera, "getProjection", "([F)I", [params])).toBe(48);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1.5, 1, 100]);
    expect(h.call(camera, "getProjection", "([F)I", [params])).toBe(50);
    expect(h.runtime.arrayAt(params).values.slice(0, 4)).toEqual([60, 1.5, 1, 100]);
    const proj = h.make(TRANSFORM);
    expect(h.call(camera, "getProjection", `(L${TRANSFORM};)I`, [proj])).toBe(50);

    const group = h.make(GROUP);
    const child = h.make(GROUP);
    h.call(group, "addChild", `(L${P}/Node;)V`, [child]);
    expect(h.call(group, "getChildCount", "()I")).toBe(1);
    expect(h.call(child, "getParent", `()L${P}/Node;`)).toBe(group);
    h.call(group, "removeChild", `(L${P}/Node;)V`, [child]);
    expect(h.call(group, "getChildCount", "()I")).toBe(0);

    const world = h.make(WORLD);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
    h.call(world, "setBackground", `(L${P}/Background;)V`, [h.make(BACKGROUND)]);
    expect(h.call(world, "getActiveCamera", `()L${P}/Camera;`)).toBe(camera);
    expect(() => h.call(world, "addChild", `(L${P}/Node;)V`, [world])).toThrow();
  });

  it("immediate 模式渲染全屏红色四边形到 LCDUI Image 目标", () => {
    const h = harness();
    const target = makeGraphicsTarget(h, 16, 16);
    const g3d = h.stat(GRAPHICS3D, "getInstance", `()L${GRAPHICS3D};`)!;

    const positions = h.make(VERTEX_ARRAY, "(III)V", [4, 3, 2]);
    h.call(positions, "set", "(II[S)V", [
      0,
      4,
      h.shortArray([-100, -100, -100, 100, -100, -100, -100, 100, -100, 100, 100, -100]),
    ]);
    const vb = h.make(VERTEX_BUFFER);
    h.call(vb, "setPositions", `(L${VERTEX_ARRAY};F[F)V`, [positions, 0.03, 0]);
    h.call(vb, "setDefaultColor", "(I)V", [0xffff0000]);
    const indices = h.make(TRIANGLE_STRIP, "(I[I)V", [0, h.intArray([4])]);
    const appearance = h.make(APPEARANCE);
    const camera = h.make(CAMERA);
    h.call(camera, "setPerspective", "(FFFF)V", [90, 1, 1, 10]);

    h.call(g3d, "setCamera", `(L${CAMERA};L${TRANSFORM};)V`, [camera, 0]);
    h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [target.graphics]);
    h.call(g3d, "render", `(L${VERTEX_BUFFER};L${P}/IndexBuffer;L${APPEARANCE};L${TRANSFORM};)V`, [vb, indices, appearance, 0]);
    h.call(g3d, "releaseTarget", "()V");

    const center = (8 * 16 + 8) * 4;
    const px = [...target.pixels.slice(center, center + 4)];
    // 目标 Image 由 Graphics2D 绘制后 RGB 为红，alpha 在 Image 上为 255
    expect(px[0]).toBeGreaterThan(240);
    expect(px[1]).toBeLessThan(10);
    expect(px[2]).toBeLessThan(10);
    expect(px[3]).toBe(255);
  });

  it("z-buffer 保留先画的近处物体；clear 填充背景色", () => {
    const h = harness();
    const target = makeGraphicsTarget(h, 16, 16);
    const g3d = h.stat(GRAPHICS3D, "getInstance", `()L${GRAPHICS3D};`)!;
    const camera = h.make(CAMERA);
    h.call(camera, "setPerspective", "(FFFF)V", [90, 1, 1, 10]);
    h.call(g3d, "setCamera", `(L${CAMERA};L${TRANSFORM};)V`, [camera, 0]);
    h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [target.graphics]);

    const background = h.make(BACKGROUND);
    h.call(background, "setColor", "(I)V", [0xff0000ff]);
    h.call(g3d, "clear", `(L${BACKGROUND};)V`, [background]);
    const corner = (1 * 16 + 1) * 4;
    expect([...target.pixels.slice(corner, corner + 4)]).toEqual([0, 0, 255, 255]);

    const makeQuad = (z: number, color: number) => {
      const positions = h.make(VERTEX_ARRAY, "(III)V", [4, 3, 2]);
      h.call(positions, "set", "(II[S)V", [
        0,
        4,
        h.shortArray([-100, -100, z, 100, -100, z, -100, 100, z, 100, 100, z]),
      ]);
      const vb = h.make(VERTEX_BUFFER);
      h.call(vb, "setPositions", `(L${VERTEX_ARRAY};F[F)V`, [positions, 0.03, 0]);
      h.call(vb, "setDefaultColor", "(I)V", [color]);
      return { vb, ib: h.make(TRIANGLE_STRIP, "(I[I)V", [0, h.intArray([4])]), appearance: h.make(APPEARANCE) };
    };
    const near = makeQuad(-100, 0xff00ff00);
    const far = makeQuad(-300, 0xffff0000);
    const renderSubmesh = (quad: ReturnType<typeof makeQuad>) =>
      h.call(g3d, "render", `(L${VERTEX_BUFFER};L${P}/IndexBuffer;L${APPEARANCE};L${TRANSFORM};)V`, [quad.vb, quad.ib, quad.appearance, 0]);
    renderSubmesh(near);
    renderSubmesh(far);
    h.call(g3d, "releaseTarget", "()V");
    const center = (8 * 16 + 8) * 4;
    expect([...target.pixels.slice(center, center + 4)]).toEqual([0, 255, 0, 255]);
  });

  it("World 场景图：相机视角、Mesh、Background 自动清屏", () => {
    const h = harness();
    const target = makeGraphicsTarget(h, 16, 16);
    const g3d = h.stat(GRAPHICS3D, "getInstance", `()L${GRAPHICS3D};`)!;
    const positions = h.make(VERTEX_ARRAY, "(III)V", [4, 3, 2]);
    h.call(positions, "set", "(II[S)V", [
      0,
      4,
      h.shortArray([-100, -100, -300, 100, -100, -300, -100, 100, -300, 100, 100, -300]),
    ]);
    const vb = h.make(VERTEX_BUFFER);
    h.call(vb, "setPositions", `(L${VERTEX_ARRAY};F[F)V`, [positions, 0.03, 0]);
    h.call(vb, "setDefaultColor", "(I)V", [0xffffff00]);
    const ib = h.make(TRIANGLE_STRIP, "(I[I)V", [0, h.intArray([4])]);
    const appearance = h.make(APPEARANCE);
    const mesh = h.make(MESH, `(L${VERTEX_BUFFER};L${P}/IndexBuffer;L${APPEARANCE};)V`, [vb, ib, appearance]);
    // 注意 Mesh 单 submesh 构造器描述符里 IndexBuffer 是抽象类名
    const camera = h.make(CAMERA);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 1, 10]);
    const background = h.make(BACKGROUND);
    h.call(background, "setColor", "(I)V", [0xff0000ff]);
    const world = h.make(WORLD);
    h.call(world, "setActiveCamera", `(L${CAMERA};)V`, [camera]);
    h.call(world, "setBackground", `(L${BACKGROUND};)V`, [background]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
    // 相机也要挂进 World 才合法
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [target.graphics]);
    expect(() => h.call(g3d, "render", `(L${WORLD};)V`, [world])).not.toThrow();
    h.call(g3d, "releaseTarget", "()V");
    const center = (8 * 16 + 8) * 4;
    const px = [...target.pixels.slice(center, center + 4)];
    expect(px[0]).toBeGreaterThan(240);
    expect(px[1]).toBeGreaterThan(240);
    expect(px[2]).toBeLessThan(10);
  });
});
