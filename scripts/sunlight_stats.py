#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""标尺关自然光验收：宿主侧亮度统计与报告（纯 Python + Pillow，不进 UE）。

口径（references/自然光流程.md §5、data-model.md §3.22）：
- 读 6 张 UE 独立游戏进程截图：`BuildWhiteboxTool/标尺/sunlight-shots/{day,night}-{outdoor,r09,crouch}.png`；
- 亮度：8-bit sRGB 按 IEC 61966-2-1 分段转线性，再取 Rec.709 相对亮度
  `Y = 0.2126 R + 0.7152 G + 0.0722 B`（线性通道，取值 0–1）；
- 分位数：排序后线性插值（p=0 即最暗像素，p=50 为中位数）；
- 候选档位（默认 0.02 / 0.04 / 0.06 / 0.08 / 0.10）只用于看分布，**不是验收阈值**；
- 验收阈值只从命令行 `--threshold`（死黑亮度 L < 阈值）传入；`--max-black-ratio`
  可选（像素占比，0–1，未传按 0 = 不允许死黑像素）。不传 `--threshold` 时只出分布、
  不判红、不判通过；
- 硬自检：任一张图的最暗 1% 分位（q1）<= 0 时，判定天光未进画面（阴影仍纯黑），
  直接退出 4，不写统计报告。
- 报告写 `BuildWhiteboxTool/标尺/自然光验收报告.md` + 同名 `.json`；
  `自然光.json` 只由验收通过后另行写入，本脚本不碰它。

