/**
 * 渲染目标：一块 RGBA 像素内存（ADR-0005）。
 *
 * 核心与 MIDP 层只在这里画；宿主负责把 `pixels` 缩放到页面 canvas。
 * 坐标原点在左上角，每像素 4 字节（R、G、B、A，取值 0–255）。
 */
export class Surface {
  readonly width: number;
  readonly height: number;
  private readonly pixelData: Uint8ClampedArray;
  private pixelSync: (() => void) | undefined;
  /**
   * 透明叠加层模式（只有宿主 GPU 直接合成路径会开启）。
   *
   * 开启时像素以直通 RGBA（非预乘）表示相对下层场景的叠加内容：alpha 记录
   * 覆盖度，未绘制像素保持透明。宿主呈现器会先采样下层场景纹理，再按
   * source-over 与该叠加层合成；普通 Surface 始终保持默认的 `false`。
   */
  overlay = false;
  /**
   * 直接合成叠加层之后是否被 CPU 2D 绘制改写过。
   *
   * GPU 后端在下次 3D 绘制前据此把叠加层按 source-over 合入 GPU 底图；
   * 后端无此标记时保守地每次都合成。
   */
  overlayDirty = false;
  /**
   * CPU 叠加层像素的单调修订号（ADR-0044）。
   *
   * CPU 2D 在 overlay 模式写入、GPU 直接合成清空叠加层或迁移目标时递增；
   * 呈现器据此跳过未变化叠加层的整帧上传。
   */
  overlayRevision = 0;
  /** 当前 overlay 像素是否确定为全透明（无 CPU 叠加层内容）。 */
  overlayEmpty = true;

  constructor(width: number, height: number) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0
    ) {
      throw new RangeError(`surface 尺寸非法：${width}×${height}`);
    }
    this.width = width;
    this.height = height;
    this.pixelData = new Uint8ClampedArray(width * height * 4);
  }

  /**
   * 像素缓冲。浏览器宿主为 surface 挂接隐藏 Canvas2D 后端时，读取前会先
   * 把 canvas 内容同步回来，保证截图/测试/核心直接读像素仍拿到最新画面。
   */
  get pixels(): Uint8ClampedArray {
    this.pixelSync?.();
    return this.pixelData;
  }

  /**
   * 取得原始像素缓冲但不触发隐藏 Canvas2D 回读。
   *
   * 仅用于热路径上的键查找（例如 M3G GPU 帧关联）或明确需要 CPU 原始像素的
   * 场景；普通读取像素仍必须走 `pixels` 以保证拿到隐藏 canvas 的最新内容。
   */
  peekPixels(): Uint8ClampedArray {
    return this.pixelData;
  }

  /** 供宿主隐藏 Canvas2D 后端注册按需回读回调；传 null 解除。 */
  setPixelSync(sync: (() => void) | null): void {
    this.pixelSync = sync ?? undefined;
  }

  /** 用同一颜色填满整块 surface。 */
  fill(red: number, green: number, blue: number, alpha = 255): void {
    const { pixelData } = this;
    for (let i = 0; i < pixelData.length; i += 4) {
      pixelData[i] = red;
      pixelData[i + 1] = green;
      pixelData[i + 2] = blue;
      pixelData[i + 3] = alpha;
    }
  }

  /** 清成全透明。 */
  clear(): void {
    this.fill(0, 0, 0, 0);
  }
}
