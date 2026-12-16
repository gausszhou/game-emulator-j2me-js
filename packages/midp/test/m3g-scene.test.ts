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

describe("M3G 场景图工具", () => {
  it("duplicate 深复制 Node 子树并重映射内部引用", () => {
    const h = harness();
    const world = h.make(`${P}/World`);
    const camera = h.make(`${P}/Camera`);
    const group = h.make(`${P}/Group`);
    const child = h.make(`${P}/Group`);
    h.call(child, "setUserID", "(I)V", [77]);
    h.call(group, "setTranslation", "(FFF)V", [1, 2, 3]);
    h.call(group, "addChild", `(L${P}/Node;)V`, [child]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [group]);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);

    const copy = h.call(world, "duplicate", `()L${P}/Object3D;`)!;
    expect(copy).not.toBe(world);
    expect(h.runtime.classNameOf(copy)).toBe(`${P}/World`);
    expect(h.call(copy, "getChildCount", "()I")).toBe(2);
    const copiedCamera = h.call(copy, "getActiveCamera", `()L${P}/Camera;`)!;
    expect(copiedCamera).not.toBe(camera);
    expect(h.call(copiedCamera, "getParent", `()L${P}/Node;`)).toBe(copy);

    const copiedGroup = h.call(copy, "getChild", `(I)L${P}/Node;`, [1])!;
    expect(copiedGroup).not.toBe(group);
    const copiedChild = h.call(copiedGroup, "getChild", `(I)L${P}/Node;`, [0])!;
    expect(copiedChild).not.toBe(child);
    expect(h.call(copiedChild, "getUserID", "()I")).toBe(77);
    // 原场景图保持不变
    expect(h.call(group, "getParent", `()L${P}/Node;`)).toBe(world);
    expect(h.call(child, "getParent", `()L${P}/Node;`)).toBe(group);
  });

  it("duplicate 非 Node 对象共享引用但独立可变状态", () => {
    const h = harness();
    const material = h.make(`${P}/Material`);
    h.call(material, "setColor", "(II)V", [2048, 0xff112233 | 0]);
    const copy = h.call(material, "duplicate", `()L${P}/Object3D;`)!;
    expect(copy).not.toBe(material);
    expect(h.runtime.classNameOf(copy)).toBe(`${P}/Material`);
    expect(h.call(copy, "getColor", "(I)I", [2048])).toBe(h.call(material, "getColor", "(I)I", [2048]));
    h.call(copy, "setColor", "(II)V", [2048, 0xff445566 | 0]);
    expect(h.call(material, "getColor", "(I)I", [2048])).toBe(0xff112233 | 0);
  });

  it("Node.align 将 Z 轴对准参考节点", () => {
    const h = harness();
    const world = h.make(`${P}/World`);
    const node = h.make(`${P}/Group`);
    const reference = h.make(`${P}/Group`);
    h.call(reference, "setTranslation", "(FFF)V", [0, 0, -5]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [node]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [reference]);
    // Z 指向 reference 原点，Y 参考 reference 的 Y 轴。
    h.call(node, "setAlignment", `(L${P}/Node;IL${P}/Node;I)V`, [0, 145, reference, 147]);
    h.call(node, "align", `(L${P}/Node;)V`, [reference]);
    const transform = h.make(`${P}/Transform`);
    const matrix = h.array("F", new Array(16).fill(0));
    h.call(node, "getCompositeTransform", `(L${P}/Transform;)V`, [transform]);
    h.call(transform, "get", "([F)V", [matrix]);
    const m = h.runtime.arrayAt(matrix).values;
    // 局部 Z 轴 → 世界 -Z（列主索引 2,6,10）
    expect(m[2]).toBeCloseTo(0, 4);
    expect(m[6]).toBeCloseTo(0, 4);
    expect(m[10]).toBeCloseTo(-1, 4);
    // 局部 Y 轴保持世界 +Y
    expect(m[1]).toBeCloseTo(0, 4);
    expect(m[5]).toBeCloseTo(1, 4);
    expect(m[9]).toBeCloseTo(0, 4);
  });

  it("Node.align 拒绝跨场景图的参考节点", () => {
    const h = harness();
    const node = h.make(`${P}/Group`);
    const foreign = h.make(`${P}/Group`);
    h.call(node, "setAlignment", `(L${P}/Node;IL${P}/Node;I)V`, [0, 145, 0, 144]);
    expect(() => h.call(node, "align", `(L${P}/Node;)V`, [foreign])).toThrow();
  });
});
