# UE 白盒规范（Blockout Tools）



> 白盒（10 / 14）的施工标准。`scripts/gen_ue_blockout.py`、MCP 驱动的生成、以及人工搭建都必须遵守；不遵守的部分视为验收不通过。

**白盒已拆成 10 / 14 两段**：10 搭全关走动面，14 逐区补细节。两段的构件范围与 tag 见 §0。

## 0. 两个阶段与各自的构件范围

| 阶段 | 做什么 | 构件范围 | `config.tag` |
|---|---|---|---|
| **10** | 全关走动白盒（第一次进引擎） | 可走面（floor / platform / bridge）、边界墙、高差（stair / ramp）、门洞骨架 | `LW_GEN_L0` |
| **14** | 逐区白盒（第二次进引擎） | 该区掩体、门洞细化、投放位、装饰体块 | `LW_GEN_A<区>`，如 `LW_GEN_A2` |

规则：

- **一次运行只清理同 tag 的构件**：`config.tag` 决定这一轮清理谁。改 A2 就设 `tag = "LW_GEN_A2"`；用 `LW_GEN_L0` 跑会清掉 10 的墙和地面。
- **10 的构件在 14 只许改、不许重生成**：手改后的位置是实态（阶段 15 实测手调、16.1 差异审计的差异来源），重跑会覆盖。确需重建，先备份并记进差异报告。
- 报告按阶段分节：`<编号>_白盒报告.md` 里 10 / 每区各一节，记批次号、`level.json` 版本、tag、走了哪条路径（MCP / Python）。
- 10 的门洞与高差**必须**符合 `metrics`（门宽、净高、台阶、坡度）；14 只做细化，不重新发明尺寸。

## 1. 前置条件

| 项 | 要求 |
|---|---|
| 引擎 | UE 5.9+（5.9 为 Preview，MCP 工具层实验性） |
| 插件 | `BlockoutToolsPlugin`（必需）、`PythonScriptPlugin`（回退路径必需）、`ModelContextProtocol` + `AllToolsets`（首选路径，5.9 默认启用）、`ModelingToolsEditorMode`（可选） |
| 工程可写 | 能保存关卡、能写 `design/` 与 `BuildWhiteboxTool/` 目录 |
| 配置 | `<工程>/BuildWhiteboxTool/level-whitebox.config.json`（由 `env_check.py --write-config` 生成） |
| 数据 | `level.json` 已通过 `validate_layout.py`，P0 为 0 |

启用 Python 插件：编辑器 → Edit → Plugins → 搜 `Python` → 勾选 Python Editor Script Plugin → 重启；或写进 `.uproject`：

```json
{ "Name": "PythonScriptPlugin", "Enabled": true }
```

### 1.1 执行路径

| | MCP（首选） | Python 脚本（回退） |
|---|---|---|
| 谁动手 | Agent 调工具：按区域分批 spawn → 读回 bounds → 纠偏 | `gen_ue_blockout.py` 在编辑器内或 headless 跑完整批 |
| 取证 | 读 actor / 包围盒 / 截图 / 日志，直接落盘 | 写 `<编号>_白盒报告.md` / `<编号>_冒烟报告.md` |
| 前置 | `mcp_probe.py` 连通，且 `list_toolsets` 里有 actor / 关卡编辑相关工具集 | 工程启用 `PythonScriptPlugin` |
| 何时用它 | 阶段 1 探测通 | MCP 不通、工具集被关、批量纠偏要跑长循环 |

两条路**结果必须一致**：同样的构件数、同样的 AABB、同样的命名与标签。切换路径不用改 `level.json`。
MCP 路径的执行纪律（先发现工具名、串行、拆短、先读后写）见 `ue-mcp-tools.md` §5。

## 2. 数据 → 构件映射

所有尺寸以**米**进、**厘米**出（×100）。

| `shape.kind` | Blockout 蓝图 | 尺寸属性 | 说明 |
|---|---|---|---|
| `floor` / `platform` / `wall` / `prop` / `bridge` / `ceiling` | `Blockout_Box` | `BoxSize` | 长方体，顶面 = AABB 的 zmax；`ceiling` 是构建包按房间墙顶自动生成的天花板（底 = 房间 z + wallHeight、厚 0.2 m），工作台不手搭、不写进 level.json 的 shapes；可在房间属性勾选「显示天花板」只在工作台 3D 里预览，不改导出 |
| `ramp` | `Blockout_Ramp` | `RampSize` | 坡道，默认沿 +X 上行；`rot=180` 反向。**坡向沿蓝图本地 +Y**，`RampSize` 按本地轴序（宽, 坡长, 高）；生成时转 −90° 对齐世界 +X，尺寸纠偏按同一映射换算。**`RampSize` 会被蓝图四舍五入到整厘米**（真机实测 207.2 → 207），规格要给整厘米值，mm 级会被吃掉 |
| `stair` | `Blockout_Stairs_Linear` | `StairsSize` + `NumberOfSteps` | 级数 = 高差 ÷ 45 cm，最少 2 级 |
| `doorway` | `Blockout_Doorway` | `DoorwaySize` | 旧数据 / 10 的门洞骨架；净宽与净高按 `metrics` 校验 |
| `window` | `Blockout_Window` | `WindowSize` | 逐区白盒的**窗台板**（不填窗扇，3D 要能看见洞口）；只做视觉，不承载通行 |
| `door` | `Blockout_Box` | `BoxSize` | 逐区白盒新工具的**门板**（实体薄板，填在墙缺口里）；墙段是普通 `wall` |
| `cylinder` | `Blockout_Cylinder` | `CylinderSize` | 逐区白盒新工具的圆柱；AABB 是外接方盒，尺寸走同一套 bounds 纠偏 |
| `cone` | `Blockout_Cone` | `ConeSize` | 圆锥装饰；AABB 是外接方盒，尺寸走同一套 bounds 纠偏 |
| `cube` | `Blockout_Box` | `BoxSize` | 立方体装饰 |
| `porch` | `Blockout_Box` | `BoxSize` | 门廊出 **3 件**：顶板 1 + 柱 2（都是 `porch`）；洞口本身由墙段切开，不另出洞框 |
| `ledge` | `Blockout_Box` | `BoxSize` | 窄檐板，**可走**（进 `WALKABLE`），顶面 = `z + height` |
| `railing` | `Blockout_Railing` | 缩放兜底 | 栏杆不参与碰撞验收 |

