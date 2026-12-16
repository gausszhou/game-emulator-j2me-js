/**
 * JPEG 解码器（ITU-T T.81 基线顺序模式，SOF0 / SOF1）。
 *
 * MIDP 规范只要求 PNG，但不少资源是 JPEG（《浴火银河》的人物头像等）。
 * 真机普遍内置 JPEG 解码，这里提供纯 TS 的基线实现：8 位精度、1/3 分量
 * （灰度与 YCbCr/RGB）、任意 1–4 整除采样（4:4:4 / 4:2:2 / 4:2:0 等）、
 * 重启间隔（DRI/RSTn）。渐进式、算术编码、12 位精度与 CMYK 暂不支持。
 */
export interface DecodedJpeg {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

export class JpegError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JpegError";
  }
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const DQT = 0xdb;
const DHT = 0xc4;
const DRI = 0xdd;
const SOF0 = 0xc0;
const SOF1 = 0xc1;
const SOF2 = 0xc2;
const APP14 = 0xee;

/** 单张图像最大像素数，解码前拦截恶意/损坏尺寸的分配。 */
const MAX_PIXELS = 16_777_216;

/** zigzag 扫描序号 → 8×8 自然顺序（行优先）下标。 */
const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
]);

/** 判断一段字节是否是 JPEG。 */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === SOI;
}

interface HuffmanTable {
  decode(reader: BitReader): number;
}

interface QuantTable {
  readonly values: Int32Array;
}

function buildHuffman(counts: Uint8Array, values: Uint8Array): HuffmanTable {
  const maps = new Array<Map<number, number> | undefined>(17);
  let code = 0;
  let index = 0;
  for (let length = 1; length <= 16; length += 1) {
    const count = counts[length - 1]!;
    if (count > 0) {
      // 码长不能超过 16 位，防止畸形表产生越界读取。
      if (code + count > 1 << length) throw new JpegError("无效的 Huffman 编码表");
      const map = new Map<number, number>();
      for (let i = 0; i < count; i += 1) {
        if (index >= values.length) throw new JpegError("Huffman 编码表截断");
        map.set(code, values[index]!);
        code += 1;
        index += 1;
      }
      maps[length] = map;
    }
    code <<= 1;
  }
  return {
    decode(reader: BitReader): number {
      let value = 0;
      for (let length = 1; length <= 16; length += 1) {
        value = (value << 1) | reader.readBit();
        const map = maps[length];
        if (map !== undefined) {
          const symbol = map.get(value);
          if (symbol !== undefined) return symbol;
        }
      }
      throw new JpegError("无效的 Huffman 编码");
    },
  };
}

class BitReader {
  private readonly bytes: Uint8Array;
  private position: number;
  private bits = 0;
  private bitCount = 0;

  constructor(bytes: Uint8Array, start: number) {
    this.bytes = bytes;
    this.position = start;
  }

  /** 扫描结束后的下一个未读字节位置（已跳过的字节里可能含填充位）。 */
  get nextPosition(): number {
    return this.position;
  }

  readBit(): number {
    if (this.bitCount === 0) {
      this.bits = this.readEntropyByte();
      this.bitCount = 8;
    }
    this.bitCount -= 1;
    return (this.bits >> this.bitCount) & 1;
  }

