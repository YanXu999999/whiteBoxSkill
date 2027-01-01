#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把内容类的地面文字渲成 PNG + manifest.json（TASK-055 §6.1）。

为什么需要它：TextRender 走的是离线缓存的 UFont（`config.rulerFont` = /Game/Font/MSYHBD_Font），
UE 5.9 上汉字字形映射不可靠 —— 实测「掉落物」渲成「掉吽物」、「→」渲成「湯」、
「可以阻挡」渲成「可以但塌」。可靠做法是用系统中文 TTF 在**宿主**渲成 PNG，
再由生成器（`blockoutTextMode: "texture"`）导入贴到地面平面上。

与 `render_ruler_labels.py` 的关系：那支是标尺关专用（读标尺规格、白字）。
本支读的是构建包 + level.json，按**同一个折行口径**（`blockout_text.text_tokens` /
`wrap_tokens`）折行，输出深色字透明底；产物多一份 manifest 字段（px / cm 尺寸 / 文案）。
折行算法没有第二套：两边都走 `scripts/blockout_text.py`。

用法：
    python scripts/render_mech_text.py --package <D01_构建包.json> --level <D01_Level.json> \\
        --out-dir <工程>/BuildWhiteboxTool/文字

产物：
    <out-dir>/<label>.png          每条文字一张（深色字、透明底、RGBA）
    <out-dir>/manifest.json        每条文字的文案 / 折行 / 像素尺寸 / 世界尺寸
    <out-dir>/glyphs.json          逐字缺字自检证据（无 .notdef 才算过）

