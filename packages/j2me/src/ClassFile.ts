/**
 * 一个 class 文件的载体。
 *
 * M0 只保存二进制名与原始字节；常量池、字段、方法与 `Code` 属性的解析在 M1.2 落地。
 * 名字用 JVM 内部名（`engine/GameMIDlet` 或默认包的 `a`），由调用方保证一致。
 */
export class ClassFile {
  readonly name: string;
  readonly bytes: Uint8Array;

  constructor(name: string, bytes: Uint8Array) {
    this.name = name;
    this.bytes = bytes;
  }

  get size(): number {
    return this.bytes.byteLength;
  }
}
