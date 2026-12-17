import type { Group } from "zrender";
import type {
  ShellActivateTarget,
  ShellSnapshot,
  ShellView,
} from "@gausszhou/j2me-symbian";
import type { FontRenderMode } from "./style.ts";

/** 渲染器向宿主发出的语义意图；渲染器自己从不改 Shell 状态。 */
export type SymbianUiIntent =
  | {
      readonly kind: "activate";
      readonly view: ShellActivateTarget;
      readonly index: number;
    }
  | {
      readonly kind: "softkey";
      readonly view: ShellView;
      readonly side: "left" | "right";
    };

/** 渲染器共享上下文：点击出口、字体模式与应用帧滤镜。 */
export interface SceneContext {
  readonly emit: (intent: SymbianUiIntent) => void;
  fontMode: FontRenderMode;
  /** 只作用于 MIDlet 应用帧的像素滤镜（源分辨率）。 */
  readonly filterPixels?: (
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
  ) => void;
}

/** 一个常驻视图场景：根节点不变，内容按快照增量更新。 */
export interface ViewScene {
  readonly root: Group;
  update(snapshot: ShellSnapshot): void;
}
