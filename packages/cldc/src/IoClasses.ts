import { type ClassFile } from "@gausszhou/j2me-jvm";
import { ABSTRACT, PUBLIC, coreClass, nativeMethod } from "./CoreClasses.ts";

const abstractMethod = (name: string, descriptor: string) => ({
  access: PUBLIC | ABSTRACT,
  name,
  descriptor,
  attributes: [],
  code: null,
});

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
      // 下面三个是 CLDC 里基于 read() 的默认实现，子类通常不覆盖。
      nativeMethod("read", "([B)I"),
      nativeMethod("read", "([BII)I"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("available", "()I"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("skip", "(J)J"),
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
      // 基于 write(int) 的默认实现。
      nativeMethod("write", "([B)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ], PUBLIC | ABSTRACT),

    coreClass("java/io/ByteArrayInputStream", "java/io/InputStream", [
      nativeMethod("<init>", "([B)V"),
      nativeMethod("<init>", "([BII)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([B)I"),
      nativeMethod("read", "([BII)I"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("available", "()I"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("close", "()V"),
    ]),

    coreClass("java/io/ByteArrayOutputStream", "java/io/OutputStream", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(I)V"),
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("toByteArray", "()[B"),
      nativeMethod("reset", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("close", "()V"),
    ]),

    coreClass("java/io/DataOutputStream", "java/io/OutputStream", [
      nativeMethod("<init>", "(Ljava/io/OutputStream;)V"),
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("writeBoolean", "(Z)V"),
      nativeMethod("writeByte", "(I)V"),
      nativeMethod("writeShort", "(I)V"),
      nativeMethod("writeChar", "(I)V"),
      nativeMethod("writeInt", "(I)V"),
      nativeMethod("writeFloat", "(F)V"),
      nativeMethod("writeDouble", "(D)V"),
      nativeMethod("writeChars", "(Ljava/lang/String;)V"),
      nativeMethod("writeLong", "(J)V"),
      nativeMethod("writeUTF", "(Ljava/lang/String;)V"),
      nativeMethod("size", "()I"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ], PUBLIC, [], ["java/io/DataOutput"]),

    coreClass("java/io/DataInputStream", "java/io/InputStream", [
      nativeMethod("<init>", "(Ljava/io/InputStream;)V"),
      nativeMethod("read", "()I"),
      nativeMethod("read", "([B)I"),
      nativeMethod("read", "([BII)I"),
      nativeMethod("readInt", "()I"),
      nativeMethod("readFloat", "()F"),
      nativeMethod("readDouble", "()D"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("readShort", "()S"),
      nativeMethod("readByte", "()B"),
      nativeMethod("readUnsignedByte", "()I"),
      nativeMethod("readUnsignedShort", "()I"),
      nativeMethod("readBoolean", "()Z"),
      nativeMethod("readUTF", "()Ljava/lang/String;"),
      nativeMethod("readUTF", "(Ljava/io/DataInput;)Ljava/lang/String;", true),
      nativeMethod("readLine", "()Ljava/lang/String;"),
      nativeMethod("readFully", "([B)V"),
      nativeMethod("readFully", "([BII)V"),
      nativeMethod("readLong", "()J"),
      nativeMethod("readChar", "()C"),
      nativeMethod("skipBytes", "(I)I"),
      nativeMethod("available", "()I"),
      nativeMethod("mark", "(I)V"),
      nativeMethod("reset", "()V"),
      nativeMethod("markSupported", "()Z"),
      nativeMethod("skip", "(J)J"),
      nativeMethod("close", "()V"),
    ], PUBLIC, [], ["java/io/DataInput"]),

    // CLDC 1.1 的 DataInput / DataOutput 接口：具体流已实现全部方法，
    // 这里补齐接口形状与继承关系，让按接口类型声明的 MIDlet 能链接与 checkcast。
    coreClass("java/io/DataInput", "java/lang/Object", [
      abstractMethod("readBoolean", "()Z"),
      abstractMethod("readByte", "()B"),
      abstractMethod("readChar", "()C"),
      abstractMethod("readDouble", "()D"),
      abstractMethod("readFloat", "()F"),
      abstractMethod("readFully", "([B)V"),
      abstractMethod("readFully", "([BII)V"),
      abstractMethod("readInt", "()I"),
      abstractMethod("readLine", "()Ljava/lang/String;"),
      abstractMethod("readLong", "()J"),
      abstractMethod("readShort", "()S"),
      abstractMethod("readUTF", "()Ljava/lang/String;"),
      abstractMethod("readUnsignedByte", "()I"),
      abstractMethod("readUnsignedShort", "()I"),
      abstractMethod("skipBytes", "(I)I"),
    ], PUBLIC | 0x0200 | ABSTRACT),
    coreClass("java/io/DataOutput", "java/lang/Object", [
      abstractMethod("write", "(I)V"),
      abstractMethod("write", "([B)V"),
      abstractMethod("write", "([BII)V"),
      abstractMethod("writeBoolean", "(Z)V"),
      abstractMethod("writeByte", "(I)V"),
      abstractMethod("writeChar", "(I)V"),
      abstractMethod("writeChars", "(Ljava/lang/String;)V"),
      abstractMethod("writeDouble", "(D)V"),
      abstractMethod("writeFloat", "(F)V"),
      abstractMethod("writeInt", "(I)V"),
      abstractMethod("writeLong", "(J)V"),
      abstractMethod("writeShort", "(I)V"),
      abstractMethod("writeUTF", "(Ljava/lang/String;)V"),
    ], PUBLIC | 0x0200 | ABSTRACT),

    coreClass("java/io/InterruptedIOException", "java/io/IOException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),

    coreClass("java/io/IOException", "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),

    // 读到流末尾时抛它。之前在 IoNatives 里已经 throwJava 了却没定义这个类，
    // 结果抛出来的是宿主错误，MIDlet 的 catch (IOException) 接不住。
    // writeUTF 超长、readUTF 遇到畸形字节时抛它
    coreClass("java/io/UTFDataFormatException", "java/io/IOException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),

    coreClass("java/io/EOFException", "java/io/IOException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),

    // CLDC 1.1：String(byte[], String) / getBytes(String) 遇到不支持的编码名时抛这个
    coreClass("java/io/UnsupportedEncodingException", "java/io/IOException", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  ];
}
