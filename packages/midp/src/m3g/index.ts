import {
  ClassFile,
  ConstantPool,
  JavaException,
  diagnostics,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import { M3G_CLASSES, M3G_PACKAGE, M3G_UNSUPPORTED_MESSAGE, type M3gClassSpec } from "./spec.ts";
import type { HandlerMap } from "./native.ts";
import { installComponentsHandlers } from "./components.ts";
import { installAnimationHandlers } from "./animation.ts";
import { installGraphics3DHandlers, type Graphics3DContext } from "./graphics3d.ts";
import type { M3gRenderBackend } from "./backend.ts";
import { installLoaderHandlers } from "./loader.ts";
import { installPickingHandlers } from "./picking.ts";
import { installDuplicateHandlers } from "./duplicate.ts";
import { installObjectHandlers } from "./objects.ts";

/**
 * M3G（JSR-184）类库入口。
 *
 * 类形状与常量覆盖完整的 JSR-184 M3G 1.1 公共 API；已实现的方法由
 * `objects.ts` / `components.ts` / `graphics3d.ts` / `loader.ts` 注册真实原生实现，
 * 尚未实现的动画/骨骼/拾取等仍落到统一的 `UnsupportedOperationException` 桩，
 * 并写 `m3g` 诊断事件（ADR-0017）。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function constantField(name: string): FieldInfo {
  return {
    access: PUBLIC | STATIC | FINAL,
    name,
    descriptor: "I",
    attributes: [],
  };
}

function classDef(spec: M3gClassSpec, fullName: string): ClassFile {
  const constructors = (spec.constructors ?? []).map((descriptor) => nativeMethod("<init>", descriptor));
  const methods = (spec.methods ?? []).map(([name, descriptor, isStatic]) =>
    nativeMethod(name, descriptor, isStatic),
  );
  return new ClassFile(fullName, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC | (spec.abstract ? ABSTRACT : 0),
    superName: spec.superName,
    interfaces: [],
    fields: (spec.fields ?? []).map(([name]) => constantField(name)),
    methods: [...constructors, ...methods],
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

/** 所有 M3G 原生桩的统一失败路径。 */
function unsupported(runtime: Runtime, className: string, method: string, descriptor: string): never {
  const simpleName = className.startsWith(`${M3G_PACKAGE}/`)
    ? className.slice(M3G_PACKAGE.length + 1)
    : className;
  diagnostics.error("m3g", M3G_UNSUPPORTED_MESSAGE, { className, method, descriptor });
  const handle = runtime.allocateObject("java/lang/UnsupportedOperationException");
  runtime.setField(
    handle,
    "__message",
    runtime.internString(`${M3G_UNSUPPORTED_MESSAGE}：${simpleName}.${method}`),
  );
  throw new JavaException(handle);
}

/** 把 JSR-184 M3G 1.1 的类形状与已实现原生方法装进 `runtime`；重复调用是幂等的。 */
export function installM3g(runtime: Runtime, backend?: M3gRenderBackend): void {
  if (runtime.getClass(`${M3G_PACKAGE}/Graphics3D`)) return;

  const handlers: HandlerMap = new Map();
  installObjectHandlers(handlers);
  installComponentsHandlers(handlers);
  installAnimationHandlers(handlers);
  const graphicsContext: Graphics3DContext = { backend };
  installGraphics3DHandlers(handlers, graphicsContext);
  installLoaderHandlers(handlers);
  installPickingHandlers(handlers);
  installDuplicateHandlers(handlers);

  for (const spec of M3G_CLASSES) {
    const fullName = `${M3G_PACKAGE}/${spec.name}`;
    runtime.defineCoreClass(classDef(spec, fullName));

    for (const descriptor of spec.constructors ?? []) {
      const handler =
        handlers.get(`${fullName}.<init>${descriptor}`) ??
        ((runtime_: Runtime, _args: readonly number[]) =>
          unsupported(runtime_, fullName, "<init>", descriptor));
      runtime.registerNative(fullName, "<init>", descriptor, handler);
    }
    for (const [name, descriptor] of spec.methods ?? []) {
      const handler =
        handlers.get(`${fullName}.${name}${descriptor}`) ??
        ((runtime_: Runtime) => unsupported(runtime_, fullName, name, descriptor));
      runtime.registerNative(fullName, name, descriptor, handler);
    }
    for (const [name, value] of spec.fields ?? []) {
      runtime.setStatic(runtime.staticKey(fullName, name, "I"), value);
    }
  }
}

export { M3G_UNSUPPORTED_MESSAGE };
