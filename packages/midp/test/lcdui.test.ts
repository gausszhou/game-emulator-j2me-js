import { ClassFile, Interpreter, Runtime } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../j2me/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const MIDLET = "javax/microedition/lcdui/MIDlet";
const DISPLAY = "javax/microedition/lcdui/Display";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

/**
 * 端到端：用自造的 MIDlet 子类跑「Display.setCurrent → Canvas.paint → 键事件」。
 * 类文件由测试生成器直接产出，不依赖 JDK。
 */
function buildMidlet() {
  return buildClassWithMethods({
    name: "TestCanvas",
    superClass: MIDLET,
    fields: [{ name: "key", descriptor: "I" }],
    methods: [
      {
        name: "<init>",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"),
          0xb1,
        ],
      },
      { name: "startApp", descriptor: "()V", code: () => [0xb1] },
      {
        name: "paint",
        descriptor: `(L${GRAPHICS};)V`,
        maxStack: 6,
        maxLocals: 2,
        code: ({ intConstant, methodRefTo }) => [
          0x2b,
          0x12, intConstant(0xff0000),
          0xb6, 0x00, methodRefTo(GRAPHICS, "setColor", "(I)V"),
          0x2b,
          0x03, 0x03, 0x10, 0x0a, 0x10, 0x0a,
          0xb6, 0x00, methodRefTo(GRAPHICS, "fillRect", "(IIII)V"),
          0xb1,
        ],
      },
      {
        name: "show",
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
      {
        name: "name",
        descriptor: "()Ljava/lang/String;",
        maxStack: 2,
        maxLocals: 1,
        code: ({ stringConstant, methodRefTo }) => [
          0x2a,
          0x12, stringConstant("MIDlet-Name"),
          0xb6, 0x00, methodRefTo(MIDLET, "getAppProperty", "(Ljava/lang/String;)Ljava/lang/String;"),
          0xb0,
        ],
      },
      {
        name: "keyPressed",
        descriptor: "(I)V",
        maxStack: 2,
        maxLocals: 2,
        code: ({ fieldRef }) => [
          0x2a,
          0x1b,
          0xb5, 0x00, fieldRef("key", "I"),
          0xb1,
        ],
      },
      {
        name: "lastKey",
        descriptor: "()I",
        maxStack: 1,
        maxLocals: 1,
        code: ({ fieldRef }) => [
          0x2a,
          0xb4, 0x00, fieldRef("key", "I"),
          0xac,
        ],
      },
      {
        name: "quit",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 1,
        code: ({ methodRefTo }) => [
          0x2a,
          0xb6, 0x00, methodRefTo(MIDLET, "notifyDestroyed", "()V"),
          0xb1,
        ],
      },
    ],
  });
}

function setup() {
  const runtime = new Runtime();
  const host = new DisplayHost(32, 32);
  host.properties.set("MIDlet-Name", "Test Suite");
  installLcdui(runtime, host);
  runtime.defineClass(ClassFile.parse(buildMidlet().bytes));
  const interpreter = new Interpreter(runtime);
  const midlet = interpreter.newInstance("TestCanvas", "()V");
  return { runtime, host, interpreter, midlet };
}

describe("LCDUI 绑定", () => {
  it("Display.setCurrent 由 Java 侧调用后更新宿主当前界面", () => {
    const { host, interpreter, midlet } = setup();
    expect(host.current).toBe(0);

    interpreter.invokeVirtual(midlet, "show", "()V");
    expect(host.current).toBe(midlet);
  });

  it("Canvas.paint 画出第一帧", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "show", "()V");
    expect(host.render(interpreter)).toBe(true);

    const surface = host.surface;
    const at = (x: number, y: number) => Array.from(surface.pixels.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4));
    expect(at(0, 0)).toEqual([255, 0, 0, 255]);
    expect(at(9, 9)).toEqual([255, 0, 0, 255]);
    expect(at(10, 10)).toEqual([0, 0, 0, 0]);
  });

  it("键事件分派到子类覆盖的 keyPressed", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "show", "()V");

    host.keyPressed(interpreter, 42);
    expect(interpreter.invokeVirtual(midlet, "lastKey", "()I")).toBe(42);
  });

  it("MIDlet.getAppProperty 读取套件属性", () => {
    const { runtime, interpreter, midlet } = setup();
    const handle = interpreter.invokeVirtual(midlet, "name", "()Ljava/lang/String;");
    expect(handle).toBeDefined();
    expect(runtime.stringAt(handle!)).toBe("Test Suite");
  });

  it("notifyDestroyed 通知宿主", () => {
    const { host, interpreter, midlet } = setup();
    interpreter.invokeVirtual(midlet, "quit", "()V");
    expect(host.destroyed).toBe(true);
  });
});
