import { ClassFile, Interpreter } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

/**
 * `Canvas` 的重复按键与指针事件（MIDP 2.0）。
 *
 * `keyRepeated` / `pointerPressed` 等回调只有在 Canvas 声明了对应能力
 * （`hasRepeatEvents` / `hasPointerEvents` / `hasPointerMotionEvents`）时才应收到；
 * 事件线程模式下列队，由宿主 `dispatchEvents` 统一派发，不能在原生调用中重入。
 */
const CANVAS = "javax/microedition/lcdui/Canvas";
const GRAPHICS = "javax/microedition/lcdui/Graphics";

const FIELDS = [
  { name: "repeatCount", descriptor: "I" },
  { name: "lastRepeatKey", descriptor: "I" },
  { name: "pointerKind", descriptor: "I" },
  { name: "pointerX", descriptor: "I" },
  { name: "pointerY", descriptor: "I" },
  { name: "pointerCount", descriptor: "I" },
] as const;

function buildInputCanvas(
  name: string,
  options: { repeat?: boolean; pointer?: boolean; motion?: boolean } = {},
) {
  const methods: Parameters<typeof buildClassWithMethods>[0]["methods"][number][] = [
    {
      name: "<init>",
      descriptor: "()V",
      maxStack: 1,
      maxLocals: 1,
      code: ({ methodRefTo }) => [
        0x2a,
        0xb7, 0x00, methodRefTo(CANVAS, "<init>", "()V"),
        0xb1,
      ],
    },
    {
      name: "paint",
      descriptor: `(L${GRAPHICS};)V`,
      maxStack: 1,
      maxLocals: 2,
      code: () => [0xb1],
    },
    {
      name: "keyRepeated",
      descriptor: "(I)V",
      maxStack: 4,
      maxLocals: 2,
      code: ({ fieldRef }) => [
        0x2a, 0x59, 0xb4, 0x00, fieldRef("repeatCount", "I"), 0x04, 0x60, 0xb5, 0x00, fieldRef("repeatCount", "I"),
        0x2a,
        0x1b,
        0xb5, 0x00, fieldRef("lastRepeatKey", "I"),
        0xb1,
      ],
    },
  ];

  if (options.repeat) {
    methods.push({
      name: "hasRepeatEvents",
      descriptor: "()Z",
      maxStack: 1,
      maxLocals: 1,
      code: () => [0x04, 0xac],
    });
  }
  if (options.pointer) {
    methods.push({
      name: "hasPointerEvents",
      descriptor: "()Z",
      maxStack: 1,
      maxLocals: 1,
      code: () => [0x04, 0xac],
    });
  }
  if (options.motion) {
    methods.push({
      name: "hasPointerMotionEvents",
      descriptor: "()Z",
      maxStack: 1,
      maxLocals: 1,
      code: () => [0x04, 0xac],
    });
  }
  for (const [method, kind] of [
    ["pointerPressed", 1],
    ["pointerReleased", 2],
    ["pointerDragged", 3],
  ] as const) {
    methods.push({
      name: method,
      descriptor: "(II)V",
      maxStack: 4,
      maxLocals: 3,
      code: ({ fieldRef }) => [
        0x2a,
        0x03 + kind,
        0xb5, 0x00, fieldRef("pointerKind", "I"),
        0x2a,
        0x1b,
        0xb5, 0x00, fieldRef("pointerX", "I"),
        0x2a,
        0x1c,
        0xb5, 0x00, fieldRef("pointerY", "I"),
        0x2a,
        0x59,
        0xb4, 0x00, fieldRef("pointerCount", "I"),
        0x04,
        0x60,
        0xb5, 0x00, fieldRef("pointerCount", "I"),
        0xb1,
      ],
    });
  }
  return buildClassWithMethods({ name, superClass: CANVAS, fields: [...FIELDS], methods });
}

function setup(options: { repeat?: boolean; pointer?: boolean; motion?: boolean } = {}, eventThread = true) {
  const runtime = createRuntime();
  const host = new DisplayHost(64, 64);
  installLcdui(runtime, host);
  for (const [name, opts] of [
    ["InputCanvas", options],
    ["PlainCanvas", {}],
  ] as const) {
    runtime.defineClass(ClassFile.parse(buildInputCanvas(name, opts).bytes));
  }
  const interpreter = new Interpreter(runtime);
  const canvas = interpreter.newInstance("InputCanvas", "()V");
  host.current = canvas;
  if (eventThread) host.enableEventThread();
  const field = (key: string) => runtime.getField(canvas, `${key}:I`);
  return { runtime, host, interpreter, canvas, field };
}

