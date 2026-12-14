/** 读取大端序二进制字段的游标。class 文件与 ZIP 都是大端/小端混用，统一在这里做边界检查。 */
export class BinaryReader {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  seek(position: number): void {
    if (position < 0 || position > this.bytes.byteLength) {
      throw new RangeError(`越界 seek：${position} / ${this.bytes.byteLength}`);
    }
    this.offset = position;
  }

  skip(count: number): void {
    this.ensure(count);
    this.offset += count;
  }

  u1(): number {
    this.ensure(1);
    return this.bytes[this.offset++];
  }

  u2(): number {
    this.ensure(2);
    const value = this.view.getUint16(this.offset);
    this.offset += 2;
    return value;
  }

  u4(): number {
    this.ensure(4);
    const value = this.view.getUint32(this.offset);
    this.offset += 4;
    return value;
  }

  i4(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset);
    this.offset += 4;
    return value;
  }

  u8(): bigint {
    this.ensure(8);
    const value = this.view.getBigUint64(this.offset);
    this.offset += 8;
    return value;
  }

  /** 读一段字节（返回视图，不拷贝）。 */
  bytesOf(count: number): Uint8Array {
    this.ensure(count);
    const value = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    return value;
  }

  private ensure(count: number): void {
    if (this.offset + count > this.bytes.byteLength) {
      throw new RangeError(
        `二进制越界：需要 ${count} 字节，剩余 ${this.bytes.byteLength - this.offset}`,
      );
    }
  }
}
