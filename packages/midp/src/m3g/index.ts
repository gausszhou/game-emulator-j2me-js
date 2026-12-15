import {
  ClassFile,
  ConstantPool,
  JavaException,
  diagnostics,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-jvm";
import { M3G_CLASSES, M3G_PACKAGE, M3G_UNSUPPORTED_MESSAGE, type M3gClassSpec } from "./spec.ts";

/**
 * M3G（JSR-184）类库入口。
 *
 * M3G-1 阶段只注册完整的公共类形状、常量与原生桩：任意构造器或方法调用都抛
 * 可读的 `java/lang/UnsupportedOperationException`，并写 `m3g` 诊断事件。
 * 这样依赖 3D 的 MIDlet 会得到「暂不支持 M3G (JSR-184) 3D」的明确提示，而不是
 * 缺类白屏、链接错误或宿主崩溃（ADR-0017）。
 *
 * 后续 M3G-2/3 会按类逐步用真实实现替换这里的 native 桩。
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

/** 把 JSR-184 M3G 1.1 的类形状装进 `runtime`；重复调用是幂等的。 */
export function installM3g(runtime: Runtime): void {
  if (runtime.getClass(`${M3G_PACKAGE}/Graphics3D`)) return;

  for (const spec of M3G_CLASSES) {
    const fullName = `${M3G_PACKAGE}/${spec.name}`;
    runtime.defineCoreClass(classDef(spec, fullName));

    for (const descriptor of spec.constructors ?? []) {
      runtime.registerNative(fullName, "<init>", descriptor, (runtime_, _args) =>
        unsupported(runtime_, fullName, "<init>", descriptor),
      );
    }
    for (const [name, descriptor] of spec.methods ?? []) {
      runtime.registerNative(fullName, name, descriptor, (runtime_) =>
        unsupported(runtime_, fullName, name, descriptor),
      );
    }
    for (const [name, value] of spec.fields ?? []) {
      runtime.setStatic(runtime.staticKey(fullName, name, "I"), value);
    }
  }
}

export { M3G_UNSUPPORTED_MESSAGE };
