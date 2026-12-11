import { describe, expect, it } from "vitest";
import { decodePng, Graphics, Image, PngError, Surface } from "../src/index.ts";
import { buildPng } from "./helpers/png.ts";

const RGBA = new Uint8Array([
  255, 0, 0, 255, // 红
  0, 255, 0, 128, // 半透明绿
  0, 0, 255, 255, // 蓝
  255, 255, 255, 255, // 白
]);

describe("PNG 解码", () => {
  it("解码 RGBA 图像", () => {
    const decoded = decodePng(buildPng(2, 2, RGBA));
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(Array.from(decoded.pixels)).toEqual(Array.from(RGBA));
  });

  it("解码 RGB 图像时补 alpha=255", () => {
    const rgb = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      10, 20, 30, 255,
    ]);
    const decoded = decodePng(buildPng(2, 2, rgb, 2));
    expect(Array.from(decoded.pixels.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(decoded.pixels.subarray(12, 16))).toEqual([10, 20, 30, 255]);
  });

  it("签名错误时抛出 PngError", () => {
    expect(() => decodePng(new Uint8Array(16))).toThrow(PngError);
  });

  it("IDAT 被破坏时抛出错误", () => {
    const bytes = buildPng(2, 2, RGBA);
    // 改坏最后一个字节（CRC 或数据）
    bytes[bytes.length - 1] ^= 0xff;
    expect(() => decodePng(bytes)).toThrow(PngError);
  });
});

describe("Image", () => {
  it("createImage(bytes) 走 PNG 解码", () => {
    const image = Image.createImage(buildPng(2, 2, RGBA));
    expect(image.getWidth()).toBe(2);
    expect(image.getHeight()).toBe(2);
    expect(image.isMutable()).toBe(false);
    expect(Array.from(image.pixels.subarray(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it("createImage(width, height) 创建可变透明图像", () => {
    const image = Image.createImage(3, 2);
    expect(image.isMutable()).toBe(true);
    expect(image.pixels.length).toBe(3 * 2 * 4);
    expect(image.pixels[3]).toBe(0);
  });
});

describe("Graphics.drawImage", () => {
  it("不透明图像直接覆盖", () => {
    const surface = new Surface(4, 4);
    const graphics = new Graphics(surface);
    graphics.drawImage(Image.createImage(buildPng(1, 1, new Uint8Array([255, 0, 0, 255]))), 1, 2);

    const index = (2 * 4 + 1) * 4;
    expect(Array.from(surface.pixels.subarray(index, index + 4))).toEqual([
      255, 0, 0, 255,
    ]);
  });

  it("半透明像素与背景混合", () => {
    const surface = new Surface(1, 1);
    surface.fill(0, 0, 255, 255);
    const graphics = new Graphics(surface);
    graphics.drawImage(
      Image.createImage(buildPng(1, 1, new Uint8Array([255, 0, 0, 128]))),
      0,
      0,
    );

    const [red, green, blue, alpha] = surface.pixels;
    expect(red).toBeGreaterThan(120);
    expect(red).toBeLessThan(136);
    expect(green).toBe(0);
    expect(blue).toBeGreaterThan(120);
    expect(blue).toBeLessThan(136);
    expect(alpha).toBe(255);
  });
});

describe("Image.getGraphics", () => {
  it("离屏绘制直接写入图像像素", () => {
    const image = Image.createImage(2, 2);
    const graphics = image.getGraphics();
    graphics.setColor(0xff0000);
    graphics.fillRect(0, 0, 1, 1);

    expect(Array.from(image.pixels.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(image.pixels.subarray(4, 8))).toEqual([0, 0, 0, 0]);
  });

  it("不可变图像不允许 getGraphics", () => {
    const image = Image.createImage(buildPng(1, 1, new Uint8Array([255, 0, 0, 255])));
    expect(() => image.getGraphics()).toThrow();
  });
});
