import { Font } from "./Font.ts";
import {
  getOrCreateCanvasGraphics,
  markPixelBufferDirty,
  type CanvasGraphicsBackend,
} from "./Canvas2DGraphics.ts";
import type { Image } from "./Image.ts";

/**
 * 宿主层抛出的「要变成 Java 异常」的错误。
 *
 * 绘图代码在 `Graphics` 里做参数校验，但校验结果必须变成游戏能 catch 的 Java 异常。
 * 用一个带类名的载体，比在原生层逐处 if 判断更不容易漏。
 */
export class JavaError extends Error {
  readonly javaClass: string;

  constructor(javaClass: string, message: string) {
    super(message);
    this.name = "JavaError";
    this.javaClass = javaClass;
  }
}

/** 非法的绘图参数（颜色分量、灰度越界等）。原生层转成 `IllegalArgumentException`。 */
export class ArgumentError extends JavaError {
  constructor(message: string) {
    super("java/lang/IllegalArgumentException", message);
    this.name = "ArgumentError";
  }
}

/** 非法的锚点组合。原生层把它转成 `java/lang/IllegalArgumentException`。 */
export class AnchorError extends JavaError {
  constructor(message: string) {
    super("java/lang/IllegalArgumentException", message);
    this.name = "AnchorError";
  }
}

/** 任何可作为绘制目标的 RGBA 缓冲（Surface 或 Image）。 */
export interface PixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  /** 取原始像素缓冲但不触发隐藏 Canvas2D 回读（需要最新 2D 内容时走 pixels）。 */
  peekPixels?(): Uint8ClampedArray;
  /** 仅 Surface 支持：GPU 直接合成时的透明叠加层标记。 */
  overlay?: boolean;
  /** 叠加层被 CPU 2D 绘制改写过的脏标记；仅供 GPU 后端合成。 */
  overlayDirty?: boolean;
  /** 叠加层像素单调修订号（Surface 提供，ADR-0044）。 */
  overlayRevision?: number;
  /** 叠加层像素是否确定全透明（Surface 提供，ADR-0044）。 */
  overlayEmpty?: boolean;
}

/**
 * LCDUI 的 `Graphics`（M1.5 起步）。
 *
 * 只做像素级原语：颜色、裁剪、平移、矩形/直线/三角形填充。
 * 所有绘制都写进 `Surface` 的 RGBA 缓冲；文本与图片在后续迭代补上。
 * 坐标语义按 MIDP：先应用 translate，再按用户坐标绘制，裁剪区在设备坐标里保存。
 */
/** 文本锚点允许：LEFT/HCENTER/RIGHT × TOP/BASELINE/BOTTOM（VCENTER 不允许）。 */
function checkTextAnchor(anchor: number): void {
  checkAnchor(anchor, "text", [Graphics.LEFT, Graphics.HCENTER, Graphics.RIGHT], [
    Graphics.TOP,
    Graphics.BASELINE,
    Graphics.BOTTOM,
  ]);
}

/** 图像锚点允许：LEFT/HCENTER/RIGHT × TOP/VCENTER/BOTTOM（BASELINE 不允许）。 */
function checkImageAnchor(anchor: number): void {
  checkAnchor(anchor, "image", [Graphics.LEFT, Graphics.HCENTER, Graphics.RIGHT], [
    Graphics.TOP,
    Graphics.VCENTER,
    Graphics.BOTTOM,
  ]);
}

function checkAnchor(
  anchor: number,
  kind: "text" | "image",
  horizontals: readonly number[],
  verticals: readonly number[],
): void {
  const horizontalCount = horizontals.filter((value) => (anchor & value) !== 0).length;
  const verticalCount = verticals.filter((value) => (anchor & value) !== 0).length;
  const known = horizontals.concat(verticals).reduce((all, value) => all | value, 0);
  if (horizontalCount > 1 || verticalCount > 1 || (anchor & ~known) !== 0) {
    throw new AnchorError(`非法的 ${kind} 锚点：${anchor}`);
  }
}

export class Graphics {
  /** 文本锚点常量，数值与 javax.microedition.lcdui.Graphics 一致。 */
  static readonly HCENTER = 1;
  static readonly VCENTER = 2;
  static readonly LEFT = 4;
  static readonly RIGHT = 8;
  static readonly TOP = 16;
  static readonly BOTTOM = 32;
  static readonly BASELINE = 64;

  surface: PixelBuffer;

  private color = 0x000000;
  private clipX = 0;
  private clipY = 0;
  private clipWidth: number;
  private clipHeight: number;
  private translateX = 0;
  private translateY = 0;
  private font = Font.getDefaultFont();
  /** 全局透明度，0 全透明、255 不透明；默认 255。 */
  private alpha = 255;
  /** 宿主注入 Canvas2D 工厂后懒创建的隐藏 canvas 后端；Node 路径保持 null。 */
  private canvasBackend: CanvasGraphicsBackend | null | undefined;

  constructor(surface: PixelBuffer) {
    this.surface = surface;
    this.clipWidth = surface.width;
    this.clipHeight = surface.height;
  }

