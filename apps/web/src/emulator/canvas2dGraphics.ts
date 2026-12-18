import {
  setCanvas2DFactory,
  type Canvas2DContext,
  type Canvas2DFactory,
} from "@gausszhou/j2me";

/**
 * 浏览器 2D 加速：所有 LCDUI Graphics 绘制都落到每块 surface 各自的隐藏
 * `<canvas>`（Canvas2D/Skia），呈现器再把隐藏 canvas 一次 drawImage 到页面
 * 可见 canvas；需要像素（截图/M3G 软件后端等）时才按需 getImageData 回读。
 *
 * 这里显式关闭 willReadFrequently，让浏览器优先把隐藏 canvas 走 GPU 路径。
 */
export function installBrowserCanvas2D(): void {
  const factory: Canvas2DFactory = {
    createSurface(width, height) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("浏览器无法创建隐藏 Canvas2D 上下文");
      return {
        canvas,
        context: context as unknown as Canvas2DContext,
        // 直接用原始 RGBA 缓冲构造 ImageData：putImageData 前不再分配整帧副本。
        imageDataFromPixels: (pixels, width, height) =>
          new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height),
      };
    },
  };
  setCanvas2DFactory(factory);
}
