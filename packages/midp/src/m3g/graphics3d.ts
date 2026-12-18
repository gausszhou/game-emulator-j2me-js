import type { Runtime } from "@gausszhou/j2me-cldc";
import { Surface } from "@gausszhou/j2me-pal";
import type { Graphics as LcduiGraphics, PixelBuffer } from "../Graphics.ts";
import { markPixelBufferDirty, syncPixelBuffer } from "../Canvas2DGraphics.ts";
import { identity, matInvert, matMul, type Mat4 } from "./math.ts";
import { hostOf, setHandler, throwJava, type HandlerMap } from "./native.ts";
import {
  clearViewport,
  drawSprite,
  drawSubmesh,
  type DrawCall,
  type LightingContext,
  type RenderTarget,
  type RenderView,
  type RenderViewport,
  type SkinBinding,
  type SpriteDrawCall,
} from "./rasterizer.ts";
import type { M3gClearSpec, M3gRenderBackend } from "./backend.ts";
import {
  AppearanceState,
  BackgroundState,
  CameraState,
  GroupState,
  Image2DState,
  IndexBufferState,
  LightState,
  MeshState,
  MorphingMeshState,
  NodeState,
  SkinnedMeshState,
  Sprite3DState,
  TransformState,
  VertexBufferState,
  WorldState,
} from "./state.ts";

const GRAPHICS_3D = "Graphics3D";
const SCREEN = "javax/microedition/m3g/Graphics3D";

export interface Graphics3DContext {
  graphics?: Graphics3DState;
  backend?: M3gRenderBackend;
}

interface TargetBinding {
  readonly handle: number;
  readonly pixels: Uint8ClampedArray;
  /** 渲染目标对应的 LCDUI Surface/Image；用于按需同步隐藏 Canvas2D 像素。 */
  readonly pixelBuffer: PixelBuffer | null;
  readonly surface: Surface | null;
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly clipX: number;
  readonly clipY: number;
  readonly clipWidth: number;
  readonly clipHeight: number;
  readonly depth: Float32Array;
  readonly depthEnabled: boolean;
  /** Image2D 目标格式；Graphics 目标为 null。 */
  readonly format: number | null;
  /** Image2D 目标状态；用于后端读回后递增纹理版本。 */
  readonly image: Image2DState | null;
  /** 普通 Surface 目标允许后端跳过 CPU 回读，由帧呈现器直接合成 GPU 纹理。 */
  readonly gpuComposable: boolean;
}

export class Graphics3DState {
  handle = 0;
  target: TargetBinding | null = null;
  viewportX = 0;
  viewportY = 0;
  viewportWidth = 0;
  viewportHeight = 0;
  depthNear = 0;
  depthFar = 1;
  hints = 0;
  camera: CameraState | null = null;
  cameraTransform: Mat4 = identity();
  lights: Array<{ light: LightState; transform: Mat4 }> = [];
  lightTop = 0;
  backend?: M3gRenderBackend;
}

function currentGraphics(runtime: Runtime, handle: number): Graphics3DState {
  return hostOf<Graphics3DState>(runtime, handle, "Graphics3D");
}

