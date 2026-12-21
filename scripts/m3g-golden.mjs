#!/usr/bin/env node
/**
 * 生成 M3G-2 静态场景 golden（240×320）。
 *
 * 运行：node scripts/m3g-golden.mjs
 *
 * 场景与 `packages/midp/test/m3g-golden.test.ts` 完全相同：Loader 解析
 * 未压缩 .m3g，编辑器/相机/背景/四边形全部走软件光栅器。重新生成时
 * 必须同时检查测试是否仍在验证同一份像素，而不是把差异直接覆盖掉。
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRuntime, Interpreter } from "../packages/j2me/src/index.ts";
import { DisplayHost, Image, encodePng, installLcdui } from "../packages/midp/src/index.ts";
import { buildStaticSceneM3g } from "../packages/midp/test/helpers/m3gFixture.ts";

const P = "javax/microedition/m3g";
const WIDTH = 240;
const HEIGHT = 320;

const runtime = createRuntime();
installLcdui(runtime, new DisplayHost(WIDTH, HEIGHT));
const vm = new Interpreter(runtime);

const bytes = buildStaticSceneM3g();
const data = runtime.allocateArray("B", bytes.length);
runtime.arrayAt(data).values.splice(0, bytes.length, ...bytes);
const roots = vm.invokeStatic(`${P}/Loader`, "load", "([BI)[Ljavax/microedition/m3g/Object3D;", [data, 0]);
const world = runtime.arrayAt(roots).values[0];

const target = vm.invokeStatic(
  "javax/microedition/lcdui/Image",
  "createImage",
  "(II)Ljavax/microedition/lcdui/Image;",
  [WIDTH, HEIGHT],
);
const graphics = vm.invokeVirtual(target, "getGraphics", "()Ljavax/microedition/lcdui/Graphics;");
const g3d = vm.invokeStatic(`${P}/Graphics3D`, "getInstance", `()L${P}/Graphics3D;`);
vm.invokeVirtual(g3d, "bindTarget", "(Ljava/lang/Object;)V", [graphics]);
vm.invokeVirtual(g3d, "render", `(L${P}/World;)V`, [world]);
vm.invokeVirtual(g3d, "releaseTarget", "()V");

const image = runtime.hostAt(target);
if (!(image instanceof Image)) throw new Error("渲染目标不是 Image");
const png = encodePng(WIDTH, HEIGHT, image.pixels);
const path = join(process.cwd(), "tests", "goldens", "m3g-static.png");
writeFileSync(path, png);
console.log(`已写入 ${path}（${png.length} 字节）`);
