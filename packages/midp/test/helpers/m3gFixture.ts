import { deflateSync } from "node:zlib";

/** 测试用 M3G 二进制构造器：生成最小但符合规范的 .m3g 文件。 */
class Writer {
  private readonly out: number[] = [];

  u8(value: number): void {
    this.out.push(value & 0xff);
  }

  i16(value: number): void {
    this.out.push(value & 0xff, (value >> 8) & 0xff);
  }

  u16(value: number): void {
    this.out.push(value & 0xff, (value >> 8) & 0xff);
  }

  i32(value: number): void {
    const v = value | 0;
    this.out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }

  u32(value: number): void {
    const v = value >>> 0;
    this.out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }

  f32(value: number): void {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setFloat32(0, value, true);
    this.u32(buffer.getUint32(0, true));
  }

  raw(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i += 1) this.out.push((bytes[i] ?? 0) & 0xff);
  }

  string(value: string): void {
    this.raw(new TextEncoder().encode(value));
    this.u8(0);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (const byte of bytes) {
    s1 = (s1 + byte) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sectionChunk(objects: Uint8Array, compressed: boolean): Uint8Array {
  const scheme = compressed ? 1 : 0;
  const body = compressed ? new Uint8Array(deflateSync(objects)) : objects;
  const w = new Writer();
  w.u8(scheme);
  w.u32(13 + body.length);
  w.u32(objects.length);
  const prefix = w.finish();
  const payload = concat([prefix, body]);
  const checksum = adler32(payload);
  const tail = new Writer();
  tail.u32(checksum);
  return concat([payload, tail.finish()]);
}

function objectChunk(type: number, data: Uint8Array): Uint8Array {
  const w = new Writer();
  w.u8(type);
  w.u32(data.length);
  return concat([w.finish(), data]);
}

function object3D(w: Writer, animationTracks = 0, userParameters = 0): void {
  w.u32(0); // userID
  w.u32(animationTracks);
  w.u32(userParameters);
}

function transformable(w: Writer, hasGeneral = false, general?: number[]): void {
  w.u8(0); // hasComponentTransform
  w.u8(hasGeneral ? 1 : 0);
  if (hasGeneral) for (const value of general ?? []) w.f32(value);
}

function node(w: Writer): void {
  w.u8(1); // enableRendering
  w.u8(1); // enablePicking
  w.u8(255); // alphaFactor
  w.u32(0xffffffff); // scope
  w.u8(0); // hasAlignment
}

export interface StaticSceneFixtureOptions {
  readonly color?: [number, number, number, number];
  readonly background?: [number, number, number, number];
  readonly compressed?: boolean;
}

/** 生成一个包含全屏四边形 + 相机 + World 的静态 .m3g 场景。 */
export function buildStaticSceneM3g(options: StaticSceneFixtureOptions = {}): Uint8Array {
  const color = options.color ?? [255, 255, 0, 255];
  const background = options.background ?? [0, 0, 255, 255];

  // #2 VertexArray：4 个 3D 顶点（缩放 0.03 后覆盖 z=-3 的屏幕）
  const pos = new Writer();
  object3D(pos);
  pos.u8(2); // componentSize = 16-bit
  pos.u8(3); // componentCount
  pos.u8(0); // encoding raw
  pos.u16(4); // vertexCount
  for (const value of [-100, -100, -100, 100, -100, -100, -100, 100, -100, 100, 100, -100]) pos.i16(value);

  // #3 TriangleStripArray：隐式索引，一条 4 顶点 strip
  const strip = new Writer();
  object3D(strip);
  strip.u8(0); // encoding implicit 32-bit startIndex
  strip.u32(0); // startIndex
  strip.u32(1); // stripLengths count
  strip.u32(4);

  // #4 Appearance：默认组件
  const appearance = new Writer();
  object3D(appearance);
  appearance.u8(0); // layer
  appearance.u32(0); // compositingMode
  appearance.u32(0); // fog
  appearance.u32(0); // polygonMode
  appearance.u32(0); // material
  appearance.u32(0); // textures count

  // #5 VertexBuffer
  const vb = new Writer();
  object3D(vb);
  vb.raw(color); // defaultColor RGBA
  vb.u32(2); // positions -> #2
  vb.f32(0); vb.f32(0); vb.f32(0); // positionBias
  vb.f32(0.03); // positionScale
  vb.u32(0); // normals
  vb.u32(0); // colors
  vb.u32(0); // texcoordArrayCount

  // #6 Mesh
  const mesh = new Writer();
  object3D(mesh);
  transformable(mesh);
  node(mesh);
  mesh.u32(5); // vertexBuffer
  mesh.u32(1); // submeshCount
  mesh.u32(3); // indexBuffer
  mesh.u32(4); // appearance

  // #7 Camera
  const camera = new Writer();
  object3D(camera);
  transformable(camera);
  node(camera);
  camera.u8(50); // PERSPECTIVE
  camera.f32(60); // fovy
  camera.f32(1); // aspect
  camera.f32(1); // near
  camera.f32(10); // far

  // #8 Background
  const bg = new Writer();
  object3D(bg);
  bg.raw(background);
  bg.u32(0); // image
  bg.u8(32); // BORDER
  bg.u8(32);
  bg.i32(0); bg.i32(0); bg.i32(0); bg.i32(0);
  bg.u8(1); // depthClearEnabled
  bg.u8(1); // colorClearEnabled

  // #9 World
  const world = new Writer();
  object3D(world);
  transformable(world);
  node(world);
  world.u32(2); // children count
  world.u32(6); // mesh
  world.u32(7); // camera
  world.u32(7); // activeCamera
  world.u32(8); // background

  const scene = concat([
    objectChunk(20, pos.finish()),
    objectChunk(11, strip.finish()),
    objectChunk(3, appearance.finish()),
    objectChunk(21, vb.finish()),
    objectChunk(14, mesh.finish()),
    objectChunk(5, camera.finish()),
    objectChunk(4, bg.finish()),
    objectChunk(22, world.finish()),
  ]);
  const sceneSection = sectionChunk(scene, options.compressed === true);

  // section 0：Header；先算总长度再写校验和，避免回填破坏 Adler32。
  const authoring = "test";
  const headerDataLength = 2 + 1 + 4 + 4 + authoring.length + 1;
  const totalFileSize = 12 + (9 + 5 + headerDataLength + 4) + sceneSection.length;
  const headerData = new Writer();
  headerData.u8(1);
  headerData.u8(0);
  headerData.u8(0); // hasExternalReferences
  headerData.u32(totalFileSize);
  headerData.u32(totalFileSize);
  headerData.string(authoring);
  const headerObjects = objectChunk(0, headerData.finish());
  const headerSection = sectionChunk(headerObjects, false);

  const id = new Uint8Array([0xab, 0x4a, 0x53, 0x52, 0x31, 0x38, 0x34, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const file = concat([id, headerSection, sceneSection]);
  return file;
}

export { objectChunk, sectionChunk, concat, Writer, adler32, object3D, transformable, node };
