import { ClassFile, ConstantPool, JavaException, type MethodInfo, type Runtime } from "@gausszhou/j2me-cldc";
import { Graphics } from "./Graphics.ts";
import { copyCanvas2D, markPixelBufferDirty } from "./Canvas2DGraphics.ts";
import { Surface } from "@gausszhou/j2me-pal";
import type { Image } from "./Image.ts";
import type { M3gRenderBackend } from "./m3g/backend.ts";
import type { M3dRenderBackend } from "./m3d/backend.ts";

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
const IMAGE = "javax/microedition/lcdui/Image";
const LAYER = "javax/microedition/lcdui/game/Layer";
const SPRITE = "javax/microedition/lcdui/game/Sprite";
const TILED_LAYER = "javax/microedition/lcdui/game/TiledLayer";
const LAYER_MANAGER = "javax/microedition/lcdui/game/LayerManager";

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
  /** 自定义碰撞矩形；null 表示用整帧。规范默认就是整帧。 */
  collision: [number, number, number, number] | null;
}

/** 原生层抛 Java 异常：JS Error 不会被 MIDlet 的 catch 接住。 */
function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

export interface GameCanvasHost {
  readonly width: number;
  readonly height: number;
  readonly surface: Surface;
  repaintRequested: boolean;
  /** 尺寸变化监听：离屏缓冲在画布 resize 后同步重建。 */
  addSizeListener?(listener: (width: number, height: number) => void): () => void;
  /** 可选 M3G 后端：flushGraphics 时迁移 GPU 帧关联。 */
  readonly m3gBackend?: M3gRenderBackend;
  /** 可选 Micro3D 后端：flushGraphics 时迁移直接合成 GPU 帧关联。 */
  readonly m3dBackend?: M3dRenderBackend;
}