  readBits(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1) value = (value << 1) | this.readBit();
    return value;
  }

  /**
   * 读取一个熵编码字节。
   *
   * `FF 00` 表示转义的 `FF`；读到其他标记说明数据提前结束（或损坏）。
   */
  private readEntropyByte(): number {
    if (this.position >= this.bytes.length) throw new JpegError("JPEG 熵数据截断");
    const byte = this.bytes[this.position]!;
    if (byte !== 0xff) {
      this.position += 1;
      return byte;
    }
    const next = this.bytes[this.position + 1];
    if (next === 0x00) {
      this.position += 2;
      return 0xff;
    }
    throw new JpegError("JPEG 熵数据中出现意外标记");
  }

  /** 丢弃当前字节内的填充位，并校验/越过重启标记 RSTn。 */
  consumeRestart(expected: number): void {
    this.bitCount = 0;
    this.bits = 0;
    while (
      this.bytes[this.position] === 0xff &&
      this.bytes[this.position + 1] === 0xff
    ) {
      this.position += 1;
    }
    if (this.bytes[this.position] !== 0xff) {
      throw new JpegError("缺少重启标记 RST");
    }
    const marker = this.bytes[this.position + 1];
    if (marker === undefined || marker < 0xd0 || marker > 0xd7) {
      throw new JpegError("缺少重启标记 RST");
    }
    if (marker - 0xd0 !== expected) {
      throw new JpegError("重启标记序号不连续");
    }
    this.position += 2;
  }
}

interface FrameComponent {
  readonly id: number;
  readonly h: number;
  readonly v: number;
  readonly quantId: number;
  /** 分量实际尺寸（采样单位）与覆盖它的 8×8 块数。 */
  readonly compWidth: number;
  readonly compHeight: number;
  readonly actualBlocksPerLine: number;
  readonly actualBlocksPerColumn: number;
  /** 交错扫描按 MCU 网格分配的块行宽（可能带填充块）。 */
  readonly blocksPerLine: number;
  readonly blocksPerColumn: number;
  /** 反量化后的系数，按自然顺序存放，每块 64 个。 */
  readonly coefficients: Int32Array;
  quant: QuantTable | undefined;
  plane: Uint8ClampedArray | undefined;
  planeWidth: number;
}

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly components: FrameComponent[];
  readonly maxH: number;
  readonly maxV: number;
  readonly mcusPerLine: number;
  readonly mcusPerColumn: number;
}

interface ScanComponent {
  readonly component: FrameComponent;
  readonly dcTable: HuffmanTable;
  readonly acTable: HuffmanTable;
}

function readUint16(bytes: Uint8Array, offset: number): number {
  const high = bytes[offset];
  const low = bytes[offset + 1];
  if (high === undefined || low === undefined) throw new JpegError("JPEG 数据截断");
  return (high << 8) | low;
}

function parseDqt(
  bytes: Uint8Array,
  start: number,
  end: number,
  tables: Map<number, QuantTable>,
): void {
  let position = start;
  while (position < end) {
    const info = bytes[position]!;
    position += 1;
    const precision = info >> 4;
    const id = info & 0x0f;
    if (precision !== 0 && precision !== 1) throw new JpegError("无效的量化表精度");
    const size = precision === 0 ? 1 : 2;
    if (position + 64 * size > end) throw new JpegError("量化表截断");
    const values = new Int32Array(64);
    for (let i = 0; i < 64; i += 1) {
      let value: number;
      if (size === 1) {
        value = bytes[position]!;
      } else {
        value = readUint16(bytes, position);
      }
      position += size;
      values[ZIGZAG[i]!] = value;
    }
    tables.set(id, { values });
  }
}

function parseDht(
  bytes: Uint8Array,
  start: number,
  end: number,
  dcTables: Map<number, HuffmanTable>,
  acTables: Map<number, HuffmanTable>,
): void {
  let position = start;
  while (position < end) {
    const info = bytes[position]!;
    position += 1;
    const tableClass = info >> 4;
    const id = info & 0x0f;
    if (tableClass > 1) throw new JpegError("无效的 Huffman 表类别");
    if (position + 16 > end) throw new JpegError("Huffman 表截断");
    const counts = bytes.subarray(position, position + 16);
    position += 16;
    let total = 0;
    for (const count of counts) total += count;
    if (position + total > end) throw new JpegError("Huffman 表截断");
    const values = bytes.subarray(position, position + total);
    position += total;
    const table = buildHuffman(counts, values);
    if (tableClass === 0) dcTables.set(id, table);
    else acTables.set(id, table);
  }
}

