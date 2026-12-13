/**
 * GIF 解码器（GIF87a / GIF89a）。
 *
 * MIDP 规范里 `Image.createImage(byte[])` 只接受 PNG，但不少国产 J2ME 游戏
 * 的图片资源实际是 GIF——它们在真机上依赖厂商扩展，或者干脆把 GIF 当容器。
 * 这里实现完整的 GIF 解码，作为 PNG 的超集：遇到 GIF 时解码，遇到别的格式
 * 才按规范抛 `IllegalArgumentException`。
 *
 * 覆盖：全局/局部调色板、LZW 变长码、隔行扫描、透明色、多帧（取首帧合成结果）。
 */
export interface DecodedGif {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

export class GifError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GifError";
  }
}

const HEADER = [0x47, 0x49, 0x46, 0x38]; // "GIF8"

/** 判断一段字节是否是 GIF。 */
export function isGif(bytes: Uint8Array): boolean {
  return HEADER.every((value, index) => bytes[index] === value);
}

interface Reader {
  readonly bytes: Uint8Array;
  position: number;
}

function readByte(reader: Reader): number {
  if (reader.position >= reader.bytes.length) throw new GifError("GIF 数据意外结束");
  return reader.bytes[reader.position++]!;
}

function readShort(reader: Reader): number {
  return readByte(reader) | (readByte(reader) << 8);
}

interface ColorTable {
  /** 每项 RGBA。 */
  readonly rgba: Uint8ClampedArray;
  readonly size: number;
}

function readColorTable(reader: Reader, size: number): ColorTable {
  const rgba = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < size; i += 1) {
    rgba[i * 4] = readByte(reader);
    rgba[i * 4 + 1] = readByte(reader);
    rgba[i * 4 + 2] = readByte(reader);
    rgba[i * 4 + 3] = 255;
  }
  return { rgba, size };
}

/** 读数据子块（长度字节 + 数据，直到 0 长度）。 */
function readSubBlocks(reader: Reader): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const length = readByte(reader);
    if (length === 0) break;
    if (reader.position + length > reader.bytes.length) {
      throw new GifError("GIF 子块越界");
    }
    chunks.push(reader.bytes.subarray(reader.position, reader.position + length));
    reader.position += length;
    total += length;
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/**
 * GIF 的 LZW 解码。码长从 `minCodeSize + 1` 开始，256 号码是清除码，
 * 257 号码是结束码，字典满了之后码长递增到 12 位为止。
 */
function decodeLzw(data: Uint8Array, minCodeSize: number, expected: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const firstByte = new Uint8Array(4096);
  const lengths = new Int32Array(4096);

  for (let i = 0; i < clearCode; i += 1) {
    prefix[i] = -1;
    suffix[i] = i;
    firstByte[i] = i;
    lengths[i] = 1;
  }

  const output = new Uint8Array(expected);
  let outPosition = 0;

  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;

  const reset = (): void => {
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  let bitPosition = 0;
  const readCode = (): number => {
    let value = 0;
    for (let i = 0; i < codeSize; i += 1) {
      const byteIndex = bitPosition >> 3;
      if (byteIndex >= data.length) return endCode;
      const bit = (data[byteIndex]! >> (bitPosition & 7)) & 1;
      value |= bit << i;
      bitPosition += 1;
    }
    return value;
  };

  let previous = -1;
  reset();

  for (;;) {
    const code = readCode();
    if (code === endCode) break;
    if (code === clearCode) {
      reset();
      previous = -1;
      continue;
    }

    let current: number;
    if (code < nextCode) {
      current = code;
    } else if (code === nextCode && previous >= 0) {
      // KwKwK 特例：字典里还没有这个码，用前一个码推导。
      current = previous;
    } else {
      throw new GifError(`GIF LZW 码越界：${code}`);
    }

    // 先把这个码对应的串展开到临时栈里再倒序写出。
    const stack = new Uint8Array(4096);
    let depth = 0;
    let cursor = current;
    while (cursor >= 0 && depth < 4096) {
      stack[depth++] = suffix[cursor]!;
      cursor = prefix[cursor]!;
    }
    for (let i = depth - 1; i >= 0; i -= 1) {
      if (outPosition < output.length) output[outPosition++] = stack[i]!;
    }
    if (code === nextCode && previous >= 0) {
      if (outPosition < output.length) output[outPosition++] = firstByte[previous]!;
    }

    if (previous >= 0 && nextCode < 4096) {
      prefix[nextCode] = previous;
      suffix[nextCode] = code === nextCode ? firstByte[previous]! : firstByte[code]!;
      firstByte[nextCode] = firstByte[previous]!;
      lengths[nextCode] = lengths[previous]! + 1;
      nextCode += 1;
      if (nextCode === 1 << codeSize && codeSize < 12) codeSize += 1;
    }
    previous = code < nextCode ? code : previous;
    if (outPosition >= output.length) {
      // 已经填满目标大小，但还要跳过结束码，交给上层继续读下一帧。
      break;
    }
  }

  return output;
}

/** 隔行扫描的行序：0,8,16… 然后 4,12,20… 然后 2,6,10… 然后 1,3,5… */
function deinterlace(height: number): number[] {
  const order: number[] = [];
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ] as const) {
    for (let row = start; row < height; row += step) order.push(row);
  }
  return order;
}

