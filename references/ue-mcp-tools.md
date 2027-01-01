# Unreal MCP 工具层（UE 5.9+）

> 阶段 1 / 10 / 14 / 16 读。这份文件只写**已核实**的东西：怎么发现工具、在白盒里用哪些工具、调用纪律、坏了怎么查。
> 标注 **实测** = 在本机 UE 5.9.0-60738873 上跑通过；标注 **文档** = 来自 Epic 官方文档，未逐条实测。
> 工具名单随版本变，**永远以运行时 `list_toolsets` / `describe_toolsets` 为准**。

## 1. 事实速查

| 项 | 事实 | 依据 |
|---|---|---|
| 插件名 / 标识符 | 插件面板叫 **Unreal MCP**；`.uplugin`、C++ 符号、控制台命令里是 `ModelContextProtocol` | 文档 |
| 形态 | MCP 服务器**内嵌在编辑器进程**里，随编辑器启动 | 实测 |
| 默认地址 | `http://127.0.0.1:8000/mcp`（端口 8000、路径 `/mcp`） | 实测 |
| 自动启动 | 默认开启（编辑器偏好设置 → Agentic Workflows → Model Context Protocol） | 文档 |
| 工具来源 | **Toolset Registry**；`AllToolsets` 在 5.9 默认启用 | 实测 |
| 规模（实测） | **110 个工具集 / 1872 个工具**（空工程，5.9.0-60738873）；不同工程启用的插件不同，数字会变 | 实测 |
| 元工具 | `list_toolsets` / `describe_toolsets` / `describe_tools` / `call_tool`（**注意是 `describe_toolsets` 复数**；文档里写作 `describe_toolset`） | 实测 |
| 工具搜索 | 默认开启：`tools/list` 只返回 4 个元工具，**不是故障** | 实测 |
| 鉴权 | **没有**。只接受本机连接，并校验 `Origin` | 文档 |
| 并发 | **一次只跑一个工具调用**（游戏线程） | 文档 |
| 客户端超时 | 典型 120 s 左右；长任务拆短或带 `progressToken` | 文档 |
| 协议版本 | `2025-06-18` | 实测 |
| 状态 | **实验性**：API 与数据格式随时可能变 | 文档 |

`initialize` 的返回里带实例信息，多编辑器同时开时用它确认连的是哪个：

```json
{"engineVersion": "5.9.0-60738873", "engineBranch": "//UE5/Release-5.9",
 "projectName": "YourProject", "processId": 12345,
 "projectDirectory": "D:/YourProject/"}
```

## 2. 四个元工具（实测的入参）

| 元工具 | 入参 | 返回 |
|---|---|---|
| `list_toolsets` | `{}` | **一段文本**：每行 `- 名称: 描述`，描述会折行；里面还混着 `- /Game/...` 这类文档行，要按命名规则过滤 |
| `describe_toolsets` | `{toolset_names: [...], include_schemas?: bool}` | `{"toolsets": {名称: {tools: [...]}}, "errors": {...}}` |
| `describe_tools` | `{tool_names: ["Toolset.Tool", ...]}` | `{"tools": {名称: {description, inputSchema}}, "errors": {...}}` |
| `call_tool` | `{toolset_name?: "...", tool_name: "...", arguments: {...}}` | 工具自己的返回值，包在 `content[].text` 里 |

标准 MCP 客户端也可以直接用 `tools/call` 调这四个（`scripts/mcp_probe.py` 就是这么做的）。

**顺序不能省**：`list_toolsets` → `describe_toolsets`（要 schema 就 `include_schemas: true`）→ `describe_tools` → `call_tool`。跳过发现去猜名字，结果一定是 `Tool 'X' not found`。

**`toolset_name` 必须给**：`call_tool` 只传 `tool_name` 会被当成「顶层工具」，工具集里的工具就找不到（实测踩过）。

## 3. 白盒实测配方（5.9.0-60738873 跑通）

一次完整的「建块 → 命名 → 打标签 → 读回 → 按标签找回 → 删除」：

