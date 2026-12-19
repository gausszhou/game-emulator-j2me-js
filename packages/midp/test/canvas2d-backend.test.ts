import { afterEach, describe, expect, it } from "vitest";
import {
  Graphics,
  Image,
  Surface,
  canvas2dCanvasOf,
  canvas2dCurrentCanvasOf,
  copyCanvas2D,
  markPixelBufferDirty,
  setCanvas2DFactory,
  type Canvas2DContext,
  type Canvas2DFactory,
} from "../src/index.ts";

class FakeCanvas2DContext {
  readonly canvas: unknown;
  fillStyle: unknown = "";
  strokeStyle: unknown = "";
  font = "";
  textAlign = "left";
  textBaseline = "top";
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  lineWidth = 1;
  imageSmoothingEnabled = false;
  /** 模拟隐藏 canvas 的像素内容。 */
  backing: Uint8ClampedArray;
  readonly calls: Array<{ name: string; args: unknown[] }> = [];

  constructor(canvas: unknown, width: number, height: number) {
    this.canvas = canvas;
    this.backing = new Uint8ClampedArray(width * height * 4);
  }

  private record(name: string, ...args: unknown[]): void {
    this.calls.push({ name, args });
  }

  save(): void { this.record("save"); }
  restore(): void { this.record("restore"); }
  beginPath(): void { this.record("beginPath"); }
  closePath(): void { this.record("closePath"); }
  moveTo(x: number, y: number): void { this.record("moveTo", x, y); }
  lineTo(x: number, y: number): void { this.record("lineTo", x, y); }
  arc(...args: unknown[]): void { this.record("arc", ...args); }
  rect(...args: unknown[]): void { this.record("rect", ...args); }
  clip(): void { this.record("clip"); }
  fill(): void { this.record("fill"); }
  stroke(): void { this.record("stroke"); }
  fillRect(x: number, y: number, width: number, height: number): void {
    this.record("fillRect", x, y, width, height, this.fillStyle, this.globalAlpha);
  }
  clearRect(x: number, y: number, width: number, height: number): void {
    this.record("clearRect", x, y, width, height);
  }
  fillText(text: string, x: number, y: number): void { this.record("fillText", text, x, y); }
  measureText(text: string): { width: number } { return { width: text.length * 6 }; }
  translate(x: number, y: number): void { this.record("translate", x, y); }
  rotate(angle: number): void { this.record("rotate", angle); }
  scale(x: number, y: number): void { this.record("scale", x, y); }
  transform(...args: unknown[]): void { this.record("transform", ...args); }
  drawImage(image: unknown, ...args: unknown[]): void {
    this.record("drawImage", image, ...args);
  }
  putImageData(image: { data: Uint8ClampedArray }, x: number, y: number): void {
    this.record("putImageData", x, y);
    if (x === 0 && y === 0) this.backing.set(image.data);
  }
  getImageData(_x: number, _y: number, width: number, height: number) {
    this.record("getImageData", width, height);
    return { width, height, data: new Uint8ClampedArray(this.backing) };
  }
  createImageDataCalls = 0;
  createImageData(width: number, height: number) {
    this.createImageDataCalls += 1;
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
}

function installFakeFactory(withImageDataFromPixels = false): {
  created: FakeCanvas2DContext[];
} {
  const created: FakeCanvas2DContext[] = [];
  const factory: Canvas2DFactory = {
    createSurface(width, height) {
      const canvas = { width, height };
      const context = new FakeCanvas2DContext(canvas, width, height);
      created.push(context);
      return {
        canvas,
        context: context as unknown as Canvas2DContext,
        ...(withImageDataFromPixels
          ? {
              imageDataFromPixels: (pixels: Uint8ClampedArray, imageWidth: number, imageHeight: number) => ({
                width: imageWidth,
                height: imageHeight,
                data: pixels,
              }),
            }
          : {}),
      };
    },
  };
  setCanvas2DFactory(factory);
  return { created };
}

afterEach(() => {
  setCanvas2DFactory(null);
});

describe("隐藏 Canvas2D 2D 后端", () => {
  it("Graphics 原语画到隐藏 ctx，Surface.pixels 读取时按需回读", () => {
    const { created } = installFakeFactory();
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    graphics.setColor(0x336699);
    graphics.fillRect(1, 2, 2, 1);
    expect(created).toHaveLength(1);
    const ctx = created[0]!;
    expect(ctx.calls.some((call) => call.name === "fillRect")).toBe(true);
    const fill = ctx.calls.find((call) => call.name === "fillRect")!;
    expect(fill.args.slice(0, 4)).toEqual([1, 2, 2, 1]);
    expect(fill.args[4]).toBe("rgb(51, 102, 153)");
    expect(canvas2dCanvasOf(surface)).toBe(ctx.canvas);

    // 模拟浏览器在隐藏 canvas 上真正落下的像素，再读 surface.pixels。
    ctx.backing.set([10, 20, 30, 255]);
    expect([...surface.pixels.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });

  it("canvas2dCurrentCanvasOf 在 pixelsDirty 时返回 null，不触发 putImageData", () => {
    const { created } = installFakeFactory();
    const surface = new Surface(2, 2);
    new Graphics(surface).fillRect(0, 0, 1, 1);
    const ctx = created[0]!;
    expect(canvas2dCurrentCanvasOf(surface)).toBe(ctx.canvas);
    const putsBefore = ctx.calls.filter((call) => call.name === "putImageData").length;
    surface.peekPixels().set([9, 8, 7, 255]);
    markPixelBufferDirty(surface);
    expect(canvas2dCurrentCanvasOf(surface)).toBeNull();
    expect(ctx.calls.filter((call) => call.name === "putImageData")).toHaveLength(putsBefore);
    // 旧接口保持语义：读取时先同步上传，仍返回隐藏 canvas。
    expect(canvas2dCanvasOf(surface)).toBe(ctx.canvas);
    expect(ctx.calls.filter((call) => call.name === "putImageData")).toHaveLength(putsBefore + 1);
  });

  it("外部直接写像素后标记脏，下次绘制前重新上传", () => {
    const { created } = installFakeFactory();
    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.fillRect(0, 0, 1, 1);
    const ctx = created[0]!;
    const pixels = surface.pixels;
    pixels.set([9, 8, 7, 255]);
    markPixelBufferDirty(surface);
    graphics.fillRect(0, 0, 1, 1);
    const upload = ctx.calls.filter((call) => call.name === "putImageData").at(-1);
    expect(upload).toBeDefined();
    // 上传发生在绘制前，putImageData 的底层数据来自外部写入的像素。
    expect([...ctx.backing.slice(0, 4)]).toEqual([9, 8, 7, 255]);
  });

  it("Image.getGraphics 也走隐藏 Canvas2D，pixels 读取按需同步", () => {
    const { created } = installFakeFactory();
    const image = Image.createImage(2, 2);
    image.getGraphics().setColor(0xff0000);
    image.getGraphics().fillRect(0, 0, 1, 1);
    const ctx = created[0]!;
    ctx.backing.set([1, 2, 3, 255]);
    expect([...image.pixels.slice(0, 4)]).toEqual([1, 2, 3, 255]);
  });

  it("copyCanvas2D 用隐藏 canvas 直接 drawImage，不经过像素回读", () => {
    const { created } = installFakeFactory();
    const source = new Surface(2, 2);
    new Graphics(source).fillRect(0, 0, 1, 1);
    const target = new Surface(2, 2);
    const copied = copyCanvas2D(source, target);
    expect(copied).toBe(true);
    expect(created).toHaveLength(2);
    const targetCtx = created[1]!;
    const draw = targetCtx.calls.find((call) => call.name === "drawImage");
    expect(draw?.args[0]).toBe(created[0]!.canvas);
  });

  it("drawRegion 的恒等变换直接 drawImage，不调用 save/transform/restore", () => {
    const { created } = installFakeFactory();
    const image = Image.fromRgba(2, 2, new Uint8ClampedArray(16));
    const target = new Surface(4, 4);
    const graphics = new Graphics(target);
    graphics.setColor(0);
    graphics.fillRect(0, 0, 1, 1);
    const targetCtx = created[0]!;
    targetCtx.calls.length = 0;
    graphics.drawRegion(image, 0, 0, 2, 2, 0, 1, 1);
    expect(targetCtx.calls.some((call) => call.name === "drawImage")).toBe(true);
    expect(targetCtx.calls.some((call) => call.name === "transform")).toBe(false);
    expect(targetCtx.calls.some((call) => call.name === "translate")).toBe(false);
    expect(targetCtx.calls.some((call) => call.name === "save")).toBe(false);
    expect(targetCtx.calls.some((call) => call.name === "restore")).toBe(false);

    targetCtx.calls.length = 0;
    graphics.drawRegion(image, 0, 0, 2, 2, 1, 1, 1);
    expect(targetCtx.calls.some((call) => call.name === "transform")).toBe(true);
    expect(targetCtx.calls.some((call) => call.name === "restore")).toBe(true);
  });

  it("不可变源图的隐藏 canvas 跨目标表面共享，不重复创建", () => {
    const { created } = installFakeFactory();
    const image = Image.fromRgba(2, 2, new Uint8ClampedArray(16));
    const first = new Graphics(new Surface(2, 2));
    first.drawImage(image, 0, 0);
    const second = new Graphics(new Surface(2, 2));
    second.drawImage(image, 0, 0);
    // 两个目标表面各一个 canvas + 源图共用一个 canvas。
    expect(created).toHaveLength(3);
    const sourceCanvas = created[1]!.canvas;
    expect(created[0]!.calls.some((call) => call.name === "drawImage" && call.args[0] === sourceCanvas)).toBe(true);
    expect(created[2]!.calls.some((call) => call.name === "drawImage" && call.args[0] === sourceCanvas)).toBe(true);
  });

  it("源图像素标记脏后使共享隐藏 canvas 失效并重建", () => {
    const { created } = installFakeFactory();
    const image = Image.fromRgba(2, 2, new Uint8ClampedArray(16));
    const graphics = new Graphics(new Surface(2, 2));
    graphics.drawImage(image, 0, 0);
    expect(created).toHaveLength(2);
    image.pixels.set([9, 8, 7, 255]);
    markPixelBufferDirty(image);
    graphics.drawImage(image, 0, 0);
    expect(created).toHaveLength(3);
  });

  it("宿主提供 imageDataFromPixels 时直接包装原始像素，不再 createImageData 复制", () => {
    const { created } = installFakeFactory(true);
    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.fillRect(0, 0, 2, 2);
    const ctx = created[0]!;
    expect(ctx.createImageDataCalls).toBe(0);
    // 外部写像素后再次绘制：上传同样复用了原始缓冲，而不是新建 ImageData。
    const pixels = surface.pixels;
    pixels.set([9, 8, 7, 255]);
    markPixelBufferDirty(surface);
    graphics.fillRect(1, 1, 1, 1);
    expect(ctx.createImageDataCalls).toBe(0);
    expect([...ctx.backing.slice(0, 4)]).toEqual([9, 8, 7, 255]);
  });

  it("宿主提供 readImageData 时同步与 copyArea 回读都走宿主钩子", () => {
    const created: FakeCanvas2DContext[] = [];
    const reads: Array<[number, number, number, number]> = [];
    setCanvas2DFactory({
      createSurface(width, height) {
        const canvas = { width, height };
        const context = new FakeCanvas2DContext(canvas, width, height);
        created.push(context);
        return {
          canvas,
          context: context as unknown as Canvas2DContext,
          readImageData(sx, sy, readWidth, readHeight) {
            reads.push([sx, sy, readWidth, readHeight]);
            return {
              width: readWidth,
              height: readHeight,
              data: new Uint8ClampedArray(context.backing),
            };
          },
        };
      },
    });
    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.fillRect(0, 0, 2, 2);
    const ctx = created[0]!;
    ctx.backing.set([10, 20, 30, 255, 40, 50, 60, 255]);

    expect([...surface.pixels.slice(0, 4)]).toEqual([10, 20, 30, 255]);
    expect(reads).toEqual([[0, 0, 2, 2]]);

    graphics.copyArea(0, 0, 1, 1, 1, 1);
    expect(reads.at(-1)).toEqual([0, 0, 1, 1]);
    expect(ctx.calls.some((call) => call.name === "getImageData")).toBe(false);
  });
});
