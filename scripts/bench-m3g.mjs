#!/usr/bin/env node
/**
 * M3G-2 软件光栅器基准（ADR-0017 硬指标：240×320 ≥ 20 FPS）。
 *
 * 场景是一个 24×24 的纹理四边形网格（1152 个三角形），每个四边形都有
 * 独立的纹理坐标；相机透视投影、背景清屏、z-buffer、纹理采样与混合
 * 全部走真实 Java API + 原生实现，不直接调用内部函数。
 *
 * 运行：pnpm bench:m3g
 * 低于 20 FPS 时以非零码退出，避免把性能回退静默带进发布。
 */
import { performance } from "node:perf_hooks";
import { createRuntime, Interpreter } from "../packages/j2me/src/index.ts";
import { DisplayHost, installLcdui } from "../packages/midp/src/index.ts";

const P = "javax/microedition/m3g";
const WIDTH = 240;
const HEIGHT = 320;
const GRID = 24;
const FRAMES = 90;
const MIN_FPS = 20;

const runtime = createRuntime();
installLcdui(runtime, new DisplayHost(WIDTH, HEIGHT));
const vm = new Interpreter(runtime);

const make = (className, descriptor = "()V", args = []) => {
  const handle = runtime.allocateObject(className);
  vm.invokeVirtual(handle, "<init>", descriptor, args);
  return handle;
};
const call = (handle, name, descriptor, args = []) => vm.invokeVirtual(handle, name, descriptor, args);
const callStatic = (className, name, descriptor, args = []) =>
  vm.invokeStatic(className, name, descriptor, args);
const array = (type, values) => {
  const handle = runtime.allocateArray(type, values.length);
  runtime.arrayAt(handle).values.splice(0, values.length, ...values);
  return handle;
};

function buildScene() {
  const quads = GRID * GRID;
  const positions = [];
  const texCoords = [];
  const stripLengths = [];
  let vertex = 0;
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      const x0 = (x / GRID) * 2 - 1;
      const x1 = ((x + 1) / GRID) * 2 - 1;
      const y0 = (y / GRID) * 2 - 1;
      const y1 = ((y + 1) / GRID) * 2 - 1;
      // 所有四边形落在 z = -5 的平面上；0.001 缩放后原始坐标是 16 位数范围内。
      positions.push(
        Math.round(x0 * 3000), Math.round(y0 * 3000), -5000,
        Math.round(x1 * 3000), Math.round(y0 * 3000), -5000,
        Math.round(x0 * 3000), Math.round(y1 * 3000), -5000,
        Math.round(x1 * 3000), Math.round(y1 * 3000), -5000,
      );
      texCoords.push(0, 0, 1000, 0, 0, 1000, 1000, 1000);
      stripLengths.push(4);
      vertex += 4;
    }
  }
  if (vertex > 65535) throw new Error("基准网格超过 16 位索引范围");

  const posArray = make(`${P}/VertexArray`, "(III)V", [vertex, 3, 2]);
  call(posArray, "set", "(II[S)V", [0, vertex, array("S", positions)]);
  const uvArray = make(`${P}/VertexArray`, "(III)V", [vertex, 2, 2]);
  call(uvArray, "set", "(II[S)V", [0, vertex, array("S", texCoords)]);

  const buffer = make(`${P}/VertexBuffer`);
  call(buffer, "setPositions", `(L${P}/VertexArray;F[F)V`, [posArray, 0.001, array("F", [0, 0, 0])]);
  call(buffer, "setTexCoords", `(IL${P}/VertexArray;F[F)V`, [0, uvArray, 1, array("F", [0, 0, 0])]);

  const strip = make(`${P}/TriangleStripArray`, "(I[I)V", [0, array("I", stripLengths)]);

  const textureBytes = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const base = (y * 64 + x) * 4;
      const checker = ((x >> 4) ^ (y >> 4)) & 1;
      textureBytes[base] = checker ? 230 : 40;
      textureBytes[base + 1] = checker ? 90 : 180;
      textureBytes[base + 2] = checker ? 40 : 230;
      textureBytes[base + 3] = 255;
    }
  }
  const image = make(`${P}/Image2D`, "(III[B)V", [
    100,
    64,
    64,
    array("B", [...textureBytes]),
  ]);
  const texture = make(`${P}/Texture2D`, `(L${P}/Image2D;)V`, [image]);
  const appearance = make(`${P}/Appearance`);
  call(appearance, "setTexture", `(IL${P}/Texture2D;)V`, [0, texture]);

  const mesh = make(`${P}/Mesh`, `(L${P}/VertexBuffer;L${P}/IndexBuffer;L${P}/Appearance;)V`, [
    buffer,
    strip,
    appearance,
  ]);
  const camera = make(`${P}/Camera`);
  call(camera, "setPerspective", "(FFFF)V", [60, WIDTH / HEIGHT, 0.5, 100]);
  const background = make(`${P}/Background`);
  call(background, "setColor", "(I)V", [0xff101018]);
  const world = make(`${P}/World`);
  call(world, "addChild", `(L${P}/Node;)V`, [camera]);
  call(world, "addChild", `(L${P}/Node;)V`, [mesh]);
  call(world, "setActiveCamera", `(L${P}/Camera;)V`, [camera]);
  call(world, "setBackground", `(L${P}/Background;)V`, [background]);

  return { world, quads };
}

const { world, quads } = buildScene();
const target = callStatic(
  "javax/microedition/lcdui/Image",
  "createImage",
  "(II)Ljavax/microedition/lcdui/Image;",
  [WIDTH, HEIGHT],
);
const graphics = call(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;");
const g3d = callStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`);
call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
call(g3d, "render", `(L${P}/World;)V`, [world]);
call(g3d, "releaseTarget", "()V");

const bindAndRender = () => {
  call(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
  call(g3d, "render", `(L${P}/World;)V`, [world]);
  call(g3d, "releaseTarget", "()V");
};

// 预热：JIT 与纹理缓存
for (let i = 0; i < 10; i += 1) bindAndRender();
const start = performance.now();
for (let i = 0; i < FRAMES; i += 1) bindAndRender();
const elapsed = performance.now() - start;
const fps = (FRAMES / elapsed) * 1000;

console.log(`M3G 软件光栅器基准（Node ${process.version}）`);
console.log(`  场景：${quads} 个纹理四边形 / ${quads * 2} 个三角形 / ${WIDTH}×${HEIGHT}`);
console.log(`  ${FRAMES} 帧耗时 ${elapsed.toFixed(1)} ms → ${fps.toFixed(1)} FPS`);
if (fps < MIN_FPS) {
  console.error(`未达到 ${MIN_FPS} FPS 验收线`);
  process.exitCode = 1;
}
