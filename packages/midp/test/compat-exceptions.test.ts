import { ClassFile, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const MANAGER = "javax/microedition/media/Manager";
const IMAGE = "javax/microedition/lcdui/Image";
const CANVAS = "javax/microedition/lcdui/Canvas";

function caughtClass(runtime: Runtime, run: () => unknown): string {
  try {
    run();
    return "没有抛异常";
  } catch (error) {
    const handle = (error as { handle?: number }).handle ?? 0;
    return handle ? runtime.classNameOf(handle) : `宿主错误：${String(error)}`;
  }
}

function setup() {
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const byteArray = (bytes: number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
    return handle;
  };
  const stream = (bytes: number[] = []) => {
    const input = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.callVirtual(input, "<init>", "([B)V", [byteArray(bytes)]);
    return input;
  };
  return { runtime, host, interpreter, byteArray, stream };
}

describe("兼容矩阵异常语义（nano_j2me 对照）", () => {
  it("Image.createImage 非法尺寸抛 IllegalArgumentException，过大抛 OutOfMemoryError", () => {
    const { runtime, interpreter } = setup();
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(IMAGE, "createImage", `(II)L${IMAGE};`, [0, 0]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(IMAGE, "createImage", `(II)L${IMAGE};`, [65536, 65536]),
      ),
    ).toBe("java/lang/OutOfMemoryError");

    const rgb = runtime.allocateArray("I", 1);
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(IMAGE, "createRGBImage", `([IIIZ)L${IMAGE};`, [rgb, 2, 2, 0]),
      ),
    ).toBe("java/lang/ArrayIndexOutOfBoundsException");
  });

  it("Manager.createPlayer 对 null 流 / null 类型 / 不支持类型抛 IllegalArgumentException", () => {
    const { runtime, interpreter, stream } = setup();
    const descriptor = "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;";
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(MANAGER, "createPlayer", descriptor, [
          0,
          runtime.internString("audio/x-tone-seq"),
        ]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(MANAGER, "createPlayer", descriptor, [stream(), 0]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(MANAGER, "createPlayer", descriptor, [
          stream(),
          runtime.internString("audio/x-unknown"),
        ]),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });

  it("VolumeControl.setLevel 超出 0..100 抛 IllegalArgumentException 且不改当前音量", () => {
    const { runtime, interpreter } = setup();
    const bytes = runtime.allocateArray("B", 4);
    runtime.arrayAt(bytes).values.splice(0, 4, 0x15, 60, 4, 0);
    const streamHandle = runtime.allocateObject("java/io/ByteArrayInputStream");
    runtime.callVirtual(streamHandle, "<init>", "([B)V", [bytes]);
    const player = interpreter.invokeStatic(
      MANAGER,
      "createPlayer",
      "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [streamHandle, runtime.internString("audio/x-tone-seq")],
    )!;
    const control = interpreter.invokeVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("VolumeControl")],
    )!;
    runtime.callVirtual(control, "setLevel", "(I)I", [80]);
    expect(caughtClass(runtime, () => runtime.callVirtual(control, "setLevel", "(I)I", [-1]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(caughtClass(runtime, () => runtime.callVirtual(control, "setLevel", "(I)I", [101]))).toBe(
      "java/lang/IllegalArgumentException",
    );
    expect(runtime.callVirtualValue(control, "getLevel", "()I")).toBe(80);
  });

  it("Canvas 三个键映射方法是 static，未知键名返回占位符且非法游戏动作抛 IllegalArgumentException", () => {
    const { runtime, interpreter } = setup();
    const canvasClass = runtime.getClass(CANVAS)!;
    for (const name of ["getGameAction", "getKeyCode", "getKeyName"]) {
      const method = canvasClass.methods.find((candidate) => candidate.name === name)!;
      expect(method, name).toBeDefined();
      expect(method.access & 0x0008, `${name} static`).not.toBe(0);
    }
    const name = interpreter.invokeStatic(CANVAS, "getKeyName", "(I)Ljava/lang/String;", [-10])!;
    expect(runtime.stringAt(name)).toBe("-");
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(CANVAS, "getKeyCode", "(I)I", [999]),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const built = buildClassWithMethods({
      name: "StaticCanvasProbe",
      methods: [
        {
          name: "run",
          descriptor: "()I",
          maxStack: 1,
          maxLocals: 0,
          code: ({ methodRefTo }) => [
            0x10, 0xff, // bipush -1
            0xb8, 0x00, methodRefTo(CANVAS, "getGameAction", "(I)I"),
            0xac,
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(built.bytes));
    expect(interpreter.invokeStatic("StaticCanvasProbe", "run", "()I")).toBe(1);
  });

  it("Nokia DirectUtils 创建非法尺寸图像也抛 Java IllegalArgumentException", () => {
    const { runtime, interpreter } = setup();
    expect(
      caughtClass(runtime, () =>
        interpreter.invokeStatic(
          "com/nokia/mid/ui/DirectUtils",
          "createImage",
          `(II)L${IMAGE};`,
          [0, 1],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });

  it("ConnectionNotFoundException / BluetoothStateException 可按规范构造", () => {
    const { runtime, interpreter } = setup();
    const connection = interpreter.newInstance(
      "javax/microedition/io/ConnectionNotFoundException",
      "(Ljava/lang/String;)V",
      [runtime.internString("down")],
    );
    expect(runtime.messageOf(connection)).toBe("down");
    expect(runtime.isAssignable("javax/microedition/io/ConnectionNotFoundException", "java/io/IOException")).toBe(true);
    const bluetooth = interpreter.newInstance(
      "javax/bluetooth/BluetoothStateException",
      "(Ljava/lang/String;)V",
      [runtime.internString("radio off")],
    );
    expect(runtime.messageOf(bluetooth)).toBe("radio off");
    expect(runtime.isAssignable("javax/bluetooth/BluetoothStateException", "java/io/IOException")).toBe(true);
  });
});
