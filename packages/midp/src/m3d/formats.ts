/**
 * Mascot Capsule Micro3D v3 资源格式解析：MBAC 模型（Figure）与 MTRA 动作表（ActionTable）。
 *
 * 格式参考公开逆向资料（MascotCapsule Archaeology / MascotME，MIT）；
 * 坐标与矩阵使用 4096 = 1.0 的定点数。
 */

export const M3D_FIXED = 4096;

export class M3dLoader {
  pos = 0;
  cached = 0;
  cache = 0;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  private ensure(count: number): void {
    if (this.pos + count > this.data.length) throw new Error("M3D 资源数据截断");
  }

  skip(bytes: number): void {
    this.ensure(bytes);
    this.pos += bytes;
  }

  readUByte(): number {
    this.ensure(1);
    return this.data[this.pos++]!;
  }

  readByte(): number {
    const value = this.readUByte();
    return value > 127 ? value - 256 : value;
  }

  readUShort(): number {
    this.ensure(2);
    const low = this.data[this.pos++]!;
    const high = this.data[this.pos++]!;
    return low | (high << 8);
  }

  readShort(): number {
    const value = this.readUShort();
    return value > 32767 ? value - 65536 : value;
  }

  readInt(): number {
    const low = this.readUShort();
    const high = this.readUShort();
    return low | (high << 16);
  }

  readUBits(size: number): number {
    if (size > 25) throw new Error(`M3D 位宽过大：${size}`);
    while (size > this.cached) {
      this.cache |= this.readUByte() << this.cached;
      this.cached += 8;
    }
    const mask = (1 << size) - 1;
    const result = this.cache & mask;
    this.cached -= size;
    this.cache >>>= size;
    return result >>> 0;
  }

  readBits(size: number): number {
    const lzb = 32 - size;
    return (this.readUBits(size) << lzb) >> lzb;
  }

  clearCache(): void {
    this.cache = 0;
    this.cached = 0;
  }
}

export interface MtraBoneAnim {
  type: number;
  transform?: number[];
  translate?: number[];
  scale?: number[];
  rotate?: number[];
  roll?: number[];
}

export interface MtraAction {
  keyFrames: number;
  bones: MtraBoneAnim[];
  dynamicPolys: Array<readonly [number, number]>;
}

function readFrames3D(loader: M3dLoader): number[] {
  const count = loader.readUShort();
  const frames: number[] = [];
  for (let index = 0; index < count; index += 1) {
    frames.push(loader.readShort(), loader.readShort(), loader.readShort(), loader.readShort());
  }
  return frames;
}

function readFrames1D(loader: M3dLoader): number[] {
  const count = loader.readUShort();
  const frames: number[] = [];
  for (let index = 0; index < count; index += 1) {
    frames.push(loader.readShort(), loader.readShort());
  }
  return frames;
}

function readBoneAnim(loader: M3dLoader): MtraBoneAnim {
  const type = loader.readUByte();
  const anim: MtraBoneAnim = { type };
  switch (type) {
    case 0: {
      const transform: number[] = [];
      for (let index = 0; index < 12; index += 1) transform.push(loader.readShort());
      anim.transform = transform;
      break;
    }
    case 1:
      break;
    case 2:
      anim.translate = readFrames3D(loader);
      anim.scale = readFrames3D(loader);
      anim.rotate = readFrames3D(loader);
      anim.roll = readFrames1D(loader);
      break;
    case 3:
      anim.translate = [loader.readShort(), loader.readShort(), loader.readShort()];
      anim.rotate = readFrames3D(loader);
      anim.roll = [loader.readShort()];
      break;
    case 4:
      anim.rotate = readFrames3D(loader);
      anim.roll = readFrames1D(loader);
      break;
    case 5:
      anim.rotate = readFrames3D(loader);
      break;
    case 6:
      anim.translate = readFrames3D(loader);
      anim.rotate = readFrames3D(loader);
      anim.roll = readFrames1D(loader);
      break;
    default:
      throw new Error(`非法的 MTRA 骨骼动画类型：${type}`);
  }
  return anim;
}