> **剔除（2026-12-16；2026-12-17 加地板）**：新增 `cut`（2026-12-18 起只在左下操作条，不在装饰组）：墙面上的竖向矩形压到的墙 / 栏杆被挖掉重合的一块；`plane: 'floor'` 的水平矩形压到的房间 / 自定义房间 / 矩形平台 / 自定义平台地板（`kind: floor`）与装饰·平台 `deck` 的台板（`kind: platform`）整块板厚一起挖掉，移走 / 删除后恢复；绑定被剔构件所属的宿主（地板剔除的宿主可为 `deck`；山体缺口（3b-3b）的宿主是 `mountain`、不写 `plane`，由山体物化按 `mountain.cuts` 重算视觉网格与碰撞代理，不产出墙 / 栏杆 / 地板残件）。**`shape.kind = cut` 的剔除标记只给工作台编辑 / 点选用，构建包不导出、UE 不生成 actor、计划图不画**——墙 / 栏杆 / 地板的几何已经是剔除后的（残件仍是普通 `wall` / `railing` / `floor` / `platform`）；`KIND_MAP` 里保留 `cut` 一行只为跨语言枚举对齐，主循环跳过它。通道 / 桥 / 窄檐 / 楼梯的平台不参与地板剔除。
>
> **阶段 14 的新工具**：工作台「逐区白盒」左栏分**五类**：房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）/ 通道（通道 / 窄檐 / 桥梁 / 断桥）/ 门窗（门 / 门廊 / 窗户）/ 装饰（圆柱 / 圆锥 / 立方体 / 楼梯 / 平台 / 墙 / 栏杆；剔除在左下编辑操作条）/ 内容（14 种标记，画布上点一下落一个点）。**装饰·楼梯（2026-12-16；2026-12-17 改路径式，当晚支持连续多段 + 转角平台）**：像通道一样连续点起点 / 拐点，双击或 Enter 完成；`path` 至少 2 点、`width` 梯段宽、`stepHeight` 单级高（默认 18 cm）、`stepRun` 单级步长（默认 28 cm，默认坡度约 32.7°）、`mode` 直线 / 圆弧（`curveAngle` 默认 90°、`curveSide` 左 / 右）。**相邻线段转向只支持 90° / 180°**（同向直行并入上一段；斜角拒绝）。每段飞行分别算级数 = 该段飞行水平长度 ÷ 单级步长（取整），总升高 = 总级数 × 单级高；**每级实际踏面 = 该段水平长度 ÷ 该段级数，最后一级外沿落在最后点击的终点**（2026-12-17 再改）。**起点高度（2D / 3D 同口径）**：第一个点决定楼梯的起始高度——点中能站面就取该面的顶面作 `z`，点空 / 不是能站面才落回这一层地面。**3D 终点对高**：3D 里最后点中比起点高的能站面时，写 `riseTarget`（总升高 = 终点面 − 起点面）——总级数 = 总升高 ÷ 单级高（取整，至少 1 级、每段至少 1 级）按各段长度分摊，单级实高 = 总升高 ÷ 总级数，最上一级对齐终点高度；没点中更高的面就仍按步长算级数。多段时每段直线飞行物化成 1 件 `kind: stair`（首段 `body`、后续 `flight:i`，UE `Blockout_Stairs_Linear`）；每个转角另出一块水平 `kind: platform` 休息平台（90° = 梯宽 × 梯宽方块；180° 折返 = 梯宽 × 2 梯宽长方块，后一条梯往 `curveSide` 侧并排错开一个梯宽，默认左），平台顶 = 到此累计升高、是普通可走厚板；飞行在平台边缘各让半个梯宽收住。圆弧仅用于单段两点，按踏步边界拆成多段短直梯，每段仍是普通 `kind: stair` + 自己的 `obb`。每个 stair shape 带 **`stairSteps`**（这一段实际级数）：构建包 `primitives[]` 透传，`gen_ue_blockout` 用它设 `NumberOfSteps`（老数据没有 `stairSteps` 时仍按高差 ÷ 45 cm、至少 2 级兜底），工作台 3D 预览也用它画踏步。校验：新楼梯工具查单级高 ≤ `maxStep`（`STAIR_STEP_TOO_HIGH`），不套老的整体坡度规则。**装饰·平台（2026-12-16；2026-12-17 加支承形式）**：可走台板，物化成 1 件 `kind: platform`（`Blockout_Box`）；顶面 = z + height（默认 3 m）、底 = 顶 − thickness（`thickness ≤ height`），用来搭二层 / 夹层 / 高台。**自动落地支承**同属本工具：`base: "posts"`（默认）→ 四角各 1 件 `kind: cylinder`（`Blockout_Cylinder`，半径 0.15 m）从 z 到台板底；`base: "fill"` → 1 件 `kind: cube`（`Blockout_Box`）从 z 到台板底，平面四边各内收 0.4 m（小平台按 1/4 边夹住）。支承的普通 shapes 自动进构建包 / UE。两类都像立方体 / 圆锥一样落在承托面上就记 `host`（房间 / 平台 / 通道 / 桥 / 断桥 / 窄檐），跟着宿主移动 / 缩放 / 旋转 / 删除，**自身尺寸不随宿主缩放**；落点没面也照放（不挂载）。**楼梯的 3D 预览（2026-12-17）**：工作台 3D 把一件 `kind: stair` 按本地 +X 上行拼成真正的踏步造型；步数优先用 shape 的 `stairSteps`（新楼梯工具 = 实际级数），老数据没有时兜底为高差 ÷ 45 cm、至少 2 级；仍是一个可点选构件。UE 端照旧用 `Blockout_Stairs_Linear`（`NumberOfSteps` 用 `stairSteps`）。房间与通道的地面、墙、门窗板都已物化成普通 `shapes[]`；门 / 门廊 / 窗户挂到墙上时都按开口断墙（窗另留窗台段与过梁段），拖离后合回一段。**平台 = 没有墙的房间**（2026-12-12）：只物化一块 `kind: floor` 的地面，不带墙、不带门。**房间类型的基础高度按初始点击位置定**（2026-12-13：按下那一点下面有能站的面就取它的顶面，没有就按当前选中层的层底、再没有按 1F；坡道 / 楼梯这类斜面不算），其它新建工具仍由选中的那一层决定（落点下面有面就贴它的顶面，没有面就取同层平地面里最低的顶面 / 层带下限；坡道与楼梯这类斜面不算落点面，不会把空地上新建的房间拽到坡顶或楼梯顶）。**装饰五类（含独立栏杆）放置与拖动都优先贴地**（落在下面的地面 / 平台 / 桥 / 窄檐顶面，也可叠在已放的立方体 / 圆柱顶面），承托面属于哪个构件就挂给谁（房间类型 / 通道 / 桥 / 断桥 / 窄檐，`tools[].host`），宿主平移 / 升降 / 缩放 / 镜像 / 删除时装饰跟着走、**装饰自身尺寸不随宿主缩放**；落点下面没有承托面也能放（停在落点高度、不挂载）。参数在 `level.json` 的 `birdseye.tools[]` 里，**构建包与 UE 仍只读 `shapes[]`**，不认 `tools[]`（**TASK-064 / 3c 口径**：构建包新增 `waterBodies[]` / `waterGeometry` / `waterfalls` 三个水域集合（`waterGeometry` 是以水域编号为键的表）；**山体（3c）走 `primitives[]` 里 `kind == "mountain"` 的条目（带 `mesh` 视觉网格 + `collision` 碰撞代理 + `plan` + `mountain` 元数据），不再走方盒、不再有顶层 `mountains[]`**，形态见 §12）；旧图的 `doorway` / `window` / `door:1` 编组数据仍按普通 shape 生成。**单面墙换栏杆（2026-12-15）**：所有带墙的工具（房间 / 自定义房间 / 通道 / 装饰墙）的 `railingWalls` 让那一段墙不物化墙段，改出一条沿墙中线的 `kind: railing` 件（1 m 高，坡道跟着坡）；被换墙上的门窗 / 窄檐一起不物化，恢复为墙时回来。工作台的 3D 视图也把 `railing` 件按栅栏造型显示（立柱 + 三道横杆，与 `Blockout_Railing` 同款），数据仍是一件 `railing`。
> **天花板（2026-12-16；2026-12-23 加预览）**：工作台不手搭、`level.json` 的 `shapes` 里也没有它。`build_package.py` 在输出到引擎前为**每个房间（room / polyroom 工具）**在墙顶生成一块 `ceiling`：底 = 房间 `z + wallHeight`、厚 0.2 m 向上；矩形房间按自身 yaw（带 `obb`），自定义房间按外接矩形。它放在构建包 `ceilings[]`（并进 `packageHash`），生成脚本与冒烟读回时当普通方块；`validate_ue.py` 的向下探测跳过天花板 actor。老工程没有房间工具时不出 `ceilings` 字段，老包哈希不变。**工作台预览**：选中房间 / 自定义房间，在属性面板勾「显示天花板」→ 只在 3D 里按同一口径画一块（`tools[].showCeiling = true`，不写 `shapes`、不改构建包 / UE / 哈希）；默认关。
> **被隐藏的墙不物化**（房间 / 自定义房间 / 通道两侧，`tools[].hiddenWalls`；单独创建的墙不参与隐藏）：隐藏的那一面墙、连同上挂的门窗都不进 `shapes[]`，所以构建包与 UE 生成时天然没有它；恢复显示后重跑生成才会出现（旧墙由同 tag 清理，不会残留）。

