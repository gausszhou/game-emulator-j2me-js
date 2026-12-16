import type { Runtime } from "@gausszhou/j2me-cldc";
import { identity, matApply4, matInvert, matMul, type Mat4, type Vec3 } from "./math.ts";
import { floatArrayValues, hostOf, setHandler, throwJava, writeFloats, type HandlerMap } from "./native.ts";
import {
  CameraState,
  GroupState,
  MeshState,
  MorphingMeshState,
  NodeState,
  PolygonModeState,
  RayIntersectionState,
} from "./state.ts";

/**
 * M3G 拾取：`Group.pick` 与 `RayIntersection`。
 *
 * 拾取把拾取射线变换到每个 Mesh 的局部空间，逐三角形做 Möller–Trumbore
 * 相交测试，并按 PolygonMode 的 winding/culling 剔除背面。命中结果换算回
 * 调用方 Group 的坐标系，距离按射线长度归一化（即 Möller–Trumbore 的 t）。
 */

const GROUP = "Group";
const RAY_INTERSECTION = "RayIntersection";

export function installPickingHandlers(handlers: HandlerMap): void {
  const riOf = (runtime: Runtime, handle: number): RayIntersectionState =>
    hostOf<RayIntersectionState>(runtime, handle, "RayIntersection");

  // ------------------------------------------------------------ RayIntersection
  setHandler(handlers, RAY_INTERSECTION, "<init>", "()V", (runtime, args) => {
    runtime.setHost(args[0], new RayIntersectionState(args[0]));
    return undefined;
  });
  setHandler(handlers, RAY_INTERSECTION, "getDistance", "()F", (runtime, args) =>
    riOf(runtime, args[0]).distance,
  );
  setHandler(handlers, RAY_INTERSECTION, "getIntersected", "()Ljavax/microedition/m3g/Node;", (runtime, args) =>
    riOf(runtime, args[0]).intersected?.handle ?? 0,
  );
  setHandler(handlers, RAY_INTERSECTION, "getSubmeshIndex", "()I", (runtime, args) =>
    riOf(runtime, args[0]).submeshIndex | 0,
  );
  setHandler(handlers, RAY_INTERSECTION, "getNormalX", "()F", (runtime, args) =>
    riOf(runtime, args[0]).normal[0],
  );
  setHandler(handlers, RAY_INTERSECTION, "getNormalY", "()F", (runtime, args) =>
    riOf(runtime, args[0]).normal[1],
  );
  setHandler(handlers, RAY_INTERSECTION, "getNormalZ", "()F", (runtime, args) =>
    riOf(runtime, args[0]).normal[2],
  );
  setHandler(handlers, RAY_INTERSECTION, "getRay", "([F)V", (runtime, args) => {
    const state = riOf(runtime, args[0]);
    const values = floatArrayValues(runtime, args[1], 6, "RayIntersection.getRay");
    writeFloats(values, 0, [...state.rayOrigin, ...state.rayDirection]);
    return undefined;
  });
  setHandler(handlers, RAY_INTERSECTION, "getTextureS", "(I)F", (runtime, args) => {
    const state = riOf(runtime, args[0]);
    const index = args[1] | 0;
    return state.textureS[index] ?? 0;
  });
  setHandler(handlers, RAY_INTERSECTION, "getTextureT", "(I)F", (runtime, args) => {
    const state = riOf(runtime, args[0]);
    const index = args[1] | 0;
    return state.textureT[index] ?? 0;
  });

  // ------------------------------------------------------------------- Group.pick
  setHandler(handlers, GROUP, "pick", "(IFFFFFFLjavax/microedition/m3g/RayIntersection;)Z", (runtime, args) => {
    const group = hostOf<GroupState>(runtime, args[0], "Group");
    const scope = args[1] | 0;
    const origin: Vec3 = [Math.fround(args[2] ?? 0), Math.fround(args[3] ?? 0), Math.fround(args[4] ?? 0)];
    const direction: Vec3 = [Math.fround(args[5] ?? 0), Math.fround(args[6] ?? 0), Math.fround(args[7] ?? 0)];
    if (direction[0] === 0 && direction[1] === 0 && direction[2] === 0) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "拾取射线方向不能为零向量");
    }
    const result = pickRay(group, scope, origin, direction);
    if (!result) return 0;
    const riHandle = args[8];
    if (riHandle !== 0) fillIntersection(runtime, riOf(runtime, riHandle), result);
    return 1;
  });
  setHandler(
    handlers,
    GROUP,
    "pick",
    "(IFFLjavax/microedition/m3g/Camera;Ljavax/microedition/m3g/RayIntersection;)Z",
    (runtime, args) => {
      const group = hostOf<GroupState>(runtime, args[0], "Group");
      const scope = args[1] | 0;
      const x = Math.fround(args[2] ?? 0);
      const y = Math.fround(args[3] ?? 0);
      if (!args[4]) throwJava(runtime, "java/lang/NullPointerException", "Camera 为空");
      const camera = hostOf<CameraState>(runtime, args[4], "Camera");
      const ray = screenRay(runtime, group, camera, x, y);
      const result = pickRay(group, scope, ray.origin, ray.direction);
      if (!result) return 0;
      const riHandle = args[5];
      if (riHandle !== 0) fillIntersection(runtime, riOf(runtime, riHandle), result);
      return 1;
    },
  );
}