export function parseMtra(bytes: Uint8Array): MtraAction[] {
  const loader = new M3dLoader(bytes);
  if (loader.readUByte() !== 0x4d || loader.readUByte() !== 0x54) {
    throw new Error("不是 MTRA 文件");
  }
  const version = loader.readUByte();
  if (loader.readUByte() !== 0 || version < 2 || version > 5) {
    throw new Error(`不支持的 MTRA 版本：${version}`);
  }
  const numActions = loader.readUShort();
  const numBones = loader.readUShort();
  for (let index = 0; index < 8; index += 1) loader.readUShort();
  loader.readInt(); // data size
  const actions: MtraAction[] = [];
  for (let actionIndex = 0; actionIndex < numActions; actionIndex += 1) {
    const keyFrames = loader.readUShort();
    const bones: MtraBoneAnim[] = [];
    for (let bone = 0; bone < numBones; bone += 1) bones.push(readBoneAnim(loader));
    const dynamicPolys: Array<readonly [number, number]> = [];
    if (version >= 5) {
      const count = loader.readUShort();
      for (let index = 0; index < count; index += 1) {
        const frame = loader.readUShort();
        const pattern = loader.readInt();
        dynamicPolys.push([frame, pattern]);
      }
    }
    actions.push({ keyFrames, bones, dynamicPolys });
  }
  return actions;
}

export interface MbacBone {
  startVertex: number;
  numVertices: number;
  parentIndex: number;
  localTrans: number[] | null;
}

export interface MbacPoly {
  mat: number;
  verts: number[];
  uvs?: number[];
  colorIndex?: number;
}

export interface MbacModel {
  vertices: number[];
  normals: number[] | null;
  polysC3: MbacPoly[];
  polysC4: MbacPoly[];
  polysT3: MbacPoly[];
  polysT4: MbacPoly[];
  colors: number[];
  bones: MbacBone[];
  numPatterns: number;
}

const POOL_NORMALS = [0, 0, 4096, 0, 0, -4096, 0, 0];
const VERTEX_SIZES = [8, 10, 13, 16];

function identityMatrix(): number[] {
  return [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 4096, 0];
}

function isIdentity(matrix: readonly number[]): boolean {
  const identity = identityMatrix();
  return matrix.every((value, index) => value === identity[index]);
}