  /**
   * 画布尺寸变化后把已取得的 Graphics 改绑到新的离屏缓冲。
   *
   * 旧缓冲会被整体丢弃，必须清掉缓存的隐藏 Canvas2D 后端，否则后续绘制
   * 仍写入旧 canvas。默认裁剪区随新缓冲尺寸扩展；自定义裁剪保持原样。
   */
  retargetSurface(surface: PixelBuffer): void {
    const previous = this.surface;
    this.surface = surface;
    if (
      this.clipX === 0 &&
      this.clipY === 0 &&
      this.clipWidth === previous.width &&
      this.clipHeight === previous.height
    ) {
      this.clipWidth = surface.width;
      this.clipHeight = surface.height;
    }
    this.canvasBackend = undefined;
  }

  /**
   * 取得当前绘制应使用的 Canvas2D 后端。
   *
   * GPU 直接合成时的透明叠加层必须留在 CPU 像素缓冲（供 WebGL 呈现器按
   * source-over 与场景纹理合成），此时回退逐像素路径并标记像素已变更。
   */
  private backendForDraw(): CanvasGraphicsBackend | null {
    if (this.surface.overlay) {
      if (this.surface.overlayDirty !== undefined) this.surface.overlayDirty = true;
      if (this.surface.overlayEmpty !== undefined) this.surface.overlayEmpty = false;
      if (this.surface.overlayRevision !== undefined) this.surface.overlayRevision += 1;
      if (this.canvasBackend) markPixelBufferDirty(this.surface);
      return null;
    }
    if (this.canvasBackend === undefined) {
      this.canvasBackend = getOrCreateCanvasGraphics(this.surface);
    }
    this.canvasBackend?.prepareCanvas();
    return this.canvasBackend;
  }

  /**
   * 每次 `paint` 前恢复规范默认状态。
   *
   * 规范和真机都不保证 Graphics 的裁剪区、平移、颜色、字体、透明度和描边样式
   * 跨 paint 保留；我们复用同一个 Graphics 对象，必须显式复位，否则上一帧或
   * 上一个 Displayable 的 `setClip` / `translate` 会泄漏到下一次绘制。
   */
  resetForPaint(): void {
    this.color = 0x000000;
    this.clipX = 0;
    this.clipY = 0;
    this.clipWidth = this.surface.width;
    this.clipHeight = this.surface.height;
    this.translateX = 0;
    this.translateY = 0;
    this.font = Font.getDefaultFont();
    this.alpha = 255;
    this.strokeStyle = Graphics.SOLID;
  }

  getColor(): number {
    return this.color;
  }

  setColor(rgb: number): void {
    this.color = rgb & 0xffffff;
  }

  /** 实际绘制用的颜色。 */
  getPaintColor(): number {
    return this.color;
  }

  /** 规范：三个分量必须在 0–255，越界抛 `IllegalArgumentException`。 */
  setColorWithAlpha(red: number, green: number, blue: number): void {
    for (const [value, name] of [[red, "red"], [green, "green"], [blue, "blue"]] as const) {
      if (value < 0 || value > 255) {
        throw new ArgumentError(`setColor 的 ${name} 分量越界：${value}`);
      }
    }
    this.setColor((red << 16) | (green << 8) | blue);
  }

  /**
   * `copyArea`：把一块像素复制到另一处（可重叠）。
   *
   * 规范要求「源区与目标区重叠时按快照处理」，所以先整块取出再写回——
   * 逐行直接拷会在重叠时读到已被覆盖的像素。
   */
  copyArea(
    srcX: number,
    srcY: number,
    width: number,
    height: number,
    dstX: number,
    dstY: number,
    anchor: number = Graphics.TOP | Graphics.LEFT,
  ): void {
    checkImageAnchor(anchor);
    const deviceSrcX = srcX + this.translateX;
    const deviceSrcY = srcY + this.translateY;
    let deviceDstX = dstX + this.translateX;
    let deviceDstY = dstY + this.translateY;
    if ((anchor & Graphics.HCENTER) !== 0) deviceDstX -= Math.floor(width / 2);
    else if ((anchor & Graphics.RIGHT) !== 0) deviceDstX -= width;
    if ((anchor & Graphics.BOTTOM) !== 0) deviceDstY -= height;
    else if ((anchor & Graphics.VCENTER) !== 0) deviceDstY -= Math.floor(height / 2);

    if (width <= 0 || height <= 0) return;
    if (
      deviceSrcX < 0 ||
      deviceSrcY < 0 ||
      deviceSrcX + width > this.surface.width ||
      deviceSrcY + height > this.surface.height
    ) {
      throw new ArgumentError(
        `copyArea 源区域越界：(${deviceSrcX},${deviceSrcY},${width},${height}) / ${this.surface.width}×${this.surface.height}`,
      );
    }
    const backend = this.backendForDraw();
    if (backend) {
      backend.copyArea(deviceSrcX, deviceSrcY, width, height, deviceDstX, deviceDstY, this);
      return;
    }
    const snapshot: number[] = [];
    const pixels = this.surface.pixels;
    const stride = this.surface.width * 4;
    for (let row = 0; row < height; row += 1) {
      const from = (deviceSrcY + row) * stride + deviceSrcX * 4;
      for (let column = 0; column < width; column += 1) {
        const index = from + column * 4;
        snapshot.push(
          pixels[index] ?? 0,
          pixels[index + 1] ?? 0,
          pixels[index + 2] ?? 0,
          pixels[index + 3] ?? 0,
        );
      }
    }
    for (let row = 0; row < height; row += 1) {
      const targetY = deviceDstY + row;
      if (targetY < this.clipY || targetY >= this.clipY + this.clipHeight) continue;
      for (let column = 0; column < width; column += 1) {
        const targetX = deviceDstX + column;
        if (targetX < this.clipX || targetX >= this.clipX + this.clipWidth) continue;
        const to = targetY * stride + targetX * 4;
        const from = (row * width + column) * 4;
        pixels[to] = snapshot[from] ?? 0;
        pixels[to + 1] = snapshot[from + 1] ?? 0;
        pixels[to + 2] = snapshot[from + 2] ?? 0;
        pixels[to + 3] = snapshot[from + 3] ?? 0;
      }
    }
  }

