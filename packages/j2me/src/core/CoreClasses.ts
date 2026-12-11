import { ClassFile, ConstantPool, type MethodInfo } from "../ClassFile.ts";

/**
 * 核心类库的「原生类」：J2ME 不把 java.lang 打进 JAR，由实现提供。
 *
 * M1.4 从最小集合起步：Object / System / Math。类本体只有方法签名，
 * 方法体标记 `native`（ACC_NATIVE），由 `CoreNatives` 注册的 TS 函数实现。
 * 这些类不进入 `Runtime.classCount`，也不会与套件里的同名类冲突。
 */
export const NATIVE = 0x0100;
const PUBLIC = 0x0001;
const STATIC = 0x0008;

function nativeMethod(
  name: string,
  descriptor: string,
  isStatic: boolean,
): MethodInfo {
  return {
    access: PUBLIC | (isStatic ? STATIC : 0) | NATIVE,
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function coreClass(
  name: string,
  superName: string | null,
  methods: MethodInfo[],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: [],
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

export function createCoreClasses(): ClassFile[] {
  return [
    coreClass("java/lang/Object", null, [
      nativeMethod("<init>", "()V", false),
      nativeMethod("hashCode", "()I", false),
      nativeMethod("equals", "(Ljava/lang/Object;)Z", false),
    ]),
    coreClass("java/lang/System", "java/lang/Object", [
      nativeMethod(
        "arraycopy",
        "(Ljava/lang/Object;ILjava/lang/Object;II)V",
        true,
      ),
    ]),
    coreClass("java/lang/Math", "java/lang/Object", [
      nativeMethod("abs", "(I)I", true),
      nativeMethod("max", "(II)I", true),
      nativeMethod("min", "(II)I", true),
    ]),
  ];
}