> 契约不绑定具体蓝图名：脚本会按 `config.blockoutRoot` 找资产；属性名不符时按候选列表尝试，再不行退化为缩放，并在报告里标红。

**带 `obb` 的构件**：仍走 `Blockout_Box` + `BoxSize`，但尺寸 / 位置 / 朝向来自 `obb`——`BoxSize = obb.size × 100`、位置 = `obb.center × 100`、旋转 = `Rotator(roll, pitch, yaw)`（`roll` 可选、缺省 0）。`obb` 构件的**尺寸来自本地 `size`，不做基于世界 bounds 的尺寸纠偏**（旋转后世界包围盒 ≠ 本地尺寸，越纠越偏），只保留中心对齐。坡道若带 `obb`，不再套用 −90° 的坡向映射，朝向完全由 `pitch` / `yaw` 表达；三轴转过的装饰（2026-12-13）靠第三个角 `roll` 在引擎里摆出同样姿态。

**三类占位（`placeholders[]`，与图元同一次生成、同一个 tag）**：

> **旧机关占位口径已停用（2026-12-17）**：以下提到 `mechanism` / `device` 标记、机关原型 actor、机关模型外观的段落仅存档，不再执行。现行占位类及其来源以 `references/data-model.md` §3.20 与 `scripts/content-classes.json` 为准（现行 14 种标记；`mechanism` 占位类现在只服务 `challenge` 挑战标记，不再生成旧机关原型 actor）。

| `placeholder.class` | Blockout 蓝图 | 尺寸属性 | 说明 |
|---|---|---|---|
| `enemy` | `Blockout_Cylinder` | `CylinderSize` | 1×1×2 m 圆柱；颜色按六档（红 → 暗灰蓝） |
| `mechanism` | ~~`Blockout_Box`~~ | — | **TASK-048 起功能机关不再出方盒**，改为 spawn 原型 actor（见下）；基础机关里 TASK-049 接原型的四类同样 spawn 原型；跳板 / 攀爬 / 水面 / 风留 TASK-050，仍跳过 |
| `scene` | `Blockout_Cone` | `ConeSize` | 1.2×1.2×1.6 m 圆锥；地标青 / 视点黄 / 遮挡灰 / 收集四色 |

- 底面贴 `markers[].pos`（脚底），中心 = `pos.z + size.z/2`；尺寸同样走 bounds 纠偏。
- **碰撞按数据**（`placeholder.collide`，真值源 `content-classes.json`）：生成器按构建包 payload 的 `collide` 显式设 True / False，**保存态一律按注册表**：`enemy` 开（有体积、能挡路），`mechanism`（含 TASK-047 起的 `device`）/ `scene` / 未注册兜底 `other` 关。**编辑器里三类占位都会挡路**（Blockout 蓝图构造时开碰撞），所以**摆放机关占位时注意别堵通道**——占位只是标记，不要压在必经通道或门洞里；冒烟按期望值比对（`PLACEHOLDER_COLLIDES` = 应关却开、`PLACEHOLDER_NO_COLLIDE` = 应开却关），`validate_ue.py` 的向下探测跳过占位 actor。
- 命名 `{area}_PH_{class}_{id}`（如 `A2_PH_enemy_M5`）、文件夹 `WB/{area}/PH/{class}`；**不新增 tag**，沿用 `config.tag`，清理/回读同一条路径。
- 回读验"在不在 + 落点 XY + 碰撞是否符合 payload 期望"：包围盒会被编辑器图标撑大，冒烟不判占位尺寸；体积由 `probe_placeholder_collision.py` 用 `get_actor_bounds(True)` 读回（TASK-045 §6.5）。
- **已知限制（2026-12-13 实测）**：Blockout_* 蓝图的构建脚本在**重新打开关卡**时会把 actor 碰撞重新打开，所以「关碰撞」不是持久状态（保存态为关，编辑器重开后会被蓝图翻回开）。冒烟在 headless 里读到的是保存态；编辑器内实测看到的是开。

- **背景光照与地形受光（TASK-067 地形批 2b-3；3c 备注）**：**3c 起山体不再走 `WBTerrainMountain`**（改由构建包 `primitives[]` 山体条目的视觉网格 + 隐形碰撞代理生成，见 §12），背景光照 / 曝光 / 受光口径不变；本条的 TASK-067 实测数据属旧 `WBTerrainMountain` 路径，仅存档。`spawn_background_lighting` 改为每个非 dry-run 都按 label 幂等维护 4 个背景 actor（均不打 tag、放 `WB/_BG`，差异审计归「手摆 / 非生成 actor」桶，重复生成不堆叠）：`BG_DirectionalLight`（强度 6.0，俯角仍由 `flatten_tall_shadows` 压到 −84°）、`BG_SkyLight`（Movable + `real_time_capture=True`、强度 1.0、`light_color=(255,224,190)` 暖中性）、`BG_SkyAtmosphere`（没有它天空光捕获的是黑场景、环境光为 0）、`BG_PostProcess`（Unbound PostProcessVolume，`auto_exposure_bias=-1.5`，压住白盒过曝并把山体拉回图例灰）。实测：加天空大气 + 实时捕获天空光后，SW 近景山体由近黑变为约 RGB (78,85,89)（图例色 `#4b5158` = (75,81,88)）、全景两座山约 RGB (80,90,96)/(72,81,83)，全景白盒高光占比由 −1.0 EV 的 6.7% 降到 4.1%；河 / 瀑布仍可读。**已知限制**：地形网格当前没有顶点法线（DynamicMesh `VtxNormals 0`），引擎按固定 +Y 方向打光，所以山体没有逐面法线明暗；**尖顶山（MT_TEST_2）从 NE 看的近景（05 机位）可见面对所有场景光照（方向光 / 天空光 / 环境光 / 曝光偏置 / 补光）都几乎不变（约 RGB 30），属网格法线 / 引擎类层问题，场景侧改不动，按 TASK-067 §11 报主脑，未改引擎类**。
- **`text_render_color` 的坑**：5.9 实测只改属性不改几何时颜色**完全不生效**，必须再走一次
  `SetText`（并放在字体设置之后，否则中文掉回默认字体的方块）。

