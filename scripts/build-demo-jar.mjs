/**
 * 生成内置演示套件 `apps/web/public/hello-canvas.jar`。
 *
 * 演示 MIDlet 的类文件由测试用 class 生成器直接产出（不依赖 JDK）：
 * startApp 里 setCurrent(this)，paint 画深色背景 + 白色 "HI"。
 * 运行：pnpm build:demo
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildClassWithMethods } from "../packages/jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "../packages/j2me/test/helpers/zip.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

const classBytes = buildClassWithMethods({
  name: "HelloCanvas",
  superClass: MIDLET,
  fields: [{ name: "color", descriptor: "I" }],
  methods: [
    {
      name: "<init>",
      descriptor: "()V",
      maxStack: 1,
      maxLocals: 1,
      code: ({ fieldRef, intConstant, methodRefTo }) => [
        0x2a,
        0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"),
        0x2a,
        0x12, intConstant(0xffffff),
        0xb5, 0x00, fieldRef("color", "I"),
        0xb1,
      ],
    },
    {
      name: "startApp",
      descriptor: "()V",
      maxStack: 2,
      maxLocals: 1,
      code: ({ methodRefTo }) => [
        0x2a,
        0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
        0x2a,
        0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
        0xb1,
      ],
    },
    { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
    { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
    {
      name: "paint",
      descriptor: `(L${GRAPHICS};)V`,
      maxStack: 7,
      maxLocals: 2,
      code: ({ fieldRef, intConstant, stringConstant, methodRefTo }) => [
        0x2b,
        0x12, intConstant(0x102030),
        0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
        0x2b,
        0x03, 0x03,
        0x11, 0x00, 0xf0,
        0x11, 0x01, 0x40,
        0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
        0x2b,
        0x2a,
        0xb4, 0x00, fieldRef("color", "I"),
        0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
        0x2b,
        0x12, stringConstant("HI"),
        0x10, 0x78,
        // 垂直居中：MIDP 的文本锚点不允许 VCENTER，用 TOP 把 y 上移半个字高
        0x11, 0x00, 0x9c,
        0x04, // iconst_1 = HCENTER（文本锚点不能用 VCENTER）
        0xb6, 0x00, methodRefTo(GRAPHICS, "drawString", "(Ljava/lang/String;III)V"),
        0xb1,
      ],
    },
    {
      name: "keyPressed",
      descriptor: "(I)V",
      maxStack: 3,
      maxLocals: 2,
      code: ({ fieldRef, intConstant, methodRefTo }) => [
        0x2a,
        0x12, intConstant(0xffffff),
        0x2a,
        0xb4, 0x00, fieldRef("color", "I"),
        0x64,
        0xb5, 0x00, fieldRef("color", "I"),
        0x2a,
        0xb8, 0x00, methodRefTo(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`),
        0x2a,
        0xb6, 0x00, methodRefTo(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`),
        0xb1,
      ],
    },
    { name: "keyReleased", descriptor: "(I)V", code: () => [0xb1] },
  ],
}).bytes;

const manifest = [
  "Manifest-Version: 1.0",
  "MIDlet-Name: Hello Canvas",
  "MIDlet-Version: 1.0",
  "MIDlet-Vendor: gausszhou",
  "MIDlet-1: Hello, , HelloCanvas",
  "",
].join("\r\n");

const jar = buildZip([
  { name: "META-INF/MANIFEST.MF", data: textBytes(manifest), method: 0 },
  { name: "HelloCanvas.class", data: classBytes },
]);

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "apps/web/public/hello-canvas.jar");
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, jar);
console.log(`写入 ${target}（${jar.length} 字节）`);