function parseSof(bytes: Uint8Array, start: number, end: number): Frame {
  if (start + 6 > end) throw new JpegError("SOF 段截断");
  const precision = bytes[start]!;
  if (precision !== 8) {
    throw new JpegError(`暂不支持 ${precision} 位精度 JPEG`);
  }
  const height = readUint16(bytes, start + 1);
  const width = readUint16(bytes, start + 3);
  const count = bytes[start + 5]!;
  if (width === 0 || height === 0) throw new JpegError("JPEG 尺寸为零");
  if (width * height > MAX_PIXELS) throw new JpegError("JPEG 尺寸过大");
  if (count < 1 || count > 3) {
    throw new JpegError(`暂不支持 ${count} 分量 JPEG`);
  }
  if (start + 6 + count * 3 > end) throw new JpegError("SOF 分量表截断");

  const components: Array<{
    id: number;
    h: number;
    v: number;
    quantId: number;
  }> = [];
  let maxH = 0;
  let maxV = 0;
  for (let i = 0; i < count; i += 1) {
    const base = start + 6 + i * 3;
    const id = bytes[base]!;
    const sampling = bytes[base + 1]!;
    const h = sampling >> 4;
    const v = sampling & 0x0f;
    const quantId = bytes[base + 2]!;
    if (h < 1 || h > 4 || v < 1 || v > 4) throw new JpegError("无效的采样因子");
    if (components.some((component) => component.id === id)) {
      throw new JpegError("JPEG 分量编号重复");
    }
    components.push({ id, h, v, quantId });
    maxH = Math.max(maxH, h);
    maxV = Math.max(maxV, v);
  }

  const mcusPerLine = Math.ceil(width / (8 * maxH));
  const mcusPerColumn = Math.ceil(height / (8 * maxV));
  const frameComponents: FrameComponent[] = components.map((component) => {
    const compWidth = Math.ceil((width * component.h) / maxH);
    const compHeight = Math.ceil((height * component.v) / maxV);
    const actualBlocksPerLine = Math.ceil(compWidth / 8);
    const actualBlocksPerColumn = Math.ceil(compHeight / 8);
    const blocksPerLine = mcusPerLine * component.h;
    const blocksPerColumn = mcusPerColumn * component.v;
    return {
      ...component,
      compWidth,
      compHeight,
      actualBlocksPerLine,
      actualBlocksPerColumn,
      blocksPerLine,
      blocksPerColumn,
      coefficients: new Int32Array(blocksPerLine * blocksPerColumn * 64),
      quant: undefined,
      plane: undefined,
      planeWidth: blocksPerLine * 8,
    };
  });
  return {
    width,
    height,
    components: frameComponents,
    maxH,
    maxV,
    mcusPerLine,
    mcusPerColumn,
  };
}

/** 按 JPEG 的 extend 规则把 `count` 位补码展开成有符号差分值。 */
function receiveExtend(reader: BitReader, count: number): number {
  if (count === 0) return 0;
  if (count > 16) throw new JpegError("无效的系数位长");
  const value = reader.readBits(count);
  return value < 1 << (count - 1) ? value - ((1 << count) - 1) : value;
}

function decodeBlock(
  reader: BitReader,
  scan: ScanComponent,
  offset: number,
  dcPredictor: number,
): number {
  const { component, dcTable, acTable } = scan;
  const quant = component.quant;
  if (quant === undefined) throw new JpegError("缺少量化表");
  const coefficients = component.coefficients;

  const dcSize = dcTable.decode(reader);
  const dc = dcPredictor + receiveExtend(reader, dcSize);
  coefficients[offset] = dc * quant.values[0]!;

  let k = 1;
  while (k < 64) {
    const symbol = acTable.decode(reader);
    const size = symbol & 0x0f;
    const run = symbol >> 4;
    if (size === 0) {
      if (run === 15) {
        k += 16;
        continue;
      }
      break; // EOB
    }
    k += run;
    if (k >= 64) throw new JpegError("AC 系数越界");
    const value = receiveExtend(reader, size);
    const natural = ZIGZAG[k]!;
    coefficients[offset + natural] = value * quant.values[natural]!;
    k += 1;
  }
  return dc;
}