  translate(x: number, y: number): void {
    this.translateX += x;
    this.translateY += y;
  }

  getTranslateX(): number {
    return this.translateX;
  }

  getTranslateY(): number {
    return this.translateY;
  }

  setClip(x: number, y: number, width: number, height: number): void {
    const left = x + this.translateX;
    const top = y + this.translateY;
    this.clipX = Math.max(0, left);
    this.clipY = Math.max(0, top);
    this.clipWidth = Math.max(
      0,
      Math.min(this.surface.width, left + width) - this.clipX,
    );
    this.clipHeight = Math.max(
      0,
      Math.min(this.surface.height, top + height) - this.clipY,
    );
  }

  clipRect(x: number, y: number, width: number, height: number): void {
    const left = Math.max(this.clipX, x + this.translateX);
    const top = Math.max(this.clipY, y + this.translateY);
    const right = Math.min(
      this.clipX + this.clipWidth,
      x + this.translateX + width,
    );
    const bottom = Math.min(
      this.clipY + this.clipHeight,
      y + this.translateY + height,
    );

    this.clipX = left;
    this.clipY = top;
    this.clipWidth = Math.max(0, right - left);
    this.clipHeight = Math.max(0, bottom - top);
  }

  /**
   * 规范：`getClip*` 返回的矩形「在坐标系不变时」传给 `setClip` 必须得到**同一个**裁剪区。
   *
   * `setClip` 的入参会叠加当前平移，所以这里要把平移减掉、返回用户坐标。
   * 旧实现直接返回设备坐标：`translate(10,10)` 之后
   * `setClip(getClipX(), …)` 会再偏移 10 像素——游戏里「保存裁剪区、画完再恢复」
   * 的常见写法会把裁剪区改小甚至挪走。
   */
  getClipX(): number {
    return this.clipX - this.translateX;
  }

  getClipY(): number {
    return this.clipY - this.translateY;
  }

  getClipWidth(): number {
    return this.clipWidth;
  }

  getClipHeight(): number {
    return this.clipHeight;
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const left = x + this.translateX;
    const top = y + this.translateY;
    const backend = this.backendForDraw();
    if (backend) {
      backend.fillRect(left, top, width, height, this);
      return;
    }
    this.fillDeviceRect(left, top, width, height);
  }

  /**
   * 画矩形边框。规范：覆盖 **(width + 1) × (height + 1)** 个像素——
   * 边框从 (x,y) 一直画到 (x+width, y+height)，两端都含。
   * 少画那一个像素是经典的差一错误：`drawRect(0,0,10,10)` 应当是 11×11 的框。
   * 宽或高为负时不画（与 fillRect 一致）。
   */
  drawRect(x: number, y: number, width: number, height: number): void {
    if (width < 0 || height < 0) return;
    if (this.strokeStyle === Graphics.DOTTED) {
      this.drawLine(x, y, x + width, y);
      this.drawLine(x, y + height, x + width, y + height);
      this.drawLine(x, y, x, y + height);
      this.drawLine(x + width, y, x + width, y + height);
      return;
    }
    const left = x + this.translateX;
    const top = y + this.translateY;
    const spanX = width + 1;
    const spanY = height + 1;
    const backend = this.backendForDraw();
    if (backend) {
      backend.drawRect(left, top, width, height, this);
      return;
    }
    this.fillDeviceRect(left, top, spanX, 1);
    this.fillDeviceRect(left, top + spanY - 1, spanX, 1);
    this.fillDeviceRect(left, top, 1, spanY);
    this.fillDeviceRect(left + spanX - 1, top, 1, spanY);
  }

