import { JavaException, inflateRaw, type Runtime } from "@gausszhou/j2me-cldc";
import { diagnostics } from "@gausszhou/j2me-cldc";
import { decodePng } from "../png.ts";
import { cameraParallel, cameraPerspective, identity } from "./math.ts";
import { setHandler, throwJava, signedByte, signedShort, MAX_TEXTURE_UNITS, type HandlerMap } from "./native.ts";
import {
  AnimationControllerState,
  AnimationTrackState,
  AppearanceState,
  BackgroundState,
  CameraState,
  CompositingModeState,
  FogState,
  GroupState,
  Image2DState,
  IndexBufferState,
  KeyframeSequenceState,
  LightState,
  MaterialState,
  MeshState,
  MorphingMeshState,
  NodeState,
  PolygonModeState,
  SkinnedMeshState,
  Sprite3DState,
  Texture2DState,
  TransformableState,
  VertexArrayState,
  VertexBufferState,
  WorldState,
  decodeImageComponents,
  imageFormatComponents,
  type Object3DState,
} from "./state.ts";

const M3G_ID = [0xab, 0x4a, 0x53, 0x52, 0x31, 0x38, 0x34, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_ID = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

class M3gLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "M3gLoadError";
  }
}

function fail(message: string): never {
  throw new M3gLoadError(message);
}

class ByteReader {
  readonly data: Uint8Array;
  readonly view: DataView;
  readonly end: number;
  position: number;

  constructor(data: Uint8Array, start = 0, end = data.length) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.position = start;
    this.end = end;
    if (start < 0 || end > data.length || start > end) fail("字节读取范围非法");
  }

  get remaining(): number {
    return this.end - this.position;
  }

  need(count: number, what: string): void {
    if (count < 0 || this.position + count > this.end) fail(`${what}：数据提前结束`);
  }

  u8(what = "Byte"): number {
    this.need(1, what);
    const value = this.data[this.position] ?? 0;
    this.position += 1;
    return value;
  }

  i16(what = "Int16"): number {
    this.need(2, what);
    const value = this.view.getInt16(this.position, true);
    this.position += 2;
    return value;
  }

  u16(what = "UInt16"): number {
    this.need(2, what);
    const value = this.view.getUint16(this.position, true);
    this.position += 2;
    return value;
  }

  i32(what = "Int32"): number {
    this.need(4, what);
    const value = this.view.getInt32(this.position, true);
    this.position += 4;
    return value;
  }

  u32(what = "UInt32"): number {
    this.need(4, what);
    const value = this.view.getUint32(this.position, true);
    this.position += 4;
    return value;
  }

  f32(what = "Float32"): number {
    this.need(4, what);
    const value = Math.fround(this.view.getFloat32(this.position, true));
    this.position += 4;
    if (!Number.isFinite(value)) fail(`${what}：非法浮点值`);
    return value;
  }

  bool(what = "Boolean"): boolean {
    const value = this.u8(what);
    if (value !== 0 && value !== 1) fail(`${what}：布尔值只能是 0/1`);
    return value === 1;
  }

  string(what = "String"): string {
    const start = this.position;
    let end = start;
    while (end < this.end && (this.data[end] ?? 0) !== 0) end += 1;
    if (end >= this.end) fail(`${what}：字符串缺少终止符`);
    this.position = end + 1;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(this.data.subarray(start, end));
    } catch {
      fail(`${what}：UTF-8 字符串非法`);
    }
  }

  bytes(count: number, what = "Byte[]"): Uint8Array {
    if (count < 0) fail(`${what}：长度为负`);
    this.need(count, what);
    const out = this.data.slice(this.position, this.position + count);
    this.position += count;
    return out;
  }

  subReader(length: number, what = "对象数据"): ByteReader {
    if (length < 0 || this.position + length > this.end) fail(`${what}：长度越界`);
    const sub = new ByteReader(this.data, this.position, this.position + length);
    this.position += length;
    return sub;
  }

  peekBytes(count: number): Uint8Array {
    return this.data.subarray(this.position, this.position + count);
  }
}