function decodeScan(
  bytes: Uint8Array,
  frame: Frame,
  scanComponents: ScanComponent[],
  start: number,
  restartInterval: number,
): number {
  const reader = new BitReader(bytes, start);
  const dcPredictors = new Int32Array(scanComponents.length);
  let restartIndex = 0;

  const blockOffset = (component: FrameComponent, x: number, y: number): number =>
    (y * component.blocksPerLine + x) * 64;

  const restartIfNeeded = (done: number, total: number): void => {
    if (restartInterval <= 0 || done % restartInterval !== 0 || done >= total) return;
    reader.consumeRestart(restartIndex);
    restartIndex = (restartIndex + 1) & 7;
    dcPredictors.fill(0);
  };

  if (scanComponents.length === 1) {
    const scan = scanComponents[0]!;
    const component = scan.component;
    const total = component.actualBlocksPerColumn * component.actualBlocksPerLine;
    for (let index = 0; index < total; index += 1) {
      const x = index % component.actualBlocksPerLine;
      const y = Math.floor(index / component.actualBlocksPerLine);
      dcPredictors[0] = decodeBlock(
        reader,
        scan,
        blockOffset(component, x, y),
        dcPredictors[0]!,
      );
      restartIfNeeded(index + 1, total);
    }
  } else {
    const total = frame.mcusPerLine * frame.mcusPerColumn;
    let count = 0;
    for (let mcuY = 0; mcuY < frame.mcusPerColumn; mcuY += 1) {
      for (let mcuX = 0; mcuX < frame.mcusPerLine; mcuX += 1) {
        for (let ci = 0; ci < scanComponents.length; ci += 1) {
          const scan = scanComponents[ci]!;
          const component = scan.component;
          for (let v = 0; v < component.v; v += 1) {
            for (let h = 0; h < component.h; h += 1) {
              const x = mcuX * component.h + h;
              const y = mcuY * component.v + v;
              dcPredictors[ci] = decodeBlock(
                reader,
                scan,
                blockOffset(component, x, y),
                dcPredictors[ci]!,
              );
            }
          }
        }
        count += 1;
        restartIfNeeded(count, total);
      }
    }
  }
  return reader.nextPosition;
}

const IDCT = (() => {
  const table = new Float64Array(64);
  for (let row = 0; row < 8; row += 1) {
    for (let freq = 0; freq < 8; freq += 1) {
      const scale = freq === 0 ? 1 / Math.sqrt(8) : 0.5;
      table[row * 8 + freq] =
        scale * Math.cos(((2 * row + 1) * freq * Math.PI) / 16);
    }
  }
  return table;
})();

function idctComponent(component: FrameComponent): void {
  const plane = new Uint8ClampedArray(
    component.planeWidth * (component.blocksPerColumn * 8),
  );
  const temporary = new Float64Array(64);
  const coefficients = component.coefficients;
  for (let blockY = 0; blockY < component.actualBlocksPerColumn; blockY += 1) {
    for (let blockX = 0; blockX < component.actualBlocksPerLine; blockX += 1) {
      const offset = (blockY * component.blocksPerLine + blockX) * 64;
      for (let v = 0; v < 8; v += 1) {
        for (let x = 0; x < 8; x += 1) {
          let sum = 0;
          for (let u = 0; u < 8; u += 1) {
            sum += coefficients[offset + v * 8 + u]! * IDCT[x * 8 + u]!;
          }
          temporary[v * 8 + x] = sum;
        }
      }
      for (let y = 0; y < 8; y += 1) {
        const rowBase = (blockY * 8 + y) * component.planeWidth + blockX * 8;
        for (let x = 0; x < 8; x += 1) {
          let sum = 0;
          for (let v = 0; v < 8; v += 1) {
            sum += temporary[v * 8 + x]! * IDCT[y * 8 + v]!;
          }
          const value = Math.round(sum + 128);
          plane[rowBase + x] = value < 0 ? 0 : value > 255 ? 255 : value;
        }
      }
    }
  }
  component.plane = plane;
}