interface PickHit {
  node: MeshState;
  submeshIndex: number;
  distance: number;
  normal: Vec3;
  origin: Vec3;
  direction: Vec3;
  textureS: number[];
  textureT: number[];
}

function worldMatrixOf(node: NodeState): Mat4 {
  const chain: NodeState[] = [];
  let current: NodeState | null = node;
  while (current) {
    chain.push(current);
    current = current.parent;
  }
  let matrix = identity();
  for (let i = chain.length - 1; i >= 0; i -= 1) matrix = matMul(matrix, chain[i]!.compositeMatrix());
  return matrix;
}

/** Camera 视口坐标 (x,y) ∈ [0,1]² → 调用 Group 坐标系中的拾取射线。 */
function screenRay(
  runtime: Runtime,
  group: GroupState,
  camera: CameraState,
  x: number,
  y: number,
): { origin: Vec3; direction: Vec3 } {
  const inverseProjection = matInvert(camera.projectionMatrix);
  if (!inverseProjection) throwJava(runtime, "java/lang/ArithmeticException", "相机投影矩阵不可逆");
  const groupMatrix = worldMatrixOf(group);
  const inverseGroup = matInvert(groupMatrix);
  if (!inverseGroup) throwJava(runtime, "java/lang/ArithmeticException", "Group 变换不可逆");
  const cameraMatrix = worldMatrixOf(camera);
  const cameraToGroup = matMul(inverseGroup, cameraMatrix);

  const unproject = (ndcZ: number): Vec3 => {
    const nx = 2 * x - 1;
    const ny = 1 - 2 * y;
    const [vx, vy, vz, vw] = matApply4(inverseProjection, nx, ny, ndcZ, 1);
    const w = Math.abs(vw) > 1e-12 ? vw : 1;
    const [gx, gy, gz] = matApply4(cameraToGroup, vx / w, vy / w, vz / w, 1);
    return [gx, gy, gz];
  };
  const near = unproject(-1);
  const far = unproject(1);
  return {
    origin: near,
    direction: [far[0] - near[0], far[1] - near[1], far[2] - near[2]],
  };
}

function scopeMatches(scope: number, nodeScope: number): boolean {
  if (scope === -1 || nodeScope === -1) return true;
  return (scope & nodeScope) !== 0;
}

