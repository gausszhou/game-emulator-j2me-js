import { describe, expect, it } from "vitest";
import { Graphics, Image, Surface } from "../src/index.ts";

function pixel(surface: Surface, x: number, y: number): number[] {
  const index = (y * surface.width + x) * 4;
  return [
    surface.pixels[index],
    surface.pixels[index + 1],
    surface.pixels[index + 2],
    surface.pixels[index + 3],
  ];
}

function makeGraphics(): { graphics: Graphics; surface: Surface } {
  const surface = new Surface(16, 16);
  const graphics = new Graphics(surface);
  graphics.setColor(0xff0000);
  return { graphics, surface };
}

describe("Graphics", () => {
  it("fillRect 写入 RGBA 且不越界", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillRect(2, 3, 4, 5);

    expect(pixel(surface, 2, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 1, 3)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 6, 7)).toEqual([0, 0, 0, 0]);
  });

  it("setClip 限制绘制区域", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 8, 8);
    graphics.fillRect(0, 0, 16, 16);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 8, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 0, 8)).toEqual([0, 0, 0, 0]);
  });

  it("translate 平移绘制坐标", () => {
    const { graphics, surface } = makeGraphics();
    graphics.translate(4, 4);
    graphics.fillRect(0, 0, 2, 2);

    expect(pixel(surface, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it("drawLine 画对角线", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawLine(0, 0, 5, 5);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 3, 3)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 0, 5)).toEqual([0, 0, 0, 0]);
  });

  it("drawRect 只画边框，且覆盖 (width+1)×(height+1)", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawRect(1, 1, 6, 6);

    // 规范：边框从 (x,y) 画到 (x+width, y+height)，两端都含
    expect(pixel(surface, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 1, 7)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 3, 3)).toEqual([0, 0, 0, 0]);
    // 框外不应被画到
    expect(pixel(surface, 8, 8)).toEqual([0, 0, 0, 0]);
  });

  it("drawRect 宽或高为负时不画", () => {
    const { graphics, surface } = makeGraphics();
    graphics.drawRect(1, 1, -3, 5);
    expect(pixel(surface, 1, 1)).toEqual([0, 0, 0, 0]);
  });

  it("fillTriangle 填充内部", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillTriangle(0, 0, 8, 0, 0, 8);

    expect(pixel(surface, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 2, 2)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 7, 7)).toEqual([0, 0, 0, 0]);
  });

  it("clipRect 与已有裁剪区求交", () => {
    const { graphics, surface } = makeGraphics();
    graphics.setClip(0, 0, 10, 10);
    graphics.clipRect(5, 5, 10, 10);
    graphics.fillRect(0, 0, 16, 16);

    expect(pixel(surface, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 4, 5)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 9, 9)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 10, 10)).toEqual([0, 0, 0, 0]);
  });

  it("setColor 与 getColor", () => {
    const { graphics } = makeGraphics();
    graphics.setColor(0x123456);
    expect(graphics.getColor()).toBe(0x123456);
  });
});

describe("Graphics 的 copyArea 与灰度", () => {
  it("copyArea 复制像素，重叠时按快照处理", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillRect(0, 0, 4, 1);
    // 把 [0,4) 拷到 [2,2+4)，源与目标重叠
    graphics.copyArea(0, 0, 4, 1, 2, 0);
    for (let x = 0; x < 6; x += 1) {
      expect(pixel(surface, x, 0), `x=${x}`).toEqual([255, 0, 0, 255]);
    }
    // 重叠区若逐像素直接拷，第 3、4 格会读到已被覆盖的值
    expect(pixel(surface, 6, 0)).toEqual([0, 0, 0, 0]);
  });

  it("copyArea 的写入受裁剪区限制", () => {
    const { graphics, surface } = makeGraphics();
    graphics.fillRect(0, 0, 4, 1);
    // 裁剪区宽 2，目标行 y=1 的 x>=2 部分应当写不进去
    graphics.setClip(0, 0, 2, 2);
    graphics.copyArea(0, 0, 4, 1, 0, 1);
    expect(pixel(surface, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 3, 1)).toEqual([0, 0, 0, 0]);
  });

  it("setGrayScale 设置当前颜色为灰度，getGrayScale 反映当前颜色亮度", () => {
    const { graphics } = makeGraphics();
    // makeGraphics 默认把颜色设为纯红，亮度约 76。
    expect(graphics.getGrayScale()).toBe(Math.round((255 * 76) / 255));
    graphics.setGrayScale(128);
    expect(graphics.getGrayScale()).toBe(128);
    expect(graphics.getColor()).toBe(0x808080);
    expect(graphics.getPaintColor()).toBe(0x808080);
    // RGB 设色后 getGrayScale 计算近似亮度；纯红约 76。
    graphics.setColorWithAlpha(255, 0, 0);
    expect(graphics.getGrayScale()).toBe(Math.round((255 * 76) / 255));
    graphics.setGrayScale(0);
    expect(graphics.getColor()).toBe(0x000000);
    expect(graphics.getGrayScale()).toBe(0);
  });
});

