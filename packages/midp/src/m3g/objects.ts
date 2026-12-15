import type { Runtime } from "@gausszhou/j2me-jvm";
import {
  cameraParallel,
  cameraPerspective,
  matApply4,
  matInvert,
  matMul,
  matTranslate,
  matScale,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatToAxisAngle,
  quatToMatrix,
} from "./math.ts";
import {
  floatArrayValues,
  hostOf,
  setHandler,
  throwJava,
  writeFloats,
  type HandlerMap,
} from "./native.ts";
import {
  CameraState,
  GroupState,
  MeshState,
  NodeState,
  TransformState,
  TransformableState,
  VertexArrayState,
  VertexBufferState,
  WorldState,
  IndexBufferState,
  AppearanceState,
  MorphingMeshState,
  SkinnedMeshState,
  type Object3DState,
} from "./state.ts";

const TRANSFORM = "Transform";
const OBJECT3D = "Object3D";
const TRANSFORMABLE = "Transformable";
const NODE = "Node";
const GROUP = "Group";
const WORLD = "World";
const CAMERA = "Camera";
const MESH = "Mesh";
const MORPHING_MESH = "MorphingMesh";
const SKINNED_MESH = "SkinnedMesh";

const transformOf = (runtime: Runtime, handle: number): TransformState =>
  hostOf<TransformState>(runtime, handle, "Transform");
const objectOf = (runtime: Runtime, handle: number, what = "Object3D"): Object3DState =>
  hostOf<Object3DState>(runtime, handle, what);
const transformableOf = (runtime: Runtime, handle: number, what = "Transformable"): TransformableState =>
  hostOf<TransformableState>(runtime, handle, what);
const nodeOf = (runtime: Runtime, handle: number, what = "Node"): NodeState =>
  hostOf<NodeState>(runtime, handle, what);

function copyIntoTransform(runtime: Runtime, handle: number, matrix: number[]): void {
  const target = transformOf(runtime, handle);
  target.matrix = matrix.slice();
}

function worldMatrix(node: NodeState): number[] {
  const local = node.compositeMatrix();
  if (!node.parent) return local;
  return matMul(worldMatrix(node.parent), local);
}

function rootOf(node: NodeState): NodeState {
  let current = node;
  while (current.parent) current = current.parent;
  return current;
}

function orientationFromAxisAngle(runtime: Runtime, angle: number, ax: number, ay: number, az: number) {
  const len = Math.hypot(ax, ay, az);
  if (len === 0) {
    if (angle !== 0) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "非零角度要求旋转轴非零");
    }
    return [0, 0, 0, 1] as [number, number, number, number];
  }
  const q = quatFromAxisAngle(angle, ax, ay, az);
  if (!q) throwJava(runtime, "java/lang/IllegalArgumentException", "非法旋转参数");
  return q;
}

function meshInit(
  runtime: Runtime,
  handle: number,
  verticesHandle: number,
  submeshHandles: number[],
  appearanceHandles: number[] | null,
  createState: (handle: number) => MeshState = (stateHandle) => new MeshState(stateHandle),
): void {
  if (!verticesHandle) throwJava(runtime, "java/lang/NullPointerException", "Mesh vertices 为空");
  const vertices = hostOf<VertexBufferState>(runtime, verticesHandle, "VertexBuffer");
  if (submeshHandles.length === 0) {
    throwJava(runtime, "java/lang/IllegalArgumentException", "Mesh submeshes 不能为空");
  }
  const submeshes = submeshHandles.map((submeshHandle) => {
    if (!submeshHandle) throwJava(runtime, "java/lang/NullPointerException", "Mesh submesh 为空");
    const indexBuffer = hostOf<IndexBufferState>(runtime, submeshHandle, "IndexBuffer");
    return { indexBuffer, appearance: null as AppearanceState | null };
  });
  if (appearanceHandles) {
    if (appearanceHandles.length < submeshHandles.length) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Mesh appearances 长度不足");
    }
    for (let i = 0; i < submeshHandles.length; i += 1) {
      const appearanceHandle = appearanceHandles[i] ?? 0;
      if (appearanceHandle !== 0) {
        submeshes[i]!.appearance = hostOf<AppearanceState>(runtime, appearanceHandle, "Appearance");
      }
    }
  }
  const state = createState(handle);
  state.vertexBuffer = vertices;
  state.submeshes = submeshes;
  runtime.setHost(handle, state);
}

