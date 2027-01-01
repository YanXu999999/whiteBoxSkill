# -*- coding: utf-8 -*-
"""地面文字的**纯数据层**：文案拼装 + 折行 + 资产命名（TASK-055 §6.1）。

为什么单独成一个模块：本轮把地面文字从 TextRender 换成「PIL 渲 PNG → 贴图 → 地面平面」，
PNG 必须在**宿主 Python**里先渲好（引擎内没有 Pillow），而引擎侧的生成器要保证
「文案 / 折行口径」与渲 PNG 时**完全一致**。所以这两件事收口到这里：
两边都 import 本模块，不复制第二套。

设计边界：**不 import unreal、不读文件**。只做纯函数。
"""

from __future__ import annotations

# 有地面文字的内容类（TASK-052 npc/quest；TASK-053 批 5 保留的演出 / 镜头 / 音频）。
# 与 ue_smoke_check.CONTENT_TEXT_CLASSES / 生成器主循环同一名单。
CONTENT_TEXT_CLASSES = ("npc", "quest", "cutscene", "camera", "audio")

NPC_ROLE_LABEL = {
    "guide": "引导", "narrative": "叙事", "trade": "交易",
    "quest": "任务", "escort": "护送", "ambient": "氛围",
}
QUEST_ROLE_LABEL = {"giver": "发布", "target": "目标", "turnin": "交付"}
AUDIO_TYPE_LABEL = {"ambient": "环境", "event": "事件", "music": "音乐"}

# 文字平面贴图的朝向（TASK-055 §6.5，**引擎截图实测订正**）。
# /Engine/BasicShapes/Plane 在局部 XY 面朝 +Z，局部 +X 是贴图横向；但它的 **V 轴与局部 Y 反向**
# （贴图纵向 → 局部 −Y）。5.9 实测：平面 yaw=−90 时字头朝 −X，从机关 −X 一侧看是**倒置的**
# （见 tasks/snapshots/TASK-055/verify/shots-before-rotfix.json 的截图为证）。
# 正确朝向是 **yaw = +90**：贴图纵向 → 世界 +X（字头朝 +X，玩家从 −X 走近看到的是正字）、
# 贴图横向 → 世界 +Y（读者的右方）。
# 校验口径：UE 是左手系（X 前 / Y 右 / Z 上），玩家站在 −X 朝 +X 看时他的右方就是 +Y。
TEXT_PLANE_YAW_DEG = 90.0

# 扫掠障碍盒的浮点保护（cm）：合并后的盒四边各外扩这么多，等效 60 cm 余量 +1 cm。
# 生成器写 text-layout 只留 2 位小数、探针按实几何复核，卡在 60.0 边界上会翻转，所以留 1 cm。
PIE_BOX_PAD_CM = 1.0


def marker_attrs(marker):
    """标记的 attrs；不是 dict 一律当空表（与生成器同一口径）。"""
    attrs = (marker or {}).get("attrs")
    return attrs if isinstance(attrs, dict) else {}


def meters(cm, default=0.0):
    """cm → 米；非数值返回 default。"""
    try:
        return float(cm) / 100.0
    except (TypeError, ValueError):
        return default


def fmt_num(value):
    """数字 → 短文本：整数不带小数点，其余保留一位。"""
    number = float(value)
    return ("%d" % round(number)) if abs(number - round(number)) < 0.05 else ("%.1f" % number)


def content_text_of(item, marker):
    """内容类占位的地面文字：类别 + 关键数字（短、可读，不放长句）。"""
    klass = str(item.get("class") or "")
    attrs = marker_attrs(marker)
    if klass == "cutscene":
        duration = fmt_num(attrs.get("duration") or 0)
        skippable = "可跳" if attrs.get("skippable") is True else "不可跳"
        return "演出 · %ss · %s" % (duration, skippable)
    if klass == "camera":
        control = {"free": "可控制", "locked": "不可控制"}.get(str(attrs.get("cam_control") or ""), "控制未设置")
        need = str(attrs.get("cam_need") or "").strip()
        return ("镜头 · %s · %s" % (control, need)) if need else ("镜头 · %s" % control)
    if klass == "audio":
        label = AUDIO_TYPE_LABEL.get(str(attrs.get("atype") or ""), "音频")
        radius = meters(attrs.get("radius"))
        where = ("半径 %sm" % fmt_num(radius)) if radius > 0 else "全局"
        return "音频·%s · %s" % (label, where)
    if klass == "npc":
        role = NPC_ROLE_LABEL.get(str(attrs.get("nrole") or ""), "NPC")
        hint = str(attrs.get("hint") or "").strip()
        return ("NPC·%s · %s" % (role, hint)) if hint else ("NPC·%s" % role)
    if klass == "quest":
        role = QUEST_ROLE_LABEL.get(str(attrs.get("qrole") or ""), "任务点")
        qid = str(attrs.get("qid") or "").strip() or "?"
        return "任务 %s · %s" % (qid, role)
    return ""