| 步骤 | 工具集.工具 | 关键入参 |
|---|---|---|
| 读现状 | `EditorToolset.LevelToolset.FindActors` | `{filter: {tag: "LW_GEN"}}`；`filter` 支持 `root` / `name`（label 包含）/ `actorType` / `tag` / `bounds` / `collisionChannels` / `dataLayer` |
| 建 actor | `EditorToolset.LevelToolset.AddToSceneFromClass` | `{actorType: {refPath: "/Script/Engine.StaticMeshActor"}, name, xform: {translation: {x,y,z}}, bSnapToGround?}` |
| 建几何体 | `EditorToolset.PrimitiveToolset.AddCube`（还有 `AddSphere` / `AddCylinder` / `AddCone`） | `{actor: {refPath}, name, dimensions: {x,y,z}, localTransform?}` |
| 改名 | `EditorToolset.ActorToolset.SetLabel` | `{actor: {refPath}, label}` |
| 打标签 | `EditorToolset.ActorToolset.AddTag` / `GetTags` | `{actor, tag}` |
| 读尺寸 | `EditorToolset.ActorToolset.GetActorBounds` | `{actor}` → `{min:{x,y,z}, max:{x,y,z}}`（cm，世界坐标） |
| 归组 | `EditorToolset.LevelToolset.SetActorFolder` | `{actor, folderPath}`（对应 `WB/<区域>/<类型>`） |
| 清理 | `EditorToolset.LevelToolset.RemoveFromScene` | `{actor}` → `true` |
| 存盘 | `EditorToolset.LevelToolset.SaveActor` | `{actor}` |

**实测踩过的坑（写进规则了）**：

1. **actor 引用不是字符串**，是 `{"refPath": "/Temp/Untitled_1.Untitled_1:PersistentLevel.StaticMeshActor_..."}`。`AddCube` 返回的是**组件**的 refPath（尾巴上多一段 `.LW_TEST_Cube`），不要拿它当 actor 用。
2. **Transform 字段名**：`translation` 用 `{x, y, z}`；`rotation` 是 `{pitch, yaw, roll}`（少给会被拒：`缺少名为Pitch的JSON值`）；`scale3D` 而不是 `scale`（给 `scale` 会报 `unrecognized key(s) ... Retry with corrected key names`，这条提示很好用）。
3. **`FindActors` 一次就把 bounds 带回来了**（每个 actor 都有 `bounds` / `label` / `folderPath` / `class`），所以冒烟检查不需要逐个 `GetActorBounds`。
4. **错误不是 RPC 错误**：工具失败时返回 `content: [{type: "text", text: "..."}]` + `isError: true`。要读文本，不要只看 `error` 字段。
5. **`CaptureEditorImage` 可能失败**：实测返回 `Failed to capture any editor windows.`（编辑器窗口没能渲染）。截图失败就退回人工截图，别当成"画面没问题"。
6. **控制台不能跑 Python**：`ConsoleToolset.ConsoleToolset.RunConsoleCommand` 明确拒绝含 `py` 的命令；要跑 Python 用下面的 Python 工具集。

## 4. 三条执行路径（同一条数据）

| 路径 | 谁动手 | 什么时候用 |
|---|---|---|
| **MCP 原生工具**（首选） | agent 调 `call_tool`：按区域分批 spawn → 读回 bounds 纠偏 → 截图 | 10 / 14 主力 |
| **MCP → Python**（推荐给批量任务） | agent 调 `editor_toolset.toolsets.python_scripting.PythonScriptingTools.execute_python`，把 `gen_ue_blockout.py` 的活直接跑在编辑器里 | 需要循环/纠偏/读写 `level.json` 的批量生成；比一轮轮 `call_tool` 快得多 |
| **人跑 Python 脚本**（回退） | 用户在编辑器里 Tools → Execute Python Script…，或 headless | MCP 不通时 |

`execute_python` 实测要点：

- **先用同一个工具集的 `read_me`**，它返回一整段用法说明（官方要求每次对话先读一次）。
- 脚本里 `unreal` 已预导入；**没有顶层 `return`**（会报 `SyntaxError: 'return' outside function`）。
- 返回值 = **最后一个表达式**：脚本最后写 `(unreal.SystemLibrary.get_engine_version(), len(actors))`，返回 `["5.9.0-60738873+++UE5+Release-5.9", 138]`。
- `print` 进日志，不进返回；要看结果就把它放进最后的表达式。
- 配套还有 `search_symbols` / `get_symbol`：查 `unreal` API 用它们，别凭记忆写。

## 5. 白盒相关的工具集（实测存在）

| 工具集 | 数量 | 白盒里干什么 |
|---|---|---|
| `EditorToolset.LevelToolset` | 36 | 建/删/找 actor、归组、存盘、`TraceWorld`（碰撞/射线查询）、关卡读写 |
| `EditorToolset.ActorToolset` | 21 | transform、bounds、label、tag、component |
| `EditorToolset.PrimitiveToolset` | 4 | 立方体/球/柱/锥——**没装 Blockout Tools 时的兜底几何** |
| `EditorToolset.EditorAppToolset` | 42 | 起停 PIE、选中 actor、设相机、切视图模式、截图、通知 |
| `ConsoleToolset.ConsoleToolset` / `LogsToolset` | 5 / 4 | 跑 exec 命令、读日志条目 |
| `SceneCaptureToolset.SceneCaptureToolset` | — | 视口录屏（`RecordViewport` / `StartViewportRecording`） |
| `AutomationTestToolset.AutomationTestToolset` | 7 | 跑自动化测试用例（阶段 16 回归可用） |
| `FileSystemToolset.FileSystemToolset` | 9 | 读写工程内文本（报告、配置） |
| `editor_toolset.toolsets.python_scripting.PythonScriptingTools` | 4 | `execute_python` / `search_symbols` / `get_symbol` / `read_me` |
| `ToolsetRegistry.AgentSkillToolset` | — | 读引擎/工程里的 Agent Skill（见 §8） |

