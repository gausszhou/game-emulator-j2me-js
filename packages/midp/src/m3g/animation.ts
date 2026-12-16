import type { Runtime } from "@gausszhou/j2me-cldc";
import {
  cameraParallel,
  cameraPerspective,
  quatNormalize,
  type Quat,
} from "./math.ts";
import {
  floatArrayValues,
  hostOf,
  setHandler,
  throwJava,
  writeFloats,
  type HandlerMap,
  type M3gHandler,
} from "./native.ts";
import {
  AnimationControllerState,
  AnimationTrackState,
  BackgroundState,
  CameraState,
  FogState,
  GroupState,
  KeyframeSequenceState,
  LightState,
  MaterialState,
  MeshState,
  MorphingMeshState,
  NodeState,
  SkinnedMeshState,
  Sprite3DState,
  TransformableState,
  VertexBufferState,
  WorldState,
  type Object3DState,
} from "./state.ts";

/**
 * M3G-3 的关键帧动画。
 *
 * `KeyframeSequence` 只负责数据与插值，`AnimationTrack` 把序列绑定到某个
 * 属性，`AnimationController` 负责世界时间到序列时间的映射；`Object3D.animate`
 * 负责递归遍历可达对象并写回属性（JSR-184 的 animate 会作用于整棵可达图）。
 *
 * 插值实现遵循规范：
 * - LINEAR / STEP / SLERP 为精确实现；
 * - SPLINE 使用规范描述的 Catmull-Rom，时间间隔不均匀时按相邻点缩放切线；
 * - SQUAD 的中间控制点需要四元数对数/指数，这里用 SLERP 作为确定性近似，
 *   端点值与 SLERP 完全一致（游戏里 SQUAD 多用于相机，视觉差异可忽略）。
 */

const KEYFRAME_SEQUENCE = "KeyframeSequence";
const ANIMATION_TRACK = "AnimationTrack";
const ANIMATION_CONTROLLER = "AnimationController";

/** 属性 ID → 目标对象/分量。与 AnimationTrack 的静态常量一致。 */
const PROPERTY = {
  ALPHA: 256,
  AMBIENT_COLOR: 257,
  COLOR: 258,
  CROP: 259,
  DENSITY: 260,
  DIFFUSE_COLOR: 261,
  EMISSIVE_COLOR: 262,
  FAR_DISTANCE: 263,
  FIELD_OF_VIEW: 264,
  INTENSITY: 265,
  MORPH_WEIGHTS: 266,
  NEAR_DISTANCE: 267,
  ORIENTATION: 268,
  PICKABILITY: 269,
  SCALE: 270,
  SHININESS: 271,
  SPECULAR_COLOR: 272,
  SPOT_ANGLE: 273,
  SPOT_EXPONENT: 274,
  TRANSLATION: 275,
  VISIBILITY: 276,
} as const;

function sequenceOf(runtime: Runtime, handle: number): KeyframeSequenceState {
  return hostOf<KeyframeSequenceState>(runtime, handle, "KeyframeSequence");
}

function controllerOf(runtime: Runtime, handle: number): AnimationControllerState {
  return hostOf<AnimationControllerState>(runtime, handle, "AnimationController");
}

function trackOf(runtime: Runtime, handle: number): AnimationTrackState {
  return hostOf<AnimationTrackState>(runtime, handle, "AnimationTrack");
}

function blend(current: number, target: number, weight: number): number {
  return current + (target - current) * weight;
}

function blendVec3(current: readonly number[], target: readonly number[], weight: number): [number, number, number] {
  return [
    blend(current[0] ?? 0, target[0] ?? 0, weight),
    blend(current[1] ?? 0, target[1] ?? 0, weight),
    blend(current[2] ?? 0, target[2] ?? 0, weight),
  ];
}

function toColor(values: readonly number[], alpha = 255): number {
  const channel = (index: number): number =>
    Math.max(0, Math.min(255, Math.round((values[index] ?? 0) * 255)));
  return ((alpha & 0xff) << 24) | (channel(0) << 16) | (channel(1) << 8) | channel(2);
}

