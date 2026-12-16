import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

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
  return { runtime, vm, make, call, array };
}

/** 单位四边形在 z=-3，朝向 +Z；UV 为 0..1。 */
function buildScene(h: ReturnType<typeof harness>, withCamera: boolean) {
  const positions = h.array("S", [
    -1000, -1000, -3000, 1000, -1000, -3000, -1000, 1000, -3000, 1000, 1000, -3000,
  ]);
  const uvs = h.array("S", [0, 0, 1000, 0, 0, 1000, 1000, 1000]);
  const pos = h.make(`${P}/VertexArray`, "(III)V", [4, 3, 2]);
  h.call(pos, "set", "(II[S)V", [0, 4, positions]);
  const tex = h.make(`${P}/VertexArray`, "(III)V", [4, 2, 2]);
  h.call(tex, "set", "(II[S)V", [0, 4, uvs]);
  const buffer = h.make(`${P}/VertexBuffer`);
  h.call(buffer, "setPositions", `(L${P}/VertexArray;F[F)V`, [pos, 0.001, h.array("F", [0, 0, 0])]);
  h.call(buffer, "setTexCoords", `(IL${P}/VertexArray;F[F)V`, [0, tex, 0.001, h.array("F", [0, 0, 0])]);
  const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
  const appearance = h.make(`${P}/Appearance`);
  const mesh = h.make(`${P}/Mesh`, `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`, [
    buffer,
    strip,
    appearance,
  ]);
  const group = h.make(`${P}/World`);
  h.call(group, "addChild", `(L${P}/Node;)V`, [mesh]);
  let camera = 0;
  if (withCamera) {
    camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
    h.call(group, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(group, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
  }
  return { group, mesh, camera };
}

describe("M3G 拾取", () => {
  it("射线拾取命中四边形并填充距离、法线与纹理坐标", () => {
    const h = harness();
    const { group, mesh } = buildScene(h, false);
    const ri = h.make(`${P}/RayIntersection`);
    const hit = h.call(
      group,
      "pick",
      `(IFFFFFFL${P}/RayIntersection;)Z`,
      [-1, 0, 0, 0, 0, 0, -1, ri],
    );
    expect(hit).toBe(1);
    expect(h.call(ri, "getIntersected", `()L${P}/Node;`)).toBe(mesh);
    expect(h.call(ri, "getSubmeshIndex", "()I")).toBe(0);
    expect(h.call(ri, "getDistance", "()F")).toBeCloseTo(3, 5);
    expect(h.call(ri, "getNormalX", "()F")).toBeCloseTo(0, 5);
    expect(h.call(ri, "getNormalY", "()F")).toBeCloseTo(0, 5);
    expect(h.call(ri, "getNormalZ", "()F")).toBeCloseTo(1, 5);
    expect(h.call(ri, "getTextureS", "(I)F", [0])).toBeCloseTo(0.5, 4);
    expect(h.call(ri, "getTextureT", "(I)F", [0])).toBeCloseTo(0.5, 4);
    const ray = h.array("F", [0, 0, 0, 0, 0, 0]);
    h.call(ri, "getRay", "([F)V", [ray]);
    expect(h.runtime.arrayAt(ray).values).toEqual([0, 0, 0, 0, 0, -1]);
  });

  it("射线未命中时返回 false 且不修改 RayIntersection", () => {
    const h = harness();
    const { group } = buildScene(h, false);
    const ri = h.make(`${P}/RayIntersection`);
    const hit = h.call(
      group,
      "pick",
      `(IFFFFFFL${P}/RayIntersection;)Z`,
      [-1, 2, 0, 0, 0, 0, -1, ri],
    );
    expect(hit).toBe(0);
    expect(h.call(ri, "getIntersected", `()L${P}/Node;`)).toBe(0);
    expect(h.call(ri, "getDistance", "()F")).toBe(0);
  });

  it("屏幕坐标拾取通过相机反投影生成射线", () => {
    const h = harness();
    const { group, mesh, camera } = buildScene(h, true);
    const ri = h.make(`${P}/RayIntersection`);
    const hit = h.call(
      group,
      "pick",
      `(IFFL${P}/Camera;L${P}/RayIntersection;)Z`,
      [-1, 0.5, 0.5, camera, ri],
    );
    expect(hit).toBe(1);
    expect(h.call(ri, "getIntersected", `()L${P}/Node;`)).toBe(mesh);
    const ray = h.array("F", [0, 0, 0, 0, 0, 0]);
    h.call(ri, "getRay", "([F)V", [ray]);
    const values = h.runtime.arrayAt(ray).values;
    // 射线方向朝 -Z，且长度非零
    expect(values[5]).toBeLessThan(0);
    expect(Math.hypot(values[3]!, values[4]!, values[5]!)).toBeGreaterThan(0);
  });

  it("RayIntersection 默认值与参数校验", () => {
    const h = harness();
    const ri = h.make(`${P}/RayIntersection`);
    expect(h.call(ri, "getNormalZ", "()F")).toBe(1);
    const ray = h.array("F", new Array(6).fill(0));
    h.call(ri, "getRay", "([F)V", [ray]);
    expect(h.runtime.arrayAt(ray).values).toEqual([0, 0, 0, 0, 0, 1]);
    const { group } = buildScene(h, false);
    expect(() =>
      h.call(group, "pick", `(IFFFFFFL${P}/RayIntersection;)Z`, [-1, 0, 0, 0, 0, 0, 0, ri]),
    ).toThrow();
  });
});
