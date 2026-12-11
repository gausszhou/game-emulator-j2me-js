/**
 * 原始 DEFLATE（RFC 1951）解压。
 *
 * 不依赖 `DecompressionStream`：核心要保持同步、可无头运行，也不受宿主能力差异影响。
 * 算法按 puff 的思路实现：逐位读取、规范 Huffman 解码、LZ77 回填。
 * `expectedSize` 只用于预留缓冲，不作为正确性依据（调用方自己校验长度）。
 */
export class InflateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InflateError";
  }
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5,
  5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10,
  11, 11, 12, 12, 13, 13,
];

/** 动态块里码长码表的传输顺序（RFC 1951 §3.2.7）。 */
const CODE_LENGTH_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

interface Huffman {
  /** counts[len]：码长为 len 的符号个数。 */
  readonly counts: Uint16Array;
  /** 按码长排序后的符号表。 */
  readonly symbols: Uint16Array;
}

class BitReader {
  private readonly data: Uint8Array;
  private position = 0;
  private bitBuffer = 0;
  private bitCount = 0;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  /** 读 n 位（LSB 在前），n ≤ 16。 */
  bits(n: number): number {
    while (this.bitCount < n) {
      if (this.position >= this.data.length) {
        throw new InflateError("deflate 数据提前结束");
      }
      this.bitBuffer |= this.data[this.position] << this.bitCount;
      this.position += 1;
      this.bitCount += 8;
    }
    const value = this.bitBuffer & ((1 << n) - 1);
    this.bitBuffer >>>= n;
    this.bitCount -= n;
    return value;
  }

  /** 丢弃当前字节里剩余的位（stored 块要求字节对齐）。 */
  alignToByte(): void {
    this.bitBuffer = 0;
    this.bitCount = 0;
  }

  /** 在字节对齐状态下直接读一段（返回视图）。 */
  alignedBytes(count: number): Uint8Array {
    if (this.bitCount !== 0) {
      throw new InflateError("内部错误：读取前未对齐");
    }
    if (this.position + count > this.data.length) {
      throw new InflateError("deflate 数据提前结束");
    }
    const start = this.position;
    this.position += count;
    return this.data.subarray(start, start + count);
  }
}

class OutputBuffer {
  private buffer: Uint8Array;
  private length = 0;

  constructor(initialCapacity: number) {
    this.buffer = new Uint8Array(Math.max(256, initialCapacity));
  }

  get size(): number {
    return this.length;
  }