function slerp(a: Quat, b: Quat, t: number): Quat {
  const cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  // 按 JSR-184 的公式，角度取 acos(dot) 的原值，不对反向四元数取负：
  // 规范明确禁止「先取最短路径」的预处理，四元数可以编码超过 180° 的旋转。
  if (Math.abs(cos) >= 1 - 1e-6) return quatNormalize(a) ?? a;
  const theta = Math.acos(Math.max(-1, Math.min(1, cos)));
  const sinTheta = Math.sin(theta);
  if (sinTheta === 0) return quatNormalize(a) ?? a;
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return quatNormalize([
    a[0] * wa + b[0] * wb,
    a[1] * wa + b[1] * wb,
    a[2] * wa + b[2] * wb,
    a[3] * wa + b[3] * wb,
  ]) ?? a;
}

function quatFromValues(values: readonly number[]): Quat {
  return quatNormalize([
    values[0] ?? 0,
    values[1] ?? 0,
    values[2] ?? 0,
    values[3] ?? 1,
  ]) ?? [0, 0, 0, 1];
}

function catmullRom(
  p0: readonly number[],
  p1: readonly number[],
  p2: readonly number[],
  p3: readonly number[],
  t: number,
  t0: number,
  t1: number,
  t2: number,
  t3: number,
): number[] {
  const dt = t1 - t0;
  const dtNext = t2 - t1;
  const dtPrev = t3 - t2;
  const out: number[] = [];
  const count = Math.max(p1.length, p2.length);
  for (let i = 0; i < count; i += 1) {
    const a = p1[i] ?? 0;
    const b = p2[i] ?? 0;
    // 非均匀时间间隔的 Catmull-Rom 切线，规范中的 F⁻ / F⁺ 缩放。
    const tangentIn = dt > 0 && t2 - t0 > 0 ? ((b - (p0[i] ?? a)) * 2 * dt) / (t2 - t0) : b - a;
    const tangentOut = dtNext > 0 && t3 - t1 > 0 ? (((p3[i] ?? b) - a) * 2 * dtNext) / (t3 - t1) : b - a;
    const t2f = t * t;
    const t3f = t2f * t;
    out.push(
      (2 * t3f - 3 * t2f + 1) * a +
        (t3f - 2 * t2f + t) * tangentIn +
        (-2 * t3f + 3 * t2f) * b +
        (t3f - t2f) * tangentOut,
    );
  }
  void dtPrev;
  return out;
}

function validIndices(sequence: KeyframeSequenceState): number[] {
  const first = sequence.validRangeFirst;
  const last = sequence.validRangeLast;
  const count = sequence.numKeyframes;
  const indices: number[] = [];
  if (first <= last) {
    for (let i = first; i <= last; i += 1) indices.push(i);
  } else {
    for (let i = first; i < count; i += 1) indices.push(i);
    for (let i = 0; i <= last; i += 1) indices.push(i);
  }
  return indices;
}

interface Sample {
  readonly values: number[];
  readonly weight: number;
}

/**
 * 在序列时间 `time` 处插值。返回 null 表示没有可用的关键帧。
 *
 * LOOP 模式下要把首尾相接：时间落在最后一个关键帧之后时，用
 * `last → first + duration` 这一段；落在第一个关键帧之前时，用
 * `last - duration → first`。
 */
