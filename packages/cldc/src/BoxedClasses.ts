import { type ClassFile, type FieldInfo } from "@gausszhou/j2me-jvm";
import { coreClass, nativeMethod } from "./CoreClasses.ts";

const VALUE: FieldInfo = { access: 0x0002, name: "__value", descriptor: "I", attributes: [] };
const HIGH: FieldInfo = { access: 0x0002, name: "__valueHi", descriptor: "I", attributes: [] };

/** 装箱类（M2）：Boolean / Character / Byte / Short / Long / Integer。 */
export function createBoxedClasses(): ClassFile[] {
  return [
    coreClass("java/lang/Boolean", "java/lang/Object", [
      nativeMethod("<init>", "(Z)V"),
      nativeMethod("booleanValue", "()Z"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("valueOf", "(Z)Ljava/lang/Boolean;", true),
      nativeMethod("parseBoolean", "(Ljava/lang/String;)Z", true),
      nativeMethod("toString", "(Z)Ljava/lang/String;", true),
      nativeMethod("toString", "()Ljava/lang/String;"),
    ], 0x0001, [VALUE]),
    coreClass("java/lang/Character", "java/lang/Object", [
      nativeMethod("<init>", "(C)V"),
      nativeMethod("charValue", "()C"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("isDigit", "(C)Z", true),
      nativeMethod("isLetter", "(C)Z", true),
      nativeMethod("isUpperCase", "(C)Z", true),
      nativeMethod("isLowerCase", "(C)Z", true),
      nativeMethod("toUpperCase", "(C)C", true),
      nativeMethod("toLowerCase", "(C)C", true),
      nativeMethod("digit", "(CI)I", true),
      nativeMethod("toString", "(C)Ljava/lang/String;", true),
    ], 0x0001, [VALUE]),
    coreClass("java/lang/Byte", "java/lang/Object", [
      nativeMethod("<init>", "(B)V"),
      nativeMethod("byteValue", "()B"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("parseByte", "(Ljava/lang/String;)B", true),
      nativeMethod("toString", "(B)Ljava/lang/String;", true),
    ], 0x0001, [VALUE]),
    coreClass("java/lang/Short", "java/lang/Object", [
      nativeMethod("<init>", "(S)V"),
      nativeMethod("shortValue", "()S"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("parseShort", "(Ljava/lang/String;)S", true),
      nativeMethod("toString", "(S)Ljava/lang/String;", true),
    ], 0x0001, [VALUE]),
    coreClass("java/lang/Long", "java/lang/Object", [
      nativeMethod("<init>", "(J)V"),
      nativeMethod("longValue", "()J"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("intValue", "()I"),
      nativeMethod("parseLong", "(Ljava/lang/String;)J", true),
      nativeMethod("parseLong", "(Ljava/lang/String;I)J", true),
      nativeMethod("toString", "(J)Ljava/lang/String;", true),
      nativeMethod("toString", "(JI)Ljava/lang/String;", true),
      nativeMethod("toHexString", "(J)Ljava/lang/String;", true),
      nativeMethod("toOctalString", "(J)Ljava/lang/String;", true),
      nativeMethod("toBinaryString", "(J)Ljava/lang/String;", true),
      nativeMethod("valueOf", "(J)Ljava/lang/Long;", true),
    ], 0x0001, [VALUE, HIGH]),
    coreClass("java/lang/Integer", "java/lang/Object", [
      nativeMethod("<init>", "(I)V"),
      nativeMethod("intValue", "()I"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("valueOf", "(I)Ljava/lang/Integer;", true),
      nativeMethod("parseInt", "(Ljava/lang/String;)I", true),
      nativeMethod("parseInt", "(Ljava/lang/String;I)I", true),
      nativeMethod("toString", "(I)Ljava/lang/String;", true),
      nativeMethod("toString", "(II)Ljava/lang/String;", true),
      nativeMethod("toHexString", "(I)Ljava/lang/String;", true),
      nativeMethod("toOctalString", "(I)Ljava/lang/String;", true),
      nativeMethod("toBinaryString", "(I)Ljava/lang/String;", true),
      nativeMethod("toString", "()Ljava/lang/String;"),
    ], 0x0001, [VALUE]),
  ];
}