function visibleViewport(runtime: Runtime, state: Graphics3DState): RenderViewport {
  const target = state.target;
  if (!target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
  const deviceX = target.originX + state.viewportX;
  const deviceY = target.originY + state.viewportY;
  const clipLeft = Math.max(deviceX, target.clipX);
  const clipTop = Math.max(deviceY, target.clipY);
  const clipRight = Math.min(deviceX + state.viewportWidth, target.clipX + target.clipWidth);
  const clipBottom = Math.min(deviceY + state.viewportHeight, target.clipY + target.clipHeight);
  return {
    x: deviceX,
    y: deviceY,
    width: state.viewportWidth,
    height: state.viewportHeight,
    clipX: clipLeft,
    clipY: clipTop,
    clipWidth: Math.max(0, clipRight - clipLeft),
    clipHeight: Math.max(0, clipBottom - clipTop),
  };
}

function renderTargetOf(runtime: Runtime, state: Graphics3DState): RenderTarget {
  const target = state.target;
  if (!target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
  return {
    pixels: target.pixels,
    surface: target.surface ?? undefined,
    width: target.width,
    height: target.height,
    depth: target.depth,
    depthEnabled: target.depthEnabled,
    gpuComposable: target.gpuComposable,
  };
}

function clearWithBackground(runtime: Runtime, state: Graphics3DState, background: BackgroundState | null): void {
  const target = state.target;
  if (!target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
  if (background?.image) {
    if (target.format !== null && background.image.format !== target.format) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "背景图格式与渲染目标不一致");
    }
  }
  const viewport = visibleViewport(runtime, state);
  const colorClear = background ? background.colorClearEnabled : true;
  // 整屏清屏会把目标全部像素覆写掉，无需先把隐藏 Canvas2D 回读进像素缓冲。
  const fullOverwrite =
    colorClear &&
    viewport.clipX === 0 &&
    viewport.clipY === 0 &&
    viewport.clipWidth === target.width &&
    viewport.clipHeight === target.height;
  if (!fullOverwrite && target.pixelBuffer) syncPixelBuffer(target.pixelBuffer);
  state.backend?.invalidateGpuFrame?.(target.pixels);
  clearViewport(renderTargetOf(runtime, state), viewport, background, target.format);
  if (target.pixelBuffer) markPixelBufferDirty(target.pixelBuffer);
}

function effectiveAlphaPath(node: NodeState, parentAlpha: number): number {
  return parentAlpha * node.alphaFactor;
}

/** 从 World 根节点向下求一个节点的世界矩阵；World 自身变换被忽略。 */
function worldMatrixFromWorld(node: NodeState, world: WorldState): Mat4 | null {
  const chain: NodeState[] = [];
  let current: NodeState | null = node;
  while (current) {
    if (current === world) break;
    chain.push(current);
    current = current.parent;
  }
  if (current !== world) return null;
  let matrix = identity();
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    matrix = matMul(matrix, chain[i]!.compositeMatrix());
  }
  return matrix;
}