function clampByte(value: number): number {
  const rounded = Math.round(value);
  return rounded < 0 ? 0 : rounded > 255 ? 255 : rounded;
}

function renderFrame(frame: Frame, rgbComponents: boolean): DecodedJpeg {
  const { width, height, components, maxH, maxV } = frame;
  const pixels = new Uint8ClampedArray(width * height * 4);

  /**
   * 按输出像素中心做双线性上采样。
   *
   * 对 4:2:0 / 4:2:2 这类整数下采样，权重正好退化成 libjpeg 的
   *「3/4 本样本 + 1/4 邻样本」；最近邻会在色度块边缘留下明显色块。
   */
  const sample = (component: FrameComponent, x: number, y: number): number => {
    const fx = ((x + 0.5) * component.h) / maxH - 0.5;
    const fy = ((y + 0.5) * component.v) / maxV - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const maxX = component.compWidth - 1;
    const maxY = component.compHeight - 1;
    const xa = x0 < 0 ? 0 : x0 > maxX ? maxX : x0;
    const xb = x0 + 1 < 0 ? 0 : x0 + 1 > maxX ? maxX : x0 + 1;
    const ya = y0 < 0 ? 0 : y0 > maxY ? maxY : y0;
    const yb = y0 + 1 < 0 ? 0 : y0 + 1 > maxY ? maxY : y0 + 1;
    const plane = component.plane!;
    const row = component.planeWidth;
    const top = plane[ya * row + xa]! * (1 - tx) + plane[ya * row + xb]! * tx;
    const bottom = plane[yb * row + xa]! * (1 - tx) + plane[yb * row + xb]! * tx;
    return top * (1 - ty) + bottom * ty;
  };

  if (components.length === 1) {
    const component = components[0]!;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = sample(component, x, y);
        const index = (y * width + x) * 4;
        pixels[index] = value;
        pixels[index + 1] = value;
        pixels[index + 2] = value;
        pixels[index + 3] = 255;
      }
    }
    return { width, height, pixels };
  }

  const [first, second, third] = components as [
    FrameComponent,
    FrameComponent,
    FrameComponent,
  ];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = sample(first, x, y);
      const b = sample(second, x, y);
      const c = sample(third, x, y);
      const index = (y * width + x) * 4;
      if (rgbComponents) {
        pixels[index] = clampByte(a);
        pixels[index + 1] = clampByte(b);
        pixels[index + 2] = clampByte(c);
      } else {
        const cb = b - 128;
        const cr = c - 128;
        pixels[index] = clampByte(a + 1.402 * cr);
        pixels[index + 1] = clampByte(a - 0.344136 * cb - 0.714136 * cr);
        pixels[index + 2] = clampByte(a + 1.772 * cb);
      }
      pixels[index + 3] = 255;
    }
  }
  return { width, height, pixels };
}

