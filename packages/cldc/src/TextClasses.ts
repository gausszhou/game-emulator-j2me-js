import type { ClassFile } from "@gausszhou/j2me-jvm";
import { coreClass, nativeMethod } from "./CoreClasses.ts";

/** CLDC 1.1 的字符流：Reader / Writer / InputStreamReader / OutputStreamWriter。 */
export function createTextClasses(): ClassFile[] {
  return [
    coreClass("java/io/Reader", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/Object;)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([C)I"),
      nativeMethod("read", "([CII)I"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("ready", "()Z"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("close", "()V"),
    ]),
    coreClass("java/io/Writer", "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/Object;)V"),
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([C)V"),
      nativeMethod("write", "([CII)V"),
      nativeMethod("write", "(Ljava/lang/String;)V"),
      nativeMethod("write", "(Ljava/lang/String;II)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
    coreClass("java/io/InputStreamReader", "java/io/Reader", [
      nativeMethod("<init>", "(Ljava/io/InputStream;)V"),
      nativeMethod("<init>", "(Ljava/io/InputStream;Ljava/lang/String;)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([CII)I"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("ready", "()Z"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("close", "()V"),
    ]),
    coreClass("java/io/OutputStreamWriter", "java/io/Writer", [
      nativeMethod("<init>", "(Ljava/io/OutputStream;)V"),
      nativeMethod("<init>", "(Ljava/io/OutputStream;Ljava/lang/String;)V"),
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([C)V"),
      nativeMethod("write", "([CII)V"),
      nativeMethod("write", "(Ljava/lang/String;)V"),
      nativeMethod("write", "(Ljava/lang/String;II)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
  ];
}