function adler32(data: Uint8Array, start = 0, end: number = data.length): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = start; i < end; i += 1) {
    s1 = (s1 + (data[i] ?? 0)) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function inflateZlib(data: Uint8Array, expectedSize: number): Uint8Array {
  if (data.length < 6) fail("ZLib 数据过短");
  const cmf = data[0] ?? 0;
  const flg = data[1] ?? 0;
  if ((cmf & 0x0f) !== 8) fail("不支持的 ZLib 压缩方法");
  if (((cmf << 8) | flg) % 31 !== 0) fail("ZLib 头校验失败");
  if ((flg & 0x20) !== 0) fail("ZLib 预设字典不受支持");
  const body = data.subarray(2, data.length - 4);
  let out: Uint8Array;
  try {
    out = inflateRaw(body, expectedSize);
  } catch (error) {
    fail(`ZLib 解压失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (expectedSize > 0 && out.length !== expectedSize) {
    fail(`ZLib 解压长度不符：${out.length} != ${expectedSize}`);
  }
  const trailer = data.subarray(data.length - 4);
  const expected =
    (((trailer[0] ?? 0) << 24) | ((trailer[1] ?? 0) << 16) | ((trailer[2] ?? 0) << 8) | (trailer[3] ?? 0)) >>> 0;
  if (adler32(out, 0, out.length) !== expected) fail("ZLib 数据校验失败");
  return out;
}

interface Entry {
  kind: string;
  handle: number;
  state: Object3DState | null;
}

const KINDS: Record<number, string> = {
  0: "Header",
  1: "AnimationController",
  2: "AnimationTrack",
  3: "Appearance",
  4: "Background",
  5: "Camera",
  6: "CompositingMode",
  7: "Fog",
  8: "PolygonMode",
  9: "Group",
  10: "Image2D",
  11: "TriangleStripArray",
  12: "Light",
  13: "Material",
  14: "Mesh",
  15: "MorphingMesh",
  16: "SkinnedMesh",
  17: "Texture2D",
  18: "Sprite3D",
  19: "KeyframeSequence",
  20: "VertexArray",
  21: "VertexBuffer",
  22: "World",
  0xff: "External",
};

const SUPER_KINDS: Record<string, ReadonlySet<string>> = {
  Object3D: new Set([
    "AnimationController", "AnimationTrack", "Appearance", "Background", "Camera", "CompositingMode", "Fog",
    "PolygonMode", "Group", "Image2D", "TriangleStripArray", "Light", "Material", "Mesh", "MorphingMesh",
    "SkinnedMesh", "Texture2D", "Sprite3D", "KeyframeSequence", "VertexArray", "VertexBuffer", "World",
  ]),
  Transformable: new Set([
    "Camera", "Group", "Light", "Mesh", "MorphingMesh", "SkinnedMesh", "Sprite3D", "Texture2D", "World",
  ]),
  Node: new Set(["Camera", "Group", "Light", "Mesh", "MorphingMesh", "SkinnedMesh", "Sprite3D", "World"]),
  Group: new Set(["Group", "World"]),
  Mesh: new Set(["Mesh", "MorphingMesh", "SkinnedMesh"]),
  IndexBuffer: new Set(["TriangleStripArray"]),
  Texture2D: new Set(["Texture2D"]),
  Image2D: new Set(["Image2D"]),
  Camera: new Set(["Camera"]),
  Background: new Set(["Background"]),
  Material: new Set(["Material"]),
  Appearance: new Set(["Appearance"]),
  PolygonMode: new Set(["PolygonMode"]),
  CompositingMode: new Set(["CompositingMode"]),
  Fog: new Set(["Fog"]),
  Light: new Set(["Light"]),
  VertexBuffer: new Set(["VertexBuffer"]),
  VertexArray: new Set(["VertexArray"]),
  KeyframeSequence: new Set(["KeyframeSequence"]),
  AnimationController: new Set(["AnimationController"]),
  AnimationTrack: new Set(["AnimationTrack"]),
};

function kindMatches(actual: string, expected: string): boolean {
  return SUPER_KINDS[expected]?.has(actual) ?? actual === expected;
}

function classForKind(kind: string): string {
  return kind === "Sprite3D" ? "Sprite3D" : kind;
}

function createState(kind: string, handle: number): Object3DState {
  switch (kind) {
    case "AnimationController": return new AnimationControllerState(handle);
    case "AnimationTrack": return new AnimationTrackState(handle, null, 256);
    case "Appearance": return new AppearanceState(handle);
    case "Background": return new BackgroundState(handle);
    case "Camera": return new CameraState(handle);
    case "CompositingMode": return new CompositingModeState(handle);
    case "Fog": return new FogState(handle);
    case "PolygonMode": return new PolygonModeState(handle);
    case "Group": return new GroupState(handle);
    case "Image2D": return new Image2DState(handle, 100, 1, 1, true);
    case "TriangleStripArray": return new IndexBufferState(handle, []);
    case "Light": return new LightState(handle);
    case "Material": return new MaterialState(handle);
    case "Mesh": return new MeshState(handle);
    case "MorphingMesh": return new MorphingMeshState(handle);
    case "SkinnedMesh": return new SkinnedMeshState(handle);
    case "Texture2D": return new Texture2DState(handle);
    case "Sprite3D": return new Sprite3DState(handle);
    case "KeyframeSequence": return new KeyframeSequenceState(handle, 1, 1, 176);
    case "VertexArray": return new VertexArrayState(handle, 1, 2, 1);
    case "VertexBuffer": return new VertexBufferState(handle);
    case "World": return new WorldState(handle);
    default: fail(`未知 M3G 对象类型：${kind}`);
  }
}

function readObject3D(reader: ByteReader, state: Object3DState, objects: Entry[], referenced: Set<number>): void {
  state.userID = reader.u32("userID") | 0;
  const animationTrackCount = reader.u32("animationTrackCount");
  if (animationTrackCount > 65535) fail("animationTracks 数量过大");
  for (let i = 0; i < animationTrackCount; i += 1) {
    const track = readRef(reader, objects, referenced, "AnimationTrack", "animationTrack");
    state.animationTracks.push(track.state as AnimationTrackState);
  }
  const paramCount = reader.u32("userParameterCount");
  if (paramCount > 4096) fail("userParameterCount 过大");
  const seen = new Set<number>();
  for (let i = 0; i < paramCount; i += 1) {
    const id = reader.u32("parameterID");
    if (seen.has(id)) fail(`重复 userParameterID：${id}`);
    seen.add(id);
    const size = reader.u32("parameterValue.length");
    if (size > 1 << 24) fail("userParameter 长度过大");
    reader.bytes(size, "parameterValue");
  }
  state.userObject = 0;
}

function readVec3(reader: ByteReader, what: string): [number, number, number] {
  return [reader.f32(what), reader.f32(what), reader.f32(what)];
}

function readMatrix(reader: ByteReader): number[] {
  const values: number[] = [];
  for (let i = 0; i < 16; i += 1) values.push(reader.f32("Matrix"));
  return values;
}

function readTransformable(reader: ByteReader, state: TransformableState): void {
  const hasComponent = reader.bool("hasComponentTransform");
  if (hasComponent) {
    state.translation = readVec3(reader, "translation");
    state.scale = readVec3(reader, "scale");
    const angle = reader.f32("orientationAngle");
    const axis = readVec3(reader, "orientationAxis");
    const len = Math.hypot(axis[0], axis[1], axis[2]);
    if (len === 0) {
      if (angle !== 0) fail("orientationAxis 为零但角度非零");
      state.orientation = [0, 0, 0, 1];
    } else {
      const half = ((angle * Math.PI) / 180) * 0.5;
      const s = Math.sin(half) / len;
      state.orientation = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
    }
  } else {
    state.translation = [0, 0, 0];
    state.scale = [1, 1, 1];
    state.orientation = [0, 0, 0, 1];
  }
  const hasGeneral = reader.bool("hasGeneralTransform");
  state.generalTransform = hasGeneral ? readMatrix(reader) : identity();
}

function readNode(reader: ByteReader, state: NodeState, objects: Entry[], referenced: Set<number>): void {
  state.renderingEnabled = reader.bool("enableRendering");
  state.pickingEnabled = reader.bool("enablePicking");
  state.alphaFactor = reader.u8("alphaFactor") / 255;
  state.scope = reader.u32("scope") | 0;
  const hasAlignment = reader.bool("hasAlignment");
  if (hasAlignment) {
    const zTarget = reader.u8("zTarget");
    const yTarget = reader.u8("yTarget");
    const zRef = readRef(reader, objects, referenced, "Node", "zReference");
    const yRef = readRef(reader, objects, referenced, "Node", "yReference");
    if (!((zTarget >= 144 && zTarget <= 148) && (yTarget >= 144 && yTarget <= 148))) {
      fail("Node alignment target 非法");
    }
    state.zTarget = zTarget;
    state.yTarget = yTarget;
    state.zRef = zRef.state as NodeState;
    state.yRef = yRef.state as NodeState;
  } else {
    state.zRef = null;
    state.yRef = null;
    state.zTarget = 144;
    state.yTarget = 144;
  }
}

function readRef<T extends Object3DState>(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): Entry & { state: T };
function readRef(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): Entry;
function readRef(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): Entry {
  const index = reader.u32(what);
  if (index === 0) return { kind: "Null", handle: 0, state: null };
  if (index >= objects.length) fail(`${what}：对象引用越界 ${index}/${objects.length - 1}`);
  const entry = objects[index]!;
  if (!kindMatches(entry.kind, expected)) fail(`${what}：引用了错误类型 ${entry.kind}（期望 ${expected}）`);
  referenced.add(index);
  return entry;
}

function readNullableRef<T extends Object3DState>(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): (Entry & { state: T }) | null {
  const index = reader.u32(what);
  if (index === 0) return null;
  if (index >= objects.length) fail(`${what}：对象引用越界 ${index}/${objects.length - 1}`);
  const entry = objects[index]!;
  if (!kindMatches(entry.kind, expected)) fail(`${what}：引用了错误类型 ${entry.kind}（期望 ${expected}）`);
  referenced.add(index);
  return entry as Entry & { state: T };
}

function readNamedRef<T extends Object3DState>(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): Entry & { state: T } {
  const entry = readNullableRef<T>(reader, objects, referenced, expected, what);
  if (!entry) fail(`${what}：不能为空引用`);
  return entry;
}

function readColorRGB(reader: ByteReader): number {
  const r = reader.u8("ColorRGB.r");
  const g = reader.u8("ColorRGB.g");
  const b = reader.u8("ColorRGB.b");
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function readColorRGBA(reader: ByteReader): number {
  const r = reader.u8("ColorRGBA.r");
  const g = reader.u8("ColorRGBA.g");
  const b = reader.u8("ColorRGBA.b");
  const a = reader.u8("ColorRGBA.a");
  return (((a << 24) | (r << 16) | (g << 8) | b) >>> 0);
}

function parseObjectData(
  kind: string,
  reader: ByteReader,
  state: Object3DState,
  objects: Entry[],
  referenced: Set<number>,
  context: LoadContext,
): void {
  readObject3D(reader, state, objects, referenced);
  if (kind === "Texture2D" || SUPER_KINDS.Transformable!.has(kind)) {
    readTransformable(reader, state as TransformableState);
  }
  if (SUPER_KINDS.Node!.has(kind)) {
    readNode(reader, state as NodeState, objects, referenced);
    readNodeChildData(kind, reader, state as NodeState, objects, referenced, context);
  } else {
    readObjectChildData(kind, reader, state, objects, referenced, context);
  }
}

function readNodeChildData(
  kind: string,
  reader: ByteReader,
  state: NodeState,
  objects: Entry[],
  referenced: Set<number>,
  context: LoadContext,
): void {
  void context;
  if (kind === "Group" || kind === "World") {
    const children = readObjectArray(reader, objects, referenced, "Node", "children");
    const group = state as GroupState;
    for (const entry of children) {
      const child = entry.state as NodeState;
      if (child === group) fail("Group 不能把自身作为子节点");
      if (child.parent) fail("Node 已有父节点");
      group.children.push(child);
      child.parent = group;
    }
  }
  if (kind === "Mesh" || kind === "MorphingMesh" || kind === "SkinnedMesh") {
    const vb = readNamedRef<VertexBufferState>(reader, objects, referenced, "VertexBuffer", "vertexBuffer");
    const submeshCount = reader.u32("submeshCount");
    if (submeshCount === 0 || submeshCount > 65535) fail("Mesh submeshCount 非法");
    const mesh = state as MeshState;
    mesh.vertexBuffer = vb.state;
    mesh.submeshes = [];
    for (let i = 0; i < submeshCount; i += 1) {
      const ib = readNamedRef<IndexBufferState>(reader, objects, referenced, "IndexBuffer", "indexBuffer");
      const app = readNullableRef<AppearanceState>(reader, objects, referenced, "Appearance", "appearance");
      mesh.submeshes.push({ indexBuffer: ib.state, appearance: app?.state ?? null });
    }
  }
  switch (kind) {
    case "Camera": {
      const camera = state as CameraState;
      const projectionType = reader.u8("projectionType");
      if (projectionType === 48) {
        camera.projectionType = 48;
        camera.projectionMatrix = readMatrix(reader);
        camera.projectionParams = null;
      } else if (projectionType === 49 || projectionType === 50) {
        const fovy = reader.f32("fovy");
        const aspect = reader.f32("aspectRatio");
        const near = reader.f32("near");
        const far = reader.f32("far");
        if (!(fovy > 0 && aspect > 0 && near > 0 && far > 0)) fail("Camera 投影参数非法");
        if (projectionType === 50 && fovy >= 180) fail("Camera fovy 超界");
        camera.projectionType = projectionType;
        camera.projectionParams = [fovy, aspect, near, far];
        camera.projectionMatrix =
          projectionType === 49 ? cameraParallel(fovy, aspect, near, far) : cameraPerspective(fovy, aspect, near, far);
      } else {
        fail(`Camera projectionType 非法：${projectionType}`);
      }
      break;
    }
    case "Light": {
      const light = state as LightState;
      light.attenuationConstant = reader.f32("attenuationConstant");
      light.attenuationLinear = reader.f32("attenuationLinear");
      light.attenuationQuadratic = reader.f32("attenuationQuadratic");
      light.color = readColorRGB(reader);
      const mode = reader.u8("mode");
      if (mode < 128 || mode > 131) fail(`Light mode 非法：${mode}`);
      light.mode = mode;
      light.intensity = reader.f32("intensity");
      light.spotAngle = reader.f32("spotAngle");
      light.spotExponent = reader.f32("spotExponent");
      break;
    }
    case "MorphingMesh": {
      const morph = state as MorphingMeshState;
      const count = reader.u32("morphTargetCount");
      if (count === 0 || count > 65535) fail("MorphingMesh morphTargetCount 非法");
      morph.morphTargets = [];
      morph.weights = [];
      for (let i = 0; i < count; i += 1) {
        const target = readNamedRef<VertexBufferState>(reader, objects, referenced, "VertexBuffer", "morphTarget");
        const initialWeight = reader.f32("initialWeight");
        morph.morphTargets.push({ vertexBuffer: target.state, initialWeight });
        morph.weights.push(initialWeight);
      }
      break;
    }
    case "SkinnedMesh": {
      const skinned = state as SkinnedMeshState;
      const skeleton = readNamedRef<GroupState>(reader, objects, referenced, "Group", "skeleton");
      if (skeleton.kind === "World") fail("SkinnedMesh skeleton 不能是 World");
      skinned.skeleton = skeleton.state;
      const count = reader.u32("transformReferenceCount");
      if (count > 1 << 20) fail("SkinnedMesh transformReferenceCount 过大");
      skinned.boneRefs = [];
      const maxVertices = skinned.vertexBuffer?.vertexCount() ?? 0;
      for (let i = 0; i < count; i += 1) {
        const node = readNamedRef<NodeState>(reader, objects, referenced, "Node", "transformNode");
        const firstVertex = reader.u32("firstVertex");
        const vertexCount = reader.u32("vertexCount");
        const weight = reader.i32("weight");
        if (firstVertex + vertexCount > maxVertices) fail("SkinnedMesh 顶点范围越界");
        skinned.boneRefs.push({ node: node.state, firstVertex, vertexCount, weight });
      }
      break;
    }
    case "Sprite3D": {
      const sprite = state as Sprite3DState;
      const image = readNamedRef<Image2DState>(reader, objects, referenced, "Image2D", "image");
      const app = readNullableRef<AppearanceState>(reader, objects, referenced, "Appearance", "appearance");
      const scaled = reader.bool("isScaled");
      const cropX = reader.i32("cropX");
      const cropY = reader.i32("cropY");
      const cropW = reader.i32("cropWidth");
      const cropH = reader.i32("cropHeight");
      if (cropW < 0 || cropH < 0) fail("Sprite3D 裁剪尺寸不能为负");
      sprite.image = image.state;
      sprite.appearance = app?.state ?? null;
      sprite.scaled = scaled;
      sprite.crop = [cropX, cropY, cropW, cropH];
      break;
    }
    case "World": {
      const world = state as WorldState;
      const camera = readNullableRef<CameraState>(reader, objects, referenced, "Camera", "activeCamera");
      const background = readNullableRef<BackgroundState>(reader, objects, referenced, "Background", "background");
      world.activeCamera = camera?.state ?? null;
      world.background = background?.state ?? null;
      break;
    }
    default:
      break;
  }
}

function readObjectArray(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  expected: string,
  what: string,
): Entry[] {
  const count = reader.u32(`${what}.length`);
  if (count > 1 << 20) fail(`${what} 数量过大`);
  const out: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(readNamedRef(reader, objects, referenced, expected, what));
  }
  return out;
}

function readObjectChildData(
  kind: string,
  reader: ByteReader,
  state: Object3DState,
  objects: Entry[],
  referenced: Set<number>,
  context: LoadContext,
): void {
  void context;
  switch (kind) {
    case "AnimationController": {
      const controller = state as AnimationControllerState;
      controller.speed = reader.f32("speed");
      controller.weight = reader.f32("weight");
      controller.activeIntervalStart = reader.i32("activeIntervalStart");
      controller.activeIntervalEnd = reader.i32("activeIntervalEnd");
      if (controller.activeIntervalStart > controller.activeIntervalEnd) fail("AnimationController 活动区间非法");
      controller.referenceSequenceTime = reader.f32("referenceSequenceTime");
      controller.referenceWorldTime = reader.i32("referenceWorldTime");
      break;
    }
    case "AnimationTrack": {
      const track = state as AnimationTrackState;
      const sequence = readNamedRef<KeyframeSequenceState>(reader, objects, referenced, "KeyframeSequence", "keyframeSequence");
      const controller = readNullableRef<AnimationControllerState>(reader, objects, referenced, "AnimationController", "animationController");
      const property = reader.u32("propertyID");
      if (property < 256 || property > 276) fail(`AnimationTrack propertyID 非法：${property}`);
      track.keyframeSequence = sequence.state;
      track.controller = controller?.state ?? null;
      track.property = property;
      break;
    }
    case "Appearance": {
      const appearance = state as AppearanceState;
      appearance.layer = reader.u8("layer");
      const compositing = readNullableRef<CompositingModeState>(reader, objects, referenced, "CompositingMode", "compositingMode");
      const fog = readNullableRef<FogState>(reader, objects, referenced, "Fog", "fog");
      const polygon = readNullableRef<PolygonModeState>(reader, objects, referenced, "PolygonMode", "polygonMode");
      const material = readNullableRef<MaterialState>(reader, objects, referenced, "Material", "material");
      const textures = readObjectArray(reader, objects, referenced, "Texture2D", "textures");
      if (textures.length > MAX_TEXTURE_UNITS) fail("Appearance 纹理单元数超过实现上限");
      appearance.compositingMode = compositing?.state ?? null;
      appearance.fog = fog?.state ?? null;
      appearance.polygonMode = polygon?.state ?? null;
      appearance.material = material?.state ?? null;
      appearance.textures = [null, null];
      for (let i = 0; i < textures.length; i += 1) appearance.textures[i] = textures[i]!.state as Texture2DState;
      break;
    }
    case "Background": {
      const background = state as BackgroundState;
      background.color = readColorRGBA(reader);
      const image = readNullableRef<Image2DState>(reader, objects, referenced, "Image2D", "backgroundImage");
      const modeX = reader.u8("backgroundImageModeX");
      const modeY = reader.u8("backgroundImageModeY");
      if ((modeX !== 32 && modeX !== 33) || (modeY !== 32 && modeY !== 33)) fail("Background imageMode 非法");
      background.image = image?.state ?? null;
      background.modeX = modeX;
      background.modeY = modeY;
      background.crop = [
        reader.i32("cropX"),
        reader.i32("cropY"),
        reader.i32("cropWidth"),
        reader.i32("cropHeight"),
      ];
      if (background.crop[2] < 0 || background.crop[3] < 0) fail("Background 裁剪尺寸非法");
      background.depthClearEnabled = reader.bool("depthClearEnabled");
      background.colorClearEnabled = reader.bool("colorClearEnabled");
      break;
    }
    case "CompositingMode": {
      const compositing = state as CompositingModeState;
      compositing.depthTest = reader.bool("depthTestEnabled");
      compositing.depthWrite = reader.bool("depthWriteEnabled");
      compositing.colorWrite = reader.bool("colorWriteEnabled");
      compositing.alphaWrite = reader.bool("alphaWriteEnabled");
      const blending = reader.u8("blending");
      if (blending < 64 || blending > 68) fail(`CompositingMode blending 非法：${blending}`);
      compositing.blending = blending;
      compositing.alphaThreshold = reader.u8("alphaThreshold") / 255;
      compositing.depthOffsetFactor = reader.f32("depthOffsetFactor");
      compositing.depthOffsetUnits = reader.f32("depthOffsetUnits");
      break;
    }
    case "Fog": {
      const fog = state as FogState;
      fog.color = readColorRGB(reader);
      const mode = reader.u8("mode");
      if (mode !== 80 && mode !== 81) fail(`Fog mode 非法：${mode}`);
      fog.mode = mode;
      if (mode === 80) {
        fog.density = reader.f32("density");
        if (fog.density < 0) fail("Fog density 非法");
      } else {
        fog.near = reader.f32("near");
        fog.far = reader.f32("far");
        if (fog.near < 0 || fog.far <= fog.near) fail("Fog near/far 非法");
      }
      break;
    }
    case "PolygonMode": {
      const polygon = state as PolygonModeState;
      const culling = reader.u8("culling");
      const shading = reader.u8("shading");
      const winding = reader.u8("winding");
      if (culling < 160 || culling > 162) fail("PolygonMode culling 非法");
      if (shading !== 164 && shading !== 165) fail("PolygonMode shading 非法");
      if (winding !== 168 && winding !== 169) fail("PolygonMode winding 非法");
      polygon.culling = culling;
      polygon.shading = shading;
      polygon.winding = winding;
      polygon.twoSidedLighting = reader.bool("twoSidedLightingEnabled");
      polygon.localCameraLighting = reader.bool("localCameraLightingEnabled");
      polygon.perspectiveCorrection = reader.bool("perspectiveCorrectionEnabled");
      break;
    }
    case "Image2D": {
      const image = state as Image2DState;
      const format = reader.u8("format");
      const comps = imageFormatComponents(format);
      if (comps === 0) fail(`Image2D format 非法：${format}`);
      const mutable = reader.bool("isMutable");
      const width = reader.u32("width");
      const height = reader.u32("height");
      if (width === 0 || height === 0 || width > 4096 || height > 4096) fail("Image2D 尺寸非法");
      if ((width * height) > (1 << 24)) fail("Image2D 像素数过大");
      image.format = format;
      image.width = width;
      image.height = height;
      image.mutable = mutable;
      if (mutable) {
        image.pixels = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < image.pixels.length; i += 4) {
          image.pixels[i] = 255;
          image.pixels[i + 1] = 255;
          image.pixels[i + 2] = 255;
          image.pixels[i + 3] = 255;
        }
      } else {
        const paletteLength = reader.u32("palette.length");
        if (paletteLength > 256 * 4) fail("Image2D 调色板过大");
        const palette = reader.bytes(paletteLength, "palette");
        const pixelLength = reader.u32("pixels.length");
        if (pixelLength > width * height * comps && paletteLength === 0) fail("Image2D 像素数据过长");
        if (paletteLength > 0 && pixelLength > width * height) fail("Image2D 索引像素数据过长");
        const pixels = reader.bytes(pixelLength, "pixels");
        const needed = paletteLength > 0 ? width * height : width * height * comps;
        if (pixelLength < needed) fail("Image2D 像素数据不足");
        if (paletteLength > 0 && paletteLength % comps !== 0) fail("Image2D 调色板长度非法");
        image.pixels = decodeImageComponents(format, width, height, pixels, paletteLength > 0 ? palette : undefined);
      }
      break;
    }
    case "TriangleStripArray": {
      const indexBuffer = state as IndexBufferState;
      const encoding = reader.u8("encoding");
      const explicit = (encoding & 0x80) !== 0;
      const widthCode = encoding & 0x7f;
      if (widthCode !== 0 && widthCode !== 1 && widthCode !== 2) fail(`TriangleStripArray encoding 非法：${encoding}`);
      let explicitIndices: number[] = [];
      let startIndex = 0;
      if (explicit) {
        const count = reader.u32("indices.length");
        if (count > 65535 * 8) fail("TriangleStripArray 索引数量过大");
        for (let i = 0; i < count; i += 1) {
          let value: number;
          if (widthCode === 0) value = reader.u32("indices");
          else if (widthCode === 1) value = reader.u8("indices");
          else value = reader.u16("indices");
          if (value > 65535) fail("TriangleStripArray 索引越界");
          explicitIndices.push(value);
        }
      } else {
        startIndex = widthCode === 0 ? reader.u32("startIndex") : widthCode === 1 ? reader.u8("startIndex") : reader.u16("startIndex");
        if (startIndex > 65535) fail("TriangleStripArray 起始索引越界");
      }
      const stripCount = reader.u32("stripLengths.length");
      if (stripCount === 0 || stripCount > 1 << 20) fail("TriangleStripArray stripLengths 非法");
      const stripLengths: number[] = [];
      for (let i = 0; i < stripCount; i += 1) {
        const len = reader.u32("stripLengths");
        if (len < 3) fail("TriangleStripArray strip 长度非法");
        stripLengths.push(len);
      }
      const total = stripLengths.reduce((sum, value) => sum + value, 0);
      const sequences: number[][] = [];
      if (explicit) {
        if (explicitIndices.length < total) fail("TriangleStripArray 索引数据不足");
        let offset = 0;
        for (const len of stripLengths) {
          sequences.push(explicitIndices.slice(offset, offset + len));
          offset += len;
        }
      } else {
        let nextIndex = startIndex;
        for (const len of stripLengths) {
          const seq: number[] = [];
          for (let i = 0; i < len; i += 1) {
            if (nextIndex > 65535) fail("TriangleStripArray 隐式索引越界");
            seq.push(nextIndex);
            nextIndex += 1;
          }
          sequences.push(seq);
        }
      }
      const triangles: number[] = [];
      for (const seq of sequences) {
        for (let i = 0; i + 2 < seq.length; i += 1) {
          if (i % 2 === 0) triangles.push(seq[i]!, seq[i + 1]!, seq[i + 2]!);
          else triangles.push(seq[i + 1]!, seq[i]!, seq[i + 2]!);
        }
      }
      indexBuffer.triangles = triangles;
      break;
    }
    case "KeyframeSequence": {
      const sequence = state as KeyframeSequenceState;
      const interpolation = reader.u8("interpolation");
      if (interpolation < 176 || interpolation > 180) fail(`KeyframeSequence interpolation 非法：${interpolation}`);
      const repeatMode = reader.u8("repeatMode");
      if (repeatMode !== 192 && repeatMode !== 193) fail(`KeyframeSequence repeatMode 非法：${repeatMode}`);
      const encoding = reader.u8("encoding");
      if (encoding !== 0 && encoding !== 1 && encoding !== 2) fail(`KeyframeSequence encoding 非法：${encoding}`);
      const duration = reader.u32("duration");
      if (duration === 0 || duration > 0x7fffffff) fail("KeyframeSequence duration 非法");
      const validFirst = reader.u32("validRangeFirst");
      const validLast = reader.u32("validRangeLast");
      const componentCount = reader.u32("componentCount");
      const keyframeCount = reader.u32("keyframeCount");
      if (componentCount === 0 || componentCount > 16) fail("KeyframeSequence componentCount 非法");
      if (keyframeCount === 0 || keyframeCount > 1 << 20) fail("KeyframeSequence keyframeCount 非法");
      if (validFirst > validLast || validLast >= keyframeCount) fail("KeyframeSequence validRange 非法");
      if ((interpolation === 177 || interpolation === 179) && componentCount !== 4) {
        fail("SLERP/SQUAD 只支持 4 分量关键帧");
      }
      const times: number[] = [];
      const values: number[][] = [];
      if (encoding === 0) {
        for (let k = 0; k < keyframeCount; k += 1) {
          times.push(reader.u32("keyframe time"));
          const vec: number[] = [];
          for (let c = 0; c < componentCount; c += 1) vec.push(reader.f32("keyframe value"));
          values.push(vec);
        }
      } else {
        const bias: number[] = [];
        const scale: number[] = [];
        for (let c = 0; c < componentCount; c += 1) bias.push(reader.f32("vectorBias"));
        for (let c = 0; c < componentCount; c += 1) scale.push(reader.f32("vectorScale"));
        const denom = encoding === 1 ? 255 : 65535;
        for (let k = 0; k < keyframeCount; k += 1) {
          times.push(reader.u32("keyframe time"));
          const vec: number[] = [];
          for (let c = 0; c < componentCount; c += 1) {
            const raw = encoding === 1 ? reader.u8("keyframe byte") : reader.u16("keyframe short");
            vec.push((bias[c] ?? 0) + (scale[c] ?? 0) * (raw / denom));
          }
          values.push(vec);
        }
      }
      sequence.interpolation = interpolation;
      sequence.repeatMode = repeatMode;
      sequence.duration = duration;
      sequence.validRangeFirst = validFirst;
      sequence.validRangeLast = validLast;
      sequence.numComponents = componentCount;
      sequence.numKeyframes = keyframeCount;
      sequence.keyTimes = times;
      sequence.keyValues = values;
      break;
    }
    case "Material": {
      const material = state as MaterialState;
      material.ambient = readColorRGB(reader);
      material.diffuse = readColorRGBA(reader);
      material.emissive = readColorRGB(reader);
      material.specular = readColorRGB(reader);
      material.shininess = reader.f32("shininess");
      if (material.shininess < 0 || material.shininess > 128) fail("Material shininess 非法");
      material.vertexColorTracking = reader.bool("vertexColorTrackingEnabled");
      break;
    }
    case "Texture2D": {
      const texture = state as Texture2DState;
      const image = readNamedRef<Image2DState>(reader, objects, referenced, "Image2D", "image");
      if (!image.state) fail("Texture2D image 为空");
      const isPow2 = (value: number): boolean => value > 0 && (value & (value - 1)) === 0;
      if (!isPow2(image.state.width) || !isPow2(image.state.height)) fail("Texture2D 图像尺寸必须是 2 的幂");
      if (image.state.width > 2048 || image.state.height > 2048) fail("Texture2D 图像尺寸超过上限");
      texture.image = image.state;
      texture.blendColor = readColorRGB(reader) & 0xffffff;
      const blending = reader.u8("blending");
      if (blending < 224 || blending > 228) fail("Texture2D blending 非法");
      const wrapS = reader.u8("wrappingS");
      const wrapT = reader.u8("wrappingT");
      if ((wrapS !== 240 && wrapS !== 241) || (wrapT !== 240 && wrapT !== 241)) fail("Texture2D wrapping 非法");
      const levelFilter = reader.u8("levelFilter");
      const imageFilter = reader.u8("imageFilter");
      if ((levelFilter !== 208 && levelFilter !== 209 && levelFilter !== 210) || (imageFilter !== 209 && imageFilter !== 210)) {
        fail("Texture2D filter 非法");
      }
      texture.blending = blending;
      texture.wrapS = wrapS;
      texture.wrapT = wrapT;
      texture.levelFilter = levelFilter;
      texture.imageFilter = imageFilter;
      break;
    }
    case "VertexArray": {
      const array = state as VertexArrayState;
      const componentSize = reader.u8("componentSize");
      const componentCount = reader.u8("componentCount");
      const encoding = reader.u8("encoding");
      const vertexCount = reader.u16("vertexCount");
      if (componentSize !== 1 && componentSize !== 2) fail("VertexArray componentSize 非法");
      if (componentCount < 2 || componentCount > 4) fail("VertexArray componentCount 非法");
      if (encoding !== 0 && encoding !== 1) fail("VertexArray encoding 非法");
      if (vertexCount === 0) fail("VertexArray vertexCount 非法");
      const data = new Int32Array(vertexCount * componentCount);
      if (encoding === 0) {
        for (let v = 0; v < vertexCount; v += 1) {
          for (let c = 0; c < componentCount; c += 1) {
            const raw = componentSize === 1 ? reader.u8("vertex component") : reader.i16("vertex component");
            data[v * componentCount + c] = componentSize === 1 ? signedByte(raw) : raw;
          }
        }
      } else {
        const accumulators = new Array<number>(componentCount).fill(0);
        for (let v = 0; v < vertexCount; v += 1) {
          for (let c = 0; c < componentCount; c += 1) {
            if (componentSize === 1) {
              const raw = reader.u8("vertex delta");
              accumulators[c] = ((accumulators[c] ?? 0) + raw) & 0xff;
              data[v * componentCount + c] = signedByte(accumulators[c] ?? 0);
            } else {
              const raw = reader.i16("vertex delta") & 0xffff;
              accumulators[c] = ((accumulators[c] ?? 0) + raw) & 0xffff;
              data[v * componentCount + c] = signedShort(accumulators[c] ?? 0);
            }
          }
        }
      }
      array.componentSize = componentSize;
      array.numComponents = componentCount;
      array.numVertices = vertexCount;
      array.data = data;
      break;
    }
    case "VertexBuffer": {
      const buffer = state as VertexBufferState;
      buffer.defaultColor = readColorRGBA(reader) | 0;
      const positions = readNullableRef<VertexArrayState>(reader, objects, referenced, "VertexArray", "positions");
      buffer.positionBias = readVec3(reader, "positionBias");
      buffer.positionScale = reader.f32("positionScale");
      const normals = readNullableRef<VertexArrayState>(reader, objects, referenced, "VertexArray", "normals");
      const colors = readNullableRef<VertexArrayState>(reader, objects, referenced, "VertexArray", "colors");
      const texCoordCount = reader.u32("texcoordArrayCount");
      if (texCoordCount > MAX_TEXTURE_UNITS) fail("VertexBuffer 纹理坐标数组数超过实现上限");
      const texEntries: Array<{ array: VertexArrayState; scale: number; bias: [number, number, number] } | null> = new Array(8).fill(null);
      for (let i = 0; i < texCoordCount; i += 1) {
        const texCoord = readNamedRef<VertexArrayState>(reader, objects, referenced, "VertexArray", "texCoords");
        const bias = readVec3(reader, "texCoordBias");
        const scale = reader.f32("texCoordScale");
        if (texCoord.state.numComponents !== 2 && texCoord.state.numComponents !== 3) fail("VertexBuffer texCoords 分量数非法");
        if (texCoord.state.numComponents === 2 && bias[2] !== 0) fail("2 分量纹理坐标的 bias[2] 必须为 0");
        texEntries[i] = { array: texCoord.state, scale, bias };
      }
      if (positions && positions.state.numComponents !== 3) fail("VertexBuffer positions 必须是 3 分量");
      if (normals && normals.state.numComponents !== 3) fail("VertexBuffer normals 必须是 3 分量");
      if (colors && (colors.state.componentSize !== 1 || (colors.state.numComponents !== 3 && colors.state.numComponents !== 4))) {
        fail("VertexBuffer colors 必须是 8-bit 3/4 分量");
      }
      const allArrays: Array<VertexArrayState | null> = [
        positions?.state ?? null,
        normals?.state ?? null,
        colors?.state ?? null,
        ...texEntries.slice(0, texCoordCount).map((entry) => entry?.array ?? null),
      ];
      const counts = new Set(allArrays.filter((array): array is VertexArrayState => array !== null).map((array) => array.numVertices));
      if (counts.size > 1) fail("VertexBuffer 各顶点数组长度不一致");
      buffer.positions = positions?.state ?? null;
      buffer.normals = normals?.state ?? null;
      buffer.colors = colors?.state ?? null;
      buffer.texCoords = texEntries;
      break;
    }
    default:
      break;
  }
}

interface LoadContext {
  readonly runtime: Runtime;
  readonly activeResources: Set<string>;
  readonly resourceCache: Map<string, Entry>;
  readonly basePath: string | null;
  readonly allowRelative: boolean;
}

interface ParsedRoots {
  readonly roots: Entry[];
}

function readSection(reader: ByteReader): { scheme: number; uncompressedLength: number; objects: Uint8Array } {
  const start = reader.position;
  const scheme = reader.u8("CompressionScheme");
  if (scheme !== 0 && scheme !== 1) fail(`不支持的 CompressionScheme：${scheme}`);
  const totalLength = reader.u32("TotalSectionLength");
  const uncompressedLength = reader.u32("UncompressedLength");
  if (totalLength < 13) fail("TotalSectionLength 小于 13");
  const objectsLength = totalLength - 13;
  if (reader.position + objectsLength + 4 > reader.end) fail("section 数据越过文件末尾");
  const compressed = reader.bytes(objectsLength, "section objects");
  const checksumPosition = reader.position;
  const storedChecksum = reader.u32("Checksum");
  const calculated = adler32(reader.data, start, checksumPosition);
  if (calculated !== storedChecksum) fail(`section 校验和错误：${calculated.toString(16)} != ${storedChecksum.toString(16)}`);
  let objects: Uint8Array;
  if (scheme === 0) {
    if (compressed.length !== uncompressedLength) fail("未压缩 section 的 UncompressedLength 不符");
    objects = compressed;
  } else {
    objects = inflateZlib(compressed, uncompressedLength);
  }
  return { scheme, uncompressedLength, objects };
}

function parseHeaderData(data: ByteReader): {
  versionMajor: number;
  versionMinor: number;
  hasExternalReferences: boolean;
  totalFileSize: number;
  approximateContentSize: number;
  authoringField: string;
} {
  const versionMajor = data.u8("versionMajor");
  const versionMinor = data.u8("versionMinor");
  const hasExternalReferences = data.bool("hasExternalReferences");
  const totalFileSize = data.u32("TotalFileSize");
  const approximateContentSize = data.u32("ApproximateContentSize");
  const authoringField = data.string("AuthoringField");
  return { versionMajor, versionMinor, hasExternalReferences, totalFileSize, approximateContentSize, authoringField };
}

function parseObjectChunk(
  reader: ByteReader,
  objects: Entry[],
  referenced: Set<number>,
  context: LoadContext,
): void {
  const type = reader.u8("ObjectType");
  const kind = KINDS[type];
  if (!kind) fail(`非法 ObjectType：${type}`);
  if (kind === "Header") fail("Header 只能出现在 section 0");
  const length = reader.u32("Object length");
  const data = reader.subReader(length, `${kind} 数据`);
  if (kind === "External") {
    const uri = data.string("External URI");
    if (data.remaining !== 0) fail("External Reference 存在多余数据");
    const resolved = resolveExternal(context, uri);
    objects.push(resolved);
    return;
  }
  const index = objects.length;
  const handle = context.runtime.allocateObject(`javax/microedition/m3g/${classForKind(kind)}`);
  const state = createState(kind, handle);
  context.runtime.setHost(handle, state);
  const entry: Entry = { kind, handle, state };
  objects.push(entry);
  void index;
  parseObjectData(kind, data, state, objects, referenced, context);
  if (data.remaining !== 0) fail(`${kind} 对象有多余 ${data.remaining} 字节数据`);
}

function parseObjectsSection(
  objectsBytes: Uint8Array,
  objects: Entry[],
  referenced: Set<number>,
  context: LoadContext,
): void {
  const reader = new ByteReader(objectsBytes, 0, objectsBytes.length);
  while (reader.remaining > 0) parseObjectChunk(reader, objects, referenced, context);
}

function parseM3gFile(
  runtime: Runtime,
  bytes: Uint8Array,
  offset: number,
  basePath: string | null,
  allowRelative: boolean,
  activeResources: Set<string>,
  resourceCache: Map<string, Entry>,
): ParsedRoots {
  if (offset < 0 || offset >= bytes.length) fail("M3G 数据偏移非法");
  for (let i = 0; i < M3G_ID.length; i += 1) {
    if ((bytes[offset + i] ?? 0) !== M3G_ID[i]) fail("不是 M3G 文件（文件标识错误）");
  }
  const reader = new ByteReader(bytes, offset + M3G_ID.length, bytes.length);
  const headerSection = readSection(reader);
  if (headerSection.scheme !== 0) fail("section 0 必须是未压缩的");
  const headerObjectsReader = new ByteReader(headerSection.objects, 0, headerSection.objects.length);
  if (headerObjectsReader.remaining < 5) fail("Header 对象数据过短");
  const headerType = headerObjectsReader.u8("Header ObjectType");
  if (headerType !== 0) fail("section 0 的第一个对象必须是 Header");
  const headerLength = headerObjectsReader.u32("Header length");
  const headerDataReader = headerObjectsReader.subReader(headerLength, "Header 数据");
  const header = parseHeaderData(headerDataReader);
  if (headerDataReader.remaining !== 0) fail("Header 存在多余数据");
  if (headerObjectsReader.remaining !== 0) fail("section 0 只能包含 Header 对象");
  if (header.versionMajor !== 1 || header.versionMinor !== 0) {
    fail(`不支持的 M3G 版本：${header.versionMajor}.${header.versionMinor}`);
  }
  const fileEnd = offset + header.totalFileSize;
  if (header.totalFileSize < 0 || fileEnd > bytes.length || fileEnd < reader.position) {
    fail("TotalFileSize 与文件长度不一致");
  }
  const objects: Entry[] = [
    { kind: "Null", handle: 0, state: null },
    { kind: "Header", handle: 0, state: null },
  ];
  const referenced = new Set<number>();
  const context: LoadContext = {
    runtime,
    activeResources,
    resourceCache,
    basePath,
    allowRelative,
  };
  const sectionReader = new ByteReader(bytes, reader.position, fileEnd);
  while (sectionReader.remaining > 0) {
    const section = readSection(sectionReader);
    if (section.uncompressedLength === 0) continue;
    parseObjectsSection(section.objects, objects, referenced, context);
  }
  if (sectionReader.remaining !== 0) fail("section 越过 TotalFileSize");
  const roots: Entry[] = [];
  for (let index = 2; index < objects.length; index += 1) {
    const entry = objects[index]!;
    if (!SUPER_KINDS.Object3D!.has(entry.kind) && entry.kind !== "External") continue;
    if (entry.kind === "External") continue;
    if (!referenced.has(index)) roots.push(entry);
  }
  if (roots.length === 0) fail("M3G 文件没有任何根对象");
  return { roots };
}

function normalizeResourcePath(path: string): string {
  const leading = path.startsWith("/");
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > 0) parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `${leading ? "/" : ""}${parts.join("/")}`;
}

function readResourceByName(runtime: Runtime, path: string): Uint8Array | undefined {
  return runtime.readResource(path) ?? runtime.readResource(path.startsWith("/") ? path.slice(1) : `/${path}`);
}

function createPngImageEntry(runtime: Runtime, bytes: Uint8Array): Entry {
  let decoded: { width: number; height: number; pixels: Uint8ClampedArray };
  try {
    decoded = decodePng(bytes);
  } catch (error) {
    fail(`PNG 解码失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const handle = runtime.allocateObject("javax/microedition/m3g/Image2D");
  const state = new Image2DState(handle, 100, decoded.width, decoded.height, false, decoded.pixels);
  runtime.setHost(handle, state);
  return { kind: "Image2D", handle, state };
}

function loadExternalBytes(
  context: LoadContext,
  bytes: Uint8Array,
  resolvedName: string,
): Entry {
  let isPng = bytes.length >= PNG_ID.length;
  if (isPng) {
    for (let i = 0; i < PNG_ID.length; i += 1) {
      if ((bytes[i] ?? 0) !== PNG_ID[i]) { isPng = false; break; }
    }
  }
  if (isPng) return createPngImageEntry(context.runtime, bytes);
  if (bytes.length >= M3G_ID.length) {
    let isM3g = true;
    for (let i = 0; i < M3G_ID.length; i += 1) {
      if ((bytes[i] ?? 0) !== M3G_ID[i]) { isM3g = false; break; }
    }
    if (isM3g) {
      const roots = parseM3gFile(
        context.runtime,
        bytes,
        0,
        resolvedName,
        true,
        context.activeResources,
        context.resourceCache,
      );
      return roots.roots[0]!;
    }
  }
  fail(`外部资源不是 M3G 或 PNG：${resolvedName}`);
}

function resolveExternal(context: LoadContext, uri: string): Entry {
  if (!uri) fail("External Reference URI 为空");
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(uri);
  if (schemeMatch) {
    fail(`不支持加载网络/绝对 URI 资源：${uri}`);
  }
  if (!context.allowRelative) {
    fail(`字节数组加载禁止相对外部引用：${uri}`);
  }
  let resolvedName: string;
  if (uri.startsWith("/")) {
    resolvedName = normalizeResourcePath(uri);
  } else {
    if (!context.basePath) fail(`无法解析相对外部引用：${uri}`);
    const slash = context.basePath.lastIndexOf("/");
    const directory = slash >= 0 ? context.basePath.slice(0, slash + 1) : "";
    resolvedName = normalizeResourcePath(directory + uri);
  }
  const cacheKey = resolvedName.startsWith("/") ? resolvedName : `/${resolvedName}`;
  const cached = context.resourceCache.get(cacheKey);
  if (cached) return cached;
  if (context.activeResources.has(cacheKey)) fail(`外部引用出现循环：${cacheKey}`);
  const bytes = readResourceByName(context.runtime, resolvedName);
  if (!bytes) fail(`找不到外部资源：${resolvedName}`);
  context.activeResources.add(cacheKey);
  try {
    const entry = loadExternalBytes(context, bytes, resolvedName);
    context.resourceCache.set(cacheKey, entry);
    return entry;
  } finally {
    context.activeResources.delete(cacheKey);
  }
}

function loadM3gBytes(runtime: Runtime, bytes: Uint8Array, offset: number, basePath: string | null, allowRelative: boolean): Entry[] {
  const active = new Set<string>();
  if (basePath) active.add(basePath.startsWith("/") ? basePath : `/${basePath}`);
  const roots = parseM3gFile(runtime, bytes, offset, basePath, allowRelative, active, new Map());
  return roots.roots;
}

function objectArrayHandle(runtime: Runtime, roots: readonly Entry[]): number {
  const array = runtime.allocateArray("Ljavax/microedition/m3g/Object3D;", roots.length);
  const values = runtime.arrayAt(array).values;
  for (let i = 0; i < roots.length; i += 1) values[i] = roots[i]!.handle;
  return array;
}

export function installLoaderHandlers(handlers: HandlerMap): void {
  setHandler(handlers, "Loader", "load", "([BI)[Ljavax/microedition/m3g/Object3D;", (runtime, args) => {
    if (!args[0]) throwJava(runtime, "java/lang/NullPointerException", "Loader.load 的 data 为空");
    const values = runtime.arrayAt(args[0]).values;
    const offset = args[1] | 0;
    if (offset < 0 || offset >= values.length) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Loader.load offset 越界：${offset}`);
    }
    const bytes = new Uint8Array(values.length);
    for (let i = 0; i < values.length; i += 1) bytes[i] = (values[i] ?? 0) & 0xff;
    try {
      const roots = loadM3gBytes(runtime, bytes, offset, null, false);
      return objectArrayHandle(runtime, roots);
    } catch (error) {
      if (error instanceof JavaException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.error("m3g", "M3G 加载失败", { message });
      throwJava(runtime, "java/io/IOException", message);
    }
  });
  setHandler(handlers, "Loader", "load", "(Ljava/lang/String;)[Ljavax/microedition/m3g/Object3D;", (runtime, args) => {
    if (!args[0]) throwJava(runtime, "java/lang/NullPointerException", "Loader.load 的资源名为空");
    const name = runtime.stringAt(args[0]);
    const bytes = readResourceByName(runtime, name);
    if (!bytes) {
      throwJava(runtime, "java/io/IOException", `找不到 M3G 资源：${name}`);
    }
    try {
      let isPng = bytes.length >= PNG_ID.length;
      if (isPng) {
        for (let i = 0; i < PNG_ID.length; i += 1) {
          if ((bytes[i] ?? 0) !== PNG_ID[i]) { isPng = false; break; }
        }
      }
      if (isPng) {
        return objectArrayHandle(runtime, [createPngImageEntry(runtime, bytes)]);
      }
      const roots = loadM3gBytes(runtime, bytes, 0, name, true);
      return objectArrayHandle(runtime, roots);
    } catch (error) {
      if (error instanceof JavaException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.error("m3g", "M3G 加载失败", { message, resource: name });
      throwJava(runtime, "java/io/IOException", message);
    }
  });
}