function sampleSequence(sequence: KeyframeSequenceState, time: number, weight: number): Sample | null {
  if (sequence.duration <= 0) return null;
  const indices = validIndices(sequence);
  if (indices.length === 0) return null;
  const times = indices.map((index) => sequence.keyTimes[index] ?? 0);
  const values = indices.map((index) => sequence.keyValues[index] ?? []);
  const loop = sequence.repeatMode === 193;
  const first = 0;
  const last = times.length - 1;

  // CONSTANT：首帧之前、末帧之后都保持端点值。
  if (!loop) {
    if (time <= times[first]!) return { values: values[first]!, weight };
    if (time >= times[last]!) return { values: values[last]!, weight };
  }

  // LOOP：把时间轴视为首尾相接的环，落在端点外时用跨周期的那一段。
  if (loop && time < times[first]!) {
    const prevTime = times[last]!;
    const nextTime = times[first]! + sequence.duration;
    const shifted = time + sequence.duration;
    const span = nextTime - prevTime;
    const s = span <= 0 ? 0 : (shifted - prevTime) / span;
    return {
      values: interpolate(sequence, indices[last]!, values[last]!, values[first]!, Math.max(0, Math.min(1, s))),
      weight,
    };
  }
  if (loop && time >= times[last]!) {
    const prevTime = times[last]!;
    const nextTime = times[first]! + sequence.duration;
    const span = nextTime - prevTime;
    const s = span <= 0 ? 1 : (time - prevTime) / span;
    return {
      values: interpolate(sequence, indices[last]!, values[last]!, values[first]!, Math.max(0, Math.min(1, s))),
      weight,
    };
  }

  let segment = last;
  for (let i = 0; i < last; i += 1) {
    if (time >= times[i]! && time < times[i + 1]!) {
      segment = i;
      break;
    }
  }
  const t0 = times[segment]!;
  const t1 = times[segment + 1]!;
  const s = t1 <= t0 ? 1 : (time - t0) / (t1 - t0);
  return {
    values: interpolate(
      sequence,
      indices[segment]!,
      values[segment]!,
      values[segment + 1]!,
      Math.max(0, Math.min(1, s)),
    ),
    weight,
  };
}

function interpolate(
  sequence: KeyframeSequenceState,
  index: number,
  from: number[],
  to: number[],
  s: number,
): number[] {
  switch (sequence.interpolation) {
    case 180: // STEP
      return from.slice();
    case 177: // SLERP
    case 179: // SQUAD（用 SLERP 近似，端点一致）
      return slerp(quatFromValues(from), quatFromValues(to), s);
    case 178: { // SPLINE
      const indices = validIndices(sequence);
      const position = indices.indexOf(index);
      const prev = position > 0 ? sequence.keyValues[indices[position - 1]!]! : from;
      const next = position + 2 < indices.length ? sequence.keyValues[indices[position + 2]!]! : to;
      const prevTime = position > 0 ? sequence.keyTimes[indices[position - 1]!]! : 0;
      const currentTime = sequence.keyTimes[index] ?? 0;
      const nextTime = sequence.keyTimes[indices[position + 1]!] ?? currentTime;
      const afterTime =
        position + 2 < indices.length ? sequence.keyTimes[indices[position + 2]!]! : nextTime;
      return catmullRom(prev, from, to, next, s, prevTime, currentTime, nextTime, afterTime);
    }
    default: { // LINEAR
      const count = Math.max(from.length, to.length);
      const out: number[] = [];
      for (let i = 0; i < count; i += 1) {
        out.push((from[i] ?? 0) + ((to[i] ?? 0) - (from[i] ?? 0)) * s);
      }
      return out;
    }
  }
}

/** 世界时间 → 序列时间；没有控制器时返回 null（规范要求不得更新属性）。 */
function controlledTime(track: AnimationTrackState, worldTime: number): Sample | null {
  const sequence = track.keyframeSequence;
  const controller = track.controller;
  if (!sequence || !controller) return null;
  if (worldTime < controller.activeIntervalStart || worldTime > controller.activeIntervalEnd) return null;
  const sequenceTime =
    controller.referenceSequenceTime + (worldTime - controller.referenceWorldTime) * controller.speed;
  let time = sequenceTime;
  if (sequence.repeatMode === 193 && sequence.duration > 0) {
    time = ((time % sequence.duration) + sequence.duration) % sequence.duration;
  }
  return sampleSequence(sequence, time, controller.weight);
}