export function decodeGif(bytes: Uint8Array): DecodedGif {
  if (!isGif(bytes)) throw new GifError("不是 GIF（签名错误）");
  // 结构：GIF + 3 字节版本（89a / 87a），随后是逻辑屏幕描述符。
  const reader: Reader = { bytes, position: 3 };
  const version = String.fromCharCode(readByte(reader), readByte(reader), readByte(reader));
  if (version !== "89a" && version !== "87a") {
    throw new GifError(`不支持的 GIF 版本：${version}`);
  }

  const screenWidth = readShort(reader);
  const screenHeight = readShort(reader);
  if (screenWidth <= 0 || screenHeight <= 0) throw new GifError("GIF 尺寸非法");

  const packed = readByte(reader);
  readByte(reader); // 背景色索引
  readByte(reader); // 像素宽高比

  const hasGlobalTable = (packed & 0x80) !== 0;
  const globalTableSize = hasGlobalTable ? 1 << ((packed & 0x07) + 1) : 0;
  const globalTable = hasGlobalTable ? readColorTable(reader, globalTableSize) : undefined;

  // 画布先铺成全透明；GIF 的「背景色」在浏览器里通常不填充，这里保持一致。
  const canvas = new Uint8ClampedArray(screenWidth * screenHeight * 4);

  let transparentIndex = -1;
  let disposal = 0;
  let frameX = 0;
  let frameY = 0;
  let frameWidth = 0;
  let frameHeight = 0;
  let colorTable: ColorTable | undefined;
  let interlaced = false;
  let drawn = false;

  for (;;) {
    const block = readByte(reader);
    if (block === 0x3b) break; // 文件结束

    if (block === 0x21) {
      // 扩展块
      const label = readByte(reader);
      if (label === 0xf9) {
        // 图形控制扩展：透明色 + 处置方式
        const size = readByte(reader);
        const flags = readByte(reader);
        readShort(reader); // 延迟时间
        const transparent = readByte(reader);
        if (size > 0) {
          // 跳过剩余部分
          for (let i = 4; i < size; i += 1) readByte(reader);
        }
        readByte(reader); // 块结束
        disposal = (flags >> 2) & 0x07;
        transparentIndex = (flags & 0x01) !== 0 ? transparent : -1;
      } else {
        readSubBlocks(reader);
      }
      continue;
    }

    if (block !== 0x2c) {
      throw new GifError(`未知的 GIF 块：0x${block.toString(16)}`);
    }

    // 图像描述符
    frameX = readShort(reader);
    frameY = readShort(reader);
    frameWidth = readShort(reader);
    frameHeight = readShort(reader);
    const imagePacked = readByte(reader);
    interlaced = (imagePacked & 0x40) !== 0;
    const hasLocalTable = (imagePacked & 0x80) !== 0;
    const localTableSize = hasLocalTable ? 1 << ((imagePacked & 0x07) + 1) : 0;
    colorTable = hasLocalTable ? readColorTable(reader, localTableSize) : globalTable;
    if (!colorTable) throw new GifError("GIF 没有可用的调色板");

    const minCodeSize = readByte(reader);
    const lzwData = readSubBlocks(reader);
    const indices = decodeLzw(lzwData, minCodeSize, frameWidth * frameHeight);

    // 上一帧需要「恢复背景」时先清掉这帧之前的区域。
    if (drawn && disposal === 2) {
      for (let row = 0; row < frameHeight; row += 1) {
        const targetY = frameY + row;
        if (targetY < 0 || targetY >= screenHeight) continue;
        for (let column = 0; column < frameWidth; column += 1) {
          const targetX = frameX + column;
          if (targetX < 0 || targetX >= screenWidth) continue;
          const index = (targetY * screenWidth + targetX) * 4;
          canvas[index] = 0;
          canvas[index + 1] = 0;
          canvas[index + 2] = 0;
          canvas[index + 3] = 0;
        }
      }
    }

    const rows = interlaced ? deinterlace(frameHeight) : Array.from({ length: frameHeight }, (_, i) => i);
    for (let sourceRow = 0; sourceRow < rows.length; sourceRow += 1) {
      const targetY = frameY + rows[sourceRow]!;
      if (targetY < 0 || targetY >= screenHeight) continue;
      for (let column = 0; column < frameWidth; column += 1) {
        const targetX = frameX + column;
        if (targetX < 0 || targetX >= screenWidth) continue;
        const paletteIndex = indices[sourceRow * frameWidth + column] ?? 0;
        if (paletteIndex === transparentIndex) continue;
        if (paletteIndex >= colorTable.size) continue;
        const target = (targetY * screenWidth + targetX) * 4;
        canvas[target] = colorTable.rgba[paletteIndex * 4]!;
        canvas[target + 1] = colorTable.rgba[paletteIndex * 4 + 1]!;
        canvas[target + 2] = colorTable.rgba[paletteIndex * 4 + 2]!;
        canvas[target + 3] = 255;
      }
    }

    drawn = true;
    transparentIndex = -1;
    disposal = 0;
    // 静态图片取第一帧即可；动图在 MIDP 里也只需要一张位图。
    break;
  }

  if (!drawn) throw new GifError("GIF 没有图像数据");
  return { width: screenWidth, height: screenHeight, pixels: canvas };
}