退出码：0 = 报告已写出（阈值未定时不判通过）；1 = 读图 / 写文件出错；
2 = 参数错误；4 = 纯黑硬自检未过（未写报告）。
"""
from __future__ import annotations

import argparse
import bisect
import json
import math
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

SCHEMA = "level-whitebox/sunlight-report/1"
SHOTS_REL = "BuildWhiteboxTool/标尺/sunlight-shots"
REPORT_MD_REL = "BuildWhiteboxTool/标尺/自然光验收报告.md"
REPORT_JSON_REL = "BuildWhiteboxTool/标尺/自然光验收报告.json"

PRESETS: Tuple[Tuple[str, str], ...] = (("day", "白天"), ("night", "夜晚"))
POINTS: Tuple[Tuple[str, str], ...] = (
    ("outdoor", "户外展台"),
    ("r09", "R09 室内天花板"),
    ("crouch", "蹲伏矮门"),
)
QUANTILE_POINTS: Tuple[int, ...] = (1, 5, 10, 25, 50)
# 候选档位：只用于看分布，供用户拍板；本批不把它当验收阈值。
DEFAULT_CANDIDATES: Tuple[float, ...] = (0.02, 0.04, 0.06, 0.08, 0.10)
PENDING_TEXT = "阈值未定（待拍板）"
SOURCE_TEXT = (
    "UE 独立游戏进程渲染（UnrealEditor-Cmd.exe -game -RenderOffScreen，"
    "世界上下文 HighResShot），玩家实际画面；不是工作台预览"
)
THRESHOLD_PENDING_MARK = "阈值未定（待拍板）"


class PureBlackError(RuntimeError):
    """图片最暗 1% 分位为 0：天光没有进画面（阴影仍纯黑），必须停下。"""

    def __init__(self, offenders: Sequence[Dict[str, Any]]):
        self.offenders = list(offenders)
        detail = "、".join("%s（q1=%.6f，最暗=%.6f）" % (
            item.get("id", "?"), item.get("p1", 0.0), item.get("min", 0.0)) for item in self.offenders)
        super().__init__("纯黑硬自检未过：%s；天光未进画面，停止统计与出报告。" % detail)


def srgb_channel_to_linear(value: float) -> float:
    """单个 0–255 sRGB 通道 -> 线性 0–1（IEC 61966-2-1 分段）。"""
    c = float(value) / 255.0
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


SRGB_LUT: Tuple[float, ...] = tuple(srgb_channel_to_linear(i) for i in range(256))


def relative_luminance(rgb: Sequence[int]) -> float:
    """8-bit RGB -> Rec.709 相对亮度（线性通道加权）。"""
    if len(rgb) != 3:
        raise ValueError("rgb 必须是 3 个通道")
    r, g, b = rgb
    return 0.2126 * SRGB_LUT[int(r)] + 0.7152 * SRGB_LUT[int(g)] + 0.0722 * SRGB_LUT[int(b)]


def percentile(sorted_values: Sequence[float], p: float) -> float:
    """已排序序列的线性插值分位数（p 0–100；p=0 返回最暗值）。"""
    if not sorted_values:
        raise ValueError("空序列没有分位数")
    if p <= 0:
        return float(sorted_values[0])
    if p >= 100:
        return float(sorted_values[-1])
    pos = (len(sorted_values) - 1) * float(p) / 100.0
    low = int(math.floor(pos))
    high = int(math.ceil(pos))
    if low == high:
        return float(sorted_values[low])
    frac = pos - low
    return float(sorted_values[low]) + (float(sorted_values[high]) - float(sorted_values[low])) * frac


def ratio_below(sorted_values: Sequence[float], threshold: float) -> float:
    """有序序列中 < threshold 的比例（0–1）。"""
    if not sorted_values:
        raise ValueError("空序列没有占比")
    return bisect.bisect_left(sorted_values, float(threshold)) / float(len(sorted_values))


def normalize_candidates(candidates: Optional[Iterable[float]] = None) -> List[float]:
    raw = DEFAULT_CANDIDATES if candidates is None else candidates
    out: List[float] = []
    for value in raw:
        number = float(value)
        if not math.isfinite(number) or number < 0:
            raise ValueError("候选档位必须是 >= 0 的有限数：%r" % (value,))
        out.append(number)
    if not out:
        raise ValueError("候选档位不能为空")
    return sorted(set(out))


def summarize_values(values: Sequence[float], candidates: Optional[Iterable[float]] = None,
                     extra_threshold: Optional[float] = None) -> Dict[str, Any]:
    """对一组亮度值出最暗 / 分位 / 候选档位占比；可选额外给一个阈值算占比。"""
    if not values:
        raise ValueError("没有像素亮度")
    ordered = sorted(float(v) for v in values)
    levels = normalize_candidates(candidates)
    quantiles = {"min": ordered[0]}
    for point in QUANTILE_POINTS:
        quantiles["p%d" % point] = percentile(ordered, point)
    candidate_ratios = [{"threshold": level, "ratio": ratio_below(ordered, level)} for level in levels]
    result: Dict[str, Any] = {
        "luminance": quantiles,
        "candidateDeadRatios": candidate_ratios,
    }
    if extra_threshold is not None:
        result["thresholdDeadRatio"] = ratio_below(ordered, float(extra_threshold))
    return result


def analyze_rgb_bytes(data: bytes, candidates: Optional[Iterable[float]] = None,
                      extra_threshold: Optional[float] = None) -> Dict[str, Any]:
    """纯逻辑：RGB 字节流（每像素 3 字节）-> 亮度分布 + 纯黑占比。"""
    if len(data) % 3 != 0:
        raise ValueError("RGB 字节数不是 3 的倍数")
    count = len(data) // 3
    if count <= 0:
        raise ValueError("图像没有像素")
    lut = SRGB_LUT
    lums: List[float] = []
    pure_black = 0
    for offset in range(0, len(data), 3):
        r = data[offset]
        g = data[offset + 1]
        b = data[offset + 2]
        if r == 0 and g == 0 and b == 0:
            pure_black += 1
        lums.append(0.2126 * lut[r] + 0.7152 * lut[g] + 0.0722 * lut[b])
    summary = summarize_values(lums, candidates, extra_threshold)
    summary["pixels"] = count
    summary["pureBlackPixels"] = pure_black
    summary["pureBlackRatio"] = pure_black / float(count)
    summary["_luminances"] = lums  # 内部用（给可选阈值算占比 / 测试），写报告前去掉
    return summary


def _drop_private(summary: Dict[str, Any]) -> Dict[str, Any]:
    return {key: value for key, value in summary.items() if not key.startswith("_")}


def analyze_image(path: str | Path, candidates: Optional[Iterable[float]] = None,
                  extra_threshold: Optional[float] = None) -> Dict[str, Any]:
    """读 PNG（Pillow，转 RGB）-> 亮度分布 + 纯黑占比。"""
    try:
        from PIL import Image
    except ImportError as exc:  # pragma: no cover - 依赖缺失时给白话
        raise RuntimeError("没装 Pillow，读不了截图：pip install pillow") from exc
    with Image.open(str(path)) as image:
        rgb = image.convert("RGB")
        width, height = rgb.size
        data = rgb.tobytes()
    summary = analyze_rgb_bytes(data, candidates, extra_threshold)
    summary = _drop_private(summary)
    summary["width"] = int(width)
    summary["height"] = int(height)
    return summary


def shot_path(shots_dir: str | Path, preset: str, point: str) -> Path:
    return Path(shots_dir) / ("%s-%s.png" % (preset, point))


def _rel_image(path: Path, project_dir: Path) -> str:
    try:
        return path.resolve().relative_to(project_dir.resolve()).as_posix()
    except ValueError:
        return path.resolve().as_posix()


def load_cells(shots_dir: str | Path, *, project_dir: Optional[str | Path] = None,
               candidates: Optional[Iterable[float]] = None,
               threshold: Optional[float] = None) -> List[Dict[str, Any]]:
    """读 6 格截图，返回按 {day,night} × {outdoor,r09,crouch} 排列的统计。缺图抛 FileNotFoundError。"""
    shots = Path(shots_dir)
    project = Path(project_dir) if project_dir else shots.parents[2] if len(shots.parents) > 2 else shots
    levels = normalize_candidates(candidates)
    cells: List[Dict[str, Any]] = []
    missing: List[str] = []
    for preset, preset_label in PRESETS:
        for point, point_label in POINTS:
            path = shot_path(shots, preset, point)
            if not path.is_file():
                missing.append(str(path))
                continue
            stats = analyze_image(path, levels, threshold)
            cell = {
                "id": "%s-%s" % (preset, point),
                "preset": preset,
                "presetLabel": preset_label,
                "point": point,
                "pointLabel": point_label,
                "image": _rel_image(path, project),
                "width": stats["width"],
                "height": stats["height"],
                "pixels": stats["pixels"],
                "luminance": stats["luminance"],
                "candidateDeadRatios": stats["candidateDeadRatios"],
                "pureBlackPixels": stats["pureBlackPixels"],
                "pureBlackRatio": stats["pureBlackRatio"],
            }
            if threshold is not None:
                cell["thresholdDeadRatio"] = stats["thresholdDeadRatio"]
            cells.append(cell)
    if missing:
        raise FileNotFoundError("缺少这些截图：%s" % "、".join(missing))
    return cells


def check_light_entered(cells: Sequence[Dict[str, Any]]) -> None:
    """硬自检：q1（最暗 1% 分位）必须 > 0；否则说明阴影仍纯黑，停下。"""
    offenders = []
    for cell in cells:
        lum = cell.get("luminance") or {}
        p1 = float(lum.get("p1", 0.0))
        if p1 <= 0.0:
            offenders.append({
                "id": cell.get("id", "?"),
                "p1": p1,
                "min": float(lum.get("min", 0.0)),
            })
    if offenders:
        raise PureBlackError(offenders)


def evaluate_cells(cells: Sequence[Dict[str, Any]], threshold: Optional[float],
                   max_black_ratio: Optional[float] = None) -> Dict[str, Any]:
    """填每格判定与总判定。threshold 未传 -> pending（不判红、不判通过）。"""
    if threshold is None:
        for cell in cells:
            cell["verdict"] = "pending"
            cell["verdictText"] = PENDING_TEXT
            cell.pop("thresholdDeadRatio", None)
        return {
            "status": "pending",
            "statusText": PENDING_TEXT,
            "threshold": None,
            "maxDeadRatio": None,
            "passed": None,
        }
    t = float(threshold)
    if not math.isfinite(t) or t < 0:
        raise ValueError("死黑亮度阈值必须是 >= 0 的有限数")
    allowed = 0.0 if max_black_ratio is None else float(max_black_ratio)
    if not math.isfinite(allowed) or allowed < 0 or allowed > 1:
        raise ValueError("允许死黑像素占比必须在 0–1")
    all_pass = True
    for cell in cells:
        ratio = float(cell.get("thresholdDeadRatio", 0.0))
        passed = ratio <= allowed + 1e-12
        cell["verdict"] = "pass" if passed else "fail"
        cell["verdictText"] = "通过" if passed else "不通过"
        all_pass = all_pass and passed
    return {
        "status": "pass" if all_pass else "fail",
        "statusText": "通过" if all_pass else "不通过",
        "threshold": t,
        "maxDeadRatio": allowed,
        "passed": all_pass,
    }


def _read_capture_meta(shots_dir: Path) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for preset, _label in PRESETS:
        path = shots_dir / ("capture-%s.json" % preset)
        if path.is_file():
            try:
                out[preset] = json.loads(path.read_text(encoding="utf-8-sig"))
            except (OSError, ValueError):
                pass
    return out


def build_report(cells: Sequence[Dict[str, Any]], *, project_dir: str | Path,
                 shots_dir: str | Path, threshold: Optional[float] = None,
                 max_black_ratio: Optional[float] = None,
                 candidates: Optional[Iterable[float]] = None,
                 generated_at: Optional[str] = None) -> Dict[str, Any]:
    """拼报告 JSON 对象（不含写文件）。会就地填好 cells 的 verdict。"""
    project = Path(project_dir)
    shots = Path(shots_dir)
    levels = normalize_candidates(candidates)
    verdict = evaluate_cells(cells, threshold, max_black_ratio)
    now = generated_at or datetime.now().astimezone().isoformat(timespec="seconds")
    report = {
        "schema": SCHEMA,
        "generatedAt": now,
        "source": SOURCE_TEXT,
        "reportType": "标尺关自然光验收（分布与候选档位；阈值未定时不判定）",
        "levelPath": "/Game/Whitebox/标尺",
        "projectDir": project.as_posix(),
        "shotsDir": _rel_image(shots, project),
        "luminanceMethod": "sRGB(8bit) -> linear (IEC 61966-2-1) -> Rec.709 Y=0.2126R+0.7152G+0.0722B",
        "candidateThresholds": levels,
        "candidateNote": "候选档位只用于看分布，不是验收阈值；验收阈值由用户拍板。",
        "status": verdict["status"],
        "statusText": verdict["statusText"],
        "threshold": {
            "specified": verdict["threshold"] is not None,
            "deadBlackLuminance": verdict["threshold"],
            "maxDeadRatio": verdict["maxDeadRatio"],
            "text": verdict["statusText"] if verdict["threshold"] is not None else THRESHOLD_PENDING_MARK,
        },
        "captures": _read_capture_meta(shots),
        "cells": list(cells),
    }
    return report


def _fmt_float(value: Optional[float], digits: int = 6) -> str:
    if value is None:
        return "—"
    return ("%." + str(digits) + "f") % float(value)


def _fmt_percent(ratio: Optional[float], digits: int = 3) -> str:
    if ratio is None:
        return "—"
    return ("%." + str(digits) + "f%%") % (float(ratio) * 100.0)


def _fmt_level(value: float) -> str:
    text = "%.4f" % float(value)
    whole, frac = text.split(".")
    while len(frac) > 2 and frac.endswith("0"):
        frac = frac[:-1]
    return whole + "." + frac


def md_lines(report: Dict[str, Any]) -> List[str]:
    """报告 Markdown 行列表（末尾不带换行；写文件时统一补）。"""
    threshold = report.get("threshold") or {}
    status = report.get("status")
    if status == "pending":
        result_line = THRESHOLD_PENDING_MARK
    elif status == "pass":
        result_line = "通过（按已传阈值判定）"
    else:
        result_line = "**不通过**（按已传阈值判定）"
    lines = [
        "# 标尺关自然光验收报告",
        "",
        "- 结果：%s" % result_line,
        "- 截图来源：%s" % SOURCE_TEXT,
        "- 关卡：`%s`" % report.get("levelPath", ""),
        "- 截图目录：`%s/`（6 张 PNG，相对工程根）" % report.get("shotsDir", ""),
        "- 亮度口径：%s；分位数线性插值（p0 = 最暗像素，p50 = 中位数）。" % report.get("luminanceMethod", ""),
    ]
    if threshold.get("specified"):
        lines.append("- 验收阈值：死黑亮度 L < %s（线性 Rec.709 相对亮度）；允许死黑像素占比 ≤ %s。" % (
            _fmt_float(threshold.get("deadBlackLuminance"), 4),
            _fmt_percent(threshold.get("maxDeadRatio"), 2)))
    else:
        lines.append("- 验收阈值：**%s**（本次只出分布与候选档位，不判红、不判通过）。" % THRESHOLD_PENDING_MARK)
    lines += [
        "- 截图：UE 独立游戏进程渲染（玩家实际画面），不是工作台预览；判据只认 UE 截图。",
        "",
        "## 6 格亮度分布",
        "",
        "| 格 | 截图（相对工程根） | 最暗像素 | 1% 分位 | 5% 分位 | 10% 分位 | 25% 分位 | 50% 分位 | 纯黑像素 (0,0,0) | 判定 |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for cell in report.get("cells") or []:
        lum = cell.get("luminance") or {}
        label = "%s · %s" % (cell.get("presetLabel", ""), cell.get("pointLabel", ""))
        lines.append("| %s | `%s` | %s | %s | %s | %s | %s | %s | %s | %s |" % (
            label,
            cell.get("image", ""),
            _fmt_float(lum.get("min")),
            _fmt_float(lum.get("p1")),
            _fmt_float(lum.get("p5")),
            _fmt_float(lum.get("p10")),
            _fmt_float(lum.get("p25")),
            _fmt_float(lum.get("p50")),
            _fmt_percent(cell.get("pureBlackRatio")),
            cell.get("verdictText") or PENDING_TEXT,
        ))
    levels = report.get("candidateThresholds") or []
    lines += [
        "",
        "## 候选档位下的死黑像素占比（仅看分布，不是验收阈值）",
        "",
        "> 下表是「线性 Rec.709 相对亮度 L < 档位」的像素占比，供拍板死黑阈值用；**本批没有把这些档位当验收阈值**。",
        "",
        "| 格 | 截图 | " + " | ".join("L < %s" % _fmt_level(level) for level in levels) + " |",
        "|---|---|" + "|".join(["---:"] * len(levels)) + "|",
    ]
    for cell in report.get("cells") or []:
        label = "%s · %s" % (cell.get("presetLabel", ""), cell.get("pointLabel", ""))
        ratios = cell.get("candidateDeadRatios") or []
        by_level = {round(float(item.get("threshold", 0.0)), 8): item.get("ratio") for item in ratios}
        cells_text = []
        for level in levels:
            ratio = by_level.get(round(float(level), 8))
            cells_text.append(_fmt_percent(ratio))
        lines.append("| %s | `%s` | %s |" % (label, cell.get("image", ""), " | ".join(cells_text)))
    lines += [
        "",
        "## 说明",
        "",
        "- **截图来自游戏进程渲染的实际画面，不是工作台预览**（工作台预览不参与验收）。",
        "- 阈值未定时（本报告默认）：只出分布与候选档位，**不判红、不判通过**。",
        "- 传入 `--threshold` 后才按「死黑亮度 L < 阈值 的像素占比 ≤ 允许占比（默认 0%）」逐格判定。",
        "- 硬自检：任一张图的最暗 1% 分位（q1）<= 0 视为天光未进画面，统计脚本会直接失败、不写本报告。",
        "- 本报告不写 `BuildWhiteboxTool/标尺/自然光.json`；只有验收通过后由标尺流程另行写入。",
    ]
    return lines


def write_report(report: Dict[str, Any], md_path: str | Path, json_path: str | Path) -> Tuple[Path, Path]:
    md = Path(md_path)
    js = Path(json_path)
    md.parent.mkdir(parents=True, exist_ok=True)
    js.parent.mkdir(parents=True, exist_ok=True)
    js.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    md.write_text("\n".join(md_lines(report)) + "\n", encoding="utf-8")
    return md, js


def parse_candidates(text: str) -> List[float]:
    parts = [part.strip() for part in str(text or "").replace(";", ",").split(",") if part.strip()]
    if not parts:
        return list(DEFAULT_CANDIDATES)
    return normalize_candidates(float(part) for part in parts)


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="标尺关自然光验收：宿主侧亮度统计与报告（纯 Python + Pillow）")
    ap.add_argument("--project-dir", required=True, help="UE 工程目录（报告与截图默认在它下面）")
    ap.add_argument("--shots-dir", default="", help="截图目录；默认 <工程>/%s" % SHOTS_REL)
    ap.add_argument("--out-md", default="", help="报告 Markdown 路径；默认 <工程>/%s" % REPORT_MD_REL)
    ap.add_argument("--out-json", default="", help="报告 JSON 路径；默认 <工程>/%s" % REPORT_JSON_REL)
    ap.add_argument("--threshold", type=float, default=None,
                    help="验收用死黑亮度阈值（L < 此值的像素算死黑）；不传 = 只出分布、不判定")
    ap.add_argument("--max-black-ratio", type=float, default=None,
                    help="允许的死黑像素占比（0–1，0.01 = 1%%；传 --threshold 后未传则按 0）")
    ap.add_argument("--candidate-thresholds", default="", help="候选档位，逗号分隔；默认 0.02,0.04,0.06,0.08,0.10")
    ap.add_argument("--quiet", action="store_true")
    return ap.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    try:
        args = parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 2
    project = Path(args.project_dir).expanduser().resolve()
    if not project.is_dir():
        print("失败：工程目录不存在：%s" % project, file=sys.stderr)
        return 2
    shots = Path(args.shots_dir).expanduser().resolve() if args.shots_dir else project / SHOTS_REL
    md_path = Path(args.out_md).expanduser().resolve() if args.out_md else project / REPORT_MD_REL
    json_path = Path(args.out_json).expanduser().resolve() if args.out_json else project / REPORT_JSON_REL
    try:
        candidates = parse_candidates(args.candidate_thresholds)
    except ValueError as exc:
        print("失败：候选档位非法：%s" % exc, file=sys.stderr)
        return 2
    if args.threshold is not None and (not math.isfinite(args.threshold) or args.threshold < 0):
        print("失败：--threshold 必须是 >= 0 的有限数", file=sys.stderr)
        return 2
    if args.max_black_ratio is not None and (not math.isfinite(args.max_black_ratio)
                                             or args.max_black_ratio < 0 or args.max_black_ratio > 1):
        print("失败：--max-black-ratio 必须在 0–1", file=sys.stderr)
        return 2
    try:
        cells = load_cells(shots, project_dir=project, candidates=candidates, threshold=args.threshold)
        check_light_entered(cells)
        report = build_report(cells, project_dir=project, shots_dir=shots, threshold=args.threshold,
                              max_black_ratio=args.max_black_ratio, candidates=candidates)
        write_report(report, md_path, json_path)
    except PureBlackError as exc:
        print("失败：%s" % exc, file=sys.stderr)
        if not args.quiet:
            for cell in cells:
                lum = cell.get("luminance") or {}
                print("  %s  min=%s  q1=%s  q5=%s  pureBlack=%s" % (
                    cell.get("id"), _fmt_float(lum.get("min")), _fmt_float(lum.get("p1")),
                    _fmt_float(lum.get("p5")), _fmt_percent(cell.get("pureBlackRatio"))), file=sys.stderr)
        return 4
    except FileNotFoundError as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return 1
    except (OSError, ValueError, RuntimeError) as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return 1
    if not args.quiet:
        print("自然光验收报告：%s" % md_path)
        print("自然光验收报告 JSON：%s" % json_path)
        print("阈值：%s" % (("L < %g，允许占比 <= %g%%" % (
            report["threshold"]["deadBlackLuminance"], report["threshold"]["maxDeadRatio"] * 100.0))
            if report["threshold"]["specified"] else THRESHOLD_PENDING_MARK))
        for cell in report["cells"]:
            lum = cell["luminance"]
            print("  %-14s min=%.6f p1=%.6f p5=%.6f p10=%.6f p25=%.6f p50=%.6f pureBlack=%.3f%% verdict=%s" % (
                cell["id"], lum["min"], lum["p1"], lum["p5"], lum["p10"], lum["p25"], lum["p50"],
                cell["pureBlackRatio"] * 100.0, cell["verdictText"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
