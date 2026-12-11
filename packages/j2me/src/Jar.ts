import { crc32 } from "./util/crc32.ts";
import { inflateRaw } from "./util/inflate.ts";

/**
 * JAR = ZIP。这里实现只读解析：EOCD → 中央目录 → 本地头 → 解压。
 *
 * 设计上构造时不解析（M0 的语义保持），第一次访问条目时才建索引，
 * 这样「装载字节」与「读取内容」的失败点分开，宿主可以分别处理。
 */
export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipFormatError";
  }
}

export interface ZipEntryInfo {
  readonly name: string;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

interface ZipEntry extends ZipEntryInfo {
  readonly method: number;
  readonly crc: number;
  readonly localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

const MAX_COMMENT_LENGTH = 0xffff;

export class Jar {
  readonly bytes: Uint8Array;
  private readonly view: DataView;

  private entries: Map<string, ZipEntry> | null = null;
  private readonly cache = new Map<string, Uint8Array>();

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  /** 条目名列表（不含目录条目），按名称排序。 */
  get entryNames(): string[] {
    return [...this.ensureIndex().keys()].sort();
  }

  listEntries(): ZipEntryInfo[] {
    return [...this.ensureIndex().values()]
      .map((entry) => ({
        name: entry.name,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  has(name: string): boolean {
    return this.ensureIndex().has(name);
  }

  read(name: string): Uint8Array {
    const cached = this.cache.get(name);
    if (cached) return cached;

    const entry = this.ensureIndex().get(name);
    if (!entry) {
      throw new ZipFormatError(`JAR 中没有条目：${name}`);
    }

    const bytes = this.readEntryBytes(entry);
    this.cache.set(name, bytes);
    return bytes;
  }

  /** 以 UTF-8 读文本条目（manifest / 资源）。 */
  readText(name: string): string {
    return new TextDecoder("utf-8").decode(this.read(name));
  }

  private readEntryBytes(entry: ZipEntry): Uint8Array {
    const offset = entry.localHeaderOffset;
    if (offset + 30 > this.bytes.byteLength) {
      throw new ZipFormatError(`本地头越界：${entry.name}`);
    }
    if (this.u4(offset) !== LOCAL_SIGNATURE) {
      throw new ZipFormatError(`本地头签名错误：${entry.name}`);
    }

    const nameLength = this.u2(offset + 26);
    const extraLength = this.u2(offset + 28);
    const dataStart = offset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > this.bytes.byteLength) {
      throw new ZipFormatError(`压缩数据越界：${entry.name}`);
    }

    const compressed = this.bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;

    switch (entry.method) {
      case 0:
        data = compressed;
        break;
      case 8:
        data = inflateRaw(compressed, entry.uncompressedSize);
        break;
      default:
        throw new ZipFormatError(
          `不支持的压缩方法 ${entry.method}：${entry.name}`,
        );
    }

    if (data.byteLength !== entry.uncompressedSize) {
      throw new ZipFormatError(
        `解压长度不符：${entry.name}（期望 ${entry.uncompressedSize}，实际 ${data.byteLength}）`,
      );
    }
    if (crc32(data) !== entry.crc) {
      throw new ZipFormatError(`CRC 校验失败：${entry.name}`);
    }

    return data;
  }

  private ensureIndex(): Map<string, ZipEntry> {
    if (this.entries) return this.entries;

    const eocd = this.findEndOfCentralDirectory();
    const count = this.u2(eocd + 10);
    const centralSize = this.u4(eocd + 12);
    const centralOffset = this.u4(eocd + 16);

    if (count === 0xffff || centralOffset === 0xffffffff) {
      throw new ZipFormatError("暂不支持 ZIP64");
    }
    if (centralOffset + centralSize > this.bytes.byteLength) {
      throw new ZipFormatError("中央目录越界");
    }

    const decoder = new TextDecoder("utf-8");
    const entries = new Map<string, ZipEntry>();
    let position = centralOffset;

    for (let i = 0; i < count; i += 1) {
      if (this.u4(position) !== CENTRAL_SIGNATURE) {
        throw new ZipFormatError(`中央目录签名错误（第 ${i} 项）`);
      }

      const flags = this.u2(position + 8);
      const method = this.u2(position + 10);
      if ((flags & 0x1) !== 0) {
        throw new ZipFormatError("不支持加密条目");
      }
      const crc = this.u4(position + 16);
      const compressedSize = this.u4(position + 20);
      const uncompressedSize = this.u4(position + 24);
      const nameLength = this.u2(position + 28);
      const extraLength = this.u2(position + 30);
      const commentLength = this.u2(position + 32);
      const localHeaderOffset = this.u4(position + 42);

      const nameStart = position + 46;
      const nameEnd = nameStart + nameLength;
      if (nameEnd > this.bytes.byteLength) {
        throw new ZipFormatError("条目名越界");
      }
      const name = decoder.decode(this.bytes.subarray(nameStart, nameEnd));

      position = nameEnd + extraLength + commentLength;

      if (name.endsWith("/")) continue; // 目录条目
      if (entries.has(name)) {
        throw new ZipFormatError(`JAR 内条目重名：${name}`);
      }

      entries.set(name, {
        name,
        method,
        crc,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    this.entries = entries;
    return entries;
  }

  private findEndOfCentralDirectory(): number {
    const minimum = Math.max(
      0,
      this.bytes.byteLength - 22 - MAX_COMMENT_LENGTH,
    );
    for (let i = this.bytes.byteLength - 22; i >= minimum; i -= 1) {
      if (this.u4(i) === EOCD_SIGNATURE) {
        return i;
      }
    }
    throw new ZipFormatError("找不到 JAR 的目录结尾（EOCD）");
  }

  private u2(offset: number): number {
    if (offset + 2 > this.bytes.byteLength) {
      throw new ZipFormatError("读取 u2 越界");
    }
    return this.view.getUint16(offset, true);
  }

  private u4(offset: number): number {
    if (offset + 4 > this.bytes.byteLength) {
      throw new ZipFormatError("读取 u4 越界");
    }
    return this.view.getUint32(offset, true);
  }
}
