import type { ClassFile, MethodInfo } from "@gausszhou/j2me-jvm";

/**
 * CLDC 1.1 的 `java.lang.ref`：`Reference` 与 `WeakReference`。
 *
 * 这两个类是 CLDC **1.1 相对 1.0 的增补**（JSR-139）。不少游戏拿它做图片缓存：
 * 内存紧张时让缓存自己失效，而不是自己算引用计数。
 *
 * 我们的宿主对象是句柄表，没有可供 JS 弱引用挂接的宿主对象，因此实现是
 * 「强引用 + 显式 clear」：`get()` 一直返回 referent，直到 `clear()` 被调用。
 * 规范允许实现在任意时刻清除弱引用，所以「不主动清除」是合法实现；
 * 代价是不具备自动回收能力，这点记在 `SPEC-cldc11.md` 的实现相关条目里。
 */
const PUBLIC = 0x0001;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

function method(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    // 必须带 ACC_NATIVE：没有字节码、又不标 native 的方法会被当成空实现。
    access: PUBLIC | NATIVE | (isStatic ? 0x0008 : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: PUBLIC | ABSTRACT, name, descriptor, attributes: [], code: null };
}

function classDef(name: string, superName: string, methods: MethodInfo[]): ClassFile {
  return {
    name,
    superName,
    interfaces: [],
    access: PUBLIC,
    fields: [],
    methods,
    attributes: [],
    constantPool: [],
  } as unknown as ClassFile;
}

export const REFERENCE = "java/lang/ref/Reference";
export const WEAK_REFERENCE = "java/lang/ref/WeakReference";

export function createRefClasses(): ClassFile[] {
  return [
    classDef(REFERENCE, "java/lang/Object", [
      method("<init>", "(Ljava/lang/Object;)V"),
      abstractMethod("get", "()Ljava/lang/Object;"),
      abstractMethod("clear", "()V"),
    ]),
    classDef(WEAK_REFERENCE, REFERENCE, [
      method("<init>", "(Ljava/lang/Object;)V"),
      method("get", "()Ljava/lang/Object;"),
      method("clear", "()V"),
    ]),
  ];
}
