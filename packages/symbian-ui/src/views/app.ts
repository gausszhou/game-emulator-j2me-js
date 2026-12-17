import { Group, Image, Rect } from "zrender";
import { applyRect, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

/**
 * 应用视图：MIDlet 的 RGBA surface 先进入源分辨率离屏 canvas（可先跑 LCD 滤镜），
 * 再由 zrender Image 贴到应用区。应用区内的点击不注册任何处理器。
 */
export function createAppScene(context: SceneContext): ViewScene {
  const root = new Group();
  const background = new Rect({ style: { fill: "#000000" } });
  const image = new Image({ style: { image: undefined } });
  image.ignore = true;
  root.add(background);
  root.add(image);

  let source: HTMLCanvasElement | undefined;
  let sourceContext: CanvasRenderingContext2D | null = null;

  const ensureSource = (
    width: number,
    height: number,
  ): CanvasRenderingContext2D | null => {
    if (!source) {
      source = document.createElement("canvas");
      sourceContext = source.getContext("2d");
    }
    if (source.width !== width || source.height !== height) {
      source.width = width;
      source.height = height;
      sourceContext = source.getContext("2d");
    }
    return sourceContext ?? null;
  };

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "app") return;
      background.setShape({
        x: 0,
        y: 0,
        width: snapshot.screen.width,
        height: snapshot.screen.height,
      });
      applyRect(background, {
        x: 0,
        y: 0,
        width: snapshot.screen.width,
        height: snapshot.screen.height,
      });
      background.setStyle({ fill: "#000000" });
      const app = snapshot.app;
      if (!app) {
        setIgnored(image, true);
        return;
      }

      const { surface } = app;
      const target = ensureSource(surface.width, surface.height);
      if (!target || !source) {
        setIgnored(image, true);
        return;
      }
      const pixels = new Uint8ClampedArray(surface.pixels);
      context.filterPixels?.(pixels, surface.width, surface.height);
      target.putImageData(new ImageData(pixels, surface.width, surface.height), 0, 0);

      setIgnored(image, false);
      image.setStyle({
        image: source,
        x: app.area.x,
        y: app.area.y,
        width: surface.width,
        height: surface.height,
      });
      image.dirty();
    },
  };
}
