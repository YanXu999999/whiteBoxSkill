# 环境与配置（阶段 1：环境）

## 1. 依赖

### 必需

| 项 | 要求 | 检查方式 |
|---|---|---|
| 操作系统 | Windows 10/11（Mac 未验证） | `env_check.py` |
| UE | **5.9+**（5.9 目前是 Preview，MCP 工具层为实验性；5.7/5.8 未再验证） | 同上 |
| Blockout Tools | Marketplace 免费插件，用户自装 | 同上 |
| Unreal MCP | 引擎自带 `ModelContextProtocol` + `AllToolsets`（5.9 默认启用）→ 10 / 14 的**首选**执行路径（阶段 1 用 `mcp_probe.py` 探通） | `env_check.py` / `mcp_probe.py` |
| PythonScriptPlugin | 引擎自带，需在工程启用 → 10 / 14 的**回退**路径 | 同上 |
| 宿主 Python | 3.9+（跑校验、生成高度图） | 同上 |
| 工程写权限 | 能保存关卡、写 `design/` 与 `BuildWhiteboxTool/` | 同上 |

### 可选

| 项 | 用途 |
|---|---|
| Node.js 18+ | 跑工作台测试 `workbench/tests/*.test.mjs`（工具逻辑自测） |
| Unreal Assistant | 在编辑器内直接跑 Claude Code / Codex / Cursor / OpenCode，与 Unreal MCP 配合（本流程以 DSH 作为 MCP 客户端为主） |

> 两条路**只要通一条**就能进 10（第一次进引擎）：MCP 通就优先用 MCP，不通就走 Python 脚本。都不通才必须修。

> 不需要：外部 Python 环境、pip 包、Node 构建、数据库、云服务。

## 2. 第一次运行

```powershell
# 1) 探测环境（含引擎版本、Unreal MCP 插件与端口）
python scripts/env_check.py --project "D:/YourProject" --engine-root "D:/Epic/UE_5.9"

# 2) 生成配置（挡住硬编码路径）
python scripts/env_check.py --project "D:/YourProject" --engine-root "D:/Epic/UE_5.9" `
  --write-config "D:/YourProject/BuildWhiteboxTool/level-whitebox.config.json" `
  --out "D:/YourProject/BuildWhiteboxTool/环境报告.md"

# 3) 探 MCP：连得上就走 MCP 路径，连不上就记下来走 Python 路径
python scripts/mcp_probe.py --toolsets --out "D:/YourProject/BuildWhiteboxTool/MCP报告.md"

# 4) 校验数据
python scripts/validate_layout.py "D:/YourProject/BuildWhiteboxTool/L01_Level.json"

# 5) 生成白盒
#    MCP 路径：agent 按 references/ue-mcp-tools.md 直接调工具
#    Python 路径：编辑器内 Tools → Execute Python Script… → scripts/gen_ue_blockout.py
```

### 2.1 新建工程与自带测试角色（P0-1 ~ P0-3）

已经有 UE 5.9 工程 → 直接走上面的第 1 步。要从空目录起一个新工程 / 在空白工程里直接跑标尺：

```powershell
# 一键新建（默认带第三人称测试角色；工程目录必须是纯英文路径）
python scripts/new_project.py --project-dir D:/YourProject --level-id levelB `
  --engine-root D:/Epic/UE_5.9
# 单独安装 / 重装 / 改 metrics 后重编测试角色（幂等）
python scripts/test_character.py install --project-dir D:/YourProject
# 读角色 CDO 与 metrics 对账（逐项列出差多少）；自己的角色只读，不改资产
python scripts/test_character.py check --project-dir D:/YourProject
python scripts/test_character.py check --project-dir D:/YourProject `
  --class /Game/YourFolder/BP_YourCharacter.BP_YourCharacter_C --kind custom
```

- 自带测试角色只是**跑关测试用**，不是正式玩法蓝图（走 / 跑 Shift / 跳 空格 / 视角 鼠标 / 蹲 Ctrl / 冲刺 / 顶点滞空），以后随时可换成用户自己的角色。用户的蓝图只要给类路径，对账只读 CDO、不改资产；读不到的字段（比如没有 `run_speed`）会写「不可读」，不会算通过。
- 数值来自 `BuildWhiteboxTool/cdo-metrics.json`（默认胶囊 42/96、走 600、跑 900、起跳 420、重力 −1960、顶点滞空 0.2 s、台阶 45、坡度 44°、相机臂 300）。改了 metrics 要重跑 `test_character.py install` 重编；`check` 读 CDO / 组件模板与 metrics 对账（报告 `BuildWhiteboxTool/角色对账.json/.md`）。
- 默认游戏模式 / 输入 / 工程模块由安装脚本写好（重跑不重复）。需要本机有 C++ 编译工具链；安装会把引擎自带模板的 Mannequin 外观复制到工程 `Content/Mannequin`（约 7 MB，不用从别家工程借角色）。
- 新工程配置默认 `rulerTextMode: "texture"`（中文地面文字走贴图）；正常流程只需 `python scripts/ruler_pipeline.py --project-dir <工程> --run` 一条命令，细节见 `references/ruler-level.md` §7。

