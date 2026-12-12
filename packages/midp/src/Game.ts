import { ClassFile, ConstantPool, type MethodInfo, type Runtime } from "@gausszhou/j2me";
import type { Image } from "./Image.ts";

/**
 * MIDP 2.0 `lcdui.game` 的游戏层（M4）。
 *
 * 只实现常用子集：`GameCanvas` 的按键状态与 `flushGraphics`、
 * `Layer` 的位置/可见性、`Sprite` 的帧与变换。绘制仍由宿主调用
 * Java 的 `paint(Graphics)`，与 Canvas 一致。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const GAME_CANVAS = "javax/microedition/lcdui/game/GameCanvas";
const LAYER = "javax/microedition/lcdui/game/Layer";
const SPRITE = "javax/microedition/lcdui/game/Sprite";

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function field(name: string): {
  access: number;
  name: string;
  descriptor: string;
  attributes: never[];
} {
  return { access: PUBLIC | STATIC | 0x0010 | 0x0008, name, descriptor: "I", attributes: [] };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  fields: string[] = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: fields.map(field),
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

interface SpriteState {
  x: number;
  y: number;
  visible: boolean;
  image: number;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  frame: number;
  transform: number;
  sequence: number[];
  sequenceIndex: number;
  refX: number;
  refY: number;
}

export function installGame(
  runtime: Runtime,
  canvasClass: ClassFile,
  keyState: { pressed: number },
): void {
  if (runtime.getClass(GAME_CANVAS)) return;

  runtime.defineCoreClass(
    classDef(GAME_CANVAS, canvasClass.name, [
      nativeMethod("<init>", "()V"),
      nativeMethod("getKeyStates", "()I"),
      nativeMethod("flushGraphics", "()V"),
    ], [
      "UP_PRESSED",
      "DOWN_PRESSED",
      "LEFT_PRESSED",
      "RIGHT_PRESSED",
      "FIRE_PRESSED",
      "GAME_A_PRESSED",
      "GAME_B_PRESSED",
      "GAME_C_PRESSED",
      "GAME_D_PRESSED",
    ]),
  );
  for (const [name, value] of [
    ["UP_PRESSED", 2],
    ["DOWN_PRESSED", 64],
    ["LEFT_PRESSED", 4],
    ["RIGHT_PRESSED", 32],
    ["FIRE_PRESSED", 256],
    ["GAME_A_PRESSED", 512],
    ["GAME_B_PRESSED", 1024],
    ["GAME_C_PRESSED", 2048],
    ["GAME_D_PRESSED", 4096],
  ] as const) {
    runtime.setStatic(runtime.staticKey(GAME_CANVAS, name, "I"), value);
  }

  runtime.defineCoreClass(
    classDef(LAYER, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("getX", "()I"),
      nativeMethod("getY", "()I"),
      nativeMethod("setPosition", "(II)V"),
      nativeMethod("move", "(II)V"),
      nativeMethod("setVisible", "(Z)V"),
      nativeMethod("isVisible", "()Z"),
      nativeMethod("getWidth", "()I"),
      nativeMethod("getHeight", "()I"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(SPRITE, LAYER, [
      nativeMethod("<init>", "(Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("<init>", "(Ljavax/microedition/lcdui/Image;II)V"),
      nativeMethod("getRawFrameCount", "()I"),
      nativeMethod("getFrame", "()I"),
      nativeMethod("setFrame", "(I)V"),
      nativeMethod("nextFrame", "()V"),
      nativeMethod("prevFrame", "()V"),
      nativeMethod("setTransform", "(I)V"),
      nativeMethod("getTransform", "()I"),
      nativeMethod("setFrameSequence", "([I)V"),
      nativeMethod("getFrameSequence", "()[I"),
      nativeMethod("defineReferencePixel", "(II)V"),
      nativeMethod("setRefPixelPosition", "(II)V"),
      nativeMethod("getRefPixelX", "()I"),
      nativeMethod("getRefPixelY", "()I"),
    ]),
  );

  const spriteOf = (runtime_: Runtime, handle: number): SpriteState =>
    runtime_.hostAt<SpriteState>(handle);

  runtime.registerNative(GAME_CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(GAME_CANVAS, "getKeyStates", "()I", () => keyState.pressed);
  runtime.registerNative(GAME_CANVAS, "flushGraphics", "()V", () => undefined);

  runtime.registerNative(LAYER, "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      x: 0,
      y: 0,
      visible: true,
      image: 0,
      frameWidth: 0,
      frameHeight: 0,
      columns: 1,
      frame: 0,
      transform: 0,
      sequence: [],
      sequenceIndex: 0,
      refX: 0,
      refY: 0,
    } satisfies SpriteState);
    return undefined;
  });
  runtime.registerNative(LAYER, "getX", "()I", (runtime_, args) => spriteOf(runtime_, args[0]).x);
  runtime.registerNative(LAYER, "getY", "()I", (runtime_, args) => spriteOf(runtime_, args[0]).y);
  runtime.registerNative(LAYER, "setPosition", "(II)V", (runtime_, args) => {
    const layer = spriteOf(runtime_, args[0]);
    layer.x = args[1];
    layer.y = args[2];
    return undefined;
  });
  runtime.registerNative(LAYER, "move", "(II)V", (runtime_, args) => {
    const layer = spriteOf(runtime_, args[0]);
    layer.x += args[1];
    layer.y += args[2];
    return undefined;
  });
  runtime.registerNative(LAYER, "setVisible", "(Z)V", (runtime_, args) => {
    spriteOf(runtime_, args[0]).visible = args[1] !== 0;
    return undefined;
  });
  runtime.registerNative(LAYER, "isVisible", "()Z", (runtime_, args) =>
    spriteOf(runtime_, args[0]).visible ? 1 : 0,
  );
  runtime.registerNative(LAYER, "getWidth", "()I", (runtime_, args) => {
    const layer = spriteOf(runtime_, args[0]);
    if (layer.image === 0) return layer.frameWidth;
    return layer.frameWidth;
  });
  runtime.registerNative(LAYER, "getHeight", "()I", (runtime_, args) => {
    const layer = spriteOf(runtime_, args[0]);
    return layer.frameHeight;
  });

  const initSprite = (runtime_: Runtime, handle: number, image: number, frameWidth: number, frameHeight: number): void => {
    const width = image === 0 ? frameWidth : runtime_.hostAt<Image>(image).width;
    runtime_.setHost(handle, {
      x: 0,
      y: 0,
      visible: true,
      image,
      frameWidth,
      frameHeight,
      columns: Math.max(1, Math.floor(width / Math.max(1, frameWidth))),
      frame: 0,
      transform: 0,
      sequence: [],
      sequenceIndex: 0,
      refX: 0,
      refY: 0,
    } satisfies SpriteState);
  };
  runtime.registerNative(SPRITE, "<init>", "(Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    const image = runtime_.hostAt<Image>(args[1]);
    initSprite(runtime_, args[0], args[1], image.width, image.height);
    return undefined;
  });
  runtime.registerNative(SPRITE, "<init>", "(Ljavax/microedition/lcdui/Image;II)V", (runtime_, args) => {
    initSprite(runtime_, args[0], args[1], args[2], args[3]);
    return undefined;
  });
  runtime.registerNative(SPRITE, "getRawFrameCount", "()I", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    if (sprite.sequence.length > 0) return sprite.sequence.length;
    const image = runtime_.hostAt<Image>(sprite.image);
    const rows = Math.max(1, Math.floor(image.height / Math.max(1, sprite.frameHeight)));
    return sprite.columns * rows;
  });
  runtime.registerNative(SPRITE, "getFrame", "()I", (runtime_, args) => spriteOf(runtime_, args[0]).frame);
  runtime.registerNative(SPRITE, "setFrame", "(I)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = sprite.sequence.length > 0
      ? sprite.sequence.length
      : sprite.columns * Math.max(1, Math.floor(runtime_.hostAt<Image>(sprite.image).height / Math.max(1, sprite.frameHeight)));
    sprite.frame = ((args[1] % count) + count) % count;
    return undefined;
  });
  runtime.registerNative(SPRITE, "nextFrame", "()V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = sprite.sequence.length > 0 ? sprite.sequence.length : sprite.columns;
    sprite.frame = (sprite.frame + 1) % count;
    return undefined;
  });
  runtime.registerNative(SPRITE, "prevFrame", "()V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = sprite.sequence.length > 0 ? sprite.sequence.length : sprite.columns;
    sprite.frame = (sprite.frame + count - 1) % count;
    return undefined;
  });
  runtime.registerNative(SPRITE, "setTransform", "(I)V", (runtime_, args) => {
    spriteOf(runtime_, args[0]).transform = args[1];
    return undefined;
  });
  runtime.registerNative(SPRITE, "getTransform", "()I", (runtime_, args) =>
    spriteOf(runtime_, args[0]).transform,
  );
  runtime.registerNative(SPRITE, "setFrameSequence", "([I)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    sprite.sequence = runtime_.arrayAt(args[1]).values.slice();
    sprite.frame = 0;
    return undefined;
  });
  runtime.registerNative(SPRITE, "getFrameSequence", "()[I", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const array = runtime_.allocateArray("I", sprite.sequence.length);
    runtime_.arrayAt(array).values.splice(0, sprite.sequence.length, ...sprite.sequence);
    return array;
  });
  runtime.registerNative(SPRITE, "defineReferencePixel", "(II)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    sprite.refX = args[1];
    sprite.refY = args[2];
    return undefined;
  });
  runtime.registerNative(SPRITE, "setRefPixelPosition", "(II)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    sprite.x = args[1] - sprite.refX;
    sprite.y = args[2] - sprite.refY;
    return undefined;
  });
  runtime.registerNative(SPRITE, "getRefPixelX", "()I", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    return sprite.x + sprite.refX;
  });
  runtime.registerNative(SPRITE, "getRefPixelY", "()I", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    return sprite.y + sprite.refY;
  });
}
