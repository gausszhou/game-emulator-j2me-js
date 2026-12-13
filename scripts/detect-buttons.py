#!/usr/bin/env python3
"""从 Nokia 216 参考图里识别按键轮廓。

纯 Python/Pillow：Sobel 边缘 + 连通域，输出按键包围盒、JSON 和一张叠加图。
用法：
  python3 scripts/detect-buttons.py [图片路径]
默认使用 apps/web/src/layouts/nokia216-skin.png（227×520，已去背景）。
"""
from __future__ import annotations

import json
import sys
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = ROOT / "apps/web/src/layouts/nokia216-skin.png"
OUT_DIR = ROOT / "apps/web/src/layouts/reference"


def sobel_magnitude(image: Image.Image) -> list[list[int]]:
    gray = image.convert("L").filter(ImageFilter.GaussianBlur(1))
    width, height = gray.size
    pixels = gray.load()
    magnitude = [[0] * width for _ in range(height)]
    for y in range(1, height - 1):
        for x in range(1, width - 1):
            gx = (
                -pixels[x - 1, y - 1]
                - 2 * pixels[x - 1, y]
                - pixels[x - 1, y + 1]
                + pixels[x + 1, y - 1]
                + 2 * pixels[x + 1, y]
                + pixels[x + 1, y + 1]
            )
            gy = (
                -pixels[x - 1, y - 1]
                - 2 * pixels[x, y - 1]
                - pixels[x + 1, y - 1]
                + pixels[x - 1, y + 1]
                + 2 * pixels[x, y + 1]
                + pixels[x + 1, y + 1]
            )
            magnitude[y][x] = abs(gx) + abs(gy)
    return magnitude


def components(magnitude: list[list[int]], threshold: int) -> list[tuple[int, int, int, int, int]]:
    height = len(magnitude)
    width = len(magnitude[0])
    edges = {
        (x, y)
        for y in range(1, height - 1)
        for x in range(1, width - 1)
        if magnitude[y][x] >= threshold
    }
    # 1 px 膨胀，闭合抗锯齿造成的断点。
    dilated = set(edges)
    for x, y in edges:
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                dilated.add((x + dx, y + dy))

    seen: set[tuple[int, int]] = set()
    boxes: list[tuple[int, int, int, int, int]] = []
    for start in sorted(dilated):
        if start in seen:
            continue
        queue = deque([start])
        seen.add(start)
        points: list[tuple[int, int]] = []
        while queue:
            cx, cy = queue.popleft()
            points.append((cx, cy))
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    nxt = (cx + dx, cy + dy)
                    if nxt in dilated and nxt not in seen:
                        seen.add(nxt)
                        queue.append(nxt)
        if len(points) < 200:
            continue
        xs = [p[0] for p in points]
        ys = [p[1] for p in points]
        boxes.append((min(xs), min(ys), max(xs) + 1, max(ys) + 1, len(points)))
    return boxes


def main() -> None:
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SOURCE
    if not source.exists():
        raise SystemExit(f"找不到图片：{source}")

    image = Image.open(source).convert("RGB")
    magnitude = sobel_magnitude(image)
    raw = components(magnitude, 80)
    width, height = image.size
    boxes = [
        (x0, y0, x1, y1)
        for x0, y0, x1, y1, _ in raw
        if 15 <= x1 - x0 <= 90 and 12 <= y1 - y0 <= 70 and y0 > height * 0.5
    ]
    boxes.sort(key=lambda box: (box[1], box[0]))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_image = image.resize((width * 2, height * 2), Image.NEAREST)
    draw = ImageDraw.Draw(out_image, "RGBA")
    for index, (x0, y0, x1, y1) in enumerate(boxes):
        draw.rectangle(
            [x0 * 2, y0 * 2, x1 * 2, y1 * 2],
            outline=(0, 255, 0, 255),
            fill=(0, 255, 0, 56),
            width=2,
        )
        draw.text((x0 * 2 + 3, y0 * 2 + 2), str(index), fill=(255, 0, 0, 255))
    overlay = OUT_DIR / "nokia216-buttons.png"
    out_image.save(overlay)

    payload = {
        "source": source.name,
        "size": [width, height],
        "boxes": [
            {"id": index, "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}
            for index, (x0, y0, x1, y1) in enumerate(boxes)
        ],
    }
    (OUT_DIR / "nokia216-buttons.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps(payload["boxes"], ensure_ascii=False, indent=2))
    print(f"overlay: {overlay}")


if __name__ == "__main__":
    main()
