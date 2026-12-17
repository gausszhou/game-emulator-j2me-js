import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import {
  DisplayHost,
  Image,
  installLcdui,
  prepareM3gBackendGeometry,
  prepareM3gBackendLighting,
  prepareM3gBackendTextures,
  type M3gRenderBackend,
  type M3gRenderFrame,
} from "../src/index.ts";
import { buildStaticSceneM3g } from "./helpers/m3gFixture.ts";

const P = "javax/microedition/m3g";

function harness(backend: M3gRenderBackend) {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(
    16,
    16,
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
  return { runtime, host, vm: new Interpreter(runtime) };
}

function renderStaticScene(h: ReturnType<typeof harness>): Uint8ClampedArray {
  const bytes = buildStaticSceneM3g();
  const data = h.runtime.allocateArray("B", bytes.length);
  h.runtime.arrayAt(data).values.splice(0, bytes.length, ...bytes);
  const roots = h.vm.invokeStatic(
    `${P}/Loader`,
    "load",
    "([BI)[Ljavax/microedition/m3g/Object3D;",
    [data, 0],
  )!;
  const world = h.runtime.arrayAt(roots).values[0]!;
  const target = h.vm.invokeStatic(
    "javax/microedition/lcdui/Image",
    "createImage",
    "(II)Ljavax/microedition/lcdui/Image;",
    [16, 16],
  )!;
  const graphics = h.vm.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;")!;
  const g3d = h.vm.invokeStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`)!;
  h.vm.invokeVirtual(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
  h.vm.invokeVirtual(g3d, "render", `(L${P}/World;)V`, [world]);
  h.vm.invokeVirtual(g3d, "releaseTarget", "()V");
  return h.runtime.hostAt<Image>(target).pixels;
}

describe("M3G 可选 GPU 渲染后端", () => {
  it("后端收到整帧；返回 false 时回落软件，返回 true 时写回目标像素", () => {
    const frames: M3gRenderFrame[] = [];
    let takeOver = false;
    const backend: M3gRenderBackend = {
      kind: "fake",
      renderFrame(frame) {
        frames.push(frame);
        if (!takeOver) return false;
        const pixels = frame.target.pixels;
        pixels.fill(0);
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i] = 1;
          pixels[i + 1] = 2;
          pixels[i + 2] = 3;
          pixels[i + 3] = 255;
        }
        return true;
      },
      dispose() {},
    };
    const h = harness(backend);
    const pixels = renderStaticScene(h);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.clear).not.toBeNull();
    expect(frames[0]!.draws).toHaveLength(1);
    // LCDUI Image 目标需要保持可读像素，不被标记为可直接合成的 Surface。
    expect(frames[0]!.target.gpuComposable).toBe(false);
    const frame = frames[0]!;
    const geometry = prepareM3gBackendGeometry(frame.view, frame.draws[0]!);
    expect(geometry).not.toBeNull();
    expect(geometry!.vertexCount).toBe(4);
    expect(geometry!.vertices.length).toBe(4 * 14);
    expect([...geometry!.vertices.slice(0, 3)]).toEqual([-3, -3, -3]);
    expect(geometry!.indices.length).toBe(6);
    expect(prepareM3gBackendTextures(frame.draws[0]!)).toEqual([]);
    expect(prepareM3gBackendLighting(frame.view.lighting)).toBeNull();
    const center = (8 * 16 + 8) * 4;
    expect([...pixels.slice(center, center + 4)]).toEqual([255, 255, 0, 255]);

    takeOver = true;
    const taken = renderStaticScene(h);
    expect(frames).toHaveLength(2);
    expect([...taken.slice(center, center + 4)]).toEqual([1, 2, 3, 255]);
  });
});