## 3. 启用插件

**方式 A：编辑器**（推荐）
Edit → Plugins → 搜索 `Python` 与 `Blockout` → 勾选 Python Editor Script Plugin、Blockout Tools Plugin → 重启编辑器。

**方式 B：手写 `.uproject`**

```json
"Plugins": [
  { "Name": "BlockoutToolsPlugin", "Enabled": true },
  { "Name": "PythonScriptPlugin", "Enabled": true }
]
```

改了 `.uproject` 后重启编辑器；首次启用 Python 插件可能提示重启两次。

### 3.0 装 Blockout Tools（按引擎版本，换引擎要重装）

Blockout Tools 是 **Marketplace 插件**，装在**引擎**里（`<引擎>/Engine/Plugins/Marketplace/Blockout<hash>V<版本>`）或**工程**里（`<工程>/Plugins/`）。它带 **C++ 模块**，所以：

- 装给 5.7 / 5.8 的构建**不会被 5.9 复用**，把目录拷过去也不行——换引擎后要在 Fab / 启动器里为当前引擎重装一次。
- 装进工程 `Plugins/` 时，打开 5.9 会提示 **rebuild modules**；需要装 **Visual Studio 2022 + Windows SDK** 才能编译（本机已有 VS 2022 Community，路径 `d:\Microsoft Visual Studio\2022\Community`）。
- 装好后重跑 `env_check.py`，`Blockout Tools 插件内容` 与 `Blockout 蓝图资产` 两项都应为 ✅。
- 暂时装不上时的兜底：引擎自带 `PrimitiveToolset`（`AddCube` / `AddSphere` / `AddCylinder` / `AddCone`）能拼 floor / wall / prop，但 **ramp / stair / doorway / railing 没有预制体**，要按 `references/blockout-ue.md` §2 的尺寸自己堆——**换几何要先拍板**（`SKILL.md` 硬规则 4）。

### 3.1 启用并确认 Unreal MCP（5.9 首选路径）

1. Edit → Plugins → 搜 `Unreal MCP`（标识符 `ModelContextProtocol`）与 `All Toolsets`，两个都勾选 → 重启。
   5.9 Preview 2 起 `AllToolsets` 默认启用；被关掉时就只剩少量工具集。
2. 编辑器偏好设置 → **Agentic Workflows → Model Context Protocol**：确认 **Auto Start Server** 开着、端口 `8000`、路径 `/mcp`。
   关掉自动启动时，控制台执行 `ModelContextProtocol.StartServer 8000`。
3. 验证：`python scripts/mcp_probe.py --toolsets`。
   - 成功：应看到 `unreal-mcp` 服务器、实例信息（引擎版本 / 项目名 / PID）、4 个元工具、以及一长串工具集。
   - 失败：按 `ue-mcp-tools.md` §6 的顺序查。
4. 换端口后重新生成客户端配置：控制台 `ModelContextProtocol.GenerateClientConfig Codex`（或 `ClaudeCode` / `Cursor` / `VSCode` / `Gemini` / `All`），
   装好的构建写到项目根目录的 `.mcp.json`；改完 `mcp_probe.py --url` 指到新端口再验一次。
5. 新增/改动工具后没出现：控制台 `ModelContextProtocol.RefreshTools`，客户端重连。

> 服务器**没有鉴权、只吃本机连接**，一次只跑一个工具调用。别把它暴露到局域网，也别并发调。

## 4. 配置字段

默认路径：`<工程>/BuildWhiteboxTool/level-whitebox.config.json`

| 字段 | 说明 | 示例 |
|---|---|---|
| `projectDir` | 工程根目录，正斜杠 | `D:/YourProject` |
| `engineRoot` | 引擎根目录 | `D:/Epic/UE_5.9` |
| `engineVersion` | 引擎版本 | `5.9` |
| `mcpUrl` | Unreal MCP 地址（多编辑器时按端口区分） | `http://127.0.0.1:8000/mcp` |
| `levelJson` | level.json 相对工程路径 | `BuildWhiteboxTool/L01_Level.json` |
| `levelPath` | 关卡资产路径 | `/Game/Whitebox/L_WB_L01` |
| `blockoutRoot` | Blockout 蓝图资产目录 | `/BlockoutToolsPlugin/Blueprints` |
| `naming.labelTemplate` | actor 标签模板（`{id}` 取 `shapes[].id`，缺 id 退化三位序号） | `{area}_{kind}_{id}` |
| `naming.folderTemplate` | Outliner 文件夹模板 | `WB/{area}/{kind}` |
| `tag` | 生成物标签（幂等清理依据） | `LW_GEN` |
| `deleteBeforeGenerate` | 重跑前清理旧生成物 | `true` |
| `snapCm` | 吸附精度（提示用） | `10` |