  drawLine(x1: number, y1: number, x2: number, y2: number): void {
    let x = x1 + this.translateX;
    let y = y1 + this.translateY;
    const endX = x2 + this.translateX;
    const endY = y2 + this.translateY;
    const backend = this.backendForDraw();
    if (backend) {
      backend.drawLine(x, y, endX, endY, this);
      return;
    }

    const dx = Math.abs(endX - x);
    const dy = Math.abs(endY - y);
    const stepX = x < endX ? 1 : -1;
    const stepY = y < endY ? 1 : -1;
    let error = dx - dy;
    let step = 0;

    for (;;) {
      if (this.strokeStyle !== Graphics.DOTTED || (step & 1) === 0) this.plot(x, y);
      if (x === endX && y === endY) return;
      step += 1;
      const doubled = error * 2;
      if (doubled > -dy) {
        error -= dy;
        x += stepX;
      }
      if (doubled < dx) {
        error += dx;
        y += stepY;
      }
    }
  }

  /** 描边样式：MIDP 2.0 只有 SOLID / DOTTED。 */
  static readonly SOLID = 0;
  static readonly DOTTED = 1;

  private strokeStyle = Graphics.SOLID;

  setStrokeStyle(style: number): void {
    if (style !== Graphics.SOLID && style !== Graphics.DOTTED) {
      throw new ArgumentError(`setStrokeStyle 的样式非法：${style}`);
    }
    this.strokeStyle = style;
  }

  getStrokeStyle(): number {
    return this.strokeStyle;
  }

