#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""level-whitebox：把标尺规格里的地面文字渲染成中文 PNG（贴图文字模式用）。

为什么需要它：UE 5.9 的 TextRender 仍要「离线缓存」的 UFont；把别的工程（如 5.7）的
离线字体拷过来，ASCII 正常但中文会错位。可靠做法是用系统里的中文 TTF 在本地渲成 PNG，
再由 `gen_ruler_level.py`（`rulerTextMode: "texture"`）导入贴到地面平面上。

用法：
    python scripts/render_ruler_labels.py --spec <工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json \\
        --out-dir <工程>/BuildWhiteboxTool/标尺/text [--font C:/Windows/Fonts/simhei.ttf] [--px 128]

产物：
    <out-dir>/<labelId>.png        每站一张（白字透明底）
    <out-dir>/manifest.json        每张的像素尺寸与落点（gen_ruler_level 读它）

依赖：Pillow（pip install pillow）。退出码 0 = 成功，2 = 读文件/字体失败。
"""

from __future__ import annotations

import argparse
import json
import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:  # pragma: no cover
    print("需要 Pillow：pip install pillow", file=sys.stderr)
    raise SystemExit(2)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="把标尺地面文字渲染成中文 PNG")
    parser.add_argument("--spec", required=True, help="标尺_Ruler.json")
    parser.add_argument("--out-dir", required=True, help="输出目录（gen 读取同目录 manifest.json）")
    parser.add_argument("--font", default=r"C:/Windows/Fonts/simhei.ttf", help="中文 TTF/OTF")
    parser.add_argument("--px", type=int, default=128, help="字号（像素），默认 128")
    parser.add_argument("--line-gap", type=int, default=10, help="行距（像素）")
    parser.add_argument("--padding", type=int, default=12, help="边距（像素）")
    args = parser.parse_args(argv)

    try:
        with open(args.spec, "r", encoding="utf-8-sig") as handle:
            spec = json.load(handle)
        font = ImageFont.truetype(args.font, args.px)
    except (OSError, ValueError) as exc:
        print("读规格/字体失败：%s" % exc, file=sys.stderr)
        return 2
    os.makedirs(args.out_dir, exist_ok=True)
    measure = ImageDraw.Draw(Image.new("RGBA", (8, 8)))
    line_h = args.px + args.line_gap
    manifest = []

    for label in spec.get("labels") or []:
        lines = [line for line in str(label.get("text", "")).split("\n") if line]
        if not lines:
            continue
        widths = [measure.textbbox((0, 0), line, font=font)[2] for line in lines]
        width = max(widths) + args.padding * 2
        height = len(lines) * line_h + args.padding * 2
        image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        for index, line in enumerate(lines):
            draw.text((args.padding, args.padding + index * line_h), line, font=font,
                      fill=(255, 255, 255, 255))
        path = os.path.join(args.out_dir, "%s.png" % label.get("id"))
        image.save(path)
        manifest.append({
            "id": label.get("id"),
            "path": path.replace("\\", "/"),
            "w": width,
            "h": height,
            "x": label.get("x"),
            "y": label.get("y"),
            "z": label.get("z"),
        })

    with open(os.path.join(args.out_dir, "manifest.json"), "w", encoding="utf-8") as handle:
        json.dump({"px": args.px, "font": args.font, "manifest": manifest}, handle,
                  ensure_ascii=False, indent=1)
    print("已渲染 %d 张地面文字 → %s" % (len(manifest), args.out_dir))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