export function parseMbac(bytes: Uint8Array): MbacModel {
  const loader = new M3dLoader(bytes);
  if (loader.readUByte() !== 0x4d || loader.readUByte() !== 0x42) {
    throw new Error("不是 MBAC 文件");
  }
  const version = loader.readUByte();
  if (loader.readUByte() !== 0 || version < 2 || version > 5) {
    throw new Error(`不支持的 MBAC 版本：${version}`);
  }
  let vertexFormat = 1;
  let normalFormat = 0;
  let polygonFormat = 1;
  let boneFormat = 1;
  if (version > 3) {
    vertexFormat = loader.readUByte();
    normalFormat = loader.readUByte();
    polygonFormat = loader.readUByte();
    boneFormat = loader.readUByte();
  }
  if (boneFormat !== 1) throw new Error(`不支持的 MBAC 骨骼格式：${boneFormat}`);

  const numVertices = loader.readUShort();
  let numPolyT3 = loader.readUShort();
  let numPolyT4 = loader.readUShort();
  const numBones = loader.readUShort();
  let numPolyC3 = 0;
  let numPolyC4 = 0;
  let numTextures = 1;
  let numPatterns = 1;
  let numColors = 0;
  if (polygonFormat >= 3) {
    numPolyC3 = loader.readUShort();
    numPolyC4 = loader.readUShort();
    numTextures = loader.readUShort();
    numPatterns = loader.readUShort();
    numColors = loader.readUShort();
  }
  if (
    numVertices > 21845 ||
    numTextures > 16 ||
    numPatterns > 33 ||
    numColors > 256
  ) {
    throw new Error("MBAC 头部计数超出上限");
  }
  // 版本 5 的 pattern 表：每个 pattern × 纹理槽记录各图元段数量。
  if (version === 5) {
    for (let pattern = 0; pattern < numPatterns; pattern += 1) {
      loader.readUShort();
      loader.readUShort();
      for (let texture = 0; texture < numTextures; texture += 1) {
        loader.readUShort();
        loader.readUShort();
      }
    }
  }

  const vertices: number[] = new Array(numVertices * 3).fill(0);
  if (vertexFormat === 1) {
    for (let index = 0; index < numVertices * 3; index += 1) vertices[index] = loader.readShort();
  } else if (vertexFormat === 2) {
    let vertexIndex = 0;
    while (vertexIndex < numVertices * 3) {
      const chunk = loader.readUBits(8);
      const type = chunk >> 6;
      const size = VERTEX_SIZES[type]!;
      const count = (chunk & 0x3f) + 1;
      for (let i = 0; i < count && vertexIndex < numVertices * 3; i += 1) {
        vertices[vertexIndex++] = loader.readBits(size);
        vertices[vertexIndex++] = loader.readBits(size);
        vertices[vertexIndex++] = loader.readBits(size);
      }
    }
  } else {
    throw new Error(`不支持的 MBAC 顶点格式：${vertexFormat}`);
  }
  loader.clearCache();

  let normals: number[] | null = null;
  if (normalFormat !== 0) {
    normals = new Array(numVertices * 3).fill(0);
    if (normalFormat === 1) {
      for (let index = 0; index < numVertices; index += 1) {
        const x = loader.readShort();
        const y = loader.readShort();
        const z = loader.readShort();
        const length = Math.hypot(x, y, z) || 1;
        normals[index * 3] = Math.round((x / length) * 4096);
        normals[index * 3 + 1] = Math.round((y / length) * 4096);
        normals[index * 3 + 2] = Math.round((z / length) * 4096);
      }
    } else if (normalFormat === 2) {
      for (let index = 0; index < numVertices; index += 1) {
        let x = loader.readUBits(7);
        let y: number;
        let z: number;
        if (x === 64) {
          const type = loader.readUBits(3) * 3;
          z = POOL_NORMALS[type] ?? 0;
          y = POOL_NORMALS[type + 1] ?? 0;
          x = POOL_NORMALS[type + 2] ?? 0;
        } else {
          x = (x << 25) >> 19;
          y = (loader.readUBits(7) << 25) >> 19;
          const sign = loader.readUBits(1);
          const squared = 4096 * 4096 - x * x - y * y;
          z = squared > 0 ? Math.trunc(Math.sqrt(squared) + 0.5) : 0;
          if (sign === 1) z = -z;
        }
        normals[index * 3] = x;
        normals[index * 3 + 1] = y;
        normals[index * 3 + 2] = z;
      }
    } else {
      throw new Error(`不支持的 MBAC 法线格式：${normalFormat}`);
    }
  }
  loader.clearCache();

  const polysC3: MbacPoly[] = [];
  const polysC4: MbacPoly[] = [];
  const polysT3: MbacPoly[] = [];
  const polysT4: MbacPoly[] = [];
  const colors: number[] = [];
  if (numPolyC3 + numPolyC4 > 0) {
    const matBitSize = loader.readUByte();
    const vertexIdxSize = loader.readUByte();
    const colorBitSize = loader.readUByte();
    const colorIdxBitSize = loader.readUByte();
    loader.readUByte();
    const maxColor = (1 << colorBitSize) - 1 || 1;
    for (let index = 0; index < numColors; index += 1) {
      const r = Math.floor((255 * loader.readUBits(colorBitSize)) / maxColor);
      const g = Math.floor((255 * loader.readUBits(colorBitSize)) / maxColor);
      const b = Math.floor((255 * loader.readUBits(colorBitSize)) / maxColor);
      colors.push(0xff000000 | (r << 16) | (g << 8) | b);
    }
    for (let index = 0; index < numPolyC3; index += 1) {
      const mat = (loader.readUBits(matBitSize) << 1) & 0x3f6;
      const a = loader.readUBits(vertexIdxSize);
      const b = loader.readUBits(vertexIdxSize);
      const c = loader.readUBits(vertexIdxSize);
      const colorIndex = loader.readUBits(colorIdxBitSize);
      polysC3.push({ mat, verts: [a, b, c], colorIndex });
    }
    for (let index = 0; index < numPolyC4; index += 1) {
      const mat = (loader.readUBits(matBitSize) << 1) & 0x3f6;
      const a = loader.readUBits(vertexIdxSize);
      const b = loader.readUBits(vertexIdxSize);
      const c = loader.readUBits(vertexIdxSize);
      const d = loader.readUBits(vertexIdxSize);
      const colorIndex = loader.readUBits(colorIdxBitSize);
      polysC4.push({ mat, verts: [a, b, c, d], colorIndex });
    }
  }

  if (numPolyT3 + numPolyT4 > 0) {
    if (polygonFormat === 1) {
      for (let index = 0; index < numPolyT3; index += 1) {
        const material = loader.readUShort();
        const mat =
          (material & 4 ? 0x10 : 0) | (material & 2 ? 0x1 : 0);
        const a = loader.readUShort();
        const b = loader.readUShort();
        const c = loader.readUShort();
        const uv = [
          loader.readUByte(),
          loader.readUByte(),
          loader.readUByte(),
          loader.readUByte(),
          loader.readUByte(),
          loader.readUByte(),
        ];
        polysT3.push({ mat, verts: [a, b, c], uvs: uv });
      }
      for (let index = 0; index < numPolyT4; index += 1) {
        const material = loader.readUShort();
        const mat =
          (material & 4 ? 0x10 : 0) | (material & 2 ? 0x1 : 0);
        const a = loader.readUShort();
        const b = loader.readUShort();
        const c = loader.readUShort();
        const d = loader.readUShort();
        const uvs: number[] = [];
        for (let corner = 0; corner < 4; corner += 1) {
          uvs.push(loader.readUByte(), loader.readUByte());
        }
        polysT4.push({ mat, verts: [a, b, c, d], uvs });
      }
    } else if (polygonFormat === 2 || polygonFormat === 3) {
      let matBitSize: number;
      let vertexIdxSize: number;
      let uvBitSize: number;
      if (polygonFormat === 2) {
        matBitSize = loader.readUByte();
        vertexIdxSize = loader.readUByte();
        uvBitSize = 7;
      } else {
        matBitSize = loader.readUBits(8);
        vertexIdxSize = loader.readUBits(8);
        uvBitSize = loader.readUBits(8);
        loader.readUBits(8);
      }
      for (let index = 0; index < numPolyT3; index += 1) {
        const mat = loader.readUBits(matBitSize);
        const a = loader.readUBits(vertexIdxSize);
        const b = loader.readUBits(vertexIdxSize);
        const c = loader.readUBits(vertexIdxSize);
        const uvs: number[] = [];
        for (let corner = 0; corner < 3; corner += 1) {
          uvs.push(loader.readUBits(uvBitSize), loader.readUBits(uvBitSize));
        }
        polysT3.push({ mat, verts: [a, b, c], uvs });
      }
      for (let index = 0; index < numPolyT4; index += 1) {
        const mat = loader.readUBits(matBitSize);
        const a = loader.readUBits(vertexIdxSize);
        const b = loader.readUBits(vertexIdxSize);
        const c = loader.readUBits(vertexIdxSize);
        const d = loader.readUBits(vertexIdxSize);
        const uvs: number[] = [];
        for (let corner = 0; corner < 4; corner += 1) {
          uvs.push(loader.readUBits(uvBitSize), loader.readUBits(uvBitSize));
        }
        polysT4.push({ mat, verts: [a, b, c, d], uvs });
      }
    } else {
      throw new Error(`不支持的 MBAC 多边形格式：${polygonFormat}`);
    }
  }
  loader.clearCache();

  const bones: MbacBone[] = [];
  let vertexOffset = 0;
  for (let index = 0; index < numBones; index += 1) {
    const boneVertices = loader.readUShort();
    const parentIndex = loader.readShort();
    const matrix: number[] = [];
    for (let element = 0; element < 12; element += 1) matrix.push(loader.readShort());
    bones.push({
      startVertex: vertexOffset,
      numVertices: boneVertices,
      parentIndex,
      localTrans: isIdentity(matrix) ? null : matrix,
    });
    vertexOffset += boneVertices;
  }
  // 版本 5 的 MTRA 可能引用不同图元总数；保持与 header 一致便于后续扩展。
  if (numPolyT3 + numPolyT4 === 0) {
    numPolyT3 = 0;
    numPolyT4 = 0;
  }
  return {
    vertices,
    normals,
    polysC3,
    polysC4,
    polysT3,
    polysT4,
    colors,
    bones,
    numPatterns,
  };
}