describe("Graphics 的颜色与灰度范围（MIDP-GRAPHICS-006）", () => {
  it("setColor 的三分量越界抛 IllegalArgumentException", () => {
    const { graphics } = makeGraphics();
    expect(() => graphics.setColorWithAlpha(0, 0, 0)).not.toThrow();
    expect(() => graphics.setColorWithAlpha(255, 255, 255)).not.toThrow();
    // 越界若不拦，会静默串色到其它通道
    expect(() => graphics.setColorWithAlpha(256, 0, 0)).toThrow();
    expect(() => graphics.setColorWithAlpha(0, -1, 0)).toThrow();
    expect(() => graphics.setColorWithAlpha(0, 0, 300)).toThrow();
  });

  it("setGrayScale 越界抛异常，合法值生效", () => {
    const { graphics } = makeGraphics();
    graphics.setGrayScale(0);
    graphics.setGrayScale(255);
    expect(graphics.getGrayScale()).toBe(255);
    expect(() => graphics.setGrayScale(256)).toThrow();
    expect(() => graphics.setGrayScale(-1)).toThrow();
    expect(graphics.getGrayScale()).toBe(255);
  });
});

describe("裁剪区的坐标系往返（MIDP-GRAPHICS-007）", () => {
  it("有平移时 getClip 与 setClip 能往返一致", () => {
    const { graphics } = makeGraphics();
    graphics.translate(10, 10);
    graphics.setClip(0, 0, 50, 50);
    // 用户坐标：平移后再设 (0,0) 的裁剪，读回来仍是 (0,0)
    expect(graphics.getClipX()).toBe(0);
    expect(graphics.getClipY()).toBe(0);

    const saved = [graphics.getClipX(), graphics.getClipY(), graphics.getClipWidth(), graphics.getClipHeight()] as const;
    graphics.setClip(5, 5, 10, 10);
    graphics.setClip(saved[0], saved[1], saved[2], saved[3]);
    // 往返之后必须回到同一个裁剪区
    expect([graphics.getClipX(), graphics.getClipY(), graphics.getClipWidth(), graphics.getClipHeight()]).toEqual([
      ...saved,
    ]);
  });

  it("平移后裁剪区在设备上的位置确实偏移了", () => {
    const { graphics, surface } = makeGraphics();
    graphics.translate(10, 10);
    graphics.setClip(0, 0, 4, 4);
    graphics.fillRect(0, 0, 4, 4);
    // 设备坐标 (10,10) 处被画到
    expect(pixel(surface, 10, 10)).toEqual([255, 0, 0, 255]);
    expect(pixel(surface, 9, 9)).toEqual([0, 0, 0, 0]);
    expect(pixel(surface, 14, 14)).toEqual([0, 0, 0, 0]);
  });
});

