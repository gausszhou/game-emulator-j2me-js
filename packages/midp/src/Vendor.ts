import { ClassFile, ConstantPool, type FieldInfo, type MethodInfo, type Runtime } from "@gausszhou/j2me-jvm";
import { Graphics } from "./Graphics.ts";
import { Image } from "./Image.ts";

const PUBLIC = 0x0001;
const STATIC = 0x0008;
const NATIVE = 0x0100;

const FULL_CANVAS = "com/nokia/mid/ui/FullCanvas";
const DIRECT_UTILS = "com/nokia/mid/ui/DirectUtils";
const DIRECT_GRAPHICS = "com/nokia/mid/ui/DirectGraphics";
const UI = "com/nokia/mid/ui/UI";
const CANVAS = "javax/microedition/lcdui/Canvas";
const GRAPHICS = "javax/microedition/lcdui/Graphics";
const IMAGE = "javax/microedition/lcdui/Image";

const TRANS_NONE = 0;
const TRANS_MIRROR_ROT180 = 1;
const TRANS_MIRROR = 2;
const TRANS_ROT180 = 3;
const TRANS_ROT90 = 5;
const TRANS_ROT270 = 6;

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(name: string, superName: string, methods: MethodInfo[], fields: FieldInfo[] = []): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    methods,
    fields,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

/** Nokia UI API 的最小垫片：FullCanvas / DirectUtils / DirectGraphics / UI。 */
export function installVendor(runtime: Runtime): void {
  if (runtime.getClass(FULL_CANVAS)) return;
  runtime.defineCoreClass(classDef(FULL_CANVAS, CANVAS, [nativeMethod("<init>", "()V")]));
  runtime.defineCoreClass(
    classDef(DIRECT_UTILS, "java/lang/Object", [
      nativeMethod("createImage", `(II)L${IMAGE};`, true),
      nativeMethod("createImage", `([BII)L${IMAGE};`, true),
      nativeMethod("getDirectGraphics", `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`, true),
    ]),
  );
  runtime.defineCoreClass(
    classDef(DIRECT_GRAPHICS, "java/lang/Object", [
      nativeMethod("drawImage", `(L${IMAGE};III)V`),
      nativeMethod("drawImage", `(L${IMAGE};IIII)V`),
      nativeMethod("setARGBColor", "(I)V"),
      nativeMethod("getAlphaComponent", "()I"),
      nativeMethod("fillTriangle", "(IIIIIIIII)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(UI, "java/lang/Object", [
      nativeMethod("getSoftkeyLabel", "(I)Ljava/lang/String;", true),
      nativeMethod("setSoftkeyLabel", "(ILjava/lang/String;)V", true),
    ]),
  );

  runtime.registerNative(FULL_CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(DIRECT_UTILS, "createImage", `(II)L${IMAGE};`, (runtime_, args) =>
    runtime_.allocateNative(IMAGE, Image.createImage(args[0], args[1])),
  );
  runtime.registerNative(DIRECT_UTILS, "createImage", `([BII)L${IMAGE};`, (runtime_, args) => {
    const values = runtime_.arrayAt(args[0]).values;
    const bytes = Uint8Array.from(values.slice(args[1], args[1] + args[2]), (value) => value & 0xff);
    return runtime_.allocateNative(IMAGE, Image.createImage(bytes));
  });
  runtime.registerNative(
    DIRECT_UTILS,
    "getDirectGraphics",
    `(L${GRAPHICS};)L${DIRECT_GRAPHICS};`,
    (runtime_, args) => runtime_.allocateNative(DIRECT_GRAPHICS, runtime_.hostAt<Graphics>(args[0])),
  );

  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};III)V`, (runtime_, args) => {
    const image = runtime_.hostAt<Image>(args[1]);
    runtime_
      .hostAt<Graphics>(args[0])
      .drawRegion(image, 0, 0, image.width, image.height, TRANS_NONE, args[2], args[3], 0);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "drawImage", `(L${IMAGE};IIII)V`, (runtime_, args) => {
    const image = runtime_.hostAt<Image>(args[1]);
    runtime_
      .hostAt<Graphics>(args[0])
      .drawRegion(image, 0, 0, image.width, image.height, transformOf(args[4]), args[2], args[3], 0);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "setARGBColor", "(I)V", (runtime_, args) => {
    runtime_.hostAt<Graphics>(args[0]).setColor(args[1] & 0xffffff);
    return undefined;
  });
  runtime.registerNative(DIRECT_GRAPHICS, "getAlphaComponent", "()I", () => 255);
  runtime.registerNative(DIRECT_GRAPHICS, "fillTriangle", "(IIIIIIIII)V", () => undefined);
  runtime.registerNative(UI, "getSoftkeyLabel", "(I)Ljava/lang/String;", (runtime_) =>
    runtime_.internString(""),
  );
  runtime.registerNative(UI, "setSoftkeyLabel", "(ILjava/lang/String;)V", () => undefined);
}

function transformOf(manipulation: number): number {
  switch (manipulation) {
    case 90:
      return TRANS_ROT90;
    case 180:
      return TRANS_ROT180;
    case 270:
      return TRANS_ROT270;
    case 0x2000:
      return TRANS_MIRROR;
    case 0x4000:
      return TRANS_MIRROR_ROT180;
    default:
      return TRANS_NONE;
  }
}