function pickRay(
  group: GroupState,
  scope: number,
  origin: Vec3,
  direction: Vec3,
): PickHit | null {
  const meshes: Array<{ mesh: MeshState; relative: Mat4 }> = [];
  const visit = (node: NodeState, parentMatrix: Mat4): void => {
    const local = matMul(parentMatrix, node.compositeMatrix());
    if (node instanceof MeshState && node.pickingEnabled && node.renderingEnabled) {
      if (scopeMatches(scope, node.scope)) meshes.push({ mesh: node, relative: local });
    }
    if (node instanceof GroupState) {
      for (const child of node.children) visit(child, local);
    }
  };
  for (const child of group.children) visit(child, identity());

  let best: PickHit | null = null;
  const rayDirectionLength = Math.hypot(direction[0], direction[1], direction[2]);
  if (rayDirectionLength < 1e-12) return null;

  for (const { mesh, relative } of meshes) {
    const vertexBuffer = mesh.vertexBuffer;
    if (!vertexBuffer?.positions) continue;
    const inverseRelative = matInvert(relative);
    if (!inverseRelative) continue;
    const localOrigin4 = matApply4(inverseRelative, origin[0], origin[1], origin[2], 1);
    const localOrigin: Vec3 = [localOrigin4[0], localOrigin4[1], localOrigin4[2]];
    const localDir: Vec3 = [
      (inverseRelative[0] ?? 0) * direction[0] +
        (inverseRelative[1] ?? 0) * direction[1] +
        (inverseRelative[2] ?? 0) * direction[2],
      (inverseRelative[4] ?? 0) * direction[0] +
        (inverseRelative[5] ?? 0) * direction[1] +
        (inverseRelative[6] ?? 0) * direction[2],
      (inverseRelative[8] ?? 0) * direction[0] +
        (inverseRelative[9] ?? 0) * direction[1] +
        (inverseRelative[10] ?? 0) * direction[2],
    ];
    const positions = vertexBuffer.positions;
    const scale = vertexBuffer.positionScale;
    const bias = vertexBuffer.positionBias;
    const morph = mesh instanceof MorphingMeshState && mesh.morphTargets.length > 0 ? mesh : null;

    const vertexAt = (index: number): Vec3 => {
      const base = index * 3;
      let rx = positions.data[base] ?? 0;
      let ry = positions.data[base + 1] ?? 0;
      let rz = positions.data[base + 2] ?? 0;
      if (morph) {
        for (let t = 0; t < morph.morphTargets.length; t += 1) {
          const weight = morph.weights[t] ?? 0;
          if (weight === 0) continue;
          const target = morph.morphTargets[t]!.vertexBuffer.positions;
          if (!target) continue;
          rx += weight * ((target.data[base] ?? 0) - (positions.data[base] ?? 0));
          ry += weight * ((target.data[base + 1] ?? 0) - (positions.data[base + 1] ?? 0));
          rz += weight * ((target.data[base + 2] ?? 0) - (positions.data[base + 2] ?? 0));
        }
      }
      return [rx * scale + (bias[0] ?? 0), ry * scale + (bias[1] ?? 0), rz * scale + (bias[2] ?? 0)];
    };

    for (let submeshIndex = 0; submeshIndex < mesh.submeshes.length; submeshIndex += 1) {
      const submesh = mesh.submeshes[submeshIndex]!;
      const triangles = submesh.indexBuffer.triangles;
      const polygon = submesh.appearance?.polygonMode ?? DEFAULT_POLYGON;
      const culling = polygon.culling;
      const winding = polygon.winding;
      for (let t = 0; t + 2 < triangles.length; t += 3) {
        const ia = triangles[t]!;
        const ib = triangles[t + 1]!;
        const ic = triangles[t + 2]!;
        const v0 = vertexAt(ia);
        const v1 = vertexAt(ib);
        const v2 = vertexAt(ic);
        const e1x = v1[0] - v0[0];
        const e1y = v1[1] - v0[1];
        const e1z = v1[2] - v0[2];
        const e2x = v2[0] - v0[0];
        const e2y = v2[1] - v0[1];
        const e2z = v2[2] - v0[2];
        const px = localDir[1] * e2z - localDir[2] * e2y;
        const py = localDir[2] * e2x - localDir[0] * e2z;
        const pz = localDir[0] * e2y - localDir[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inverseDet = 1 / det;
        const tx = localOrigin[0] - v0[0];
        const ty = localOrigin[1] - v0[1];
        const tz = localOrigin[2] - v0[2];
        const u = (tx * px + ty * py + tz * pz) * inverseDet;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (localDir[0] * qx + localDir[1] * qy + localDir[2] * qz) * inverseDet;
        if (v < 0 || u + v > 1) continue;
        const distance = (e2x * qx + e2y * qy + e2z * qz) * inverseDet;
        if (distance <= 1e-6) continue;
        if (best && distance >= best.distance) continue;

        // 法线与剔除：局部空间三角形法线，按 winding 决定正面。
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nLength = Math.hypot(nx, ny, nz);
        if (nLength < 1e-12) continue;
        nx /= nLength;
        ny /= nLength;
        nz /= nLength;
        const facing = localDir[0] * nx + localDir[1] * ny + localDir[2] * nz;
        const frontHit = winding === 169 ? facing > 0 : facing < 0;
        if (culling === 160 && !frontHit) continue; // CULL_BACK
        if (culling === 161 && frontHit) continue; // CULL_FRONT

        // 法线变换回 Group 空间
        const gx =
          (relative[0] ?? 0) * nx + (relative[1] ?? 0) * ny + (relative[2] ?? 0) * nz;
        const gy =
          (relative[4] ?? 0) * nx + (relative[5] ?? 0) * ny + (relative[6] ?? 0) * nz;
        const gz =
          (relative[8] ?? 0) * nx + (relative[9] ?? 0) * ny + (relative[10] ?? 0) * nz;
        const gLength = Math.hypot(gx, gy, gz) || 1;
        const normal: Vec3 = [gx / gLength, gy / gLength, gz / gLength];

        const textureS: number[] = new Array(8).fill(0);
        const textureT: number[] = new Array(8).fill(0);
        const w0 = 1 - u - v;
        for (let unit = 0; unit < 8; unit += 1) {
          const tex = vertexBuffer.texCoords[unit];
          if (!tex) continue;
          const sample = (index: number): [number, number] => {
            const offset = index * tex.array.numComponents;
            return [
              (tex.array.data[offset] ?? 0) * tex.scale + tex.bias[0],
              (tex.array.data[offset + 1] ?? 0) * tex.scale + tex.bias[1],
            ];
          };
          const t0 = sample(ia);
          const t1 = sample(ib);
          const t2 = sample(ic);
          textureS[unit] = t0[0] * w0 + t1[0] * u + t2[0] * v;
          textureT[unit] = t0[1] * w0 + t1[1] * u + t2[1] * v;
        }

        best = {
          node: mesh,
          submeshIndex,
          distance,
          normal,
          origin: [origin[0], origin[1], origin[2]],
          direction: [direction[0], direction[1], direction[2]],
          textureS,
          textureT,
        };
      }
    }
  }
  return best;
}

const DEFAULT_POLYGON = new PolygonModeState(0);

function fillIntersection(runtime: Runtime, state: RayIntersectionState, hit: PickHit): void {
  void runtime;
  state.rayOrigin = hit.origin;
  state.rayDirection = hit.direction;
  state.intersected = hit.node;
  state.submeshIndex = hit.submeshIndex;
  state.distance = hit.distance;
  state.normal = hit.normal;
  state.textureS = hit.textureS;
  state.textureT = hit.textureT;
}