export function emptyMbacModel(): MbacModel {
  return {
    vertices: [],
    normals: null,
    polysC3: [],
    polysC4: [],
    polysT3: [],
    polysT4: [],
    colors: [],
    bones: [],
    numPatterns: 1,
  };
}

// ---- 固定点矩阵与动画采样 -------------------------------------------------

export function affineMul(a: readonly number[], b: readonly number[]): number[] {
  const round = (value: number): number => (value + 2048) >> 12;
  return [
    round((a[0]! * b[0]! + a[1]! * b[4]! + a[2]! * b[8]!) | 0),
    round((a[0]! * b[1]! + a[1]! * b[5]! + a[2]! * b[9]!) | 0),
    round((a[0]! * b[2]! + a[1]! * b[6]! + a[2]! * b[10]!) | 0),
    (round((a[0]! * b[3]! + a[1]! * b[7]! + a[2]! * b[11]!) | 0) + a[3]!) | 0,
    round((a[4]! * b[0]! + a[5]! * b[4]! + a[6]! * b[8]!) | 0),
    round((a[4]! * b[1]! + a[5]! * b[5]! + a[6]! * b[9]!) | 0),
    round((a[4]! * b[2]! + a[5]! * b[6]! + a[6]! * b[10]!) | 0),
    (round((a[4]! * b[3]! + a[5]! * b[7]! + a[6]! * b[11]!) | 0) + a[7]!) | 0,
    round((a[8]! * b[0]! + a[9]! * b[4]! + a[10]! * b[8]!) | 0),
    round((a[8]! * b[1]! + a[9]! * b[5]! + a[10]! * b[9]!) | 0),
    round((a[8]! * b[2]! + a[9]! * b[6]! + a[10]! * b[10]!) | 0),
    (round((a[8]! * b[3]! + a[9]! * b[7]! + a[10]! * b[11]!) | 0) + a[11]!) | 0,
  ];
}

