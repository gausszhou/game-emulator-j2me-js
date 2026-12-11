import { type ClassFile } from "../ClassFile.ts";
import { ABSTRACT, PUBLIC, coreClass, nativeMethod } from "./CoreClasses.ts";

/** `java.io` 的最小集合（M1.4）：字节数组流 + 数据流。 */
export function createIoClasses(): ClassFile[] {
  return [
    coreClass("java/io/InputStream", "java/lang/Object", [
      nativeMethod("<init>", "()V", false, PUBLIC),
      {
        access: PUBLIC | ABSTRACT,
        name: "read",
        descriptor: "()I",
        attributes: [],
        code: null,
      },
      nativeMethod("close", "()V"),
    ], PUBLIC | ABSTRACT),

    coreClass("java/io/OutputStream", "java/lang/Object", [
      nativeMethod("<init>", "()V", false, PUBLIC),
      {
        access: PUBLIC | ABSTRACT,
        name: "write",
        descriptor: "(I)V",
        attributes: [],
        code: null,
      },
      nativeMethod("close", "()V"),
    ], PUBLIC | ABSTRACT),

    coreClass("java/io/ByteArrayInputStream", "java/io/InputStream", [
      nativeMethod("<init>", "([B)V"),
      nativeMethod("<init>", "([BII)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([BII)I"),
      nativeMethod("available", "()I"),
      nativeMethod("close", "()V"),
    ]),

    coreClass("java/io/DataInputStream", "java/io/InputStream", [
      nativeMethod("<init>", "(Ljava/io/InputStream;)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([B)I"),
      nativeMethod("read", "([BII)I"),
      nativeMethod("readInt", "()I"),
      nativeMethod("readShort", "()S"),
      nativeMethod("readByte", "()B"),
      nativeMethod("readUnsignedByte", "()I"),
      nativeMethod("readBoolean", "()Z"),
      nativeMethod("readUTF", "()Ljava/lang/String;"),
      nativeMethod("readFully", "([B)V"),
      nativeMethod("skipBytes", "(I)I"),
      nativeMethod("available", "()I"),
      nativeMethod("close", "()V"),
    ]),

    coreClass("java/io/IOException", "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  ];
}
