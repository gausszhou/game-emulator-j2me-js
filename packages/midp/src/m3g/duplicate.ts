import type { Runtime } from "@gausszhou/j2me-cldc";
import type { Mat4 } from "./math.ts";
import { setHandler, throwJava, type HandlerMap } from "./native.ts";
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
  Object3DState,
  PolygonModeState,
  RayIntersectionState,
  SkinnedMeshState,
  Sprite3DState,
  Texture2DState,
  TransformState,
  TransformableState,
  VertexArrayState,
  VertexBufferState,
  WorldState,
} from "./state.ts";

/**
 * `Object3D.duplicate()`（M3G-3 场景图复制）。
 *
 * 规范要点：
 * - 复制对象本身与所有属性；
 * - 若根是 Node，其子树（含 SkinnedMesh 的 skeleton Group）整体复制，
 *   根副本的 parent 为 null；
 * - 其他引用（材质、顶点数组、纹理、AnimationTrack 等）不复制，直接共享；
 * - 重复集中节点指向重复集中节点的引用（children / alignment / activeCamera /
 *   skeleton / boneRef）改为指向对应副本。
 */
function cloneStateShallow(original: Object3DState, newHandle: number): Object3DState {
  // 用原型复制而非构造器，兼容带必填构造参数的 Image2D/VertexArray 状态。
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clone = Object.create(Object.getPrototypeOf(original)) as any;
  Object.assign(clone, original);
  clone.handle = newHandle;

  if (original instanceof TransformState) {
    clone.matrix = original.matrix.slice();
  }
  if (original instanceof TransformableState) {
    clone.translation = [...original.translation];
    clone.scale = [...original.scale];
    clone.orientation = [...original.orientation];
    clone.generalTransform = original.generalTransform.slice();
  }
  if (original instanceof Object3DState) {
    clone.animationTracks = original.animationTracks.slice();
  }
  if (original instanceof NodeState) {
    clone.parent = null;
  }
  if (original instanceof GroupState) {
    clone.children = [];
  }
  if (original instanceof WorldState) {
    clone.activeCamera = original.activeCamera;
    clone.background = original.background;
  }
  if (original instanceof MeshState) {
    clone.submeshes = original.submeshes.map((submesh) => ({
      indexBuffer: submesh.indexBuffer,
      appearance: submesh.appearance,
    }));
  }
  if (original instanceof SkinnedMeshState) {
    clone.skeleton = original.skeleton;
    clone.boneRefs = original.boneRefs.map((ref) => ({ ...ref }));
    clone.bindTransforms = new Map(original.bindTransforms);
  }
  if (original instanceof MorphingMeshState) {
    clone.morphTargets = original.morphTargets.map((target) => ({ ...target }));
    clone.weights = original.weights.slice();
  }
  if (original instanceof Sprite3DState) {
    clone.crop = [...original.crop] as [number, number, number, number];
  }
  if (original instanceof CameraState) {
    clone.projectionMatrix = original.projectionMatrix.slice();
    clone.projectionParams = original.projectionParams
      ? ([...original.projectionParams] as [number, number, number, number])
      : null;
  }
  if (original instanceof Image2DState) {
    clone.pixels = new Uint8ClampedArray(original.pixels);
  }
  if (original instanceof VertexArrayState) {
    clone.data = new Int32Array(original.data);
  }
  if (original instanceof VertexBufferState) {
    clone.positionBias = [...original.positionBias];
    clone.texCoords = original.texCoords.map((entry) =>
      entry
        ? { array: entry.array, scale: entry.scale, bias: [...entry.bias] as [number, number, number] }
        : null,
    );
  }
  if (original instanceof IndexBufferState) {
    clone.triangles = original.triangles.slice();
  }
  if (original instanceof KeyframeSequenceState) {
    clone.keyTimes = original.keyTimes.slice();
    clone.keyValues = original.keyValues.map((values) => values.slice());
  }
  if (original instanceof AnimationControllerState || original instanceof AnimationTrackState) {
    // 原始字段均为标量与对象引用，浅拷贝已经足够。
  }
  if (original instanceof AppearanceState) {
    clone.textures = original.textures.slice();
  }
  if (original instanceof BackgroundState) {
    clone.crop = [...original.crop] as [number, number, number, number];
  }
  if (original instanceof RayIntersectionState) {
    clone.rayOrigin = [...original.rayOrigin];
    clone.rayDirection = [...original.rayDirection];
    clone.normal = [...original.normal];
    clone.textureS = original.textureS.slice();
    clone.textureT = original.textureT.slice();
  }
  if (
    original instanceof MaterialState ||
    original instanceof PolygonModeState ||
    original instanceof CompositingModeState ||
    original instanceof FogState ||
    original instanceof LightState ||
    original instanceof Texture2DState
  ) {
    // 这些状态只有标量与共享引用。
  }
  return clone as Object3DState;
}