## 3. 尺寸与对齐

- 目标由 `aabb` 六个值确定，单位米。
- 生成步骤：`spawn → 设尺寸属性 → rerun construction → 读 bounds → 按比例纠偏 → 按 bounds 中心平移`。
- **`unreal.Rotator` 构造参数顺序是 (roll, pitch, yaw)**：yaw 放第三个参数。放错槽（如 `(0, yaw, 0)`）会让构件绕 pitch 侧躺，AABB 纠偏追错轴、尺寸越纠越偏（5.9 真机：坡道偏差 800 cm）。
- **`obb` 构件的朝向**：`roll` 落第一个参数、`pitch` 第二个、`yaw` 第三个，即 `Rotator(roll, pitch, yaw)`（`roll` 缺省 0，老数据行为不变）；`pitch` 为正是沿 yaw 方向抬升，`roll` 绕构件自身 X 轴翻滚。尺寸纠偏只对没有 `obb` 的构件生效。
- **5.9 的构造脚本重跑方法是单数 `rerun_construction_script`**（复数名不存在）；实验证实重跑**不清 actor 旋转**，spawn 时给对 yaw 即可，无需事后补转。坡向这类「AABB 恰好对上」的错误回读发现不了，要用射线测坡面角复验。
- **顶面 = 设计的 zmax**：地面块顶面必须正好落在设计高度，不允许"看起来差不多"。
- 偏差 > 2 cm 记为警告，> 10 cm 记为失败，都要回写报告。
- 吸附：默认 10 cm；鸟瞰图数据本身以 1 m 网格为主，脚本不做二次吸附，避免与设计数据不一致。

## 4. 命名、层级、标签

| 项 | 约定 | 可配置 |
|---|---|---|
| Actor 标签 | 构件 `<Area>_<Kind>_<Shape ID>`，如 `A2_wall_S12`；占位 `<Area>_PH_<Class>_<Marker ID>`，如 `A2_PH_enemy_M5`；默认模板 `{area}_{kind}_{id}`（占位的 kind 位写 `PH_<class>`），`id` 取自 `birdseye.shapes[].id` / `markers[].id`（缺 id 时退化为三位序号） | `naming.labelTemplate` |
| Outliner 文件夹 | 构件 `WB/<Area>/<Kind>`，如 `WB/A2/wall`；占位 `WB/<Area>/PH/<Class>`，如 `WB/A2/PH/enemy` | `naming.folderTemplate` |
| PlayerStart（P0-4） | 主出生点 `<Area>_PlayerStart_<Spawn ID>`（同一模板，kind 位写 `PlayerStart`、id 取主 spawn 的 `marker.id`），如 `A1_PlayerStart_M1`；文件夹 `WB/<Area>/PlayerStart`；额外 tag `LW_PLAYER_START` | 同命名模板 |
| 生成标签 | `<tag>`（默认 `LW_GEN`；10 用 `LW_GEN_L0`，14 用 `LW_GEN_A<区>`）、`LW_BATCH_<时间戳>`、`LW_LEVEL_<关卡号>`；山体（可见网格 + 隐形代理）改打独立 tag `LW_GEN_MOUNTAIN`（见 §12） | `tag` |
| 关卡资产 | `/Game/Whitebox/L_WB_<关卡号>` | `levelPath` |
| 数据目录 | `<工程>/BuildWhiteboxTool/`（`level.json` 与报告都在这里；设计文档在 `<工程>/design/`） | — |

`config.tag` 是幂等清理的唯一依据（默认 `LW_GEN`；阶段 tag 见 §0）：重跑脚本只删带**本轮 tag** 的 actor，不碰手工摆放的内容与其它阶段的构件。回读脚本同口径：`ue_smoke_check.py` 按 `config.tag` 过滤；`validate_ue.py` / `drift_ue.py` 认 `LW_GEN` 前缀（几何与差异审计跨阶段）。山体 actor（可见网格 + 隐形代理）只打 `LW_GEN_MOUNTAIN`、**不打 `config.tag`**，由 `clear_generated` 一并清、由三个脚本单独分桶。

## 5. 材质与图例

每个构件按 `legend[kind].color` 设置 `BlockoutMaterialColor` 与更暗的 `BlockoutMaterialTopColor`。

| 类型 | 默认色 | 含义 |
|---|---|---|
| platform / floor | 近白暖灰（`#eae7e1` / `#dedbd3`） | 可走面，越亮越明确能站 |
| ledge / bridge | 暖灰 / 冷白灰（`#cdc8bf` / `#c6cfd8`） | 窄檐、桥：仍是可走面，明度比地面低一档 |
| wall / railing / prop | 中性冷灰（`#737d88` / `#5a636d` / `#49515a`） | 墙体与阻挡：越暗越是"过不去" |
| ramp / stair | 暖沙（`#d2c2a5` / `#b3a384`） | 垂直连通，看到暖色就是"往上走" |
| doorway / window | 青（`#3f8f9c` / `#79a8b8`） | 通行口 / 视觉口 |
| door / porch | 灰褐 / 暖深灰（`#8a7b6e` / `#8a7a64`） | 装饰门（不可交互；可开合的机关门走机关线）/ 门廊 |
| cylinder / cone / cube | 冷灰三档（`#6b757f` / `#555e68` / `#616b75`） | 待替换的装饰体块 |
| ceiling | 中冷灰（`#aab1ba`） | 房间天花板：只在输出构建包时按房间墙顶生成，不手搭 |

颜色不是美术，是**图例**：跑关时必须一眼看出哪里能走、哪里是墙、哪里是占位。**结构件只用中性灰的明度分级**（能走的亮、挡人的暗），颜色只留给门洞 / 窗 / 门这几处功能件；不再给每个类别一个饱和色，避免整个关卡变成调色盘。

## 6. 装饰地形

- **3c 山体工具（`birdseye.tools[].type = "mountain"`）不走本节**：它是构建包 `primitives[]` 里的三角网格（`mesh` 视觉 + `collision` 隐形碰撞代理），不是 Landscape 高度图，见 §12。
- 只有**装饰与视野调整**能用 Landscape；可走面 100% 用 Blockout。
- 导入 `terrain/heightmap.png` 后必须：**关闭玩家碰撞**（或自定义 Collision Profile），并在可走区边界补 Blockout 挡墙。
- 地形不参与导航，不承载触发器，不做可站立平台。
- 交界处检查：穿模、悬空、Z-fighting、缝。
- 高度图生成：`scripts/gen_terrain.py`（16-bit PNG，纯标准库，无第三方依赖）。

