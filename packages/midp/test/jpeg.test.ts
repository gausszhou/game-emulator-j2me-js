import { describe, expect, it } from "vitest";
import { decodeJpeg, Image, isJpeg, JpegError } from "../src/index.ts";

/**
 * 16×16 四象限（红/绿/蓝/黄）JPEG，由 Pillow 生成；
 * 三个采样版本覆盖 4:4:4、4:2:2、4:2:0。
 */
const JPEG_444 = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD50r8MP9Uz7Gr8SP8AmPPy8r/ozP7lP6Da/wCVc/cD/9k=",
    "base64",
  ),
);
const JPEG_422 = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASEAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD50r7Gr+VuJf8Alz/29+h7f01P+ae/7mv/AHXPy8r+g2v6o+nP/wA03/3N/wDuseJwz/y+/wC3f/bj/9k=",
    "base64",
  ),
);
const JPEG_420 = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD50r7Gr8vK/oNr8q+kNwN/xCf+yv8AafrP1n232PZ8vs/Zf3p3vz+Vrdb6dvivif8AiOP1HT6n9T9p/wBPef2vJ/165eX2X96/N0tr/9k=",
    "base64",
  ),
);
/** 8×8 灰度 JPEG（左上 4×4 亮、右下 4×4 暗）。 */
const JPEG_GRAY = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/wAALCAAIAAgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APj/AP4KRf8ABSL/AIiDv+EM/wCLM/8ACo/+FR/2j/zMX9v/ANrf2r9l/wCnez8jyv7O/wCmm/zv4dnzf//Z",
    "base64",
  ),
);

function pixelAt(width: number, pixels: Uint8ClampedArray, x: number, y: number): number[] {
  const index = (y * width + x) * 4;
  return Array.from(pixels.subarray(index, index + 4));
}

describe("JPEG 解码", () => {
  it("识别 JPEG 签名", () => {
    expect(isJpeg(JPEG_420)).toBe(true);
    expect(isJpeg(new Uint8Array([0xff, 0xd9]))).toBe(false);
    expect(isJpeg(new Uint8Array(0))).toBe(false);
  });

  it("4:4:4 解码结果与参考解码器逐像素一致", () => {
    const decoded = decodeJpeg(JPEG_444);
    expect(decoded.width).toBe(16);
    expect(decoded.height).toBe(16);
    // Pillow 解码参考值（±0，纯色块基线与参考实现完全一致）。
    expect(pixelAt(16, decoded.pixels, 0, 0)).toEqual([254, 0, 0, 255]);
    expect(pixelAt(16, decoded.pixels, 8, 0)).toEqual([0, 255, 1, 255]);
    expect(pixelAt(16, decoded.pixels, 0, 8)).toEqual([0, 0, 254, 255]);
    expect(pixelAt(16, decoded.pixels, 8, 8)).toEqual([255, 255, 0, 255]);
  });

  it("4:2:2 与 4:2:0 色度双线性上采样，色块边界误差不超过 2", () => {
    const expected: Record<number, Array<[number, number, number[]]>> = {
      1: [
        [0, 0, [254, 0, 2, 255]],
        [8, 0, [84, 209, 20, 255]],
        [0, 8, [0, 0, 254, 255]],
        [8, 8, [242, 240, 112, 255]],
      ],
      2: [
        [0, 0, [251, 3, 0, 255]],
        [8, 0, [84, 209, 19, 255]],
        [0, 8, [55, 0, 178, 255]],
        [8, 8, [224, 249, 111, 255]],
      ],
    };
    for (const [key, points] of Object.entries(expected)) {
      const decoded = decodeJpeg(key === "1" ? JPEG_422 : JPEG_420);
      expect(decoded.width).toBe(16);
      expect(decoded.height).toBe(16);
      for (const [x, y, target] of points) {
        const actual = pixelAt(16, decoded.pixels, x, y);
        expect(actual[3]).toBe(255);
        for (let channel = 0; channel < 3; channel += 1) {
          expect(Math.abs(actual[channel]! - target[channel]!)).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it("灰度 JPEG 解码为等值 RGB", () => {
    const decoded = decodeJpeg(JPEG_GRAY);
    expect(pixelAt(8, decoded.pixels, 0, 0)).toEqual([241, 241, 241, 255]);
    expect(pixelAt(8, decoded.pixels, 4, 4)).toEqual([80, 80, 80, 255]);
  });

  it("Image.createImage(bytes) 支持 JPEG", () => {
    const image = Image.createImage(JPEG_444);
    expect(image.getWidth()).toBe(16);
    expect(image.getHeight()).toBe(16);
    expect(image.isMutable()).toBe(false);
    expect(Array.from(image.pixels.subarray(0, 4))).toEqual([254, 0, 0, 255]);
  });

  it("非 JPEG 与损坏数据抛出 JpegError", () => {
    expect(() => decodeJpeg(new Uint8Array(16))).toThrow(JpegError);
    expect(() => decodeJpeg(JPEG_444.subarray(0, 40))).toThrow(JpegError);
    expect(() => decodeJpeg(JPEG_444.subarray(0, JPEG_444.length - 20))).toThrow(JpegError);
  });

  it("渐进式 JPEG 与 12 位精度给出可读错误", () => {
    const progressive = JPEG_444.slice();
    const sof = progressive.findIndex((value, index) => value === 0xff && progressive[index + 1] === 0xc0);
    expect(sof).toBeGreaterThan(0);
    // SOF 段：FF C0 LL LL precision ...
    progressive[sof + 4] = 12;
    expect(() => decodeJpeg(progressive)).toThrow(/位精度/);
    progressive[sof + 1] = 0xc2;
    progressive[sof + 4] = 8;
    expect(() => decodeJpeg(progressive)).toThrow(/渐进式/);
  });
});
