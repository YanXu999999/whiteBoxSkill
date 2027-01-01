#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 level.json 的装饰地形区域转换成 16-bit 高度图，供 UE Landscape 导入。

纯标准库实现（zlib + struct），不依赖 Pillow / numpy。

用法：
    python gen_terrain.py tests/fixtures/L01_Level.json
    python gen_terrain.py level.json --ppm 1.0 --blur-scale 1.0 --out-dir terrain
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
import zlib
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_layout as vl  # noqa: E402

Point = Tuple[float, float]


# --------------------------------------------------------------------------
# PNG（16-bit 灰度）
# --------------------------------------------------------------------------

def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_png_gray16(path: Path, width: int, height: int, rows: Sequence[Sequence[int]]) -> None:
    raw = bytearray()
    for row in rows:
        raw.append(0)  # filter type 0
        for value in row:
            raw.extend(struct.pack(">H", max(0, min(65535, int(value)))))
    ihdr = struct.pack(">IIBBBBB", width, height, 16, 0, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + _png_chunk(b"IEND", b"")
    )
    path.write_bytes(png)


# --------------------------------------------------------------------------
# 几何
# --------------------------------------------------------------------------

def polygon_bounds(polygon: Sequence[Sequence[float]]) -> Tuple[float, float, float, float]:
    xs = [float(p[0]) for p in polygon]
    ys = [float(p[1]) for p in polygon]
    return min(xs), max(xs), min(ys), max(ys)