## 7. 生成流程

1. **优先读构建包**：`BuildWhiteboxTool/<编号>_构建包.json`（`scripts/build_package.py` 生成，引擎无关、带 `packageHash`）；没有包才回退读 `level.json`。两条路都要确认 P0 为 0。**默认包落后于 `level.json`（`sourceVersion` ≠ `meta.version`，即保存过没重出包）时读 `level.json` 并警告**——否则隐藏的墙 / 移过的房间会被旧包原样建回来；显式指定的包（`config.buildPackage` / `LW_BUILD_PACKAGE`）照读，不判新旧。
2. **确认本轮阶段与 tag**：10 → `LW_GEN_L0`；14 → `LW_GEN_A<区>`。写进 `config.tag`（或 MCP 调用的等价参数）。
3. 备份现有关卡：跑 `scripts/backup_level.py`（→ `/Game/Whitebox/_Backup/<关卡名>_<时间戳>`，并在 `BuildWhiteboxTool/backup/_备份记录.json` 追加一行）。**备份失败不许开始生成。**
4. 打开/新建关卡（默认**普通关卡**，不用 World Partition）。
5. 清理上一批**同 tag** 的构件（MCP 路径：先读这关已有的该 tag actor，再删；别按名字猜）。**不许清别的阶段的 tag。**
6. 按图元顺序生成，记录每个构件的成功/失败（MCP 路径按区域分批，每批读回一次）。10 只生成 §0 列的可走面/墙/高差/门洞；14 只生成该区。
7. 保存关卡。
8. 写报告：`<编号>_白盒报告.md` 里按阶段分节，含批次号、数量、警告、错误、耗时、tag、**数据来源与 `packageHash`**、`level.json` 版本；MCP 路径额外记探测到的工具集名与实例信息（引擎版本 / 项目名）。

**回滚**：删除带本轮 tag 的 actor；或用改前备份覆盖关卡。回滚不会动别的阶段。

### 7.1 触发区

- **触发区（TASK-051-B，仍保留）**：`triggerZones[]` 生成 `AWBTriggerZone`（label `{areaId}_TRIG_{id}`、空体积不挡人、tag `LW_GEN`）。玩家进区求值一次条件 → 按 `order` 依次调目标 `ApplyTrigger()`；条件只认 `key`，目标只认 `zone` / `summon` / `show` / `audio`（`show` / `audio` 跳过并计 `SkippedTargetCount`）；条件不满足计 `BlockedCount`，按 label 找不到目标计 `UnresolvedTargetCount`。

## 8. 冒烟测试（首次接入必须做）

**自动**（推荐；Python 路径，headless 也能跑）：

```powershell
# 1) 出构建包（引擎无关，两个引擎读同一份）
python <skill>/scripts/build_package.py <项目>/BuildWhiteboxTool/L01_Level.json

# 2) 备份关卡片（失败就别继续）
UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript `
  -script="<skill>/scripts/backup_level.py" -unattended -nosplash -nop4

# 3) 生成（有构建包读包，没有才回退 level.json）
UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript `
  -script="<skill>/scripts/gen_ue_blockout.py" -unattended -nosplash -nop4

# 4) 回读校验：数量 / 命名 / 包围盒尺寸与中心（容差 5 cm）
UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript `
  -script="<skill>/scripts/ue_smoke_check.py" -unattended -nosplash -nop4