describe("Canvas 重复按键派发", () => {
  it("hasRepeatEvents 为 true 时经事件线程派发 keyRepeated", () => {
    const h = setup({ repeat: true });
    h.host.keyRepeated(h.interpreter, 65);
    h.host.keyRepeated(h.interpreter, 66);
    // 事件线程模式下调用本身不重入 Java
    expect(h.field("repeatCount")).toBe(0);
    expect(h.host.pressedBits.pressed).toBe(0);

    expect(h.host.dispatchEvents(h.interpreter)).toBeGreaterThanOrEqual(2);
    expect(h.field("repeatCount")).toBe(2);
    expect(h.field("lastRepeatKey")).toBe(66);
  });

  it("hasRepeatEvents 为 false 时不派发，非事件线程模式同步派发", () => {
    const plain = setup({}, false);
    plain.host.keyRepeated(plain.interpreter, 65);
    expect(plain.field("repeatCount")).toBe(0);

    const sync = setup({ repeat: true }, false);
    sync.host.keyRepeated(sync.interpreter, 65);
    expect(sync.field("repeatCount")).toBe(1);
    expect(sync.field("lastRepeatKey")).toBe(65);
  });
});

describe("Canvas 指针事件派发", () => {
  it("声明支持指针后按顺序派发 pressed/dragged/released，坐标原样传递", () => {
    const h = setup({ pointer: true, motion: true });
    h.host.pointerPressed(h.interpreter, 10, 20);
    h.host.dispatchEvents(h.interpreter);
    expect(h.field("pointerKind")).toBe(1);
    expect(h.field("pointerX")).toBe(10);
    expect(h.field("pointerY")).toBe(20);
    expect(h.field("pointerCount")).toBe(1);

    h.host.pointerDragged(h.interpreter, 11, 21);
    h.host.dispatchEvents(h.interpreter);
    expect(h.field("pointerKind")).toBe(3);
    expect(h.field("pointerCount")).toBe(2);

    h.host.pointerReleased(h.interpreter, 12, 22);
    h.host.dispatchEvents(h.interpreter);
    expect(h.field("pointerKind")).toBe(2);
    expect(h.field("pointerX")).toBe(12);
    expect(h.field("pointerY")).toBe(22);
    expect(h.field("pointerCount")).toBe(3);
  });

  it("未声明 hasPointerEvents / hasPointerMotionEvents 时对应事件不派发", () => {
    const plain = setup({}, false);
    plain.host.pointerPressed(plain.interpreter, 1, 2);
    plain.host.pointerDragged(plain.interpreter, 3, 4);
    plain.host.pointerReleased(plain.interpreter, 5, 6);
    expect(plain.field("pointerCount")).toBe(0);

    const noMotion = setup({ pointer: true, motion: false }, false);
    noMotion.host.pointerPressed(noMotion.interpreter, 1, 2);
    noMotion.host.pointerDragged(noMotion.interpreter, 3, 4);
    noMotion.host.pointerReleased(noMotion.interpreter, 5, 6);
    expect(noMotion.field("pointerCount")).toBe(2);
    expect(noMotion.field("pointerKind")).toBe(2);

    const noPointer = setup({ pointer: false, motion: true }, false);
    noPointer.host.pointerPressed(noPointer.interpreter, 1, 2);
    noPointer.host.pointerDragged(noPointer.interpreter, 3, 4);
    noPointer.host.pointerReleased(noPointer.interpreter, 5, 6);
    expect(noPointer.field("pointerCount")).toBe(0);
  });

  it("事件线程模式先入队，dispatchEvents 后按队列顺序执行", () => {
    const h = setup({ pointer: true, motion: true });
    h.host.pointerPressed(h.interpreter, 1, 2);
    h.host.pointerReleased(h.interpreter, 3, 4);
    expect(h.field("pointerCount")).toBe(0);
    h.host.dispatchEvents(h.interpreter);
    expect(h.field("pointerCount")).toBe(2);
    expect(h.field("pointerKind")).toBe(2);
    expect(h.field("pointerX")).toBe(3);
  });
});