export function affineTransform(matrix: readonly number[], vertex: { x: number; y: number; z: number }) {
  const round = (value: number): number => (value + 2048) >> 12;
  return {
    x: round(matrix[0]! * vertex.x + matrix[1]! * vertex.y + matrix[2]! * vertex.z) + matrix[3]!,
    y: round(matrix[4]! * vertex.x + matrix[5]! * vertex.y + matrix[6]! * vertex.z) + matrix[7]!,
    z: round(matrix[8]! * vertex.x + matrix[9]! * vertex.y + matrix[10]! * vertex.z) + matrix[11]!,
  };
}

function cosFixed(angle: number): number {
  return Math.round(Math.cos(((angle % 4096) / 4096) * Math.PI * 2) * 4096);
}

function sinFixed(angle: number): number {
  return Math.round(Math.sin(((angle % 4096) / 4096) * Math.PI * 2) * 4096);
}

function interpolate3D(keyframe: number, buffer: readonly number[] | undefined): [number, number, number] {
  if (!buffer || buffer.length < 4) return [0, 0, 0];
  const keyframeInt = keyframe >> 12;
  const keysCount = buffer.length >> 2;
  const max = keysCount - 1;
  const lastKey = buffer[max << 2]! & 0xffff;
  if (keyframeInt >= lastKey) {
    const base = max << 2;
    return [buffer[base + 1]!, buffer[base + 2]!, buffer[base + 3]!];
  }
  for (let index = (max << 2) - 4; index >= 0; index -= 4) {
    const previousKey = buffer[index]! & 0xffff;
    if (previousKey > keyframeInt) continue;
    if (previousKey === keyframeInt) {
      return [buffer[index + 1]!, buffer[index + 2]!, buffer[index + 3]!];
    }
    const nextKey = buffer[index + 4]! & 0xffff;
    const delta = Math.trunc((keyframe - (previousKey << 12)) / (nextKey - previousKey));
    return [
      buffer[index + 1]! + Math.trunc(((buffer[index + 5]! - buffer[index + 1]!) * delta) / 4096),
      buffer[index + 2]! + Math.trunc(((buffer[index + 6]! - buffer[index + 2]!) * delta) / 4096),
      buffer[index + 3]! + Math.trunc(((buffer[index + 7]! - buffer[index + 3]!) * delta) / 4096),
    ];
  }
  return [0, 0, 0];
}