describe("text 绘制的区间与空值（MIDP-GRAPHICS-008）", () => {
  it("drawSubstring 越界抛 StringIndexOutOfBoundsException", () => {
    const { graphics } = makeGraphics();
    expect(() => graphics.drawSubstring("abcdef", 0, 6, 0, 0)).not.toThrow();
    expect(() => graphics.drawSubstring("abcdef", 2, 3, 0, 0)).not.toThrow();
    // 越界不能静默夹取：游戏算错偏移时会画错内容而不是报错
    expect(() => graphics.drawSubstring("abcdef", 4, 5, 0, 0)).toThrow();
    expect(() => graphics.drawSubstring("abcdef", -1, 2, 0, 0)).toThrow();
    expect(() => graphics.drawSubstring("abcdef", 0, -1, 0, 0)).toThrow();
    expect(() => graphics.drawSubstring("abcdef", 7, 0, 0, 0)).toThrow();
  });

  it("drawChars 的区间同样受检查", () => {
    const { graphics } = makeGraphics();
    expect(() => graphics.drawChars("abc", 0, 3, 0, 0)).not.toThrow();
    expect(() => graphics.drawChars("abc", 1, 3, 0, 0)).toThrow();
    expect(() => graphics.drawChars("abc", -1, 1, 0, 0)).toThrow();
  });
});

describe("drawRegion 的八种变换（MIDP-GRAPHICS-010）", () => {
  /**
   * 规范对 TRANS_* 的定义：`MIRROR_ROTxx` 是「先左右镜像、再顺时针旋转」。
   * 期望表按定义独立推导，不复用实现思路：
   *   dst(dx,dy) = src(sx,sy)
   */
  const expected: Record<number, (dx: number, dy: number, w: number, h: number) => [number, number]> = {
    0: (dx, dy) => [dx, dy], // NONE
    1: (dx, dy, _w, h) => [dx, h - 1 - dy], // MIRROR_ROT180（= 上下翻转）
    2: (dx, dy, w) => [w - 1 - dx, dy], // MIRROR（左右翻转）
    3: (dx, dy, w, h) => [w - 1 - dx, h - 1 - dy], // ROT180
    5: (dx, dy, _w, h) => [dy, h - 1 - dx], // ROT90
    6: (dx, dy, w) => [w - 1 - dy, dx], // ROT270
    7: (dx, dy, w, h) => [w - 1 - dy, h - 1 - dx], // MIRROR_ROT90
    4: (dx, dy) => [dy, dx], // MIRROR_ROT270
  };

  const buildSource = (width: number, height: number) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        // 每个像素一个可区分的颜色
        pixels[index] = 10 + x * 20 + y * 5;
        pixels[index + 1] = 40 + y * 30;
        pixels[index + 2] = 90;
        pixels[index + 3] = 255;
      }
    }
    return Image.fromRgba(width, height, pixels);
  };

  const sample = (surface: Surface, x: number, y: number) => {
    const index = (y * surface.width + x) * 4;
    return [surface.pixels[index], surface.pixels[index + 1], surface.pixels[index + 2]];
  };

  for (const transform of [0, 1, 2, 3, 4, 5, 6, 7]) {
    it(`transform=${transform} 的像素映射与定义一致`, () => {
      const width = 3;
      const height = 2;
      const source = buildSource(width, height);
      const rotated = transform === 4 || transform === 5 || transform === 6 || transform === 7;
      const outWidth = rotated ? height : width;
      const outHeight = rotated ? width : height;
      const surface = new Surface(outWidth, outHeight);
      const graphics = new Graphics(surface);
      graphics.drawRegion(source, 0, 0, width, height, transform, 0, 0);

      let mismatch = 0;
      for (let dy = 0; dy < outHeight; dy += 1) {
        for (let dx = 0; dx < outWidth; dx += 1) {
          const [sx, sy] = expected[transform]!(dx, dy, width, height);
          const sourceIndex = (sy * width + sx) * 4;
          const want = [source.pixels[sourceIndex], source.pixels[sourceIndex + 1], source.pixels[sourceIndex + 2]];
          const got = sample(surface, dx, dy);
          if (want[0] !== got[0] || want[1] !== got[1] || want[2] !== got[2]) {
            mismatch += 1;
            if (mismatch === 1) {
              throw new Error(
                `transform=${transform} 在 (${dx},${dy}) 期望 src(${sx},${sy})=${want} 实际 ${got}`,
              );
            }
          }
        }
      }
      expect(mismatch).toBe(0);
    });
  }
});