function applyTrack(target: Object3DState, track: AnimationTrackState, sample: Sample): boolean {
  const { values, weight } = sample;
  switch (track.property) {
    case PROPERTY.ALPHA: {
      if (!(target instanceof NodeState)) return false;
      target.alphaFactor = blend(target.alphaFactor, values[0] ?? 1, weight);
      return true;
    }
    case PROPERTY.TRANSLATION: {
      if (!(target instanceof TransformableState)) return false;
      target.translation = blendVec3(target.translation, values, weight);
      return true;
    }
    case PROPERTY.SCALE: {
      if (!(target instanceof TransformableState)) return false;
      target.scale = blendVec3(target.scale, values, weight);
      return true;
    }
    case PROPERTY.ORIENTATION: {
      if (!(target instanceof TransformableState)) return false;
      target.orientation = slerp(target.orientation, quatFromValues(values), weight);
      return true;
    }
    case PROPERTY.VISIBILITY: {
      if (!(target instanceof NodeState)) return false;
      target.renderingEnabled = (values[0] ?? 1) >= 0.5;
      return true;
    }
    case PROPERTY.PICKABILITY: {
      if (!(target instanceof NodeState)) return false;
      target.pickingEnabled = (values[0] ?? 1) >= 0.5;
      return true;
    }
    case PROPERTY.FIELD_OF_VIEW: {
      if (!(target instanceof CameraState) || !target.projectionParams) return false;
      const params: [number, number, number, number] = [...target.projectionParams];
      params[0] = blend(params[0], values[0] ?? params[0], weight);
      target.projectionParams = params;
      target.projectionMatrix =
        target.projectionType === 49
          ? cameraParallel(params[0], params[1], params[2], params[3])
          : cameraPerspective(params[0], params[1], params[2], params[3]);
      return true;
    }
    case PROPERTY.NEAR_DISTANCE:
    case PROPERTY.FAR_DISTANCE: {
      if (!(target instanceof CameraState) || !target.projectionParams) return false;
      const params: [number, number, number, number] = [...target.projectionParams];
      if (track.property === PROPERTY.NEAR_DISTANCE) params[2] = values[0] ?? params[2];
      else params[3] = values[0] ?? params[3];
      target.projectionParams = params;
      target.projectionMatrix =
        target.projectionType === 49
          ? cameraParallel(params[0], params[1], params[2], params[3])
          : cameraPerspective(params[0], params[1], params[2], params[3]);
      return true;
    }
    case PROPERTY.COLOR: {
      if (target instanceof LightState) {
        target.color = toColor(values);
        return true;
      }
      if (target instanceof FogState) {
        target.color = toColor(values);
        return true;
      }
      if (target instanceof BackgroundState) {
        target.color = toColor(values, values.length >= 4 ? Math.round((values[3] ?? 1) * 255) : 255);
        return true;
      }
      return false;
    }
    case PROPERTY.AMBIENT_COLOR: {
      if (!(target instanceof MaterialState)) return false;
      target.ambient = toColor(values);
      return true;
    }
    case PROPERTY.DIFFUSE_COLOR: {
      if (!(target instanceof MaterialState)) return false;
      target.diffuse = toColor(values, values.length >= 4 ? Math.round((values[3] ?? 1) * 255) : 255);
      return true;
    }
    case PROPERTY.EMISSIVE_COLOR: {
      if (!(target instanceof MaterialState)) return false;
      target.emissive = toColor(values);
      return true;
    }
    case PROPERTY.SPECULAR_COLOR: {
      if (!(target instanceof MaterialState)) return false;
      target.specular = toColor(values);
      return true;
    }
    case PROPERTY.SHININESS: {
      if (!(target instanceof MaterialState)) return false;
      target.shininess = blend(target.shininess, values[0] ?? target.shininess, weight);
      return true;
    }
    case PROPERTY.INTENSITY: {
      if (!(target instanceof LightState)) return false;
      target.intensity = blend(target.intensity, values[0] ?? target.intensity, weight);
      return true;
    }
    case PROPERTY.SPOT_ANGLE: {
      if (!(target instanceof LightState)) return false;
      target.spotAngle = blend(target.spotAngle, values[0] ?? target.spotAngle, weight);
      return true;
    }
    case PROPERTY.SPOT_EXPONENT: {
      if (!(target instanceof LightState)) return false;
      target.spotExponent = blend(target.spotExponent, values[0] ?? target.spotExponent, weight);
      return true;
    }
    case PROPERTY.DENSITY: {
      if (!(target instanceof FogState)) return false;
      target.density = blend(target.density, values[0] ?? target.density, weight);
      return true;
    }
    case PROPERTY.MORPH_WEIGHTS: {
      if (!(target instanceof MorphingMeshState)) return false;
      for (let i = 0; i < target.weights.length && i < values.length; i += 1) {
        target.weights[i] = blend(target.weights[i] ?? 0, values[i] ?? 0, weight);
      }
      return true;
    }
    case PROPERTY.CROP: {
      if (target instanceof Sprite3DState) {
        target.crop = [
          Math.round(values[0] ?? 0),
          Math.round(values[1] ?? 0),
          Math.round(values[2] ?? 0),
          Math.round(values[3] ?? 0),
        ];
        return true;
      }
      if (target instanceof BackgroundState) {
        target.crop = [
          Math.round(values[0] ?? 0),
          Math.round(values[1] ?? 0),
          Math.round(values[2] ?? 0),
          Math.round(values[3] ?? 0),
        ];
        return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * 直接引用列表（不含 parent / alignment）。
 *
 * 与 JSR-184 的 `Object3D.getReferences` 同义：重复引用保留，null 不返回。
 * 动画、find 与 getReferences 共用它，避免三处各写一遍遍历。
 */
function directReferences(target: Object3DState): Object3DState[] {
  const references: Object3DState[] = [];
  if (target instanceof GroupState) references.push(...target.children);
  if (target instanceof WorldState) {
    if (target.activeCamera) references.push(target.activeCamera);
    if (target.background) references.push(target.background);
  }
  if (target instanceof MeshState) {
    if (target.vertexBuffer) references.push(target.vertexBuffer);
    for (const submesh of target.submeshes) {
      if (submesh.indexBuffer) references.push(submesh.indexBuffer);
      if (submesh.appearance) references.push(submesh.appearance);
    }
  }
  if (target instanceof SkinnedMeshState && target.skeleton) references.push(target.skeleton);
  if (target instanceof MorphingMeshState) {
    for (const morph of target.morphTargets) references.push(morph.vertexBuffer);
  }
  if (target instanceof Sprite3DState) {
    if (target.image) references.push(target.image);
    if (target.appearance) references.push(target.appearance);
  }
  if (target instanceof VertexBufferState) {
    for (const array of target.allArrays()) if (array) references.push(array);
  }
  if ("material" in target) {
    const appearance = target as {
      compositingMode?: Object3DState | null;
      fog?: Object3DState | null;
      polygonMode?: Object3DState | null;
      material?: Object3DState | null;
      textures?: Array<Object3DState | null>;
    };
    if (appearance.compositingMode) references.push(appearance.compositingMode);
    if (appearance.fog) references.push(appearance.fog);
    if (appearance.polygonMode) references.push(appearance.polygonMode);
    if (appearance.material) references.push(appearance.material);
    for (const texture of appearance.textures ?? []) if (texture) references.push(texture);
  }
  for (const track of target.animationTracks) references.push(track);
  return references;
}

function animateObject(target: Object3DState, worldTime: number, visited: Set<Object3DState>): number {
  if (visited.has(target)) return 0;
  visited.add(target);
  let applied = 0;
  for (const track of target.animationTracks) {
    const sample = controlledTime(track, worldTime);
    if (!sample) continue;
    if (applyTrack(target, track, sample)) applied += 1;
  }
  for (const child of directReferences(target)) applied += animateObject(child, worldTime, visited);
  return applied;
}

/** 注册 KeyframeSequence / AnimationTrack / AnimationController 与 animate。 */
export function installAnimationHandlers(handlers: HandlerMap): void {
  const handler = (
    className: string,
    method: string,
    descriptor: string,
    fn: M3gHandler,
  ): void => setHandler(handlers, className, method, descriptor, fn);

  // ------------------------------------------------------ KeyframeSequence
  handler(KEYFRAME_SEQUENCE, "<init>", "(III)V", (runtime, args) => {
    const numKeyframes = args[1] | 0;
    const numComponents = args[2] | 0;
    const interpolation = args[3] | 0;
    if (numKeyframes < 1 || numComponents < 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "KeyframeSequence 尺寸非法");
    }
    if (interpolation < 176 || interpolation > 180) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `插值模式非法：${interpolation}`);
    }
    if ((interpolation === 177 || interpolation === 179) && numComponents !== 4) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "SLERP/SQUAD 要求 4 分量关键帧");
    }
    const sequence = new KeyframeSequenceState(args[0], numKeyframes, numComponents, interpolation);
    sequence.validRangeFirst = 0;
    sequence.validRangeLast = numKeyframes - 1;
    sequence.keyTimes = new Array(numKeyframes).fill(0);
    sequence.keyValues = Array.from({ length: numKeyframes }, () => new Array(numComponents).fill(0));
    runtime.setHost(args[0], sequence);
    return undefined;
  });
  handler(KEYFRAME_SEQUENCE, "getComponentCount", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).numComponents,
  );
  handler(KEYFRAME_SEQUENCE, "getKeyframeCount", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).numKeyframes,
  );
  handler(KEYFRAME_SEQUENCE, "getInterpolationType", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).interpolation,
  );
  handler(KEYFRAME_SEQUENCE, "getRepeatMode", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).repeatMode,
  );
  handler(KEYFRAME_SEQUENCE, "getDuration", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).duration,
  );
  handler(KEYFRAME_SEQUENCE, "getValidRangeFirst", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).validRangeFirst,
  );
  handler(KEYFRAME_SEQUENCE, "getValidRangeLast", "()I", (runtime, args) =>
    sequenceOf(runtime, args[0]).validRangeLast,
  );
  handler(KEYFRAME_SEQUENCE, "setDuration", "(I)V", (runtime, args) => {
    if ((args[1] | 0) <= 0) throwJava(runtime, "java/lang/IllegalArgumentException", "duration 必须为正");
    sequenceOf(runtime, args[0]).duration = args[1] | 0;
    return undefined;
  });
  handler(KEYFRAME_SEQUENCE, "setRepeatMode", "(I)V", (runtime, args) => {
    if (args[1] !== 192 && args[1] !== 193) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `repeatMode 非法：${args[1]}`);
    }
    sequenceOf(runtime, args[0]).repeatMode = args[1];
    return undefined;
  });
  handler(KEYFRAME_SEQUENCE, "setValidRange", "(II)V", (runtime, args) => {
    const sequence = sequenceOf(runtime, args[0]);
    if (args[1] < 0 || args[1] >= sequence.numKeyframes || args[2] < 0 || args[2] >= sequence.numKeyframes) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", "validRange 越界");
    }
    sequence.validRangeFirst = args[1];
    sequence.validRangeLast = args[2];
    return undefined;
  });
  handler(KEYFRAME_SEQUENCE, "setKeyframe", "(II[F)V", (runtime, args) => {
    const sequence = sequenceOf(runtime, args[0]);
    const index = args[1] | 0;
    const time = args[2] | 0;
    if (index < 0 || index >= sequence.numKeyframes) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `关键帧下标越界：${index}`);
    }
    if (time < 0) throwJava(runtime, "java/lang/IllegalArgumentException", "关键帧时间不能为负");
    const values = floatArrayValues(runtime, args[3], sequence.numComponents, "关键帧值");
    let vector = values.slice(0, sequence.numComponents);
    if (sequence.interpolation === 177 || sequence.interpolation === 179) {
      vector = quatFromValues(vector);
    }
    sequence.keyTimes[index] = time;
    sequence.keyValues[index] = vector;
    return undefined;
  });
  handler(KEYFRAME_SEQUENCE, "getKeyframe", "(I[F)I", (runtime, args) => {
    const sequence = sequenceOf(runtime, args[0]);
    const index = args[1] | 0;
    if (index < 0 || index >= sequence.numKeyframes) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `关键帧下标越界：${index}`);
    }
    if (args[2] !== 0) {
      const target = floatArrayValues(runtime, args[2], sequence.numComponents, "关键帧输出");
      writeFloats(target, 0, sequence.keyValues[index] ?? []);
    }
    return sequence.keyTimes[index] ?? 0;
  });

  // ------------------------------------------------------- AnimationTrack
  handler(ANIMATION_TRACK, "<init>", `(Ljavax/microedition/m3g/KeyframeSequence;I)V`, (runtime, args) => {
    const sequence = args[1] === 0 ? null : sequenceOf(runtime, args[1]);
    const property = args[2] | 0;
    if (property < 256 || property > 276) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `动画属性非法：${property}`);
    }
    runtime.setHost(args[0], new AnimationTrackState(args[0], sequence, property));
    return undefined;
  });
  handler(ANIMATION_TRACK, "getKeyframeSequence", "()Ljavax/microedition/m3g/KeyframeSequence;", (runtime, args) =>
    trackOf(runtime, args[0]).keyframeSequence?.handle ?? 0,
  );
  handler(ANIMATION_TRACK, "getController", "()Ljavax/microedition/m3g/AnimationController;", (runtime, args) =>
    trackOf(runtime, args[0]).controller?.handle ?? 0,
  );
  handler(ANIMATION_TRACK, "getTargetProperty", "()I", (runtime, args) =>
    trackOf(runtime, args[0]).property,
  );
  handler(ANIMATION_TRACK, "setController", "(Ljavax/microedition/m3g/AnimationController;)V", (runtime, args) => {
    trackOf(runtime, args[0]).controller =
      args[1] === 0 ? null : controllerOf(runtime, args[1]);
    return undefined;
  });

  // --------------------------------------------------- AnimationController
  handler(ANIMATION_CONTROLLER, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new AnimationControllerState(args[0]));
    return undefined;
  });
  handler(ANIMATION_CONTROLLER, "getSpeed", "()F", (runtime, args) =>
    controllerOf(runtime, args[0]).speed,
  );
  handler(ANIMATION_CONTROLLER, "getWeight", "()F", (runtime, args) =>
    controllerOf(runtime, args[0]).weight,
  );
  handler(ANIMATION_CONTROLLER, "getActiveIntervalStart", "()I", (runtime, args) =>
    controllerOf(runtime, args[0]).activeIntervalStart,
  );
  handler(ANIMATION_CONTROLLER, "getActiveIntervalEnd", "()I", (runtime, args) =>
    controllerOf(runtime, args[0]).activeIntervalEnd,
  );
  handler(ANIMATION_CONTROLLER, "getRefWorldTime", "()I", (runtime, args) =>
    controllerOf(runtime, args[0]).referenceWorldTime,
  );
  handler(ANIMATION_CONTROLLER, "setActiveInterval", "(II)V", (runtime, args) => {
    if (args[1] > args[2]) throwJava(runtime, "java/lang/IllegalArgumentException", "活动区间起点晚于终点");
    const controller = controllerOf(runtime, args[0]);
    controller.activeIntervalStart = args[1] | 0;
    controller.activeIntervalEnd = args[2] | 0;
    return undefined;
  });
  handler(ANIMATION_CONTROLLER, "setWeight", "(F)V", (runtime, args) => {
    const weight = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `权重必须在 [0,1]：${weight}`);
    }
    controllerOf(runtime, args[0]).weight = weight;
    return undefined;
  });
  handler(ANIMATION_CONTROLLER, "setSpeed", "(FI)V", (runtime, args) => {
    const speed = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(speed)) throwJava(runtime, "java/lang/IllegalArgumentException", "速度非法");
    const controller = controllerOf(runtime, args[0]);
    const worldTime = args[2] | 0;
    controller.referenceSequenceTime = controller.referenceSequenceTime +
      (worldTime - controller.referenceWorldTime) * controller.speed;
    controller.referenceWorldTime = worldTime;
    controller.speed = speed;
    return undefined;
  });
  handler(ANIMATION_CONTROLLER, "setPosition", "(FI)V", (runtime, args) => {
    const controller = controllerOf(runtime, args[0]);
    controller.referenceSequenceTime = Math.fround(args[1] ?? 0);
    controller.referenceWorldTime = args[2] | 0;
    return undefined;
  });
  handler(ANIMATION_CONTROLLER, "getPosition", "(I)F", (runtime, args) => {
    const controller = controllerOf(runtime, args[0]);
    return (
      controller.referenceSequenceTime +
      (args[1] - controller.referenceWorldTime) * controller.speed
    );
  });

  // ------------------------------------------------------------- Object3D
  handler("Object3D", "addAnimationTrack", "(Ljavax/microedition/m3g/AnimationTrack;)V", (runtime, args) => {
    if (args[1] === 0) return undefined;
    const target = hostOf<Object3DState>(runtime, args[0], "Object3D");
    const track = trackOf(runtime, args[1]);
    if (!target.animationTracks.includes(track)) target.animationTracks.push(track);
    return undefined;
  });
  handler("Object3D", "removeAnimationTrack", "(Ljavax/microedition/m3g/AnimationTrack;)V", (runtime, args) => {
    if (args[1] === 0) return undefined;
    const target = hostOf<Object3DState>(runtime, args[0], "Object3D");
    const track = trackOf(runtime, args[1]);
    target.animationTracks = target.animationTracks.filter((entry) => entry !== track);
    return undefined;
  });
  handler("Object3D", "getAnimationTrackCount", "()I", (runtime, args) =>
    hostOf<Object3DState>(runtime, args[0], "Object3D").animationTracks.length,
  );
  handler(
    "Object3D",
    "getAnimationTrack",
    "(I)Ljavax/microedition/m3g/AnimationTrack;",
    (runtime, args) => {
      const tracks = hostOf<Object3DState>(runtime, args[0], "Object3D").animationTracks;
      return tracks[args[1] | 0]?.handle ?? 0;
    },
  );
  handler("Object3D", "animate", "(I)I", (runtime, args) => {
    const target = hostOf<Object3DState>(runtime, args[0], "Object3D");
    return animateObject(target, args[1] | 0, new Set());
  });
  handler("Object3D", "find", "(I)Ljavax/microedition/m3g/Object3D;", (runtime, args) => {
    const userID = args[1] | 0;
    const startObject = hostOf<Object3DState>(runtime, args[0], "Object3D");
    const visited = new Set<Object3DState>();
    const stack = [startObject];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      if (current.userID === userID) return current.handle;
      const references = directReferences(current);
      for (let i = references.length - 1; i >= 0; i -= 1) stack.push(references[i]!);
    }
    return 0;
  });
  handler("Object3D", "getReferences", "([Ljavax/microedition/m3g/Object3D;)I", (runtime, args) => {
    const target = hostOf<Object3DState>(runtime, args[0], "Object3D");
    const references = directReferences(target);
    if (args[1] !== 0) {
      const out = runtime.arrayAt(args[1]).values;
      if (out.length < references.length) {
        throwJava(runtime, "java/lang/IllegalArgumentException", "getReferences 数组长度不足");
      }
      for (let i = 0; i < references.length; i += 1) out[i] = references[i]!.handle;
    }
    return references.length;
  });
}

/** 供测试/诊断使用的纯函数：按世界时间采样一个序列。 */
export function sampleKeyframes(sequence: KeyframeSequenceState, sequenceTime: number): number[] | null {
  return sampleSequence(sequence, sequenceTime, 1)?.values ?? null;
}