export function installGame(
  runtime: Runtime,
  canvasClass: ClassFile,
  keyState: { pressed: number },
  host: GameCanvasHost,
): void {
  if (runtime.getClass(GAME_CANVAS)) return;

  runtime.defineCoreClass(
    // super: javax/microedition/lcdui/Canvas
    classDef(GAME_CANVAS, canvasClass.name, [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Z)V"),
      nativeMethod("getKeyStates", "()I"),
      nativeMethod("paint", "(Ljavax/microedition/lcdui/Graphics;)V"),
      nativeMethod("getGraphics", "()Ljavax/microedition/lcdui/Graphics;"),
      nativeMethod("flushGraphics", "()V"),
      nativeMethod("flushGraphics", "(IIII)V"),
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
      nativeMethod("paint", "(Ljavax/microedition/lcdui/Graphics;)V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(SPRITE, LAYER, [
      nativeMethod("<init>", "(Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("<init>", `(L${SPRITE};)V`),
      nativeMethod("<init>", "(Ljavax/microedition/lcdui/Image;II)V"),
      nativeMethod("<init>", `(L${SPRITE};)V`),
      nativeMethod("getRawFrameCount", "()I"),
      nativeMethod("getFrame", "()I"),
      nativeMethod("setFrame", "(I)V"),
      nativeMethod("nextFrame", "()V"),
      nativeMethod("prevFrame", "()V"),
      nativeMethod("setTransform", "(I)V"),
      nativeMethod("getTransform", "()I"),
      nativeMethod("setFrameSequence", "([I)V"),
      nativeMethod("getFrameSequence", "()[I"),
      nativeMethod("defineCollisionRectangle", "(IIII)V"),
      nativeMethod("getFrameSequenceLength", "()I"),
      nativeMethod("setImage", `(L${IMAGE};II)V`),
      nativeMethod("getCollisionRectangle", "(IIII)V", false),
      nativeMethod("defineReferencePixel", "(II)V"),
      nativeMethod("setRefPixelPosition", "(II)V"),
      nativeMethod("getRefPixelX", "()I"),
      nativeMethod("getRefPixelY", "()I"),
      nativeMethod("collidesWith", `(L${SPRITE};Z)Z`),
      nativeMethod("collidesWith", `(L${TILED_LAYER};Z)Z`),
      nativeMethod("collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z"),
      nativeMethod("paint", "(Ljavax/microedition/lcdui/Graphics;)V"),
    ], [
      "TRANS_NONE", "TRANS_ROT90", "TRANS_ROT180", "TRANS_ROT270",
      "TRANS_MIRROR", "TRANS_MIRROR_ROT90", "TRANS_MIRROR_ROT180", "TRANS_MIRROR_ROT270",
    ]),
  );
  for (const [name, value] of [
    ["TRANS_NONE", 0], ["TRANS_ROT90", 5], ["TRANS_ROT180", 3], ["TRANS_ROT270", 6],
    ["TRANS_MIRROR", 2], ["TRANS_MIRROR_ROT90", 7], ["TRANS_MIRROR_ROT180", 1], ["TRANS_MIRROR_ROT270", 4],
  ] as const) {
    runtime.setStatic(runtime.staticKey(SPRITE, name, "I"), value);
  }

  runtime.defineCoreClass(
    classDef(TILED_LAYER, LAYER, [
      nativeMethod("<init>", "(IIII)V"),
      nativeMethod("<init>", "(IILjavax/microedition/lcdui/Image;II)V"),
      nativeMethod("setStaticTileSet", "(Ljavax/microedition/lcdui/Image;II)V"),
      nativeMethod("setCell", "(III)V"),
      nativeMethod("getCell", "(II)I"),
      nativeMethod("fillCells", "(IIIII)V"),
      nativeMethod("createAnimatedTile", "(I)I"),
      nativeMethod("setAnimatedTile", "(II)V"),
      nativeMethod("getAnimatedTile", "(I)I"),
      nativeMethod("getCellWidth", "()I"),
      nativeMethod("getCellHeight", "()I"),
      nativeMethod("getColumns", "()I"),
      nativeMethod("getRows", "()I"),
      nativeMethod("getWidth", "()I"),
      nativeMethod("getHeight", "()I"),
      nativeMethod("paint", "(Ljavax/microedition/lcdui/Graphics;)V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(LAYER_MANAGER, "java/lang/Object", [
      nativeMethod("getSize", "()I"),
      nativeMethod("<init>", "()V"),
      nativeMethod("append", `(L${LAYER};)V`),
      nativeMethod("insert", `(L${LAYER};I)V`),
      nativeMethod("remove", `(L${LAYER};)V`),
      nativeMethod("remove", "(I)V"),
      nativeMethod("getLayerAt", `(I)L${LAYER};`),
      nativeMethod("getNumberOfLayers", "()I"),
      nativeMethod("setViewWindow", "(IIII)V"),
      nativeMethod("getViewX", "()I"),
      nativeMethod("getViewY", "()I"),
      nativeMethod("getViewWidth", "()I"),
      nativeMethod("getViewHeight", "()I"),
      nativeMethod("paint", "(Ljavax/microedition/lcdui/Graphics;II)V"),
    ]),
  );

  const spriteOf = (runtime_: Runtime, handle: number): SpriteState =>
    runtime_.hostAt<SpriteState>(handle);

  interface GameCanvasBuffer {
    surface: Surface;
    graphics: Graphics | undefined;
    graphicsHandle: number;
  }
  const offscreen = new Map<number, GameCanvasBuffer>();
  const resizeBuffer = (buffer: GameCanvasBuffer, width: number, height: number): void => {
    if (buffer.surface.width === width && buffer.surface.height === height) return;
    const previous = buffer.surface;
    const previousPixels = previous.peekPixels();
    // 旧缓冲被整体丢弃，同时释放仍然挂在它上面的 GPU 帧关联。
    host.m3gBackend?.invalidateGpuFrame?.(previousPixels);
    host.m3dBackend?.invalidateGpuFrame?.(previousPixels);
    buffer.surface = new Surface(width, height);
    buffer.graphics?.retargetSurface(buffer.surface);
  };
  const bufferFor = (handle: number): GameCanvasBuffer => {
    let buffer = offscreen.get(handle);
    if (!buffer) {
      buffer = {
        surface: new Surface(host.width, host.height),
        graphics: undefined,
        graphicsHandle: 0,
      };
      offscreen.set(handle, buffer);
    } else {
      resizeBuffer(buffer, host.width, host.height);
    }
    return buffer;
  };
  const surfaceFor = (handle: number): Surface => bufferFor(handle).surface;
  host.addSizeListener?.((width, height) => {
    for (const buffer of offscreen.values()) resizeBuffer(buffer, width, height);
  });

  runtime.registerNative(GAME_CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(GAME_CANVAS, "<init>", "(Z)V", () => undefined);
  runtime.registerNative(GAME_CANVAS, "getKeyStates", "()I", () => keyState.pressed);
  runtime.registerNative(GAME_CANVAS, "paint", "(Ljavax/microedition/lcdui/Graphics;)V", () => undefined);
  runtime.registerNative(
    GAME_CANVAS,
    "getGraphics",
    "()Ljavax/microedition/lcdui/Graphics;",
    (runtime_, args) => {
      const buffer = bufferFor(args[0]);
      if (!buffer.graphics) buffer.graphics = new Graphics(buffer.surface);
      if (buffer.graphicsHandle === 0) {
        buffer.graphicsHandle = runtime_.allocateNative(
          "javax/microedition/lcdui/Graphics",
          buffer.graphics,
        );
      }
      return buffer.graphicsHandle;
    },
  );
  runtime.registerNative(GAME_CANVAS, "flushGraphics", "(IIII)V", (runtime_, args) => {
    // 只刷新指定区域：我们整块上屏，区域参数不影响结果
    runtime_.callVirtual(args[0], "flushGraphics", "()V");
    return undefined;
  });
  runtime.registerNative(GAME_CANVAS, "flushGraphics", "()V", (_runtime, args) => {
    const sourceSurface = surfaceFor(args[0]);
    if (
      !sourceSurface.overlay &&
      (!host.m3gBackend || host.m3gBackend.kind === "none") &&
      copyCanvas2D(sourceSurface, host.surface)
    ) {
      host.repaintRequested = true;
      return undefined;
    }
    const source = sourceSurface.pixels;
    const target = host.surface.pixels;
    // 整块 RGBA 缓冲直接走 TypedArray 原生拷贝：3D/高分游戏每帧都会 flush，
    // 逐元素循环会占掉明显的一截帧时间（DevTools profile 里约四分之一）。
    if (target.length === source.length) {
      target.set(source);
    } else {
      const length = Math.min(target.length, source.length);
      target.set(source.length === length ? source : source.subarray(0, length));
      if (target.length > length) target.fill(0, length);
    }
    markPixelBufferDirty(host.surface);
    host.m3gBackend?.transferGpuFrame?.(source, target, host.surface);
    host.m3dBackend?.transferGpuFrame?.(source, target, host.surface);
    host.repaintRequested = true;
    return undefined;
  });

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
      collision: null,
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

  const rawFrameCountOf = (runtime_: Runtime, sprite: SpriteState): number => {
    if (sprite.image === 0) return 1;
    const image = runtime_.hostAt<Image>(sprite.image);
    const rows = Math.max(1, Math.floor(image.height / Math.max(1, sprite.frameHeight)));
    return Math.max(1, sprite.columns * rows);
  };
  const frameSequenceLengthOf = (runtime_: Runtime, sprite: SpriteState): number =>
    sprite.sequence.length > 0 ? sprite.sequence.length : rawFrameCountOf(runtime_, sprite);
  const rawFrameIndexOf = (sprite: SpriteState): number =>
    sprite.sequence.length > 0 ? (sprite.sequence[sprite.frame] ?? 0) : sprite.frame;
  const initSprite = (runtime_: Runtime, handle: number, image: number, frameWidth: number, frameHeight: number): void => {
    if (image === 0) throwJava(runtime_, "java/lang/NullPointerException", "Sprite 的 image 为 null");
    if (frameWidth <= 0 || frameHeight <= 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Sprite 帧尺寸非法：${frameWidth}×${frameHeight}`);
    }
    const source = runtime_.hostAt<Image>(image);
    if (frameWidth > source.width || frameHeight > source.height) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `Sprite 帧尺寸超过图片：${frameWidth}×${frameHeight}`);
    }
    const width = source.width;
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
      collision: null,
    } satisfies SpriteState);
  };
  runtime.registerNative(SPRITE, "<init>", "(Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Sprite 的 image 为 null");
    const image = runtime_.hostAt<Image>(args[1]);
    initSprite(runtime_, args[0], args[1], image.width, image.height);
    return undefined;
  });
  runtime.registerNative(SPRITE, "<init>", "(Ljavax/microedition/lcdui/Image;II)V", (runtime_, args) => {
    initSprite(runtime_, args[0], args[1], args[2], args[3]);
    return undefined;
  });
  runtime.registerNative(SPRITE, "<init>", `(L${SPRITE};)V`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Sprite 拷贝构造的源为 null");
    const source = spriteOf(runtime_, args[1]);
    runtime_.setHost(args[0], { ...source, sequence: [...source.sequence], collision: source.collision ? [...source.collision] as [number, number, number, number] : null } satisfies SpriteState);
    return undefined;
  });
  runtime.registerNative(SPRITE, "getRawFrameCount", "()I", (runtime_, args) =>
    rawFrameCountOf(runtime_, spriteOf(runtime_, args[0])),
  );
  runtime.registerNative(SPRITE, "getFrame", "()I", (runtime_, args) => spriteOf(runtime_, args[0]).frame);
  runtime.registerNative(SPRITE, "setFrame", "(I)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = frameSequenceLengthOf(runtime_, sprite);
    const frame = args[1];
    // 规范：帧号越界抛 IndexOutOfBoundsException。
    if (frame < 0 || frame >= count) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `Sprite 帧号越界：${frame} / ${count}`);
    }
    sprite.frame = frame;
    return undefined;
  });
  runtime.registerNative(SPRITE, "nextFrame", "()V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = frameSequenceLengthOf(runtime_, sprite);
    sprite.frame = (sprite.frame + 1) % count;
    return undefined;
  });
  runtime.registerNative(SPRITE, "prevFrame", "()V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const count = frameSequenceLengthOf(runtime_, sprite);
    sprite.frame = (sprite.frame + count - 1) % count;
    return undefined;
  });
  const VALID_TRANSFORMS = new Set([0, 1, 2, 3, 4, 5, 6, 7]);
  runtime.registerNative(SPRITE, "setTransform", "(I)V", (runtime_, args) => {
    const transform = args[1];
    if (!VALID_TRANSFORMS.has(transform)) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 Sprite 变换：${transform}`);
    }
    spriteOf(runtime_, args[0]).transform = transform;
    return undefined;
  });
  runtime.registerNative(SPRITE, "getTransform", "()I", (runtime_, args) =>
    spriteOf(runtime_, args[0]).transform,
  );
  runtime.registerNative(SPRITE, "setFrameSequence", "([I)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    if (args[1] === 0) {
      sprite.sequence = [];
      sprite.frame = 0;
      return undefined;
    }
    const values = runtime_.arrayAt(args[1]).values.slice();
    if (values.length < 1) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "Sprite 帧序列不能为空");
    }
    const rawCount = rawFrameCountOf(runtime_, sprite);
    for (const value of values) {
      if (value < 0 || value >= rawCount) {
        throwJava(
          runtime_,
          "java/lang/ArrayIndexOutOfBoundsException",
          `Sprite 帧序列包含非法帧号：${value} / ${rawCount}`,
        );
      }
    }
    sprite.sequence = values;
    sprite.frame = 0;
    return undefined;
  });
  runtime.registerNative(SPRITE, "getFrameSequence", "()[I", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const sequence = sprite.sequence.length > 0
      ? sprite.sequence
      : Array.from({ length: rawFrameCountOf(runtime_, sprite) }, (_, index) => index);
    const array = runtime_.allocateArray("I", sequence.length);
    runtime_.arrayAt(array).values.splice(0, sequence.length, ...sequence);
    return array;
  });
  runtime.registerNative(SPRITE, "getFrameSequenceLength", "()I", (runtime_, args) =>
    frameSequenceLengthOf(runtime_, spriteOf(runtime_, args[0])),
  );
  runtime.registerNative(SPRITE, "setImage", `(L${IMAGE};II)V`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Sprite.setImage 的 image 为 null");
    const sprite = spriteOf(runtime_, args[0]);
    const frameWidth = args[2];
    const frameHeight = args[3];
    if (frameWidth <= 0 || frameHeight <= 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "Sprite.setImage：帧尺寸必须为正");
    }
    const image = runtime_.hostAt<Image>(args[1]);
    if (frameWidth > image.width || frameHeight > image.height) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "Sprite.setImage：帧尺寸超过图片");
    }
    const oldRaw = rawFrameCountOf(runtime_, sprite);
    const newColumns = Math.max(1, Math.floor(image.width / frameWidth));
    const newRows = Math.max(1, Math.floor(image.height / frameHeight));
    const newRaw = newColumns * newRows;
    const hadCustomSequence = sprite.sequence.length > 0;
    sprite.image = args[1];
    sprite.frameWidth = frameWidth;
    sprite.frameHeight = frameHeight;
    sprite.columns = newColumns;
    sprite.sequenceIndex = 0;
    if (newRaw < oldRaw) {
      sprite.frame = 0;
      sprite.sequence = [];
    } else if (!hadCustomSequence) {
      sprite.sequence = [];
    }
    return undefined;
  });
  runtime.registerNative(SPRITE, "defineReferencePixel", "(II)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    sprite.refX = args[1];
    sprite.refY = args[2];
    return undefined;
  });
  runtime.registerNative(SPRITE, "defineCollisionRectangle", "(IIII)V", (runtime_, args) => {
    const sprite = spriteOf(runtime_, args[0]);
    const [x, y, width, height] = [args[1], args[2], args[3], args[4]];
    if (width < 0 || height < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "碰撞矩形宽高不能为负");
    }
    sprite.collision = [x, y, width, height];
    return undefined;
  });
  runtime.registerNative(SPRITE, "getCollisionRectangle", "(IIII)V", () => undefined);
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
  const spriteBox = (sprite: SpriteState): [number, number, number, number] => {
    if (sprite.collision !== null) {
      const [cx, cy, cw, ch] = sprite.collision;
      return [sprite.x + cx, sprite.y + cy, cw, ch];
    }
    return [sprite.x, sprite.y, sprite.frameWidth, sprite.frameHeight];
  };
  /** 读取 Sprite 当前帧在本地显示坐标 (dx,dy) 处的像素 alpha。 */
  const spritePixelAlphaAt = (
    runtime_: Runtime,
    sprite: SpriteState,
    dx: number,
    dy: number,
  ): number => {
    if (sprite.image === 0) return 0;
    const rotated = sprite.transform === 4 || sprite.transform === 5 || sprite.transform === 6 || sprite.transform === 7;
    const outWidth = rotated ? sprite.frameHeight : sprite.frameWidth;
    const outHeight = rotated ? sprite.frameWidth : sprite.frameHeight;
    if (dx < 0 || dy < 0 || dx >= outWidth || dy >= outHeight) return 0;
    let sx = dx;
    let sy = dy;
    switch (sprite.transform) {
      case 2: sx = sprite.frameWidth - 1 - dx; break;
      case 3: sx = sprite.frameWidth - 1 - dx; sy = sprite.frameHeight - 1 - dy; break;
      case 1: sy = sprite.frameHeight - 1 - dy; break;
      case 5: sx = dy; sy = sprite.frameHeight - 1 - dx; break;
      case 6: sx = sprite.frameWidth - 1 - dy; sy = dx; break;
      case 7: sx = sprite.frameWidth - 1 - dy; sy = sprite.frameHeight - 1 - dx; break;
      case 4: sx = dy; sy = dx; break;
      default: break;
    }
    const rawFrame = rawFrameIndexOf(sprite);
    const column = rawFrame % Math.max(1, sprite.columns);
    const row = Math.floor(rawFrame / Math.max(1, sprite.columns));
    const image = runtime_.hostAt<Image>(sprite.image);
    const px = column * sprite.frameWidth + sx;
    const py = row * sprite.frameHeight + sy;
    if (px < 0 || py < 0 || px >= image.width || py >= image.height) return 0;
    return image.pixels[(py * image.width + px) * 4 + 3] ?? 0;
  };
  const spritesPixelCollide = (
    runtime_: Runtime,
    a: SpriteState,
    b: SpriteState,
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
  ): boolean => {
    const left = Math.max(ax, bx);
    const top = Math.max(ay, by);
    const right = Math.min(ax + aw, bx + bw);
    const bottom = Math.min(ay + ah, by + bh);
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        if (
          spritePixelAlphaAt(runtime_, a, x - a.x, y - a.y) > 0 &&
          spritePixelAlphaAt(runtime_, b, x - b.x, y - b.y) > 0
        ) {
          return true;
        }
      }
    }
    return false;
  };
  runtime.registerNative(SPRITE, "collidesWith", `(L${SPRITE};Z)Z`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "collidesWith 的 Sprite 为 null");
    const a = spriteOf(runtime_, args[0]);
    const b = spriteOf(runtime_, args[1]);
    if (!a.visible || !b.visible) return 0;
    const [ax, ay, aw, ah] = spriteBox(a);
    const [bx, by, bw, bh] = spriteBox(b);
    const intersects = ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
    if (!intersects) return 0;
    if (args[2] !== 0) {
      return spritesPixelCollide(runtime_, a, b, ax, ay, aw, ah, bx, by, bw, bh) ? 1 : 0;
    }
    return 1;
  });
  runtime.registerNative(SPRITE, "collidesWith", `(L${TILED_LAYER};Z)Z`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "collidesWith 的 TiledLayer 为 null");
    const sprite = spriteOf(runtime_, args[0]);
    if (!sprite.visible) return 0;
    const layer = runtime_.hostAt<{
      x: number; y: number; columns: number; rows: number;
      cellWidth: number; cellHeight: number; cells: number[][];
    }>(args[1]);
    const [sx, sy, sw, sh] = spriteBox(sprite);
    const left = Math.floor((sx - layer.x) / layer.cellWidth);
    const top = Math.floor((sy - layer.y) / layer.cellHeight);
    const right = Math.floor((sx + sw - 1 - layer.x) / layer.cellWidth);
    const bottom = Math.floor((sy + sh - 1 - layer.y) / layer.cellHeight);
    for (let row = Math.max(0, top); row <= Math.min(layer.rows - 1, bottom); row += 1) {
      for (let col = Math.max(0, left); col <= Math.min(layer.columns - 1, right); col += 1) {
        if ((layer.cells[row]?.[col] ?? 0) !== 0) return 1;
      }
    }
    return 0;
  });
  runtime.registerNative(SPRITE, "collidesWith", "(Ljavax/microedition/lcdui/Image;IIZ)Z", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "collidesWith 的 Image 为 null");
    const sprite = spriteOf(runtime_, args[0]);
    if (!sprite.visible) return 0;
    const image = runtime_.hostAt<Image>(args[1]);
    const imageX = args[2];
    const imageY = args[3];
    const [sx, sy, sw, sh] = spriteBox(sprite);
    const intersects = sx < imageX + image.width && imageX < sx + sw &&
      sy < imageY + image.height && imageY < sy + sh;
    if (!intersects) return 0;
    if (args[4] === 0) return 1;
    const left = Math.max(sx, imageX);
    const top = Math.max(sy, imageY);
    const right = Math.min(sx + sw, imageX + image.width);
    const bottom = Math.min(sy + sh, imageY + image.height);
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const imageAlpha = image.pixels[((y - imageY) * image.width + (x - imageX)) * 4 + 3] ?? 0;
        if (imageAlpha > 0 && spritePixelAlphaAt(runtime_, sprite, x - sprite.x, y - sprite.y) > 0) {
          return 1;
        }
      }
    }
    return 0;
  });
  runtime.registerNative(LAYER, "paint", "(Ljavax/microedition/lcdui/Graphics;)V", () => undefined);
  runtime.registerNative(SPRITE, "paint", "(Ljavax/microedition/lcdui/Graphics;)V", (runtime_, args) => {
    drawSprite(runtime_, runtime_.hostAt<Graphics>(args[1]), spriteOf(runtime_, args[0]), 0, 0);
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "paint", "(Ljavax/microedition/lcdui/Graphics;)V", (runtime_, args) => {
    drawTiled(runtime_, runtime_.hostAt<Graphics>(args[1]), tiledOf(runtime_, args[0]), 0, 0);
    return undefined;
  });

  // ---- TiledLayer ---------------------------------------------------------
  interface TiledState {
    x: number;
    y: number;
    visible: boolean;
    columns: number;
    rows: number;
    cellWidth: number;
    cellHeight: number;
    cells: number[][];
    animated: Map<number, number>;
    nextAnimated: number;
    tileset: number;
    tileColumns: number;
    tileRows: number;
    tileWidth: number;
    tileHeight: number;
  }
  const tiledOf = (runtime_: Runtime, handle: number): TiledState =>
    runtime_.hostAt<TiledState>(handle);
  const validateTiledDimensions = (columns: number, rows: number, tileWidth: number, tileHeight: number): void => {
    if (columns < 1 || rows < 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `TiledLayer 行列必须为正：${columns}×${rows}`);
    }
    if (tileWidth < 1 || tileHeight < 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `TiledLayer 瓦片尺寸必须为正：${tileWidth}×${tileHeight}`);
    }
  };
  runtime.registerNative(TILED_LAYER, "<init>", "(IIII)V", (runtime_, args) => {
    validateTiledDimensions(args[1], args[2], args[3], args[4]);
    const columns = args[1];
    const rows = args[2];
    runtime_.setHost(args[0], {
      x: 0,
      y: 0,
      visible: true,
      columns,
      rows,
      cellWidth: args[3],
      cellHeight: args[4],
      cells: Array.from({ length: rows }, () => new Array<number>(columns).fill(0)),
      animated: new Map(),
      nextAnimated: -1,
      tileset: 0,
      tileColumns: 1,
      tileRows: 1,
      tileWidth: args[3],
      tileHeight: args[4],
    } satisfies TiledState);
    return undefined;
  });
  runtime.registerNative(
    TILED_LAYER,
    "<init>",
    `(IILjavax/microedition/lcdui/Image;II)V`,
    (runtime_, args) => {
      validateTiledDimensions(args[1], args[2], args[4], args[5]);
      if (args[3] === 0) throwJava(runtime_, "java/lang/NullPointerException", "TiledLayer 的 image 为 null");
      const columns = args[1];
      const rows = args[2];
      const image = runtime_.hostAt<Image>(args[3]);
      const tileWidth = args[4];
      const tileHeight = args[5];
      if (image.width % tileWidth !== 0 || image.height % tileHeight !== 0) {
        throwJava(runtime_, "java/lang/IllegalArgumentException", "TiledLayer 图片尺寸必须是瓦片尺寸的整数倍");
      }
      runtime_.setHost(args[0], {
        x: 0,
        y: 0,
        visible: true,
        columns,
        rows,
        cellWidth: tileWidth,
        cellHeight: tileHeight,
        cells: Array.from({ length: rows }, () => new Array<number>(columns).fill(0)),
        animated: new Map(),
        nextAnimated: -1,
        tileset: args[3],
        tileColumns: image.width / tileWidth,
        tileRows: image.height / tileHeight,
        tileWidth,
        tileHeight,
      } satisfies TiledState);
      return undefined;
    },
  );
  const tiledTileCount = (layer: TiledState): number => layer.tileColumns * layer.tileRows;
  const requireValidTileIndex = (runtime_: Runtime, layer: TiledState, tileIndex: number): void => {
    if (tileIndex === 0) return;
    if (tileIndex > 0) {
      if (tileIndex > tiledTileCount(layer)) {
        throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 静态瓦片下标非法：${tileIndex}`);
      }
      return;
    }
    if (!layer.animated.has(tileIndex)) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 动画瓦片下标非法：${tileIndex}`);
    }
  };
  const requireTiledCell = (runtime_: Runtime, layer: TiledState, col: number, row: number): void => {
    if (col < 0 || row < 0 || col >= layer.columns || row >= layer.rows) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 单元格越界：(${col},${row})`);
    }
  };
  runtime.registerNative(TILED_LAYER, "setStaticTileSet", "(Ljavax/microedition/lcdui/Image;II)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "TiledLayer.setStaticTileSet 的 image 为 null");
    const layer = tiledOf(runtime_, args[0]);
    const image = runtime_.hostAt<Image>(args[1]);
    if (args[2] < 1 || args[3] < 1) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `TiledLayer 瓦片尺寸非法：${args[2]}×${args[3]}`);
    }
    if (image.width % args[2] !== 0 || image.height % args[3] !== 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "TiledLayer 图片尺寸必须是瓦片尺寸的整数倍");
    }
    const oldCount = tiledTileCount(layer);
    const newColumns = image.width / args[2];
    const newRows = image.height / args[3];
    const newCount = newColumns * newRows;
    layer.tileset = args[1];
    layer.tileWidth = args[2];
    layer.tileHeight = args[3];
    layer.tileColumns = newColumns;
    layer.tileRows = newRows;
    layer.cellWidth = args[2];
    layer.cellHeight = args[3];
    if (newCount < oldCount) {
      layer.cells = layer.cells.map((row) => row.map(() => 0));
      layer.animated.clear();
      layer.nextAnimated = -1;
    }
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "setCell", "(III)V", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    requireTiledCell(runtime_, layer, args[1], args[2]);
    requireValidTileIndex(runtime_, layer, args[3]);
    layer.cells[args[2]][args[1]] = args[3];
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "getCell", "(II)I", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    requireTiledCell(runtime_, layer, args[1], args[2]);
    return layer.cells[args[2]][args[1]] ?? 0;
  });
  runtime.registerNative(TILED_LAYER, "fillCells", "(IIIII)V", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    const col = args[1];
    const row = args[2];
    const numCols = args[3];
    const numRows = args[4];
    if (numCols < 0 || numRows < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "TiledLayer.fillCells 行列数不能为负");
    }
    if (col < 0 || row < 0 || col + numCols > layer.columns || row + numRows > layer.rows) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", "TiledLayer.fillCells 区域越界");
    }
    requireValidTileIndex(runtime_, layer, args[5]);
    for (let r = row; r < row + numRows; r += 1) {
      for (let c = col; c < col + numCols; c += 1) layer.cells[r][c] = args[5];
    }
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "createAnimatedTile", "(I)I", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    if (args[1] < 0 || args[1] > tiledTileCount(layer)) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 静态瓦片下标非法：${args[1]}`);
    }
    const id = layer.nextAnimated;
    layer.nextAnimated -= 1;
    layer.animated.set(id, args[1]);
    return id;
  });
  runtime.registerNative(TILED_LAYER, "setAnimatedTile", "(II)V", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    if (!layer.animated.has(args[1])) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 动画瓦片下标非法：${args[1]}`);
    }
    if (args[2] < 0 || args[2] > tiledTileCount(layer)) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 静态瓦片下标非法：${args[2]}`);
    }
    layer.animated.set(args[1], args[2]);
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "getAnimatedTile", "(I)I", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    if (!layer.animated.has(args[1])) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `TiledLayer 动画瓦片下标非法：${args[1]}`);
    }
    return layer.animated.get(args[1]) ?? 0;
  });
  runtime.registerNative(TILED_LAYER, "getCellWidth", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).cellWidth);
  runtime.registerNative(TILED_LAYER, "getCellHeight", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).cellHeight);
  runtime.registerNative(TILED_LAYER, "getColumns", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).columns);
  runtime.registerNative(TILED_LAYER, "getRows", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).rows);
  runtime.registerNative(TILED_LAYER, "getWidth", "()I", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    return layer.columns * layer.cellWidth;
  });
  runtime.registerNative(TILED_LAYER, "getHeight", "()I", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    return layer.rows * layer.cellHeight;
  });
  runtime.registerNative(TILED_LAYER, "getX", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).x);
  runtime.registerNative(TILED_LAYER, "getY", "()I", (runtime_, args) => tiledOf(runtime_, args[0]).y);
  runtime.registerNative(TILED_LAYER, "setPosition", "(II)V", (runtime_, args) => {
    const layer = tiledOf(runtime_, args[0]);
    layer.x = args[1];
    layer.y = args[2];
    return undefined;
  });
  runtime.registerNative(TILED_LAYER, "isVisible", "()Z", (runtime_, args) => (tiledOf(runtime_, args[0]).visible ? 1 : 0));
  runtime.registerNative(TILED_LAYER, "setVisible", "(Z)V", (runtime_, args) => {
    tiledOf(runtime_, args[0]).visible = args[1] !== 0;
    return undefined;
  });

  function drawSprite(
    runtime_: Runtime,
    graphics: Graphics,
    sprite: SpriteState,
    offsetX: number,
    offsetY: number,
  ): void {
    if (!sprite.visible || sprite.image === 0) return;
    const image = runtime_.hostAt<Image>(sprite.image);
    const rawFrame = rawFrameIndexOf(sprite);
    const column = rawFrame % Math.max(1, sprite.columns);
    const row = Math.floor(rawFrame / Math.max(1, sprite.columns));
    graphics.drawRegion(
      image,
      column * sprite.frameWidth,
      row * sprite.frameHeight,
      sprite.frameWidth,
      sprite.frameHeight,
      sprite.transform,
      sprite.x - offsetX,
      sprite.y - offsetY,
      Graphics.TOP | Graphics.LEFT,
    );
  }

  function drawTiled(
    runtime_: Runtime,
    graphics: Graphics,
    layer: TiledState,
    offsetX: number,
    offsetY: number,
  ): void {
    if (!layer.visible || layer.tileset === 0) return;
    const image = runtime_.hostAt<Image>(layer.tileset);
    for (let row = 0; row < layer.rows; row += 1) {
      for (let column = 0; column < layer.columns; column += 1) {
        let tile = layer.cells[row]?.[column] ?? 0;
        if (tile === 0) continue;
        if (tile < 0) tile = layer.animated.get(tile) ?? 0;
        if (tile === 0) continue;
        const index = tile - 1;
        const sx = (index % layer.tileColumns) * layer.tileWidth;
        const sy = Math.floor(index / layer.tileColumns) * layer.tileHeight;
        graphics.drawRegion(
          image,
          sx,
          sy,
          layer.tileWidth,
          layer.tileHeight,
          0,
          layer.x + column * layer.cellWidth - offsetX,
          layer.y + row * layer.cellHeight - offsetY,
          Graphics.TOP | Graphics.LEFT,
        );
      }
    }
  }

  // ---- LayerManager -------------------------------------------------------
  interface ManagerState {
    layers: number[];
    viewX: number;
    viewY: number;
    viewWidth: number;
    viewHeight: number;
  }
  const managerOf = (runtime_: Runtime, handle: number): ManagerState =>
    runtime_.hostAt<ManagerState>(handle);
  runtime.registerNative(LAYER_MANAGER, "<init>", "()V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      layers: [], viewX: 0, viewY: 0, viewWidth: 0x7fffffff, viewHeight: 0x7fffffff,
    } satisfies ManagerState);
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "append", `(L${LAYER};)V`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "LayerManager.append 的 Layer 为 null");
    const state = managerOf(runtime_, args[0]);
    const existing = state.layers.indexOf(args[1]);
    if (existing >= 0) state.layers.splice(existing, 1);
    state.layers.push(args[1]);
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "insert", `(L${LAYER};I)V`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "LayerManager.insert 的 Layer 为 null");
    const state = managerOf(runtime_, args[0]);
    const existing = state.layers.indexOf(args[1]);
    if (existing >= 0) state.layers.splice(existing, 1);
    if (args[2] < 0 || args[2] > state.layers.length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `LayerManager.insert 下标越界：${args[2]}`);
    }
    state.layers.splice(args[2], 0, args[1]);
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "remove", `(L${LAYER};)V`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "LayerManager.remove 的 Layer 为 null");
    const state = managerOf(runtime_, args[0]);
    const index = state.layers.indexOf(args[1]);
    if (index >= 0) state.layers.splice(index, 1);
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "remove", "(I)V", (runtime_, args) => {
    const state = managerOf(runtime_, args[0]);
    if (args[1] < 0 || args[1] >= state.layers.length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `LayerManager.remove 下标越界：${args[1]}`);
    }
    state.layers.splice(args[1], 1);
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "getLayerAt", `(I)L${LAYER};`, (runtime_, args) => {
    const state = managerOf(runtime_, args[0]);
    if (args[1] < 0 || args[1] >= state.layers.length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `LayerManager.getLayerAt 下标越界：${args[1]}`);
    }
    return state.layers[args[1]] ?? 0;
  });
  runtime.registerNative(LAYER_MANAGER, "getNumberOfLayers", "()I", (runtime_, args) =>
    managerOf(runtime_, args[0]).layers.length,
  );
  runtime.registerNative(LAYER_MANAGER, "setViewWindow", "(IIII)V", (runtime_, args) => {
    if (args[3] < 0 || args[4] < 0) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", "LayerManager.setViewWindow 宽高不能为负");
    }
    const state = managerOf(runtime_, args[0]);
    state.viewX = args[1];
    state.viewY = args[2];
    state.viewWidth = args[3];
    state.viewHeight = args[4];
    return undefined;
  });
  runtime.registerNative(LAYER_MANAGER, "getViewX", "()I", (runtime_, args) => managerOf(runtime_, args[0]).viewX);
  runtime.registerNative(LAYER_MANAGER, "getViewY", "()I", (runtime_, args) => managerOf(runtime_, args[0]).viewY);
  runtime.registerNative(LAYER_MANAGER, "getViewWidth", "()I", (runtime_, args) => managerOf(runtime_, args[0]).viewWidth);
  runtime.registerNative(LAYER_MANAGER, "getViewHeight", "()I", (runtime_, args) => managerOf(runtime_, args[0]).viewHeight);
  runtime.registerNative(LAYER_MANAGER, "getSize", "()I", (runtime_, args) =>
    managerOf(runtime_, args[0]).layers.length,
  );
  runtime.registerNative(LAYER_MANAGER, "paint", "(Ljavax/microedition/lcdui/Graphics;II)V", (runtime_, args) => {
    const graphics = runtime_.hostAt<Graphics>(args[1]);
    const manager = managerOf(runtime_, args[0]);
    const clipX = graphics.getClipX();
    const clipY = graphics.getClipY();
    const clipWidth = graphics.getClipWidth();
    const clipHeight = graphics.getClipHeight();
    if (manager.viewWidth > 0 && manager.viewHeight > 0) {
      graphics.setClip(
        args[2] + manager.viewX,
        args[3] + manager.viewY,
        manager.viewWidth,
        manager.viewHeight,
      );
    }
    for (const layerHandle of manager.layers) {
      const kind = runtime_.classNameOf(layerHandle);
      if (kind === SPRITE) drawSprite(runtime_, graphics, spriteOf(runtime_, layerHandle), args[2], args[3]);
      else if (kind === TILED_LAYER) drawTiled(runtime_, graphics, tiledOf(runtime_, layerHandle), args[2], args[3]);
    }
    graphics.setClip(clipX, clipY, clipWidth, clipHeight);
    return undefined;
  });
}
