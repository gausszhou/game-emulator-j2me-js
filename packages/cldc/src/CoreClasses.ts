import { ClassFile, ConstantPool, type FieldInfo, type MethodInfo } from "@gausszhou/j2me-jvm";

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

const CONSTANT = PUBLIC | 0x0008 | 0x0010;

/** 公开静态常量字段（public static final）。 */
export function constantField(name: string, descriptor: string): FieldInfo {
  return { access: CONSTANT, name, descriptor, attributes: [] };
}

export function coreClass(
  name: string,
  superName: string | null,
  methods: MethodInfo[],
  accessFlags = PUBLIC,
  fields: readonly FieldInfo[] = [],
  interfaces: readonly string[] = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags,
    superName,
    interfaces: [...interfaces],
    fields: [...fields],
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
      nativeMethod("toString", "()Ljava/lang/String;", false),
      // 线程同步方法：模拟器为协作式单线程模型，wait/notify 作为可调用原生实现，
      // 避免依赖它们的 MIDlet（例如测试/基准程序）因缺方法失败。
      nativeMethod("notify", "()V", false),
      nativeMethod("notifyAll", "()V", false),
      nativeMethod("wait", "()V", false),
      nativeMethod("wait", "(J)V", false),
      nativeMethod("wait", "(JI)V", false),
    ]),
    coreClass("java/lang/System", "java/lang/Object", [
      nativeMethod(
        "arraycopy",
        "(Ljava/lang/Object;ILjava/lang/Object;II)V",
        true,
      ),
      nativeMethod("currentTimeMillis", "()J", true),
      nativeMethod("identityHashCode", "(Ljava/lang/Object;)I", true),
      nativeMethod("exit", "(I)V", true),
      nativeMethod("gc", "()V", true),
      nativeMethod("getProperty", "(Ljava/lang/String;)Ljava/lang/String;", true),
    ], 0x0001, [
      { access: 0x0009, name: "out", descriptor: "Ljava/io/PrintStream;", attributes: [] },
      // CLDC 1.1 同时提供 System.err；不少游戏把调试日志写到 stderr。
      { access: 0x0009, name: "err", descriptor: "Ljava/io/PrintStream;", attributes: [] },
    ]),
    coreClass("java/lang/Math", "java/lang/Object", [
      nativeMethod("abs", "(I)I", true),
      nativeMethod("abs", "(J)J", true),
      nativeMethod("abs", "(F)F", true),
      nativeMethod("abs", "(D)D", true),
      nativeMethod("max", "(II)I", true),
      nativeMethod("max", "(JJ)J", true),
      nativeMethod("max", "(FF)F", true),
      nativeMethod("max", "(DD)D", true),
      nativeMethod("min", "(II)I", true),
      nativeMethod("min", "(JJ)J", true),
      nativeMethod("min", "(FF)F", true),
      nativeMethod("min", "(DD)D", true),
      nativeMethod("sqrt", "(D)D", true),
      nativeMethod("ceil", "(D)D", true),
      nativeMethod("floor", "(D)D", true),
      nativeMethod("round", "(F)I", true),
      nativeMethod("round", "(D)J", true),
      nativeMethod("sin", "(D)D", true),
      nativeMethod("cos", "(D)D", true),
      nativeMethod("tan", "(D)D", true),
      nativeMethod("asin", "(D)D", true),
      nativeMethod("acos", "(D)D", true),
      nativeMethod("atan", "(D)D", true),
      nativeMethod("atan2", "(DD)D", true),
      nativeMethod("toRadians", "(D)D", true),
      nativeMethod("toDegrees", "(D)D", true),
      nativeMethod("random", "()D", true),
    ], PUBLIC, [
      constantField("E", "D"),
      constantField("PI", "D"),
    ]),
    coreClass("java/lang/String", "java/lang/Object", [
      nativeMethod("<init>", "()V", false),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false),
      nativeMethod("<init>", "(Ljava/lang/StringBuffer;)V", false),
      nativeMethod("<init>", "([B)V", false),
      nativeMethod("<init>", "([BII)V", false),
      nativeMethod("<init>", "([BLjava/lang/String;)V", false),
      nativeMethod("<init>", "([BIILjava/lang/String;)V", false),
      nativeMethod("<init>", "([C)V", false),
      nativeMethod("<init>", "([CII)V", false),
      nativeMethod("length", "()I", false),
      nativeMethod("charAt", "(I)C", false),
      nativeMethod("equals", "(Ljava/lang/Object;)Z", false),
      nativeMethod("equalsIgnoreCase", "(Ljava/lang/String;)Z", false),
      nativeMethod("regionMatches", "(ILjava/lang/String;II)Z", false),
      nativeMethod("regionMatches", "(ZILjava/lang/String;II)Z", false),
      nativeMethod("hashCode", "()I", false),
      nativeMethod("toString", "()Ljava/lang/String;", false),
      nativeMethod("intern", "()Ljava/lang/String;", false),
      nativeMethod("indexOf", "(I)I", false),
      nativeMethod("indexOf", "(II)I", false),
      nativeMethod("indexOf", "(Ljava/lang/String;)I", false),
      nativeMethod("indexOf", "(Ljava/lang/String;I)I", false),
      nativeMethod("lastIndexOf", "(I)I", false),
      nativeMethod("lastIndexOf", "(II)I", false),
      nativeMethod("lastIndexOf", "(Ljava/lang/String;)I", false),
      nativeMethod("lastIndexOf", "(Ljava/lang/String;I)I", false),
      nativeMethod("substring", "(I)Ljava/lang/String;", false),
      nativeMethod("substring", "(II)Ljava/lang/String;", false),
      nativeMethod("concat", "(Ljava/lang/String;)Ljava/lang/String;", false),
      nativeMethod("replace", "(CC)Ljava/lang/String;", false),
      nativeMethod("compareTo", "(Ljava/lang/String;)I", false),
      nativeMethod("trim", "()Ljava/lang/String;", false),
      nativeMethod("toLowerCase", "()Ljava/lang/String;", false),
      nativeMethod("toUpperCase", "()Ljava/lang/String;", false),
      nativeMethod("toCharArray", "()[C", false),
      nativeMethod("getChars", "(II[CI)V", false),
      nativeMethod("startsWith", "(Ljava/lang/String;)Z", false),
      nativeMethod("startsWith", "(Ljava/lang/String;I)Z", false),
      nativeMethod("endsWith", "(Ljava/lang/String;)Z", false),
      nativeMethod("valueOf", "(I)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(J)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(C)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(Z)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(F)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(D)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(Ljava/lang/Object;)Ljava/lang/String;", true),
      nativeMethod("valueOf", "([C)Ljava/lang/String;", true),
      nativeMethod("valueOf", "([CII)Ljava/lang/String;", true),
      nativeMethod("getBytes", "()[B"),
      nativeMethod("getBytes", "(Ljava/lang/String;)[B"),
    ]),
    coreClass("java/lang/StringBuffer", "java/lang/Object", [
      nativeMethod("<init>", "()V", false),
      nativeMethod("<init>", "(I)V", false),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false),
      nativeMethod("getChars", "(II[CI)V", false),
      nativeMethod("append", "(Ljava/lang/String;)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(I)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(C)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(J)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(F)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(D)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(Z)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "(Ljava/lang/Object;)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "([C)Ljava/lang/StringBuffer;", false),
      nativeMethod("append", "([CII)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(ILjava/lang/String;)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(IC)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(ILjava/lang/Object;)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(I[C)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(I[CII)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(IZ)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(II)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(IJ)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(IF)Ljava/lang/StringBuffer;", false),
      nativeMethod("insert", "(ID)Ljava/lang/StringBuffer;", false),
      nativeMethod("deleteCharAt", "(I)Ljava/lang/StringBuffer;", false),
      nativeMethod("delete", "(II)Ljava/lang/StringBuffer;", false),
      nativeMethod("reverse", "()Ljava/lang/StringBuffer;", false),
      nativeMethod("charAt", "(I)C", false),
      nativeMethod("setCharAt", "(IC)V", false),
      nativeMethod("setLength", "(I)V", false),
      nativeMethod("capacity", "()I", false),
      nativeMethod("ensureCapacity", "(I)V", false),
      nativeMethod("toString", "()Ljava/lang/String;", false),
      nativeMethod("length", "()I", false),
    ]),
    coreClass("java/lang/StringBuilder", "java/lang/Object", [
      nativeMethod("<init>", "()V", false),
      nativeMethod("append", "(Ljava/lang/String;)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(I)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(C)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(J)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(F)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(D)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(Z)Ljava/lang/StringBuilder;", false),
      nativeMethod("append", "(Ljava/lang/Object;)Ljava/lang/StringBuilder;", false),
      nativeMethod("toString", "()Ljava/lang/String;", false),
      nativeMethod("length", "()I", false),
    ]),
    coreClass("java/lang/Runtime", "java/lang/Object", [
      nativeMethod("getRuntime", "()Ljava/lang/Runtime;", true),
      nativeMethod("gc", "()V"),
      nativeMethod("freeMemory", "()J"),
      nativeMethod("totalMemory", "()J"),
      nativeMethod("maxMemory", "()J"),
      nativeMethod("exit", "(I)V"),
    ]),
    coreClass("java/lang/Class", "java/lang/Object", [
      nativeMethod("getName", "()Ljava/lang/String;"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("getResourceAsStream", "(Ljava/lang/String;)Ljava/io/InputStream;"),
      nativeMethod("forName", "(Ljava/lang/String;)Ljava/lang/Class;", true),
      nativeMethod("newInstance", "()Ljava/lang/Object;"),
      nativeMethod("isArray", "()Z"),
      nativeMethod("isInterface", "()Z"),
      nativeMethod("isInstance", "(Ljava/lang/Object;)Z"),
      nativeMethod("isAssignableFrom", "(Ljava/lang/Class;)Z"),
    ]),
  ];
}
