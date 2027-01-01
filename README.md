# level-whitebox（关卡白盒技能 + 白盒工作台）

给关卡策划用的 **UE 5.9 关卡白盒工作流**：AI 助手按 16 个阶段带你从 3C 数值、设计、流程图一路做到可跑、可实测的白盒；配套一个 Windows 桌面工作台，用来 2D / 3D 画房间与通道、摆内容、看流程图、做阶段检查。

- AI 助手入口（流程与硬规则）：[SKILL.md](SKILL.md)
- 流程细则与数据模型：[references/](references/)
- 工作台（Electron）：[workbench/](workbench/)

## 三步开始（第一次用）

> 需要：Windows 10 / 11 x64、UE 5.9+（Windows）、一个可用的 AI 助手（DSH 或 Claude）。第一次打包工作台还需要 Node.js 18+ 和网络。

1. **下载并解压**：在 GitHub 点 `Code → Download ZIP`，解压到纯英文路径（例如 `D:\level-whitebox`）。用 `git clone` 下载也可以。
2. **双击根目录的 `准备.cmd`**：它不是安装程序，只做两件事——
   - 把技能文件复制到本机已有的 AI 助手技能目录（DSH：`%USERPROFILE%\.dsh\skills\level-whitebox`；Claude：`%USERPROFILE%\.claude\skills\level-whitebox`）；
   - 如果工作台已经打包好，在桌面放一个“白盒工作台”快捷方式。
   两个 AI 助手都没检测到时，它会提示你先装一个。
3. **让 AI 助手打包一次工作台，然后开始**：
   - 用 AI 助手（DSH 或 Claude）打开这个文件夹作为工作区，对它说：**“请帮我把这个仓库的工作台打包一次”**；也可以直接双击根目录的 `打包工作台.cmd`。这一步只需要做一次，完成后会生成 `workbench\dist\白盒工作台-win32-x64\白盒工作台.exe`。
   - 双击桌面的“白盒工作台”快捷方式（如果还没有，再双击一次 `准备.cmd`），或直接双击上面的 exe。
   - 回到 AI 助手对话，输入 `/level-whitebox` 或直接说“关卡白盒”，AI 就会加载这份技能，按阶段带着你走完整流程。

### 为什么第一次要自己打包工作台？

GitHub 规定仓库里的单个文件不能超过 100MB。而打包好的工作台主程序约 180MB、整个打包文件夹约 350MB，放不进仓库。所以仓库只放源码和必要文件；工作台由 AI 助手（或你双击 `打包工作台.cmd`）在本机打包一次，之后就能直接双击使用。

### 第一次打包可能遇到的问题

- **提示找不到 Node.js**：先安装 Node.js 18 或更高版本（<https://nodejs.org>），重新打开窗口再试；不会装可以请 AI 助手帮你检查。
- **下载依赖很慢或失败**：打包需要联网；请重试一次。还不行就把报错内容发给 AI 助手。
- **系统提示脚本不安全**：对 `准备.cmd` 或 `打包工作台.cmd` 选择“仍要运行”；或在文件属性里勾选“解除锁定”。
- **打包完成但桌面没有快捷方式**：再双击一次 `准备.cmd`。

### 准备脚本做了什么（等价的手动操作）

把 `SKILL.md`、`LICENSE`、`references`、`scripts`、`model-library`、`builtin-prototypes`、`vendor` 复制到：

- DSH：`%USERPROFILE%\.dsh\skills\level-whitebox`
- Claude：`%USERPROFILE%\.claude\skills\level-whitebox`

两者都没有时，先安装一个 AI 助手。手动安装也可以用根目录的 `install.ps1 -Target dsh` 或 `install.ps1 -Target claude`。

## 常用文件

| 文件 / 目录 | 用途 |
|---|---|
| `SKILL.md` | AI 助手的入口说明（流程、拍板点与硬规则） |
| `references/` | 流程与数据细则 |
| `scripts/` | Python 工具（环境检查、校验、出图、UE 生成等） |
| `model-library/`、`builtin-prototypes/` | 随带的模型库与内置机关原型 |
| `vendor/sculta/` | 随带的建模引擎（GPL-3.0-or-later，含对应源码） |
| `workbench/` | 白盒工作台源码与自动测试 |
| `tests/` | Python 自动测试与样例 |
| `准备.cmd` | 第一次准备：装技能到 AI 助手目录 + 建桌面快捷方式 |
| `打包工作台.cmd` | 第一次打包工作台（也可让 AI 助手执行） |
| `install.ps1` / `install.sh` | 手动安装技能（Windows / macOS、Linux） |