  /**
   * 灰度：MIDP 2.0 的 `setGrayScale(value)` 等价于把当前颜色设为
   * `(value, value, value)`；`getGrayScale()` 返回当前颜色的近似亮度，
   * 若颜色正是由 setGrayScale 设置则原样返回该值。
   */
  setGrayScale(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new ArgumentError(`setGrayScale 的灰度值越界：${value}`);
    }
    this.setColor((value << 16) | (value << 8) | value);
  }

  getGrayScale(): number {
    const red = (this.color >> 16) & 0xff;
    const green = (this.color >> 8) & 0xff;
    const blue = this.color & 0xff;
    return Math.round((red * 76 + green * 150 + blue * 29) / 255);
  }

  /** 透明度：MIDP 2.0 的 `setAlpha` 影响后续所有绘制。 */
  setAlpha(alpha: number): void {
    // 规范：alpha 必须在 0–255，越界抛 IllegalArgumentException（不能静默夹取）。
    if (alpha < 0 || alpha > 255) {
      throw new ArgumentError(`setAlpha 的透明度越界：${alpha}`);
    }
    this.alpha = alpha;
  }

  getAlpha(): number {
    return this.alpha;
  }

  getRedComponent(): number {
    return (this.color >> 16) & 0xff;
  }

  getGreenComponent(): number {
    return (this.color >> 8) & 0xff;
  }

  getBlueComponent(): number {
    return this.color & 0xff;
  }

  /** 3 参版本：MIDP 2.0 起支持分通道设色。 */
  setColorChannels(red: number, green: number, blue: number): void {
    this.setColor(((red & 0xff) << 16) | ((green & 0xff) << 8) | (blue & 0xff));
  }

  /**
   * 实心椭圆弧。MIDP 的角度是「度」，0° 指 3 点钟方向、逆时针为正。
   * 这里按像素逐点判定，够用且不依赖 Canvas 的 arc API。
   */
  fillArc(x: number, y: number, width: number, height: number, startAngle: number, arcAngle: number): void {
    this.arcImpl(x, y, width, height, startAngle, arcAngle, true);
  }

  drawArc(x: number, y: number, width: number, height: number, startAngle: number, arcAngle: number): void {
    this.arcImpl(x, y, width, height, startAngle, arcAngle, false);
  }

  private arcImpl(
    x: number,
    y: number,
    width: number,
    height: number,
    startAngle: number,
    arcAngle: number,
    filled: boolean,
  ): void {
    if (width <= 0 || height <= 0) return;
    const backend = this.backendForDraw();
    if (backend) {
      backend.arc(x, y, width, height, startAngle, arcAngle, filled, this);
      return;
    }
    const centerX = x + width / 2 + this.translateX;
    const centerY = y + height / 2 + this.translateY;
    const radiusX = width / 2;
    const radiusY = height / 2;
    const start = ((startAngle % 360) + 360) % 360;
    const sweep = Math.max(-360, Math.min(360, arcAngle));

    const inSweep = (angle: number): boolean => {
      const delta = ((angle - start) % 360 + 360) % 360;
      return sweep >= 0 ? delta <= sweep : 360 - delta <= -sweep;
    };
    // 按包围盒逐像素判定，避免角度换算带来的锯齿。
    for (let py = Math.floor(centerY - radiusY); py <= Math.ceil(centerY + radiusY); py += 1) {
      for (let px = Math.floor(centerX - radiusX); px <= Math.ceil(centerX + radiusX); px += 1) {
        const nx = (px + 0.5 - centerX) / radiusX;
        const ny = (py + 0.5 - centerY) / radiusY;
        const distance = nx * nx + ny * ny;
        if (distance > 1) continue;
        const angle = (Math.atan2(-ny, nx) * 180) / Math.PI;
        if (!inSweep(angle)) continue;
        if (!filled) {
          // 描边：只有靠近边缘的像素才画。
          const thickness = Math.max(1 / radiusX, 1 / radiusY) * 1.5;
          if (1 - Math.sqrt(distance) > thickness) continue;
          if (this.strokeStyle === Graphics.DOTTED && ((px + py) & 1) !== 0) continue;
        }
        this.plot(px, py);
      }
    }
  }

  /** 圆角矩形填充。半径按 MIDP 语义取两轴较小值的一半，并夹到合法范围。 */
  fillRoundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    arcWidth: number,
    arcHeight: number,
  ): void {
    this.roundRectImpl(x, y, width, height, arcWidth, arcHeight, true);
  }

  drawRoundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    arcWidth: number,
    arcHeight: number,
  ): void {
    this.roundRectImpl(x, y, width, height, arcWidth, arcHeight, false);
  }

  private roundRectImpl(
    x: number,
    y: number,
    width: number,
    height: number,
    arcWidth: number,
    arcHeight: number,
    filled: boolean,
  ): void {
    if (width <= 0 || height <= 0) return;
    const backend = this.backendForDraw();
    if (backend) {
      backend.roundRect(x, y, width, height, arcWidth, arcHeight, filled, this);
      return;
    }
    const left = x + this.translateX;
    const top = y + this.translateY;
    const radiusX = Math.max(0, Math.min(arcWidth, width) / 2);
    const radiusY = Math.max(0, Math.min(arcHeight, height) / 2);
    if (radiusX === 0 || radiusY === 0) {
      if (filled) this.fillDeviceRect(left, top, width, height);
      else this.drawRect(x, y, width, height);
      return;
    }
    for (let py = Math.floor(top); py < Math.ceil(top + height); py += 1) {
      for (let px = Math.floor(left); px < Math.ceil(left + width); px += 1) {
        const dx = Math.min(Math.max(px + 0.5 - left, radiusX), width - radiusX);
        const cx = px + 0.5 - (left + dx);
        const dy = py + 0.5 < top + radiusY
          ? py + 0.5 - (top + radiusY)
          : py + 0.5 > top + height - radiusY
            ? py + 0.5 - (top + height - radiusY)
            : 0;
        const distance = (cx * cx) / (radiusX * radiusX) + (dy * dy) / (radiusY * radiusY);
        if (filled) {
          if (distance > 1) continue;
          this.plot(px, py);
        } else {
          const insideX = px + 0.5 > left + 0.5 && px + 0.5 < left + width - 0.5;
          const insideY = py + 0.5 > top + 0.5 && py + 0.5 < top + height - 0.5;
          const onEdge = !insideX || !insideY || (distance > 0.72 && distance <= 1);
          if (onEdge && distance <= 1.05) {
            if (this.strokeStyle === Graphics.DOTTED && ((px + py) & 1) !== 0) continue;
            this.plot(px, py);
          }
        }
      }
    }
  }

  fillTriangle(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
  ): void {
    const ax = x1 + this.translateX;
    const ay = y1 + this.translateY;
    const bx = x2 + this.translateX;
    const by = y2 + this.translateY;
    const cx = x3 + this.translateX;
    const cy = y3 + this.translateY;

    const minX = Math.min(ax, bx, cx);
    const maxX = Math.max(ax, bx, cx);
    const minY = Math.min(ay, by, cy);
    const maxY = Math.max(ay, by, cy);

    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) return;
    const backend = this.backendForDraw();
    if (backend) {
      backend.fillTriangle(ax, ay, bx, by, cx, cy, this);
      return;
    }
    const sign = Math.sign(area);

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const w0 = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        const w1 = (cx - bx) * (y - by) - (cy - by) * (x - bx);
        const w2 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
        if (w0 * sign >= 0 && w1 * sign >= 0 && w2 * sign >= 0) {
          this.plot(x, y);
        }
      }
    }
  }

  /**
   * Source Over Destination 合成单个设备像素。
   *
   * 规范要求：源 alpha=0 不改目标；源 alpha=255 直接覆盖；中间值必须与目标
   * 混合，且合成后的目标像素保持完全不透明。全局 alpha（本实现的扩展）再乘
   * 到源 alpha 上，保证 setAlpha 对图片/区域/ARGB 绘制同样生效。
   */
  private blendDevicePixel(
    x: number,
    y: number,
    red: number,
    green: number,
    blue: number,
    sourceAlpha: number,
  ): void {
    if (
      x < this.clipX ||
      y < this.clipY ||
      x >= this.clipX + this.clipWidth ||
      y >= this.clipY + this.clipHeight
    ) {
      return;
    }
    const effective = (sourceAlpha * this.alpha) / 255;
    if (effective <= 0) return;
    const index = (y * this.surface.width + x) * 4;
    const target = this.surface.pixels;
    if (this.surface.overlay) {
      this.blendOverlayPixel(index, red, green, blue, effective / 255);
      return;
    }
    if (effective >= 255) {
      target[index] = red;
      target[index + 1] = green;
      target[index + 2] = blue;
      target[index + 3] = 255;
      return;
    }
    const ratio = effective / 255;
    target[index] = Math.round(red * ratio + target[index] * (1 - ratio));
    target[index + 1] = Math.round(green * ratio + target[index + 1] * (1 - ratio));
    target[index + 2] = Math.round(blue * ratio + target[index + 2] * (1 - ratio));
    target[index + 3] = 255;
  }

  /**
   * 透明叠加层的 Source Over：输出直通 RGBA（非预乘），alpha 记录覆盖度。
   *
   * GPU 呈现器会按 `overlay.rgb * overlay.a + base.rgb * (1 - overlay.a)`
   * 与下层场景合成；因此这里不能像普通不透明目标那样把 alpha 固定写成 255。
   */
  private blendOverlayPixel(
    index: number,
    red: number,
    green: number,
    blue: number,
    sourceAlpha: number,
  ): void {
    const target = this.surface.pixels;
    const destAlpha = (target[index + 3] ?? 0) / 255;
    const outAlpha = sourceAlpha + destAlpha * (1 - sourceAlpha);
    if (outAlpha <= 0) return;
    const sourceWeight = sourceAlpha / outAlpha;
    const destWeight = (destAlpha * (1 - sourceAlpha)) / outAlpha;
    target[index] = Math.round(red * sourceWeight + (target[index] ?? 0) * destWeight);
    target[index + 1] = Math.round(green * sourceWeight + (target[index + 1] ?? 0) * destWeight);
    target[index + 2] = Math.round(blue * sourceWeight + (target[index + 2] ?? 0) * destWeight);
    target[index + 3] = Math.round(outAlpha * 255);
  }

  drawImage(
    image: Image,
    x: number,
    y: number,
    anchor = Graphics.TOP | Graphics.LEFT,
  ): void {
    checkImageAnchor(anchor);
    let deviceX = x + this.translateX;
    let deviceY = y + this.translateY;

    if ((anchor & Graphics.HCENTER) !== 0) deviceX -= Math.floor(image.width / 2);
    else if ((anchor & Graphics.RIGHT) !== 0) deviceX -= image.width;

    if ((anchor & Graphics.BASELINE) !== 0) deviceY -= this.font.getBaselinePosition();
    else if ((anchor & Graphics.BOTTOM) !== 0) deviceY -= image.height;
    else if ((anchor & Graphics.VCENTER) !== 0) deviceY -= Math.floor(image.height / 2);

    const backend = this.backendForDraw();
    if (backend) {
      backend.drawImage(image, deviceX, deviceY, this);
      return;
    }
    const source = image.pixels;
    for (let sy = 0; sy < image.height; sy += 1) {
      for (let sx = 0; sx < image.width; sx += 1) {
        const sourceIndex = (sy * image.width + sx) * 4;
        const alpha = source[sourceIndex + 3];
        if (alpha === 0) continue;
        this.blendDevicePixel(
          deviceX + sx,
          deviceY + sy,
          source[sourceIndex],
          source[sourceIndex + 1],
          source[sourceIndex + 2],
          alpha,
        );
      }
    }
  }

  setFont(font: Font): void {
    this.font = font;
  }

  getFont(): Font {
    return this.font;
  }

  drawChar(character: string, x: number, y: number, anchor = Graphics.TOP | Graphics.LEFT): void {
    this.drawString(character, x, y, anchor);
  }

  /**
   * `drawSubstring`：只画字符串的一段。
   * MIDP 2.0 要求它和 `drawString` 的锚点、字距完全一致。
   */
  drawSubstring(
    text: string,
    offset: number,
    length: number,
    x: number,
    y: number,
    anchor = Graphics.TOP | Graphics.LEFT,
  ): void {
    // 规范：offset ∈ [0, length]、len ≥ 0 且 offset+len ≤ length，否则抛
    // StringIndexOutOfBoundsException。静默夹取会让「算错偏移」变成「画错内容」。
    if (offset < 0 || length < 0 || offset + length > text.length) {
      throw new JavaError(
        "java/lang/StringIndexOutOfBoundsException",
        `drawSubstring 区间非法 [${offset}, ${offset + length}) / ${text.length}`,
      );
    }
    this.drawString(text.slice(offset, offset + length), x, y, anchor);
  }

  drawChars(
    data: string,
    offset: number,
    length: number,
    x: number,
    y: number,
    anchor = Graphics.TOP | Graphics.LEFT,
  ): void {
    if (offset < 0 || length < 0 || offset + length > data.length) {
      throw new JavaError(
        "java/lang/StringIndexOutOfBoundsException",
        `drawChars 区间非法 [${offset}, ${offset + length}) / ${data.length}`,
      );
    }
    this.drawString(data.slice(offset, offset + length), x, y, anchor);
  }

  drawString(
    text: string,
    x: number,
    y: number,
    anchor = Graphics.TOP | Graphics.LEFT,
  ): void {
    checkTextAnchor(anchor);
    const width = this.font.stringWidth(text);
    let deviceX = x + this.translateX;
    let deviceY = y + this.translateY;

    if ((anchor & Graphics.HCENTER) !== 0) deviceX -= Math.floor(width / 2);
    else if ((anchor & Graphics.RIGHT) !== 0) deviceX -= width;

    if ((anchor & Graphics.BASELINE) !== 0) deviceY -= this.font.getBaselinePosition();
    else if ((anchor & Graphics.BOTTOM) !== 0) deviceY -= this.font.getHeight();
    else if ((anchor & Graphics.VCENTER) !== 0) deviceY -= Math.floor(this.font.getHeight() / 2);

    const backend = this.backendForDraw();
    if (backend) {
      backend.drawString(text, deviceX, deviceY, this);
      return;
    }
    const painter = Font.getTextPainter();
    if (!painter) return;
    painter.paint(this.surface, text, deviceX, deviceY, this.getPaintColor(), this.font, {
      x: this.clipX,
      y: this.clipY,
      width: this.clipWidth,
      height: this.clipHeight,
    });
  }

  /**
   * `drawRGB`：从 int 数组画一块像素，`scanlength` 可大于 `width`。
   * `processAlpha=false` 时忽略高位 alpha。
   */
  drawRGB(
    data: ArrayLike<number>,
    offset: number,
    scanlength: number,
    x: number,
    y: number,
    width: number,
    height: number,
    processAlpha: boolean,
  ): void {
    if (width <= 0 || height <= 0) return;
    // 规范：任何会越界访问 rgbData 的操作抛 ArrayIndexOutOfBoundsException。
    let minIndex = Number.POSITIVE_INFINITY;
    let maxIndex = Number.NEGATIVE_INFINITY;
    for (const row of [0, height - 1]) {
      const first = offset + row * scanlength;
      const last = first + width - 1;
      minIndex = Math.min(minIndex, first, last);
      maxIndex = Math.max(maxIndex, first, last);
    }
    if (minIndex < 0 || maxIndex >= data.length) {
      throw new JavaError(
        "java/lang/ArrayIndexOutOfBoundsException",
        `drawRGB 的像素数组越界：[${minIndex}, ${maxIndex}] / ${data.length}`,
      );
    }
    const backend = this.backendForDraw();
    if (backend) {
      backend.drawRGB(data, offset, scanlength, x, y, width, height, processAlpha, this);
      return;
    }
    for (let row = 0; row < height; row += 1) {
      const ty = y + row + this.translateY;
      for (let column = 0; column < width; column += 1) {
        const tx = x + column + this.translateX;
        const argb = data[offset + row * scanlength + column] ?? 0;
        const alpha = processAlpha ? (argb >>> 24) : 255;
        if (alpha === 0) continue;
        this.blendDevicePixel(
          tx,
          ty,
          (argb >>> 16) & 0xff,
          (argb >>> 8) & 0xff,
          argb & 0xff,
          alpha,
        );
      }
    }
  }

  /**
   * `drawRegion` 的核心：把 `Image` 的子矩形按 8 种变换画到目标。
   * 变换常量与 MIDP 的 `Sprite.TRANS_*` 一致。
   */
  drawRegion(
    image: Image,
    srcX: number,
    srcY: number,
    width: number,
    height: number,
    transform: number,
    x: number,
    y: number,
    anchor = Graphics.TOP | Graphics.LEFT,
  ): void {
    checkImageAnchor(anchor);
    if (!Number.isInteger(transform) || transform < 0 || transform > 7) {
      throw new ArgumentError(`drawRegion 的变换非法：${transform}`);
    }
    const backend = this.backendForDraw();
    if ((image as unknown) === (this.surface as unknown) || (!backend && image.pixels === this.surface.pixels)) {
      throw new ArgumentError("drawRegion 的源图不能与绘制目标相同");
    }
    if (
      srcX < 0 ||
      srcY < 0 ||
      width < 0 ||
      height < 0 ||
      srcX + width > image.width ||
      srcY + height > image.height
    ) {
      throw new ArgumentError(
        `drawRegion 的源区域越界：(${srcX},${srcY},${width},${height}) / ${image.width}×${image.height}`,
      );
    }
    if (width === 0 || height === 0) return;
    const rotated = transform === 5 || transform === 6 || transform === 4 || transform === 7;
    const outWidth = rotated ? height : width;
    const outHeight = rotated ? width : height;
    let deviceX = x + this.translateX;
    let deviceY = y + this.translateY;
    if ((anchor & Graphics.HCENTER) !== 0) deviceX -= Math.floor(outWidth / 2);
    else if ((anchor & Graphics.RIGHT) !== 0) deviceX -= outWidth;
    if ((anchor & Graphics.VCENTER) !== 0) deviceY -= Math.floor(outHeight / 2);
    else if ((anchor & Graphics.BOTTOM) !== 0) deviceY -= outHeight;

    if (backend) {
      backend.drawRegion(image, srcX, srcY, width, height, transform, deviceX, deviceY, this);
      return;
    }
    const source = image.pixels;
    for (let dy = 0; dy < outHeight; dy += 1) {
      for (let dx = 0; dx < outWidth; dx += 1) {
        let sx = dx;
        let sy = dy;
        switch (transform) {
          case 2: sx = width - 1 - dx; break; // MIRROR
          case 3: sx = width - 1 - dx; sy = height - 1 - dy; break; // ROT180
          case 1: sy = height - 1 - dy; break; // MIRROR_ROT180
          case 5: sx = dy; sy = height - 1 - dx; break; // ROT90
          case 6: sx = width - 1 - dy; sy = dx; break; // ROT270
          // 规范：MIRROR_ROTxx 是「先左右镜像、再旋转」。
          // 设 W/H 为源宽高，R90(dx,dy)=src(dy,H-1-dx)、R270(dx,dy)=src(W-1-dy,dx)，
          // 镜像 f(sx,sy)=src(W-1-sx,sy)，复合后：
          case 7: sx = width - 1 - dy; sy = height - 1 - dx; break; // MIRROR_ROT90
          case 4: sx = dy; sy = dx; break; // MIRROR_ROT270
          default: break;
        }
        const sourceIndex = ((srcY + sy) * image.width + (srcX + sx)) * 4;
        const alpha = source[sourceIndex + 3];
        if (alpha === 0) continue;
        this.blendDevicePixel(
          deviceX + dx,
          deviceY + dy,
          source[sourceIndex],
          source[sourceIndex + 1],
          source[sourceIndex + 2],
          alpha,
        );
      }
    }
  }

  /** 清成给定颜色（含 alpha 255），不受裁剪影响。 */
  clear(rgb = 0x000000): void {
    const backend = this.backendForDraw();
    if (backend) {
      backend.clear(rgb);
      return;
    }
    const red = (rgb >> 16) & 0xff;
    const green = (rgb >> 8) & 0xff;
    const blue = rgb & 0xff;
    const { pixels } = this.surface;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = red;
      pixels[i + 1] = green;
      pixels[i + 2] = blue;
      pixels[i + 3] = 255;
    }
  }

  private fillDeviceRect(x: number, y: number, width: number, height: number): void {
    const left = Math.max(x, this.clipX);
    const top = Math.max(y, this.clipY);
    const right = Math.min(x + width, this.clipX + this.clipWidth);
    const bottom = Math.min(y + height, this.clipY + this.clipHeight);
    if (right <= left || bottom <= top) return;

    const { pixels, width: surfaceWidth } = this.surface;
    const paint = this.getPaintColor();
    const red = (paint >> 16) & 0xff;
    const green = (paint >> 8) & 0xff;
    const blue = paint & 0xff;

    for (let row = top; row < bottom; row += 1) {
      const start = (row * surfaceWidth + left) * 4;
      for (let column = left; column < right; column += 1) {
        const index = start + (column - left) * 4;
        if (this.alpha >= 255) {
          pixels[index] = red;
          pixels[index + 1] = green;
          pixels[index + 2] = blue;
          pixels[index + 3] = 255;
        } else if (this.alpha > 0) {
          const ratio = this.alpha / 255;
          if (this.surface.overlay) {
            this.blendOverlayPixel(index, red, green, blue, ratio);
            continue;
          }
          pixels[index] = Math.round((pixels[index] ?? 0) * (1 - ratio) + red * ratio);
          pixels[index + 1] = Math.round((pixels[index + 1] ?? 0) * (1 - ratio) + green * ratio);
          pixels[index + 2] = Math.round((pixels[index + 2] ?? 0) * (1 - ratio) + blue * ratio);
          pixels[index + 3] = Math.max(pixels[index + 3] ?? 0, this.alpha);
        }
      }
    }
  }

  private plot(x: number, y: number): void {
    if (
      x < this.clipX ||
      y < this.clipY ||
      x >= this.clipX + this.clipWidth ||
      y >= this.clipY + this.clipHeight
    ) {
      return;
    }
    const index = (y * this.surface.width + x) * 4;
    const paint = this.getPaintColor();
    const red = (paint >> 16) & 0xff;
    const green = (paint >> 8) & 0xff;
    const blue = paint & 0xff;
    if (this.alpha >= 255) {
      this.surface.pixels[index] = red;
      this.surface.pixels[index + 1] = green;
      this.surface.pixels[index + 2] = blue;
      this.surface.pixels[index + 3] = 255;
      return;
    }
    if (this.alpha <= 0) return;
    // setAlpha 生效时按 alpha 混合到已有像素上。
    const ratio = this.alpha / 255;
    if (this.surface.overlay) {
      this.blendOverlayPixel(index, red, green, blue, ratio);
      return;
    }
    this.surface.pixels[index] = Math.round(this.surface.pixels[index] * (1 - ratio) + red * ratio);
    this.surface.pixels[index + 1] = Math.round(this.surface.pixels[index + 1] * (1 - ratio) + green * ratio);
    this.surface.pixels[index + 2] = Math.round(this.surface.pixels[index + 2] * (1 - ratio) + blue * ratio);
    this.surface.pixels[index + 3] = Math.max(this.surface.pixels[index + 3], this.alpha);
  }
}