/** 节点自身的世界矩阵（仅用于骨骼绑定姿态与当前姿态，不含 World 根变换）。 */
function nodeWorldMatrix(node: NodeState): Mat4 {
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

/** 为 SkinnedMesh 计算当前姿态相对绑定姿态的变形矩阵。 */
function buildSkin(node: SkinnedMeshState, meshWorld: Mat4): { bindings: SkinBinding[] } | undefined {
  if (node.boneRefs.length === 0) return undefined;
  const inverseMesh = matInvert(meshWorld);
  if (!inverseMesh) return undefined;
  const bindings: SkinBinding[] = [];
  for (const ref of node.boneRefs) {
    let bind = node.bindTransforms.get(ref.node);
    if (!bind) {
      // 从文件加载的骨骼没有经过 addTransform，首次渲染时把当前姿态视为绑定姿态。
      bind = nodeWorldMatrix(ref.node);
      node.bindTransforms.set(ref.node, bind);
    }
    const inverseBind = matInvert(bind);
    if (!inverseBind) continue;
    const current = nodeWorldMatrix(ref.node);
    const deform = matMul(inverseMesh, matMul(current, matMul(inverseBind, meshWorld)));
    bindings.push({
      firstVertex: ref.firstVertex,
      vertexCount: ref.vertexCount,
      weight: ref.weight,
      deform,
    });
  }
  return bindings.length > 0 ? { bindings } : undefined;
}

function collectDrawsFromNode(
  runtime: Runtime,
  node: NodeState,
  worldMatrix: Mat4,
  inheritedAlpha: number,
  draws: DrawCall[],
  sprites: SpriteDrawCall[],
  explicitScope: number | null,
  cameraScope: number,
): void {
  if (!node.renderingEnabled) return;
  const alpha = effectiveAlphaPath(node, inheritedAlpha);
  if (node instanceof MeshState) {
    const vb = node.vertexBuffer;
    if (!vb) return;
    const objectScope = explicitScope ?? node.scope;
    if (objectScope !== -1 && cameraScope !== -1 && (objectScope & cameraScope) === 0) return;
    for (const submesh of node.submeshes) {
      if (!submesh.appearance) continue;
      if (!submesh.indexBuffer) continue;
      const appearance = submesh.appearance;
      const compositing = appearance.compositingMode;
      const blended = (compositing?.blending ?? 68) !== 68;
      const morph =
        node instanceof MorphingMeshState && node.morphTargets.length > 0
          ? {
              targets: node.morphTargets.map((target) => target.vertexBuffer),
              weights: node.weights,
            }
          : undefined;
      const skin = node instanceof SkinnedMeshState ? buildSkin(node, worldMatrix) : undefined;
      draws.push({
        vertices: vb,
        triangles: submesh.indexBuffer,
        appearance,
        modelMatrix: worldMatrix,
        alphaFactor: alpha,
        layer: appearance.layer,
        blended,
        morph,
        skin,
      });
    }
    return;
  }
  if (node instanceof Sprite3DState) {
    if (!node.image) return;
    const objectScope = explicitScope ?? node.scope;
    if (objectScope !== -1 && cameraScope !== -1 && (objectScope & cameraScope) === 0) return;
    const compositing = node.appearance?.compositingMode;
    sprites.push({
      image: node.image,
      appearance: node.appearance,
      crop: node.crop,
      scaled: node.scaled,
      modelMatrix: worldMatrix,
      alphaFactor: alpha,
      layer: node.appearance?.layer ?? 0,
      blended: (compositing?.blending ?? 68) !== 68,
    });
    return;
  }
  if (node instanceof GroupState) {
    // 根 Group/Mesh 的变换由调用方给出；子节点才乘自己的局部变换。
    for (const child of node.children) {
      const childWorld = matMul(worldMatrix, child.compositeMatrix());
      collectDrawsFromNode(runtime, child, childWorld, alpha, draws, sprites, explicitScope, cameraScope);
    }
  }
}

function collectLights(
  world: WorldState,
  drawsLights: Array<{ light: LightState; transform: Mat4 }>,
): void {
  const visit = (node: NodeState, worldMatrix: Mat4): void => {
    if (!node.renderingEnabled) return;
    if (node instanceof LightState) {
      drawsLights.push({ light: node, transform: worldMatrix });
    }
    if (node instanceof GroupState) {
      for (const child of node.children) {
        visit(child, matMul(worldMatrix, child.compositeMatrix()));
      }
    }
  };
  for (const child of world.children) {
    visit(child, child.compositeMatrix());
  }
}

function makeRenderView(
  runtime: Runtime,
  state: Graphics3DState,
  camera: CameraState,
  cameraWorld: Mat4,
  lighting?: RenderView["lighting"],
): RenderView | null {
  const target = renderTargetOf(runtime, state);
  const viewport = visibleViewport(runtime, state);
  if (viewport.clipWidth <= 0 || viewport.clipHeight <= 0) return null;
  const viewMatrix = matInvert(cameraWorld);
  if (!viewMatrix) throwJava(runtime, "java/lang/ArithmeticException", "相机变换矩阵不可逆");
  return {
    runtime,
    target,
    viewport,
    depthNear: state.depthNear,
    depthFar: state.depthFar,
    viewMatrix,
    projection: camera.projectionMatrix,
    lighting,
  };
}

/**
 * 把当前灯光列表整理成光栅器使用的上下文；环境光单独累加。
 *
 * 没有任何灯光时返回 null：M3G 的默认行为是直接使用材质/顶点颜色，
 * 不能把「无光照」当成「全黑」。这也保证 M3G-2 的静态场景像素不变。
 */
function buildLighting(state: Graphics3DState, cameraWorld: Mat4): LightingContext | null {
  const ambient: [number, number, number] = [0, 0, 0];
  const lights: Array<{ light: LightState; worldTransform: Mat4 }> = [];
  let any = false;
  for (const slot of state.lights) {
    if (!slot) continue;
    const { light, transform } = slot;
    if (!light.renderingEnabled) continue;
    any = true;
    const intensity = light.intensity;
    if (light.mode === 128) {
      ambient[0] += ((light.color >>> 16) & 0xff) / 255 * intensity;
      ambient[1] += ((light.color >>> 8) & 0xff) / 255 * intensity;
      ambient[2] += (light.color & 0xff) / 255 * intensity;
    } else {
      lights.push({ light, worldTransform: transform });
    }
  }
  if (!any) return null;
  return {
    lights,
    ambientLight: ambient,
    cameraWorldMatrix: cameraWorld,
    localCameraLighting: false,
  };
}

function buildClearSpec(state: Graphics3DState, background: BackgroundState | null): M3gClearSpec {
  const target = state.target;
  const colorClear = background ? background.colorClearEnabled : true;
  const depthClear = background ? background.depthClearEnabled : true;
  const color = background ? background.color : 0;
  const alpha = target?.format === 99 ? 255 : (color >>> 24) & 0xff;
  const image = background?.image ?? null;
  const crop = background?.crop ?? [0, 0, 0, 0];
  const hasBackgroundImage = Boolean(
    image && image.width > 0 && image.height > 0 && crop[2] > 0 && crop[3] > 0,
  );
  return {
    colorClear,
    depthClear,
    argb: (alpha << 24) | (color & 0xffffff),
    hasBackgroundImage,
  };
}

function renderDraws(
  runtime: Runtime,
  state: Graphics3DState,
  draws: DrawCall[],
  sprites: SpriteDrawCall[],
  camera: CameraState,
  cameraWorld: Mat4,
  background: BackgroundState | null = null,
  clear = false,
): void {
  if (!clear && draws.length === 0 && sprites.length === 0) return;
  if (draws.length > 0 || sprites.length > 0) {
    draws.sort((a, b) => a.layer - b.layer || Number(a.blended) - Number(b.blended));
    sprites.sort((a, b) => a.layer - b.layer || Number(a.blended) - Number(b.blended));
  }
  const backend = state.backend;
  const hasGeometry = draws.length > 0 || sprites.length > 0;
  const lighting = hasGeometry ? buildLighting(state, cameraWorld) : undefined;
  const view = makeRenderView(runtime, state, camera, cameraWorld, lighting ?? undefined);
  if (view) {
    const colorClear = background ? background.colorClearEnabled : true;
    const fullOverwrite =
      clear &&
      colorClear &&
      view.viewport.clipX === 0 &&
      view.viewport.clipY === 0 &&
      view.viewport.clipWidth === view.target.width &&
      view.viewport.clipHeight === view.target.height;
    // 非整屏覆写时软件光栅器/GPU 底图需要隐藏 Canvas2D 的最新像素；
    // 整屏清屏的纯 3D 帧完全跳过 getImageData 回读。
    if (!fullOverwrite && state.target?.pixelBuffer) syncPixelBuffer(state.target.pixelBuffer);
  }
  if (backend && view) {
    try {
      const handled = backend.renderFrame({
        target: view.target,
        view,
        draws,
        sprites,
        clear: clear ? buildClearSpec(state, background) : null,
      });
      if (handled) {
        if (state.target?.pixelBuffer) markPixelBufferDirty(state.target.pixelBuffer);
        return;
      }
    } catch (error) {
      // 后端异常不能中断游戏：回落到软件光栅器。
      console.warn("[m3g] GPU 后端渲染失败，回落软件光栅器", error);
    }
  }
  if (state.target && !clear) backend?.invalidateGpuFrame?.(state.target.pixels);
  if (clear) clearWithBackground(runtime, state, background);
  if (draws.length === 0 && sprites.length === 0) return;
  if (!view) return;
  for (const draw of draws) drawSubmesh(view, draw);
  for (const sprite of sprites) drawSprite(view, sprite);
  if (state.target?.pixelBuffer) markPixelBufferDirty(state.target.pixelBuffer);
}

function bindTarget(runtime: Runtime, state: Graphics3DState, targetHandle: number, depthBuffer: boolean, hints: number): void {
  if (!targetHandle) throwJava(runtime, "java/lang/NullPointerException", "bindTarget 目标为空");
  if (state.target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 已绑定渲染目标");
  if ((hints & ~30) !== 0 || hints < 0) throwJava(runtime, "java/lang/IllegalArgumentException", `bindTarget hints 非法：${hints}`);
  const className = runtime.classNameOf(targetHandle);
  let binding: TargetBinding;
  if (className === "javax/microedition/lcdui/Graphics") {
    const graphics = runtime.hostAt<LcduiGraphics>(targetHandle);
    const surface = graphics.surface;
    const pixels = surface.peekPixels ? surface.peekPixels() : surface.pixels;
    const tx = graphics.getTranslateX();
    const ty = graphics.getTranslateY();
    const clipX = graphics.getClipX() + tx;
    const clipY = graphics.getClipY() + ty;
    const clipWidth = graphics.getClipWidth();
    const clipHeight = graphics.getClipHeight();
    binding = {
      handle: targetHandle,
      pixels,
      pixelBuffer: surface,
      surface: surface instanceof Surface ? surface : null,
      width: surface.width,
      height: surface.height,
      originX: tx,
      originY: ty,
      clipX,
      clipY,
      clipWidth,
      clipHeight,
      depth: new Float32Array(surface.width * surface.height),
      depthEnabled: depthBuffer,
      format: null,
      image: null,
      gpuComposable: graphics.surface instanceof Surface,
    };
  } else if (className === `${"javax/microedition/m3g"}/Image2D`) {
    const image = hostOf<Image2DState>(runtime, targetHandle, "Image2D");
    if (!image.mutable) throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 目标必须是可变的");
    if (image.format !== 99 && image.format !== 100) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 目标格式必须是 RGB 或 RGBA");
    }
    if (image.width > 2048 || image.height > 2048) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "Image2D 目标尺寸超过上限");
    }
    binding = {
      handle: targetHandle,
      pixels: image.pixels,
      pixelBuffer: null,
      surface: null,
      width: image.width,
      height: image.height,
      originX: 0,
      originY: 0,
      clipX: 0,
      clipY: 0,
      clipWidth: image.width,
      clipHeight: image.height,
      depth: new Float32Array(image.width * image.height),
      depthEnabled: depthBuffer,
      format: image.format,
      image,
      gpuComposable: false,
    };
  } else {
    throwJava(runtime, "java/lang/IllegalArgumentException", `bindTarget 目标类型不支持：${className}`);
  }
  binding.depth.fill(1);
  state.target = binding;
  state.hints = hints;
  state.viewportX = binding.clipX - binding.originX;
  state.viewportY = binding.clipY - binding.originY;
  state.viewportWidth = binding.clipWidth;
  state.viewportHeight = binding.clipHeight;
}

