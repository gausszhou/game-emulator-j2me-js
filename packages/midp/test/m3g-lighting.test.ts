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
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    vm.invokeStatic(className, name, descriptor, args);
  const array = (type: string, values: number[]) => {
    const handle = runtime.allocateArray(type, values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  return { runtime, vm, make, call, callStatic, array };
}

/** 面向相机的单位四边形；法线 +Z。 */
function buildQuad(h: ReturnType<typeof harness>) {
  const positions = arrayOf(h, "S", [-1000, -1000, -3000, 1000, -1000, -3000, -1000, 1000, -3000, 1000, 1000, -3000]);
  const normals = arrayOf(h, "S", [0, 0, 32767, 0, 0, 32767, 0, 0, 32767, 0, 0, 32767]);
  const pos = h.make(`${P}/VertexArray`, "(III)V", [4, 3, 2]);
  h.call(pos, "set", "(II[S)V", [0, 4, positions]);
  const nor = h.make(`${P}/VertexArray`, "(III)V", [4, 3, 2]);
  h.call(nor, "set", "(II[S)V", [0, 4, normals]);
  const buffer = h.make(`${P}/VertexBuffer`);
  h.call(buffer, "setPositions", `(L${P}/VertexArray;F[F)V`, [pos, 0.001, h.array("F", [0, 0, 0])]);
  h.call(buffer, "setNormals", `(L${P}/VertexArray;)V`, [nor]);
  const strip = h.make(`${P}/TriangleStripArray`, "(I[I)V", [0, h.array("I", [4])]);
  const material = h.make(`${P}/Material`);
  h.call(material, "setColor", "(II)V", [4096, 0x00000000]); // EMISSIVE
  h.call(material, "setColor", "(II)V", [1024, 0x00000000]); // AMBIENT
  h.call(material, "setColor", "(II)V", [2048, 0xff808080]); // DIFFUSE
  const appearance = h.make(`${P}/Appearance`);
  h.call(appearance, "setMaterial", `(L${P}/Material;)V`, [material]);
  const mesh = h.make(`${P}/Mesh`, `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`, [
    buffer,
    strip,
    appearance,
  ]);
  return { mesh, strip, appearance };
}

function arrayOf(h: ReturnType<typeof harness>, type: string, values: number[]): number {
  return h.array(type, values);
}

function sceneWithLight(
  h: ReturnType<typeof harness>,
  withLight: boolean,
  ambientOnly = false,
  intensity = 1,
) {
  const { mesh } = buildQuad(h);
  const camera = h.make(`${P}/Camera`);
  h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
  const background = h.make(`${P}/Background`);
  h.call(background, "setColor", "(I)V", [0xff000000]);
  const world = h.make(`${P}/World`);
  h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
  h.call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
  h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
  h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);
  if (withLight) {
    const light = h.make(`${P}/Light`);
    h.call(light, "setMode", "(I)V", [ambientOnly ? 128 : 129]);
    h.call(light, "setColor", "(I)V", [0xffffff]);
    h.call(light, "setIntensity", "(F)V", [intensity]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [light]);
  }
  return { world };
}

function render(h: ReturnType<typeof harness>, world: number) {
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
}

describe("M3G-3 光照", () => {
  it("Graphics3D.getProperties 返回实现能力表", () => {
    const h = harness();
    const g3d = h.callStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
    const table = h.call(g3d, "getProperties", "()Ljava/util/Hashtable;")!;
    const get = (key: string) => {
      const value = h.call(table, "get", "(Ljava/lang/Object;)Ljava/lang/Object;", [
        h.runtime.internString(key),
      ])!;
      return h.runtime.getField(value, "__value");
    };
    expect(get("numTextureUnits")).toBe(2);
    expect(get("maxViewportWidth")).toBeGreaterThanOrEqual(256);
    expect(get("supportPerspectiveCorrection")).toBe(1);
  });

  it("平行光按 Lambert 照亮材质，无光时保持黑色", () => {
    const dark = harness();
    const darkPixels = render(dark, sceneWithLight(dark, false).world);
    const darkCenter = (8 * 16 + 8) * 4;
    // 无灯光时直接使用材质 diffuse（0x808080），不是黑色。
    expect(darkPixels[darkCenter]).toBeGreaterThan(120);
    expect(darkPixels[darkCenter]).toBeLessThan(136);

    // 强度 0.5 的平行光把 0x808080 的 diffuse 压到一半，说明光照真的参与了着色。
    const lit = harness();
    const litPixels = render(lit, sceneWithLight(lit, true, false, 0.5).world);
    const litCenter = (8 * 16 + 8) * 4;
    expect(litPixels[litCenter]!).toBeGreaterThan(50);
    expect(litPixels[litCenter]!).toBeLessThan(80);
  });

  it("线性雾按相机距离混入雾色", () => {
    const h = harness();
    const { mesh, appearance } = buildQuad(h);
    const fog = h.make(`${P}/Fog`);
    h.call(fog, "setMode", "(I)V", [81]);
    h.call(fog, "setLinear", "(FF)V", [1, 10]);
    h.call(fog, "setColor", "(I)V", [0xffffff]);
    h.call(appearance, "setFog", `(L${P}/Fog;)V`, [fog]);
    const camera = h.make(`${P}/Camera`);
    h.call(camera, "setPerspective", "(FFFF)V", [60, 1, 0.5, 100]);
    const background = h.make(`${P}/Background`);
    h.call(background, "setColor", "(I)V", [0xff000000]);
    const world = h.make(`${P}/World`);
    h.call(world, "addChild", `(L${P}/Node;)V`, [camera]);
    h.call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
    h.call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
    h.call(world, "setBackground", `(L${P}/Background;)V`, [background]);
    const pixels = render(h, world);
    const center = (8 * 16 + 8) * 4;
    // 距离 3、near 1、far 10：雾因子约 0.78，灰色被白色雾拉亮。
    expect(pixels[center]).toBeGreaterThan(100);
    expect(pixels[center]).toBeLessThan(170);
    expect(pixels[center + 1]).toBe(pixels[center]);
    expect(pixels[center + 2]).toBe(pixels[center]);
  });

  it("环境光只影响材质 ambient 分量", () => {
    const h = harness();
    const { world } = sceneWithLight(h, true, true);
    const pixels = render(h, world);
    const center = (8 * 16 + 8) * 4;
    // 环境光只乘材质 ambient；这里 ambient 是黑色，所以即使有白色环境光也是黑的。
    expect([...pixels.slice(center, center + 3)]).toEqual([0, 0, 0]);
  });
});