**Blockout Tools 缺席时怎么办**：`PrimitiveToolset.AddCube` 能拼出 floor / wall / prop / bridge，`AddCylinder` 拼柱子；但 **ramp / stair / doorway / railing 没有预制体**，要自己用多个 cube 拼（台阶 = 级数 × 单级尺寸），或者先让用户给 5.9 装上 Blockout Tools。`scripts/gen_ue_blockout.py` 的 `KIND_MAP` 认的是 Blockout 蓝图，暂时不认 Primitive——走这条路要改映射，属于设计决策，别悄悄替换。

## 6. 调用纪律（写操作前必看）

1. **先读后写**：改 actor / 资产 / 保存关卡前先 `FindActors` 读现状；`initialize` 的实例信息用来确认连的是哪个编辑器。
2. **写工具按 `AIAccessMode` 分层**：`Read` / `Write` / `Execute` 会映射成 MCP 的 `readOnlyHint`。破坏性操作前讲清影响面与回滚方式，等用户确认。
3. **串行**：服务器一次只跑一个调用，不要并发。
4. **拆短**：单次调用别撞客户端超时；大批量按区域分批，每批读完回执再下一批。
5. **别暴露端口**：没有鉴权，任何本机进程都能调。
6. **截图当证据**：抽检、验收都落盘截图；截图失败要写明失败原因，不要含糊过去。

## 7. 坏了怎么查

| 现象 | 处理 |
|---|---|
| `mcp_probe.py` 连不上 | 编辑器开着吗 → 插件 `Unreal MCP` + `AllToolsets` → 端口/路径 → 控制台 `ModelContextProtocol.StartServer 8000` |
| `tools/list` 只有 4 个 | 正常（工具搜索）。用 `list_toolsets` 拿清单 |
| `Tool 'X' not found` | ① `call_tool` 忘了 `toolset_name`；② 名字写错。先 `describe_toolsets` 再 `describe_tools` |
| `unrecognized key(s)` | 参数结构不对，按错误提示换键名（如 `scale` → `scale3D`） |
| `缺少名为Pitch的JSON值` | `rotation` 要给全 `{pitch, yaw, roll}` |
| 工具返回 `isError: true` | 读 `content[0].text` 里的原因，别只看 `error` |
| 控制台拒绝执行 | `RunConsoleCommand` 不收 `py` 开头的命令，用 `execute_python` |
| 截图失败 | 编辑器窗口没渲染（最小化/无头会话）；让用户手动截图 |
| 新工具没出现 | 控制台 `ModelContextProtocol.RefreshTools`，客户端重连 |
| 换了端口 / 换客户端 | 控制台 `ModelContextProtocol.GenerateClientConfig Codex`（或 `ClaudeCode` / `Cursor` / `VSCode` / `Gemini` / `All`）重新生成 `.mcp.json`，并把 `--url` 指到新端口 |
| 想看协议细节 | 控制台 `Log LogModelContextProtocol Verbose`；或用 MCP Inspector 连同一地址 |

## 8. 把 skill 装进编辑器（可选）

引擎会把这两处的 `SKILL.md` 当 **Agent Skill** 注册（`ToolsetRegistry.AgentSkillToolset` 能读）：

- `<Project>/Skills/<名称>/SKILL.md`
- `Engine/Extras/AgentTools/Skills/<名称>/SKILL.md`

本仓库当前以 **DSH 作为 MCP 客户端**为主（`install.ps1 -Target dsh`），不默认往工程里放副本；要放进工程时把整个 skill 目录复制到 `<Project>/Skills/level-whitebox/` 即可。

## 9. 版本提醒

- UE 5.9 目前是 **Preview**，MCP 与工具集都是 Experimental。本文的实测记录来自 **5.9.0-60738873**（`++UE5+Release-5.9`）。
- 本 skill 只锚定**元工具名**与控制台命令（`ModelContextProtocol.*`），其余一律运行时发现；工具集里的具体工具名只作为「示例」，不要写死在流程里。
- `Blockout Tools` 是按引擎版本装的 Marketplace 插件：5.7/5.8 装的构建不会被 5.9 复用，换引擎要在 Fab / 启动器里为 5.9 重装。