```

结果看 `BuildWhiteboxTool/<编号>_冒烟报告.md`；失败会抛异常让 commandlet 返回非 0。
冒烟按 `config.tag` 过滤：跑之前确认 config 的 tag 与本轮阶段一致（10 `LW_GEN_L0` / 14 `LW_GEN_A<区>`），否则会报 0 构件。

**MCP 路径**（与上面的检查项相同，只是换成 agent 读回）：

1. `list_toolsets` → `describe_toolset` 找到「读 actor / 包围盒」的工具集，确认字段里有位置与尺寸。
2. 按**本轮 tag** 过滤读回 actor 列表，核对**数量**与**命名**（`<Area>_<Kind>_<Shape ID>`）与 Outliner 文件夹（`WB/<Area>/<Kind>`）。
3. 逐个读包围盒，与 `level.json` 的 `aabb` 比对：尺寸与中心容差 5 cm，顶面高度按 §3 判 2 cm / 10 cm。
4. 截图落盘（`BuildWhiteboxTool/shots/`），确认图例配色、可走面连续、门洞无遮挡。
5. 结果写进 `<编号>_冒烟报告.md`，并在里面注明「MCP 路径 + 探测到的工具集名 + 实例信息」。

**手动**（编辑器内，第一次接入仍需看一眼）：

1. `env_check.py` 全绿（PythonScriptPlugin 必需）。
2. 生成 3 个构件：一个 floor、一个 wall、一个 doorway。
3. 编辑器里检查：尺寸对不对、顶面高度对不对、标签与文件夹对不对。
4. 重跑一次脚本：构件数量不变（幂等）。
5. 保存关卡，重开工程，构件仍在。
6. 再跑 `validate_ue.py`，确认采样正常。

## 9. 常见失败

| 现象 | 原因 | 处理 |
|---|---|---|
| `加载 Blockout 蓝图失败` | 插件未启用或资产路径变了 | 确认 `.uproject` 与 `config.blockoutRoot` |
| 生成后尺寸不对 | 属性名/单位不符 | 看报告警告；改 `KIND_MAP` 或退化为缩放 |
| 重跑后构件翻倍 | tag 没写进去 | 检查 `actor.tags`；临时靠标签前缀清理 |
| 保存失败 | 版本控制/只读 | 先 checkout，或 Save As 到可写目录 |
| 关卡新建失败 | 已存在同名资产或 WP 限制 | 换 `levelPath`，或手动新建空关卡 |
| MCP 生成后数量翻倍 | 该批 `LW_GEN` 没写进 tag，或没先读再删 | 停手，先读回现有 actor；按 tag 清理后重跑，别盲目再生成一批 |
| MCP 生成尺寸不对 | 工具集里的尺寸参数是缩放还是绝对尺寸没确认 | 先 `describe_tools` 看 schema 与单位，再按 bounds 纠偏 |
| MCP 调用超时 | 单次生成太多构件 | 按区域拆批、每批 ≤ 50 个构件，读完回执再下一批 |

## 10. 光源生成（TASK-060 批 2）

`gen_ue_blockout.py` 除构件 / 占位 / 机关 / 触发区 / 文字外，还会读构建包顶层 `lights[]` 生成场景光源
（**只读构建包**；读 `level.json` 回退时没有 `lights[]` 不生成，也不再读 `scripts/light-types.json`）。

- **数据源**：构建包 `lights[]`（`build_package.py` 产出，光参数 `light.intensityCd / color[0–255] / rangeM`
  已合并类型表默认与关卡 attrs 覆盖）。引擎侧不做二次类型 / 样式过滤；模型不认识的灯记入报告 `errors` 并继续其它灯。
- **摆放**：`pos` 是地面 / 墙基落点（米）；`rot` 为朝向（度，0 = +X、逆时针为正）→ 直接作为 UE yaw。
  地面灯 actor 在 `pos × 100`；**壁灯安装高度 = `pos.z + mountHeightM`**，模型锚点为 `wall-bottom-center`
  （本地 X 从墙面 +X 伸出），**不按底面中心回正**。壁灯点光源偏移沿本地 +X 随 yaw 旋转。
- **模型**：按 `model` 从模型库 `model-library/builtin/<id>/model.glb` 导入为 StaticMesh，沿用批 0 做法
  （每模型独立子目录 `/Game/Whitebox/ModelLibrary/<safe>` + 确认取到 StaticMesh）。
- **发光**：模型自发光材质槽（名字带 `glow`）换 `M_LightGlow_Warm` / `M_LightGlow_Orange`
  （`/Game/Whitebox/ModelLibrary/Materials`，Emissive = base × 5）；点光源 `PointLight`：
  `intensity_units = CANDELAS`、`intensity = light.intensityCd`、`attenuation_radius = rangeM × 100`、
  `light_color` 用关键字参数 `unreal.Color(r=, g=, b=, a=255)`（位置参数顺序是 b,g,r,a）。
- **碰撞**：模型 actor 一律 `NO_COLLISION`；`blocks = true` 时另加隐藏 `BlockAll` 碰撞盒
  （尺寸口径沿用批 0：路灯立柱 `0.32×0.32×3.60` 偏移 `(-0.30, 0, 1.80)`；矮柱灯 `0.50×0.50×0.80` 偏移 `(0, 0, 0.40)`；
  篝火 `1.00×1.00×0.60` 偏移 `(0, 0, 0.30)`；偏移随 yaw 旋转）。壁灯 `blocks = false`，不加碰撞盒。
- **幂等**：光源 actor（模型 `LIGHT_<id>`、点光源 `LIGHT_src_<id>`、碰撞盒 `LIGHT_col_<id>`）统一打独立 tag
  `LW_GEN_LIGHT`（另带 `LW_BATCH_<批次>` / `LW_LEVEL_<关卡号>`）；每次生成先删带 `LW_GEN_LIGHT` 的旧光源再重建，
  **不碰** `config.tag`（`LW_GEN` / `LW_GEN_L0` 等）的既有生成物。
- **回读报告**：默认写到构建包同目录 `<关卡号>_光源报告.json`（可用环境变量 `LW_LIGHT_REPORT` 覆盖路径）；包含
  `packageLights`（构建包灯数）/ `generated`（引擎生成数）/ `cleared` 与逐灯读回的落点、yaw、网格、自发光槽、
  点光源参数、碰撞盒范围 / 可见性。
- **验证关口**：正式关卡**不沿用**批 0 样品关的暗色舞台材质与固定曝光后处理。

## 11. 光源校验与差异审计（TASK-061 批 3）

- **单列一栏**：`validate_ue.py` / `drift_ue.py` 显式识别 tag **精确等于** `LW_GEN_LIGHT` 的 actor 归「光源」；模型 `LIGHT_<id>` / 点光源 `LIGHT_src_<id>` / 碰撞盒 `LIGHT_col_<id>` 三类分开计数。光源不计入既有生成物数量、`actorLimit` 预算、`byKind`；drift 里不进「新增」差异、不进「手摆」。无灯关卡报告除新增的「光源」栏（计数 0）外与改前逐项一致。
- **几何采样跳过光源**：`validate_ue.py` 可走面向下探测的 ignore 列表追加光源 actor——模型无碰撞，`blocks=true` 的隐藏碰撞盒是刻意挡路体；不跳过会把正常地板误报成 `FLOOR_HEIGHT` / `FLOOR_NOT_GENERATED`。
- **全量汇总（只读、离机）**：`scripts/light_report.py`
  `python scripts/light_report.py --package <构建包.json> --light-report <关卡号>_光源报告.json [--verify <全量实测.json>] --out <汇总.json> [--md <汇总.md>]`
  产出：总数与分类计数、每盏 `rangeM` 与引擎回读 `attenuation_radius`（一致性核对）、**总影响面**（水平投影圆并集：以引擎回读点光源 `(x, y)` 为圆心、`rangeM` 为半径，在并集外接矩形内按 0.1 m 格点中心采样求面积，并给并集包围盒与单圆面积之和；算法写进报告）、`--verify` 的碰撞射线（不挡路）与壁灯贴墙（`faceDeltaCm` / `penetrationCm` / 底面高度）摘要。
- **口径限制**：报告只写当前数量 / 照射范围 / 影响面，**不附数量评估或性能结论**（用户 Q2）；光源报告保持独立文件（`<关卡号>_光源报告.json` + 批 3 汇总报告），**不并入白盒总报告**（Q3）。
- **实测 / 截图做法**：沿用 `tasks/verify/TASK-060/verify_lights.py`（`line_trace_single` 碰撞射线 + 模型 `get_actor_bounds(False)` 贴墙读数 + `take_high_res_screenshot`）；引擎内实测用 `UnrealEditor-Cmd.exe <项目>.uproject -ExecCmds="py <脚本>" -AllowCommandletRendering -unattended`，生成用 `-run=pythonscript -script=gen_ue_blockout.py -AllowCommandletRendering`。

## 12. 地形（山体）引擎侧表现（山体走网格路径；水景 / 瀑布不生成到 UE）

**山体（3c 重做）走构件网格路径**：构建包 `primitives[]` 里 `kind == "mountain"` 的条目带
`mesh`（视觉网格）+ `collision`（碰撞代理）+ `plan` + `mountain` 元数据，由 `gen_ue_blockout.py` 的
`place_shape → place_mesh_shape` 生成。**每座山 = 2 个 actor**：

| actor | 网格资产（`/Game/Whitebox/<关卡>/Mesh/`） | 碰撞 | 可见 / 投影 | 导航 | 标签 |
|---|---|---|---|---|---|
| 可见网格（label 沿用 `naming.labelTemplate`，`{area}_mountain_{id}`） | `SM_mountain_<id>`（几何 = `mesh`） | **`NoCollision`**（`set_collision_enabled(NO_COLLISION)` + `set_actor_enable_collision(False)`） | 可见、正常投影 | 不参与导航（`can_ever_affect_navigation=False`） | `LW_GEN_MOUNTAIN` |
| 隐形碰撞代理（label `{可见 label}_COL`） | `SM_mountain_<id>_COL`（几何 = `collision`） | **`BlockAll` + `QUERY_AND_PHYSICS`**（`set_collision_profile_name("BlockAll")`、`set_collision_enabled(QUERY_AND_PHYSICS)`、`set_actor_enable_collision(True)`） | `set_visibility(False, True)`、`hidden_in_game=True`、`cast_shadow=False`、`affect_distance_field_lighting=False`、`set_actor_hidden_in_game(True)` | 不参与导航 | `LW_GEN_MOUNTAIN` |

- **可见网格必须关碰撞**：视觉网格的部件顶面是平的，若带碰撞玩家就能站上去，直接违背「山石只作阻挡，
  不能站、不能爬」；阻挡完全交给隐形代理。
- **代理 = 部件网格 + 55° 帐篷顶盖**：每个可站面连通组盖一个坡度恰为 55° 的帐篷，保证代理上没有任何
  ≤45° 的朝上可站面（角色爬不上去）。帐篷会带来**不可见的额外碰撞体积**（比视觉网格高 / 外扩一点），
  属刻意设计，不是穿模。
- 两个 actor 都打独立 tag **精确** `LW_GEN_MOUNTAIN`（另带 `LW_BATCH_<batch>` / `LW_LEVEL_<levelId>`），
  **不打 `config.tag`**（不进冒烟 `actors` / `total_expected` 与 `LW_GEN` 基线）；重跑清理
  `clear_generated` 认 `LW_GEN_MOUNTAIN` 一并清掉，幂等。旧 `WBTerrainMountain` 山体路径已退役。
- **构建包读回补充**：`level_source.load_package` 归一化 shapes 只透传 `mesh` / `plan`；`gen_ue_blockout`
  与 `ue_smoke_check` 再从包原文件 `primitives[]` 按 id 补 `collision` / `mountain`（与
  `lights_from_package` 同一做法，不改包、不改 `level_source`）。
- 颜色：山体图例色仍为 `legend.mountain`（缺省 `#4b5158`，构建包 `legend` 带出）。