  private ensure(extra: number): void {
    const required = this.length + extra;
    if (required <= this.buffer.length) return;
    let capacity = this.buffer.length * 2;
    while (capacity < required) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  write(byte: number): void {
    this.ensure(1);
    this.buffer[this.length++] = byte;
  }

  writeBytes(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
  }

  /** LZ77 回填：距离可能小于长度（重叠拷贝）。 */
  copy(distance: number, count: number): void {
    if (distance <= 0 || distance > this.length) {
      throw new InflateError(`非法回溯距离：${distance}（已输出 ${this.length}）`);
    }
    this.ensure(count);
    let source = this.length - distance;
    for (let i = 0; i < count; i += 1) {
      this.buffer[this.length++] = this.buffer[source++];
    }
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

function buildHuffman(lengths: Uint8Array): Huffman {
  const counts = new Uint16Array(16);
  for (const length of lengths) {
    if (length > 15) throw new InflateError(`Huffman 码长非法：${length}`);
    counts[length] += 1;
  }

  const symbolCount = lengths.length - counts[0];
  counts[0] = 0;

  const offsets = new Uint16Array(16);
  for (let length = 1; length < 16; length += 1) {
    offsets[length] = offsets[length - 1] + counts[length - 1];
  }

  const symbols = new Uint16Array(symbolCount);
  for (let symbol = 0; symbol < lengths.length; symbol += 1) {
    const length = lengths[symbol];
    if (length !== 0) {
      symbols[offsets[length]++] = symbol;
    }
  }

  return { counts, symbols };
}

function decodeSymbol(reader: BitReader, huffman: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;

  for (let length = 1; length <= 15; length += 1) {
    code |= reader.bits(1);
    const count = huffman.counts[length];
    if (code - first < count) {
      return huffman.symbols[index + (code - first)];
    }
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }

  throw new InflateError("无效的 Huffman 编码");
}

let fixedTrees: { literal: Huffman; distance: Huffman } | null = null;

function getFixedTrees(): { literal: Huffman; distance: Huffman } {
  if (fixedTrees) return fixedTrees;

  const literalLengths = new Uint8Array(288);
  literalLengths.fill(8, 0, 144);
  literalLengths.fill(9, 144, 256);
  literalLengths.fill(7, 256, 280);
  literalLengths.fill(8, 280, 288);

  const distanceLengths = new Uint8Array(32);
  distanceLengths.fill(5);

  fixedTrees = {
    literal: buildHuffman(literalLengths),
    distance: buildHuffman(distanceLengths),
  };
  return fixedTrees;
}

function readStoredBlock(reader: BitReader, out: OutputBuffer): void {
  reader.alignToByte();
  const length = reader.bits(16);
  const inverse = reader.bits(16);
  if ((length ^ 0xffff) !== inverse) {
    throw new InflateError("stored 块的 LEN / NLEN 不匹配");
  }
  out.writeBytes(reader.alignedBytes(length));
}

function readDynamicTrees(reader: BitReader): {
  literal: Huffman;
  distance: Huffman;
} {
  const literalCount = reader.bits(5) + 257;
  const distanceCount = reader.bits(5) + 1;
  const codeLengthCount = reader.bits(4) + 4;

  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < codeLengthCount; i += 1) {
    codeLengths[CODE_LENGTH_ORDER[i]] = reader.bits(3);
  }
  const codeLengthTree = buildHuffman(codeLengths);

  const total = literalCount + distanceCount;
  const lengths = new Uint8Array(total);
  let index = 0;

  while (index < total) {
    const symbol = decodeSymbol(reader, codeLengthTree);
    if (symbol < 16) {
      lengths[index++] = symbol;
    } else if (symbol === 16) {
      if (index === 0) throw new InflateError("码长重复缺少前值");
      const previous = lengths[index - 1];
      const repeat = 3 + reader.bits(2);
      if (index + repeat > total) throw new InflateError("码长重复越界");
      lengths.fill(previous, index, index + repeat);
      index += repeat;
    } else if (symbol === 17) {
      const repeat = 3 + reader.bits(3);
      if (index + repeat > total) throw new InflateError("零码长重复越界");
      lengths.fill(0, index, index + repeat);
      index += repeat;
    } else if (symbol === 18) {
      const repeat = 11 + reader.bits(7);
      if (index + repeat > total) throw new InflateError("零码长重复越界");
      lengths.fill(0, index, index + repeat);
      index += repeat;
    } else {
      throw new InflateError(`非法码长符号：${symbol}`);
    }
  }

  if (lengths[256] === 0) {
    throw new InflateError("动态块缺少块结束符（256）");
  }

  return {
    literal: buildHuffman(lengths.subarray(0, literalCount)),
    distance: buildHuffman(lengths.subarray(literalCount)),
  };
}

function readCompressedBlock(
  reader: BitReader,
  out: OutputBuffer,
  literal: Huffman,
  distance: Huffman,
): void {
  for (;;) {
    const symbol = decodeSymbol(reader, literal);

    if (symbol < 256) {
      out.write(symbol);
      continue;
    }
    if (symbol === 256) return;

    if (symbol > 285) throw new InflateError(`非法长度符号：${symbol}`);
    const lengthIndex = symbol - 257;
    const length = LENGTH_BASE[lengthIndex] + reader.bits(LENGTH_EXTRA[lengthIndex]);

    const distanceSymbol = decodeSymbol(reader, distance);
    if (distanceSymbol > 29) {
      throw new InflateError(`非法距离符号：${distanceSymbol}`);
    }
    const matchDistance =
      DIST_BASE[distanceSymbol] + reader.bits(DIST_EXTRA[distanceSymbol]);

    out.copy(matchDistance, length);
  }
}

export function inflateRaw(
  input: Uint8Array,
  expectedSize?: number,
): Uint8Array {
  const reader = new BitReader(input);
  const out = new OutputBuffer(expectedSize ?? Math.max(1024, input.length * 4));

  let lastBlock = 0;
  while (lastBlock === 0) {
    lastBlock = reader.bits(1);
    const type = reader.bits(2);

    switch (type) {
      case 0:
        readStoredBlock(reader, out);
        break;
      case 1: {
        const trees = getFixedTrees();
        readCompressedBlock(reader, out, trees.literal, trees.distance);
        break;
      }
      case 2: {
        const trees = readDynamicTrees(reader);
        readCompressedBlock(reader, out, trees.literal, trees.distance);
        break;
      }
      default:
        throw new InflateError(`不支持的 deflate 块类型：${type}`);
    }
  }

  return out.finish();
}
