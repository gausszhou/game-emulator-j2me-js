import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, Image, installLcdui } from "../src/index.ts";

const P = "javax/microedition/m3g";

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
  const array = (type: string, values: number[]) => {
    const handle = runtime.allocateArray(type, values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const vertexBuffer = (positions: number[]) => {
    const pos = make(`${P}/VertexArray`, "(III)V", [positions.length / 3, 3, 2]);
    call(pos, "set", "(II[S)V", [0, positions.length / 3, array("S", positions)]);
    const buffer = make(`${P}/VertexBuffer`);
    call(buffer, "setPositions", `(L${P}/VertexArray;F[F)V`, [pos, 0.001, array("F", [0, 0, 0])]);
    return buffer;
  };
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeStatic(className, name, descriptor, args);
  return { runtime, make, call, callStatic, array, vertexBuffer };
}

const QUAD = [-1000, -1000, -3000, 1000, -1000, -3000, -1000, 1000, -3000, 1000, 1000, -3000];

describe("M3G MorphingMesh / SkinnedMesh", () => {
  it("MorphingMesh 保存 morph target 与权重", () => {
    const h = harness();
    const base = h.vertexBuffer(QUAD);
    const target = h.vertexBuffer(QUAD.map((value, index) => (index % 3 === 0 ? value + 500 : value)));
    const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
    const morph = h.make(
      `${P}/MorphingMesh`,
      `(L${P}/VertexBuffer;[L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`,
      [base, h.array(`L${P}/VertexBuffer;`, [target]), strip, 0],
    );
    expect(h.call(morph, "getMorphTargetCount", "()I")).toBe(1);
    expect(h.call(morph, "getMorphTarget", `(I)L${P}/VertexBuffer;`, [0])).toBe(target);
    h.call(morph, "setWeights", "([F)V", [h.array("F", [0.25])]);
    const out = h.array("F", [0]);
    h.call(morph, "getWeights", "([F)V", [out]);
    expect(h.runtime.arrayAt(out).values[0]).toBeCloseTo(0.25, 6);
  });

  it("MorphingMesh 权重参与顶点位置计算", () => {
    const h = harness();
    const base = h.vertexBuffer(QUAD);
    h.call(base, "setDefaultColor", "(I)V", [0xffff0000]);
    const shifted = h.vertexBuffer(QUAD.map((value, index) => (index % 3 === 0 ? value + 4000 : value)));
    const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
    const appearance = h.make(`${P}/Appearance`);
    const morph = h.make(
      `${P}/MorphingMesh`,
      `(L${P}/VertexBuffer;[L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`,
      [base, h.array(`L${P}/VertexBuffer;`, [shifted]), strip, appearance],
    );
    const camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
    const background = h.make(`${P}/Background`);
    h.call(background, "setColor", "(I)V", [0xff000000]);
    const world = h.make(`${P}/World`);
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [morph]);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
    h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);

    const render = () => {
      const target = h.callStatic(
        "javax/microedition/lcdui/Image",
        "createImage",
        "(II)Ljavax/microedition/lcdui/Image;",
        [16, 16],
      )!;
      const graphics = h.call(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
      const g3d = h.callStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
      h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
      h.call(g3d, "render", `(L${P}/World;)V`, [world]);
      h.call(g3d, "releaseTarget", "()V");
      return h.runtime.hostAt<Image>(target).pixels;
    };

    const center = (8 * 16 + 8) * 4;
    const neutral = render();
    expect(neutral[center]).toBeGreaterThan(200);
    h.call(morph, "setWeights", "([F)V", [h.array("F", [1])]);
    const morphedPixels = render();
    // 目标把四边形整体右移 4 个单位，中心露出背景色。
    expect(morphedPixels[center]).toBeLessThan(40);
  });

  it("SkinnedMesh 骨骼动画移动顶点", () => {
    const h = harness();
    const base = h.vertexBuffer(QUAD);
    h.call(base, "setDefaultColor", "(I)V", [0xffff0000]);
    const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
    const appearance = h.make(`${P}/Appearance`);
    const skeleton = h.make(`${P}/Group`);
    const bone = h.make(`${P}/Group`);
    h.call(skeleton, "addChild", `(L${P}/Node;)V`, [bone]);
    const mesh = h.make(
      `${P}/SkinnedMesh`,
      `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;L${P}/Group;)V`,
      [base, strip, appearance, skeleton],
    );
    h.call(mesh, "addTransform", `(L${P}/Node;III)V`, [bone, 1, 0, 4]);
    const camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
    const background = h.make(`${P}/Background`);
    h.call(background, "setColor", "(I)V", [0xff000000]);
    const world = h.make(`${P}/World`);
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [skeleton]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
    h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);

    const render = () => {
      const target = h.callStatic(
        "javax/microedition/lcdui/Image",
        "createImage",
        "(II)Ljavax/microedition/lcdui/Image;",
        [16, 16],
      )!;
      const graphics = h.call(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
      const g3d = h.callStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
      h.call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
      h.call(g3d, "render", `(L${P}/World;)V`, [world]);
      h.call(g3d, "releaseTarget", "()V");
      return h.runtime.hostAt<Image>(target).pixels;
    };

    const center = (8 * 16 + 8) * 4;
    expect(render()[center]).toBeGreaterThan(200);
    // 骨骼在绑定姿态基础上平移 2 个单位，四边形整体右移，中心露出背景。
    h.call(bone, "setTranslation", "(FFF)V", [2, 0, 0]);
    expect(render()[center]).toBeLessThan(40);

    // getBoneTransform 返回 addTransform 时记录的绑定姿态，而不是当前姿态。
    const rest = h.make(`${P}/Transform`);
    h.call(mesh, "getBoneTransform", `(L${P}/Node;L${P}/Transform;)V`, [bone, rest]);
    const matrix = h.array("F", new Array(16).fill(0));
    h.call(rest, "get", "([F)V", [matrix]);
    expect(h.runtime.arrayAt(matrix).values[3]).toBe(0);
    expect(h.runtime.arrayAt(matrix).values[7]).toBe(0);
    expect(h.runtime.arrayAt(matrix).values[11]).toBe(0);
  });

  it("SkinnedMesh 绑定骨骼并可查询顶点权重", () => {
    const h = harness();
    const base = h.vertexBuffer(QUAD);
    const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
    const skeleton = h.make(`${P}/Group`);
    const bone = h.make(`${P}/Group`);
    h.call(skeleton, "addChild", `(L${P}/Node;)V`, [bone]);
    const mesh = h.make(
      `${P}/SkinnedMesh`,
      `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;L${P}/Group;)V`,
      [base, strip, 0, skeleton],
    );
    h.call(mesh, "addTransform", `(L${P}/Node;III)V`, [bone, 2, 0, 4]);
    expect(h.call(mesh, "getSkeleton", `()L${P}/Group;`)).toBe(skeleton);
    expect(h.call(mesh, "getBoneVertices", `(L${P}/Node;[I[F)I`, [bone, 0, 0])).toBe(4);
    const indices = h.array("I", [0, 0, 0, 0]);
    const weights = h.array("F", [0, 0, 0, 0]);
    expect(h.call(mesh, "getBoneVertices", `(L${P}/Node;[I[F)I`, [bone, indices, weights])).toBe(4);
    expect(h.runtime.arrayAt(indices).values).toEqual([0, 1, 2, 3]);
    expect(h.runtime.arrayAt(weights).values).toEqual([2, 2, 2, 2]);
  });
});