**水景 / 瀑布不生成到 UE**：工作台保留水域数据（`waterBodies[]`）与 2D / 3D 只读预览，但生成脚本不再把水 / 瀑布生成到引擎，冒烟检查也不再核对水 / 瀑布 actor；山体等其他地形的生成与校验口径不变。

- 生成脚本 `gen_ue_blockout.py` 的 `place_terrain` 直接跳过（不 spawn、不清理）。
- 冒烟 `ue_smoke_check.py` 的 `check_terrain` 直接跳过，不报水 / 瀑布相关项。
- 构建包里的水域数据（`waterBodies[]` / `waterGeometry{}` / `waterfalls[]`）仍按数据侧口径保留，供工作台只读预览与数据校验使用。

  **山体**独立 `check_mountains`：按 `LW_GEN_MOUNTAIN` 找每座山的可见网格 + `_COL` 代理，核对数量 / 缺失 / 多出（P0 `MOUNTAIN_COUNT_MISMATCH` / `MISSING_MOUNTAIN` / `EXTRA_MOUNTAIN`）、
  可见网格 `NoCollision` + 资产名 `SM_mountain_<id>`（P1 `MOUNTAIN_VISIBLE_COLLISION` / `MOUNTAIN_ASSET_MISMATCH`）、代理 `QueryAndPhysics` + profile `BlockAll` + 隐藏 + 不投影 + 不参与导航
  + 资产名 `SM_mountain_<id>_COL`（P1 `MOUNTAIN_PROXY_COLLISION` / `MOUNTAIN_PROXY_PROFILE` / `MOUNTAIN_PROXY_VISIBLE` / `MOUNTAIN_PROXY_SHADOW` / `MOUNTAIN_PROXY_NAV`）、包内 `mesh` / `collision` 非空
  （P1 `MOUNTAIN_MESH_MISSING` / `MOUNTAIN_COLLISION_MISSING`）。`ok` 判据与现有 7 类字段不动。
- `drift_ue.py`：`is_terrain_record`（tag 精确 `LW_GEN_TERRAIN`）单独一桶 `terrain`、`is_mountain_record`（tag 精确 `LW_GEN_MOUNTAIN`）单独一桶 `mountains`，
  都不进 `generated` / `by_label` → 不报 `added`、不进手摆；`baseline_index` 跳过 `kind == "mountain"`。
- `validate_ue.py`：`is_terrain` / `is_mountain` 排除出 `generated` / `byKind` / actorLimit 预算，并追加进 `sample_floor` 的 ignore 列表
  （山体隐形代理 BlockAll 会挡射线，不跳过会把楼板误判成 `FLOOR_HEIGHT`）；`sample_terrain`（只认 Landscape）不动。

## 13. 白盒生成收尾（P0-4）

### 13.1 按 `spawn` 标记载入 PlayerStart

- **主出生点规则（写死、稳定、不改数据形状）**：`birdseye.markers` 数组中**第一条 `kind: "spawn"`** 的标记（按数据数组顺序取，不看 id 大小 / 区域）。多个 spawn 只给这一个生成 PlayerStart，其余列进报告 `playerStart.spawnIds` 备查。规则常量在 `level_source.PLAYER_START_PRIMARY_RULE`，生成与冒烟共用。
- **位置与朝向**：位置 = 标记 `pos` ×100 cm（x/y/z 全带，z 不抬胶囊半高）；`facing` 度、0=+X、逆时针为正，与仓库 `rot` / `obb.yaw` 同号，**直接作为 UE yaw**（`Rotator(0, 0, yaw)`）。没写 `facing` 按 0°。
- **命名 / tag**：label 沿用 `naming.labelTemplate`（kind 位 `PlayerStart`、id 取 `marker.id`），folder `WB/<Area>/PlayerStart`；打 `config.tag` + `LW_BATCH_<batch>` + `LW_LEVEL_<levelId>` + 额外稳定 tag `LW_PLAYER_START`。
- **重跑幂等**：非 dry-run 先按 `config.tag` 清旧批次（`clear_generated` 会删掉带 config.tag 的旧 PlayerStart）；`ensure_player_start` 再按 `LW_PLAYER_START` / 同 label 找旧的那一个（如 `deleteBeforeGenerate=false` 留下的），新 actor 成功设置后才删旧的。**任何时刻只留一个**，label 不变、位置 / yaw 跟随本次主 spawn。**dry-run 只解析、不 spawn**（`playerStart.generated: 0`、`skipped: "dry_run"`）。
- 读构建包时包本身没有 markers / tools / areas / routes（不改包形状）：按 `config.levelJson` / `LW_LEVEL_JSON` 补读侧边 `level.json`（`level_source.full_level_doc`）。
- `validate_ue.py` 的向下探测跳过 PlayerStart（不是可走几何），`generated` / `byKind` 不计它，单独记 `playerStartActors`；`drift_ue.py` 按 `LW_PLAYER_START` 把它单列 `playerStarts`，不进「新增」差异、不进手摆。

### 13.2 报告可信（生成 / 冒烟 / 几何校验）

- **白盒生成报告** `<编号>_白盒报告.json/.md` 新增：`status`（`passed` / `failed` / `dry_run`）、`ok`（只有 `passed` 为 true）、`error`（第一条错误）、`batch`；md 第 4 行写 `- 结果：通过 / 失败 / dry-run（只解析，未生成）`，失败时 `## 错误` 列原因。`write_report` 只要 `_errors` 非空就写 `failed`，不会写成成功。
- **生成异常也写本次失败报告**：`main` 的异常路径 `write_failure_report` 用当次 `batch` + 异常原因覆盖同一路径的 `.json` 和 `.md`（`status: failed`, `ok: false`, `error`），不让上一批的「通过」留在原处当本次结果。连关卡号都拿不到时，扫 `BuildWhiteboxTool/`（或 `LW_CONFIG` 所在目录）里已有的 `*_白盒报告.json` 全部覆盖。
- **生成报告 `playerStart`**：`expected`（0/1）、`generated`（本次实际生成数）、`id` / `areaId` / `label` / `locationCm` / `yaw` / `facing` / `spawnCount` / `spawnIds` / `rule`；失败另有 `error`。md 单独一行写数量、主出生点、yaw 与规则。