def text_tokens(text):
    """把「类型名 · 怎么触发 → 预期结果」切成可断行的片段（箭头单独成段，断行时留在行首）。

    与 TASK-049 的折行口径**逐字一致**（原 _text_tokens 原样搬入）：折行只按 ` · ` 与
    ` → ` 分段，不改文案。
    """
    expanded = []
    for chunk in str(text).split(" · "):
        if " → " in chunk:
            head, tail = chunk.split(" → ", 1)
            if head.strip():
                expanded.append(head.strip())
            expanded.append("→ " + tail.strip())
        elif chunk.strip():
            expanded.append(chunk.strip())
    return expanded


def wrap_tokens(tokens, per_line):
    """按 token 贪心折行；单个 token 超过 per_line 也整段保留（不硬切汉字）。"""
    lines, current = [], ""
    for token in tokens:
        if not current:
            current = token
        elif len(current) + 1 + len(token) <= per_line:
            current = current + " " + token
        else:
            lines.append(current)
            current = token
    if current:
        lines.append(current)
    return lines


def plan_wrap(text, width_cm, max_line_cm, max_lines=4):
    """选「最少行数且每行都不超过 max_line_cm」的折行。

    width_cm(line) 是**实测**宽度（贴图模式下由字体真实字宽换算，不用比例估算）。
    返回 (lines, widest_cm)；在 max_lines 行内放不下返回 (None, None)。
    """
    tokens = text_tokens(text)
    if not tokens:
        return None, None
    total = sum(len(token) for token in tokens) + max(0, len(tokens) - 1)
    for line_count in range(1, max_lines + 1):
        per_line = max(1, (total + line_count - 1) // line_count)
        lines = wrap_tokens(tokens, per_line)
        if not lines or len(lines) > max_lines:
            continue
        try:
            widest = max(float(width_cm(line)) for line in lines)
        except (TypeError, ValueError):
            return None, None
        if widest <= max_line_cm:
            return lines, widest
    return None, None


def texture_asset_name(label):
    """贴图资产名：`T_{areaId}_{kind}_{id}`（label 本身就是这个形状，加前缀即可）。"""
    return "T_" + str(label)


def material_instance_name(label):
    """材质实例资产名：`MI_{areaId}_{kind}_{id}`。"""
    return "MI_" + str(label)

def merge_pie_boxes(payload, pad_cm=PIE_BOX_PAD_CM):
    """把 PIE 盒（rest ∪ 各驱动姿态）按「一台机关」合并成极值盒（TASK-055 裁决 A1）。

    为什么要合并：探针的 `textAuditPie` 是把**同一个 label 的 rest ∪ 所有 pose** 取 min/max
    合成一张盒、再判 60 cm 余量。生成器若「逐张盒各判 60 cm」，会放过「落在行程中间」的位置
    —— 每张盒都离得远、但整体扫掠盒盖住了。第 1 轮 M118 那条文字压在 M113 门的行程上就是这么漏的。

    `pad_cm` 是浮点保护：生成器按 2 位小数落盒、探针按实几何复核，卡在 60.0 边界上会翻转，
    所以合并后四边各外扩 1 cm（等效 61 cm 余量，比 60 cm 更严，不构成降级）。
    """
    merged = {}
    raw = [("pie-rest", box) for box in (payload or {}).get("rest") or []]
    poses = (payload or {}).get("pose") or {}
    if isinstance(poses, dict):
        for pose_label, boxes in poses.items():
            for box in boxes or []:
                raw.append(("pie-pose:%s" % pose_label, box))
    elif isinstance(poses, list):
        for group in poses:
            pose_label = (group or {}).get("label", "")
            for box in (group or {}).get("boxes") or []:
                raw.append(("pie-pose:%s" % pose_label, box))

    for source, box in raw:
        try:
            values = {key: float(box[key]) for key in
                      ("minX", "maxX", "minY", "maxY", "minZ", "maxZ")}
        except (TypeError, ValueError, KeyError):
            continue
        key = str((box or {}).get("label") or "") or source
        current = merged.get(key)
        if current is None:
            current = dict(values)
            current["label"] = key
            merged[key] = current
        else:
            for edge, pick in (("minX", min), ("minY", min), ("minZ", min),
                               ("maxX", max), ("maxY", max), ("maxZ", max)):
                current[edge] = pick(current[edge], values[edge])

    boxes = []
    for key in sorted(merged):
        item = dict(merged[key])
        for edge, sign in (("minX", -1.0), ("minY", -1.0), ("maxX", 1.0), ("maxY", 1.0)):
            item[edge] = item[edge] + sign * float(pad_cm)
        boxes.append(item)
    return boxes