def point_in_polygon(x: float, y: float, polygon: Sequence[Sequence[float]]) -> bool:
    """射线法（奇偶规则）。"""
    inside = False
    n = len(polygon)
    j = n - 1
    for i in range(n):
        xi, yi = float(polygon[i][0]), float(polygon[i][1])
        xj, yj = float(polygon[j][0]), float(polygon[j][1])
        if (yi > y) != (yj > y):
            x_cross = (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi
            if x < x_cross:
                inside = not inside
        j = i
    return inside


def box_blur(mask: List[List[float]], radius: int) -> List[List[float]]:
    if radius <= 0:
        return mask
    height = len(mask)
    width = len(mask[0]) if height else 0
    temp = [[0.0] * width for _ in range(height)]
    for y in range(height):
        row = mask[y]
        for x in range(width):
            lo, hi = max(0, x - radius), min(width - 1, x + radius)
            temp[y][x] = sum(row[lo:hi + 1]) / (hi - lo + 1)
    out = [[0.0] * width for _ in range(height)]
    for x in range(width):
        for y in range(height):
            lo, hi = max(0, y - radius), min(height - 1, y + radius)
            total = 0.0
            for yy in range(lo, hi + 1):
                total += temp[yy][x]
            out[y][x] = total / (hi - lo + 1)
    return out


LANDSCAPE_SIZES = (127, 253, 505, 1009, 2017)


def next_pow2_plus_one(value: int) -> int:
    """选一个 UE Landscape 常见分辨率（components × section + 1）。"""
    for size in LANDSCAPE_SIZES:
        if size >= value:
            return size
    return LANDSCAPE_SIZES[-1]


# --------------------------------------------------------------------------
# 主逻辑
# --------------------------------------------------------------------------

def build_heightmap(doc: Dict[str, Any], ppm: float, blur_scale: float) -> Optional[Dict[str, Any]]:
    regions = ((doc.get("terrain") or {}).get("regions") or [])
    regions = [r for r in regions if isinstance(r.get("polygon"), list) and len(r["polygon"]) >= 3]
    if not regions:
        return None

    min_x = min(polygon_bounds(r["polygon"])[0] for r in regions)
    min_y = min(polygon_bounds(r["polygon"])[2] for r in regions)
    max_x = max(polygon_bounds(r["polygon"])[1] for r in regions)
    max_y = max(polygon_bounds(r["polygon"])[3] for r in regions)

    max_falloff = max(float(r.get("falloff", 0) or 0) for r in regions)
    margin = max(2.0, max_falloff)
    wm = (max_x - min_x) + margin * 2
    hm = (max_y - min_y) + margin * 2

    width = next_pow2_plus_one(int(math.ceil(wm * ppm)) + 1)
    height = next_pow2_plus_one(int(math.ceil(hm * ppm)) + 1)
    # 重新按实际像素数计算分辨率，保证世界尺寸对得上
    ppm_x = (width - 1) / wm
    ppm_y = (height - 1) / hm
    origin_x = min_x - margin
    origin_y = min_y - margin

    xx = [origin_x + x / ppm_x for x in range(width)]
    yy = [origin_y + y / ppm_y for y in range(height)]

    height_field = [[0.0] * width for _ in range(height)]
    total_height = 0.0
    for region in regions:
        polygon = region["polygon"]
        region_height = float(region.get("height", 0) or 0)
        total_height = max(total_height, region_height)
        mask = [[0.0] * width for _ in range(height)]
        bx0, bx1, by0, by1 = polygon_bounds(polygon)
        for y in range(height):
            wy = yy[y]
            if wy < by0 - margin or wy > by1 + margin:
                continue
            for x in range(width):
                wx = xx[x]
                if wx < bx0 - margin or wx > bx1 + margin:
                    continue
                if point_in_polygon(wx, wy, polygon):
                    mask[y][x] = 1.0
        falloff = float(region.get("falloff", 0) or 0)
        radius = int(round(falloff * 0.5 * min(ppm_x, ppm_y) * blur_scale))
        if radius > 0:
            mask = box_blur(mask, radius)
        for y in range(height):
            row = height_field[y]
            mrow = mask[y]
            for x in range(width):
                value = mrow[x] * region_height
                if value > row[x]:
                    row[x] = value

    scale = 65535.0 / total_height if total_height > 0 else 0.0
    rows = [
        [int(round(value * scale)) for value in row]
        for row in height_field
    ]
    return {
        "width": width,
        "height": height,
        "rows": rows,
        "origin": [round(origin_x, 3), round(origin_y, 3)],
        "sizeMeters": [round(wm, 3), round(hm, 3)],
        "metersPerPixel": [round(1.0 / ppm_x, 6), round(1.0 / ppm_y, 6)],
        "maxHeightMeters": round(total_height, 3),
        "regions": [
            {
                "id": r.get("id"),
                "areaId": r.get("areaId"),
                "height": float(r.get("height", 0) or 0),
                "falloff": float(r.get("falloff", 0) or 0),
            }
            for r in regions
        ],
    }


def render_import_md(meta: Dict[str, Any], png_name: str) -> str:
    ox, oy = meta["origin"]
    dx, dy = meta["metersPerPixel"]
    lines = [
        "# 装饰地形导入说明",
        "",
        f"- 高度图：`{png_name}`（16-bit 灰度 PNG）",
        f"- 像素尺寸：{meta['width']} × {meta['height']}",
        f"- 覆盖世界范围：X {ox} → {ox + meta['sizeMeters'][0]:.3f} m，Y {oy} → {oy + meta['sizeMeters'][1]:.3f} m",
        f"- 分辨率：1 像素 = {dx:.4f} m（X）/ {dy:.4f} m（Y）",
        f"- 高度基准：图上 65535 = {meta['maxHeightMeters']} m（相对关卡基准面）",
        "",
        "## UE 导入步骤",
        "",
        "1. 新建或选中 Landscape（**不要**用它承载可走面）。",
        "2. Landscape 模式 → Manage → Import，选择本目录的 PNG。",
        "3. 导入参数：",
        f"   - Section Size / Components 按上面的像素尺寸选择，保证 1 像素 ≈ {dx:.3f} m。",
        f"   - Scale Z 设为 `{meta['maxHeightMeters'] * 100:.0f}`（厘米），使最高点 = {meta['maxHeightMeters']} m。",
        f"   - Location 设为 `X={ox * 100:.0f}, Y={oy * 100:.0f}, Z=0`。",
        "4. 导入后**关闭该 Landscape 的玩家碰撞**（或用自定义 Collision Profile），并在可走区边界补 Blockout 挡墙。",
        "5. 在编辑器里手动精修：先看轮廓，再压细节；不要为了地形可看而破坏可走面。",
        "",
        "## 验收",
        "",
        "- 玩家无法站上装饰地形（跑关时贴边试探）。",
        "- 地形与 Blockout 交界处没有明显穿模、悬空、Z-fighting。",
        "- 地形不遮挡关键视线，也不承担导航。",
    ]
    return "\n".join(lines)


def _configure_stdout() -> None:
    if sys.stdout.isatty():
        return
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8")
        except Exception:
            pass


def main(argv: Optional[Sequence[str]] = None) -> int:
    _configure_stdout()
    parser = argparse.ArgumentParser(description="生成装饰地形高度图")
    parser.add_argument("level", help="level.json 路径")
    parser.add_argument("--out-dir", help="输出目录，默认 <level 同级>/terrain")
    parser.add_argument("--ppm", type=float, default=1.0, help="每米像素数（默认 1.0）")
    parser.add_argument("--blur-scale", type=float, default=1.0, help="边缘过渡强度系数（默认 1.0）")
    parser.add_argument("--json", action="store_true", help="同时打印元数据 JSON")
    args = parser.parse_args(argv)

    level_path = Path(args.level)
    if not level_path.exists():
        print(f"找不到文件：{level_path}", file=sys.stderr)
        return 2
    try:
        doc = vl.load_level(level_path)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"读取失败：{exc}", file=sys.stderr)
        return 2

    meta = build_heightmap(doc, max(0.1, args.ppm), max(0.1, args.blur_scale))
    if meta is None:
        print("level.json 里没有带 polygon 的 terrain.regions，跳过高度图生成。")
        return 0

    out_dir = Path(args.out_dir) if args.out_dir else level_path.parent / "terrain"
    out_dir.mkdir(parents=True, exist_ok=True)
    png_name = "heightmap.png"
    write_png_gray16(out_dir / png_name, meta["width"], meta["height"], meta["rows"])

    payload = {k: v for k, v in meta.items() if k != "rows"}
    (out_dir / "terrain.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (out_dir / "导入说明.md").write_text(render_import_md(meta, png_name) + "\n", encoding="utf-8")

    print(f"已生成：{out_dir / png_name}")
    print(f"  尺寸 {meta['width']}×{meta['height']}，覆盖 {meta['sizeMeters'][0]}×{meta['sizeMeters'][1]} m，"
          f"最高 {meta['maxHeightMeters']} m")
    print(f"  说明：{out_dir / '导入说明.md'}")
    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
