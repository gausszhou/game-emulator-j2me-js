import { ClassFile, ConstantPool, type MethodInfo } from "../ClassFile.ts";

/**
 * 核心类库的「原生类」：J2ME 不把 java.lang 打进 JAR，由实现提供。
 *
 * M1.4 从最小集合起步：Object / System / Math。类本体只有方法签名，
 * 方法体标记 `native`（ACC_NATIVE），由 `CoreNatives` 注册的 TS 函数实现。
 * 这些类不进入 `Runtime.classCount`，也不会与套件里的同名类冲突。
 */
export const NATIVE = 0x0100;
export const PUBLIC = 0x0001;
export const STATIC = 0x0008;
export const ABSTRACT = 0x0400;

export function nativeMethod(
  name: string,
  descriptor: string,
  isStatic = false,
  access = PUBLIC,
): MethodInfo {
  return {
    access: access | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

export function coreClass(
  name: string,
  superName: string | null,
  methods: MethodInfo[],
  accessFlags = PUBLIC,
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags,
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
      nativeMethod("getClass", "()Ljava/lang/Class;", false),
    ]),
    coreClass("java/lang/System", "java/lang/Object", [
      nativeMethod(
        "arraycopy",
        "(Ljava/lang/Object;ILjava/lang/Object;II)V",
        true,
      ),
      nativeMethod("currentTimeMillis", "()J", true),
      nativeMethod("gc", "()V", true),
    ]),
    coreClass("java/lang/Math", "java/lang/Object", [
      nativeMethod("abs", "(I)I", true),
      nativeMethod("max", "(II)I", true),
      nativeMethod("min", "(II)I", true),
    ]),
    coreClass("java/lang/String", "java/lang/Object", [
      nativeMethod("<init>", "()V", false),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false),
      nativeMethod("length", "()I", false),
      nativeMethod("charAt", "(I)C", false),
      nativeMethod("equals", "(Ljava/lang/Object;)Z", false),
      nativeMethod("hashCode", "()I", false),
      nativeMethod("toString", "()Ljava/lang/String;", false),
      nativeMethod("indexOf", "(I)I", false),
      nativeMethod("indexOf", "(Ljava/lang/String;)I", false),
      nativeMethod("substring", "(I)Ljava/lang/String;", false),
      nativeMethod("substring", "(II)Ljava/lang/String;", false),
      nativeMethod("concat", "(Ljava/lang/String;)Ljava/lang/String;", false),
      nativeMethod("compareTo", "(Ljava/lang/String;)I", false),
      nativeMethod("trim", "()Ljava/lang/String;", false),
      nativeMethod("startsWith", "(Ljava/lang/String;)Z", false),
      nativeMethod("endsWith", "(Ljava/lang/String;)Z", false),
      nativeMethod("valueOf", "(I)Ljava/lang/String;", true),
      nativeMethod("getBytes", "()[B"),
      nativeMethod("getBytes", "(Ljava/lang/String;)[B"),
    ]),
    coreClass("java/lang/StringBuffer", "java/lang/Object", [
      nativeMethod("<init>", "()V", false),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false),
      nativeMethod("append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(I)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(C)Ljava/lang/StringBuffer;", false),
      nativeMethod("toString", "()Ljava/lang/String;", false),
      nativeMethod("length", "()I", false),
    ]),
    coreClass("java/lang/Runtime", "java/lang/Object", [
      nativeMethod("getRuntime", "()Ljava/lang/Runtime;", true),
      nativeMethod("gc", "()V"),
      nativeMethod("freeMemory", "()J"),
      nativeMethod("totalMemory", "()J"),
      nativeMethod("maxMemory", "()J"),
    ]),
    coreClass("java/lang/Class", "java/lang/Object", [
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("getResourceAsStream", "(Ljava/lang/String;)Ljava/io/InputStream;"),
    ]),
    coreClass("java/lang/Integer", "java/lang/Object", [
      nativeMethod("parseInt", "(Ljava/lang/String;)I", true),
      nativeMethod("parseInt", "(Ljava/lang/String;I)I", true),
      nativeMethod("toString", "(I)Ljava/lang/String;", true),
    ]),
  ];
}
