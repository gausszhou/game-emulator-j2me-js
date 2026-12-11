/**
 * JAR 容器（ZIP）。
 *
 * M0 只负责保存字节与基本尺寸；EOCD / 中央目录 / inflate 的解析在 M1.1 落地。
 * 构造时不解析内容，所以任何字节都能被装进来，解析失败推迟到真正使用时。
 */
export class Jar {
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get size(): number {
    return this.bytes.byteLength;
  }
}