export function installGraphics3DHandlers(handlers: HandlerMap, context: Graphics3DContext): void {
  const ensureCamera = (runtime: Runtime, state: Graphics3DState): CameraState => {
    if (!state.camera) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有当前相机");
    return state.camera;
  };

  setHandler(handlers, GRAPHICS_3D, "getInstance", "()Ljavax/microedition/m3g/Graphics3D;", (runtime) => {
    if (!context.graphics) {
      const state = new Graphics3DState();
      state.backend = context.backend;
      const handle = runtime.allocateNative(SCREEN, state);
      state.handle = handle;
      context.graphics = state;
    }
    return context.graphics.handle;
  });
  setHandler(handlers, GRAPHICS_3D, "bindTarget", "(Ljava/lang/Object;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    bindTarget(runtime, state, args[1], true, 0);
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "bindTarget", "(Ljava/lang/Object;ZI)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    bindTarget(runtime, state, args[1], args[2] !== 0, args[3] | 0);
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "releaseTarget", "()V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const target = state.target;
    state.target = null;
    if (target?.image) target.image.revision += 1;
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "getTarget", "()Ljava/lang/Object;", (runtime, args) => currentGraphics(runtime, args[0]).target?.handle ?? 0);
  setHandler(handlers, GRAPHICS_3D, "getHints", "()I", (runtime, args) => currentGraphics(runtime, args[0]).hints | 0);
  setHandler(handlers, GRAPHICS_3D, "isDepthBufferEnabled", "()Z", (runtime, args) => (currentGraphics(runtime, args[0]).target?.depthEnabled ? 1 : 0));
  setHandler(handlers, GRAPHICS_3D, "getViewportX", "()I", (runtime, args) => currentGraphics(runtime, args[0]).viewportX | 0);
  setHandler(handlers, GRAPHICS_3D, "getViewportY", "()I", (runtime, args) => currentGraphics(runtime, args[0]).viewportY | 0);
  setHandler(handlers, GRAPHICS_3D, "getViewportWidth", "()I", (runtime, args) => currentGraphics(runtime, args[0]).viewportWidth | 0);
  setHandler(handlers, GRAPHICS_3D, "getViewportHeight", "()I", (runtime, args) => currentGraphics(runtime, args[0]).viewportHeight | 0);
  setHandler(handlers, GRAPHICS_3D, "setViewport", "(IIII)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const width = args[3] | 0;
    const height = args[4] | 0;
    if (width <= 0 || height <= 0) throwJava(runtime, "java/lang/IllegalArgumentException", "viewport 宽高必须为正");
    if (width > 4096 || height > 4096) throwJava(runtime, "java/lang/IllegalArgumentException", "viewport 尺寸超过上限");
    state.viewportX = args[1] | 0;
    state.viewportY = args[2] | 0;
    state.viewportWidth = width;
    state.viewportHeight = height;
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "getDepthRangeNear", "()F", (runtime, args) => currentGraphics(runtime, args[0]).depthNear);
  setHandler(handlers, GRAPHICS_3D, "getDepthRangeFar", "()F", (runtime, args) => currentGraphics(runtime, args[0]).depthFar);
  setHandler(handlers, GRAPHICS_3D, "setDepthRange", "(FF)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const near = Math.fround(args[1] ?? 0);
    const far = Math.fround(args[2] ?? 0);
    if (!Number.isFinite(near + far) || near < 0 || near > 1 || far < 0 || far > 1) {
      throwJava(runtime, "java/lang/IllegalArgumentException", "depth range 必须在 [0,1]");
    }
    state.depthNear = near;
    state.depthFar = far;
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "clear", "(Ljavax/microedition/m3g/Background;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const background = args[1] ? hostOf<BackgroundState>(runtime, args[1], "Background") : null;
    clearWithBackground(runtime, state, background);
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "setCamera", "(Ljavax/microedition/m3g/Camera;Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    if (!args[1]) {
      state.camera = null;
      state.cameraTransform = identity();
      return undefined;
    }
    const camera = hostOf<CameraState>(runtime, args[1], "Camera");
    const transform = args[2] ? hostOf<TransformState>(runtime, args[2], "Transform").matrix.slice() : identity();
    if (!matInvert(transform)) throwJava(runtime, "java/lang/ArithmeticException", "相机变换不可逆");
    state.camera = camera;
    state.cameraTransform = transform;
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "getCamera", "(Ljavax/microedition/m3g/Transform;)Ljavax/microedition/m3g/Camera;", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    if (args[1]) hostOf<TransformState>(runtime, args[1], "Transform").matrix = state.cameraTransform.slice();
    return state.camera?.handle ?? 0;
  });
  setHandler(handlers, GRAPHICS_3D, "getProperties", "()Ljava/util/Hashtable;", (runtime) => {
    const table = runtime.allocateObject("java/util/Hashtable");
    runtime.invokeNative("java/util/Hashtable", "<init>", "()V", [table]);
    const put = (key: string, value: number, boolean: boolean): void => {
      const boxed = runtime.allocateObject(boolean ? "java/lang/Boolean" : "java/lang/Integer");
      runtime.setField(boxed, "__value", value);
      runtime.invokeNative(
        "java/util/Hashtable",
        "put",
        "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;",
        [table, runtime.internString(key), boxed],
      );
    };
    put("supportAntialiasing", 0, true);
    put("supportTrueColor", 1, true);
    put("supportDithering", 0, true);
    put("supportMipmapping", 0, true);
    put("supportPerspectiveCorrection", 1, true);
    put("supportLocalCameraLighting", 0, true);
    put("maxLights", 8, false);
    put("maxViewportWidth", 4096, false);
    put("maxViewportHeight", 4096, false);
    put("maxViewportDimension", 4096, false);
    put("maxTextureDimension", 2048, false);
    put("maxSpriteCropDimension", 2048, false);
    put("maxTransformsPerVertex", 8, false);
    put("numTextureUnits", 2, false);
    return table;
  });
  setHandler(handlers, GRAPHICS_3D, "render", "(Ljavax/microedition/m3g/World;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    if (!state.target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
    const world = hostOf<WorldState>(runtime, args[1], "World");
    const camera = world.activeCamera;
    if (!camera) throwJava(runtime, "java/lang/IllegalStateException", "World 没有 activeCamera");
    const cameraWorld = worldMatrixFromWorld(camera, world);
    if (!cameraWorld) throwJava(runtime, "java/lang/IllegalStateException", "World.activeCamera 不在场景中");
    state.camera = camera;
    state.cameraTransform = cameraWorld;
    const lights: Array<{ light: LightState; transform: Mat4 }> = [];
    collectLights(world, lights);
    state.lights = lights;
    state.lightTop = lights.length;
    const draws: DrawCall[] = [];
    const sprites: SpriteDrawCall[] = [];
    for (const child of world.children) {
      collectDrawsFromNode(runtime, child, child.compositeMatrix(), 1, draws, sprites, null, camera.scope);
    }
    renderDraws(runtime, state, draws, sprites, camera, cameraWorld, world.background ?? null, true);
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "render", "(Ljavax/microedition/m3g/Node;Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    if (!state.target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
    const node = hostOf<NodeState>(runtime, args[1], "Node");
    const transform = args[2] ? hostOf<TransformState>(runtime, args[2], "Transform").matrix.slice() : identity();
    const camera = ensureCamera(runtime, state);
    const draws: DrawCall[] = [];
    const sprites: SpriteDrawCall[] = [];
    collectDrawsFromNode(runtime, node, transform, 1, draws, sprites, null, camera.scope);
    renderDraws(runtime, state, draws, sprites, camera, state.cameraTransform);
    return undefined;
  });
  const renderSubmesh = (runtime: Runtime, args: readonly number[]): undefined => {
    const state = currentGraphics(runtime, args[0]);
    if (!state.target) throwJava(runtime, "java/lang/IllegalStateException", "Graphics3D 没有绑定渲染目标");
    if (!args[1]) throwJava(runtime, "java/lang/NullPointerException", "render vertices 为空");
    if (!args[2]) throwJava(runtime, "java/lang/NullPointerException", "render triangles 为空");
    if (!args[3]) throwJava(runtime, "java/lang/NullPointerException", "render appearance 为空");
    const vertices = hostOf<VertexBufferState>(runtime, args[1], "VertexBuffer");
    const triangles = hostOf<IndexBufferState>(runtime, args[2], "IndexBuffer");
    const appearance = hostOf<AppearanceState>(runtime, args[3], "Appearance");
    const transform = args[4] ? hostOf<TransformState>(runtime, args[4], "Transform").matrix.slice() : identity();
    const scope = args.length > 5 ? (args[5] | 0) : -1;
    const camera = ensureCamera(runtime, state);
    const compositing = appearance.compositingMode;
    const blended = (compositing?.blending ?? 68) !== 68;
    if (scope !== -1 && camera.scope !== -1 && (scope & camera.scope) === 0) return undefined;
    const draws: DrawCall[] = [{
      vertices,
      triangles,
      appearance,
      modelMatrix: transform,
      alphaFactor: 1,
      layer: appearance.layer,
      blended,
    }];
    renderDraws(runtime, state, draws, [], camera, state.cameraTransform);
    return undefined;
  };
  setHandler(handlers, GRAPHICS_3D, "render", "(Ljavax/microedition/m3g/VertexBuffer;Ljavax/microedition/m3g/IndexBuffer;Ljavax/microedition/m3g/Appearance;Ljavax/microedition/m3g/Transform;)V", (runtime, args) => renderSubmesh(runtime, args));
  setHandler(handlers, GRAPHICS_3D, "render", "(Ljavax/microedition/m3g/VertexBuffer;Ljavax/microedition/m3g/IndexBuffer;Ljavax/microedition/m3g/Appearance;Ljavax/microedition/m3g/Transform;I)V", (runtime, args) => renderSubmesh(runtime, args));
  setHandler(handlers, GRAPHICS_3D, "addLight", "(Ljavax/microedition/m3g/Light;Ljavax/microedition/m3g/Transform;)I", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const light = hostOf<LightState>(runtime, args[1], "Light");
    const transform = args[2] ? hostOf<TransformState>(runtime, args[2], "Transform").matrix.slice() : identity();
    const index = state.lightTop;
    state.lights[index] = { light, transform };
    state.lightTop = index + 1;
    return index;
  });
  setHandler(handlers, GRAPHICS_3D, "getLightCount", "()I", (runtime, args) => currentGraphics(runtime, args[0]).lightTop | 0);
  setHandler(handlers, GRAPHICS_3D, "getLight", "(ILjavax/microedition/m3g/Transform;)Ljavax/microedition/m3g/Light;", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const index = args[1] | 0;
    if (index < 0 || index >= state.lightTop) throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Light 下标越界：${index}`);
    const slot = state.lights[index];
    if (!slot) return 0;
    if (args[2]) hostOf<TransformState>(runtime, args[2], "Transform").matrix = slot.transform.slice();
    return slot.light.handle;
  });
  setHandler(handlers, GRAPHICS_3D, "setLight", "(ILjavax/microedition/m3g/Light;Ljavax/microedition/m3g/Transform;)V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    const index = args[1] | 0;
    if (index < 0 || index >= state.lightTop) throwJava(runtime, "java/lang/IndexOutOfBoundsException", `Light 下标越界：${index}`);
    if (!args[2]) {
      state.lights[index] = undefined as never;
      return undefined;
    }
    const light = hostOf<LightState>(runtime, args[2], "Light");
    const transform = args[3] ? hostOf<TransformState>(runtime, args[3], "Transform").matrix.slice() : identity();
    state.lights[index] = { light, transform };
    return undefined;
  });
  setHandler(handlers, GRAPHICS_3D, "resetLights", "()V", (runtime, args) => {
    const state = currentGraphics(runtime, args[0]);
    state.lights = [];
    state.lightTop = 0;
    return undefined;
  });
}
