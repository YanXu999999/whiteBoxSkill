#!/usr/bin/env bash
# 安装 level-whitebox 到 skills 目录（macOS / Linux 可用；UE 自动化仍仅 Windows）
set -euo pipefail

TARGET="claude"
CUSTOM_PATH=""
FORCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="${2:-}"; shift 2 ;;
    --path)   CUSTOM_PATH="${2:-}"; shift 2 ;;
    --force)  FORCE=1; shift ;;
    -h|--help)
      echo "用法: ./install.sh [--target dsh|claude|custom] [--path /path/to/dir] [--force]"
      exit 0 ;;
    *) echo "未知参数: $1"; exit 2 ;;
  esac
done

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

case "$TARGET" in
  dsh)    DEST="$HOME/.dsh/skills/level-whitebox" ;;
  claude) DEST="$HOME/.claude/skills/level-whitebox" ;;
  custom)
    if [[ -z "$CUSTOM_PATH" ]]; then echo "--target custom 需要 --path"; exit 2; fi
    DEST="$CUSTOM_PATH" ;;
  *) echo "未知 target: $TARGET"; exit 2 ;;
esac

if [[ -e "$DEST" ]]; then
  if [[ "$FORCE" -ne 1 ]]; then
    read -r -p "目标已存在：$DEST，覆盖？(y/N) " answer
    [[ "$answer" =~ ^[yY]$ ]] || { echo "已取消。"; exit 1; }
  fi
  rm -rf "$DEST"
fi

mkdir -p "$DEST"

# 只安装干活要用的：技能说明、参考资料、脚本、模型库、内置原型库、随带建模引擎与许可证。
# 工作台源码、测试、开发文档、临时产物、仓库配置都留在开发目录，不随安装复制。
ITEM_LIST=(SKILL.md LICENSE references scripts model-library builtin-prototypes vendor)
for name in "${ITEM_LIST[@]}"; do
  if [[ ! -e "$SOURCE/$name" ]]; then echo "缺少 $name：$SOURCE/$name"; exit 2; fi
done
(cd "$SOURCE" && tar \
  --exclude='__pycache__' \
  -cf - "${ITEM_LIST[@]}") | (cd "$DEST" && tar -xf -)

find "$DEST" -type d -name '__pycache__' -prune -exec rm -rf {} + 2>/dev/null || true

echo "已安装到：$DEST"
echo
echo "下一步："
echo "  1) 让 Agent 加载 level-whitebox 技能"
echo "  2) python3 scripts/env_check.py --project <工程> --engine-root <引擎>"