### 13.3 未物化的可选区 / 未接通的通道单列

`<编号>_白盒报告.json` 顶层 `unmaterialized`（md 固定小节 `## 未物化的可选区 / 未接通的通道`）：

- `optionalAreas[]`：不在 `routes[kind=main].areas` 里、且在 `birdseye.shapes` 里**一个可走面都没有**（`floor` / `platform` / `bridge` / `ramp` / `stair` / `ledge`）的区（`id` / `name` / `kind` / `shapeCount` / `walkableCount`）。
- `mainRouteUnbuiltAreas[]`：主线路线里同样没有可走面的区（更严重，单独列）。
- `unconnectedChannels[]`：`birdseye.tools[]` 中 `corridor` / `bridge` 的某个端点没有锚到房间 / 平台（`endAnchor` 缺失、该位为 `null` 或不是对象）：`id` / `type` / `areaId` / `unconnectedEnds`（`start` / `end`）。**断桥 `brokenbridge` 的断端是设计意图，不列。**
- 这些**只单列、不算已建好**，不计入上面的 `generated` 数量，也不是新的失败码；实际项目数据中曾得到过未物化可选区与未接通通道（如 corridor 终点 / bridge 两端）的情形。

### 13.4 冒烟与几何校验的口径

- **冒烟** `ue_smoke_check.py` 的期望从同一份 `level_source.player_start_spec` 取：`total_expected` 增加 PlayerStart，`playerStarts: {actors, expected}` 单列；缺 → P0 `MISSING_PLAYER_START`；重复 → P1 `DUPLICATE_PLAYER_START`；位置偏差 > 5 cm → P1 `PLAYER_START_POSITION_MISMATCH`；读不到位置 → P1 `PLAYER_START_POSITION_UNREADABLE`；yaw 偏差 > 0.5° → P1 `PLAYER_START_ROTATION_MISMATCH`；读不到 yaw → P1 `PLAYER_START_ROTATION_UNREADABLE`；多出不在期望里的 `LW_PLAYER_START` → P1 `EXTRA_PLAYER_START`。报告加 `status` / `batch` / `startedAt` / `playerStarts`，md 的 `- 结果：` 是「通过 / 失败」。
- **冒烟异常报告**：`main` 异常时 `write_failure_report` 用当次 batch 覆盖同一路径 `.json` / `.md`（`status: failed`, `ok: false`, `error`），md 写 `- 结果：失败（异常）`；验证不通过抛 `RuntimeError` 前已写好失败报告。
- **`validate_ue.py` 不许把「没验」写成「通过」**：报告加 `status`（`passed` / `failed` / `unverified` / `error`）、`ok`、`verified`、`reason`（`TRACE_UNAVAILABLE` / `NO_SAMPLES` / 空）、`batch`、`traceUnavailable`、`traceCalls`、`traceNullResults`、`traceUsableResults`、`probedPoints`、`playerStartActors`。`traceRan = traceUsableResults > 0`（拿到可读 HitResult 才算跑了）；`verified = usable > 0 且 有效采样点（samples + terrainSamples）> 0`；只有 `verified` 且无 P0/P1 才是 `passed` / `ok: true`。射线返回 None（`traceUnavailable`）或采样 0 点时 `ok: false`、`status: "unverified"`，md 的 `- 结论：未执行 / 未验证`，**不出现「通过」或「没有发现几何问题」**；全为 None 的假洞仍按原口径撤掉。异常写 `status: "error"` 覆盖 `.json` / `.md`（带 batch 与 error）。

## 14. 概念图 3D UI（2026-12-22，用户验收工作台后接入）

- **输入**：`build_package.py` 把 `birdseye.markers[]` 里 `kind: "concept"` 的标记写成顶层 `concepts[]`（有才进包 / 进 `packageHash`，老关卡包逐字不变）。每条：`id / areaId / pos（米）/ bubbleId / label / image / missing / widthM / heightM / liftM / yaw`。`image` 是相对 `BuildWhiteboxTool/` 的图库路径；`heightM` 按原图比例从 `widthM` 算（缺图按 16:9）；图或气泡被删 → `missing: true`，仍进包。
- **立牌类**：`scripts/ue_templates/WBConceptCardActor.h/.cpp`。每个工程第一次用先跑 `python scripts/install_ue_concept_card.py --project-dir <工程>`（拷进工程 `Source/<模块>/` 并编 `<模块>Editor`；幂等）。生成器按 `.uproject` 的模块名找 `/Script/<模块>.WBConceptCardActor`，找不到就报错并提示上面这条命令。
- **生成**：`gen_ue_blockout.py` 的 `spawn_concept_cards` 对每条 `concepts[]` 生成一个 actor：label `CONCEPT_<区>_<id>`、folder `WB/<区>/CONCEPT`、打 `config.tag`（与普通构件同一轮清 / 建，重跑幂等）；位置 = 标记 pos ×100，中心再加 `liftM` 与 `heightM/2`。报告新增 `conceptCards`：`expected / generated / missing / dryRun / rows`（含中心、宽高、纹理、是否缺图）。
- **显示**：纹理导入 `/Game/Whitebox/ConceptCards/T_Concept_<关>_<id>`（`replace_existing`，换图重跑即更新）；父材质优先 `config.conceptCardMaterial / mechTextMaterial / LabelText_M`（`TextTex` 参数；Unlit + Translucent + 两面），没有就建 `/Game/Whitebox/ConceptCards/M_ConceptCard`。**只有图片本身、无边框、不受光、被墙正常遮挡（材质深度测试）；无碰撞、无投影、不参与导航、不挡路**。缺图用内嵌的 16:9「【引用图片已删除】」占位卡 `T_Concept_<关>_Missing`；重跑先清旧 actor，不会留旧图。
- **朝向**：试玩 / 运行时 `Tick → FacePlayer()` 每帧只绕竖轴转向玩家镜头，`local Y` 恒为世界向上（不跟镜头俯仰 / 翻滚）；静止编辑器状态按 `concept_yaw`。`/Engine/BasicShapes/Plane` 的 V 方向与图片上下相反，Plane 局部 Y 用负缩放把图翻正（已验证文字不倒置）。
- **验证（示例测试关卡）**：2 条（1 真图宽 3 m、1 缺图宽 2 m）生成成功；回读包围盒 300×168.8 cm / 200×112.5 cm，`NO_COLLISION`、不投影；父材质 `LabelText_M` 为 `BLEND_TRANSLUCENT / MSM_UNLIT / two_sided=True / disable_depth_test=False`。PIE 里从西 / 东 / 南三个方向看，法线分别朝镜头 (1,0,0) / (-1,0,0) / (0,1,0)，local Y 始终 (0,0,1)，碰撞始终 `NO_COLLISION`；正面截图确认图片正立不镜像、缺图卡出现。