/** 解码基线顺序 JPEG（SOF0 / SOF1）。 */
export function decodeJpeg(bytes: Uint8Array): DecodedJpeg {
  if (!isJpeg(bytes)) throw new JpegError("不是 JPEG（签名错误）");

  const quantTables = new Map<number, QuantTable>();
  const dcTables = new Map<number, HuffmanTable>();
  const acTables = new Map<number, HuffmanTable>();
  let frame: Frame | undefined;
  let restartInterval = 0;
  let adobeTransform: number | undefined;
  let scanSeen = false;

  let position = 2;
  while (position < bytes.length) {
    if (bytes[position] !== 0xff) {
      position += 1;
      continue;
    }
    while (position < bytes.length && bytes[position] === 0xff) position += 1;
    if (position >= bytes.length) break;
    const marker = bytes[position]!;
    position += 1;
    if (marker === 0x00) continue;
    if (marker === EOI) break;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (marker === SOI) continue;
    if (position + 2 > bytes.length) throw new JpegError("JPEG 段截断");
    const length = readUint16(bytes, position);
    if (length < 2 || position + length > bytes.length) {
      throw new JpegError("JPEG 段长度错误");
    }
    const start = position + 2;
    const end = position + length;
    position = end;

    switch (marker) {
      case DQT:
        parseDqt(bytes, start, end, quantTables);
        break;
      case DHT:
        parseDht(bytes, start, end, dcTables, acTables);
        break;
      case DRI:
        if (end - start < 2) throw new JpegError("DRI 段截断");
        restartInterval = readUint16(bytes, start);
        break;
      case SOF0:
      case SOF1:
        frame = parseSof(bytes, start, end);
        break;
      case SOF2:
        throw new JpegError("暂不支持渐进式 JPEG（SOF2）");
      case APP14: {
        // Adobe APP14：transform 0=RGB(或 CMYK)，1=YCbCr，2=YCCK。
        if (end - start >= 12 && String.fromCharCode(...bytes.subarray(start, start + 5)) === "Adobe") {
          adobeTransform = bytes[start + 11]!;
        }
        break;
      }
      case SOS: {
        if (frame === undefined) throw new JpegError("SOS 出现在 SOF 之前");
        if (start + 1 > end) throw new JpegError("SOS 段截断");
        const count = bytes[start]!;
        if (count < 1 || count > frame.components.length) {
          throw new JpegError("SOS 分量数错误");
        }
        if (start + 1 + count * 2 + 3 > end) throw new JpegError("SOS 段截断");
        const scanComponents: ScanComponent[] = [];
        for (let i = 0; i < count; i += 1) {
          const cs = bytes[start + 1 + i * 2]!;
          const tables = bytes[start + 2 + i * 2]!;
          const component = frame.components.find((item) => item.id === cs);
          if (component === undefined) throw new JpegError("SOS 引用了未知分量");
          const dcTable = dcTables.get(tables >> 4);
          const acTable = acTables.get(tables & 0x0f);
          if (dcTable === undefined || acTable === undefined) {
            throw new JpegError("缺少 Huffman 表");
          }
          const quantTable = quantTables.get(component.quantId);
          if (quantTable === undefined) throw new JpegError("缺少量化表");
          component.quant = quantTable;
          scanComponents.push({ component, dcTable, acTable });
        }
        const spectralStart = bytes[start + 1 + count * 2]!;
        const spectralEnd = bytes[start + 2 + count * 2]!;
        const approximation = bytes[start + 3 + count * 2]!;
        if (spectralStart !== 0 || spectralEnd !== 63 || approximation !== 0) {
          throw new JpegError("暂不支持渐进式或非基线 JPEG 扫描");
        }
        position = decodeScan(bytes, frame, scanComponents, end, restartInterval);
        scanSeen = true;
        break;
      }
      default: {
        // SOF3/SOF5.. 等非基线帧类型直接给出可读错误。
        if (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          throw new JpegError(`暂不支持该 JPEG 帧类型（FF${marker.toString(16).toUpperCase()}）`);
        }
        break;
      }
    }
  }

  if (frame === undefined) throw new JpegError("JPEG 缺少 SOF");
  if (!scanSeen) throw new JpegError("JPEG 缺少 SOS");
  for (const component of frame.components) {
    if (component.quant === undefined) throw new JpegError("JPEG 分量缺少扫描数据");
    idctComponent(component);
  }
  const rgbComponents =
    adobeTransform === 0 ||
    (adobeTransform === undefined &&
      frame.components.map((component) => String.fromCharCode(component.id)).join("") === "RGB");
  return renderFrame(frame, rgbComponents);
}