## 16 个阶段

1 环境 → 2 设计草案 → 3 3C 数值 → 4 3C 标尺 → 5 内容设计锁稿 → 6 原型工坊 → 7 前置条件（怪物）→ 8 流程图（早版）→ 9 概括鸟瞰图（可选）→ 10 走动白盒 → 11 玩法向规划 → 12 逐区投放 → 13 引导项与路径流程定稿 → 14 逐区白盒 → 15 实测与手调 → 16 差异审计与封版

每一步做什么、什么时候要你拍板，都写在 `SKILL.md` 里；你只要和 AI 对话即可。

## 已知限制（必读）

- 只在 **Windows + UE 5.9** 上验证过；Mac 与 UE 5.7 / 5.8 未再测。`install.sh` 可在 macOS / Linux 安装技能，但 UE 自动化仍只支持 Windows。
- **水景 / 瀑布**：工作台保留水域数据与 2D / 3D 只读预览，但界面上没有新增 / 编辑水域的入口；构建到 UE 时**不会生成**水景和瀑布（山体等其他地形照常）。需要水景的工程请勿依赖此功能。
- 需要 UE 5.9 的 Python Editor Scripting 与 Blockout Tools；UE MCP 是实验性功能，连不通时用 Python Editor Scripting 兜底。
- 标尺中文地面文字默认走贴图文字，正反可读需要人眼确认一次。
- Landscape 不做自动雕刻：只生成高度图，导入与精修由人完成。
- 不替代创意决策：难度、节奏、内容取舍由策划拍板；最终验收是“人工测试通过”（用户亲手跑过且满意）。
- 不做：美术资产、正式玩法蓝图（原型工坊里的原型除外）、音频、非 UE 引擎、逐区自然光、体积光、昼夜 / 天气变化。
- 工作台内置的 drawio 只保留英文、简中、繁中界面文字；打包版工作台只保留英文、简中、繁中界面语言。

## 给开发者（重建与自测）

```powershell
# 工作台：安装依赖、构建并打包（先构建渲染层再打包）
cd workbench
npm ci
npm run package      # 输出 workbench/dist/白盒工作台-win32-x64/白盒工作台.exe
npm test             # node --test tests/*.test.mjs

# Python 自动测试
cd ..
python -m unittest discover -s tests
node --test "workbench/tests/*.test.mjs"
```

- `workbench/runtime/`、`workbench/build/`、`workbench/preview/`、`workbench/dist/`、`workbench/node_modules/` 都是生成物或缓存，不进仓库。
- 内置 drawio 已随仓库提供（`workbench/vendor/drawio/`）。需要重新获取时：从 jgraph/drawio 的 Releases 下载官方 `draw.war`，运行 `powershell -ExecutionPolicy Bypass -File workbench/tools/extract-drawio.ps1 -War <draw.war 路径>`；脚本会整份解出，按需删除其它语言的 `dia_*.txt`（保留 `dia.txt`、`dia_zh.txt`、`dia_zh-tw.txt`）。
- `workbench/tools/package.mjs` 打包时会把 `scripts/` 复制进 `workbench/runtime/scripts/`，并只保留中 / 英界面语言。

## 许可

- 本项目：**GPL-3.0-or-later**，全文见 [LICENSE](LICENSE)；Copyright (C) 2026 level-whitebox contributors。
- [Sculta 0.4.7](vendor/sculta/0.4.7/README.md)：GPL-3.0-or-later，许可证、对应源码与校验值都在该目录。
- 内置的 drawio 网页版来自 jgraph/drawio（Apache-2.0），许可证见 `workbench/vendor/drawio/LICENSE` 及其中各目录的 LICENSE。
- Blockout Tools 与 UE 的资产不随本仓库分发，需按引擎版本自行获取。

本仓库不包含个人电脑路径、账号、令牌或任何真实项目数据。