export function installObjectHandlers(handlers: HandlerMap): void {
  // --------------------------------------------------------------- Object3D
  setHandler(handlers, OBJECT3D, "getUserID", "()I", (runtime, args) => objectOf(runtime, args[0]).userID | 0);
  setHandler(handlers, OBJECT3D, "setUserID", "(I)V", (runtime, args) => {
    objectOf(runtime, args[0]).userID = args[1] | 0;
    return undefined;
  });
  setHandler(handlers, OBJECT3D, "getUserObject", "()Ljava/lang/Object;", (runtime, args) => objectOf(runtime, args[0]).userObject);
  setHandler(handlers, OBJECT3D, "setUserObject", "(Ljava/lang/Object;)V", (runtime, args) => {
    objectOf(runtime, args[0]).userObject = args[1];
    return undefined;
  });

  // --------------------------------------------------------------- Transform
  setHandler(handlers, TRANSFORM, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new TransformState(args[0]));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "<init>", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const source = transformOf(runtime, args[1]);
    runtime.setHost(args[0], new TransformState(args[0], source.matrix.slice()));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "set", "([F)V", (runtime, args) => {
    const values = floatArrayValues(runtime, args[1], 16, "Transform.set");
    transformOf(runtime, args[0]).matrix = values.slice(0, 16).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "set", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const source = transformOf(runtime, args[1]);
    transformOf(runtime, args[0]).matrix = source.matrix.slice();
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "setIdentity", "()V", (runtime, args) => {
    transformOf(runtime, args[0]).matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "get", "([F)V", (runtime, args) => {
    const values = floatArrayValues(runtime, args[1], 16, "Transform.get");
    writeFloats(values, 0, transformOf(runtime, args[0]).matrix);
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "invert", "()V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const inverted = matInvert(state.matrix);
    if (!inverted) throwJava(runtime, "java/lang/ArithmeticException", "Transform 矩阵不可逆");
    state.matrix = inverted.map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "transpose", "()V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const m = state.matrix;
    const out = new Array<number>(16);
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) out[col * 4 + row] = m[row * 4 + col] ?? 0;
    }
    state.matrix = out.map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "postMultiply", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const other = transformOf(runtime, args[1]);
    state.matrix = matMul(state.matrix, other.matrix).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "postTranslate", "(FFF)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    state.matrix = matMul(state.matrix, matTranslate(args[1] ?? 0, args[2] ?? 0, args[3] ?? 0)).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "postScale", "(FFF)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    state.matrix = matMul(state.matrix, matScale(args[1] ?? 0, args[2] ?? 0, args[3] ?? 0)).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "postRotate", "(FFFF)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const q = orientationFromAxisAngle(runtime, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0);
    state.matrix = matMul(state.matrix, quatToMatrix(q)).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "postRotateQuat", "(FFFF)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const q = quatNormalize([args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0]);
    if (!q) throwJava(runtime, "java/lang/IllegalArgumentException", "四元数为零向量");
    state.matrix = matMul(state.matrix, quatToMatrix(q)).map((v) => Math.fround(v));
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "transform", "([F)V", (runtime, args) => {
    const values = runtime.arrayAt(args[1] ?? 0).values;
    if (values.length % 4 !== 0) throwJava(runtime, "java/lang/IllegalArgumentException", "Transform.transform 数组长度必须是 4 的倍数");
    const m = transformOf(runtime, args[0]).matrix;
    for (let i = 0; i < values.length; i += 4) {
      const [x, y, z, w] = matApply4(m, values[i] ?? 0, values[i + 1] ?? 0, values[i + 2] ?? 0, values[i + 3] ?? 0);
      values[i] = Math.fround(x);
      values[i + 1] = Math.fround(y);
      values[i + 2] = Math.fround(z);
      values[i + 3] = Math.fround(w);
    }
    return undefined;
  });
  setHandler(handlers, TRANSFORM, "transform", "(Ljavax/microedition/m3g/VertexArray;[FZ)V", (runtime, args) => {
    const state = transformOf(runtime, args[0]);
    const input = hostOf<VertexArrayState>(runtime, args[1], "VertexArray");
    if (input.numComponents === 4) throwJava(runtime, "java/lang/IllegalArgumentException", "VertexArray 分量数不能为 4");
    const out = floatArrayValues(runtime, args[2], input.numVertices * 4, "Transform.transform out");
    const w = args[3] ? 1 : 0;
    const comps = input.numComponents;
    for (let v = 0; v < input.numVertices; v += 1) {
      const base = v * comps;
      const x = input.data[base] ?? 0;
      const y = input.data[base + 1] ?? 0;
      const z = comps === 3 ? input.data[base + 2] ?? 0 : 0;
      const [ox, oy, oz, ow] = matApply4(state.matrix, x, y, z, w);
      const target = v * 4;
      out[target] = Math.fround(ox);
      out[target + 1] = Math.fround(oy);
      out[target + 2] = Math.fround(oz);
      out[target + 3] = Math.fround(ow);
    }
    return undefined;
  });

  // ------------------------------------------------------------- Transformable
  setHandler(handlers, TRANSFORMABLE, "getCompositeTransform", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    copyIntoTransform(runtime, args[1], state.compositeMatrix());
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "getTransform", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    copyIntoTransform(runtime, args[1], state.generalTransform);
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "setTransform", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    state.generalTransform = transformOf(runtime, args[1]).matrix.slice();
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "getOrientation", "([F)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    const values = floatArrayValues(runtime, args[1], 4, "getOrientation");
    const { angle, axis } = quatToAxisAngle(state.orientation);
    writeFloats(values, 0, [angle, axis[0], axis[1], axis[2]]);
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "setOrientation", "(FFFF)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    const q = orientationFromAxisAngle(runtime, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0);
    state.orientation = q;
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "postRotate", "(FFFF)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    const q = orientationFromAxisAngle(runtime, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0);
    state.orientation = quatNormalize(quatMultiply(state.orientation, q)) ?? [0, 0, 0, 1];
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "preRotate", "(FFFF)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    const q = orientationFromAxisAngle(runtime, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0);
    state.orientation = quatNormalize(quatMultiply(q, state.orientation)) ?? [0, 0, 0, 1];
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "getTranslation", "([F)V", (runtime, args) => {
    const values = floatArrayValues(runtime, args[1], 3, "getTranslation");
    writeFloats(values, 0, transformableOf(runtime, args[0]).translation);
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "setTranslation", "(FFF)V", (runtime, args) => {
    transformableOf(runtime, args[0]).translation = [Math.fround(args[1] ?? 0), Math.fround(args[2] ?? 0), Math.fround(args[3] ?? 0)];
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "translate", "(FFF)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    state.translation = [
      Math.fround(state.translation[0] + (args[1] ?? 0)),
      Math.fround(state.translation[1] + (args[2] ?? 0)),
      Math.fround(state.translation[2] + (args[3] ?? 0)),
    ];
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "getScale", "([F)V", (runtime, args) => {
    const values = floatArrayValues(runtime, args[1], 3, "getScale");
    writeFloats(values, 0, transformableOf(runtime, args[0]).scale);
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "setScale", "(FFF)V", (runtime, args) => {
    transformableOf(runtime, args[0]).scale = [Math.fround(args[1] ?? 1), Math.fround(args[2] ?? 1), Math.fround(args[3] ?? 1)];
    return undefined;
  });
  setHandler(handlers, TRANSFORMABLE, "scale", "(FFF)V", (runtime, args) => {
    const state = transformableOf(runtime, args[0]);
    state.scale = [
      Math.fround(state.scale[0] * (args[1] ?? 1)),
      Math.fround(state.scale[1] * (args[2] ?? 1)),
      Math.fround(state.scale[2] * (args[3] ?? 1)),
    ];
    return undefined;
  });

  // --------------------------------------------------------------------- Node
  setHandler(handlers, NODE, "getParent", "()Ljavax/microedition/m3g/Node;", (runtime, args) => nodeOf(runtime, args[0]).parent?.handle ?? 0);
  setHandler(handlers, NODE, "getScope", "()I", (runtime, args) => nodeOf(runtime, args[0]).scope | 0);
  setHandler(handlers, NODE, "setScope", "(I)V", (runtime, args) => {
    nodeOf(runtime, args[0]).scope = args[1] | 0;
    return undefined;
  });
  setHandler(handlers, NODE, "isRenderingEnabled", "()Z", (runtime, args) => (nodeOf(runtime, args[0]).renderingEnabled ? 1 : 0));
  setHandler(handlers, NODE, "setRenderingEnable", "(Z)V", (runtime, args) => {
    nodeOf(runtime, args[0]).renderingEnabled = args[1] !== 0;
    return undefined;
  });
  setHandler(handlers, NODE, "isPickingEnabled", "()Z", (runtime, args) => (nodeOf(runtime, args[0]).pickingEnabled ? 1 : 0));
  setHandler(handlers, NODE, "setPickingEnable", "(Z)V", (runtime, args) => {
    nodeOf(runtime, args[0]).pickingEnabled = args[1] !== 0;
    return undefined;
  });
  setHandler(handlers, NODE, "getAlphaFactor", "()F", (runtime, args) => nodeOf(runtime, args[0]).alphaFactor);
  setHandler(handlers, NODE, "setAlphaFactor", "(F)V", (runtime, args) => {
    const state = nodeOf(runtime, args[0]);
    const value = Math.fround(args[1] ?? 0);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", `alphaFactor 越界：${value}`);
    }
    state.alphaFactor = value;
    return undefined;
  });
  setHandler(handlers, NODE, "getTransformTo", "(Ljavax/microedition/m3g/Node;Ljavax/microedition/m3g/Transform;)Z", (runtime, args) => {
    const source = nodeOf(runtime, args[0]);
    const target = nodeOf(runtime, args[1]);
    const transform = hostOf<TransformState>(runtime, args[2], "Transform");
    if (rootOf(source) !== rootOf(target)) return 0;
    const inverse = matInvert(worldMatrix(target));
    if (!inverse) return 0;
    transform.matrix = matMul(inverse, worldMatrix(source));
    return 1;
  });
  setHandler(handlers, NODE, "setAlignment", "(Ljavax/microedition/m3g/Node;ILjavax/microedition/m3g/Node;I)V", (runtime, args) => {
    const state = nodeOf(runtime, args[0]);
    const zRef = args[1] ? nodeOf(runtime, args[1]) : null;
    const zTarget = args[2] | 0;
    const yRef = args[3] ? nodeOf(runtime, args[3]) : null;
    const yTarget = args[4] | 0;
    if (zRef && (zTarget < 145 || zTarget > 148)) throwJava(runtime, "java/lang/IllegalArgumentException", "zTarget 非法");
    if (yRef && (yTarget < 145 || yTarget > 148)) throwJava(runtime, "java/lang/IllegalArgumentException", "yTarget 非法");
    state.zRef = zRef;
    state.zTarget = zTarget;
    state.yRef = yRef;
    state.yTarget = yTarget;
    return undefined;
  });
  setHandler(handlers, NODE, "getAlignmentReference", "(I)Ljavax/microedition/m3g/Node;", (runtime, args) => {
    const state = nodeOf(runtime, args[0]);
    const axis = args[1] | 0;
    if (axis === state.zTarget) return state.zRef?.handle ?? 0;
    if (axis === state.yTarget) return state.yRef?.handle ?? 0;
    return 0;
  });
  setHandler(handlers, NODE, "getAlignmentTarget", "(I)I", (runtime, args) => {
    const state = nodeOf(runtime, args[0]);
    const axis = args[1] | 0;
    if (state.zRef && axis === 147) return state.zTarget;
    if (state.yRef && axis === 146) return state.yTarget;
    return 144;
  });

  // -------------------------------------------------------------------- Group
  setHandler(handlers, GROUP, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new GroupState(args[0]));
    return undefined;
  });
  setHandler(handlers, GROUP, "addChild", "(Ljavax/microedition/m3g/Node;)V", (runtime, args) => {
    const parent = nodeOf(runtime, args[0], "Group") as GroupState;
    const child = nodeOf(runtime, args[1]);
    if (child instanceof WorldState) throwJava(runtime, "java/lang/IllegalArgumentException", "World 不能作为子节点");
    if (child.parent) throwJava(runtime, "java/lang/IllegalArgumentException", "子节点已有父节点");
    for (let current: NodeState | null = parent; current; current = current.parent) {
      if (current === child) throwJava(runtime, "java/lang/IllegalArgumentException", "场景图出现环");
    }
    if (!(parent as GroupState).children) throwJava(runtime, "java/lang/IllegalArgumentException", "该节点不是 Group");
    (parent as GroupState).children.push(child);
    child.parent = parent as GroupState;
    return undefined;
  });
  setHandler(handlers, GROUP, "removeChild", "(Ljavax/microedition/m3g/Node;)V", (runtime, args) => {
    const parent = nodeOf(runtime, args[0], "Group") as GroupState;
    const child = nodeOf(runtime, args[1]);
    const index = parent.children.indexOf(child);
    if (index >= 0) {
      parent.children.splice(index, 1);
      child.parent = null;
    }
    return undefined;
  });
  setHandler(handlers, GROUP, "getChild", "(I)Ljavax/microedition/m3g/Node;", (runtime, args) => {
    const parent = nodeOf(runtime, args[0], "Group") as GroupState;
    const index = args[1] | 0;
    if (index < 0 || index >= parent.children.length) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Group.getChild 越界：${index}`);
    }
    return parent.children[index]?.handle ?? 0;
  });
  setHandler(handlers, GROUP, "getChildCount", "()I", (runtime, args) => ((nodeOf(runtime, args[0], "Group") as GroupState).children.length | 0));

  // -------------------------------------------------------------------- World
  setHandler(handlers, WORLD, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new WorldState(args[0]));
    return undefined;
  });
  setHandler(handlers, WORLD, "setActiveCamera", "(Ljavax/microedition/m3g/Camera;)V", (runtime, args) => {
    const world = hostOf<WorldState>(runtime, args[0], "World");
    world.activeCamera = args[1] ? hostOf<CameraState>(runtime, args[1], "Camera") : null;
    return undefined;
  });
  setHandler(handlers, WORLD, "getActiveCamera", "()Ljavax/microedition/m3g/Camera;", (runtime, args) => hostOf<WorldState>(runtime, args[0], "World").activeCamera?.handle ?? 0);
  setHandler(handlers, WORLD, "setBackground", "(Ljavax/microedition/m3g/Background;)V", (runtime, args) => {
    const world = hostOf<WorldState>(runtime, args[0], "World");
    world.background = args[1] ? hostOf<any>(runtime, args[1], "Background") : null;
    return undefined;
  });
  setHandler(handlers, WORLD, "getBackground", "()Ljavax/microedition/m3g/Background;", (runtime, args) => hostOf<WorldState>(runtime, args[0], "World").background?.handle ?? 0);

  // ------------------------------------------------------------------- Camera
  setHandler(handlers, CAMERA, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new CameraState(args[0]));
    return undefined;
  });
  setHandler(handlers, CAMERA, "setGeneric", "(Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = hostOf<CameraState>(runtime, args[0], "Camera");
    state.projectionType = 48;
    state.projectionMatrix = transformOf(runtime, args[1]).matrix.slice();
    state.projectionParams = null;
    return undefined;
  });
  setHandler(handlers, CAMERA, "setParallel", "(FFFF)V", (runtime, args) => {
    const state = hostOf<CameraState>(runtime, args[0], "Camera");
    const fovy = args[1] ?? 0;
    const aspect = args[2] ?? 0;
    const near = args[3] ?? 0;
    const far = args[4] ?? 0;
    if (!(fovy > 0 && aspect > 0 && near > 0 && far > 0) || !Number.isFinite(fovy + aspect + near + far)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Camera.setParallel 参数非法");
    }
    state.projectionType = 49;
    state.projectionParams = [fovy, aspect, near, far];
    state.projectionMatrix = cameraParallel(fovy, aspect, near, far);
    return undefined;
  });
  setHandler(handlers, CAMERA, "setPerspective", "(FFFF)V", (runtime, args) => {
    const state = hostOf<CameraState>(runtime, args[0], "Camera");
    const fovy = args[1] ?? 0;
    const aspect = args[2] ?? 0;
    const near = args[3] ?? 0;
    const far = args[4] ?? 0;
    if (!(fovy > 0 && fovy < 180 && aspect > 0 && near > 0 && far > 0) || !Number.isFinite(fovy + aspect + near + far)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Camera.setPerspective 参数非法");
    }
    state.projectionType = 50;
    state.projectionParams = [fovy, aspect, near, far];
    state.projectionMatrix = cameraPerspective(fovy, aspect, near, far);
    return undefined;
  });
  setHandler(handlers, CAMERA, "getProjection", "([F)I", (runtime, args) => {
    const state = hostOf<CameraState>(runtime, args[0], "Camera");
    if (args[1]) {
      const values = floatArrayValues(runtime, args[1], 4, "Camera.getProjection");
      if (state.projectionType !== 48 && state.projectionParams) writeFloats(values, 0, state.projectionParams);
    }
    return state.projectionType | 0;
  });
  setHandler(handlers, CAMERA, "getProjection", "(Ljavax/microedition/m3g/Transform;)I", (runtime, args) => {
    const state = hostOf<CameraState>(runtime, args[0], "Camera");
    copyIntoTransform(runtime, args[1], state.projectionMatrix);
    return state.projectionType | 0;
  });

  // --------------------------------------------------------------------- Mesh
  setHandler(handlers, MESH, "<init>", "(Ljavax/microedition/m3g/VertexBuffer;Ljavax/microedition/m3g/IndexBuffer;Ljavax/microedition/m3g/Appearance;)V", (runtime, args) => {
    meshInit(runtime, args[0], args[1], [args[2]], [args[3]]);
    return undefined;
  });
  setHandler(handlers, MESH, "<init>", "(Ljavax/microedition/m3g/VertexBuffer;[Ljavax/microedition/m3g/IndexBuffer;[Ljavax/microedition/m3g/Appearance;)V", (runtime, args) => {
    if (!args[2]) throwJava(runtime, "java/lang/NullPointerException", "Mesh submeshes 为空");
    const submeshHandles = runtime.arrayAt(args[2]).values.slice();
    let appearanceHandles: number[] | null = null;
    if (args[3]) appearanceHandles = runtime.arrayAt(args[3]).values.slice();
    meshInit(runtime, args[0], args[1], submeshHandles, appearanceHandles);
    return undefined;
  });
  setHandler(handlers, MESH, "getVertexBuffer", "()Ljavax/microedition/m3g/VertexBuffer;", (runtime, args) => hostOf<MeshState>(runtime, args[0], "Mesh").vertexBuffer?.handle ?? 0);
  setHandler(handlers, MESH, "getSubmeshCount", "()I", (runtime, args) => hostOf<MeshState>(runtime, args[0], "Mesh").submeshes.length | 0);
  setHandler(handlers, MESH, "getIndexBuffer", "(I)Ljavax/microedition/m3g/IndexBuffer;", (runtime, args) => {
    const state = hostOf<MeshState>(runtime, args[0], "Mesh");
    const index = args[1] | 0;
    if (index < 0 || index >= state.submeshes.length) throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Mesh submesh 越界：${index}`);
    return state.submeshes[index]?.indexBuffer.handle ?? 0;
  });
  setHandler(handlers, MESH, "getAppearance", "(I)Ljavax/microedition/m3g/Appearance;", (runtime, args) => {
    const state = hostOf<MeshState>(runtime, args[0], "Mesh");
    const index = args[1] | 0;
    if (index < 0 || index >= state.submeshes.length) throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Mesh submesh 越界：${index}`);
    return state.submeshes[index]?.appearance?.handle ?? 0;
  });
  setHandler(handlers, MESH, "setAppearance", "(ILjavax/microedition/m3g/Appearance;)V", (runtime, args) => {
    const state = hostOf<MeshState>(runtime, args[0], "Mesh");
    const index = args[1] | 0;
    if (index < 0 || index >= state.submeshes.length) throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Mesh submesh 越界：${index}`);
    state.submeshes[index]!.appearance = args[2] ? hostOf<AppearanceState>(runtime, args[2], "Appearance") : null;
    return undefined;
  });

  // ---------------------------------------------------------- MorphingMesh
  const objectArray = (runtime: Runtime, handle: number, what: string): number[] => {
    if (!handle) throwJava(runtime, "java/lang/NullPointerException", `${what} 数组为空`);
    return runtime.arrayAt(handle).values;
  };
  const morphInit = (
    runtime: Runtime,
    handle: number,
    baseHandle: number,
    targetsHandle: number,
    submeshHandles: number[],
    appearanceHandles: number[] | null,
  ): void => {
    if (!targetsHandle) throwJava(runtime, "java/lang/NullPointerException", "MorphingMesh targets 为空");
    const targetHandles = objectArray(runtime, targetsHandle, "MorphingMesh targets");
    if (targetHandles.length === 0) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "MorphingMesh 至少需要一个 morph target");
    }
    meshInit(runtime, handle, baseHandle, submeshHandles, appearanceHandles, (stateHandle) => new MorphingMeshState(stateHandle));
    const state = hostOf<MorphingMeshState>(runtime, handle, "MorphingMesh");
    state.morphTargets = targetHandles.map((target) => {
      if (!target) throwJava(runtime, "java/lang/NullPointerException", "MorphingMesh target 为空");
      const vertexBuffer = hostOf<VertexBufferState>(runtime, target, "VertexBuffer");
      if (state.vertexBuffer && vertexBuffer.vertexCount() !== state.vertexBuffer.vertexCount()) {
        throwJava(runtime, "java/lang/IllegalArgumentException", "Morph target 顶点数必须与 base 一致");
      }
      return { vertexBuffer, initialWeight: 0 };
    });
    state.weights = new Array(state.morphTargets.length).fill(0);
  };
  setHandler(handlers, MORPHING_MESH, "<init>", `(L${"javax/microedition/m3g"}/VertexBuffer;[L${"javax/microedition/m3g"}/VertexBuffer;L${"javax/microedition/m3g"}/IndexBuffer;L${"javax/microedition/m3g"}/Appearance;)V`, (runtime, args) => {
    morphInit(runtime, args[0], args[1], args[2], [args[3]], args[4] ? [args[4]] : null);
    return undefined;
  });
  setHandler(handlers, MORPHING_MESH, "<init>", `(L${"javax/microedition/m3g"}/VertexBuffer;[L${"javax/microedition/m3g"}/VertexBuffer;[L${"javax/microedition/m3g"}/IndexBuffer;[L${"javax/microedition/m3g"}/Appearance;)V`, (runtime, args) => {
    if (!args[3]) throwJava(runtime, "java/lang/NullPointerException", "MorphingMesh submeshes 为空");
    const submeshes = objectArray(runtime, args[3], "MorphingMesh submeshes");
    const appearances = args[4] ? objectArray(runtime, args[4], "MorphingMesh appearances") : null;
    morphInit(runtime, args[0], args[1], args[2], submeshes, appearances);
    return undefined;
  });
  setHandler(handlers, MORPHING_MESH, "getMorphTargetCount", "()I", (runtime, args) =>
    hostOf<MorphingMeshState>(runtime, args[0], "MorphingMesh").morphTargets.length,
  );
  setHandler(handlers, MORPHING_MESH, "getMorphTarget", "(I)Ljavax/microedition/m3g/VertexBuffer;", (runtime, args) => {
    const state = hostOf<MorphingMeshState>(runtime, args[0], "MorphingMesh");
    const index = args[1] | 0;
    if (index < 0 || index >= state.morphTargets.length) {
      throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Morph target 越界：${index}`);
    }
    return state.morphTargets[index]!.vertexBuffer.handle;
  });
  setHandler(handlers, MORPHING_MESH, "getWeights", "([F)V", (runtime, args) => {
    const state = hostOf<MorphingMeshState>(runtime, args[0], "MorphingMesh");
    const target = floatArrayValues(runtime, args[1], state.weights.length, "MorphingMesh weights");
    writeFloats(target, 0, state.weights);
    return undefined;
  });
  setHandler(handlers, MORPHING_MESH, "setWeights", "([F)V", (runtime, args) => {
    const state = hostOf<MorphingMeshState>(runtime, args[0], "MorphingMesh");
    const values = floatArrayValues(runtime, args[1], state.weights.length, "MorphingMesh weights");
    state.weights = values.slice(0, state.weights.length).map((value) => Math.fround(value));
    return undefined;
  });

  // ----------------------------------------------------------- SkinnedMesh
  const skinnedInit = (
    runtime: Runtime,
    handle: number,
    baseHandle: number,
    submeshHandles: number[],
    appearanceHandles: number[] | null,
    skeletonHandle: number,
  ): void => {
    if (!skeletonHandle) throwJava(runtime, "java/lang/NullPointerException", "SkinnedMesh skeleton 为空");
    meshInit(runtime, handle, baseHandle, submeshHandles, appearanceHandles, (stateHandle) => new SkinnedMeshState(stateHandle));
    const skeleton = hostOf<GroupState>(runtime, skeletonHandle, "Group");
    const state = hostOf<SkinnedMeshState>(runtime, handle, "SkinnedMesh");
    state.skeleton = skeleton;
    return undefined;
  };
  setHandler(handlers, SKINNED_MESH, "<init>", `(L${"javax/microedition/m3g"}/VertexBuffer;L${"javax/microedition/m3g"}/IndexBuffer;L${"javax/microedition/m3g"}/Appearance;L${"javax/microedition/m3g"}/Group;)V`, (runtime, args) => {
    skinnedInit(runtime, args[0], args[1], [args[2]], args[3] ? [args[3]] : null, args[4]);
    return undefined;
  });
  setHandler(handlers, SKINNED_MESH, "<init>", `(L${"javax/microedition/m3g"}/VertexBuffer;[L${"javax/microedition/m3g"}/IndexBuffer;[L${"javax/microedition/m3g"}/Appearance;L${"javax/microedition/m3g"}/Group;)V`, (runtime, args) => {
    if (!args[2]) throwJava(runtime, "java/lang/NullPointerException", "SkinnedMesh submeshes 为空");
    const submeshes = objectArray(runtime, args[2], "SkinnedMesh submeshes");
    const appearances = args[3] ? objectArray(runtime, args[3], "SkinnedMesh appearances") : null;
    skinnedInit(runtime, args[0], args[1], submeshes, appearances, args[4]);
    return undefined;
  });
  setHandler(handlers, SKINNED_MESH, "getSkeleton", "()Ljavax/microedition/m3g/Group;", (runtime, args) =>
    hostOf<SkinnedMeshState>(runtime, args[0], "SkinnedMesh").skeleton?.handle ?? 0,
  );
  setHandler(handlers, SKINNED_MESH, "addTransform", "(Ljavax/microedition/m3g/Node;III)V", (runtime, args) => {
    const state = hostOf<SkinnedMeshState>(runtime, args[0], "SkinnedMesh");
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "SkinnedMesh bone 为空");
    const node = nodeOf(runtime, args[1]);
    const weight = args[2] | 0;
    const firstVertex = args[3] | 0;
    const vertexCount = args[4] | 0;
    if (weight < 0) throwJava(runtime, "java/lang/IllegalArgumentException", "bone 权重不能为负");
    if (firstVertex < 0 || vertexCount <= 0) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "bone 顶点范围非法");
    }
    const maxVertices = state.vertexBuffer?.vertexCount() ?? 0;
    if (firstVertex + vertexCount > maxVertices) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "bone 顶点范围超出 VertexBuffer");
    }
    state.boneRefs.push({ node, firstVertex, vertexCount, weight });
    if (!state.bindTransforms.has(node)) state.bindTransforms.set(node, worldMatrix(node));
    return undefined;
  });
  setHandler(handlers, SKINNED_MESH, "getBoneTransform", "(Ljavax/microedition/m3g/Node;Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = hostOf<SkinnedMeshState>(runtime, args[0], "SkinnedMesh");
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "bone 为空");
    const node = nodeOf(runtime, args[1]);
    if (!state.boneRefs.some((ref) => ref.node === node)) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "bone 不属于该 SkinnedMesh");
    }
    const transform = hostOf<TransformState>(runtime, args[2], "Transform");
    transform.matrix = (state.bindTransforms.get(node) ?? worldMatrix(node)).slice();
    return undefined;
  });
  setHandler(handlers, SKINNED_MESH, "getBoneVertices", "(Ljavax/microedition/m3g/Node;[I[F)I", (runtime, args) => {
    const state = hostOf<SkinnedMeshState>(runtime, args[0], "SkinnedMesh");
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "bone 为空");
    const node = nodeOf(runtime, args[1]);
    const pairs: Array<[number, number]> = [];
    for (const ref of state.boneRefs) {
      if (ref.node !== node || ref.weight === 0) continue;
      for (let i = 0; i < ref.vertexCount; i += 1) pairs.push([ref.firstVertex + i, ref.weight]);
    }
    if (args[2] !== 0) {
      const indices = runtime.arrayAt(args[2]).values;
      for (let i = 0; i < pairs.length && i < indices.length; i += 1) indices[i] = pairs[i]![0];
    }
    if (args[3] !== 0) {
      const weights = runtime.arrayAt(args[3]).values;
      for (let i = 0; i < pairs.length && i < weights.length; i += 1) weights[i] = pairs[i]![1];
    }
    return pairs.length;
  });
}
