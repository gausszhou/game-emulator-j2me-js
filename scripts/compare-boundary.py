#!/usr/bin/env python3
"""比较参考图与界面截图的机身轮廓（布局边界），不比较颜色/像素。

用法：
    python3 scripts/compare-boundary.py 参考图 截图 --out diff.png [--crop x0,y0,x1,y1]

指标：轮廓 IoU、双向边界 F1（2px 容差）、长宽比误差。
"""
from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path

from PIL import Image, ImageFilter


def foreground(img: Image.Image) -> tuple[bytearray, int, int]:
    rgb = img.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    bg = px[0, 0]
    # 浅色背景收紧容差，避免把白色/米色机身当成背景吃掉。
    tolerance = 14 if sum(bg) / 3 > 128 else 46
    seen = bytearray(w * h)
    queue = deque()
    for x in range(w):
        queue.extend(((x, 0), (x, h - 1)))
    for y in range(h):
        queue.extend(((0, y), (w - 1, y)))
    while queue:
        x, y = queue.popleft()
        if x < 0 or y < 0 or x >= w or y >= h:
            continue
        i = y * w + x
        if seen[i]:
            continue
        r, g, b = px[x, y]
        if abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) > tolerance:
            continue
        seen[i] = 1
        queue.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return bytearray(0 if seen[i] else 255 for i in range(w * h)), w, h


def bbox(mask: bytearray, w: int, h: int) -> tuple[int, int, int, int]:
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            if mask[y * w + x]:
                xs.append(x)
                ys.append(y)
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def normalize(mask: bytearray, w: int, h: int, target_h: int = 300):
    x0, y0, x1, y1 = bbox(mask, w, h)
    img = Image.new("L", (w, h), 0)
    pix = img.load()
    for y in range(y0, y1):
        for x in range(x0, x1):
            pix[x, y] = mask[y * w + x]
    img = img.crop((x0, y0, x1, y1))
    scale = target_h / img.height
    return img.resize((max(1, round(img.width * scale)), target_h), Image.LANCZOS)


def pad(img: Image.Image, width: int, height: int) -> Image.Image:
    canvas = Image.new("L", (width, height), 0)
    canvas.paste(img, ((width - img.width) // 2, (height - img.height) // 2))
    return canvas


def edge(img: Image.Image) -> Image.Image:
    return img.filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v > 40 else 0)


def f1(a: Image.Image, b: Image.Image) -> float:
    da = a.filter(ImageFilter.MaxFilter(5))
    db = b.filter(ImageFilter.MaxFilter(5))
    pa, pb = a.load(), b.load()
    da_p, db_p = da.load(), db.load()
    w, h = a.size
    hit_a = tot_a = hit_b = tot_b = 0
    for y in range(h):
        for x in range(w):
            if pa[x, y]:
                tot_a += 1
                hit_a += 1 if db_p[x, y] else 0
            if pb[x, y]:
                tot_b += 1
                hit_b += 1 if da_p[x, y] else 0
    precision = hit_b / tot_b if tot_b else 0
    recall = hit_a / tot_a if tot_a else 0
    return 2 * precision * recall / (precision + recall) if precision + recall else 0


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("reference", type=Path)
    parser.add_argument("screenshot", type=Path)
    parser.add_argument("--crop", help="参考图机身裁切 x0,y0,x1,y1")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()

    ref_img = Image.open(args.reference)
    if args.crop:
        ref_img = ref_img.crop(tuple(int(v) for v in args.crop.split(",")))
    ref_mask, rw, rh = foreground(ref_img)
    shot_mask, sw, sh = foreground(Image.open(args.screenshot))

    ref_box = bbox(ref_mask, rw, rh)
    shot_box = bbox(shot_mask, sw, sh)
    ref = normalize(ref_mask, rw, rh)
    shot = normalize(shot_mask, sw, sh)
    width, height = max(ref.width, shot.width), 300
    ref_p, shot_p = pad(ref, width, height), pad(shot, width, height)

    inter = union = 0
    a, b = ref_p.load(), shot_p.load()
    for y in range(height):
        for x in range(width):
            pa, pb = a[x, y] > 127, b[x, y] > 127
            inter += pa and pb
            union += pa or pb
    iou = inter / union if union else 0
    score = f1(edge(ref_p), edge(shot_p))

    ref_ratio = (ref_box[2] - ref_box[0]) / (ref_box[3] - ref_box[1])
    shot_ratio = (shot_box[2] - shot_box[0]) / (shot_box[3] - shot_box[1])
    print(f"参考机身框：{ref_box}  长宽比 {ref_ratio:.3f}")
    print(f"截图机身框：{shot_box}  长宽比 {shot_ratio:.3f}")
    print(f"轮廓 IoU：{iou:.2%}")
    print(f"边界 F1（2px 容差）：{score:.2%}")
    print(f"长宽比误差：{abs(ref_ratio - shot_ratio) / ref_ratio:.2%}")

    if args.out:
        pair = Image.new("RGB", (width * 2 + 12, height), (255, 255, 255))
        pair.paste(ref_p.convert("RGB"), (0, 0))
        pair.paste(shot_p.convert("RGB"), (width + 12, 0))
        pair.save(args.out)


if __name__ == "__main__":
    main()