function collectNodeSubtree(root: NodeState): NodeState[] {
  const collected: NodeState[] = [];
  const seen = new Set<NodeState>();
  const visit = (node: NodeState): void => {
    if (seen.has(node)) return;
    seen.add(node);
    collected.push(node);
    if (node instanceof GroupState) {
      for (const child of node.children) visit(child);
    }
    if (node instanceof SkinnedMeshState && node.skeleton) visit(node.skeleton);
  };
  visit(root);
  return collected;
}

export function duplicateObject(runtime: Runtime, originalHandle: number): number {
  if (!originalHandle) throwJava(runtime, "java/lang/NullPointerException", "duplicate 的对象为空");
  const original = runtime.hostAt<Object3DState>(originalHandle);
  const className = runtime.classNameOf(originalHandle);
  const clonedHandles = new Map<Object3DState, number>();
  const clonedStates = new Map<Object3DState, Object3DState>();

  if (original instanceof NodeState) {
    const originals = collectNodeSubtree(original);
    for (const node of originals) {
      const handle = runtime.allocateObject(className);
      const clone = cloneStateShallow(node, handle);
      clonedHandles.set(node, handle);
      clonedStates.set(node, clone);
      runtime.setHost(handle, clone);
    }
    const mappedNode = (node: NodeState | null): NodeState | null => {
      if (!node) return null;
      return (clonedStates.get(node) as NodeState | undefined) ?? node;
    };
    for (const node of originals) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const clone = clonedStates.get(node)! as any;
      if (clone instanceof GroupState && node instanceof GroupState) {
        clone.children = node.children.map((child) => mappedNode(child)!);
        for (const child of clone.children) child.parent = clone;
      }
      if (clone instanceof NodeState && node instanceof NodeState) {
        clone.zRef = mappedNode(node.zRef);
        clone.yRef = mappedNode(node.yRef);
      }
      if (clone instanceof WorldState && node instanceof WorldState) {
        clone.activeCamera = node.activeCamera
          ? ((clonedStates.get(node.activeCamera) as CameraState | undefined) ?? node.activeCamera)
          : null;
      }
      if (clone instanceof SkinnedMeshState && node instanceof SkinnedMeshState) {
        clone.skeleton = node.skeleton
          ? ((clonedStates.get(node.skeleton) as GroupState | undefined) ?? node.skeleton)
          : null;
        clone.boneRefs = clone.boneRefs.map((ref) => ({
          ...ref,
          node: mappedNode(ref.node)!,
        }));
        const remapped = new Map<NodeState, Mat4>();
        for (const [bone, matrix] of node.bindTransforms) {
          const mappedBone = mappedNode(bone)!;
          remapped.set(mappedBone, matrix.slice());
        }
        clone.bindTransforms = remapped;
      }
    }
    // 父指针：只为克隆子树内部的父子关系赋值（根保持 null）。
    for (const node of originals) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const clone = clonedStates.get(node)! as any;
      if (node.parent) {
        const mappedParent = clonedStates.get(node.parent) as NodeState | undefined;
        if (mappedParent) clone.parent = mappedParent;
      }
    }
    return clonedHandles.get(original)!;
  }

  const handle = runtime.allocateObject(className);
  runtime.setHost(handle, cloneStateShallow(original, handle));
  return handle;
}

export function installDuplicateHandlers(handlers: HandlerMap): void {
  setHandler(handlers, "Object3D", "duplicate", "()Ljavax/microedition/m3g/Object3D;", (runtime, args) =>
    duplicateObject(runtime, args[0]),
  );
}
