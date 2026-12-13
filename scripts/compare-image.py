#!/usr/bin/env python3
"""把参考图和界面截图按机身外框裁齐后比较像素相似度。

用法：
    python3 scripts/compare-image.py 参考图.png 截图.png --out diff.png

依赖 Pillow；不参与 CI，只在调整手机主题时本地验收。
"""
from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image


def body_bbox(image: Image.Image, background: tuple[int, int, int], tolerance: int) -> tuple[int, int, int, int]:
    """找和背景色差异明显的像素外接框，用来避开截图里的工具栏/空白。"""
    width, height = image.size
    pixels = image.load()
    xs: list[int] = []
    ys: list[int] = []
    for y in range(height):
        for x in range(width):
            r, g, b = pixels[x, y][:3]
            if abs(r - background[0]) + abs(g - background[1]) + abs(b - background[2]) > tolerance:
                xs.append(x)
                ys.append(y)
    if not xs:
        raise SystemExit("截图里找不到机身，检查背景色或 tolerance")
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("reference", type=Path)
    parser.add_argument("screenshot", type=Path)
    parser.add_argument("--size", default="310x433", help="比较用的统一尺寸，默认 310x433")
    parser.add_argument("--out", type=Path, help="并排对比图输出路径")
    args = parser.parse_args()

    reference = Image.open(args.reference).convert("RGB")
    screenshot = Image.open(args.screenshot).convert("RGB")
    # 参考图是白底，截图是深色页面底；各自从角落取背景色。
    reference_box = body_bbox(reference, reference.getpixel((0, 0)), 24)
    screenshot_box = body_bbox(screenshot, screenshot.getpixel((0, 0)), 40)

    width, height = (int(value) for value in args.size.lower().split("x"))
    left = reference.crop(reference_box).resize((width, height), Image.LANCZOS)
    right = screenshot.crop(screenshot_box).resize((width, height), Image.LANCZOS)

    left_pixels = left.load()
    right_pixels = right.load()
    total = 0
    close = 0
    for y in range(height):
        for x in range(width):
            delta = sum(abs(left_pixels[x, y][i] - right_pixels[x, y][i]) for i in range(3))
            total += delta
            if delta < 90:
                close += 1

    count = width * height
    similarity = 1 - (total / count) / (255 * 3)
    print(f"参考机身框：{reference_box}")
    print(f"截图机身框：{screenshot_box}")
    print(f"像素相似度：{similarity:.2%}")
    print(f"单像素 RGB 差 < 30/channel：{close / count:.2%}")

    if args.out:
        diff = Image.new("RGB", (width * 2 + 12, height), (20, 24, 23))
        diff.paste(left, (0, 0))
        diff.paste(right, (width + 12, 0))
        diff.save(args.out)
        print(f"并排图：{args.out}")


if __name__ == "__main__":
    main()