function interpolate1D(keyframe: number, buffer: readonly number[] | undefined): number {
  if (!buffer || buffer.length < 2) return 0;
  const keyframeInt = keyframe >> 12;
  const keysCount = buffer.length >> 1;
  const max = keysCount - 1;
  const lastKey = buffer[max << 1]! & 0xffff;
  if (keyframeInt >= lastKey) return buffer[(max << 1) + 1]!;
  for (let index = (max << 1) - 2; index >= 0; index -= 2) {
    const previousKey = buffer[index]! & 0xffff;
    if (previousKey > keyframeInt) continue;
    if (previousKey === keyframeInt) return buffer[index + 1]!;
    const nextKey = buffer[index + 2]! & 0xffff;
    const delta = Math.trunc((keyframe - (previousKey << 12)) / (nextKey - previousKey));
    return buffer[index + 1]! + Math.trunc(((buffer[index + 3]! - buffer[index + 1]!) * delta) / 4096);
  }
  return 0;
}

function applyRotation(matrix: number[], direction: readonly [number, number, number]): void {
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  let x: number;
  let y: number;
  let z: number;
  if (length < 1e-9) {
    x = 0;
    y = 0;
    z = 4096;
  } else {
    x = Math.round((direction[0] / length) * 4096);
    y = Math.round((direction[1] / length) * 4096);
    z = Math.round((direction[2] / length) * 4096);
  }
  const xx = Math.trunc((x * x + 2048) / 4096);
  const yy = Math.trunc((y * y + 2048) / 4096);
  if (xx > 0 || yy > 0) {
    const a = Math.trunc(((4096 - z) * 4096) / (yy + xx));
    const b = Math.trunc((a * -Math.trunc((x * y + 2048) / 4096)) / 4096);
    matrix[0] = z + Math.trunc((yy * a + 2048) / 4096);
    matrix[1] = b;
    matrix[2] = x;
    matrix[4] = b;
    matrix[5] = z + Math.trunc((xx * a + 2048) / 4096);
    matrix[6] = y;
    matrix[8] = -x;
    matrix[9] = -y;
  } else {
    matrix[0] = 4096;
    matrix[1] = 0;
    matrix[2] = 0;
    matrix[4] = 0;
    matrix[5] = z;
    matrix[6] = 0;
    matrix[8] = 0;
    matrix[9] = 0;
  }
  matrix[10] = z;
}