> `levelJson` 也可以用环境变量 `LW_LEVEL_JSON` 覆盖，`LW_CONFIG` 覆盖配置文件路径。

## 5. 目录约定

```
<工程>/
├─ design/                        用户读：设计文档与图
│  ├─ design.md                  设计文档（框架固定入口）
│  ├─ <编号>_流程访谈记录.md       阶段 8 访谈草案（已答 / 待问）
│  ├─ <编号>_流程图.drawio         阶段 8（早版，可编辑）
│  ├─ <编号>_概括图.drawio / .svg  阶段 9 可选（不启用就不生成）
│  ├─ <编号>_区域图_<区>.drawio / _剖面_<区>.drawio   阶段 12
│  ├─ <编号>_怪物.md / _场景.md / _道具.md / _任务.md  阶段 2／5 / 11 / 12
│  ├─ <编号>_验收.md / <编号>_变更记录.md   阶段 16
│  └─ 标尺_测站表.md               阶段 4（人填当前数据 / 实测通过列）
├─ BuildWhiteboxTool/            用户不读：机读数据、报告、临时脚本
│  ├─ level-whitebox.config.json
│  ├─ <编号>_Level.json          唯一源（规划态，机读，名字固定）
│  ├─ <编号>_状态.json            阶段 15
│  ├─ 环境报告.md / MCP报告.md
│  ├─ 阶段查看.json               阶段查看（工程级：1 环境 / 4 标尺）
│  ├─ 标尺/
│  │  ├─ 标尺_Ruler.json          派生规格（机读，DO NOT EDIT）
│  │  ├─ 标尺_建造报告.md / .json
│  │  ├─ 标尺_校验报告.md / .json
│  │  └─ text/                    地面文字 PNG + manifest
│  ├─ <编号>_冒烟报告.md / .json
│  ├─ <编号>_白盒报告.md / .json
│  ├─ <编号>_几何校验报告.md / .json
│  ├─ <编号>_差异报告.md / .json
│  ├─ versions/v1.json …
│  ├─ terrain/heightmap.png + 导入说明.md
│  ├─ backup/  shots/             关卡备份与截图；backup/ 含流程备份（每关最多 5 份）
│  └─ scripts/                   临时脚本
└─ Content/Whitebox/L_WB_L01.umap
```

报告类跟着 `level.json` 走：脚本把 `_白盒报告 / _冒烟报告 / _几何校验报告 / _差异报告` 写在 `level.json` 同目录，所以 `level.json` 一放进 `BuildWhiteboxTool/`，这些报告自然落对位置。`cdo-metrics.json` 这类机读输入也放 `BuildWhiteboxTool/`。

命名：`<关卡编号>_<中文用途>.<扩展名>`；默认一律中文，只有「必须英文」的才留英文：

| 保留英文 | 为什么 |
|---|---|
| `design.md` | 框架固定入口，全流程按这个名字找 |
| `<编号>_Level.json`、`versions/vN.json` | 唯一源与机读数据，脚本 / 表格工具按名读写 |
| `level-whitebox.config.json`、`spec.json`、`manifest.json`、`标尺_Ruler.json` | 配置文件与机读规格 |
| `*.py`、`*.mjs`、`*.png` | 代码与二进制 |

用途词不写英文、也不混写：`_Mobs` / `_Scene` / `_Plan_Concept` / `L01_Mobs` 都不合格。报告类连 `.json` 一起用中文（`<编号>_差异报告.md` + `.json`）。目录名、文件名、`meta.levelId` 全链一致。

## 6. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `找不到配置` | 没跑 `--write-config` | 生成配置，或设 `LW_CONFIG` |
| `Plugin 'BlockoutToolsPlugin' not found` | 未安装/未启用 | 编辑器里安装并启用，重启 |
| `PythonScriptPlugin` 缺失 | 未启用 | 按第 3 节启用 |
| 编辑器里执行脚本没反应 | 脚本未选中/输出被吞 | 看 Output Log 过滤 `level-whitebox` |
| `new_level` 失败 | 资产已存在/目录不存在 | 脚本会自动建目录；换 `levelPath` |
| 保存关卡失败 | 版本控制未 checkout / 只读 | checkout 或 Save As 到可写目录 |
| 中文乱码 | 控制台编码 | 脚本已对被捕获输出用 UTF-8；编辑器 Output Log 不受影响 |
| headless 执行 | 需要 `UnrealEditor-Cmd.exe` | `UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript -script="<脚本>"`；需先打开对应关卡 |
| `mcp_probe.py` 连不上 | 编辑器没开 / 插件没启用 / 端口被改 | 按 §3.1 逐项确认；控制台 `ModelContextProtocol.StartServer 8000` |
| `tools/list` 只有 4 个工具 | 工具搜索默认开启 | 正常。用 `list_toolsets` → `describe_toolset` 发现工具 |
| 工具集很少 | `AllToolsets` 没启用 | 插件里勾上，重启编辑器 |
| MCP 报工具名不存在 | 版本变了 / 名字拼错 | 重新 `list_toolsets`；`ModelContextProtocol.RefreshTools` |

