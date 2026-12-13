import { type ClassFile } from "../ClassFile.ts";
import { ABSTRACT, PUBLIC, coreClass, nativeMethod } from "./CoreClasses.ts";

/** `java.util` 的最小集合（M1.4）：Vector / Stack / Random。 */
export function createUtilClasses(): ClassFile[] {
  return [
    coreClass("java/util/TimerTask", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("run", "()V"),
    ], ABSTRACT),
    coreClass("java/util/Timer", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("schedule", "(Ljava/util/TimerTask;J)V"),
      nativeMethod("schedule", "(Ljava/util/TimerTask;JJ)V"),
      nativeMethod("cancel", "()V"),
    ]),
    coreClass("java/util/Vector", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(I)V"),
      nativeMethod("addElement", "(Ljava/lang/Object;)V"),
      nativeMethod("elementAt", "(I)Ljava/lang/Object;"),
      nativeMethod("setElementAt", "(Ljava/lang/Object;I)V"),
      nativeMethod("insertElementAt", "(Ljava/lang/Object;I)V"),
      nativeMethod("removeElementAt", "(I)V"),
      nativeMethod("removeElement", "(Ljava/lang/Object;)Z"),
      nativeMethod("removeAllElements", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("isEmpty", "()Z"),
      nativeMethod("contains", "(Ljava/lang/Object;)Z"),
      nativeMethod("indexOf", "(Ljava/lang/Object;)I"),
    ]),
    coreClass("java/util/Stack", "java/util/Vector", [
      nativeMethod("<init>", "()V"),
      nativeMethod("push", "(Ljava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("pop", "()Ljava/lang/Object;"),
      nativeMethod("peek", "()Ljava/lang/Object;"),
      nativeMethod("empty", "()Z"),
      nativeMethod("search", "(Ljava/lang/Object;)I"),
    ]),
    coreClass("java/util/Enumeration", "java/lang/Object", [
      nativeMethod("hasMoreElements", "()Z"),
      nativeMethod("nextElement", "()Ljava/lang/Object;"),
    ], PUBLIC | ABSTRACT),
    coreClass("java/util/Hashtable", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(I)V"),
      nativeMethod("put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("get", "(Ljava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("remove", "(Ljava/lang/Object;)Ljava/lang/Object;"),
      nativeMethod("containsKey", "(Ljava/lang/Object;)Z"),
      nativeMethod("contains", "(Ljava/lang/Object;)Z"),
      nativeMethod("size", "()I"),
      nativeMethod("isEmpty", "()Z"),
      nativeMethod("clear", "()V"),
      nativeMethod("keys", "()Ljava/util/Enumeration;"),
      nativeMethod("elements", "()Ljava/util/Enumeration;"),
    ]),
    coreClass("java/util/Date", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(J)V"),
      nativeMethod("getTime", "()J"),
      nativeMethod("setTime", "(J)V"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("toString", "()Ljava/lang/String;"),
    ]),
    coreClass("java/util/TimeZone", "java/lang/Object", [
      nativeMethod("getDefault", "()Ljava/util/TimeZone;", true),
      nativeMethod("getTimeZone", "(Ljava/lang/String;)Ljava/util/TimeZone;", true),
      nativeMethod("getID", "()Ljava/lang/String;"),
      nativeMethod("getOffset", "(IIIIII)I"),
      nativeMethod("getRawOffset", "()I"),
      nativeMethod("setRawOffset", "(I)V"),
    ]),
    coreClass("java/util/Calendar", "java/lang/Object", [
      nativeMethod("getInstance", "()Ljava/util/Calendar;", true),
      nativeMethod("getInstance", "(Ljava/util/TimeZone;)Ljava/util/Calendar;", true),
      nativeMethod("get", "(I)I"),
      nativeMethod("set", "(II)V"),
      nativeMethod("add", "(II)V"),
      nativeMethod("getTime", "()Ljava/util/Date;"),
      nativeMethod("setTime", "(Ljava/util/Date;)V"),
      nativeMethod("getTimeZone", "()Ljava/util/TimeZone;"),
      nativeMethod("setTimeZone", "(Ljava/util/TimeZone;)V"),
    ]),
    coreClass("java/util/Random", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(J)V"),
      nativeMethod("nextInt", "()I"),
      nativeMethod("nextInt", "(I)I"),
      nativeMethod("setSeed", "(J)V"),
    ]),
  ];
}