function applyRoll(matrix: number[], angle: number): void {
  const s = sinFixed(angle);
  const c = cosFixed(angle);
  const m00 = matrix[0]!;
  const m01 = matrix[1]!;
  const m10 = matrix[4]!;
  const m11 = matrix[5]!;
  const m20 = matrix[8]!;
  const m21 = matrix[9]!;
  matrix[0] = Math.trunc((m00 * c + m01 * s + 2048) / 4096);
  matrix[1] = Math.trunc((m01 * c - m00 * s + 2048) / 4096);
  matrix[4] = Math.trunc((m10 * c + m11 * s + 2048) / 4096);
  matrix[5] = Math.trunc((m11 * c - m10 * s + 2048) / 4096);
  matrix[8] = Math.trunc((m20 * c + m21 * s + 2048) / 4096);
  matrix[9] = Math.trunc((m21 * c - m20 * s + 2048) / 4096);
}

function sampleBoneAnim(anim: MtraBoneAnim | undefined, frame: number): number[] {
  if (!anim || anim.type === 1) return identityMatrix();
  if (anim.type === 0) return anim.transform ? [...anim.transform] : identityMatrix();
  const keyframe = frame >> 4;
  const matrix = identityMatrix();
  const applyTranslate = (values: number[] | undefined) => {
    if (values && values.length >= 3) {
      matrix[3] = values[values.length - 3] ?? 0;
      matrix[7] = values[values.length - 2] ?? 0;
      matrix[11] = values[values.length - 1] ?? 0;
    }
  };
  if (anim.type === 2 || anim.type === 3 || anim.type === 6) {
    if (anim.type === 3 && anim.translate) {
      matrix[3] = anim.translate[0] ?? 0;
      matrix[7] = anim.translate[1] ?? 0;
      matrix[11] = anim.translate[2] ?? 0;
    } else {
      applyTranslate(interpolate3D(keyframe, anim.translate));
    }
  }
  if (anim.rotate) {
    applyRotation(matrix, interpolate3D(keyframe, anim.rotate));
  }
  if (anim.type === 2 || anim.type === 4 || anim.type === 3 || anim.type === 6) {
    if (anim.type === 3 && anim.roll) applyRoll(matrix, anim.roll[0] ?? 0);
    else applyRoll(matrix, interpolate1D(keyframe, anim.roll));
  }
  if (anim.type === 2) {
    const scale = anim.scale ? interpolate3D(keyframe, anim.scale) : [4096, 4096, 4096];
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        const index = row * 4 + column;
        matrix[index] = Math.trunc((matrix[index]! * scale[column]! + 2048) / 4096);
      }
    }
  }
  return matrix;
}

export function sampleBoneMatrices(
  model: MbacModel,
  action: MtraAction | undefined,
  frame: number,
): number[][] {
  const cache = new Map<number, number[]>();
  const globalOf = (index: number, visiting: Set<number>): number[] => {
    const cached = cache.get(index);
    if (cached) return cached;
    const bone = model.bones[index];
    if (!bone || visiting.has(index)) return identityMatrix();
    visiting.add(index);
    const base = bone.localTrans ? [...bone.localTrans] : identityMatrix();
    const anim = action?.bones[index];
    const local = anim ? affineMul(base, sampleBoneAnim(anim, frame)) : base;
    const parent =
      bone.parentIndex >= 0 && bone.parentIndex < model.bones.length
        ? globalOf(bone.parentIndex, visiting)
        : identityMatrix();
    const result = affineMul(parent, local);
    visiting.delete(index);
    cache.set(index, result);
    return result;
  };
  return model.bones.map((_, index) => globalOf(index, new Set()));
}

export function sampleDynamicPattern(action: MtraAction | undefined, frame: number, fallback: number): number {
  if (!action || action.dynamicPolys.length === 0) return fallback;
  const frameIndex = frame < 0 ? 0 : frame >> 16;
  for (let index = action.dynamicPolys.length - 1; index >= 0; index -= 1) {
    const [entryFrame, pattern] = action.dynamicPolys[index]!;
    if (entryFrame <= frameIndex) return pattern;
  }
  return fallback;
}