退出码：0 成功；2 读文件 / 字体失败；3 有字在字体里没有字形；4 单字高低于 20 cm。
依赖：Pillow（宿主已装，**本轮不 pip install**）。
"""

from __future__ import annotations

import argparse
import json
import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:  # pragma: no cover
    print("需要 Pillow（宿主 Python 自带环境里应有；本轮不安装）", file=sys.stderr)
    raise SystemExit(2)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import blockout_text as btext  # noqa: E402
import level_source  # noqa: E402  与生成器同一个 label 模板
import mechanism_spawn as mspawn  # noqa: E402  与生成器同一个占位分拣

DEFAULT_FONT = "C:/Windows/Fonts/simhei.ttf"
# 字号阶梯：130 px ≈ 每字 52 cm（对齐现状）。后面几档是给「进深只有 ~90 cm 的装置行」用的，
# 实测 D01 的 M122/M123/M124 只有 87–110 cm 的进深。最低 60 px 时单字高仍 ≈ 22.7 cm（≥20 cm 下限）。
DEFAULT_PX_LADDER = (130, 112, 96, 84, 72, 60)
# 目标：每字宽约 52 cm（TASK-055 §6.4：对齐现状 world_size=64 的实测 52.45 cm）
DEFAULT_CM_PER_PX = 0.4
DEFAULT_LINE_GAP = 10
DEFAULT_PADDING = 12
DEFAULT_COLOR = (20, 30, 60)
MIN_GLYPH_HEIGHT_CM = 20.0
PROBE_CHAR = "字"      # 用来量字高的代表字
NOTDEF_PROBE = "\uE000"  # 私有区码位：正常中文字体不会给它真字形，拿来当 .notdef 参照


def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def marker_index(level_doc):
    """level.json 的 birdseye.markers → {id: marker}（与生成器同一条取值路径）。"""
    out = {}
    for marker in ((level_doc or {}).get("birdseye") or {}).get("markers") or []:
        if isinstance(marker, dict) and marker.get("id"):
            out.setdefault(str(marker["id"]), marker)
    return out


def collect_texts(package, level_doc, label_template="{area}_{kind}_{id}"):
    """构建包 → 内容类地面文字清单（NPC / 任务 / 演出 / 镜头 / 音频）。

    文案与 label 全部走与生成器**同一套**函数：内容类用 `blockout_text.content_text_of`。
    旧机关占位已被 `split_placeholders` 跳过（reason=device），不产文字；
    这里只读 `split["skip"]` 里的内容类，不另写一份映射。
    """
    items = []
    split = mspawn.split_placeholders((package or {}).get("placeholders") or [])
    markers = marker_index(level_doc)
    seq = {}
    for entry in split["skip"]:
        if entry.get("reason") != "placeholder":
            continue
        item = entry.get("item") or {}
        klass = str(item.get("class") or "")
        if klass not in btext.CONTENT_TEXT_CLASSES:
            continue
        seq[klass] = seq.get(klass, 0) + 1
        label = str(item.get("label") or "") or level_source.placeholder_label(
            label_template, item.get("areaId") or "NA", klass, seq[klass], item.get("id") or "")
        text = btext.content_text_of(item, markers.get(str(item.get("id") or "")))
        text = str(text or "").strip()
        if not text:
            continue
        items.append({"label": label, "text": text, "kind": klass,
                      "areaId": item.get("areaId")})
    return items


def glyph_height_cm(font, px, cm_per_px):
    """代表字的实际字形高（cm）：用字体自报的 bbox 量，不用比例估算。"""
    left, top, right, bottom = font.getbbox(PROBE_CHAR)
    return float(bottom - top) * cm_per_px


def char_width_cm(font, cm_per_px):
    """返回「一行文本 → 世界宽度 cm」的量法：按真实字宽累加（含字间空格）。"""
    pad = 0

    def measure(line):
        return (float(font.getbbox(str(line))[2]) + pad) * cm_per_px
    return measure


def check_glyphs(font, texts):
    """逐字缺字自检：把每个用字渲成掩码，与 .notdef 参照掩码逐字比较。

    返回 (rows, missing)。`rows` 是落盘证据（每字一行），missing 是缺字列表。
    """
    notdef = bytes(font.getmask(NOTDEF_PROBE))
    rows, missing = [], []
    seen = set()
    for text in texts:
        for ch in str(text):
            if ch in seen or ch.strip() == "":
                continue
            seen.add(ch)
            try:
                mask = bytes(font.getmask(ch))
            except Exception as exc:  # 字体内部错误也当「拿不到字形」
                rows.append({"ch": ch, "codepoint": "U+%04X" % ord(ch),
                             "notdef": True, "error": str(exc)})
                missing.append(ch)
                continue
            is_notdef = (mask == notdef)
            rows.append({"ch": ch, "codepoint": "U+%04X" % ord(ch),
                         "notdef": bool(is_notdef), "maskBytes": len(mask)})
            if is_notdef:
                missing.append(ch)
    return rows, missing


def render_item(font, lines, px, line_gap, padding, color, cm_per_px, path):
    """一张 PNG：深色字 + 全透明底（RGBA）。返回 (widthPx, heightPx)。"""
    measure = ImageDraw.Draw(Image.new("RGBA", (8, 8)))
    widths = [measure.textbbox((0, 0), line, font=font)[2] for line in lines]
    width = max(widths) + padding * 2
    line_h = px + line_gap
    height = len(lines) * line_h + padding * 2
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    fill = (int(color[0]), int(color[1]), int(color[2]), 255)
    for index, line in enumerate(lines):
        draw.text((padding, padding + index * line_h), line, font=font, fill=fill)
    image.save(path)
    return width, height


def build(package_path, level_path, out_dir, font_path=DEFAULT_FONT,
          px_ladder=DEFAULT_PX_LADDER, cm_per_px=DEFAULT_CM_PER_PX,
          line_gap=DEFAULT_LINE_GAP, padding=DEFAULT_PADDING, color=DEFAULT_COLOR,
          max_line_cm=500.0, max_lines=4, label_template="{area}_{kind}_{id}",
          max_variants=6, compact_target_cm=88.0):
    """渲全部文字。返回 (manifest, glyph_report, problems)。"""
    package = load_json(package_path)
    level_doc = load_json(level_path) if level_path and os.path.exists(level_path) else {}
    items = collect_texts(package, level_doc, label_template)
    problems = []
    os.makedirs(out_dir, exist_ok=True)

    ladder = sorted({int(v) for v in px_ladder if int(v) > 0}, reverse=True)
    fonts = {}
    for px in ladder:
        fonts[px] = ImageFont.truetype(font_path, px)

    manifest_items = []
    for item in items:
        variants = []
        trail = []
        seen_px = set()
        for px in ladder:
            if len(variants) >= max_variants:
                break
            font = fonts[px]
            gcm = glyph_height_cm(font, px, cm_per_px)
            if gcm < MIN_GLYPH_HEIGHT_CM:
                trail.append({"px": px, "why": "单字高 %.1f cm < %.0f cm"
                                                % (gcm, MIN_GLYPH_HEIGHT_CM)})
                continue
            measure = char_width_cm(font, cm_per_px)
            lines, widest = btext.plan_wrap(item["text"], measure, max_line_cm, max_lines)
            if lines is None:
                trail.append({"px": px, "why": "%d 行内每行压不到 %.0f cm"
                                                % (max_lines, max_line_cm)})
                continue
            name = btext.texture_asset_name(item["label"])
            suffix = "" if not variants else "@p%d" % px
            path = os.path.join(out_dir, name + suffix + ".png")
            width_px, height_px = render_item(font, lines, px, line_gap, padding, color,
                                             cm_per_px, path)
            variants.append({
                "px": px, "lines": lines,
                "w": int(width_px), "h": int(height_px),
                "widthCm": round(width_px * cm_per_px, 2),
                "heightCm": round(height_px * cm_per_px, 2),
                "glyphHeightCm": round(gcm, 2),
                "widestLineCm": round(widest, 2),
                "png": path.replace("\\", "/"),
            })
            seen_px.add(px)
            # 紧凑到「块高 ≤ 目标」且已经有备用档就够了：装置行的可用进深只有 ~90 cm 甚至更小
            # （实测 M122/M123/M124）。至少留 2 档，生成器才有降档的余地。
            if len(variants) >= 2 and height_px * cm_per_px <= compact_target_cm:
                break
        if not variants:
            # 只有「所有字号都放不下」才算问题；中间档失败是缩字号的正常过程，记进 trail 备查
            problems.append({"label": item["label"], "px": None,
                             "why": "所有字号都放不下", "trail": trail})
            continue
        primary = variants[0]
        manifest_items.append({
            "label": item["label"], "kind": item["kind"], "areaId": item.get("areaId"),
            "text": item["text"],
            "lines": primary["lines"], "px": primary["px"],
            "w": primary["w"], "h": primary["h"],
            "widthCm": primary["widthCm"], "heightCm": primary["heightCm"],
            "glyphHeightCm": primary["glyphHeightCm"],
            "widestLineCm": primary["widestLineCm"],
            "png": primary["png"],
            "variants": variants,
            "texture": btext.texture_asset_name(item["label"]),
            "materialInstance": btext.material_instance_name(item["label"]),
        })

    rows, missing = check_glyphs(fonts[ladder[-1]], [item["text"] for item in items])
    manifest = {
        "schema": "mech-text-v1",
        "font": font_path.replace("\\", "/"),
        "cmPerPx": cm_per_px,
        "lineGap": line_gap,
        "padding": padding,
        "pxLadder": ladder,
        "maxLineCm": max_line_cm,
        "maxLines": max_lines,
        "color": list(color),
        "package": str(package_path).replace("\\", "/"),
        "level": str(level_path or "").replace("\\", "/"),
        "count": len(manifest_items),
        "items": manifest_items,
    }
    glyph_report = {
        "font": font_path.replace("\\", "/"),
        "notdefProbe": "U+%04X" % ord(NOTDEF_PROBE),
        "uniqueChars": len(rows),
        "missing": missing,
        "ok": not missing,
        "rows": rows,
    }
    return manifest, glyph_report, problems


def main(argv=None):
    parser = argparse.ArgumentParser(description="地面文字 → PNG + manifest（贴图文字）")
    parser.add_argument("--package", required=True, help="构建包 json（placeholders）")
    parser.add_argument("--level", default="", help="level.json（取 NPC / 任务文案的 attrs）")
    parser.add_argument("--out-dir", required=True, help="输出目录")
    parser.add_argument("--font", default=DEFAULT_FONT, help="中文 TTF/OTF")
    parser.add_argument("--px", default=",".join(str(v) for v in DEFAULT_PX_LADDER),
                        help="字号阶梯（像素，从大到小尝试），逗号分隔")
    parser.add_argument("--cm-per-px", type=float, default=DEFAULT_CM_PER_PX)
    parser.add_argument("--line-gap", type=int, default=DEFAULT_LINE_GAP)
    parser.add_argument("--padding", type=int, default=DEFAULT_PADDING)
    parser.add_argument("--color", default=",".join(str(v) for v in DEFAULT_COLOR),
                        help="字色 RGB，如 20,30,60")
    parser.add_argument("--max-line-cm", type=float, default=500.0)
    parser.add_argument("--max-lines", type=int, default=4)
    parser.add_argument("--label-template", default="{area}_{kind}_{id}")
    args = parser.parse_args(argv)

    try:
        ladder = tuple(int(v) for v in str(args.px).split(",") if str(v).strip())
        color = tuple(int(v) for v in str(args.color).split(","))
    except ValueError as exc:
        print("参数不是整数：%s" % exc, file=sys.stderr)
        return 2
    try:
        manifest, glyphs, problems = build(
            args.package, args.level, args.out_dir, font_path=args.font,
            px_ladder=ladder, cm_per_px=args.cm_per_px, line_gap=args.line_gap,
            padding=args.padding, color=color, max_line_cm=args.max_line_cm,
            max_lines=args.max_lines, label_template=args.label_template)
    except (OSError, ValueError) as exc:
        print("读规格 / 字体失败：%s" % exc, file=sys.stderr)
        return 2

    with open(os.path.join(args.out_dir, "manifest.json"), "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=1)
    with open(os.path.join(args.out_dir, "glyphs.json"), "w", encoding="utf-8") as handle:
        json.dump(glyphs, handle, ensure_ascii=False, indent=1)

    # 说明：每条文字可能有多个字号变体（装置行可用进深只有 ~90 cm），生成器挑第一个放得下的；
    # 资产名仍然只有一套（T_<label> / MI_<label>），变体只体现在 PNG 文件名上。
    print("已渲染 %d 条地面文字 → %s（缺字 %d 个，放不下 %d 条）"
          % (manifest["count"], args.out_dir, len(glyphs["missing"]), len(problems)))
    for row in manifest["items"]:
        print("  %-28s px=%-4d %4dx%-4d px  %6.1fx%6.1f cm  字高 %.1f cm  行=%d"
              % (row["label"], row["px"], row["w"], row["h"], row["widthCm"],
                 row["heightCm"], row["glyphHeightCm"], len(row["lines"])))
    if problems:
        for item in problems:
            print("  放不下：%s（px=%s）%s" % (item["label"], item["px"], item["why"]),
                  file=sys.stderr)
    if glyphs["missing"]:
        print("字体缺字形：%s" % "".join(glyphs["missing"]), file=sys.stderr)
        return 3
    if problems:
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
