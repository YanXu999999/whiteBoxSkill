# -*- coding: utf-8 -*-
"""气泡图概念图：生成 16:9 中性灰占位图（本机 PIL，不联网）。

用法（工作台主进程只调这一种）：
    python scripts/concept_images.py placeholder --out <png 路径> --title <气泡名>

产出一张 1600×900 的占位图：中性灰底 + 气泡名 +「概念图待出图」。
以后真图换进来时直接拷新文件，不覆盖这张；所以流程备份恢复旧图仍找得回来。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

DEFAULT_W = 1600
DEFAULT_H = 900
BG = (52, 57, 66)          # 中性灰
FG = (226, 231, 238)
FG_DIM = (165, 174, 186)
LINE = (104, 114, 128)
FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
]


def _font(size: int, bold: bool = False):
    candidates = ([r"C:\Windows\Fonts\msyhbd.ttc"] if bold else []) + FONT_CANDIDATES
    for candidate in candidates:
        try:
            if candidate and os.path.exists(candidate):
                return ImageFont.truetype(candidate, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size)
    except TypeError:
        return ImageFont.load_default()


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, max_width: int):
    """按宽度逐字折行（中文没有空格，按字符量宽）。"""
    lines = []
    cur = ""
    for ch in str(text):
        if ch in "\r\n":
            if cur:
                lines.append(cur)
            cur = ""
            continue
        test = cur + ch
        if cur and draw.textlength(test, font=font) > max_width:
            lines.append(cur)
            cur = ch
        else:
            cur = test
    if cur:
        lines.append(cur)
    return lines


def draw_placeholder(out: Path, title: str, width: int = DEFAULT_W, height: int = DEFAULT_H) -> dict:
    """画并写出一张占位图，返回 {path,width,height}。"""
    width = max(320, int(width or DEFAULT_W))
    height = max(180, int(height or DEFAULT_H))
    title = str(title or "").strip() or "未命名气泡"
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)

    # 细边框 + 四角折线，明确是「占位」不是成品图
    pad = max(18, int(min(width, height) * 0.045))
    draw.rectangle([pad, pad, width - pad - 1, height - pad - 1], outline=LINE, width=max(2, width // 500))
    corner = max(24, int(min(width, height) * 0.055))
    ink = max(4, width // 320)
    for cx, cy, dx, dy in (
        (pad, pad, 1, 1), (width - pad - 1, pad, -1, 1),
        (pad, height - pad - 1, 1, -1), (width - pad - 1, height - pad - 1, -1, -1),
    ):
        draw.line([(cx, cy), (cx + dx * corner, cy)], fill=FG_DIM, width=ink)
        draw.line([(cx, cy), (cx, cy + dy * corner)], fill=FG_DIM, width=ink)

    small = _font(max(18, width // 46))
    draw.text((pad + max(22, width // 40), pad + max(18, height // 30)), "概念图占位", font=small, fill=FG_DIM)

    title_size = max(36, min(112, int(height * 0.11)))
    title_font = _font(title_size, bold=True)
    title_lines = _wrap(draw, title, title_font, int(width * 0.78))[:4] or ["未命名气泡"]
    line_h = int(title_size * 1.28)
    sub_font = _font(max(28, int(title_size * 0.42)))
    total_h = len(title_lines) * line_h + int(title_size * 0.75)
    y = (height - total_h) // 2
    for line in title_lines:
        tw = draw.textlength(line, font=title_font)
        draw.text(((width - tw) / 2, y), line, font=title_font, fill=FG)
        y += line_h
    sub = "概念图待出图"
    sw = draw.textlength(sub, font=sub_font)
    draw.text(((width - sw) / 2, y + int(title_size * 0.16)), sub, font=sub_font, fill=FG_DIM)

    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    img.save(tmp, format="PNG")
    os.replace(tmp, out)
    return {"ok": True, "path": str(out), "width": width, "height": height}


def main(argv=None):
    parser = argparse.ArgumentParser(description="关卡白盒：概念图占位图")
    sub = parser.add_subparsers(dest="cmd")
    p = sub.add_parser("placeholder", help="写一张 16:9 中性灰占位图")
    p.add_argument("--out", required=True, help="PNG 输出路径")
    p.add_argument("--title", default="", help="气泡名")
    p.add_argument("--width", type=int, default=DEFAULT_W)
    p.add_argument("--height", type=int, default=DEFAULT_H)
    args = parser.parse_args(argv)
    if args.cmd != "placeholder":
        parser.print_help()
        return 2
    try:
        result = draw_placeholder(Path(args.out), args.title, args.width, args.height)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