## 7. headless（可选）

```powershell
& "D:/Epic/UE_5.9/Engine/Binaries/Win64/UnrealEditor-Cmd.exe" `
  "D:/YourProject/YourProject.uproject" `
  -run=pythonscript -script="D:/path/to/gen_ue_blockout.py" `
  -unattended -nosplash -nop4
```

注意：

- 需要工程已启用 PythonScriptPlugin。
- 默认加载默认地图；要生成到指定关卡，先在关卡里跑一遍或改脚本里的 `ensure_level`。
- 本流程**默认不依赖 headless**，以编辑器内执行为主；MCP 路径不需要 headless。
- commandlet 不会自动启动 MCP 服务器；要让 agent 连 headless 实例，加 `-ModelContextProtocolStartServer`（换端口用 `-ModelContextProtocolPort=<port>`）。

## 8. 卸载 / 影响范围

- 删除 skill 目录即可，不写注册表、不改全局配置。
- 对工程的影响只有三处：`.uproject` 的插件启用、`design/` 与 `BuildWhiteboxTool/` 两个数据目录、`Content/Whitebox/` 关卡资产。
- MCP 路径本身不写工程：它用编辑器已经开着的服务器；要改的只有「启用插件」与「客户端配置」(.mcp.json，由编辑器生成)。
- 生成物可用 `LW_GEN` 标签一键清理。

## 9. 命令速查

```bash
python scripts/env_check.py --project <工程> --engine-root <引擎> [--write-config <工程>/BuildWhiteboxTool/level-whitebox.config.json --out <工程>/BuildWhiteboxTool/环境报告.md]
python scripts/mcp_probe.py [--toolsets] [--url http://127.0.0.1:8000/mcp] [--out <工程>/BuildWhiteboxTool/MCP报告.md]
python scripts/ruler_spec.py --metrics-json <工程>/BuildWhiteboxTool/cdo-metrics.json --out <工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json --md <工程>/design/标尺_测站表.md
python scripts/ruler_spec.py --check <工程>/BuildWhiteboxTool/<编号>_Level.json --spec <工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json
python scripts/validate_layout.py <level.json> [--format json] [--strict]
python scripts/design_reconcile.py <level.json> [--design <工程>/design/design.md]   # 设计文档 ↔ 数据 对账（只读）
python scripts/report_all.py <level.json>   # 一键总报告（数据校验 + 引擎四报告）；gen_docs 已废弃
python scripts/build_package.py <level.json> [--out <工程>/BuildWhiteboxTool/<编号>_构建包.json]
python scripts/diff_level.py <旧.json> <新.json>
python scripts/gen_terrain.py <level.json> --out-dir <工程>/BuildWhiteboxTool/terrain
python scripts/gen_flow.py <level.json> --out <工程>/design/<编号>_流程图.drawio   # 新关卡默认 order；旧关卡沿用已写的旧 layout
python scripts/import_flow.py <level.json> <工程>/design/<编号>_流程图.drawio [--dry-run]   # drawio 编辑回写 level.json（工作台自动保存；手工跑也行）
python scripts/gen_plan.py <level.json> --out-dir <工程>/design [--view concept|area|all]
python scripts/import_plan.py <工程>/design/<编号>_概括图.drawio --level <level.json> [--dry-run]
```

UE 内脚本（编辑器菜单 Execute Python Script 或 `UnrealEditor-Cmd.exe <项目> -run=pythonscript -script=...`）：
`backup_level.py`（生成前备份关卡）、`gen_ue_blockout.py`（10 / 14 白盒，有构建包读包）、`gen_ruler_level.py`（建标尺）、`ruler_check.py`（标尺回读）、`ue_smoke_check.py`（白盒回读，按 `config.tag`）、`validate_ue.py`（几何覆盖采样）、`drift_ue.py`（16.1 逐 actor 回读 + 基线差异，只读）。

流程图 drawio 的直接编辑自动回写 `flow` 并同步气泡图（不再自动重出覆盖）；计划视图与它的 drawio 回写走 `gen_plan.py` / `import_plan.py`（契约见 `plan-views.md` §6）。
