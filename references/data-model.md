# level.json 数据模型 v1

> **2026-12-31 怪物设计记录与投放点关联（用户逐条拍板，优先于下文旧说法）**：① `monsterDesigns[]` 扩成**完整怪物设计记录** `{name, tier, attackType, activePassive?, bodySize?, trait?, note?, moveMode?, duties?, abilityLockNote?, image?, modelRef?, animRef?}`：`name` trim 后非空且全局唯一；`tier`（六档）、`attackType`（`ranged` / `melee` / `summon`）必填；`activePassive` 可空；`bodySize` 可空（缺省 `t1`）；`moveMode`（`ground` / `fly` / `climb` / `swim`，缺省 `ground`）**只在设计里，不参与任何几何校验、投放点没有这个字段**；`duties` 是**多选数组**（`guide` 引导 / `show` 演出 / `escort` 护援 / `drive` 驱赶 / `ability_lock` 能力锁 / `teach` 教学），含 `ability_lock` 时 `abilityLockNote` 必填；`image`（相对工程根的路径）/ `modelRef` / `animRef`（资源引用，本次不消费）只要求是字符串。字段表见 §3.6.3。② **六档投放点必须关联设计**：`ref` 按名字（trim 精确匹配）在 `monsterDesigns` 里找不到 → P1 `CONTENT_MOB_REF_UNKNOWN`；`tier` / `attackType` / `activePassive` / `bodySize` **跟随设计**，投放点写了与设计不同的值 → P1 `CONTENT_MOB_DESIGN_MISMATCH`（消息列出不一致字段名）。③ `dutyType`（单值）**废弃** → 投放点改 `duties`（字符串数组，可空；空 = 继承设计的 `duties`，数组不是数组报 P1 `CONTENT_DUTIES_BAD`、含未知值报 P1 `CONTENT_DUTY_UNKNOWN`）；投放点 `abilityLockNote` 可空，空 = 继承设计。`CONTENT_DUTY_TYPE_UNKNOWN` 删除。④ **陷阱怪**（`role:"trap"`）与六档投放点同口径：必须有 `tier`、必须关联设计；原「陷阱怪不填 tier」特例与 `CONTENT_TRAP_TIER_UNUSED` 废除。⑤ **触发召唤点**（`tier:"trigger_summon"`）**豁免**：不参与关联、不算未关联，现有校验分支不变。⑥ **载入迁移**（`scripts/level_migrate.py` 的 `migrate_monster_designs`，与工作台同口径）：设计缺 `attackType` → 补 `"melee"`（**不做任何标记**）；投放点 `dutyType` → `duties: [该值]` 并删除 `dutyType`（已有 `duties` 保留并去重合并）。⑦ 校验码：新增 `MONSTER_DESIGN_BAD` / `CONTENT_MOB_REF_UNKNOWN` / `CONTENT_MOB_DESIGN_MISMATCH` / `CONTENT_DUTIES_BAD` / `CONTENT_DUTY_UNKNOWN` / `CONTENT_DUTIES_UNUSED`；`MONSTER_DESIGN_DUP` 沿用。删掉 `CONTENT_TRAP_TIER_UNUSED` / `CONTENT_DUTY_TYPE_UNKNOWN` / `CONTENT_DUTY_TYPE_UNUSED`。本段优先于下文仍写 `{name,tier?,activePassive?}`、`dutyType` 单值、陷阱怪不填 `tier` 或 `count` 计数 / 汇总的段落。

> **2026-12-28 怪物编组 / 触发召唤 / 体型改版（优先于下文旧说法）**：① 遭遇战整体取消：`encounters[]`、触发盒 / 警戒圈 / 脱战圈 / 波次 / 清场条件 / 奖励门和 `marker.encounterId` / `wave` / `size` 旧字段不再使用，加载时清掉；触发事件 `triggerZones` 的 `clear` 条件同时移除。② 一个投放点 = 一只怪：`encounter.count` 不再计数、界面不再可填；旧 ×N 按一个点算。③ 「出现方式」不是新怪物档位：敌人投放点的七选一 = 六档强度 + `tier:"trigger_summon"` 的「触发召唤点」。触发点字段：`summonMethod`（必填，出现方式文字）、可选 `ref`（名称）、`note`；没有怪物属性。2D 图标为透明底金线双三角六芒星（不是实心星形，不加整块底牌）；3D 为贴地深色石盘 + 双三角金线六芒星 + 中心晶核（外盘直径约 1.2m）。④ `monsterGroups[]`：`{id:"G1", name?, triggerId?}`，怪物仍用平铺 `group` 指向唯一组；`summonTriggerId` 指向触发召唤点，归点自动入该点组。直接怪可加入编号组但不带 `summonTriggerId`；删点 / 单只取消归属按已确认规则清组。⑤ 六档怪物新增 `activePassive`（`active` 主动 / `passive` 被动，投放点可覆盖）与 `bodySize`（`t0`…`t8`，界面只显示微型体…场景体，不显示 T 编号；六模型标准高统一 1.8m，全高依次 0.8/1.6/3/5/7/11/22/50/100m，默认 `t1` 小型体）。`monsterDesigns[]`：怪物设计记录（2026-12-31 起为完整设计记录、投放点必须关联设计，见文首 2026-12-31 段与 §3.6.3），创建投放点时按 `ref` 带入，改设计不追溯已有投放。⑥ 2D 选中任意组员时沿全组图标外围留固定间距画平滑闭合外轮廓（3D 不画）；主动 / 被动与「召」角标显示在 2D 图标左下 / 右下（深色圆角小方片，召带金边）；3D 模型旁显示深色圆角胶囊文字标签（带「召」时金边），不显示整组 3D 外轮廓。⑦ 触发事件 `targets[].type` 增加 `summon`，引用触发召唤点，只选中事件或该点时显示关联线；一个点最多属于一个事件。⑧ 旧触发器 / 标记校验：本段优先于下文仍写六档尺寸、`clear` 条件、旧遭遇战字段或旧 group 文字的段落。

> **2026-12-28 晚 出现方式候选与怪物三维操作（用户确认）**：① 新增可选顶层 `summonMethodOptions[]`（非空字符串数组，首尾不留空白、不重复）。**缺字段 = 未初始化**：界面按四条初始项（到达此处触发召唤 / 与宝箱交互触发召唤 / 启动机关触发召唤 / 清除上一批后触发召唤）显示；关卡第一次出现 `tier:"trigger_summon"` 时由载入迁移写入这四条。**显式空数组 `[]` = 用户已删空**，任何打开 / 保存 / 删除流程都不再自动补回。四条初始项和后来输入的句子一样可删除；删除只从候选数组移除，当前点与其它触发点已填的 `summonMethod` 不变；不提供改名 / 排序。② 右栏完整面板与选中近旁面板共用同一个**单行可输入下拉**：输入时逐字写入当前触发召唤点的 `summonMethod`，一次连续输入只记一步撤销；离开输入框、按 Enter 或切换选中时，才把完整非空句子加入本关候选（空白 / 重复不加）。删除按钮只显示垃圾桶图标。③ 3D 里全选六档怪物时开放三轴移动（W）和仅绕竖直轴的方向旋转（E），不开放缩放；`R` 仍是快捷归属触发召唤点。多选怪物一起移动；转动时每只绕自己的竖轴改自己的 `facing`，不改位置。三维模型与地面白色朝向箭头都随 `facing` 转向；只改位置 / 朝向，不改体型、仇恨组、触发召唤、碰撞等规则。一次拖动一步撤销，Esc 取消，吸附沿用 3D 设置（默认 10°）。④ 恰好选中一个六档怪物或触发召唤点时，2D / 3D 视口在选中物右上侧显示不透明的近旁快捷面板（细线连向选中物、靠边自动翻侧）；多选时收起，右侧完整面板保留且两边实时同步。六档怪物显示名称 / 编号、档位、定位、主动 / 被动、体型；触发召唤点显示名称与出现方式。拖动怪物身体、坐标轴箭头或方向环时面板收起，松手恢复；右键转视角、平移、滚轮缩放时不隐藏。⑤ 校验：`summonMethodOptions` 非数组 / 含空值或首尾空白报 P1 `SUMMON_METHOD_OPTIONS_BAD` / `SUMMON_METHOD_OPTION_BAD`，重复报 P1 `SUMMON_METHOD_OPTION_DUP`。本节优先于下文仍写旧预设按钮、出现方式只在失焦后保存的说法。

> **2026-12-27 整关自然光（sunlight）**：新增可选顶层对象 `sunlight`（整关一套参数，不做逐区、不涉及窗与开口）：`mode`（`uniform` 缺省，= 现行均匀受光，行为一字不变 / `natural` 真实太阳方位与阴影）、`preset`（`day` / `night` = 继承工程级已验证参数；`custom` = 本关覆盖，自动视为「未验证」，必须回标尺关重验）；仅 `preset: "custom"` 时必填六个显式字段 `sunAzimuthDeg` / `sunElevationDeg` / `skyIntensity` / `skyColor` / `exposureBias` / `ambientFloor`（可选 `floorLight`：天光下半球底色，≥ 0 不设上限，缺省 0 = 现行行为；可选 `sunIntensity`：太阳方向光强度，≥ 0 不设上限，缺省不写 = 保持引擎默认）。白天／夜晚、室内／室外阴影处都不得死黑（天光不遮蔽 + 整关级环境光下限 + 曝光偏置 + 天光下半球底色）；验收只在标尺关做且只认 UE 截图，工作台只作预览。构建包 `sunlight` 照 `ceilings` / `lights` / `concepts` 的做法：非空才进 `packageHash`，老关卡哈希逐字不变；`validate_layout.py` 加 `SUNLIGHT_*` 校验（老关卡缺省不新增任何告警）。工程级已验证参数 `BuildWhiteboxTool/标尺/自然光.json`（DS-1 那批只定 schema，读写在后续批次实现）。详见 §3.22 与 `references/自然光流程.md`。

> **2026-12-26 网状路线改版**：路线不再是「一条路线 = 一串平面点」的 `routes[]`，改为**网状图** `routeNodes[]` + `routeEdges[]`（节点 `{id, kind, name, pos:[x,y], z?, start, end, emotion:[{label}]}`，线段 `{id, a, b, oneWay?}`；`kind` 四种 `main` / `secondary` / `capillary` / `special`；节点归属区域按位置算）。阶段 13 准出 = 四条连通性（有节点 / 有起点 / 有终点 / 起点走得到终点且终点有人能走到 / 节点不孤立）+ 情绪词门槛（整关同时有「紧张」或「压迫」与「放松」，按词判、不排序）。旧 `routes[]` 载入时迁移（`migrateRoutesToGraph` / `migrate_routes_to_graph`，与工作台同口径），迁移后删除 `routes`；`guides[]` 改挂节点 `nodeId`（缺省只出 P2 `GUIDE_ROUTE_UNBOUND`，旧 `routeId` + `at` 迁移成 `nodeId`，解析不到退回 `pending`；`children[]` 沿用 2026-12-25 口径）；删掉流程节点集合 `wbNodes` 与 `cutscene` 的 `entry_ref`（旧数据残留按未注册忽略，不报错）；路线不再出计划视图（`_路线图.drawio` 停用）。详见 §3.14 / §3.18。
> **2026-12-20 现行阶段编号（16 号目标流程）**：本文件已按新 16 号表改号——1 环境 / 2 设计草案（完整、不锁稿）/ 3 3C 数值 / 4 3C 标尺 / 5 内容设计锁稿 / 6 原型工坊 / 7 前置条件（怪物）/ 8 流程图（早版）/ 9 概括鸟瞰图（可选）/ 10 走动白盒 / 11 玩法向规划 / 12 逐区投放 / 13 引导项与路径流程定稿 / 14 逐区白盒 / 15 实测与手调 / 16 差异审计与封版（16.1–16.3）。旧号 7 机关原型 / 9 机关实例化停用；旧 10 路线与情绪并入 13；旧 4 内容设计拆成 2 + 5。阶段查看见 §3.19，顶层字段表的 `stageCheck` 行有效、保留。

> **2026-12-19 关卡引导（体验层 · 工作台）**：新增两个可选顶层集合 `guideCategories[]`（目的分类：出厂七类 + 可自定义）与 `guides[]`（一条「引导目的」= 地图落点 `pos` + 目的分类 `category` + 一句意图 `intent` + 关联的实现方式 `links[]`（指向已有 marker / shape / water，每个带角色）+ 有效性结论 `verdict` + 完成度 `devStatus`）。详见 §3.18（2026-12-25 起 `links[]` 改称 `children[]`，见文首改版说明）。**只影响工作台**：构建包 / UE / Unity / 计划图都不读 `guides`；不改任何既有内容标记 / 地形 / 流程节点字段，老关卡没有这两个键照常合法。工作台：体验页「引导」区按目的分类（可新增 / 改名 / 删除；有引导在用的不许删）筛选、点分类旁的 ＋ 在画布上点落点新建（先选中元素再点 ＋ 会按「吸引注意」带进去）；右栏「引导目的」属性卡；2D / 3D 菱形图标、选中时关联元素高亮并连线、有效性不是「有效」或有缺项时亮红警告；选中 marker / shape / water 时右栏「引导关联」可反查 / 加入；开发项检查（F5）页内新增「引导清单」子页（按目的分类 / 区域汇总 + 分类 / 区域 / 有效性 / 完成度 / 关键词筛选 + 行内改有效性 / 完成度 / 备注 + 跳转）。改分类 / 意图 / 加减元素 / 改角色 → `verdict` 自动退回 `pending`；被关联元素删除 → 自动从 `links[]` 拿掉并退回 `pending`。校验：`validate_layout.py` 的 `GUIDE_*` 规则（P1）。

> **2026-12-18 内容两类新增（工作台）**：内容标记新增 `interact`（交互物，2D 粉色方块）与 `light`（光源，2D 黄色星形）两种 `kind`，共 14 种。注册表 class 为 `none`（不出占位、不进构建包）；右栏只有「名称」（`ref`）与通用备注，旧数据不用迁移。**只注册类型，具体交互 / 光照逻辑先不处理。** 工作台白盒左栏改为「图层 / 楼层」下方三个切页：场景（地形工具 + 新增的「地形」类型，只占位）/ 内容（内容标记）/ 体验（流程节点 + 引导占位，内容暂空）；1 / 2 / 3 切这三个页签（旧的 1~4 视图快捷键移除）。顶栏新增「开发项检查（F5）」页签：按 区域 → 房间 → 内容名称 三级列出所有内容投放，每个内容有「跳转」按钮，点了切到白盒 3D 并聚焦该内容；页签来回切换时保持展开 / 收起与滚动位置。

> **2026-12-18 光源批 1（TASK-059）**：`light` 从「只注册类型」扩成**照明设施**（4 类型 5 样式：路灯 / 矮柱灯 / 壁灯〔灯、火把〕/ 篝火）；类型、样式与默认光参数唯一真值 = `scripts/light-types.json`（Python `scripts/light_types.py`、JS `workbench/src/shared/light-types.js` 读同一份）。字段全部进 `marker.attrs`（`ltype` 必填 / `lstyle` 壁灯必填、其余缺省 `default` / `rot` / `host` / 可选覆盖 `lintensity` / `lcolor` / `lrange`）。工作台里只是占位不发光；构建包新增顶层 `lights[]`；壁灯吸附复用 `findDoorHost` 口径。**不改 `content-classes.json`（`light` 仍 `class: none`，不进占位体体系）；不动引擎侧生成（批 2）。**

> **2026-12-18 开发项检查 · 完成度（工作台）**：`birdseye.markers[]` 新增两个可选平铺字段（所有 kind 通用，与 `kind` 无关）：`devStatus` = `not_started`（未开始）/ `waiting`（等资源）/ `in_progress`（进行中）/ `done`（已完成），**缺省 = 未开始**（不写字段，旧关卡不用迁移）；`devNote` = 进行中备注（字符串，可空，空 / 只有空白不写字段）。只在顶栏「开发项检查（F5）」页签里编辑：每条内容一个「完成度」下拉，只有选「进行中」时才显示备注输入框；切走完成度后备注保留但不显示，回到进行中再出现。完成度只给开发进度看，不改占位 / 构建包 / UE / 计划图；手改成四档之外的 `devStatus` → P1 `DEV_CHECK_STATUS_BAD`，`devNote` 不是字符串 → P1 `DEV_CHECK_NOTE_BAD`。

> **2026-12-18 收集类型描边（工作台显示）**：收集物复合图标的六种「收集类型」内芯（`common_material` / `rare_material` / `core_material` / `weapon` / `armor` / `accessory` 对应的叶 / 宝石 / 火焰 / 剑 / 盾 / 戒）统一加 1.1px 亮色对比描边（`stroke: var(--marker-glyph-edge)`、`stroke-linejoin="round"`、`vector-effect="non-scaling-stroke"`）；收集方式外框（圆环 / 宝箱）与类型填充色 / 形状不变，只改显示，不改数据。

> **2026-12-18 第二轮（工作台显示）**：① 2D 图标去掉深色底牌与投影，只留 1.5px 对比描边（深色主题亮描边 `#F6F2E9` / 浅色主题深描边 `#3B3029`）；图标仍为 24×24 px。② 2D 平面整体放大 3 倍（`renderer/view2d.js` 的 `PLAN_DISPLAY_SCALE = 3` 乘进 2D 适配 `fit`），图标仍按 `view.zoom` 保持 24px；**最终输出 / 构建的房间尺寸不变**——`level.json`、校验、构建包、UE / Unity、3D 都不改。2D「全图」也是新的 3 倍基线，可视范围变小是预期（可缩放 / 平移）。

> **2026-12-19 原型工坊（可选顶层；2026-12-20 机关流程定稿后扩展）**：`prototypes: { needs: [], placements: [] }` 不改 `birdseye.markers`、不新增或恢复旧 `mechanism` / `device` 标记。`needs[]` = `{id,kind,name,copyId,note}`（`kind`: `ability` / `basic` / `gameplay`，`copyId` 指向当前工程 `BuildWhiteboxTool/原型库/工程原型.json` 的副本）；`placements[]` = `{id,copyId,needId,partId,pos,yaw,note}`（`partId` 空 = 整套 / 组合）。没有该字段的旧关卡合法、不用迁移。**2026-12-20 起 `basic` / `gameplay` 的 `needs[]` 是「机关设计卡」、`placements[]` 是机关落点**：新增 `design` / `initialState` / `params` / `controls` / `tested` 等字段（见 §3.21，细则 `references/mechanism-flow.md`）。母版库、工程副本、审批、改版见 `references/prototype-workshop.md`；引用闭合与机关检查走 `prototype_library.py check-level`，不并入旧关卡标记校验。工作台在 2D / 3D 读它；**构建包与 UE 的机关线已接上（`build_package.py` 的 `mechanisms[]`，§3.20）**。

> 本文件是 `scripts/*.py`、工作台 `workbench/` 与 `gen_ue_blockout.py` 共同遵守的唯一契约。
> 改字段先改本文件，再改代码，最后升 `schema` 版本。
>
> **2026-12-18 行为更新（工作台）**：① 2D 所有内容标记图标统一 24×24 px（`MARKER_ICON_RADIUS = 12`）、撤回 3 倍放大；敌人六档只靠轮廓区分，不再逐档变大。② 楼梯最后一级台阶与平台 / 装饰·平台顶面齐平：3D 终点落在被地板剔除挖出的洞口上时取那块平台的顶面（`floorCutTopAt`），2D 终点落在更高的能站台面 / 洞口上也自动对高。③ 左栏「装饰」工具组不再列 `cut` 剔除入口（只在左下编辑操作条进入，数据与校验不变）。④ 敌人投放点巡逻路线第 1 个点固定为投放点自身（`marker.pos` 的 x / y）；老数据读 / 采样 / 下一次编辑时自动补到队首，校验仍允许老格式。⑤ 3D 变换新增世界坐标 / 自身坐标（Z 键 / 视图条两个状态）：自身轴按工具朝向（房间 / 平台 yaw、通道 / 桥 / 楼梯首段、墙 / 栏杆线向、门窗 / 窄檐宿主墙、圆柱 / 圆锥 / 立方体全姿态）；3D 手柄按 UE 口径落在最后选中件轴心。
>
> **2026-12-17 口径（优先于下文旧段落；2026-12-18 起再加 `interact` / `light`，共 14 种）**：内容标记只保留 12 种 `kind`：`spawn`、`checkpoint`、`respawn`、`encounter`、`collect`、`label`、`challenge`、`npc`、`quest`、`cutscene`、`camera`、`audio`（另加 `interact`、`light`）。已移除 `resource`、`landmark`、`trigger`、`exit`、`viewpoint`、`occluder`、`mechanism`、`device`、`stealth`、`sightblock`、`fog`：下文涉及这些 kind 的类型、字段、校验码、占位、密度权重、模型引用和示例一律停用；老数据里出现时按未注册 kind（P2，`--strict` 升 P1）处理。`triggerZones[]` 触发区仍保留，但目标只认 `zone` / `summon` / `show` / `audio`，条件只认 `key`；`topology.exits` 仍保留，但 `exit` 标记与出口 `via` 字段不再支持。占位类表只保留 enemy / mechanism（只剩 challenge）/ scene（只剩 collect）/ npc / quest / 演出 / 镜头 / 音频 / none / other。`respawn`（复活点）与 `spawn`（出生点）/ `checkpoint`（存档点）分开：注册表 class 为 `none`（不出占位、不进构建包），工作台常驻短标写「复活点」，2D / 3D 带朝向箭头，右栏有「朝向（度）」。
>
> **朝向箭头（2026-12-17 晚，优先于下文旧段落）**：`spawn` / `checkpoint` / `respawn` / `encounter` 的 `facing` 都是可选的顶层平铺字段（度，0 = +X、逆时针为正）；`spawn` / `checkpoint` / `respawn` 没有 `facing` 也按 0° 画箭头。`npc` 继续用 `attrs.npc_facing`（缺省 0°）。这五类标记在工作台 2D / 3D 画布上**一律带实心朝向箭头**（箭头从标记中心沿设计 +X 起算；2D 随轴模式换算屏幕方向）；右栏「朝向（度）」可改，只改朝向不改位置 / 尺寸。`facing` 写在其它 kind 上仍是 `CONTENT_FACING_UNUSED`（P2），值不是数字是 `CONTENT_FACING_BAD`（P2）。
>
> **白盒生成收尾（P0-4，2026-12-19，生成侧口径）**：**不改数据形状**——`gen_ue_blockout.py` 只读现有 `birdseye.markers[]` 的 `spawn` / `pos` / `facing`：**主出生点 = 数组顺序第一条 `kind: "spawn"`**（规则常量 `level_source.PLAYER_START_PRIMARY_RULE`；不看 id 大小 / 区域），只给它生成 1 个 `PlayerStart`：位置 = `pos × 100` cm（保持 z；不是脚底抬高）、朝向 = `facing` 直接作 UE yaw（与 `rot` / `obb.yaw` 同号）；`naming.labelTemplate` 的 kind 位写 `PlayerStart`、id 取 `marker.id`，文件夹 `WB/<area>/PlayerStart`，带 `config.tag` + `LW_PLAYER_START` tag，重跑按 tag 重建 / 去重、dry-run 不 spawn。报告新增 `playerStart`（`expected` / `generated` / `label` / `locationCm` / `yaw` / `rule` / `spawnCount` / `spawnIds`）与 `unmaterialized`（`optionalAreas` = 不在主路线（`routeNodes[kind=main]` 节点落点所在区；旧 `routes[kind=main].areas`）且无任何可走面的区；`mainRouteUnbuiltAreas`；`unconnectedChannels` = `birdseye.tools[]` 的 corridor / bridge 中 `endAnchor` 缺失或该位为 null 的端点，断桥不列）；报告加 `status` / `ok` / `error` / `batch`，失败或异常覆写同路径为当次失败。详见 `references/blockout-ue.md` §13。
>
> **旋转圈与图标放大（2026-12-17 晚，工作台）**：2D 里选中可定向的内容标记（`spawn` / `checkpoint` / `respawn` / `encounter` / `npc` / `camera`）时，图标外画一个带双箭头的旋转圈；按住圈拖 = 绕标记自身位置转（Shift 按 15° 吸附、拖动中可键入角度、Esc 取消），松手后写回对应朝向字段：`spawn` / `checkpoint` / `respawn` / `encounter` 写顶层 `facing`，`npc` 写 `attrs.npc_facing`，`camera` 写 `attrs.cam_facing`；一次拖动 = 一步撤销。2D 内容图标在 100% 全图适配视图下统一 24 px（`MARKER_ICON_RADIUS = 12 px`：所有 kind 同尺寸；2026-12-18 撤回 3 倍放大）；**之后随 2D 画布缩放同比例放大 / 缩小**（`view.zoom` 传进 `markerIconArt` 的 `opts.scale`，命中垫、描边、朝向箭头的起点 / 长度 / 线宽一起走；旋转圈 / 握点作为操作把柄保持可抓）。图标旁边的短标 / 附加文字与朝向箭头起点跟着图标外沿走。
>
> **标记图标 / 标记语义（2026-12-17 晚，数据层）**：`encounter` 新增可选平铺字段 `attackType`（`ranged` 远程 / `melee` 近战 / `summon` 召唤）、`patrolMode`（`loop` 循环 / `pingpong` 往返）；〔2026-12-31：`dutyType` 单值已废弃 → `duties` 多选数组，见文首 2026-12-31 段〕`collect` 新增可选平铺字段 `collectMethod`（`pickup` 直接拾取 / `chest` 宝箱）、`collectType`（`common_material` 普通材料 / `rare_material` 稀有材料 / `core_material` 核心材料 / `weapon` 武器 / `armor` 防具 / `accessory` 饰品）。全部可空（缺省 / `null` / 空串 = 未填），旧数据无需新字段照常合法；非空值不在枚举内 P1（`CONTENT_ATTACK_TYPE_UNKNOWN` / `CONTENT_PATROL_MODE_UNKNOWN` / `CONTENT_COLLECT_METHOD_UNKNOWN` / `CONTENT_COLLECT_TYPE_UNKNOWN`），写在不对应 kind 上 P2（`CONTENT_*_UNUSED`）。既有 `tier`（敌人六档 / 收集四档）保留、不被覆盖；`attackType` / `duties` 与 `role` 并存（`role:"lure"` 不等同 `duties` 里的 `guide`）。`path` 仍是 encounter 的可选巡逻路线：`role:"patrol"` 必填规则不变，其它定位也可写 `path` 作路线预览（仍沿用 P2 `CONTENT_PATROL_PATH_UNUSED` 仅提示，不阻断）；`patrolMode` 只给 encounter，缺省由界面按 `loop` 处理。图标 / 常驻短标 / 附加文字的唯一数据源是工作台纯模块 `workbench/src/shared/marker-presentation.js`（见 §3.6.1.1）。

## 1. 定位

`level.json` 是规划数据的**唯一可手改的源**。以下都是派生文件，标 `DO NOT EDIT`，不得手改：

- 计划视图：`<编号>_概括图` / `<编号>_区域图_<区>` / `<编号>_剖面_<区>` 的 `.drawio` 与 `.svg`（由 `gen_plan.py` 生成）
- 鸟瞰图导出（SVG / PNG）
- `gen_ue_blockout.py` 的输入
- 生成报告：`<编号>_白盒报告.md/.json`、`<编号>_几何校验报告.md/.json`、`<编号>_冒烟报告.md/.json`、`<编号>_差异报告.md/.json`、`标尺_建造报告` / `标尺_校验报告`

> 目录约定（硬规则 21）：`design/` 放用户读的（`design.md`、各类图、四份明细文档、`_验收.md`、`标尺_测站表.md`）；`BuildWhiteboxTool/` 放用户不读的（`_Level.json`、配置、`_状态.json`、全部报告、`标尺_Ruler.json` 与 `text/`、`versions/`、`terrain/`、`backup/`、临时脚本）。报告脚本把报告写在 `level.json` 同目录。

**drawio 例外**：计划视图的 `.drawio` 允许拖动元素，但**只回写白名单几何**，且必须经 `import_plan.py` 回写；不导入的手工改动在下一次导出时丢失（契约见 `plan-views.md` §6）。**流程图不同**：`<编号>_流程图.drawio` 是可直接编辑的视图（阶段 8），节点 / 连线 / 文字 / 位置的手工编辑经工作台自动保存、`import_flow.py` 回写 `flow`，并同步 `bubble`；数据改动不再自动重出流程图来覆盖它。流程访谈的草案记录是 `design/<编号>_流程访谈记录.md`（用户可读的草案，工具不读；正式流程以 `level.json.flow` 为准）。

工具与脚本必须**原样保留未识别字段**，不允许整份重写时丢字段。

阶段 2 起草、阶段 5 锁稿时只有 `design.md` 是手写产物；写入 `level.json` 后，数据以 `level.json` 为准。

## 2. 单位与坐标

| 项 | 约定 |
|---|---|
| 长度单位 | 一律**米**（脚本内部需要时 ×100 转 UE 厘米） |
| 轴向 | X 前进、Y 右、Z 上 |
| Z 基准 | `zDatum = playerFeet`，Z=0 为玩家脚底基准面 |
| AABB | `[xmin, xmax, ymin, ymax, zmin, zmax]`，世界轴对齐，米 |
| 点 | `pos = [x, y, z]`，米 |
| 旋转 | `rot` 取 0/90/180/270，**只控制楼梯与坡道朝向**，不改变 AABB 含义 |
| 朝向 / 坡度 | `obb` = `{ center, size, yaw, pitch, roll? }`（米 / 度）：任意朝向的盒体。`yaw` 从 +X 转向 +Y 为正（与 UE yaw 同号），`pitch` 为正表示沿 yaw 方向升高，`roll` 绕盒体自身 X 轴翻滚（可选，缺省 0；2026-12-13 装饰三轴旋转加）。有 `obb` 时 `aabb` 必须等于它的世界包围盒，`rot` 写 0 |
| 吸附 | 鸟瞰图默认 1 格 = 1 m；UE 内 10 cm |

## 3. 顶层字段

| 键 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `schema` | string | 是 | 固定 `level-whitebox/1` |
| `meta` | object | 是 | 见 3.1 |
| `metrics` | object | 是 | 见 3.2 |
| `coordinates` | object | 否 | 见 3.3，缺省用默认值 |
| `target` | object | 否 | 目标时长、难度、档位 |
| `areas` | array | 否 | 见 3.4；可缺失 / 空数组（无区域关卡，见 §5.1） |
| `scenes` | array | 否 | 见 3.4.1，概括图的场景块（阶段 9） |
| `flow` | object | 是 | 见 3.5 |
| `bubble` | object | 否 | 见 3.5.3，气泡图草图数据（只工作台读写；不进构建包 / UE / 计划图；旧关卡缺省合法，不迁移） |
| `birdseye` | object | 是 | 见 3.6 |
| `terrain` | object | 否 | 见 3.7，装饰地形（高度图区域）；3c 起自动补山参数 `boundary` / `excluded` 已退役（旧字段不改写、不再生效） |
| `waterBodies` | array | 否 | 见 3.7.1，水域（平行顶层集合，不注册进 `scripts/content-classes.json`） |
| `resources` | array | 否 | 见 3.8 |
| `legend` | object | 否 | 见 3.9，缺省用内置图例；工作台「设置 → 颜色配置」会写颜色与透明度 |
| `view` | object | 否 | 见 3.10.1，2D / 3D 视图外观（参考层颜色与透明度），只影响工作台显示 |
| `budget` | object | 否 | 见 3.11 |
| `topology` | object | 否 | 见 3.12，可步行空间拓扑（单向通道 / 锁定门 / 关卡出口） |
| `routeNodes` | array | 否 | 见 3.14，网状路线节点（阶段 13）；旧 `routes[]` 载入时迁移 |
| `routeEdges` | array | 否 | 见 3.14，网状路线线段（节点之间的连线；`oneWay: true` 为单向） |
| `guideCategories` | array | 否 | 见 3.18，目的分类（体验层）；缺省 = 出厂七类（`scripts/guide-types.json`） |
| `guides` | array | 否 | 见 3.18，引导目的（体验层，只工作台读；不进构建包 / UE / 计划图） |
| `goalDesign` | object | 否 | 见 3.23，目标设计（体验层：长期目标 1 句 + 中期目标 + 3D 显示高度门槛）；短期目标 = `guides[].midGoalId` 指向的中期目标；只工作台读写，不进构建包 / UE / 计划图 |
| `stageCheck` | object | 否 | 见 3.19，阶段查看状态（工作台自用；不进构建包 / UE / 计划图；缺省 = 全未开始，旧关不迁移） |
| `sunlight` | object | 否 | 见 3.22，整关自然光参数（整关一套；缺省不写这个键 = `uniform`，行为一字不变；非空才进构建包 / `packageHash`） |
| `summonMethodOptions` | array | 否 | 见文首 2026-12-28 晚：本关「出现方式」候选（只工作台读写，不进构建包 / UE / 计划图）；缺字段 = 未初始化，显式 `[]` = 用户已删空且不再补种 |
| `monsterDesigns` | array | 否 | 见 §3.6.3，怪物设计记录（2026-12-31 起完整字段）；六档投放点的 `ref` 必须按名字关联到这里的设计 |

### 3.1 meta

| 字段 | 类型 | 说明 |
|---|---|---|
| `levelId` | string | 关卡编号，如 `L01`，用于命名与快照目录 |
| `name` | string | 关卡名 |
| `version` | int | 从 1 开始，每次保存 +1 |
| `updatedAt` | string | ISO 8601 本地时间 |
| `approvedAt` | string \| null | 最近一次拍板时间 |
| `approvedBy` | string \| null | 拍板人 |
| `author` | string | 制作人 |
| `engine` | string | 如 `5.9` |
| `conceptPlanEnabled` | bool | 阶段 9（概括鸟瞰图）是否启用。**缺字段按 `true` 处理**（旧文件不用迁移）；`false` 时不做概括图（不写 `scenes`、不出 `_概括图.drawio`），工作台也不显示「概括鸟瞰图」页签。启动闸门第 4 问定，工作台「设置 → 概括鸟瞰图」可改 |
| `notes` | string | 补充说明 |

### 3.2 metrics（3C 数值，所有尺寸推导的依据）

| 字段 | 默认 | 单位 | 说明 |
|---|---|---|---|
| `capsuleRadius` | 42 | cm | 角色胶囊半径 |
| `capsuleHalfHeight` | 96 | cm | 胶囊半高；**UE 语义为总高的一半**（总高 = 2×96 = 192 cm）。若团队记的是圆柱段半高，必须换算后再填 |
| `walkSpeed` | 600 | cm/s | 走/默认速 |
| `runSpeed` | 900 | cm/s | 跑 |
| `jumpZ` | 420 | cm/s | 起跳垂直初速 |
| `gravity` | -1960 | cm/s² | 重力 |
| `apexHangTime` | 0.2 | s | 顶点滞空时间：顶点零重力窗的窗宽，窗内角色继续上飘，既加跳高也加滞空；0 = 无滞空（纯抛物线）。UE 无现成 CDO 字段，由角色蓝图实现，以 R02/R08 实测回填 |
| `maxStep` | 45 | cm | 可自动跨上的台阶高 |
| `maxSlopeDeg` | 44 | 度 | 可走坡度上限（UE 默认 44） |
| `cameraArm` | 300 | cm | 第三人称相机臂长 |
| `cameraOffset` | [0,0,64] | cm | 相机偏移 |
| `crouchHeight` | 60 | cm | 可选，蹲伏净高（经验值，不是 3C 派生） |
| `coverLow` | 120 | cm | 可选，低掩体高（玩法经验值） |
| `coverHigh` | 180 | cm | 可选，高掩体高（玩法经验值） |

> 门洞、坡道、楼梯、跳距由前十项派生并参与校验；掩体与蹲伏高只做设计与验收参照，不参与硬校验。

派生量（脚本计算，不写入文件）：`jumpHeight = jumpZ²/(2|gravity|) + |gravity|·apexHangTime²/2`、`airTime = jumpZ/|gravity| + apexHangTime + √(2·jumpHeight/|gravity|)`、`jumpDistance = airTime·runSpeed`。顶点滞空按**顶点零重力窗**口径：窗宽 `apexHangTime`、关于自然顶点对称，窗内重力为零、角色继续上飘，因此既加跳高也加滞空；`apexHangTime = 0` 时退回纯抛物线。公式是预测值，R02/R08 实测偏差 >5% 时按实测回填 `metrics`。

### 3.3 coordinates

```jsonc
{ "forward": "X", "right": "Y", "up": "Z", "zDatum": "playerFeet",
  "metersPerCell": 1, "snapCm": 10, "originNote": "关卡入口 X=0,Y=0" }
```

### 3.3.1 target

```jsonc
{ "minutesMin": 6, "minutesMax": 9, "difficulty": "normal",
  "tier": "mvp|target|ideal", "platform": "PC", "fps": 60 }
```

`tier` 对应成本模型的三档；`difficulty` 只用于沟通，不参与校验。

### 3.4 areas

`areas` 可缺失或为空数组（无区域关卡，见 §5.1）：此时所有 `areaId` 允许为空，空引用不做区域归属检查。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 唯一，建议 `A1`、`A2` |
| `name` | string | 区域名 |
| `kind` | enum | `teaching` / `explore` / `combat` / `narrative` / `transition` / `climax` / `rest` / `secret` |
| `aabb` | [6] | 区域包围盒，米 |
| `terrain` | enum | `none` / `decor`（有装饰地形） |
| `indoor` | bool | 可选：**声明这是室内区**（有固定天花板）。只有写了 `true` 的区才判「室内净高」（`CAP_CEILING_TOO_LOW`，基准 432 cm = `ruler_spec` 的 R09）；不写 / `false` 的区**一律不判**，避免把 3 m 层高的普通房间全判红。净高 = 该区 `aabb` 顶面 − 区内可走面顶面。 |
| `story` | string | 可选：**这个空间发生过什么**，一句话陈述（如"守卫在这里倒下，石门半开"）。有剧情才写，没剧情省略；阶段 9 概括图把区域当节点、把这句标在节点上。**写发生过什么，不写玩家要做什么、不写投放**；不参与 3D 校验，不影响施工。 |
| `note` | string | 可选 |

#### 3.4.1 scenes（场景块，阶段 9）

```jsonc
"scenes": [
  { "id": "S1", "name": "漕渠", "areas": ["A1", "A2", "A3", "A11"],
    "note": "潜入 → 白雾 → 闸桥" }
]
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 唯一，建议 `S1` |
| `name` | string | 是 | 概括图上显示的场景名（地名 / 建筑名，不写玩法名） |
| `areas` | array | 是 | 成员区域 id，非空；**一个区域最多属于一个场景**；无区域关卡里成员写成空串时豁免（见 §5.1） |
| `note` | string | 否 | 给作者看的补充，不上图 |

**为什么要有它**：阶段 9 概括图按**场景**成块，不按区域。km 级关卡把 17 个区域塞进一张图，每块只剩几十像素，字号再大也看不清；4–6 个场景块能一屏读完体量与拼接。区域级的尺寸进 `design.md` §6.1 表，顺序进流程图，门洞与相邻进阶段 12 区域图。

- 场景块几何 = 成员区域 `aabb` 的并集（X/Y/Z 都取并集），**不单独存坐标**；块只读，`import_plan.py` 按 `lw-scene:` 前缀跳过，不回写。
- 场景时长 = 成员区域上 `flow.nodes[].seconds` 之和（同一节点只算一次）。
- 省略 `scenes` 时概括图退回「一区一节点」（兼容旧文件；km 级关卡不要这么做）。
- **`meta.conceptPlanEnabled` 为 `false` 时整段省略 `scenes`**：阶段 9 不做，也不出概括图；工作台不显示这个页签（见 `plan-views.md` §1）。
- 校验：缺 `id` / `id` 重复为 P0；`SCENE_BAD`（不是数组、缺 name、`areas` 空）、`SCENE_AREA_UNKNOWN`（成员非空但未知；空串豁免）、`SCENE_AREA_DUP` 为 P1；`SCENE_AREA_UNCOVERED`（区域没被任何场景收进去）为 P2。

### 3.5 flow

> **2026-12-22 流程图改版（用户确认）**：新关卡默认 `order` 布局，流程内容来自对话访谈（细则 `references/flow-interview.md`），你确认后才写入并出图；不再从区域 / 设计文档自动推导，也不因数据变化自动重出。旧关卡已写明的 `spatial` / `layered` / `radial` / `sections` 仍然合法、原样保留。流程图现在是可以直接编辑的视图，改动自动保存回写 `flow` 并同步气泡图（§3.5.3）；概括图 / 区域图保持原来的自动更新。

```jsonc
{ "layout": "order",
  "nodes": [
    { "id": "N1", "label": "关卡开始", "role": "start", "areaId": "A1" },
    { "id": "N2", "label": "进入庭院", "type": "teaching",
      "areaId": "A1", "seconds": 60, "intensity": 1, "heightMin": 0, "heightMax": 8, "note": "" },
    { "id": "N3", "label": "钟楼", "type": "combat", "areaId": "A3",
      "seconds": 90, "intensity": 4, "access": { "kind": "key", "id": "A" },
      "bubbleId": "B3" },
    { "id": "N4", "label": "北门", "role": "end", "areaId": "A5",
      "seconds": 60, "intensity": 3, "access": { "kind": "lock", "requires": ["A", "B"] } },
    { "id": "N5", "label": "隐藏侧室", "type": "secret", "areaId": "A4",
      "optional": true, "reentrant": true, "seconds": 45, "intensity": 2 } ],
  "edges": [
    { "from": "N1", "to": "N2", "route": "main", "direction": "one-way" },
    { "from": "N2", "to": "N3", "route": "main", "direction": "one-way" },
    { "from": "N3", "to": "N4", "route": "main", "direction": "one-way" },
    { "from": "N2", "to": "N5", "route": "secondary", "direction": "two-way",
      "label": "侧翼可回头" } ] }
```

- `layout`：可选。新关卡用 `order`（不写也按 `order`；由 `scripts/flow_order.py` 排图，规则见 §3.5.1）；旧关卡已写明的 `spatial` / `layered` / `radial` / `sections` 继续合法，不迁移、不重画（旧布局只对旧关卡有效）。
- `ui`：可选的位置 / 视图提示，见 §3.10。`order` 布局下 `ui.x` / `ui.y` 记住工具里手工拖过的节点像素位，不参与设计语义，没拖过时由 `order` 自动排。其中 `ui.xy`（世界坐标，米）只在旧 `spatial` 布局下覆盖节点锚点；`ui.angle` 只用于旧 `radial` 布局。
- `hub`：旧 `radial` 布局的中心节点 id；缺省取连接数最多的节点。旧 `sections` 布局不需要 `hub`。
- `intensity`：1（放松）～5（高压），用于节奏曲线与气泡图显示。
- `optional`：可选，布尔，缺省 `false`（= 必经节点）。`true` 的节拍节点**豁免**三类结构误报：`BAD_DURATION`（`seconds` 缺省或 0 合法，负数照报）、`DEAD_END`（无出边不报）、`MULTI_ROOT`（起点统计不计它）。段落边界圆节点（`role` 非空）不许当可选节点，写了报 `OPTIONAL_BOUNDARY`(P2)。
- `reentrant`：可选，布尔，缺省 `false`（= 不可重入）；只做数据标记与校验，不改变出图外观、楼层与时长口径。
- `bubbleId`：可选，节点在气泡图（§3.5.3）里高亮 / 定位对应的泡 id。不写 = 它自己的外泡（`bubble.nodes[].flowId` 等于本节点 id 的那个）；可以改成某个更深的区域 / 房间泡。只影响气泡图的「流程步骤 ↔ 泡」对应，不改流程语义；`flowId` 仍留在外泡上负责增删改名镜像。
- `edge.route`：`main` / `secondary` / `special` / `undetermined`。**新访谈确认的流程每条边都必须定主次**（三选一），不写 `undetermined`；`undetermined`（灰色细点线，只标可通行、尚未定主次）仅旧数据仍合法。新 `order` 图例不为它出图例行。
- `heightMin` / `heightMax`：可选，节点手填高度区间（米，`min ≤ max`，**下限可为负**表示地下层，如 `高-12~0m`）。`order` 布局下**不写到流程图节点上**（节点只显示名称）；这两个值在气泡图对应流程节点下显示、在属性面板完整编辑。**这组区间就是白盒楼层 / 概括图图层的定义**：所有节点的区间去重后按「最小值 → 最大值」升序排，第 k 条 = `kF`；区域 / 构件 / 标记 / 概括鸟瞰图组件按世界 z 落在哪条带归层（重叠或下界重合取 min 最大那条），**构件**按 z 区间（`aabb[4]~aabb[5]`）与楼层带是否相交判带外（地面与带下限相接算在带内），构件归层先跟**工具放在哪层**（房间 / 通道 / 门窗整组跟 `tools[].z`：5 米的房间连地台一起算 2F，从 1F 起的坡道不按墙底劈成两层，门窗跟挂它的墙），没有工具 / 工具高度落在带外的再按自己的 z；底面沉在最低那条带下方时（地面 / 通道板厚向下、坡道口与墙端收口）改按 z 区间归到它贴住的最低那条带——跟带外判据同一口径，不会出现「删不掉、又哪一层都不算」，**区域 / 标记**仍按单 z 落在所有区间外算「带外」，工作台保存流程图 / 打开概括图时直接删（先备份 `BuildWhiteboxTool/backup/` 再写回）。概括鸟瞰图里按同名节点建的组件默认取区间下限作高度，可手动改；改出区间会在视图左上角红字提示，并按新高度落到对应图层。**没填区间时**退回 `areas.aabb` 的 Z 范围显示，这条兜底不参与楼层排名；一个手填区间都没有（老文件）时楼层退回按 `areas` 的 z 聚类（`floors[].z` 优先，见 §3.13）。
- `height`：旧版单值高度（米，正数），等效于一个点；新文件优先写 `heightMin` / `heightMax`。单值仍可解析并写回 `height`，不会和区间同时存在。
- `type`：与 `area.kind` 同枚举；段落边界圆节点（`role` 非空）可省略。
- `access`：锁钥标记，二选一：
  - `{ "kind": "key", "id": "A" }`：**这里获得钥匙 A**（`id` 必填，锁的 `requires` 用它对齐）。
  - `{ "kind": "lock", "requires": ["A", "B"] }`：**这里是一把锁**，需要 A+B 才能通过；一把锁可以由多把钥匙锁定（数组多元素），也可以只写一把。
- 多个锁钥结构可以同时存在；钥匙之间可以嵌套（如钥匙 B 只能在打开某把锁之后获得）。**嵌套关系不加额外字段**：流程图连线顺序就是证据；锁钥关系只靠 `id` / `requires` 对齐，不靠顺序猜。
- `edge.label`：可选自由文本（如“需 A+B 钥匙”“需跳跃”）；**不再自动生成“分支 / 可选 / 回环”这类类别标签**。
- 旧字段 `edge.kind` 已废弃（`main` / `branch` / `optional` / `return`）：读取时按
  `main→main+one-way`、`branch→secondary+one-way`、`optional→special+one-way`、`return→secondary+two-way`
  迁移；新文件只写 `route` + `direction`，写了 `kind` 会报 P2。
- 旧字符串 `access: "key" | "lock"` 已废弃：读取时映射为 `{"kind":"key","id":"<节点id>"}` / `{"kind":"lock","requires":[]}`，写了字符串会报 P2。

#### 3.5.1 流程图图例（绘制规则）

> 本节以新关卡默认的 `order` 布局为准。旧布局（`spatial` / `layered` / `radial` / `sections`）只为旧关卡保留：旧数据、旧图不迁移、不重画，旧画法只对旧图有效。新关卡不要选旧布局。

**`order`（新关卡默认布局）**

| 元素 | 规则 |
|---|---|
| 走向 | **先顺序、后形状**：主线从开始到结束沿**左列自上而下**；支路向右展开；汇合回到汇合点；同层次节点**同一高度**；回环用正交折线返回。 |
| 布线 | 全部**正交折线**，尽量短。优先级：**不盖住节点 / 文字** ＞ **线更短** ＞ **交叉更少**；交叉允许。交叉处自动留缺口，平行 / 重叠的线自动错开——不需要、也没有手工开关。 |
| 节点 | **只显示名称 + 起止 / 交界的圆形轮廓**：`role: start / end / junction` 画圆（开始 / 结束 / 交界），其余节拍节点画矩形。**不标节点编号**（`N1`、`N10` 这类 id 只用于数据与对话定位，不上图）；**没有第二行**（不显示时长 / 强度 / 高度 / 区域）。 |
| 连线线型 | 只看路线等级：`main` **蓝色实线** = 主要推进、`secondary` **黄色虚线** = 次要路线、`special` **紫色点线** = 特殊路线（需跳跃、需特定钥匙等）。**新访谈的流程每条路径都定路线等级**，不出现 `undetermined`。 |
| 箭头方向 | `one-way` 单向单箭头（只能顺箭头走）、`two-way` 双向双箭头（可双向通行）；缺省 `one-way`。**回环 / 捷径不额外画反向边**——能双向走就画一条 `two-way`。 |
| 锁钥颜色 | **不按锁上色**（锁图在阶段 12 落）：流程图只按路线等级着色，锁钥关系用 `access` / `requires`，不靠颜色。 |
| 图例 | **只列图里用到的**：三种线型（main / secondary / special 中实际出现的）、单向 / 双向箭头、开始 / 结束。**没有**高度 / 档位 / 未确定图例行；没有 `undetermined` 边就不出灰色未定线。 |
| 明暗主题 | 流程图跟随工作台的深 / 浅色模式**实时**切换：背景、节点、文字、连线、图例全部跟着变；路线语义色（蓝 / 黄 / 紫）不变，按主题调对比度；所有文字都要与底色对比清楚。drawio 样式用 `light-dark(浅色值, 深色值)` 写两套值（背景、节点、文字、线、图例同理）。 |
| 直接编辑 | 图上的东西都可直接改：拖节点、改名、改连线文字、改端点 / 方向 / 路线等级、增删节点 / 边；改动自动保存并同步气泡图，不用点「重新生成图表」。删除步骤时先问：是否连同它气泡图里的子泡和通道箭头一起删。手工位置 / 文字在重排时尽量保留，只重排新增 / 受影响的局部；保留不了要先问。 |
| 旧布局 | `spatial`（旧布局，按 `areas.aabb` 摆节点；旧图上可有节点第二行、区域分组框、同型线明度分档）、`layered` / `radial` / `sections` 只在旧关卡里继续有效；旧图上可以保留当时的旧图例与 `undetermined` 灰色细点线。新关卡不再使用这些布局。 |

> 颜色不是美术，是图例：跑图 / 评审时要能一眼看出哪条是主要推进、哪条是次要 / 特殊。**颜色只表示路线等级**，不表示锁钥配对与先后（锁图在阶段 12 落）。规则变更先改本节，再改脚本与工具。

**旧布局（legacy，仅旧关卡）**：`spatial` / `layered` / `radial` / `sections` 的旧数据、旧流程图保持原样，不自动迁移，也不因为访谈 / 新布局被改写。旧图沿用当时的画法（旧 `spatial` 的规则如下，只供旧关卡自查，不用于新关卡）：

- 旧节点位置取所属区域 `areas.aabb` 的 XY 中心（`ui.xy` 可覆盖）；旧图圆节点显示名称 + 高度，节拍节点有第二行（时长 / 强度 / 区域 / 高度）；`N 段链式 → N+1 个圆`，高度可写 `高0~8m` / `z 0~8m`。旧图例含高度说明。
- 旧 `spatial` 有分组框（XY 交集或中心距 ≤ 0.5 × 最小对角线）、节点间距要求（净距 ≥ 230 px 宽或 66 px 高）、端口均衡（同侧接边 ≤2 条，度数 >8 时 ≤3 条）、边段交叉 ≤0.75 × 边数、长边不穿框；连线正交避障、不穿节点、端线段垂直且 ≥26 px、箭头尖端贴边界（drawio 用 `rounded=0`）、标题区为避让区、边标签不压标题。同型线交叠时用明度分档（原色 / 加亮 / 压暗；如 `#b6d1ff` / `#f8cd77` / `#e29ee2`），`undetermined` 灰线不分档。
- 旧图 drawio 与导出同几何：折点写 `points`、端点写 `exitX` / `exitY`，固定深色背景 `light-dark(#111318, #111318)`（同底色）；缺失 `areas` / `areaId` 时旧 `spatial` 会静默退回 `layered`。这些旧规则只对旧关卡有效。

#### 3.5.2 出图自查（连线 / 位置）

流程图是你确认过的流程的视图，也可直接在流程图页编辑；不再是「改数据就自动重出、手改必被覆盖」的派生图。出图后仍必须自查一次（硬规则 22）：先对访谈确认结论与 `level.json`，再打开图看，两遍都过才算交付。

- `gen_flow.py` 遇到 P0 只打印「警告：level.json 有 N 个 P0」，**照样出图、退出码仍是 0**——命令成功不等于图正确。
- 新关卡走 `order`，旧关卡保持原有旧布局，不迁移。发现图与确认的流程不一致：在流程图页直接改（自动保存）或改数据，不要用「再自动重出一遍」覆盖手工编辑。

**A. 连线**

| 检查 | 判据 | 不过怎么改 |
|---|---|---|
| 边齐 | `flow.edges` 每条在图上**有且只有一条**；图上没有 `level.json` 里不存在的线 | 补边；`from` / `to` 拼错时以 `flow.nodes[].id` 为准 |
| 端点 | 每条边两端都是 `flow.nodes` 里的节点；`validate_layout.py` 的 `BAD_EDGE` 为 P0 | 改边或补节点，不许靠删边"消错" |
| 线型 | `route`：`main` 蓝实线 / `secondary` 黄虚线 / `special` 紫点线；新访谈的流程不出现 `undetermined`；旧 `kind` 只做读取兼容，新数据不写 | 改 `route`；旧 `kind` 只用于旧数据兼容 |
| 方向 | `direction`：`one-way` 单箭头 / `two-way` 双箭头；缺省按 `one-way` | 能双向走就画一条 `two-way`，不画两条反向边 |
| 主线贯通 | 从 `start` 沿 `route:"main"` 能一路走到 `end`，不缺边、不靠次要路线绕过去接上 | 补 `main` 边，或把该边改回 `main` |
| 锁钥顺序 | `access.kind:"key"` 的节点在引用它的 `lock` 节点之前；嵌套钥匙按可达先后排；锁钥关系不靠上色表达 | 调节点顺序或补钥匙；锁图仍留阶段 12 |
| 不穿压 | 箭头从源节点边界出、尖端贴目标边界；边不压节点 / 文字、不穿非端点节点；交叉处自动留缺口、并行自动错开 | 直接改节点位置 / 连线（自动保存），或改数据 |

**B. 布局与可读**

| 检查 | 判据 | 不过怎么改 |
|---|---|---|
| 布局符合 | 新关卡是 `order`：主线沿左列向下、支路向右、汇合回来、同层同高、正交线尽量短且不压节点 / 文字；旧关卡保持原有旧布局（旧图仍有分组框、相对方位、`ui.xy` 等旧规则） | 新关卡用 `order`；旧关卡不迁移，按旧图规则看 |
| 节点 | 只显示名称（圆 = 开始 / 结束 / 交界，矩形 = 节拍节点）；没有 id、没有第二行 | 按 §3.5.1 的 `order` 节点规则改；旧图不套用新规则 |
| 图例 | 只列用到的线型、单向 / 双向箭头、开始 / 结束；没有高度 / 档位 / 未定图例行 | 补 / 删图例项到与实际用到的相符 |
| 主题 | 深 / 浅色实时跟随；背景、节点、文字、连线、图例都清楚可读；drawio 样式用 `light-dark()` 写两套值 | 修主题样式，不用只给深色做一套 |
| 手工保留 | 拖过的位置、改过的文字在已确认改动后仍尽量保留；只重排新增 / 受影响局部；保留不了时已先问用户 | 先问用户；别整图重排冲掉手工成果 |

**C. 记录与回改**

- 自查结论写进交付话术：`节点 N / 边 M（main a、secondary b、special c）/ 布局 order / 异常 K（已修）`。
- 有异常的逐条记「哪条边（`from→to`）或哪个节点 / 现象 / 改法 / 复查结果」，写进回复即可，不另建报告文件。
- **改数据 / 直接在图上改**：你确认过的改动自动保存，并同步气泡图；工作台不再自动重出流程图，也不会覆盖手工 drawio 编辑。其他图（概括 / 路线 / 区域）照旧自动更新。
- 重出（例如旧关卡重新访谈确认后）后**再核一遍**（异常项 + 被它牵动的边 / 节点），确认后才进入下一阶段（阶段 9；未启用概括图时是 10）。

#### 3.5.3 气泡图（`bubble`，可选顶层对象）

气泡图是工作台「流程图」页里的草图（同一页三个子视图：**1 流程图 / 2 气泡图 / 3 分屏**，还有屏幕上的切换入口），用来想清楚各场景、区域、房间的相对位置与可走通道；**不是真实尺寸 / 面积图**。真实占地与面积仍以 `areas[].aabb` 和阶段 9 概括鸟瞰图为准（概括鸟瞰图不变）。

```jsonc
"bubble": {
  "nodes": [
    { "id": "B1", "flowId": "N1", "label": "关卡开始", "parentId": null, "x": 120, "y": 90, "r": 56 },
    { "id": "B2", "flowId": "N2", "label": "进入庭院", "parentId": null, "x": 320, "y": 200, "r": 84 },
    { "id": "B3", "label": "庭院东侧", "parentId": "B2", "x": 420, "y": 230, "r": 40 }
  ],
  "edges": [
    { "id": "BE1", "from": "B2", "to": "B3", "direction": "two-way" }
  ]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `nodes[].id` | string | 唯一，建议 `B1`… |
| `nodes[].flowId` | string | 可选：这个外泡由哪个 `flow.nodes[].id` 自动建出来。每个流程节点（**含 start / end**）对应恰好一个同名外泡；流程节点增 / 删 / 改名会镜像到外泡。用户手加的区域 / 房间泡没有这个字段。 |
| `nodes[].label` | string | 泡的名字；流程外泡跟随流程节点名，子泡由用户命名。 |
| `nodes[].parentId` | string \| null | 可选，`null` / 不写 = 场景层；指向另一个泡 = 它的子泡。三层：**场景 → 区域 → 房间**（根 = 场景，子 = 区域，孙 = 房间）；不支持更深。 |
| `nodes[].x` / `y` | number | 画布像素坐标（泡中心）；只用于摆放，不是米、不参与设计判定。 |
| `nodes[].r` | number | 画布像素半径；只是**主观大小**，没有米数 / 面积。外轮廓是**不规则的手绘圆**（按 id 固定一组柔和起伏，同一气泡形状稳定、不是正圆）；箭头贴不规则边、手柄在轮廓外沿。 |
| `nodes[].concept` | object | 可选：这个气泡的一张气氛参考图 + 关键词 + 出图说明（见下面「气泡概念图」）。手加的子气泡也能有；旧数据没有照常合法。 |
| `edges[].id` | string | 唯一，建议 `BE1`… |
| `edges[].from` / `to` | string | 两个泡 id；任意两个泡（可跨层）都能连。只表示「可步行」，**与流程图顺序无关**。 |
| `edges[].direction` | enum | `one-way`（单向单箭头）/ `two-way`（双向双箭头）。 |

- **自动创建**：流程节点第一次渲染气泡图时，每个流程节点自动生成一个同名外泡（`flowId` = 该节点），按流程顺序列出；**不猜布局、不猜通道、不猜上下级**。之后手动拖 / 缩 / 加子泡 / 拉通道会写进 `bubble`。
- **可编辑**：拖泡、改大小、画 / 删通道箭头；用「加子泡」加一个下级泡，或把已有泡拖进另一个泡改归属；子泡由用户命名。删除流程步骤时先问：是否连同子泡与通道箭头一起删。流程新增步骤时，新外泡先放在空白画布上等用户摆；流程改名跟随；其余手工位置 / 大小 / 通道不重置。
- **两种互斥模式**：**通道**（默认）——中性色泡泡、不显示顺序号、灰色通道箭头；**流程**——泡泡上显示顺序号（开始 → 1 → 2 … → 结束；**交界 junction 节点不显示角标**，也不占内容序号），线用 `flow.edges` 的路线色 / 线型实时画（同流程图），带小图例和「当前：流程」标记。两种模式下泡泡位置不变；分屏时右侧默认通道模式。泡泡图里按 **`~` 键**在两种模式间来回切（焦点留在输入框里也照切，不往框里写字）。
- **通道不存路线等级**：`bubble.edges` 只存通道（`{id, from, to, direction}`）；流程模式里的彩线由 `flow.edges` + `flow.nodes[].bubbleId`（不写 = 自己的外泡）实时画，**不写入 `bubble.edges`**。
- **步骤 ↔ 泡**：`flow.nodes[].bubbleId` 可选；不写 = 该步骤自己的外泡；可改指到更深的区域 / 房间泡。点流程步骤时高亮 / 定位对应的泡。
- **分屏**：左流程图、右气泡图；分隔条可拖；两侧都可编辑；点任意一侧，另一侧高亮 / 定位对应项；两侧缩放 / 平移互相独立。气泡图**右键拖动平移画布**（左键空白只取消选中），滚轮缩放。三视图（流程图 / 气泡图 / 分屏）都跟随工作台深 / 浅色模式。
- **泡下显示**：时长 · 强度 · 高度（例 `60s · 强度2 · 高0~8m`；开始 / 结束泡有值也显示），**只读自对应 `flow.nodes[]`**（`seconds` / `intensity` / `height` 或 `heightMin` / `heightMax`；没填高度区间时按旧口径退到区域 Z 范围兜底）。缺的留空，不编；选中泡时右侧面板显示完整值，可直接编辑（写回对应流程节点）。**气泡节点不另存这些值、也不另存副本**；用户手加的区域 / 房间泡没有这三项。
- **阶段 9**：这些时长 / 强度 / 高度值供概括鸟瞰图创建时使用；气泡图本身只是相对位置草图，不能用来量尺寸。`bubble` 只用于工作台显示与编辑，不进构建包 / UE / 计划图；旧关卡没有这个字段照常合法。

##### 气泡概念图（2026-12-22，工作台）

每个气泡可选一张「气氛参考图」（概念图 / 情绪图同义，只作参考；**不改阶段 13 的路线情绪定稿**）。
缩略图自动挂在气泡右下外侧、跟着气泡移动 / 缩放；缩略图下方直接显示关键词；顶栏「概念图 显示中 / 已隐藏」只切显示、不改数据；点缩略图看大图。
「给外泡铺占位图」只给还没有图的流程外层气泡生成占位图；手加的子气泡在选中后单独加。

```jsonc
"bubble": {
  "conceptStyle": "统一画风要求（全关共用，选填）",
  "nodes": [{
    "id": "B1", "label": "进入庭院", "x": 120, "y": 90, "r": 66,
    "concept": {
      "image": "../design/L01_概念图/f-N1_占位.png",
      "keywords": ["压迫", "潮湿", "高墙"],
      "request": "自定义出图要求（你写）",
      "summary": "设计摘要（从设计文档整理，你也能改）"
    }
  }]
}
```

| 字段 | 说明 |
|---|---|
| `nodes[].concept.image` | 随关卡走的图片路径，相对 `level.json` 所在目录（正斜杠）；图放 `<工程>/design/<编号>_概念图/`。生成占位图写 `<气泡 id>_占位.png`（16:9 中性灰底、气泡名 +「概念图待出图」）；换 / 选本地图片自动拷进图库、新文件名、不覆盖旧文件。 |
| `nodes[].concept.keywords` | **出真图后由 AI 看图总结的 3–5 个中文词**（不来自出图前、不收玩法词）；显示在缩略图下方，气泡面板可改。空数组 / 缺省且已有图 → 显示「待出图后总结」。**换图 / 删图会一起清掉**；气泡本身被删时不删图片文件。 |
| `nodes[].concept.request` | 「自定义出图要求」（你写），可选字符串。 |
| `nodes[].concept.summary` | 「设计摘要」（从 `design.md` 及相关场景文档整理出的关键信息，可改），可选字符串。设计文档后续改了**不会自动重写**摘要。 |
| `bubble.conceptStyle` | 全关概念图共用的一段「统一画风要求」（选填）。 |

- 出图提示词（「复制出图提示词」）= `request` + `summary` + `bubble.conceptStyle` 拼起来；**不带**流程前后步骤、时长 / 强度 / 高度。本阶段不调用任何 AI 出图；以后任意工具出图后换进图位。
- 关键词自动同步进 `design.md` 的「概念图关键词」一节（HTML 注释 `lw:concept-keywords:start / end` 包住，工作台唯一维护；每张有图且有关键词的气泡一行「层级 / 气泡名 → 关键词」；改词 / 删词就重写，不列没图 / 没词的气泡）。**图本身不进概括鸟瞰图。**
- 气泡图 `bubble` 仍只在工作台显示与编辑，不进构建包 / UE / 计划图；图片文件在 `design/<编号>_概念图/` 下，用户看得到。流程备份恢复（§3.5.4）连同 `bubble` 里的概念图字段一起带着（旧图文件保留，所以旧备份的图还找得回来）。

#### 3.5.4 流程备份与恢复

- 在流程被替换或发生成组改动之前，先备份**当时的整份流程状态**：`flow`（布局、节点、边与手工位置 / 文字）+ `bubble`（位置、大小、嵌套、通道箭头），即流程图 + 气泡图 + 对应的流程内容一起备。
- **每关最多保留最近 5 份流程备份**，超过 5 份就删最旧的；只涉及本关流程，不影响别的关卡，也不影响本关其他图（概括图 / 区域图）。
- 工作台提供备份列表：每份有**时间、预览、恢复**。**恢复前先把当前状态也备份一份**；恢复会把整份流程状态回到当时（不是只恢复单个节点）。
- 备份放在 `BuildWhiteboxTool/backup/flow/` 下（`<关卡文件名>_flow-<时间>.json`，内含 flow + bubble + drawio 文本）。旧关卡与旧流程图没有被重新访谈确认前不会被自动替换。

### 3.6 birdseye

```jsonc
{ "shapes": [ { "id": "S1", "areaId": "A1", "kind": "floor",
                "aabb": [0, 30, -10, 10, 0, 0.4], "rot": 0, "note": "" } ],
  "markers": [
    { "id": "M5", "areaId": "A2", "kind": "encounter", "tier": "normal", "role": "patrol",
      "path": [[36, -6], [42, 0], [48, 6]],
      "pos": [44, 0, 0], "ref": "E-01 Grunt", "note": "第一波" },   // 一个投放点 = 一只怪；不写 count
    { "id": "M6", "areaId": "A2", "kind": "encounter", "tier": "strong", "role": "guard",
      "pos": [56, 0, 0], "ref": "E-02 盾兵", "note": "第二波" },
    { "id": "M3", "areaId": "A1", "kind": "collect", "tier": "important",
      "pos": [16, -2, 2.4], "ref": "C-01 养成材料", "note": "跳台上" },
    { "id": "M15", "areaId": "A3", "kind": "challenge", "ctype": "platforming", "stage": "practice",
      "precursor": "平台启动前的机械声", "pos": [60, 0, 2], "ref": "中断跳台",
      "note": "只加一个变量：台阶方向变化" }
  ] }
```

- `shape.kind`（19）：`floor` / `wall` / `ramp` / `stair` / `platform` / `bridge` / `doorway` / `window` / `railing` / `prop` / `door` / `cylinder` / `cone` / `cube` / `porch` / `ledge` / `cut` / `mountain` / `ceiling`
  - `door`：工作台新工具的门板（实体薄板，填在墙缺口里）；`cylinder`：圆柱（没转角度时 AABB 是外接方盒，半径取 XY 短边的一半；转过角度带 `obb`）；`cone`：圆锥（同上）；`cube`：立方体（转过角度带 `obb`）；`porch`：门廊的顶板 + 两根柱（3 件同 kind）；`ledge`：窄檐板（**可走**）；`cut`：剔除矩形在工作台里的可见薄片/可点选标记（**只给工作台编辑，不进构建包 / UE / 计划图**——它挖掉的几何已经不在墙 / 栏杆里）；`ceiling`：**天花板（2026-12-16）**——工作台里没有这个手搭工具 / 不写进 `level.json` 的 shapes，只在构建包 `ceilings[]` 里按**每个房间（room / polyroom）的墙顶**生成一块：底 = 房间 `z + wallHeight`、厚 0.2 m（向上）、覆盖房间平面（自定义房间取外接矩形；转过角度的矩形房间带 `obb`）。构建包与 UE 生成把它当普通方块。**2026-12-23 起**：工作台 3D 默认不显示，可在房间 / 自定义房间的属性面板勾选「显示天花板」（`tools[].showCeiling`）只看预览；预览不写进 `shapes` / 构建包 / UE。除 `cut` 外的 kind 都进构建包；UE 分别走 `Blockout_Cylinder`（`cylinder`）/ `Blockout_Cone`（`cone`）/ `Blockout_Window`（`window`），其余走 `Blockout_Box`。
- `shape.group`：可选字符串（1–64 字符），工作台工具写出的**编组键**。新工具用 `tool:<工具 id>`（如 `tool:T1`），旧地形工具用 `door:1` / `corridor:2`。同一 group 的构件在工作台里一起选中 / 移动 / 缩放 / 复制 / 删除；**不参与引擎命名、构建包与玩法判定**，只影响工作台编辑。格式非法报 P1 `SHAPE_GROUP_BAD`。
- `shape.tool` / `shape.part`：仅新工具物化出的构件有。`tool` 指向 `birdseye.tools[].id`，`part` 是工具内稳定部件键（如 `floor` / `wall:s:seg:0` / `panel`）。工作台按 `part` 复用 shape id；**工具生成的 shape 几何由工具参数重算，不要手改**（下一次工具编辑会覆盖）。`tool` 不指向任何工具、或带 `tool` 缺 `part`，报 P1 `SHAPE_TOOL_BAD`。
- `shape.mesh` / `shape.plan` / `shape.collision` / `shape.mountain`：三角网格类构件的几何与元数据（米，`v:[[x,y,z],...]`、`t:[[i,j,k],...]`）。`mesh` = 视觉网格（贴合轮廓的地面 / 局部调整面片 / 山体）；`plan` = 2D 外轮廓 `[[x,y],...]`；`collision`（3c，仅山体）= 碰撞代理网格 = 部件网格 + 每个可站面连通组一个 **55° 帐篷顶盖**（保证代理上没有任何 ≤45° 的朝上可站面，山石不能站、不能爬）；`mountain`（3c，仅山体）= 生成摘要 `{landform, height, seed, finalized, rocks, canyonGap, cuts, baseZ, top, paramsHash, stats, problems}`。旧关卡没有这些字段不受影响；构建包原样透传（`primitives[].mesh / collision / plan / mountain`）。
- `shape.obb`：可选，带朝向的盒体 `{ center:[x,y,z], size:[lx,ly,lz], yaw, pitch, roll? }`（米 / 度，`size` 均 > 0）。`yaw` 从 +X 转向 +Y 为正，`pitch` 为正是沿 yaw 方向升高（负为下坡）；`roll` 绕盒体自身 X 轴翻滚，可选、缺省 0（2026-12-13，装饰三轴旋转用）。三个角的组合顺序 = UE 的 `Rotator(roll, pitch, yaw)`（`R = Rz(yaw)·Ry(−pitch)·Rx(roll)`），引擎里用同一个 Rotator 就能摆出同样姿态。**有 `obb` 时 `aabb` 必须等于 `obbAabb(obb)`（世界轴对齐包围盒），`rot` 写 0**；2D 按俯视投影多边形画，3D / UE 按 8 角点建旋转盒。结构非法报 P1 `SHAPE_OBB_BAD`，`aabb` 与包围盒偏差 > 1 mm 报 P1 `SHAPE_OBB_AABB_MISMATCH`。没有 `obb` 的构件一切如旧；老数据没有 `roll` 字段按 0 处理，几何逐值不变。

**用户编组（`birdseye.groups[]`，可选，PLAN §10.3.5）**

工作台里「多选 → 成组」写出来的编辑层数据。**与 `shape.group` 是两回事**：`shape.group` 是工具物化自动生成的编组键（格式受校验），`birdseye.groups` 是用户手动的编组，存的是「单位」引用。**只影响工作台里的选中 / 拖动 / 删除；不进构建包、不进 UE**（引擎里仍是一堆方块，没有新 actor / 新 tag）。

```jsonc
"groups": [
  { "id": "G1", "name": "入口组",
    "members": [ { "type": "group", "id": "tool:T1" },     // 工具整件
                 { "type": "shape", "id": "S9" },          // 裸构件
                 { "type": "marker", "id": "M3" } ] }
]
```

- `id`：`G<数字>`，同一份文档内唯一；`name`：非空字符串（工作台默认「组 N」，右栏可改）。
- `members[].type`：`group`（工具物化出来的一整件，`id` 就是 `shape.group`）/ `shape` / `marker`；`members[].id` 对应各自集合的 id。
- **一个单位只能在一个组里**；成员必须真实存在（`group` 至少要有一件构件挂在上面）。
- 工作台行为：点组内任一件 = 选中整组；拖动 = 整组走；双击 = 进组单选（`Esc` 回整组）；「解散组」只删这条记录，构件位置一件不动。
- 校验码：结构 / 重名 / 重复成员 / 空成员 / 一件在多组 → P1 `GROUP_BAD`；成员引用不到 → P1 `GROUP_MEMBER_MISSING`。没有 `groups` 键 = 老文档，不受影响。

**工具参数（`birdseye.tools[]`，逐区白盒新工具）**

`tools[]` 是参数的唯一可编辑源；`shapes[]` 是它物化出来的实体几何（构建包 / UE 仍只读 `shapes[]`，不认 `tools[]`）。工作台每次拖动 / 改参数后重算受影响工具的 shapes，旧工程没有 `tools[]` 不受影响。

```jsonc
"tools": [
  { "id": "T1", "type": "room", "areaId": "A1", "footprint": [2, 8, 2, 7], "z": 0,
    "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4 },
  { "id": "T2", "type": "door", "areaId": "A1", "center": [5, 2.15], "axis": "x",
    "width": 1.04, "height": 2.02, "thickness": 0.3, "z": 0,
    "host": { "tool": "T1", "side": "s", "seg": 0 }, "t": 0.5 },
  { "id": "T3", "type": "corridor", "areaId": "A1",
    "path": [[2, 9, 0], [8, 9, 0], [8, 13, 0]], "width": 2.4, "wallHeight": 2.6,
    "wallThickness": 0.3, "floorThickness": 0.4, "z": 0,
    "endAutoAlign": [false, true],
    "endAnchor": [{ "tool": "T1", "u": 1.0, "v": 0.5 }, null] },
  { "id": "T4", "type": "wall", "areaId": "A1", "line": [2, 15, 8, 15],
    "axis": "x", "thickness": 0.3, "height": 3, "z": 0 },
  { "id": "T41", "type": "railing", "areaId": "A1", "line": [2, 17, 8, 17],
    "axis": "x", "thickness": 0.1, "height": 1, "z": 0 },
  { "id": "T5", "type": "cylinder", "areaId": "A1", "center": [12, 5],
    "radius": 1, "height": 3, "z": 0, "host": { "tool": "T7" } },
  { "id": "T6", "type": "polyroom", "areaId": "A1",
    "polygon": [[2, 2], [8, 2], [8, 6], [5, 6], [5, 9], [2, 9]],
    "z": 0, "wallHeight": 3, "wallThickness": 0.3, "floorThickness": 0.4 },
  { "id": "T7", "type": "platform", "areaId": "A1", "footprint": [10, 16, 3, 8],
    "z": 0, "floorThickness": 0.4 },
  { "id": "T8", "type": "polyplatform", "areaId": "A1",
    "polygon": [[18, 2], [24, 2], [24, 7], [18, 7]], "z": 0, "floorThickness": 0.4 }
]
```

| type | 必填 | 几何口径 |
|---|---|---|
| `room` | `footprint [x0,x1,y0,y1]`、`z`、`wallHeight`、`wallThickness`、`floorThickness`；可选 `hiddenWalls`、`showOverlapWalls`、`showCeiling`（见下） | 地面铺满 footprint；南 / 北墙吃满 x，东 / 西墙夹在南北墙之间（墙角不重叠）；一扇门由独立 `door` 工具挂在 `s` 墙，墙在门宽处断成左右两段，门高 < 墙高时补过梁 |
| `corridor` | `path`（折线，至少 2 点；点可写 `[x, y, z]`，`z` 缺省用工具的 `z`）、`width`（净宽）、`wallHeight`、`wallThickness`、`floorThickness`、`z`；可选 `endAutoAlign` + `endAnchor`（端点联通，见下）、`hiddenWalls`（见下） | 每段**一整块带朝向的地面**（OBB，顶面过两端点连线）；转角用**偏移折线斜接**：段外墙中心线在外斜接点 `M` 相交、内墙中心线在内交点 `I` 相交（偏移量 `c = width/2 + wallThickness/2`，斜接距离 `c·tan(θ/2)`）；**90° 转角**改成两段墙拼满：进入段外墙顶到外轮廓角点 `L + o`、内墙止于 `L − o`（离开段内墙的外表面），离开段外墙从 `−width/2`（进入段外墙内表面）起、内墙从 `+width/2`（内角点）起 —— 转角缺口 0、墙顶不共面；**非 90°** 转角要补的是菱形，两块矩形墙拼不满（缺口约 0.02–0.04 m²），仍按斜接点收墙，属已知 OBB 限制；转角另加一块**进入段外带补块**（沿入射方向再延伸 `o·tan(θ/2)`，横向 `W = width + 2 × wallThickness`，顶面比路径点高 `CORNER_LIFT = 0.02`）；两侧墙**永远是竖直墙**（2026-12-11 改口径，不再随坡倾斜）：`pitch = 0`、墙顶水平，从本段**低端地面**立到**高端地面 + `wallHeight`**——坡道两侧是一堵落地高墙，坡顶那端与平段墙顶齐平，坡道与平段的接口没有台阶 / 斜切口 / 补块；**没有** `wall:cap:*` 收口墙、`post:*` 端柱和 1 cm 横向错位；坡道段墙高 = `wallHeight` + 本段落差，墙底伸到坡面以下（外面看是落到地面的高墙）；挂在这面墙上的门窗 / 窗台 / 窄檐按沿墙坡度抬到坡面上；**不强制正交 / 水平，允许折返（转向角 30°–150°）**；转向角 ≥ 170°、外侧尖角比相邻段还长、补块压到本通道其它段，都拒绝；落在**其它通道净宽通行带**里的墙体会被自动切断（断到底、不留过梁，z 区间重叠才切，通道自己的墙不被自己的带切，装饰墙不受影响） |
| `polyroom` | `polygon`（闭合多边形，首尾不重复，≥ 3 边，**任意角度**，斜边合法）、`z`、`wallHeight`、`wallThickness`、`floorThickness`；可选 `hiddenWalls`、`showOverlapWalls`、`showCeiling`（见下） | 自定义房间：地面 = 横平竖直的轮廓走「顶点 x / y 划网格、格心在轮廓内的格子纵向合并」，带斜边的轮廓改走 **x 向切片**（切片边界取顶点 x、跨度 0.25–0.75 m，误差就是这点台阶），两种都**互不重叠**；墙在**轮廓内侧**，中心线 = 每条边向内偏移墙厚一半（逆时针轮廓的左法线），相邻偏移线求交得拐角；**两段都横平竖直的直角**靠 `t × t` 方块角柱 + 墙缩 `t/2` 填角（与正交时代逐值一致），**斜角**改成墙一直顶到交点、两段墙自己相交填角（不进角柱，因此不重叠，角上留极小缺口）；斜边上的墙段是带朝向的 `obb`（`size = [墙长, 墙厚, 墙高]`，`aabb = obb 世界包围盒`），2D / 3D / 构建包 / UE 都按 obb 走。每段墙是门宿主：`side: 'in'` + `seg` = 边序号，**斜墙照样挂门 / 门廊 / 窗 / 窄檐**（窗留窗台段 + 过梁段，门板 / 窗台板带 obb）；通道 / 桥的通行带、别的房间交叠也**照样切断斜墙**（断到底）。**不自动加门**；自交 / 少于 3 边 / 面积 0 / 边太短都拒绝；闭合边由「最后一点连回起点」自动补上，不做拉正、不加点 |
| `platform` | `footprint [x0,x1,y0,y1]`、`z`（地面顶面标高）、`floorThickness`（板厚，向下沉） | **矩形平台 = 没有墙的房间**（2026-12-12）：只物化一块 `kind: floor` 的地面（顶面 = `z`、底 = `z − floorThickness`），**不带墙、不带门**；最小 0.6 × 0.6 m（不受房间 2.4 m 墙厚约束）。装饰落在它上面时挂给它（`host`），随它平移 / 缩放 / 升降 / 删除 |
| `polyplatform` | `polygon`（闭合多边形，首尾不重复，≥ 3 边，任意角度）、`z`、`floorThickness` | **自定义平台 = 任意角度轮廓的地面**：地面块与 `polyroom` 同一套网格 / 切片分解（`kind: floor`），但不生成墙、不生成角柱、不带门；自交 / 少于 3 点 / 面积 < 0.25 m² 拒绝 |
| `wall` | `line [x0,y0,x1,y1]`、`axis`（`x` / `y`）、`thickness`、`height`、`z`；可选 `host`（装饰挂载）、`railingWalls`（见下） | 一段轴对齐墙；门挂上时同一套断墙 / 合墙。落在房间 / 平台 / 通道 / 桥 / 窄檐上时记 `host`，跟着宿主走。**不支持 `hiddenWalls`**（2026-12-13 用户拍板：单独创建的墙不参与墙体隐藏，老数据里的 `hiddenWalls` 载入时清掉），但**可以 `railingWalls: ['main:0']` 换成栏杆**。 |
| `railing` | `line [x0,y0,x1,y1]`、`axis`（`x` / `y`）、`thickness`、`height`、`z`；可选 `host`（装饰挂载） | 独立栏杆装饰（2026-12-15）：与 `wall` 同一条线骨架、同套移动 / 旋转 / 缩放 / 挂载，但物化成 `kind: railing`（`part: railing:main:rail`），不接收门窗 / 窄檐。默认长 4 m、高 1 m、厚 0.1 m；是装饰五类之一，不做 `hiddenWalls`。**数据里一根栏杆仍是一件 `railing`（长度 × 厚度 × 高度，碰撞 / 尺寸口径不变），3D 按栅栏造型显示**：两端 + 沿长每约 2 m 的方立柱、立柱之间三道横杆（22% / 52% / 82% 高度，矮于 0.45 m 时两道），横杆之间透空、不是实心板；工作台的栅栏造型与 UE `Blockout_Railing` 蓝图同款。 |
| `cut` | `center [x,y,z]`、`yaw`（度，0 = 沿 +X）、`width`、`height`；可选 `plane`（`'wall'` 缺省 / `'floor'`）、`host {tool}` | **剔除（2026-12-16）**：墙面上的竖向矩形（`plane` 缺省或 `'wall'`）：`center[2]` 是矩形中心高度，`width` 沿墙、`height` 竖直；把与矩形体积（宽 × 高 × 法向 1.2 m）重叠的**所有墙 / 栏杆**挖掉。覆盖范围：房间 / 自定义房间 / 通道侧墙、独立墙、独立栏杆、`railingWalls` 换成的栏杆、桥的侧墙与栏杆。**持续生效**：拖动 / 拉伸矩形，缺口实时跟着变；移离或删除剔除，被挖掉的件按原参数恢复。矩形自身物化 1 件 `kind: cut` 的薄片标记（`size=[width,0.04,height]`、`part:'panel'`、`group:'tool:<id>'`，3D / 2D 可点选；3D 选中后 8 个手柄拉宽 / 拉高）；**标记只给工作台用，不进构建包 / UE**。**宿主跟随**：宿主平移 / 升降 / 缩放 / 旋转 / 镜像 / 复制 / 删除时，剔除的位置（缩放时只挪位置、不改宽），随宿主走 / 删；`host` 口径与装饰挂载同一张宿主表（不含 `wall` / `railing` 自身——无宿主的独立墙/栏杆上的剔除 `host:null`，仍按几何生效）。**地板剔除（2026-12-17）**：`plane: 'floor'` 是贴在水平面上的矩形；`center[2]` 记地板顶面标高，`width`（沿 u）与 `height`（平面内第二个方向，沿 v）两个尺寸都在平面内。只切**房间 / 自定义房间 / 矩形平台 / 自定义平台的地板件（`kind: floor`）**和**装饰·平台（`deck`）的台板件（`kind: platform`，只切 `body`，不切立柱 / 填充支承）**：整块板厚一起穿透，剩余仍是矩形件（最多四块）。只作用于绑定宿主自己的地板（`host.tool` = room / polyroom / platform / polyplatform / deck）；`host: null` 时按 `center[2]` 落在板厚范围内匹配。通道地板、桥、窄檐、楼梯的平台不在可剔除范围。标记 `size=[width,height,0.04]`、中心 = `center[2] + 0.02`（贴顶面、水平薄片）；`host` 跟随与墙面剔除同口径（含 `deck`：移动 / 升降 / 缩放 / 旋转 / 镜像 / 复制 / 删除都连剔除一起）。**山体缺口（3b 重做；3b-3b 联动）**：`host` 指向山体（`type: "mountain"`）的剔除即山体缺口，**不写 `plane`**（缺省 wall 口径）；`center` = 缺口中心 `[x, y, z]`，`width` = 缺口宽、`height` = 缺口深（水平面内），可选 `depth` 挖深（不写 = 挖穿）与 `yaw`；物化成水平薄片 `size=[width, height, 0.04]`、中心 z = `center[2] + 0.02`。宿主山体平移时剔除 `center` 的 x / y / z 跟着加同一 delta（缺口相对山体位置不变）；删山体时挂着的剔除工具与薄片一并级联删除（不留孤儿）；既有孤儿剔除（老存档宿主已删）不崩、不再算山体缺口。校验（`validate_layout.py`）：cut 的 `host.tool` 放行 `mountain`（`plane: 'floor'` 仍放行 `deck`），指向其它不可挂载工具仍报 P1 `TOOL_BAD`。 |
| `door` | `center [x,y]`、`axis`、`width`、`height`、`thickness`、`z`；可选 `host` | `host = {tool, side, seg}`：房间 `side` 为 `n/e/s/w`，通道 `left/right` + 段号 `seg`（斜接后通道只有段侧墙，没有 `corner` 平台边墙），装饰墙 `main`；`t` 是沿宿主墙 0–1 的位置。有 `host` 时门板填在墙缺口里、`center` 只作脱落位置备份；无 `host` 是自由门 |
| `mechdoor` | `center [x,y]`、`axis`、`z`、`placementId`、可选 `sizeOverride`、`host`、`t`；`width` / `height` / `thickness` 是**派生缓存**（米） | **可交互门（2026-12-31）**：挂墙按门的尺寸开洞（复用断墙 / `sideOpenings` / `wallcut`），**不物化门板**（不生成 `kind: door` 的 shape，洞里是空的）；洞的位置自动记一处 `prototypes.placements[]` 落点并双向关联（门 `placementId` ↔ 落点 `doorToolId`），绑本关「机关_门01」的机关设计卡（没有就自动补登记）。**尺寸唯一真相源 = 落点 `params.doorWidth` / `doorHeight` / `doorThickness`（厘米）**；默认值由本关 `metrics` 的 `metricsDoor` 派生（关卡级通用值），`sizeOverride: true` = 这扇门单独调整过、不再跟 `metrics`。校验：门高 ≤ 墙高 − 0.20 m、门宽 ≤ 墙段长 − 0.40 m、并在门01 的 `paramSpecs` 上下限里，超了**拒绝写入**（不裁剪） |
| `cylinder` | `center [x,y]`、`radius`、`height`、`z`、`yaw` / `pitch` / `roll`（三轴角度，缺省 0）；可选 `host`（装饰挂载） | 三个角全 0：AABB `[cx-r,cx+r,cy-r,cy+r,z,z+h]`；2D 画圆、3D 画圆柱。三轴转过角度：出 `obb`（`size = [2r, 2r, h]`），中心已按「最低点落在 `z`」抬好；2D 按真实投影轮廓（躺下时是长条）、3D 按 obb 三根轴摆圆柱。滚 / 倾过的装饰不再当别人的叠放台面。落在房间类型 / 通道 / 桥 / 断桥 / 窄檐上时记 `host = {tool}` |
| `ledge` | `host {tool, side, seg}`（**必填**，指向房间 / 通道 / 墙的墙段）、`t`（沿宿主墙 0–1）、`out`（`+1` / `-1`，沿宿主墙法向挑出）、`width`（沿墙长）、`depth`（挑出）、`height`（距地高）、`z`（= 宿主地面标高）；可选 `thickness`（默认 0.2）、`center` / `axis`（宿主段消失后的退化备份） | 檐板 = 宽 × 挑出 × 板厚，顶面 = `z + height`；横向中心压在墙面上、沿 `out` 挑出 `depth/2`；**不切墙**、不改宿主墙段；**可走**（构建包 `walkable:true`、进 `WALKABLE_KINDS`）；宿主工具被删时一起删。**新建时自动贴墙**（2026-12-11）：落点在房间 / 自定义房间 / 通道的平面范围里时不限距离，吸到最近的可见墙；落在外面时墙在 3 m 内也吸。附近没有可挂的墙才拒绝，不落成自由檐。**朝向跟宿主墙**（斜墙也是）：`shape.obb.yaw` = 墙的方向，二维按 obb 投影多边形画、选中框与 8 个手柄也按檐板自己的方向摆（`lh:<沿墙>:<挑出>`），拖手柄只改 `width` / `depth` 与沿墙位置（`resizeLedgePlan`），**不按世界轴包围盒缩放**（3 × 0.8 的檐板在 45° 墙上包围盒是 2.69 × 2.69，按它会撑成方块）；挑出始终从墙面往外长、宽不超过墙长 |
| `bridge` | `path`（折线，至少 2 点，`[x,y]` 或 `[x,y,z]`）、`width`、`z`、`floorThickness`；可选 `wallThickness`（0 = 无侧墙）、`railing`（默认 `true`，高 1.0，kind `railing`）、`archHeight`（拱高，米，默认 `0` = 直桥）、`endAutoAlign` + `endAnchor`（端点联通，见下） | 每段一块带朝向的地面（顶面过两端点连线，转角补块与通道同口径）+ 可选两侧栏杆 / 矮墙；桥端头撞墙自动开洞（断到底，装饰墙不受影响）；`tools[].type` 区分桥 / 断桥。`archHeight > 0`：桥面沿**圆弧**起拱（两端不动、中间抬 `archHeight` 米），物化时按每块约 1.2 m 切成多块斜桥面（仍是 `kind: bridge` 的 OBB，栏杆 / 侧矮墙同样跟拱），`tool.path` 与平面形状不变 → 二维仍是原来那条直带；拱高上限按最陡一段 ≤ `maxSlopeDeg`（44°）校验，超了拒绝 |
| `brokenbridge` | 同 `bridge`（含 `archHeight`、`endAutoAlign` + `endAnchor`） | 几何与桥相同，只在末端不接任何东西（不额外留缺口、不报错）；`shape.kind` 仍是 `bridge`，靠 `tools[].type` 区分 |
| `porch` | `center`、`axis`、`width`、`height`（洞口净高）；可选 `host`（同门）、`t`（0–1）、`canopyDepth`（默认 1.2）、`canopyThickness`（默认 0.25）、`postSize`（默认 0.3） | 切洞 `[z, z+height]`（上方留过梁），另出 3 件 kind `porch`：顶板（底面 = `z+height`、厚 `canopyThickness`、宽 = 洞口宽 + 2×`postSize`、从墙外表面向外挑 `canopyDepth`）+ 两根柱（截面 `postSize`，柱底 = `z`、柱顶贴顶板底面，位于洞口两端外侧、贴着墙外表面） |
| `window` | `center`、`axis`、`width`、`sill`（窗台高）、`height`；可选 `host`（同门）、`t`（0–1）、`sillDepth`（默认 = 宿主墙厚 + 0.1）、`sillThickness`（默认 0.12） | 切洞 `[z+sill, z+sill+height]`；墙**保留** `[z, z+sill]` 窗台墙段与 `[z+sill+height, 墙顶]` 过梁段；窗工具自身只出 1 件 kind `window` = **窗台板**（顶面 = `z+sill`、宽 = 洞口宽、深 = 墙厚 + 0.1，中心压在墙中心线上），**不填窗扇板**（3D 要能看见洞口） |
| `cone` | `center [x,y]`、`radius`、`height`、`z`、`yaw` / `pitch` / `roll`；可选 `host` | 圆锥装饰（2D 画圆、3D 锥、UE `Blockout_Cone`）；三轴角全 0 时 AABB `[cx-r,cx+r,cy-r,cy+r,z,z+h]`，转过角度出 `obb`（`size = [2r, 2r, h]`、锥尖在 +w 那头），2D 画投影轮廓、3D 按三根轴摆锥，不可走 |
| `cube` | `footprint [x0,x1,y0,y1]`、`center`、`width`、`depth`、`height`、`z`、`yaw` / `pitch` / `roll`；可选 `host` | 立方体装饰（2D 方 / 斜方、3D 盒、UE `Blockout_Box`），不可走；转过角度出 `obb`（`size = [width, depth, height]`），倾斜 / 翻滚后平面图里的 `footprint` 仍是「未倾斜的地面矩形」，自身盒子以 `center` + 长宽 + `yaw` 为准 |
| `stair` | `path`（至少两个点 `[起点[x,y], 拐点[x,y], …, 终点[x,y]]`，折线）、`width`（梯段宽）、`stepHeight`（单级高，默认 0.18 m = 18 cm）、`stepRun`（单级步长，默认 0.28 m = 28 cm，默认坡度约 32.7°）、`mode`（`straight` 直线（默认）/ `arc` 圆弧）、`curveAngle`（圆弧角度，5–180°，默认 90°）、`curveSide`（`left` 左弯（默认）/ `right` 右弯）、`z`（起步面 = 第一个点点击处的能站面顶面高度；2D / 3D 同口径，点空 / 不是能站面才落回这一层地面）；可选 `riseTarget`（终点对高：总升高目标，米；3D 里最后点中比起点高的能站面时自动写入）、`host` | **装饰·楼梯（2026-12-16，2026-12-17 改路径式，当晚支持连续多段 + 转角平台；可走）**：像通道一样连续点起点 / 拐点，双击或 Enter 完成；`path` 至少 2 个点。**第一个点决定楼梯的起始高度**（2D / 3D 一致：第一下点中能站面就取那个面的顶面作 `z`；点空才按这一层地面）。**相邻线段的转向只支持 90° 或 180°**（同向直行会并入上一段；斜角拐点拒绝）；选中后可拖每个拐点手柄改路径。**多段（`mode: straight`）**：每段是一段飞行，转角处自动生成水平休息平台（`kind: platform`，同属本工具；90° = 梯宽 × 梯宽方块，180° 折返 = 梯宽 × 2 梯宽长方块，并把折返后的飞行往 `curveSide` 一侧并排错开一个梯宽，默认左）；飞行在平台边缘各让半个梯宽收住，平台顶面 = 到这一步的累计升高。**终点即最后一级台阶（2026-12-17 再改）**：路径就是形状，最后一级的外沿正好落在最后点击的终点（XY 不缩不扩）；**每级实际踏面 = 该段飞行水平长度 ÷ 该段级数**（不再按步长提前收住）。**级数**：没有 `riseTarget`（2D 画 / 3D 终点没点中更高的能站面）时，每段飞行分别 = 该段飞行水平长度 ÷ 单级步长（四舍五入，至少 1 级）后合计，**总升高 = 总级数 × 单级高**（自动推导，不再手填 / 不存 `height`）；有 `riseTarget`（3D 里最后点中的能站面比起点高）时，**总升高 = 终点面 − 起点面**（最上一级对齐终点高度），总级数 = 总升高 ÷ 单级高（四舍五入，至少 1 级、每段至少 1 级）再按各段水平长度分摊，单级实高 = 总升高 ÷ 总级数。**单段**：直线 = 两点距离；`mode: arc` 圆弧仍只用于单段两点，弧长 = 半径 × 角度（半径 = 弦长 ÷ (2 sin(角度/2))、`curveSide` 决定向左 / 向右弯、`curveAngle` 默认 90°），按踏步边界拆成最多 64 段短直梯（`seg:i`）。物化：每段直线飞行 1 件 `kind: stair`（首段 `body`、后续 `flight:i`，UE `Blockout_Stairs_Linear`），圆弧同上；每件 stair shape 带 `stairSteps` = 这一段实际几级（工作台 3D 预览与 UE `NumberOfSteps` 共用）；平台是普通 `platform` 厚板、不带 `stairSteps`。新楼梯工具按**单级高 ≤ `maxStep`** 校验（`STAIR_STEP_TOO_HIGH`），不再套老的整段投影 ≥ 1.2 × 总高规则。挂载口径同立方体 / 圆锥（落到承托面上记 `host`；宿主移动 / 缩放 / 旋转 / 删除时跟着走，自身尺寸不变）；不切墙、不切楼板。 |
| `deck` | `footprint [x0,x1,y0,y1]`、`center`、`width`、`depth`、`yaw`、`height`（距地高，默认 3）、`thickness`（板厚）、`z`（承托面）；可选 `host`、`base`（`posts` 立柱式（默认）/ `fill` 填充式） | **装饰·平台（2026-12-16，可走；2026-12-17 加支承形式、默认距地高 3 m）**：台板物化成 1 件 `kind: platform`；**顶面 = z + height、底 = 顶 − thickness**，`thickness ≤ height`。**自动落地支承**（同属本工具、同一 group，随宿主移动 / 旋转 / 删除）：`base: "posts"` 在四角各出一根 `kind: cylinder`（半径 0.15 m）从 z 顶到台板底；`base: "fill"` 在下方出一块 `kind: cube` 的方柱从 z 顶到台板底，平面四边各内收 0.4 m（小平台按 1/4 边夹住）。支承是普通 shapes，构建包 / UE 一视同仁；**支承形成挡人几何（不可走），台板才可走**。挂载口径同立方体 / 圆锥；不切墙；平台上可继续放装饰（承托面按 `platform` kind 认） |

- **装饰挂载（2026-12-12 用户拍板；2026-12-15 起多独立栏杆）**：`cylinder` / `cone` / `cube` / `wall` / `railing` 五类的 `host` 可以是 `{tool}`（指向房间类型 / 通道 / 桥 / 断桥 / 窄檐），也可以是 `null`（自由摆放）。**新建与拖动都按落点重新判断**：落点下面有承托面就贴上去并挂给托着它的构件；没有承托面就停在落点高度、`host: null`。宿主平移 / 升降 / 缩放 / 镜像 / 复制 / 删除时装饰跟着走；**宿主缩放只按比例挪装饰的位置，装饰自己的尺寸不变**（房间放大，椅子还是原来那么大）。装饰拖离宿主就重新判断（落到别处 → 改挂或取下）；「从构件上取下」把 `host` 置 `null`、位置不动：**五类装饰的按钮都在视口顶部中央**（只在挂着宿主时出现，右栏「挂载」一行只留状态文字；2026-12-13 用户拍板）。

- **落点标高（2026-12-12；房间类型 2026-12-13 改口径）**：**房间类型**（房间 / 自定义房间 / 矩形平台 / 自定义平台）的 `z` 按**初始点击位置**定三档 —— ① 点下面有能站的面（房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面；斜面与倾斜 / 翻滚过的顶面不算）就取最高的那块顶面；② 否则取**当前选中层的层底**（楼层条选 2F 就按 2F；选中「全部」按 1F）；③ 连楼层都没有就 0。判定在 `workbench/src/shared/room-base.js` 的 `roomBaseZ()`；初始点击位置不在找回区域的高度范围里时这个区域不算数（不按区域收边、也不按区域净高拒建）。**其它工具**（通道 / 桥 / 窄檐 / 装饰…）仍按 2026-12-12 的规则：落点下面有面就贴它的顶面；下面没有面就取**同层平地面里最低的那块顶面**（没有就取层带下限；在区域里取区域底面）。**斜面不当落点面**：层里有坡道 / 楼梯时，不能再拿「这一层最高的面」冒充层底。判定在 `walkableTopFor()`（有区域）与 `noAreaPlacementZ()`（无区域），`isStandSurface()` 排除带 `obb.pitch` 的斜面。
- **装饰贴地 + 挂载（2026-12-11 贴地 / 2026-12-12 加挂载）**：`cylinder` / `cone` / `cube` / `wall` / `railing` 五类的 `z` 在放置与拖动时由工作台先取落点下面的承托面顶面 —— 承托面 = 能站的面（`floor` / `platform` / `bridge` / `ledge`）+ 已放装饰的平顶（`cube` / `cylinder`，可以叠放）；圆锥顶是尖、墙顶 / 栏杆顶只有一条窄边，不当叠放面。**落点下面没有承托面也允许放**（2026-12-12 改口径，旧「拒绝放置 / 拖框变红」作废）：这时停在落点高度、`host: null`。承托面属于哪个构件（房间类型 / 通道 / 桥 / 断桥 / 窄檐）就记成 `host`，见上面「装饰挂载」。顶面一样高时优先构件自己的地面（区域里常见一整块无 `tool` 的裸地面压在同一标高，不能让它抢走挂载）。判定纯函数在 `workbench/src/shared/leveltools.js` 的 `decorGround()`。右侧「地面标高」数字框仍是手动覆盖入口。
- **装饰三轴旋转（2026-12-13 用户拍板）**：`cylinder` / `cone` / `cube` 在 3D 里可以绕自身三个轴转（UE 式环），三个角落在 `tools[].yaw` / `pitch` / `roll`，与右栏三个角度框、2D 整组旋转同一套。**转轴 = 底面中心**：平面位置（`center`）不动；转完物化时按**最低点**落回承托面（`tool.z`），所以躺平 / 斜靠都仍然「放在地上」，不插地也不悬空；`host` 挂载关系不变。`pitch` 允许到 ±180（躺平 = 90、翻过来 = 180），`roll` 绕自身 X 轴。装饰·墙（`wall`）**不在**这套里：墙上挂门窗、切墙规则都按竖直墙算。倾斜 / 翻滚过的 `cube` / `cylinder` 不再当别人的叠放台面（顶面不是水平面）。判定与物化在 `workbench/src/shared/decor-rotation.js`（`decorFrame` / `decorObbOf` / `decorShapePlanPolygon`），拖环交互在 `view3d.js`（Shift 按 15° 吸附，一次拖动 = 一步撤销，Esc 取消）。
- 断墙规则：宿主墙按门宽切成左段 / 右段；门高 < 墙高时补过梁；门板与墙段不重叠。门拖离宿主墙超过阈值就脱落，墙合回一段；拖回墙上重新吸附。
- 通道门挂在某一段侧墙（含斜墙 / 坡墙）上时只断那一段；其它墙段保留。坡墙上的门板是竖直的、底落在坡面（按沿墙坡度抬升）。老数据里 `host.side === 'corner'` 的门找不到宿主，**退化为自由门**（`attached: false`），不报错。
- **房间互切**：两个 `room` / `polyroom` 俯视交叠且 z 区间重叠时，交叠区里**这两个房间自己的墙**整段取消（断到底、不留过梁）；装饰墙（`wall` 工具）与通道侧墙不动。删 / 移开一个后，另一个的墙按原参数恢复。**重合的墙只留一面（2026-12-12 用户拍板）**：两间房在同一条线上各有一面墙时（东西重叠时的南墙 / 北墙就是这种），先建的那间房留墙、后建的那间**让位**——否则两面一起取消会在接缝上撕开一个缺口，横穿接缝的墙看着像断了。朝向彼此、并不重合的两面墙（东墙 / 西墙）照旧整段取消，两间房因此连通。**门优先（2026-12-12 用户拍板）**：这段互切正好压着挂在本墙上的门 / 门廊时，这一段互切让位 —— 这面墙保留、只按门洞开洞（门洞 + 两侧墙垛 + 门楣都在）；重叠区里没门的部分仍整段取消。已知边界：两房「完全包含」且被包房间的墙上没有门时，四面墙按字面全取消。**重叠墙体显示开关（2026-12-12 用户拍板）**：`room` / `polyroom` 可选 `showOverlapWalls`（见 §3.6），开了的那间在交叠区的墙保留；不开的房间照旧整段取消，默认行为一字不变。
- **门洞穿透（2026-12-12 用户拍板）**：一扇门 / 门廊正对着**另一间房的墙或通道侧墙**时，那面墙按同一个门洞切开 —— 两侧留墙垛、上面留门楣（门洞高 = 洞口高，比墙高就补过梁），所以两间房正好贴着放、或房间对着走廊时都能走通。两个方向都算：房间墙上的门切通道侧墙，通道侧墙上的门也切房间墙。只切房间类型 / 通道的墙：门自己的宿主墙走正常开口，装饰墙不会被穿透，`window` 也不穿透。门移走 / 删掉 / 改宽高、宿主墙被隐藏时，打出来的洞跟着合回去或改尺寸。
- **通道端点的门窗不让位**：通道入口 / 出口那段墙遇到已挂的门 / 门廊 / 窗户时，墙只按该开口断（门洞 + 两侧墙段 + 门楣都在）；通道**中段**穿门照旧断到底。
- **装饰墙（手动放的墙）只被门窗开洞**：`wall` 工具的墙不参与通道 / 桥的通行带切断（与「房间互切不动装饰墙」同一口径），只有挂在它上面的门 / 门廊 / 窗户会在墙上开洞；通道或桥横穿手动墙时手动墙一条不动，别的房间的门洞穿透也不动它。
- **窗台**：`sill > 0` 时洞口下沿保留 `[z, z+sill]` 窗台墙段、`sill+height` 以上留过梁；窗工具只出窗台板（不出窗扇板）。
- **宿主级联**：宿主工具被删除时，挂在上面的门 / 门廊 / 窗户 / 窄檐 / 装饰（圆柱 / 圆锥 / 立方体 / 装饰墙 / 独立栏杆 / 剔除；山体上的剔除 3b-3b 起也随山体级联删除、不留孤儿）一并删除；宿主某一段因几何变化消失时，门窗退化为自由摆放、窄檐退化为自由放置（保留 `center` / `axis`，`host: null`），不静默丢数据。
- `tools[].id` 唯一（`T1`…）；`tools[]` 只给工作台用，不进构建包。
- **端点联通**（`corridor` / `bridge` / `brokenbridge` 通用，2026-12-13；原 TASK-037 的「通道端点自动对齐」升级而来）：
  - `endAnchor`（可选）：`[起点, 终点]`，每项是 `null`（这一端没联）或 `{ "tool": "<房间工具 id>", "u": 0–1, "v": 0–1 }`。`u` / `v` 是端点相对宿主**自身盒子**的归一化位置（房间 / 平台用 `center` / `width` / `depth` / `yaw`；自定义房间 / 平台用轮廓的世界包围盒，转过角度后会有几厘米偏差）。宿主只认房间类型（`room` / `polyroom` / `platform` / `polyplatform`）。**联上以后宿主怎么变这一端就怎么跟**：高度 = 宿主 `z`，平面位置按 `u` / `v` 跟着宿主平移 / 缩放 / 转向。两端都没联时删掉这个字段，否则写 `[起点, 终点]`、没联的那端写 `null`。
  - `endAutoAlign`（可选）：`[起点, 终点]` 两个布尔值，`false` = 该端已解开（解开时锚一起清掉），缺省 = 两端都联；两端都联时不写这个字段。
  - **什么时候联上**：新建时端点**点中的那件**（房间 / 平台，落在它的墙上也算）优先；没有点中时按落点下面压着的那件（最近、一样近取小的那件；不超过 0.65 m）。运行中「没有锚」的端点只有**高度就贴着那件宿主地面（±0.5 m）**时才自动补链 —— 所以整条通道 / 桥被抬高 / 降低过以后不会自己补回来（那一端留在原处，右栏写「未联通」）。
  - **44° 判定**：连接要求这一段按新高度算的坡度 ≤ `maxSlopeDeg`（44°），够不着就不连（右栏写「够不着」、视口下方红字提示）。**已经联上的**端点在宿主升得太高时**只跟到 44° 为止**（右栏写「跟到 44° 为止，还差 x 米」），不会把折线拉成走不上去的陡坡；两点折线两端都联时按「先钉住动得少的那端、另一端点夹到 44°」成对处理，重复编辑不会一次一点往上爬。
  - **手动坡度让位**（2026-12-13 用户拍板）：已经联上的那一端，用户手动填的坡度下一帧会被宿主地面高度覆盖，不再保留「手动坡度保护」。
  - **解链**：整条通道 / 桥被拖动 / 抬高 / 旋转 / 缩放 / 镜像 / 复制时，端点联通先解开再按新落点重判（否则会被旧宿主拉回原处）；宿主被删时锚自动清掉。字段结构坏了 / 宿主不是房间类型时报 P1 `TOOL_BAD`。
- `hiddenWalls`（可选，只用于 `room` / `polyroom` / `corridor`）：被隐藏的墙段键数组，元素形如 `<side>:<seg>` —— 房间 `n:0` / `e:0` / `s:0` / `w:0`，自定义房间 `in:<边序号>`（从 0 起），通道 `left:<段号>` / `right:<段号>`（从 0 起）。**装饰·墙（`wall`）不支持隐藏**（2026-12-13 用户拍板）：老数据里残留的 `hiddenWalls` 在工作台载入时清掉、那面墙回到显示中，保存后不再写回；校验脚本对老数据仍放行（不报错），但新数据不应再出现。**隐藏 = 这段墙不物化**：`shapes[]` 里没有它的墙段 / 过梁 / 窗台段 / 转角补块，2D、3D、计划图、构建包与 UE 都不会出现；挂在它上面的门 / 门廊 / 窗户 / 窄檐也一起不物化（`host` 保留，显示墙后一起回来），隐藏的墙不再吸附新门窗。工作台保存时按墙段顺序写、空表不写字段；自定义房间边数 / 通道段数变化时隐藏表清空（键是按序号存的，不能指到别的边 / 段）。键非法 / 重复 / 指向这个工具不存在的墙段，或写在其它工具类型上，报 P1 `TOOL_BAD`。
- `railingWalls`（可选，2026-12-15，只用于 `room` / `polyroom` / `corridor` / `wall`）：被**替换为栏杆**的墙段键数组，键口径与 `hiddenWalls` 相同（房间 `n:0` / `e:0` / `s:0` / `w:0`，自定义房间 `in:<边序号>`，通道 `left/right:<段号>`，装饰墙 `main:0`）。被替换的那一面**不再物化墙段 / 过梁 / 窗台段 / 转角补块**，改出一条沿墙中线、默认高 1 m、厚 0.1 m 的 `kind: railing` 件（`part` 形如 `wall:s:rail`、`wall:in:0:rail`、`wall:left:0:rail`、`wall:main:rail`；通道坡道段跟着地面坡度倾斜）；它在 3D 里同样按栅栏造型（立柱 + 三道横杆）显示，数据仍是一件 `railing`。挂在这面墙上的门窗 / 窄檐暂时不物化、不再被吸附（`host` 保留，恢复墙时回来）；换回墙 / 换栏杆都会取消这一段的隐藏。工作台入口：选中单面墙时鼠标左侧的「替换为栏杆（G） / 恢复为墙（G）」或快捷键 G；隐藏 / 显示快捷键为 H（隐藏仍只对 `room` / `polyroom` / `corridor` 有效）。校验：键非法 / 重复 / 指向不存在的墙段，或写在其它工具类型上，报 P1 `TOOL_BAD`；边数 / 段数变化时与隐藏表一起清空。
- `showOverlapWalls`（可选，只用于 `room` / `polyroom`）：`true` = 这个房间和别的房间俯视交叠、z 也重叠时，**它在交叠区的墙照常物化**（不再自动取消）；缺省 / 不存在 = 关（现状：两边自己的墙都整段取消）。只影响「房间互切」这一个切墙源：重合的墙仍只留一面（两边开关不一致时开着的那间保留；一致时先建的保留、后建的让位），门优先 / 门洞穿透 / 通道通行带 / 手动 `hiddenWalls` 都不受影响（隐藏的墙永远不物化）。工作台落盘只在开的时候写 `true`（关 = 删字段）；写在其它工具类型上按关处理。
- **2026-12-26 局部调整（第一版，只做了地面几何与工作台入口）**：四类房间类型可选 `localAdjustments[]`，每块 `{ id, rect:[x0,x1,y0,y1], edge:'w'|'e'|'s'|'n', angle:度, offset:[dx,dy,dz] }`；`rect` 是地面平面上的世界坐标矩形（会被轮廓自动裁过），`edge` 是合页边，正角度把远离合页的一侧抬起，`offset` 是该块的三轴平移。每块可反复改、可删除；两块调整后的地面 / 连接面 AABB 相交会被拒绝，`|angle| ≥ 89.999°` 当成翻折拒绝。**地面**：`polyroom` / `polyplatform` 不再走 x 向切片，改用 `floor` shape 的 `mesh`（`{v:[[x,y,z],...],t:[[i,j,k],...]}`）与 `plan`（2D 外轮廓）；调整后每块顶部 / 残留原地板是 `floor:base:*` / `floor:up:*`，边界拉出的连接面是 `floor:link:*`；`buildModel` 会透传 `mesh` / `plan`。局部调整后的「显示天花板」预览也改为与地面同形的 `mesh`（整体抬高 `wallHeight`，含连接面）。**墙 / 门窗跟随**：轴对齐墙段不倾斜时整段平移 `(dx,dy,dz)`（`part` 带 `:la:`）；倾斜时用竖向剪切把墙块 / 门板等按坡面升降并收进平面，保持墙竖直、墙到地面的可用高度不变（`:lt:`），切面间补扫过的墙面；门 / 窗 / 窗台 / 挂墙件按落点同选区跟随；斜墙 OBB 的整段或只切到一部分时都按选区平面裁开后再做同样的剪切（`:lo:`）；跨选区边界的洞口直接拒绝。**地面挖洞**：水平网格地板与倾斜后的平面坡顶都已按真实轮廓裁洞（坡度面按平面方程取 z，不再用 aabb 拆盒）；连接面与坡顶的普通挖洞、以及坡顶和连接面的斜放洞也都已接。**跟随**：移动 / 复制 / 镜像时调整框跟着变换；矩形房间 / 平台（含整间倾斜和水平旋转），属性面板宽深按含调整区的外框显示，改宽深时基础地面与局部调整一起等比缩放；水平旋转时调整区按旋转后四角的外接矩形近似缩放。摘要显示外框。**尚未完成**：构建包 / UE 生成的全关卡验收（单块 StaticMesh 生成与水平面碰撞已在 UE 5.9 试通）。
- `showCeiling`（可选，只用于 `room` / `polyroom`，2026-12-23）：`true` = 在**工作台 3D** 里为这间房预览一块天花板（底 = `z + wallHeight`、厚 0.2 m；矩形房带 yaw / tilt，自定义房间取外接矩形，口径与构建包 `ceiling_primitives` 一致）；缺省 / 不存在 = 关。**只影响预览**：不写进 `birdseye.shapes`，不进 `level.json` 几何、构建包或 UE；导出仍照旧为每个房间生成天花板。工作台落盘只在开时写 `true`（关 = 删字段）；写在其它类型或非布尔值会被校验报 P1 `TOOL_BAD`。
- `mountain`（山体，3c 重做；旧 TASK-057 / TASK-058 的 `slope` / `source` 口径已退役）：`id`、`type: "mountain"`、`areaId`、`polygon`（不规则封闭区域，`[[x,y],...]`，≥ 3 点）、`z`（底面标高）、`height`（米，3–30）、`landform`（五类地貌 `peak` 山峰 / `ridge` 长岭 / `mesa` 台地 / `cliff` 悬崖 / `canyon` 峡谷；工作台面板下拉由 `MOUNTAIN_LANDFORM_LABEL` 单一来源生成）、`canyonGap`（仅 `canyon`：谷宽比例 0.2 / 0.35 / 0.5，其余为 `null`）、`rocks`（`{count: 0–3, size: 0–2}`）、`seed` / `seeds`（生成种子）、`finalized`（定稿标记）。物化成恰好一条 `shape.kind = "mountain"` 部件（`part: "body"`）：`polygon` + `mesh`（视觉网格）+ `collision`（碰撞代理：部件网格 + 55° 帐篷顶盖）+ `plan`（2D 外轮廓）+ `mountain`（生成摘要）；**山石只作阻挡，不能站、不能爬**（`WALKABLE` 不含 `mountain`）。字段与生成规则见 §3.7.1；`birdseye.tools[].type` 仍登记在 `TOOL_TYPES`（20 个），`shape.kind` 仍登记在 5 处契约表。工作台山体加点（3b-3b）在边**真中点**插顶点：`normalizePolygonPath(..., { keepCollinear: true })` 只给 `setMountainPath`，自定义平台 / 房间仍丢共线点。
- `marker.kind`（现行 15 种，唯一来源 `scripts/content-classes.json`）：`spawn` / `checkpoint` / `respawn` / `encounter` / `collect` / `label` / `challenge` / `npc` / `quest` / `cutscene` / `camera` / `audio` / `interact` / `light` / `concept`。已移除的 `resource` / `landmark` / `trigger` / `exit` / `viewpoint` / `occluder` / `mechanism` / `device` / `stealth` / `sightblock` / `fog` 不再支持（旧数据出现按未注册 kind，P2、`--strict` 升 P1）。`challenge` 见 §3.6.5，`npc` / `quest` 见 §3.6.7，`cutscene` / `camera` / `audio` 见 §3.6.9，`light` 见 §3.6.10，`concept` 见 §3.6.11。**2026-12-23 起 `challenge`（旧「玩法机关」标记）在工作台左栏主列表不再给新建入口，老数据仍完整保留、可编辑，仍按 §3.6.5 校验。**
- `marker` 字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | `<前缀><数字>`，如 `M5` |
| `areaId` | string \| null | 否 | 可缺失 / `null` / `""`（无区域关卡或不可达地标）；**非空时必须引用存在的区域** |
| `kind` | enum | 是 | 见上；含义见 §3.6.1 |
| `pos` | [3] | 是 | 世界坐标（米） |
| `ref` | string | encounter 必填 | 名称/编号：怪物名或编号（encounter，为空报 P1 `CONTENT_MOB_NAME_MISSING`）；collect 等可选作名称；`label`（标注）在工作台里显示为「标注文本」 |
| `facing` | number | 否 | 仅 `spawn` / `checkpoint` / `respawn` / `encounter`：朝向（度，0 = +X，逆时针为正）。这四类在工作台 2D / 3D 一律按它画实心朝向箭头；没填按 0°（+X）。其它 kind 写顶层 `facing` 报 P2 `CONTENT_FACING_UNUSED`，不是数字报 P2 `CONTENT_FACING_BAD` |
| `note` | string | 否 | 备注 |
| `devStatus` | enum | 否 | 开发项检查（F5）的完成度：`not_started` 未开始 / `waiting` 等资源 / `in_progress` 进行中 / `done` 已完成；缺省 = 未开始（不写字段）。所有 kind 通用；坏值 P1 `DEV_CHECK_STATUS_BAD` |
| `devNote` | string | 否 | 进行中备注：F5 列表里只有 `devStatus:"in_progress"` 才显示输入框；可空，空 / 只有空白不写字段；切走完成度时保留但不显示；非字符串 P1 `DEV_CHECK_NOTE_BAD` |
| `tier` | enum | encounter / collect 必填 | 怪物档位（六档；或 `trigger_summon` 触发召唤点）或收集物类别，见 §3.6.1；**2026-12-31 起陷阱怪（`role:"trap"`）同样必填**，且与设计的 `tier` 一致（见 §3.6.3） |
| `attackType` | enum | 否 | 仅 `encounter`：攻击方式，`ranged` / `melee` / `summon`；**2026-12-31 起跟随设计**——不写 = 继承设计的 `attackType`，写了必须与设计一致（不一致 P1 `CONTENT_MOB_DESIGN_MISMATCH`）。写在其它 kind 报 P2 `CONTENT_ATTACK_TYPE_UNUSED`，非空坏值报 P1 `CONTENT_ATTACK_TYPE_UNKNOWN` |
| `duties` | string[] | 否 | 仅 `encounter`：职能（**多选数组**，2026-12-31 起取代 `dutyType` 单值），值域 `guide` 引导 / `show` 演出 / `escort` 护援 / `drive` 驱赶 / `ability_lock` 能力锁 / `teach` 教学；**可空，空 = 继承设计的 `duties`**。不是数组 P1 `CONTENT_DUTIES_BAD`，含未知值 P1 `CONTENT_DUTY_UNKNOWN`；写在其它 kind P2 `CONTENT_DUTIES_UNUSED` |
| `abilityLockNote` | string | 否 | 仅 `encounter`：能力锁说明（`duties` 含 `ability_lock` 时用）；可空，空 = 继承设计的 `abilityLockNote` |
| `role` | enum | encounter 必填 | 怪物定位（六类），见 §3.6.2；一个投放点一种 |
| `group` | string | 否（`reinforcement` 必填） | 编组名（如 `G1`）；援兵必须指向同组巡逻/驻守锚点 |
| `path` | array | `patrol` 必填 | 巡逻航点 `[[x,y],...]`，世界坐标（米），至少 2 点，可多段/跨区域；**第 1 个点固定是投放点自身（`marker.pos` 的 x / y，工作台读 / 采样 / 编辑时保证；老数据缺省自动补，校验仍兼容老格式）**；非 `patrol` 的 encounter 也可写（路线预览，P2 `CONTENT_PATROL_PATH_UNUSED` 仅提示，不阻断） |
| `patrolMode` | enum | 否 | 仅 `encounter`：巡逻方式，`loop`（循环）/ `pingpong`（往返）；只决定 `path` 的走法，缺省界面按 `loop`；没有 `path` 也不强制报错。其它 kind P2 `CONTENT_PATROL_MODE_UNUSED`，坏值 P1 `CONTENT_PATROL_MODE_UNKNOWN` |
| `trigger` | number >0 | 否（`trap` 建议） | 陷阱触发距离（米）：玩家越过该距离后从背后刷新追击 |
| `collectMethod` | enum | 否 | 仅 `collect`：收集方式（图标外框），`pickup`（直接拾取）/ `chest`（宝箱）；空 / 省略不报。其它 kind P2 `CONTENT_COLLECT_METHOD_UNUSED`，坏值 P1 `CONTENT_COLLECT_METHOD_UNKNOWN` |
| `collectType` | enum | 否 | 仅 `collect`：收集类型（图标内芯），`common_material` 普通材料 / `rare_material` 稀有材料 / `core_material` 核心材料 / `weapon` 武器 / `armor` 防具 / `accessory` 饰品；空 / 省略不报。其它 kind P2 `CONTENT_COLLECT_TYPE_UNUSED`，坏值 P1 `CONTENT_COLLECT_TYPE_UNKNOWN` |
| `count` | int ≥1 | 否（2026-12-28 停用） | **一个投放点 = 一只怪，不再计数**：新数据不写，旧数据载入时由迁移删除；collect 仍沿用旧字段（残留值不是 ≥1 的整数报 P1 `CONTENT_COUNT_BAD`） |
| `refreshCondition` | enum | 否（缺省 = `repeatable`） | 2026-12-23：只给 `encounter`（敌人投放点）/ `collect` / `interact` 三类的刷新条件：`never` 不刷新 / `repeatable` 可重复刷新（缺省）/ `after_complete` 完成条件后刷新 / `probability` 概率刷新。写在其它 kind 报 P2 `CONTENT_REFRESH_UNUSED`，坏值 P1 `REFRESH_CONDITION_BAD` |
| `refreshNeed` | string | `after_complete` 时必填 | 「完成条件」文字；选了「完成条件后刷新」却空着报 P1 `REFRESH_NEED_MISSING`；其它模式填了报 P2 `REFRESH_NEED_UNUSED` |
| `refreshChance` | number 0–100 | `probability` 时必填 | 「刷新概率」百分比；选了「概率刷新」却缺 / 坏值报 P1 `REFRESH_CHANCE_BAD` |
| `ctype` | enum | `challenge` 必填 | 玩法向挑战类型（五类），见 §3.6.5 |
| `stage` | enum | `challenge` 必填 | 教学段位：`intro` / `practice` / `variant` / `verify` |
| `precursor` | string | `challenge` 非 `intro` 必填 | 触发前的前兆（声音 / 光影 / 地面裂纹 / 起手动作） |
| `attrs` | object | 否 | 新增内容类的专有扩展字段（见 §3.6.6）：键名小写、值只能是标量或标量数组；不替代上面的平铺字段 |

> **工作台可编辑**（TASK-042）：标记的平铺语义字段（按 kind 只出该类型的字段）与 `attrs` 都能在右栏改，2D / 3D 画布上可见且可点选 / 框选；新建标记只写 `id` / `kind` / `pos` / `areaId`（+ 可选 `note`），其余必填字段留空由校验器报 P1。字段语义与校验口径不变。

#### 3.6.7 NPC（`npc`）与任务三点（`quest`）

TASK-052 起的两个**内容类标记**。字段全部落 `attrs`（§3.6.6 的口径：不再往 marker 顶层加字段），但工作台给**专用控件**（下拉 / 数字 / 文本 / NPC 引用下拉），用户不用手填键名。占位在注册表里各一行：`npc` = 圆柱 0.6×0.6×1.8 m、`collide:false`（**不挡路**）；`quest` = 圆柱 0.5×0.5×0.5 m、`collide:false`。

| kind | attrs 键 | 类型 | 取值 | 说明 |
|---|---|---|---|---|
| `npc` | `nrole` | enum | `guide` / `narrative` / `trade` / `quest` / `escort` / `ambient` | 六类：引导 / 叙事 / 交易 / 任务 / 护送 / 氛围（`NPC_ROLE_BAD`） |
| `npc` | `npc_facing` | number | 0–360（度） | 朝向；0 = +X、逆时针为正，缺省按 0° 画朝向箭头。**键名不是 `facing`**：顶层平铺字段的 `facing` 只给 spawn / checkpoint / encounter，`attrs.facing` 会报 `MARKER_ATTRS_SHADOW` |
| `npc` | `radius` | number | 50–1000（cm） | 交互半径；图上画半径圈（`NPC_RADIUS_BAD`） |
| `npc` | `reveal` | enum | `must_see` / `on_look` | 必经可见 / 拐进去才见（`NPC_REVEAL_BAD`） |
| `npc` | `hint` | string | 一句话 | 地面文字与提示条内容 |
| `quest` | `qrole` | enum | `giver` / `target` / `turnin` | 发布 / 目标 / 交付（`QUEST_ROLE_BAD`） |
| `quest` | `qname` | string | 选填 | 任务名称；同一 `qid` 的任务点共用（工作台改一个，同编号其余点同步改；清空一起删）。不参与校验，地图与清单仍显示任务编号 |
| `quest` | `qid` | string | 非空 | 同一条任务共用一个（`QUEST_QID_MISSING`） |
| `quest` | `npc` | string | NPC 标记 id | `giver` / `turnin` 必填（`QUEST_NPC_REF_MISSING`）；指向不存在的标记或不是 `npc` 报 `QUEST_NPC_REF_UNKNOWN` |

闭合与边界（TASK-052 §6.4）：同一 `qid` 的三点必须齐（`QUEST_POINTS_INCOMPLETE`）、同角色不许两个（`QUEST_ROLE_DUP`）；任务字段里出现 `lock` / `requires` / `opens` 之类即 `QUEST_LOCK_FIELD_FORBIDDEN`（开启条件只归锁图；旧 `QUEST_TARGET_IS_MECHANISM` 随旧机关标记于 2026-12-17 停用）；「目标可达」本轮**显式降级**为「目标点与发布点同区 + 该区从拓扑起点可达」（`QUEST_TARGET_UNREACHABLE`，点位级寻路留批 6）。

边界：**不做任务系统**（状态机 / 存档 / 任务日志 / 分支对话），**不做 NPC 对话 / AI / 寻路**；能打的一律归怪物六档，NPC 不参与六档统计。

#### 3.6.9 演出 / 镜头 / 音频（TASK-053）

TASK-053 起三个**内容类标记**：`cutscene`（演出）、`camera`（镜头）、`audio`（音频）。字段全部落 `attrs`（§3.6.6 口径），工作台给**专用控件**（数字 / 下拉 / 勾选 / 尺寸 / 三元组 / 节拍下拉），用户不用手填键名。占位在注册表里各一行（`collide:false`，都不挡路）：`camera` 圆锥、`audio` 圆柱、`cutscene` 方盒。

| kind | attrs 键 | 类型 | 取值 | 说明 |
|---|---|---|---|---|
| `cutscene` | `duration` | number | 0–600（秒） | 演出时长（`SHOW_DURATION_BAD`） |
| `cutscene` | `skippable` | bool | true / false | 能不能跳（`SHOW_SKIPPABLE_BAD`） |
| `camera` | `cam_facing` | number | 0–360（度） | 镜头朝向；**键名不是 `facing`**（`CAM_FACING_BAD`） |
| `camera` | `cam_control` | enum | `free` 可控制 / `locked` 不可控制 | **2026-12-23 新增必填**：过程中玩家是否可控制；缺 / 坏值报 P1 `CAM_CONTROL_BAD` |
| `camera` | `cam_need` | string | 非空 | **2026-12-23 新增必填**：镜头需求的文字描述；缺 / 空报 P1 `CAM_NEED_BAD` |
| `audio` | `atype` | enum | `ambient` / `event` / `music` | 环境 / 事件 / 音乐（`AUDIO_TYPE_BAD`） |
| `audio` | `radius` | number | 0–10000（cm） | 0 = 全局（`AUDIO_RADIUS_BAD`）；图上画半径圆，颜色按类型分 |

旧数据有 `memo`（键名不是 `note`，理由同上）；**2026-12-23 起镜头 / 演出的 `attrs.memo` 与 `marker.note` 合并显示为一个「内容描述」**（细见 §3.6.12），新写入统一进 `marker.note`；历史 `memo` 仍允许读入。每类各有一条 `*_ATTR_UNKNOWN`（P1）——attrs 里出现该 kind 不认识的键即报。
**镜头删去的旧字段（2026-12-23）**：`pitch`（俯仰）/ `arm`（臂长）/ `clearance`（净空要求）不再读取、不再显示、不再校验；老关卡里保留的旧值不算错（`CAMERA_LEGACY_ATTRS` 白名单）。2D / 3D 的镜头方向线改为固定 3 米的示意线，只表达朝向，不再是可调参数或净空检查依据（旧 `CAP_CAMERA_ARM_CLASH` 规则随删）。

**引擎占位（第 ① 档）**：只生成几何占位 + 地面文字牌，不生成引擎原生 actor（CameraActor / AmbientSound / Sequencer）。文字牌写的关键数字：演出 → 时长 / 能不能跳 / 节拍条目；镜头 → 玩家是否可控制 / 镜头需求（2026-12-23 起不再写臂长 / 净空）；音频 → 类型 / 半径。

边界：**不做 AI 感知、不做视线求交、不做被发现判定**（用户 2026-12-13 拍板）；不做演出真实播放 / 音频播放。

#### 3.6.1 内容标记与 tier

`encounter` / `collect` 是**关卡内容**（怪物与收集物）的落图标记，由阶段 11 定数量、阶段 12 落图（`content-design.md` §2–§3）：

| kind | `tier` 允许值 | 含义 |
|---|---|---|
| `encounter` | `core_boss` / `boss` / `elite` / `strong` / `normal` / `weak`（陷阱怪同样必填；另 `tier:"trigger_summon"` 是触发召唤点，见文首 2026-12-28 段） | 怪物投放点（核心 Boss / Boss / 精英 / 强敌 / 普通 / 弱敌）；**一个投放点 = 一只怪**，不写 `count`；`tier` 跟随 §3.6.3 的怪物设计 |
| `collect` | `misc` / `important` / `core` / `key` | 收集物点位；`count` 为数量（一堆金币、一组材料可合并） |

- `encounter` 必须带 `ref`（怪物名/编号），鸟瞰图直接显示该名字；`ref` 为空报 P1（`CONTENT_MOB_NAME_MISSING`）；**2026-12-31 起 `ref` 必须能按名字（trim 精确匹配）关联到 `monsterDesigns` 里的怪物设计**，否则报 P1（`CONTENT_MOB_REF_UNKNOWN`，见 §3.6.3）。怪物**设计记录**（档位 / 攻击方式 / 主动被动 / 体型 / 特性 / 职能 / 资源引用）写在 `monsterDesigns[]`；怪物**详细特性**（具体技能 / 弱点 / 逼玩家做什么）仍只写 `<编号>_怪物.md`，不进 `level.json`——避免文案反复修改污染唯一源；投放点只读设计里的粗分类（`attackType` / `duties`，见 §3.6.1.1），不单独偏离设计。
- **六档数量都由用户拍板**：校验不设上限，也不做"每关必须几个"的推断，Agent 不给建议数字。BOSS 两档在阶段 2 起草／阶段 5 锁稿时分别问清并记进 `design.md`，其余四档在阶段 11 问清；`core_boss` >1 时只报 P2（`BOSS_COUNT_REVIEW`）提示复核。
- 六档按**玩家要做的决策**分，不按血量分；`weak`（弱敌）不构成威胁，只用于教学演示、氛围与收割正反馈，不能作为某个战斗节拍的唯一敌人。
- `resource` 已随 2026-12-17 的标记清理移除（它不是收集物）；关键钥匙统一用 `collect` + `tier:"key"`。
- **一个投放点 = 一只怪**：投放点不再计数（`count` 停用，见文首 2026-12-28 段）；数量以"确认后的设计值"为准，人工与 `design.md` §7.1 核对，不在数据层做目标区间校验。
- 旧文件没有 `tier` 的 encounter/collect 会报 P1（`CONTENT_TIER_MISSING`），没有 `role` 的 encounter 也会报 P1（`CONTENT_ROLE_MISSING`），需要按本表补齐后才能过严格校验；旧的 `tier:"boss"` 仍有效，语义为Boss（不再有"每关最多 1 个"的硬约束）。缺失的定位**不自动补默认值**——驻守、伏兵、援兵在数据上看起来一样，只能由设计确认。

#### 3.6.1.1 标记图标与附加语义（2026-12-17，数据层）

`encounter` / `collect` 的展示口径只由工作台纯模块 `workbench/src/shared/marker-presentation.js` 给出（无 DOM / IO 依赖）；2D、3D 与右栏面板都读它，不再各自硬编码枚举。本批只落字段、校验、模型透传和规则，图标 / 面板 / 巡逻交互的界面接线随后做。

- **敌人投放点**（`kind:"encounter"`）：旧 `tier` 六档不变（`core_boss` / `boss` / `elite` / `strong` / `normal` / `weak`），对应图标尺寸统一 24 px、六个轮廓互不相同：`weak` 小点 → `normal` 菱形 → `strong` 尖刺 → `elite` 四芒星 → `boss` 骷髅 → `core_boss` 王冠骷髅；`boss` / `core_boss` 都是骷髅头，核心 Boss 多一圈王冠（靠轮廓区分，不再靠尺寸）。`radius` 是图标外接框半边长（px），统一 12 px，24×24 视图框 1:1 绘制。未知 / 缺 `tier` 用空心菱形兜底。
- **攻击方式 / 职能**（2026-12-31 口径）：`attackType`（`ranged` / `melee` / `summon`）是**只读跟随设计**的平铺字段；`duties`（多选数组：`guide` 引导 / `show` 演出 / `escort` 护援 / `drive` 驱赶 / `ability_lock` 能力锁 / `teach` 教学）取代旧的 `dutyType` 单值，可空（空 = 继承设计的 `duties`）。两者都不覆盖 `role` / `tier`，职能与定位相互独立：一个 `role:"patrol"` 的巡逻怪也能同时 `duties:["guide"]`；`role:"lure"` 不是 `duties` 里 `guide` 的替身。标记旁短文字：攻击在前、职能在后，用 ` | ` 连接（如 `远 | 引导`；只有一项就只显示那一项，缺 / 坏值不显示）。
- **收集物复合图标**（`kind:"collect"`）：旧 `tier`（`misc` / `important` / `core` / `key`）不变。`collectMethod` 决定**外框**：`pickup` = 圆环，`chest` = 宝箱外轮廓（拱盖 + 箱身 + 锁扣）；`collectType` 决定**内芯符号 + 颜色**：`common_material` 叶子 / 绿，`rare_material` 宝石 / 蓝，`core_material` 火焰 / 橙红，`weapon` 剑 / 红，`armor` 盾牌 / 钢青，`accessory` 戒指 / 紫。只有方式与类型都合法才算完整复合图标（12 种组合 = 2 × 6）；只填单边或值坏时 `collectIconModel()` 返回 `complete:false, fallback:true`（保留已认出的那半边），不抛错。
- **常驻短标**：只有 `spawn` →「出生点」、`checkpoint` →「存档」、`respawn` →「复活点」；其它 kind 不画常驻文字。
- **巡逻路线**：`path` 仍是 `[[x,y],...]`；`role:"patrol"` 缺失报 P1 `CONTENT_PATROL_PATH_MISSING`、格式坏 P1 `CONTENT_PATROL_PATH_BAD`。其它 encounter 定位也能写 `path` 做路线预览（写了同样校验 `_valid_patrol_path`，格式坏 P1 `CONTENT_PATROL_PATH_BAD`）；有 `path` 但没有 `patrolMode` 时界面按 `loop` 处理。`patrolMode` = `loop`（循环）/ `pingpong`（往返）；没有 `path` 不强制报错，本次不新增任何必填 P0/P1。
- **校验**：五个新字段空（缺省 / `null` / `""`）合法；非空不在枚举内 P1 `CONTENT_*_UNKNOWN`；写在不对应 kind 上 P2 `CONTENT_*_UNUSED`（`attrs` 与平铺字段同名仍是 P2 `MARKER_ATTRS_SHADOW`）。旧的 P2 `CONTENT_PATROL_PATH_UNUSED` 保留（兼容旧测试），但 2026-12-17 起对非 `patrol` 的 encounter 只提示「路线作预览」，不阻断。

#### 3.6.2 怪物定位（`encounter.role`）

阶段 12 的**定位设计**落图：每个 `encounter` 投放点标**一种**定位，回答"玩家按正常路径移动时能否看见、以什么方式进入战斗"。定位是**投放方式**，不是档位——六档回答"多难 / 要做什么决策"，定位回答"在哪、怎么出现"（`content-design.md` §3.2）。

| `role` | 定位 | 定义（用户口径） | 正常路径可见 | 额外数据 | 数量统计 |
|---|---|---|---|---|---|
| `patrol` | 巡逻怪 | 沿一段或多段路线移动 | 能清楚看见 | `path`（≥2 航点） | 六档 + 定位 |
| `guard` | 驻守怪 | 在一个位置停留 | 能清楚看见 | — | 六档 + 定位 |
| `ambush` | 伏兵 | 需要特意转动视角、移动到特定位置才能看见 | 看不见 | 遮挡物与发现点写 `_怪物.md` | 六档 + 定位 |
| `reinforcement` | 援兵 | 同组巡逻/驻守进入战斗时同时以玩家为目标 | 看不见 | `group`（同组须有巡逻/驻守锚点） | 六档 + 定位 |
| `lure` | 引导怪 | 正常路径可见，或用远程攻击吸引玩家注意力 | 可见 / 攻击暴露 | 吸引方式与有效距离写 `_怪物.md` | 六档 + 定位 |
| `trap` | 陷阱怪 | 可见但无法攻击；玩家路过一段距离后从背后刷新追击 | 看得见、打不了 | `trigger`（米）；**`tier` 与六档投放点同口径必填**并关联设计（2026-12-31） | 单独统计，不计六档 |

规则：

- `role` 对 `encounter` **必填**（P1 `CONTENT_ROLE_MISSING`）；未知值报 P1 `CONTENT_ROLE_UNKNOWN`。一个投放点一种定位；**共存** = 同一区域 / 同一 `group` 的多个投放点分别承担不同定位，不是给一个标记写多个 `role`。
- **巡逻**：`path` 为 `[[x,y],...]` 世界坐标（米），至少 2 点，可多段、可跨区域；鸟瞰图按航点画折线。缺失报 P1 `CONTENT_PATROL_PATH_MISSING`，格式错报 P1 `CONTENT_PATROL_PATH_BAD`。
- **路线预览 / 巡逻方式（2026-12-17）**：`path` 可写在任意 encounter 投放点上作为可编排的巡逻路线预览；只有 `role:"patrol"` 仍强制要 `path`。非 `patrol` 带 `path` 仍报 P2 `CONTENT_PATROL_PATH_UNUSED`，但只是提示「路线作预览」，不阻断。`patrolMode` 只给 encounter，取 `loop` / `pingpong`，可空（界面按 `loop`），没有 `path` 不报错。
- **援兵**：`group` 必填（P1 `CONTENT_GROUP_MISSING`），且同组至少有一个 `patrol` / `guard` 标记当锚点（P2 `CONTENT_GROUP_ANCHOR_MISSING`）；没有锚点的援兵不放。
- **陷阱**：`trigger` 为触发距离（米，>0），建议填写，缺失只报 P2 `CONTENT_TRIGGER_MISSING`，非法报 P1 `CONTENT_TRIGGER_BAD`；**2026-12-31 起陷阱怪与六档投放点同口径**：必须有 `tier`（缺报 P1 `CONTENT_TIER_MISSING`）、必须关联怪物设计（`ref` 在 `monsterDesigns` 里找不到报 P1 `CONTENT_MOB_REF_UNKNOWN`），只读字段同样跟随设计；原「陷阱怪不填 tier」特例与 `CONTENT_TRAP_TIER_UNUSED` 废除。陷阱怪**不参与六档数量统计与 BOSS 统计**（`tier` 为 BOSS 档也不报 `BOSS_AREA_KIND`），但计入怪物总量与 `resources.monster_model`。
- **巡逻 + 驻守为主**：两者数量应超过全部定位的 50%；总量 ≥3 只时不满足报 P2 `CONTENT_ROLE_MIX`（只提示，不阻断）。
- `role` / `group` / `path` / `trigger` 写在非 `encounter` 标记上、或 `path` / `trigger` 用在不对应的定位上，报 P2（`CONTENT_ROLE_UNUSED` / `CONTENT_GROUP_UNUSED` / `CONTENT_PATROL_PATH_UNUSED` / `CONTENT_TRIGGER_UNUSED`），与 `tier` 的处理一致。
- 伏兵 / 援兵的"正常路径看不见"是**设计承诺**，校验器证明不了；阶段 12 与验收要走查——在 `_怪物.md` 写清遮挡物、视角盲区、发现点与开战触发条件。

#### 3.6.3 怪物设计记录（`monsterDesigns[]`，2026-12-31 用户定稿）

**是什么**：本关「初期设计的怪物」清单，顶层数组 `monsterDesigns[]`；一条记录 = 一种怪物。**六档投放点（`kind:"encounter"`，含陷阱怪）的 `ref` 必须按名字（trim 精确匹配）关联到这里的记录**，一个投放点 = 一只怪。触发召唤点（`tier:"trigger_summon"`）**不参与关联**。

```jsonc
{
  "name": "哥布林步兵",        // 必填，trim 后非空，全局唯一
  "tier": "normal",            // 必填，六档之一
  "attackType": "melee",       // 必填，ranged | melee | summon，单选
  "activePassive": "active",   // 可空，active | passive
  "bodySize": "t1",            // 可空，t0..t8，缺省按 t1
  "trait": "…",                // 可空，特性（自由文本一栏）
  "note": "…",                 // 可空，备注
  "moveMode": "ground",        // 可空，ground | fly | climb | swim，缺省 ground，不参与任何几何校验
  "duties": ["guide", "teach"],// 可空，字符串数组，值域见下
  "abilityLockNote": "…",      // duties 含 ability_lock 时必填，否则可空
  "image": "design/monsterImage/哥布林步兵.png", // 可空，相对工程根的路径
  "modelRef": "/Game/…",       // 可空，资源引用（模型），本次不消费
  "animRef": "/Game/…"         // 可空，资源引用（动画），本次不消费
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `name` | string | 是 | 怪物名（trim 后非空）；全局唯一（trim 后重复报 P1 `MONSTER_DESIGN_DUP`）；投放点 `ref` 按它关联 |
| `tier` | enum | 是 | 六档：`core_boss` / `boss` / `elite` / `strong` / `normal` / `weak` |
| `attackType` | enum | 是 | 攻击方式（单选）：`ranged` 远程 / `melee` 近战 / `summon` 召唤；旧数据缺这个字段由载入迁移补 `"melee"` |
| `activePassive` | enum | 否 | `active` 主动 / `passive` 被动；空 = 未定 |
| `bodySize` | enum | 否 | `t0`…`t8`（全高 0.8 / 1.6 / 3 / 5 / 7 / 11 / 22 / 50 / 100 m）；**缺省按 `t1`** |
| `trait` | string | 否 | 特性（自由文本一栏） |
| `note` | string | 否 | 备注 |
| `moveMode` | enum | 否 | `ground` / `fly` / `climb` / `swim`，缺省 `ground`；**只在设计里，不存在于投放点，不参与任何几何校验** |
| `duties` | string[] | 否 | 职能（**多选**）：`guide` 引导 / `show` 演出 / `escort` 护援 / `drive` 驱赶 / `ability_lock` 能力锁 / `teach` 教学；不得重复、不得含未知值 |
| `abilityLockNote` | string | 条件必填 | `duties` 含 `ability_lock` 时必填（非空），否则可空 |
| `image` | string | 否 | 设计图路径（相对工程根），如 `design/monsterImage/哥布林步兵.png` |
| `modelRef` | string | 否 | 模型资源引用，如 `/Game/…`（本次不消费） |
| `animRef` | string | 否 | 动画资源引用，如 `/Game/…`（本次不消费） |

**投放点与设计的关系（六档投放点，含陷阱怪）**：

- `ref` 在 `monsterDesigns` 里按名字（trim 精确匹配）找不到 → P1 `CONTENT_MOB_REF_UNKNOWN`。
- `tier` / `attackType` / `activePassive` / `bodySize` **跟随设计**：投放点不写 = 继承设计；写了就必须等于设计的值（`bodySize` 两边缺省都按 `t1`），否则 P1 `CONTENT_MOB_DESIGN_MISMATCH`，消息里列出不一致的字段名。
- 投放点 `duties`（字符串数组，可空）：空 = 继承设计的 `duties`；不是数组 P1 `CONTENT_DUTIES_BAD`，含未知值 P1 `CONTENT_DUTY_UNKNOWN`。投放点 `abilityLockNote` 可空，空 = 继承设计的。
- `moveMode` 不存在于投放点；`dutyType`（单值）已废弃（见文首 2026-12-31 段）。

**校验（`validate_layout.py`，全部 P1）**：`MONSTER_DESIGNS_BAD`（`monsterDesigns` 不是数组 / 含非对象元素）/ `MONSTER_DESIGN_BAD`（缺 `name` / `tier` / `attackType`；`tier` 不在六档；`attackType` / `moveMode` / `activePassive` / `bodySize` 不在值域；`duties` 不是数组或含未知值或含重复；`duties` 含 `ability_lock` 但 `abilityLockNote` 为空；`image` / `modelRef` / `animRef` 不是字符串）/ `MONSTER_DESIGN_DUP`（`name` trim 后重复）/ `CONTENT_MOB_REF_UNKNOWN` / `CONTENT_MOB_DESIGN_MISMATCH` / `CONTENT_DUTIES_BAD` / `CONTENT_DUTY_UNKNOWN`；`duties` 写在非 encounter 标记上 P2 `CONTENT_DUTIES_UNUSED`。

**载入迁移（`scripts/level_migrate.py` 的 `migrate_monster_designs`，与工作台同口径）**：设计缺 `attackType`（缺键 / `null` / 空串）→ 补 `"melee"`（**不做任何标记**，已有合法值不动）；投放点（任意 kind）带 `dutyType` → 非空字符串并入 `duties`（保序去重）后删掉 `dutyType`，空串 / `null` 只删字段。迁移在 `normalize()` 里跑，所以「设计缺 `attackType`」「投放点带 `dutyType`」的旧数据经校验不会因此报错。

#### 3.6.4 每区细节下限（`budget.contentDensity`）

**目的**：拦住"每区只有几个大方块、2–3 个标记"的薄区。下限是**提示级**（P2 `CONTENT_DENSITY_THIN`），不阻断；但薄区必须在 `_场景.md` / `_怪物.md` 写明理由，否则不许冻结版本（见 `content-design.md` §3.5）。

口径（与 `scripts/validate_layout.py` 现行一致）：按 `areas[].aabb` 归属统计该区的 `shapes`（构件）数、`markers`（内容标记）数、`encounter`（怪物投放点）数。`markers` 统计区内全部已注册标记（`encounter` 同时另计入 `encounter` 一栏）。

| 区域 `kind` | `shapes` | `markers` | `encounter` |
|---|---|---|---|
| 默认（未单列） | 3 | 3 | 0 |
| `teaching` | 3 | 2 | 0 |
| `explore` | 3 | 3 | 0 |
| `combat` | 4 | 3 | 1 |
| `climax` | 4 | 3 | 1 |
| `narrative` | 2 | 2 | 0 |
| `secret` | 3 | 2 | 0 |
| `transition` | 2 | 1 | 0 |
| `rest` | 2 | 1 | 0 |

覆盖与豁免（写在 `level.json` 的 `budget.contentDensity`）：

```jsonc
"budget": {
  "contentDensity": {
    "default": { "shapes": 4, "markers": 4 },        // 覆盖所有区域的默认值（只写要改的键）
    "byKind": { "combat": { "encounter": 3 } },      // 按区域类型覆盖
    "off": false                                      // true = 整体关闭（仅示例/极简关，必须在 README 注明理由）
  }
}
```

- 合并顺序：内置默认 → 内置 byKind → `contentDensity.default` → `contentDensity.byKind`（只认 `shapes` / `markers` / `encounter` 三个键）。
- 下限是**初值**：项目校准后写进 `budget`，不要每次手改脚本；改口径先改本节，再改 `validate_layout.py`。
- 密度只证明"不薄"，不证明"好"：质量仍由分区复核与验收清单管。

#### 3.6.5 机关与玩法挑战标记（`mechanism` 已停用；`challenge` 现行）

**现状（2026-12-17 起）**：`mechanism` 已从内容标记移除，旧的八类 `mtype`、`requires` / `fallback` / `state` 与 `CONTENT_MECH_*` 校验全部停用（仅存档）。**`challenge` 玩法挑战标记仍有效**：阶段 11 定挑战类型与段位、阶段 12 落点；它回答"这一段在练什么、难在哪、怎么算掌握"，不是"这里有什么内容"。

| kind | 回答什么 | 字段 | 写什么 |
|---|---|---|---|
| `challenge` | 在这里练什么、难在哪、怎么算掌握 | `areaId` + `pos` + `ctype` + `stage` + `precursor` | 玩法向挑战：**教学、公平、节奏、组合**；前兆写 `precursor`，状态与反馈写 `note` 并走验收 |

玩法向五类 `ctype` 与四段 `stage`：

| `ctype` | 教什么 | 可变的维度 | 典型失败成本 |
|---|---|---|---|
| `platforming` | 空间判断、移动精度 | 距离 / 高度 / 平台速度 / 落点容错 | 低（掉回安全点） |
| `puzzle` | 规则理解、观察 | 线索数量 / 干扰项 / 多解 / 组合顺序 | 中（要重看线索） |
| `chase` | 路线记忆、压力下操作 | 追兵速度 / 障碍 / 分支 / 视野 | 高（回 checkpoint） |
| `timing` | 节奏、预判 | 周期 / 窗口宽度 / 多段同步 | 中 |
| `combo` | 已学动作的串联 | 顺序 / 动作数量 / 容错 | 高 |

| `stage` | 风险 | 变量数 | 失败代价 | 前兆 |
|---|---|---|---|---|
| `intro` | 零（安全引入） | 1 | 无（失败也不惩罚） | 可省 |
| `practice` | 低 | 1（只加一个变量） | 低 | 必填 |
| `variant` | 中 | 2（两个已学元素） | 中 | 必填 |
| `verify` | 高（综合验证） | 多个已学元素 | 高但公平 | 必填且提前 |

规则（现行，`challenge`）：

- `ctype` / `stage` 必填（P1 `CONTENT_CHALLENGE_TYPE_MISSING` / `..._STAGE_MISSING`，未知值同理）；**同一类挑战的首次出现必须是 `intro`**（P1 `CONTENT_CHALLENGE_STAGE_ORDER`），非 `intro` 必须写 `precursor`（P1 `CONTENT_CHALLENGE_PRECURSOR_MISSING`），`intro` 带 `precursor` 报 P2（`..._UNUSED`）。
- `challenge` 不使用 `tier` / `role` / `count` / `group` / `path` / `trigger`，写了沿用对应的 P2 `*_UNUSED`（与 encounter / collect 的字段隔离一致）。
- 工具与脚本一致：`scripts/validate_layout.py` 与工作台的核心校验必须同时更新；挑战计入 `markers` 密度（§3.6.4）。
- 玩法挑战只有"前兆"能校验；**状态与反馈**写 `note` 并走验收走查。

#### 3.6.6 扩展字段 attrs（新增内容类专用）

以后新增的内容类（新的敌人玩法、新的机关类型等）的专有字段统一放进 `marker.attrs`，**不再往 `marker` 顶层加字段**；现有 15 种标记的现有字段保持原样、不迁移。2026-12-17 的标记展示 / 巡逻编排辅助字段（`attackType` / `patrolMode` / `collectMethod` / `collectType`）是经确认的平铺例外（见 §3.6.1.1）；2026-12-31 起职能改为平铺 `duties`（多选数组，取代 `dutyType`）与 `abilityLockNote`，同属经确认的平铺字段；其余新增仍走 `attrs`。

```jsonc
{ "id": "M20", "kind": "encounter", "pos": [10, 4, 0],
  "attrs": { "bosshp": 1200, "loot": ["key_a"] } }
```

- 必须是对象；键名小写；值只能是标量（字符串 / 布尔 / 有限数字）或标量数组；
- 键名不得与现有平铺字段同名（`tier` / `role` / `pos` …），要做同类语义请直接用平铺字段；
- 校验：结构不对报 P1 `MARKER_ATTRS_BAD`；与平铺字段同名报 P2 `MARKER_ATTRS_SHADOW`；
- 工作台模型原样透传 `attrs`（老数据没有该字段就不存在），不改写、不参与几何与占位。
- `attrs` 仍只作内容类自由扩展；现行专用字段见 §3.6.7 / §3.6.9 / §3.6.10（如 `light` 的 `ltype` / `lstyle`）。

**未注册的标记 `kind`**：`scripts/content-classes.json` 是内容类表的唯一源（工作台与脚本读同一份）。不在表里的 `kind` 不再静默丢弃：校验默认报 **P2** `ENUM_UNKNOWN`（`--strict` 时升回 P1，流程枚举的同一规则码不受影响）；构建包与工作台按兜底类 `other`（灰色方块 `1×1×1`，label 保留 `kind` 原文）出占位，并在报告里单列「未注册类」。

#### 3.6.8 触发事件（原「触发区」）与逻辑链（`triggerZones[]`，TASK-051；2026-12-23 改名）

`triggerZones[]` 是与 `birdseye.markers[]` 平级的**顶层集合**：一个触发区 = 一个体积 + 若干条件 + 若干目标。缺省必须等价于空数组（老关卡照常打开、不丢数据）。

```json
{
  "id": "T101",
  "name": "开桥",
  "areaId": "A2",
  "box": { "center": [34.0, -8.0, 1.0], "size": [6.0, 6.0, 3.0] },
  "conditions": [ { "kind": "key", "ref": "M12" } ],
  "targets": [ { "ref": "T102", "type": "zone", "order": 0 } ],
  "note": ""
}
```

| 字段 | 类型 | 口径 |
|---|---|---|
| `id` | string | 前缀 `T`（`T101` / `T102` …） |
| `name` | string | **选填**（2026-12-23 新增）；留空时画布只显示「触发事件」；非字符串报 P1 `LOGIC_ZONE_NAME_BAD` |
| `areaId` | string | 可空（沿用空区域口径） |
| `box.center` | [3] | 体积中心（**米**） |
| `box.size` | [3] | 体积尺寸 `[w,d,h]`（**米**，每项 > 0）；新建默认 **6 × 6 × 3** |
| `conditions` | array | 条件表，可空（空 = 进入即触发）；结构见下 |
| `targets` | array | 目标表，**不得为空**（空 = 断链）；结构见下 |
| `note` | string | 可空 |

**条件 `conditions[]`**（每条必须有 `kind` 与 `ref`）：

| `kind` | `ref` 指向 | 另带 |
|---|---|---|
| `key` | 标记 id | — |

**目标 `targets[]`**（每条必须有 `ref` / `type` / `order`）：

| `type` | 可指向 |
|---|---|
| `zone` | 另一个触发区的 `id`（链式） |
| `summon` | 触发召唤点；只选中事件或该点时显示关联线，一个点最多属于一个事件 |
| `show` / `audio` | 预留：**校验允许存在**，引擎侧跳过并记报告 |

- `targets[].order` 是**同一触发区内**的执行顺序：整数、从 0 起、唯一、递增。
- **字段名不许叫 `trigger`**：`marker.trigger` 是顶层陷阱距离（§3.6 字段表），两者同名不同义，禁止复用。
- **两条红线同样适用**：① 不参与楼层定义（楼层带只由 `flow.nodes` 的 `heightMin/Max` 决定）；② 不被楼层删除 / 带外清理碰——它们只收集 `areas` / `birdseye.shapes` / `birdseye.markers`，`triggerZones` 同待遇，不进这三类、也不进 `flow`。
- **不注册进 `scripts/content-classes.json`**：注册表是内容类 `kind` 的单一源；触发区是平行顶层集合，不是内容标记（旧 `trigger` 标记已随 2026-12-17 清理移除），两者不要合并。
- 校验规则码（`LOGIC_*`，全部 P0 除特别注明）：`LOGIC_ZONE_NO_TARGET`（断链）/ `LOGIC_TARGET_UNKNOWN`（指向不存在）/ `LOGIC_TARGET_TYPE_BAD`（类型不符）/ `LOGIC_CHAIN_CYCLE`（有向环，含自环）/ `LOGIC_CONDITION_UNKNOWN` / `LOGIC_CONDITION_KIND_BAD` / `LOGIC_CONDITION_INCOMPLETE`（缺 `ref`）/ `LOGIC_ORDER_BAD` / `LOGIC_ZONE_BOX_BAD` / `LOGIC_ZONE_ID_DUP`；集合本身形状不对报 P1 `LOGIC_ZONES_BAD`。条件只认 `key`（`ref` 指向 marker id）；目标只认 `zone` / `summon` / `show` / `audio`；`show` / `audio` 的 `ref` 允许为空。
- **环的定义**：链图节点 = 触发区，边 = `targets[]` 中 `type:"zone"` 的目标；存在有向环即报（自环也算）；**两条链共用一个目标是扇入，不算环**；**条件引用（`conditions[].ref`）不参与环检测**（条件是「读」，不是「触发」）。
- 实体 label 前缀 `{areaId}_TRIG_{id}`（与 `PH_` 同惯例），冒烟与差异审计按它分类。
- 构建包 `triggerZones[]` 原样透传（按 `id` 排序），并纳入 `packageHash` 覆盖范围。

#### 3.6.10 照明设施（`light`，TASK-059）

**类型表（单一真值）**：`scripts/light-types.json`（schema `level-whitebox-light-types/1`）—— `types[]` 每项 `{ type, label, mount, styles[] }`；`mount` 只有 `ground` / `wall`。`styles[]` 每项 `{ style, label, model, glow, light: { intensityCd, color: [r,g,b], rangeM }, blocks, mountHeightM, size: [x,y,z] }`（米）。

| type | label | mount | style | model | glow | intensityCd | color | rangeM | blocks | mountHeightM |
|---|---|---|---|---|---|---|---|---|---|---|
| `street_lamp` | 路灯 | ground | `default` | `builtin.light.street_lamp_a` | warm | 60 | 255,190,95 | 8 | true | 0 |
| `bollard` | 矮柱灯 | ground | `default` | `builtin.light.bollard_a` | warm | 7 | 255,190,95 | 4 | true | 0 |
| `wall_light` | 壁灯 | wall | `lamp` | `builtin.light.wall_lamp_a` | warm | 6 | 255,190,95 | 5 | false | 2.4 |
| `wall_light` | 壁灯 | wall | `torch` | `builtin.light.wall_torch_a` | orange | 6 | 255,110,35 | 5 | false | 2.2 |
| `campfire` | 篝火 | ground | `default` | `builtin.light.campfire_a` | orange | 8 | 255,110,35 | 7 | true | 0 |

**标记字段（全部进 `marker.attrs`，按 §3.6.6 口径）**：

| attrs 键 | 类型 | 说明 |
|---|---|---|
| `ltype` | string | 类型 id（必填，须在类型表里） |
| `lstyle` | string | 样式 id；壁灯必填，地面类型可省（缺省 = `default`）；须在该类型的样式清单里 |
| `rot` | number | 朝向（度，0 = +X，逆时针为正）；壁灯吸附时按墙面外法线自动写入 |
| `host` | 标量数组 | 壁灯贴墙信息 `[宿主工具 id, 面 side, 分段 seg, 沿墙 t]`（复用 `findDoorHost` 吸附结果）；其余类型不写 |
| `lintensity` / `lcolor` / `lrange` | number / `[r,g,b]` / number | 可选覆盖默认光参数（亮度 cd / 颜色 0–255 / 范围 m）；不填 = 用类型表默认；坏值忽略用默认 |

- **工作台**：左栏「内容」里仍是一个「光源」标记入口；右栏「照明设施」区选类型 / 样式、改朝向与覆盖参数，壁灯显示「贴墙宿主」并可点「吸附到墙」。画布 2D 按 `size` 与 `mount` 画占地形状，3D 立盒体（地面型落点为底中心；壁挂型贴墙面并抬 `mountHeightM`）；均不进占位体体系。
- **壁灯吸附**：复用 `workbench/src/shared/leveltools.js` 的 `findDoorHost`（经 `findWallMount` 取墙面落点与外法线）；吸不上不拦放置，`attrs.host` 不写，由校验报 P1。
- **样式扩展**：新增一条样式只改 `scripts/light-types.json` 一处（在对应类型的 `styles[]` 追加一项），工作台右栏下拉、校验、构建包自动认；界面与校验代码里不得硬编码样式清单。若同时新增模型，需先把模型入册到 `model-library/catalog.json`。

**校验规则码（`light`）**：

| 级别 | 规则码 | 触发 |
|---|---|---|
| P1 | `LIGHT_TYPE_UNKNOWN` | `attrs.ltype` 缺失或不在 `light-types.json` 类型表里 |
| P1 | `LIGHT_STYLE_UNKNOWN` | `attrs.lstyle` 非空但不在该类型的样式清单里 |
| P0 | `LIGHT_STYLE_REQUIRED` | 壁灯（`mount=wall`）缺 `attrs.lstyle` |
| P1 | `LIGHT_HOST_MISSING` | 壁灯 `attrs.host` 为空 / 格式不对（未吸附到墙） |

**构建包 `lights[]`**（顶层平行集合，与 `triggerZones[]` 同待遇，**不注册进** `content-classes.json`）：元素字段 `id` / `type` / `style` / `model` / `pos` / `rot` / `mount` / `mountHeightM` / `blocks` / `light`（`intensityCd` / `color` / `rangeM`，已合并类型表默认与 attrs 覆盖）/ `host`（仅壁灯：`{tool, side, seg, t}` 或 `null`）。按 `id` 排序；类型 / 样式不合法（校验器报错）的条目不进构建包。`packageHash` 照 `ceilings` 做法：**`lights` 非空才纳入哈希**，老关卡空数组 / 缺省不进哈希，`packageHash` 逐字不变。`pos` 是地面/墙基落点，壁灯的实际安装高度 = `pos.z + mountHeightM`。

#### 3.6.11 白盒概念图（`concept`，2026-12-22 · 工作台 + UE 3D UI）

「内容」页专设「概念图」块：**先选一张气泡图里已挂图的气泡 → 到画布点一下放一处**。它是 `birdseye.markers[]` 里 `kind: "concept"` 的标记，注册在 `content-classes.json` 的 `none` 行（不出通用占位体，由工作台单独画）；同一张图可以摆多处。名字自动用所引用气泡的名字（气泡改名它跟着变），**不另起名**。

| `attrs` 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `concept_bubble` | string | —（必填） | 引用气泡图哪个气泡的**图位**（`bubble.nodes[].id`）。换图 / 删图 / 重新放图都按这条引用跟着变，不存文件路径。 |
| `concept_width` | number（米） | 2 | 卡片宽度（> 0）；高度按原图比例自动算，不单独存。 |
| `concept_lift` | number（米） | 1 | **卡片底边中点 = 放置点向上这么多**（`pos.z + concept_lift`；2D 楼层落点同此口径）。不是整张贴地。 |
| `concept_yaw` | number（度） | 0 | 编辑器里的静态摆放朝向记录；**试玩 / 运行时永远只绕竖轴面向玩家**，不随它保持固定朝向。 |

- **2D**：带缩略图的标记（框住图位可拖 / 可点选）；图被删 / 气泡被删时显示【引用图片已删除】。**3D**：竖着的图卡（`MeshBasicMaterial`，不受灯光影响、只有图片本身无边框），始终竖直、每帧朝镜头转（只绕竖轴）；**被墙正常挡住、无碰撞、不挡路、不影响连通性检查**；图片本身看得见就显示、不按距离隐藏。**图卡本身只有图片**；名字与关键词由 2026-12-23 的内容缩放文字在近档放到图卡外（不压图片，见 §3.6.12）。选中概念图时右栏只读预览大图 + 关键词 + 出图说明。
- **换图**：气泡图换图后白盒所有引用自动换新图；旧关键词清空标「待出图后总结」；旧图片文件保留。**删图 / 删气泡**：白盒位置保留并显示【引用图片已删除】（删图前提醒还有几处在用）；关键词清掉；同一气泡以后重新放图自动恢复显示新图，气泡本身被删则一直是这段文本。删气泡 / 删图都不删图片文件。
- **放置阶段**：阶段 10 走动白盒与阶段 14 逐区白盒都能放；跟其他标记一样按世界 z 自动归层。白盒引用在气泡图 / 保存时同步。
- **UE 3D UI（2026-12-22 验收后接上）**：`build_package.py` 产出顶层 `concepts[]`（`id / areaId / pos / bubbleId / label / image / missing / widthM / heightM / liftM / yaw`；有才进包 / 进 `packageHash`，老包不变）；`level_source.load_package` 把它带进源文档。`gen_ue_blockout.py` 为每条生成一个 `WBConceptCardActor`：只有原图、无边框、不受光、被墙正常遮挡、无碰撞、无投影、不参与导航；试玩 / 运行时每帧只绕竖轴朝玩家（始终竖直）。换图 / 补图重跑即更新；删图 / 删气泡 → 16:9「【引用图片已删除】」占位卡；同 `config.tag` 先清后建，不留旧图。**某工程第一次用先跑 `python scripts/install_ue_concept_card.py --project-dir <工程>`** 装立牌类并编译（幂等）。白盒报告新增 `conceptCards`（expected / generated / missing / rows）。细则见 `references/blockout-ue.md` §14。
- **校验**（`validate_layout.py`）：`CONCEPT_BUBBLE_MISSING`（P1，缺 `attrs.concept_bubble`）；`CONCEPT_WIDTH_BAD`（P1，`concept_width` 非 >0 数字）；`CONCEPT_ATTR_BAD`（P1，`concept_lift` / `concept_yaw` 非数字）。**不检查气泡 / 图片还在不在**——它们被删是合法状态（工作台显示【引用图片已删除】）。

#### 3.6.12 内容缩放文字（工作台 2D / 3D，2026-12-23 用户逐条确认）

只在工作台白盒页的平面图 / 立体图显示，是只读辅助文字：不进 `level.json`、构建包、UE 或游戏里的标记显示；不另设开关，不加数据字段。

**三档（同一把尺）**：按内容图标在画面上看起来的大小分档，门槛全类型共用、2D / 3D 共用：

| 档 | 出现条件（等效图标直径） | 显示 |
|---|---|---|
| 远 | < 30 px | 只有图标 / 形状 |
| 中 | 30–47.9 px | 第一行名称 |
| 近 | ≥ 48 px | 第一行 + 属性 / 补充行，最多三行 |

2D 的实际等效直径 = 24 px × `view.zoom`；3D = 24 px × 满图适配距离 ÷ 该内容到相机的距离。选中或鼠标指向的内容不受门槛限制，始终按「近」的完整文字显示；2D ⇄ 3D 切换保持选中，选中文字继续显示。2D 巡逻轨迹预览时，文字跟着采样点走（不改数据）。`CONTENT_LABEL_MID_PX = 30` / `CONTENT_LABEL_NEAR_PX = 48` 在 `workbench/src/shared/content-labels.js`。

**字号**：第一行 14 px（约 `--fs-md × 1.04`）加粗；第二行起 13 px（约 `--fs-sm × 1.04`）；在屏幕上固定大小、不随继续放大而变大。画布上的原有标注字统一放大一档到 `--fs-md`（侧栏 / 面板字不动）。过长文字用省略号，鼠标指向看全。

**每类文字**（名称优先用你填的；没填的普通类型显示「类别＋编号」；下表无特别说明的均如此）：

| 类型 | 中档第一行 | 近档后续行 |
|---|---|---|
| 出生点 / 存档点 / 复活点 | 出生点 / 存档点 / 复活点 | `引用：…`（有填才显示） |
| 敌人投放点 | `敌人 · 怪物名` | `档位 · 定位 · 攻击类型 · 功能类型 · ×数量只`；再一行刷新条件 |
| 收集 | `收集 · 收集类型`（没填用引用 / 编号） | `收集方式 · 档位 · ×数量`；再一行刷新条件 |
| NPC | `NPC · 名称` | `NPC 类别 · 拐进去才见（仅此值）· 一句话提示` |
| 任务点 | `任务点 · 任务编号` | `任务角色 · 关联 NPC：名称（编号）` |
| 演出 | `演出 · 时长秒` | `可跳过／不可跳过`；再一行 `内容描述：…` |
| 镜头 | `镜头 · 镜头需求` | `玩家可控制` / `玩家不可控制`；再一行 `内容描述：…` |
| 音频 | `音频 · 类型` | `半径 8米` / `全局` |
| 交互物 | `交互物 · 名称` | `刷新条件：…` |
| 光源 | `光源 · 名称`（没名用照明类型） | `照明类型 · 样式 · 照射范围` |
| 标注 | `标注 · 引用文字` | 无 |
| 概念图 | `概念图 · 气泡名` | 关键词（`、` 连接）；放在图卡外下方，不压图片 |
| 引导 | `引导 · 名称` | `目的分类 · 有效性 · 完成度` |
| 遭遇战 | `遭遇战` 或 `遭遇战 · 自定义名` | `N 波 · 清场条件（不设 / 全部击败 / 波次清完）` |
| 触发事件 | `触发事件` 或 `触发事件 · 自定义名` | `目标 N 条 · 条件 N 条` |
| 机关摆放（仅机关类原型） | `基础机关 · 名称` / `玩法机关 · 名称` | `初始状态值 · 控制 N 处`（每处参数数值不上文字） |
| 水域 | 类别词（河 / 渠 / 池 / 海） | 无 |

旧的常驻文字（出生点 / 存档 / 复活点短名、敌人的 `远 | 引导`、引导名称、演出 / 镜头 / 音频旧的固定门槛标签、遭遇触发盒 / 波次 / 触发区名等）全部退出画布常驻，统一并入上述三档；不再在图标美术里重复画第二套。`challenge`（旧「玩法机关」标记）老数据仍显示 `玩法机关 · 类型` / `教学段位 · 前兆：…`。

**刷新条件**：`never` → `刷新条件：不刷新`；`repeatable`（含没写字段的老数据）→ `刷新条件：可重复刷新`；`after_complete` → `刷新条件：完成条件后刷新 · {refreshNeed}`；`probability` → `刷新条件：概率刷新 {refreshChance}%`。只用于敌人投放点 / 收集 / 交互物。

**显示与避让**：选中 / 悬停最优先（必定完整显示）；其余互相压住时先放信息更全的（近档先于中档），放不下的暂时隐藏、不画引线。3D 里被实体构件挡住就不显示文字，选中 / 悬停例外；被楼层筛选压暗或隐藏的内容不出文字，选中 / 悬停例外。文字只读：改字回右栏的字段。

**备注 / 内容描述**：一般类型的「备注」（`marker.note`）不上画布。镜头 / 演出例外（2026-12-23）：旧 `attrs.memo` 与 `marker.note` 两处备注合并显示为一个「内容描述」，读作两段用 ` / ` 相接；右栏只出一栏写着「内容描述」，再次编辑后写进 `marker.note` 并移除旧 `attrs.memo`。旧 `memo` 仍允许读入，不再单独显示。

**工作台左栏（用户确认的最终顺序）**：「内容」= 出生点、存档点、复活点、敌人投放点、**遭遇战**、收集、标注、**触发事件**、NPC、任务点、演出、镜头、音频、交互物、光源、概念图；末尾「机关」小节分「基础机关」在上、「玩法机关」在下（只列已加入本关的机关；内置 5 个机关 `机关_门01` / `机关_移动平台01` / `机关_踏步电梯01` / `机关_攀爬01` / `机关_传送点01` 不再列在这里，改走左栏「通道」组 4 个按钮与「门窗」组的可交互门；关卡里没有别的机关时整个小节不显示）。旧 `challenge` 的「玩法机关」按钮不再出现在主列表（老数据保留）。水域的新增 / 编辑入口与面板已隐藏（只保留水域数据与 2D / 3D 只读预览）；「生成地形」入口已退役，场景页不再有它。

### 3.7 terrain（装饰地形）

```jsonc
{ "regions": [ { "id": "T1", "areaId": "A1", "height": 6,
                 "polygon": [[0,12],[30,12],[30,30],[0,30]], "falloff": 8 } ] }
```

- `polygon`：俯视多边形，米；`height`：相对基准面高度，米；`falloff`：边缘过渡宽度，米。
- **只做装饰与视野**，不承载可走面。
- `polygon` 允许超出所属区域的 AABB（通常就是为了包住场景），校验只检查 `areaId` 与顶点数，不检查包含关系。

#### 3.7.1 地形生成：水域 / 山体 / 场景边界（TASK-057 批 0）

**数据层新增（全部可选；旧关卡不改写、零破坏）**

- `waterBodies[]`：平行顶层集合，**不注册进 `scripts/content-classes.json`**（与 `triggerZones` 同待遇）。字段：
  - `id`：string，唯一（建议 `W1` / `W2`）
  - `kind`：enum `river` / `canal` / `pool` / `sea`
  - `path`：`[[x, y, z], ...]`，**仅 `river` / `canal` 用**，每点带水位 z（米）
  - `polygon`：`[[x, y], ...]`，**仅 `pool` / `sea` 用**，俯视多边形（米）
  - `level`：number，**`pool` / `sea` 必填**（池面 / 海平面高度，米）
  - `width`：number，**`river` / `canal` 必填**（河道宽度，米，> 0）；用于瀑布记录的 `width` 与河廊让位面积
  - `note`：可选 string
- 山体 = 装饰类工具 `birdseye.tools[]` 里 `type: "mountain"` 的条目（**不走** `terrain.regions` 那套高度图装饰地形）。3c 重做后的字段：
  - `id` / `type: "mountain"` / `areaId`（可为空）
  - `polygon`：`[[x, y], ...]` 不规则封闭区域（米，≥ 3 点）
  - `z`：底面标高（米）；`height`：山高（米，3–30）
  - `landform`：五类地貌 `peak` 山峰 / `ridge` 长岭 / `mesa` 台地 / `cliff` 悬崖 / `canyon` 峡谷
  - `canyonGap`：峡谷谷宽比例（仅 `canyon`；0.2 / 0.35 / 0.5），其余地貌为 `null`
  - `rocks`：`{ "count": 0–3, "size": 0–2 }` 岩石档位（岩石独立摆放，可单独剔除）
  - `seed` / `seeds`：生成种子（`seeds` 为种子列表）；`finalized`：定稿标记（定稿后平移只整体位移、不重新生成）
  - 物化（工作台）：每个山体工具恰好一条 `shape.kind = "mountain"` 部件（`part: "body"`）：`polygon` + `mesh`（视觉网格，`{v, t}`）+ `collision`（碰撞代理网格 = 部件网格 + 每个可站面连通组一个 **55° 帐篷顶盖**）+ `plan`（2D 外轮廓）+ `mountain`（生成摘要 `{landform, height, seed, finalized, rocks, canyonGap, cuts, baseZ, top, paramsHash, stats, problems}`，`stats` = `{blocks, rocks, scree, verts, tris, collisionVerts, collisionTris, cuts}`）。
  - **山石只作阻挡，不能站、不能爬**：`WALKABLE` 不含 `mountain`；代理网格保证没有任何 ≤45° 的朝上可站面（UE 侧见 `blockout-ue.md` §12）。
- **已退役（3c）**：自动补山在规则侧彻底退役（水域 / 瀑布保留）——`terrain.boundary`、`terrain.excluded[]`、`terrain.yields[]` 里的山体让位记录、顶层 `removedMountains[]`、规则产出的 `newMountains` / `tools` 里的山，以及 `terrain_rules.py` 的 `mountain_tools` / `mountain_candidates` / `_process_existing_mountains` / `excluded_polygons` / `_shape_union_bounds` / `boundary_params`。旧数据里残留的这些字段不改写、不再生效。
- `terrain.yields[]`：**只写进生成结果、不写回 `level.json` 的既有字段**。3c 起只剩水域让位记录：`{ "waterBodyId", "byShapeId", "yieldedArea", "note" }`（构件压住水域时水域让位；不再产出指向山体的 `mountainId` 记录，也不再产出 `removedMountains[]`）。清单里已有的 `terrain.yields[]` 原样带出、不删改。
- 瀑布不新增数据结构：`river` / `canal` 的 `path` 相邻两点水位差 **> 0.5 m** 处，生成结果里出一条 `{ "waterBodyId", "atPoint": i, "drop": 米, "width": 米, "point": [x, y] }`（`atPoint` = 该落差前一点的 path 下标；`point` = 落差段两端点 `path[atPoint]` 与 `path[atPoint + 1]` 的中点，世界坐标 `[x, y]` 米，保留 3 位小数、四舍五入 half away from zero（TASK-063）；JS 副本 `waterFallRecordsFromPaths` 用同一算法，缺 `point` 回退中点；2D 竖条与 3D 竖直水面都画在这个落点，3D 落差段拆成上游半段水平水面 + 落点竖直水面 + 下游半段水平水面）。

**生成规则（`scripts/terrain_rules.py`，纯函数 + CLI 出 JSON）**

- 山体：规则侧**不生成、不改写、不让位**（自动补山与山体让位已退役）；山体几何唯一来源是 `birdseye.shapes[].kind = "mountain"`（由工作台山体工具直接物化）。
- 地面：不做。没有构件的空地不处理、就空着；不铺地面、不生成任何东西、不新增可走面。
- 水域只读 `waterBodies[]`，不推断、不自动创建；「有桥跨过但没有水域标记」只在清单里提示，不生成水。
- 冲突优先级：**构件 > 水域**，被压的水域让位（让位是真正改几何：池 / 海挖掉被压部分，河 / 渠被截断分段并重算瀑布），每处产出一条 `terrain.yields[]` 记录 `{ "waterBodyId", "byShapeId", "yieldedArea", "note" }`（`yieldedArea` 写实际扣掉面积 / 移除段长 × 宽度）。非法水域（未知 kind / 缺 `width` 或 `width` ≤ 0 / 几何不成立）生成时跳过：不参与让位、不出瀑布、不产出 yield。
- 两阶段 API：`build_checklist(doc)` 出清单 `{ waterHints, yields }`（疑似水域提示 + 已有让位记录；**不再有 `mountainCandidates`**）→ `generate(doc, checklist)` 以清单为输入，返回生成结果 `{ terrain: { yields }, waterBodies, waterGeometry, waterfalls, hints }`（**不再有 `newMountains` / `removedMountains` / `tools`**；不改传入的 doc）。
- 纯函数：同一份输入必须产出同一份结果，不依赖时间、随机数或环境。

**校验规则码（`TERRAIN_*`，不得与 `scripts/validate_ue.py` 的 `TERRAIN_WALKABLE` 同名）**

- P0：`TERRAIN_WATER_ID_DUP`（`waterBodies[].id` 缺失或重复）、`TERRAIN_WATER_GEOMETRY_MISSING`（`river` / `canal` 缺 `path` 或少于 2 点、缺 `width` 或 `width` ≤ 0；`pool` / `sea` 缺 `polygon` / 顶点少于 3 / 缺 `level`）
- P1：`TERRAIN_SOURCE_UNKNOWN`（山体工具 `source` 未知）、`TERRAIN_WATER_BODIES_BAD`（集合不是数组 / 元素不是对象）、`TERRAIN_WATER_KIND_UNKNOWN`、`TERRAIN_WATER_GEOMETRY_BAD`（必填在场但形状错）
- P2：`TERRAIN_WATER_FIELD_UNUSED`（`river` / `canal` 写了 `polygon`；`pool` / `sea` 写了 `path`）
- 不新增 `TERRAIN_SURFACE_*`（地表类型已取消）；`terrain.yields[]` 不回写 `level.json`，不需要校验码。

**工作台侧口径**：水域数据（河 / 渠 = 折线 ≥ 2 点，池 / 海 = 多边形 ≥ 3 点）仍保留在 `waterBodies[]`，不登记进 `TOOL_TYPES` / `TOOLS` / `SHAPE_KINDS` / `DEFAULT_LEGEND` / `KIND_MAP` / `WALKABLE`，不改 `scripts/content-classes.json`；2D / 3D 颜色读 `workbench/src/shared/leveltools.js` 的同一常量（水域 `#3d6f9e`、瀑布 `#2f5d8a`，不透明）。工作台的新增 / 编辑水域入口与面板已隐藏（左栏场景页不再有水域组，2D / 3D 水域只读不可选、不提供路径手柄与字段面板），已有水域数据仍可只读预览。生成脚本不再把水景 / 瀑布生成到 UE（见 `blockout-ue.md` §12），数据侧继续保留，供工作台预览与校验使用。工作台的「生成地形」入口已退役（3b-3b 收口：左栏场景页不再有「生成地形」，主进程 / preload 不再暴露 `terrain:run` / `terrainRun`，`applyTerrainResultToDoc` / `recordMountainExcluded` 与生成三步弹窗一并删除）；`scripts/terrain_rules.py` 只由 `scripts/build_package.py` 调用，清单只有 `waterHints` / `yields`，生成结果只有水域与瀑布。山体由山体工具直接生成与编辑（见本节开头与 §3.6）；旧 `terrain.excluded[]` 不再有规则写入。

### 3.8 resources

| 字段 | 说明 |
|---|---|
| `cat` | `scene_model` / `scene_anim` / `scene_vfx` / `hero_anim` / `hero_vfx` / `monster_model` / `monster_anim` / `monster_vfx` / `scene_audio` / `hero_audio` / `monster_audio` / `level_hours` |
| `name` | 资源名 |
| `path` | `/Game/...`，已有资源必填 |
| `state` | `reuse`（可直接复用）/ `modify`（需改）/ `new`（新做）/ `ref`（仅参考） |
| `count` | 数量 |
| `unit` | 可选，覆盖默认计量单位 |
| `note` | 可选 |

### 3.9 legend

```jsonc
{ "floor":  { "color": [0.871, 0.859, 0.827], "label": "可走面", "opacity2d": 0.44, "opacity3d": 1 },
  "wall":   { "color": [0.451, 0.490, 0.533], "label": "墙体" },
  "doorway":{ "color": [0.247, 0.561, 0.612], "label": "门洞" } }
```

**配色口径（常用白盒方案）**：结构件一律中性灰，**靠明度编码通行性** —— 能走的越亮（`platform` 0.918 → `floor` 0.871 → `ledge` 0.804 → `bridge` 0.776），挡人的越暗（`wall` 0.45 → `railing` 0.35 → `prop` 0.29）；颜色只留给功能件 —— 门洞 / 窗（青 `doorway` 0.247/0.561/0.612、`window` 0.475/0.659/0.722）、门 / 门廊（灰褐 `door` 0.541/0.482/0.431、`porch` 0.541/0.478/0.392）；`ramp` / `stair` 一档暖沙（0.824 / 0.702 起）表示"往上走"。别再给每类一个饱和色：跑图时要看的是"能不能走、能不能过"，不是"这是什么类"。

未给则用内置图例（19 个 `shape.kind` 都有兜底色，见 `validate_layout.default_legend()` / `build_package.DEFAULT_LEGEND`）。颜色分量 0–1，转换到 UE `LinearColor`。旧工程的 `level.json` 若没在 `legend` 里补 `cone` / `cube` / `porch` / `ledge`，`gen_plan.py` 出图对这 4 类用灰 `#777777`；构建包与工作台仍取兜底色，不受影响。

`opacity2d` / `opacity3d`（可选，0–1）只影响工作台 2D / 3D 画法，**引擎构建只读 `color`**；缺省 2D 0.44、3D 1。工作台菜单「设置 → 颜色配置」会把 19 种构件的颜色与这两个透明度一起写回本表，应用后按 <kbd>Ctrl+S</kbd> 落盘。

### 3.10 视图状态（可选）

任意 `area` / `flow.nodes[]` / `birdseye.shapes[]` / `birdseye.markers[]` 可带：

```jsonc
"ui": { "x": 120, "y": 80 }            // 工具里的拖拽位置（像素），只影响工具视图；order 布局用它记住手工拖位
"ui": { "angle": 180 }                 // 旧 radial 流程图里的方位（0=右，-90=上）
"ui": { "xy": [30.0, 4.0] }            // 旧 spatial 布局的世界坐标覆盖（米），见 §3.5.1
```

- `ui.x` / `ui.y`：工具画布上的像素位置，只用于工具记住视图位置，**不参与设计语义**。`order` 布局下这是手工拖过的节点位置：重排时优先保留，只重排新增 / 受影响的局部；缺省时由 `order` 自动排。
- `ui.angle`：旧 `radial` 布局的方位提示（0=右，-90=上），只影响旧图画法，不参与设计语义。
- `ui.xy`：`[x, y]` 世界坐标（米），只在旧 `spatial` 布局下**覆盖由 `areas.aabb` 派生的节点锚点**（默认锚点 = 区域 AABB 的 XY 中心）；属于旧布局的位置微调，只对 `flow.nodes[]` 有意义。
- 三者互不替代：`x`/`y` 是工具像素位、`angle` 是旧径向方位、`xy` 是旧空间布局的世界坐标。`ui` 字段工具与脚本必须原样保留；`ui` 只改画法 / 视图，不改区域与节拍语义，`diff_level.py` 仍把整个 `ui` 当视图状态跳过（不进差异报告）。顶层 `view` 与 `legend` 里的 `opacity2d` / `opacity3d` 同样只影响显示，`diff_level.py` 一并跳过。

### 3.10.1 view（视图外观，可选）

工作台「设置 → 颜色配置」写这里。只影响 **2D / 3D 显示**，不参与数值校验、不进构建包、不进引擎；缺省用工作台内置色。

```jsonc
"view": {
  "overlay": {
    "area":      { "color": [0.44, 0.66, 1.0],  "opacity2d": 0.03, "opacity3d": 0.08 },
    "scene":     { "color": [0.82, 0.64, 0.29], "opacity2d": 0.02, "opacity3d": 0.07 },
    "component": { "color": [0.35, 0.76, 0.85], "opacity2d": 0.04, "opacity3d": 0.1 },
    "other":     { "color": [0.55, 0.60, 0.66], "opacity2d": 0.02, "opacity3d": 0.06 }
  }
}
```

| 字段 | 说明 |
|---|---|
| `overlay.<area/scene/component/other>` | 概括图参考层的 4 类铺底：区域参考框 / 场景块 / 组件 / 手画块；颜色分量 0–1，`opacity2d` / `opacity3d` 0–1 |

- 颜色与透明度坏值按内置值兜底；`view` 缺省合法，不迁移。
- 构件颜色与透明度不在这里：颜色写在 `legend[kind].color`，透明度写在 `legend[kind].opacity2d / opacity3d`（见 3.9）。

### 3.11 budget

可选。只作为生成与几何校验时的记录/提示，**不是设计上限，也不参与内容数量判定**；不写就不校验。
唯一例外是 `contentTargets`（TASK-054）：它是**用户拍板的设计值**，填了才做数量对账。

```jsonc
{ "actorLimit": 1500, "areaActorLimit": 300, "triBudget": 2000000 }
```

#### 3.11.1 budget.contentTargets（选填，TASK-054 §6.5）

用户给的设计数量；**不填就不对账**（总报告标「未提供设计值」），工具不猜、也不读 design.md 的 Markdown。

```jsonc
"budget": {
  "contentTargets": { "monsters": 12, "collects": 8, "npcs": 3, "quests": 2 }
}
```

| 键 | 对账口径 |
|---|---|
| `monsters` | `kind=encounter` 标记数（一个投放点 = 一只怪，不按 `count` 累加；不含 `tier:"trigger_summon"` 触发召唤点） |
| `collects` | `kind=collect` 标记的 `count` 之和 |
| `npcs` | `kind=npc` 的标记数 |
| `quests` | `kind=quest` 的标记数 |

不一致报 P2 `CONTENT_TARGET_MISMATCH`（提示级，不是阻断）。

### 3.12 topology（可步行空间拓扑，可选）

P04 连通性门禁、P05 环路数、P19 区域入口数的数据源。**`topology` 与 `flow` 是两张图**：`flow` 是叙事/节拍节点图，`topology` 是可步行空间图；两者都要维护。**`topology` 是 v1 的可选扩展字段**：不增加必填集、不升 `schema` 版本（旧文件缺省为空即可）。不写也能过数据校验（仅 P2 提示），但 P04/P05/P19 只能人工走查，无法与 `level.json` 对账。

```jsonc
{ "nodeLevel": "area",                        // area（默认）| room | flow
  "start": "A1",                              // 可选；缺省取 spawn 标记所在节点
  "nodes": [ { "id": "A1" } ],                // 可选；area 缺省=areas.id，flow 缺省=flow.nodes.id，room 必填
  "links": [
    { "id": "L1", "from": "A1", "to": "A2", "via": "S6",
      "direction": "two-way", "unlock": null },
    { "id": "L2", "from": "A2", "to": "A3", "via": "S16",
      "direction": "one-way", "unlock": null }
  ],
  "exits": [
    { "id": "X1", "node": "A4", "via": "M12",
      "gate": "one-way", "unlock": null }
  ] }
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `nodeLevel` | enum | 否 | `area`（默认）/ `room` / `flow`；与 `level-types.md` §3.1 的节点粒度一致 |
| `start` | string | 否 | 拓扑起点节点 id；缺省取 `spawn` 标记所在区域（`flow` 级取对应节点） |
| `nodes` | array | 否 | 元素 `{id}`；`area` / `flow` 级可省略（默认取 `areas` / `flow.nodes`），`room` 级必填 |
| `links` | array | 否 | 可步行通道；元素见下 |
| `exits` | array | 否 | **关卡整体出口**（不是区域之间每个门）；元素见下 |

`links[]`：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `from` / `to` | string | 是 | 节点 id；`one-way` 方向为 `from → to` |
| `direction` | enum | 否 | `two-way`（默认，能来回走）/ `one-way`（只能从 `from` 到 `to`，如跳下、单向门） |
| `unlock` | string \| null | 否 | `null` 或解锁条件（如 `"完成关卡目标"`、`"钥匙A"`）；非空表示锁定门 |
| `via` | string | 否 | 可选，对应 `birdseye.shapes.id`，便于与鸟瞰图核对 |
| `id` | string | 否 | 可选，便于报告引用 |

`exits[]`：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `node` | string | 是 | 出口所在拓扑节点 id |
| `gate` | enum | 是 | `one-way`（通过即结束、不能原路返回）/ `locked`（完成 `unlock` 前不可通过） |
| `unlock` | string | `locked` 时必填 | 解锁条件；按 P19 口径应等于"完成关卡目标" |
| `via` | string | 否 | 可选，对应 `birdseye.markers(kind=exit).id` |

规则：

- P04 按**方向数**计密度：`one-way` 计 1、`two-way` 计 2；连通性门禁按**沿通行方向**从 `start` 判可达。
- P05 只把每条 `links` 当一条边数环，**不看方向、不看锁定**（锁定门也算连接）。
- 区域之间的门/坡/桥默认 `two-way`；只有垂直落差跳下、单向门才写 `one-way`。
- 关卡出口不写 `topology.exits` 时，验收无法核对 P19 的出口约束（`level-types.md` §4.3）。

### 3.13 `areas[].floors`（多层，阶段 9）

只在**可步行层 ≥2** 的区域写；单层区省略。`z` 是该层地面标高（米），必须落在区域 `aabb` 的 z 范围内。

> **楼层号的来源（2026-12 改）**：楼层只看流程图节点手填的高度区间（§3.5 `heightMin/heightMax`），`1F / 2F / 3F…` 按区间升序编号；`floors[]` 只在这一份文件**没有**手填区间时才参与推楼层（老文件的兜底口径）。有手填区间时 `floors[].z` 仍要求落在区域内，但不再决定层号。

```json
"areas": [{
  "id": "A3", "name": "钟楼环廊", "kind": "combat",
  "aabb": [0, 20, 0, 14, 0, 12],
  "floors": [
    {"z": 0,   "name": "下层"},
    {"z": 4,   "name": "回廊"},
    {"z": 8.5, "name": "钟楼"}
  ]
}]
```

| 校验 | 级别 | 说明 |
|---|---|---|
| `FLOOR_BAD` | P1 | `floors` 不是数组，或元素缺合法 `z`（有限数字） |
| `FLOOR_Z_DUP` | P1 | 同一区两层标高相同 |
| `FLOOR_Z_BAD` | P1 | 层的 `z` 不在该区 `aabb` 的 z 范围内 |
| `FLOOR_CONNECTION_MISSING` | P1 | ≥2 层，但该区没有 `stair` / `ramp` / `platform`，也没有 `elevator` / `teleport` 机关 |

**不写 `floors` 不代表单层**：表示"还没标注"。阶段 9（未启用概括图时是 10 开工前）之后多层区必须补（见 `plan-views.md` §1）。

### 3.14 `routeNodes` / `routeEdges`（网状路线与情绪，阶段 13；2026-12-26 网状图改版）

路线是**网状图**：`routeNodes[]` 是节点，`routeEdges[]` 是节点之间的线段。与 `flow` 的分工不变：`flow` 是节拍级（秒），网状路线是节点级，两者完全独立（不报 `ROUTE_FLOW_MISMATCH`）。节点归属哪个区域由位置算出（与 §3.18 引导 `guideAreaId` 同一口径：区域 aabb 平面，有高度时容差 0.5 m），算不出 = 未归属区域。

**工作台 3D 画法（2026-12-26 用户确认：对齐发光飘带预览图）**：线段在平面上的投影仍是两节点之间的直线，但高度沿可走面（地面 / 平台 / 桥 / 楼梯 / 坡道）采样，所以会贴着地面、沿楼梯上去，不穿进地面或悬空。画成半透明发光飘带：宽光晕 + 向白提亮的边线；特殊类型画虚线；单向线段中点是贴地三角箭头，双向中点是扁圆点。节点是扁平发光圆片（起点加绿环、终点加红环）；节点名字平时不显示，鼠标悬停或选中才显示名称和类型 / 起终点 / 情绪。这只是工作台预览，不改数据、构建包或 UE。

```json
"routeNodes": [
  {"id": "N1", "kind": "main", "name": "前厅入口", "pos": [15, 0],
   "start": true, "end": false, "emotion": [{"label": "好奇"}]},
  {"id": "N2", "kind": "main", "name": "主街", "pos": [46, 0],
   "start": false, "end": false, "emotion": [{"label": "紧张"}]},
  {"id": "N3", "kind": "main", "name": "深处", "pos": [96, 0],
   "start": false, "end": true, "emotion": [{"label": "放松"}]}
],
"routeEdges": [
  {"id": "E1", "a": "N1", "b": "N2", "oneWay": false},
  {"id": "E2", "a": "N2", "b": "N3", "oneWay": false}
]
```

节点字段：

| 字段 | 规则 |
|---|---|
| `id` | `N<数字>`（新建按最小空号；校验只要求非空且不重复） |
| `kind` | `main` 主路 / `secondary` 支路 / `capillary` 毛细血管 / `special` 特殊（只指隐藏门、传送门这类）；**节点的类型组合不限**（不再要求「全局至少一条 `main`」） |
| `name` | 玩家能记住的节点名 |
| `pos` | `[x, y]` 平面坐标（米；高度不入库）；可选 `z`（number，米）记节点高度，写坏报 `ROUTE_NODE_BAD_Z`，不写由界面按所在地面取 |
| `start` | 布尔，缺省 `false`；`true` = 起点（可多个，但每个起点都要走得到终点） |
| `end` | 布尔，缺省 `false`；`true` = 终点（可多个） |
| `emotion[]` | 情绪点数组 `{label}`（**无 `value` 强度**）；`label` 非空，常用五档：`放松` / `好奇` / `警觉` / `紧张` / `压迫`，允许自定义词，不用玩法词 |

线段字段：

| 字段 | 规则 |
|---|---|
| `id` | `E<数字>`（新建按最小空号；非空且不重复） |
| `a` / `b` | 两端节点 id，都必须存在于 `routeNodes`；`a == b` 报自环 |
| `oneWay` | 布尔，缺省 `false` = 双向；`true` = 只能 `a → b`（连通性按有向边算） |

**阶段 13 准出（全部 P1，与工作台 `routeGateProblems` / `routeEmotionGate` 同口径）**：

- 至少有 1 个节点（`ROUTE_EMPTY`）；
- 至少 1 个 `start: true`（`ROUTE_NO_START`）、至少 1 个 `end: true`（`ROUTE_NO_END`）；
- 每个起点都能沿图（双向边两向可走、单向边只 `a → b`）走到至少一个终点（`ROUTE_START_BLOCKED`）；每个终点都能被至少一个起点走到（`ROUTE_END_ORPHAN`）；
- 每个节点至少连一条线段（`ROUTE_NODE_ISOLATED`）；
- **情绪词门槛**（`ROUTE_EMOTION_GATE`）：整关所有节点情绪词集合里同时有「紧张」或「压迫」之一、以及「放松」；按词判、不排序、不看强度（缺哪组就在消息里写哪组）。

| 校验（数据形状，与工作台 `routeProblems` 同码同级别） | 级别 | 说明 |
|---|---|---|
| `ROUTE_NODES_BAD` | P0 | `routeNodes` 存在但不是数组 |
| `ROUTE_NODE_NO_ID` | P0 | 节点缺 `id` |
| `ROUTE_NODE_DUP_ID` | P0 | 节点 id 重复 |
| `ROUTE_NODE_BAD_POS` | P0 | 节点 `pos` 不是 `[x, y]` 两个有限数 |
| `ROUTE_NODE_KIND_UNKNOWN` | P1 | 节点 `kind` 未知（应为 `main` / `secondary` / `capillary` / `special`） |
| `ROUTE_NODE_BAD_Z` | P1 | 节点写了 `z` 但不是有限数 |
| `ROUTE_NODE_BAD_FLAG` | P1 | `start` / `end` 存在但不是布尔 |
| `ROUTE_NODE_EMOTION_BAD` | P1 | `emotion` 不是数组，或某个情绪点不是对象 / 没有词 |
| `ROUTE_NODE_EMOTION_VALUE` | P1 | 情绪点还带已去掉的 `value` 强度字段 |
| `ROUTE_EDGES_BAD` | P0 | `routeEdges` 存在但不是数组 |
| `ROUTE_EDGE_NO_ID` | P0 | 线段缺 `id` |
| `ROUTE_EDGE_DUP_ID` | P0 | 线段 id 重复 |
| `ROUTE_EDGE_ENDPOINT_UNKNOWN` | P0 | 线段端点不在 `routeNodes` 里 |
| `ROUTE_EDGE_SELF` | P0 | 线段两端是同一个节点 |
| `ROUTE_EDGE_BAD_FLAG` | P1 | `oneWay` 存在但不是布尔 |
| `ROUTE_EDGE_DUP` | P1 | 同一对节点之间有重复线段（不分方向） |

**旧数据迁移（与 `workbench/src/shared/route-graph.js` 的 `migrateRoutesToGraph` 逐值一致；校验器在 `normalize()` 深拷贝上做，不改调用方）**：

- 旧 `routes[]`（区域序列 `areas` / 节点序列 `points`）：每条路线每个点生成一个节点（`kind` 取路线 kind，非法退回 `main`；`name` 有路线名写 `<路线名> <序号从1起>`，否则 `节点 <id数字>`；`start` / `end` 一律 `false`），相邻两点建一条双向线段 `E<n>`；`areas` 路线按区域 aabb 中心生成点（算不出中心的空成员跳过）；`emotion[].at` 可以是节点序号或区域 id，挂到对应节点 `{label}`（丢弃 `value`）；引导 `routeId` + `at` 换成 `nodeId`，解析不到就解绑并退回 `pending`；迁移后删掉 `routes`。
- 已经是新结构（`routeNodes` 是数组）时只删遗留 `routes`，并解绑还带 `routeId` / `at` 的引导（`verdict` 非 `pending` 退回 `pending`）。
- `routes` 缺失且 `routeNodes` 缺失时不迁移、不新增字段（`ROUTE_EMPTY` 报「还没有路线节点」）。

**删掉 / 不再检查**：`ROUTE_*` 旧码（`ROUTE_BAD` / `ROUTE_ENUM` / `ROUTE_MAIN_COUNT` / `ROUTE_POINTS_MISSING` / `ROUTE_POINT_BAD` / `ROUTE_EMOTION_MISSING` / `ROUTE_EMOTION_BAD` / `ROUTE_AREAS_MISSING` / `ROUTE_AREA_UNKNOWN` / `ROUTE_AREA_DUP` / `ROUTE_MISSING`）、`ROUTE_FLOW_MISMATCH`、基于强度的节奏提示 `PACE_DENSE_STRETCH` / `PACE_COLD_STRETCH`、流程节点集合 `wbNodes` 与 `cutscene` 的 `entry_ref`；路线不再出计划视图（`_路线图.drawio` 停用，旧文件由 `import_plan.py` 按未知视图拒绝）。

### 3.15 `sections`（剖面，可选，阶段 12）

只在 `floors` ≥2 的区域写。剖切线是**垂直于某个水平轴的一条线**，穿过该区 ≥2 个可走层。

```json
"sections": [
  {"id": "S-A3", "areaId": "A3", "axis": "x", "at": 10.0,
   "fromZ": 0, "toZ": 12, "note": "穿过下层、回廊、钟楼"}
]
```

| 字段 | 规则 |
|---|---|
| `axis` | `x` / `y`：剖切线的法向轴；`at` 是另一水平轴的坐标（米） |
| `at` | 必须落在该区 `aabb` 对应轴的范围内 |
| `fromZ` / `toZ` | 剖面展示的 z 区间，默认取区域 z 范围 |

| 校验 | 级别 | 说明 |
|---|---|---|
| `SECTION_BAD` | P1 | `sections` 不是数组，或元素缺 `id` |
| `SECTION_AREA_UNKNOWN` | P1 | `areaId` 非空但不存在（空引用豁免，不做剖切范围检查，见 §5.1） |
| `SECTION_ENUM` | P1 | `axis` 不是 `x` / `y` |
| `SECTION_OUT_OF_AREA` | P1 | `at` 不在该区对应轴的范围内 |

### 3.16 区域状态 `<编号>_状态.json`（阶段 15，独立文件）

**不写进 `level.json`**：状态是施工事实，规划数据保持"规划态"（硬规则 2）。

```json
{
  "schema": "level-whitebox-status/1",
  "levelId": "L01",
  "areas": {
    "A1": {"state": "approved",   "note": "手调后补充了侧门", "at": "2026-11-22T10:00:00+08:00"},
    "A2": {"state": "tested",     "note": "测过，等手调"},
    "A3": {"state": "built",      "note": "subagent 建完，未测"}
  }
}
```

| `state` | 含义 |
|---|---|
| `planned` | 只有设计，没有白盒 |
| `built` | 白盒建完，未实测 |
| `tested` | 用户实测通过（初步完成） |
| `handTuned` | 用户手动微调过（skill 不参与，不记录细节） |
| `approved` | 用户确认完成 |

**状态机只能前进**：`planned → built → tested → handTuned → approved`；回退要写 `note` 原因。阶段 16 差异审计只读这个文件，不回写。

### 3.18 关卡引导（`guides[]` / `guideCategories[]`，体验层 · 2026-12-19；2026-12-25 数据层改版）

只给工作台看的**设计态检查内容**：不进构建包、不进 UE / Unity / 计划图，也不改内容标记 / 地形 / 流程节点。老关卡没有这两个顶层键照常合法。

| 键 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `guideCategories` | array | 否 | 目的分类：`[{id, name, color?}]`。缺省 = 出厂七类（`scripts/guide-types.json`：**指路 / 目标预告 / 教学 / 奖励提示 / 危险预警 / 支路·回头提示 / 氛围叙事**）；一旦写过就是写过的（删空不回默认）。可在体验页「引导」区新增 / 改名 / 删除；还有引导在用的分类不许删 |
| `guides` | array | 否 | 一条 = 挂路线节点（可缺省）+ 地图落点 + 目的分类 + 一句意图 + 至少 1 个子节点（引用现有内容 / 独立节点）+ 有效性结论 + 完成度 |

`guides[]` 每条：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | `G1`… 引导目的编号（唯一） |
| `name` | string | 是 | 名称 |
| `category` | string | 是 | 目的分类 id（`guideCategories` 的 id，或没写 `guideCategories` 时的出厂七类 id） |
| `intent` | string | 否 | 一句意图：要让玩家看到什么 / 做什么 |
| `note` | string | 否 | 备注 |
| `pos` | [x, y, z] | 是 | 地图上的落点（玩家要拿主意的地方） |
| `nodeId` | string | 否 | 挂的路线节点 id（`routeNodes[].id`）；**允许缺省**（旧关卡引导都没绑定）。缺省时校验只出 P2 提示 `GUIDE_ROUTE_UNBOUND`，不报错；非字符串 / 空串 → P1 `GUIDE_ROUTE_BAD`；节点不存在 → P1 `GUIDE_ROUTE_UNKNOWN` |
| `midGoalId` | string | 否 | 所属中期目标 id（`goalDesign.midGoals[].id`）；**短期目标 = 引导项**，缺省 = 未归属。一个引导项同时只属于一条；挂上 / 解绑 / 改挂都把 `verdict` 退回 `pending`。非字符串 / 空串 → P1 `GUIDE_MID_GOAL_BAD`；中期目标不存在 → P1 `GUIDE_MID_GOAL_UNKNOWN` |
| `verdict` | enum | 否 | `pending`（待检查，缺省）/ `valid`（有效）/ `invalid`（无效） |
| `verdictNote` | string | `verdict:"invalid"` 时必填 | 无效的理由 |
| `devStatus` | enum | 否 | 完成度，与「开发项检查」同一套：`not_started`（缺省=未开始）/ `waiting` / `in_progress` / `done` |
| `devNote` | string | 否 | 进行中备注 |
| `children[]` | array | 是（至少 1 个） | 子节点，统一结构 `{pos, role, text?, ref?}`；空引导校验报错 |

`children[]` 每项：

| 字段 | 类型 | 说明 |
|---|---|---|
| `pos` | [x, y, z] | 子节点位置；引用型默认取被引用对象的位置（`marker.pos`；构件 / 没有 `pos` 的取几何中心），可单独调整；独立节点是场景里新放的一个点（新建时 z 自动取所在地面） |
| `role` | enum | 角色（四值不变）：`attract` 吸引注意 / `goal` 要去的目标 / `landmark` 路标参照 / `distract` 干扰 |
| `ref` | `{type, id}` | 有 = **引用现有内容**：`type` 为 `marker`（`birdseye.markers[]`）/ `shape`（`birdseye.shapes[]`）/ `water`（`waterBodies[]`）。**只引用、不管理**：被引用对象完全独立，不改它的任何数据 |
| `text` | string | 可选；独立节点是用户手写的文字（引用型节点也保留该字段位） |

**两类子节点**：
- **引用现有内容**：带 `ref`，`pos` 默认取对象位置 / 几何中心，可单独调整。
- **独立节点**：不带 `ref`，`pos` 是场景里新放的一个点，`text` 是用户手写的文字。

**旧 `links[]` 平滑迁移**：`links[] = [{type, id, role}]` 载入时转成引用型子节点（`children[]`，`pos` 默认取被引用对象位置），保存时写新结构、不再写 `links`。

**规则**（工作台行为 + 校验）：

- 同一元素可以在多条引导里出现；同一条引导内同一个 `(type, id)` 只出现一次，每个子节点只带一个角色。
- 引导不关联流程节点 / 区域 / 引导自身。工作台里选中一整个组（工具 / 旧编组）时折成它的成员构件（`shape`）逐个加入。
- **路线节点删除联动**：删路线节点时，挂在该节点上的引导**不删**，变成未绑定（去掉 `nodeId`，退回待检查），并在校验问题列表里以 P2 `GUIDE_ROUTE_UNBOUND` 报出来。
- **实质修改退回待检查**：改 `category` / `intent`、加 / 减子节点、改子节点角色 / 位置 / 文字、改挂的路线节点 → `verdict` 自动变回 `pending`；只改 `name` / `note` / `devStatus` / `devNote` 不退回。
- **删除引用对象联动**：被引用的元素删除后，工作台自动把对应引用型子节点拿掉，那条引导退回 `pending`（独立节点不受影响；被引用对象本身不被改）。
- **红警告**（工作台 2D 图标红色「!」/ 3D 上方红标）= `verdict` 不是 `valid`（待检查 / 无效），**或**存在缺项：缺 `name` / 缺 `category` / 分类不存在 / `children` 为空 / 有引用型子节点指向的元素不存在 / 有子节点没标角色 / `verdict:"invalid"` 却没写 `verdictNote`。未绑定路线节点不算缺项（只在校验里出 P2 提示）。
- **反查**：选中 marker / shape / water，右栏「引导关联」列出 `guidesReferencing(doc, ref)` 的结果，并可把它加入另一条引导（默认角色 `attract`）。
- 词表唯一源：`scripts/guide-types.json`（工作台 `workbench/src/shared/guides.js` 与校验器同读一份）。

**校验（`validate_layout.py`）**：
- P1：`GUIDE_LIST_BAD`、`GUIDE_CATEGORIES_BAD`、`GUIDE_CATEGORY_BAD`、`GUIDE_CATEGORY_DUP`、`GUIDE_BAD`、`GUIDE_ID_BAD`、`GUIDE_ID_DUP`、`GUIDE_NAME_MISSING`、`GUIDE_CATEGORY_MISSING`、`GUIDE_CATEGORY_UNKNOWN`、`GUIDE_POS_BAD`、`GUIDE_VERDICT_BAD`、`GUIDE_VERDICT_NOTE_BAD`、`GUIDE_VERDICT_NOTE_MISSING`、`GUIDE_DEV_STATUS_BAD`、`GUIDE_DEV_NOTE_BAD`、`GUIDE_ROUTE_BAD`、`GUIDE_ROUTE_UNKNOWN`、`GUIDE_CHILDREN_BAD`、`GUIDE_CHILDREN_EMPTY`、`GUIDE_CHILD_BAD`、`GUIDE_CHILD_POS_BAD`、`GUIDE_CHILD_ROLE_BAD`、`GUIDE_CHILD_TEXT_BAD`、`GUIDE_CHILD_REF_BAD`、`GUIDE_CHILD_REF_TYPE_BAD`、`GUIDE_CHILD_REF_MISSING`、`GUIDE_CHILD_DUP`。
- P2（只提示）：`GUIDE_ROUTE_UNBOUND`（引导没挂路线节点）。

### 3.19 阶段查看 `stageCheck`（工作台自用 · 2026-12-20）

**是什么**：开发项检查「阶段查看」子页的关卡级状态（2026-12-23 起四个并列页签：阶段查看 / 原型需求 / 内容投放 / 引导清单）。清单模板的唯一来源是 `scripts/stage-checklist.json`（工作台 `shared/stagecheck.js` 读；按 16 号目标流程，逐阶段列必答／必交项；12 号逐区投放按区展开，id 形如 `place@A1`）。

| 字段 | 类型 | 说明 |
|---|---|---|
| `stageCheck` | object | 可选顶层；缺省 = 全部未开始，旧关卡不迁移 |
| `stageCheck.items` | object | `{ [清单条目 id]: 记录 }` |
| `记录.status` | string | `not_started` / `in_progress` / `todo`（待补）/ `done` / `na`（不适用·豁免）；缺省 `not_started` |
| `记录.note` | string | 备注。`todo` / `na` 必须写原因（工作台提示，不拦保存）；复用写「沿用自 XX」 |
| `记录.recheck` | boolean | 回改后自动退回「进行中 · 需重核」的标记；你重新点状态后清掉 |
| `记录.at` | string | ISO 时间（最后手动改动） |

**工程级状态**：阶段 1 环境、阶段 4 标尺（scope=project）不写 `level.json`，写 `<工程>/BuildWhiteboxTool/阶段查看.json`（同 `{ items: {...} }` 形状 + `schema: level-whitebox/stage-check/1`）。

**自动项**：工作台只从硬证据自动亮——报告 / 文件 / 数据（`ruler_spec.py` 规格、`标尺_校验报告.json` 的 ok、白盒／冒烟／几何报告 `status=passed`、流程图 / 概括图 / 区域图文件、版本快照、`meta.approvedAt` 等）；`unverified` / 未执行不算通过；证据消失自动退回。`design.md` 里的关键词只给「疑似已写，请你确认」灰字提示，绝不自动写成完成。

**回改**：开发项检查 → 内容投放可加 / 删怪物投放（encounter），改现有怪物的档位 / 名字（投放点不计数）；角色能力 / 基础机关 / 玩法机关的原型需求在「原型需求」一页（可加删）。改完由工作台把受影响且已点亮的阶段查看条目退回 `in_progress` + `recheck: true`。手改设计正文仍走「内容设计」页或阶段查看的「去这一步的页面 →」。

**校验（`validate_layout.py`，全部 P1）**：`STAGE_CHECK_BAD`（外形：stageCheck / items 不是对象、status 不在五档、note 不是字符串、recheck 不是布尔）。清单 id 与状态语义不在校验器里重复。

### 3.20 构建包 `<编号>_构建包.json`（派生，进引擎前导出）

**不手改**：由 `scripts/build_package.py` 从 `level.json` 生成；UE 与 Unity 读**同一份**，报告里记同一个哈希，出问题能对上。

| 字段 | 说明 |
|---|---|
| `schema` | 固定 `level-whitebox-build/1` |
| `sourceVersion` / `sourceSha256` | 来自 `level.json` 的 `meta.version` 与文件哈希 |
| `units` / `handedness` / `axes` | `m` / `left` / `{forward:X, right:Y, up:Z}`（设计口径，转换在适配器里做） |
| `metrics` | 米制 3C 数值（胶囊、走速、台阶、坡度…） |
| `legend` | `kind → #rrggbb`（浮点色已归一成半字节进位，与前端 `Math.round` 同口径） |
| `primitives[]` | `{id, kind, areaId, aabb, center, size, rot, color, walkable, label, tag}`，按 `(areaId, kind, id)` 排序；带三角网格的构件另带 `mesh` / `plan`，**山体条目（3c）另带 `collision`（碰撞代理网格）与 `mountain`（`landform` / `height` / `seed` / `finalized` / `rocks` / `canyonGap` / `cuts` / `baseZ` / `top` / `paramsHash` / `stats`；`problems` 不进包）** |
| `placeholders[]` | 内容占位（按注册表 class：enemy / mechanism / scene / npc / quest / cutscene / camera / audio）：`{id, class, kind, areaId, pos, size, center, shape, color, collide, tag, label}` + 语义字段（`ref` / `tier` / `role` / `ctype` / `stage` / `count`），按 `(areaId, class, id)` 排序 |
| `lights[]` | 照明设施（TASK-059）：`{id, type, style, model, pos, rot, mount, mountHeightM, blocks, light:{intensityCd, color, rangeM}, host}`（壁灯才有 `host`），按 `id` 排序；老关卡为 `[]`，**空数组不进 `packageHash`** |
| ~~`mountains[]`~~ | **已退役（3c）**：不再写 `payload.mountains` / `stats.mountains`；山体几何改走 `primitives[]` 里 `kind == "mountain"` 的条目（带 `mesh` + `collision` + `plan` + `mountain` 元数据）。老关卡（无山）包字节与 `packageHash` 逐字不变 |
| `waterBodies[]` | 地形水域标记（TASK-064）：输入文档顶层 `waterBodies[]` **原样深拷贝**（元素按 `id` 排序），仅当输入 `waterBodies` 是非空数组时出现；**非空才进 `packageHash` 与 `stats.waterBodies`**。引擎侧只用于取 `level`（池 / 海）/ `width`（河 / 渠）/ 原始 `path` 等标记参数，画哪几条水以 `waterGeometry` 的键集合为准 |
| `waterGeometry` | 地形水域几何（TASK-064）：`terrain_rules.generate` 返回的 **dict 原样深拷贝**（键 = `waterBodyId`，按字典序插入；值只有 `kind` + `polygons`（池 / 海）或 `kind` + `paths`（河 / 渠），**不补** `id` / `waterBodyId` / `level` / `width`），仅当 `waterBodies` 非空且生成出几何时出现；**非空才进 `packageHash` 与 `stats.waterGeometry`（= dict 键数）**；非法水域被规则跳过时没有该键 |
| `waterfalls[]` | 地形瀑布（TASK-064）：`terrain_rules.generate` 返回的 list **原样深拷贝**（`{waterBodyId, atPoint, drop, width, point}`，`atPoint` 指向原始 `waterBodies[].path` 下标），按 `waterBodyId` 再 `atPoint` 排序；非空才出现、**非空才进 `packageHash` 与 `stats.waterfalls`** |
| `sunlight` | 整关自然光（2026-12-27，§3.22）：`{mode, preset, verified, params?}`（`params` 只在 `preset: "custom"` 且至少一个合法字段时出现）；非空才出现、**非空才进 `packageHash` 与 `stats.sunlight`（= 1）**；缺省 / 空对象不进包、老关卡 `packageHash` 逐字不变 |
| `stats` / `packageHash` | 计数、按类型统计（`byKind` / `byClass`）；哈希覆盖 `primitives` / `placeholders` / `encounters` / `triggerZones`，`ceilings` / `lights` / `waterBodies` / `waterGeometry` / `waterfalls` / `sunlight` **非空才纳入哈希**（空数组 / 缺省不进，老关卡 `packageHash` 逐字不变）；山体（3c 起）随 `primitives` 进哈希 |

**`placeholders[]` 怎么派生**（`build_package.placeholders`，与工作台 `model.js` 同一张表；类表唯一源 = `scripts/content-classes.json`，跨语言测试锁死）：

| `class` | 来源 `marker.kind` | 体块（`shape` + 尺寸 m） | 颜色（`color`） |
|---|---|---|
| `enemy` | `encounter` | 圆柱；六档尺寸 `weak 0.8×0.8×1.6` / `normal 1×1×1.8` / `strong 1.2×1.2×2` / `elite 1.4×1.4×2.2` / `boss 2.4×2.4×3.2` / `core_boss 3.2×3.2×4` | 六档：核心 Boss `#d32f2f` / Boss `#e2562b` / 精英 `#ef7a1a` / 强敌 `#f2c026` / 普通 `#9aa7b8` / 弱敌 `#5b6b85`（缺 `tier` 用类色 `#ff5d5d`） |
| `mechanism` | `challenge` | 方盒 `1.4×1.4×1.8` | 青 `#59c2d9` |
| `scene` | `collect` | 圆锥 `1.2×1.2×1.6` | 收集四档 灰蓝 `#8fa6bd` / 蓝 `#3f8fe0` / 金 `#e8c14c` / 绿 `#3ddc84`（缺 `tier` 用类色 `#59c2d9`） |
| `npc` | `npc` | 圆柱 `0.6×0.6×1.8` | 绿 `#4fd1a5` |
| `quest` | `quest` | 圆柱 `0.5×0.5×0.5` | 橙 `#f0a63c` |
| `cutscene` | `cutscene` | 圆锥 `2×2×2` | 紫 `#a77bff` |
| `camera` | `camera` | 圆锥 `2×2×1.6` | 薄荷绿 `#59e0a0` |
| `audio` | `audio` | 圆柱 `1×1×1.2` | 黄 `#e8e05a` |

- **`pos` 是脚底**（marker 的 `pos`），`center = pos.z + size[2]/2`；生成器按 `center` 摆体块。
- `spawn` / `checkpoint` / `respawn` / `label` / `interact` / `light` 注册表登记为 `class: "none"`，不进 `placeholders[]`；已移除的 `viewpoint` / `occluder` / `landmark` / `mechanism` / `device` 等也不生成占位。
- 未注册的 `kind` 走兜底类 `other`：方盒 `1×1×1`、灰 `#8b98a8`，`label` 保留 `kind` 原文（`{area}_PH_{kind}_{id}`）；报告里单列「未注册类」，payload 不加字段。
- 占位**不是几何**：引擎侧碰撞按注册表 `collide`（真值源 `scripts/content-classes.json`）决定**保存态**——`enemy` 开（有体积、能挡路），`mechanism` / `scene` / `npc` / `quest` / `cutscene` / `camera` / `audio` / 未注册兜底 `other` 关；编辑器里各类占位都会挡路（Blockout 蓝图构造时开碰撞，重开关卡会被翻回开），摆放占位时别堵通道；`validate_ue.py` 的向下探测跳过占位 actor（TASK-045 §6.3）。label 走 `{area}_PH_{class}_{id}`、文件夹 `WB/{area}/PH/{class}`，不新增 tag（沿用 `config.tag`）。

规则：

- **确定性**：同输入同字节；哈希用来核对"建的是不是这份数据"。
- **优先读包**：`gen_ue_blockout.py` 有包读包（`config.buildPackage` 或同目录 `<编号>_构建包.json`），没有才回退 `level.json`；`_白盒报告` 里记 `source` 与 `packageHash`。**默认包落后时不硬用**：包里的 `sourceVersion` 与 `level.json` 的 `meta.version` 不一致（工作台保存过但没重出包）→ 改读 `level.json` 并在报告警告里写明，免得旧几何（如刚隐藏的墙）被原样建回 UE；显式指定的包（`config.buildPackage` / `LW_BUILD_PACKAGE`）照读，不判新旧。
- 构建包不参与 `validate_layout.py`，也**不写回** `level.json`（派生文件）。

### 3.21 机关（`prototypes` 扩展 · 2026-12-20 机关流程定稿）

细则见 `references/mechanism-flow.md`。只针对 `kind` 为 `basic` / `gameplay` 的条目；`ability` 保持原样（另一条线）。

#### 3.21.1 机关设计卡（`prototypes.needs[]`，一张卡 = 本关一种机关用法）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` / `kind` / `name` / `copyId` / `note` | 原样 | `kind` 只能是 `basic` / `gameplay`；`copyId` 由「加入」绑上（本工程副本） |
| `design.areaId` | string | 用在哪一区（区域 id） |
| `design.purpose` | string | 给玩家起什么作用（为什么非得有它） |
| `design.discover` / `trigger` / `feedback` | string | 玩家怎么发现 / 怎么操作或触发 / 得到什么反馈 |
| `design.failure` | string | 失败或不操作会怎样、怎么重来；不适用写「不适用」+ 理由 |
| `design.depends[]` | array | `{kind: "ability"|"key"|"mechanism", ref, note}`；没有写 `[]` / 「无」 |
| `design.acceptance` | string | 关卡里可直接观察的验收标准 |
| `designApprovedAt` | string | 你拍板设计卡的时间（ISO）；首次随阶段 5 锁稿，之后按回改单独拍板 |
| `paramSpecs[]`（读原型） | array | 可调参数表：`{key,name,unit,default,min,max,note}`，来自原型 `copy.local.paramSpecs` |
| `states[]` + `defaultState`（读原型） | array/string | 可选初始状态 `{value,label}` 与默认；来自原型 |

7 项必填（见 `mechanism-flow.md` §2）：第 1 项 = `name` + `kind`；第 2–5、7 项在 `design`；第 6 项读原型 `paramSpecs`。缺项 / 空串由 `check-level` 以 `MECHANISM_DESIGN_INCOMPLETE` 报出（P1，软提示，不拦保存；`validate_layout.py` 不重复报）。

#### 3.21.2 机关落点（`prototypes.placements[]`）

| 字段 | 类型 | 说明 |
|---|---|---|
| 原字段 | — | `id` / `copyId` / `needId` / `partId` / `pos` / `yaw` / `note` 原样 |
| `initialState` | string | **必选**，从该副本 `local.states[].value` 里选一个；和 `params` 分开记（如电梯：`top` / `bottom`） |
| `params` | object | `{参数 key: 值}`，每个 key 必须在副本 `local.paramSpecs[]` 里；值在 `min`–`max` 内；逐处可不同；**在逐区投放里填，不在画布上调** |
| `controls` | string[] | 本处**控制**哪些落点 id（从控制者指向被控者；两端都得是机关落点；不写能力／钥匙依赖） |
| `tested` / `testedAt` / `testNote` | bool / string / string | 「你实测通过」只有用户能置真；自动检查不写 |

落点状态（由工作台按数据 + 最新 `<编号>_机关核对报告.json` 推导）：**已落位**（有合法落点）→ **已进关卡**（最新报告该 `id` 的 `ok=true`）→ **你实测通过**（`tested=true`）。卡上汇总（如「3 处已摆、2 处实测通过」）。没有 `tested` 或报告缺失就停在原状态，不自动算过。

**校验（`prototype_library.py check-level`）**：`MECHANISM_DESIGN_INCOMPLETE`（设计卡 7 项缺项）、`MECHANISM_NO_PROTOTYPE`（还没绑 `copyId` 时不算错，只在有摆放时要求）、`MECHANISM_INITIAL_STATE_MISSING` / `MECHANISM_INITIAL_STATE_UNKNOWN`、`MECHANISM_PARAM_UNKNOWN` / `MECHANISM_PARAM_RANGE`、`MECHANISM_CONTROL_UNKNOWN` / `MECHANISM_CONTROL_SELF`、`MECHANISM_PLACEMENT_NEED_MISSING`（摆放必须挂到一张 `basic` / `gameplay` 设计卡）。旧关卡没有机关字段 → 不报。

#### 3.21.3 原型母版新增字段（`prototype_library.py`）

| 字段 | 说明 |
|---|---|
| `actorClass` | 真实关卡里生成用的引擎类路径（会跑的本体的登记名）；入册前要有 |
| `states` | `[{value,label}]` 可选初始状态；`defaultState` 默认值 |
| `paramSpecs` | `[{key,name,unit,default,min,max,note}]` 可调参数表（空 = 不可调） |

这三个字段随「领到本工程」进 `copy.local`（`core_fields` 一并带）。`params` 旧字段（name/value 文本表）仍保留，但机关落点的 `params` 以 `paramSpecs` 为准。`actorClass` 缺失报 `MECHANISM_ACTOR_CLASS_MISSING`（`check-level`，P1）。

#### 3.21.4 构建包 `mechanisms[]`

由 `build_package.py` 从 `level.json` + 工程副本生成：

`{id, needId, copyId, name, actorClass, partId, pos, yaw, initialState, params, controls, needKind}`

只在有机关落点时出现；空数组不进 `packageHash`（老关卡 `packageHash` 不变）。`gen_ue_mechanisms.py --mode static|active` 读它。自动核对报告 `<编号>_机关核对报告.json` 形态：`{schema, levelId, at, status: "passed"|"failed", count, ok, placements: [{id, ok, issues: [...]}]}`；`stagecheck.js` 的 `mechanism_check` 自动项只认这份报告 `status="passed"`。

### 3.22 整关自然光（`sunlight`，可选顶层 · 2026-12-27）

口径细则（设计 → 布置 → 验收、参数归属与「未验证」判定、标尺关验收矩阵、失败与恢复）见 `references/自然光流程.md`。**不做逐区、不涉及窗与开口**；不动 `light` 照明设施标记的任何字段；不新增阶段编号。

**是什么**：整关一套自然光参数（太阳方位 / 高度、时段、天光强度与色温、曝光偏置、整关级环境光下限、天光下半球底色倍数、太阳方向光强度、太阳方向光颜色）。缺省**不写这个键** = `mode: "uniform"`（现行均匀受光，行为一字不变）。双模式：`uniform` / `natural`（真实太阳方位与阴影）。硬要求：白天 / 夜晚、室内 / 室外，阴影处都不得死黑；手段 = 四件套：天光不遮蔽 + 整关级环境光下限（`ambientFloor`）+ 曝光偏置（`exposureBias`）+ 天光下半球底色（`floorLight`）。

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `sunlight` | object | 否 | 整关自然光参数；缺省不写这个键（老关卡照常、不迁移）；`null` / 空对象 `{}` 等同不写这个键（不报错、不进构建包 / 哈希） |
| `mode` | string | 否 | `uniform`（缺省，= 现行均匀受光，行为一字不变）/ `natural`（真实太阳方位与阴影）；缺省 / 坏值按默认 `uniform` |
| `preset` | string | 否 | `day`（缺省，白天）/ `night`（夜晚）/ `custom`（本关覆盖）；`day` / `night` = 继承工程级已验证参数（`verified: true`）；`custom` = 本关覆盖，**自动视为「未验证」**，必须回标尺关重验；缺省 / 坏值按默认 `day` |
| `sunAzimuthDeg` | number | 仅 `preset: "custom"` | 太阳方位角（度）：0–360；0 = +X、逆时针为正（与 `facing` / UE yaw 同号） |
| `sunElevationDeg` | number | 仅 `preset: "custom"` | 太阳高度角（度）：0–90；0 = 地平线、90 = 头顶 |
| `skyIntensity` | number | 仅 `preset: "custom"` | 天光强度：≥ 0 的有限数，不设上限（不设性能 / 灯数上限） |
| `skyColor` | array | 仅 `preset: "custom"` | 天光颜色 `[r,g,b]`：三项 0–255 的数字（与 `lcolor` 同口径，构建包四舍五入取整） |
| `exposureBias` | number | 仅 `preset: "custom"` | 曝光偏置（EV）：-10–10 的有限数 |
| `ambientFloor` | number | 仅 `preset: "custom"` | 整关级环境光下限（相对值 0–1；防死黑，全关统一、不逐区） |
| `floorLight` | number | 否（仅 `preset: "custom"` 可写） | 天光下半球底色倍数：≥ 0 的有限数，不设上限；仅 `custom` **可选**（不进六字段必填集合），缺省 0 = 现行行为（天光下半球纯黑）；`day` / `night` 写了也不生效（P2 `SUNLIGHT_PARAM_IGNORED`） |
| `sunIntensity` | number | 否（仅 `preset: "custom"` 可写） | 太阳方向光强度：≥ 0 的有限数，不设上限；仅 `custom` **可选**（不进六字段必填集合），缺省**不写这个键** = 保持引擎默认（不补默认值）；仅 `natural` 生效；`day` / `night` 写了也不生效（P2 `SUNLIGHT_PARAM_IGNORED`） |
| `sunColor` | array | 否（仅 `preset: "custom"` 可写） | 太阳方向光颜色 `[r,g,b]`：三项 0–255 的数字（与 `skyColor` 同款，构建包四舍五入取整）；仅 `custom` **可选**（不进六字段必填集合），缺省**不写这个键** = 不写方向光 `light_color`、保持引擎默认白（不补默认值）；仅 `natural` 生效；`day` / `night` 写了也不生效（P2 `SUNLIGHT_PARAM_IGNORED`） |

**环境光下限落点（2026-12-27 用户拍板）**：环境光下限 `ambientFloor` 与天光强度 `skyIntensity` **同单位比较**，引擎里写进天光强度的是 `max(skyIntensity, ambientFloor)` —— 也就是**只在 `skyIntensity` 低于 `ambientFloor` 时托底**；`skyIntensity` 本来就更高时下限不起作用。

**固定曝光（2026-12-27 用户拍板）**：自然光模式下关掉引擎自动曝光，画面亮度只由参数决定，不随视角 / 场景自适应——`exposureBias` 叠在固定曝光基准（UE 后处理 AEM_Manual、不用物理相机曝光）上；回读要报告曝光方式，指定预设时不是固定曝光出 P1。`uniform` / 缺省分支一字不变。

**天光下半球底色落点（`floorLight`，2026-12-27 用户拍板）**：`natural` 模式下把天光组件（SkyLight）的下半球从纯黑改成「天光颜色的线性值 × `floorLight`」这个纯色——`lower_hemisphere_is_black = True`（保持下半球用纯色）+ `lower_hemisphere_color = LinearColor(r, g, b, a=1)`，每个通道 = `srgb_to_linear(skyColor[i] / 255) × floorLight`（sRGB→线性用 IEC 61966-2-1 分段：`c ≤ 0.04045 → c / 12.92`，否则 `((c + 0.055) / 1.055) ** 2.4`；**不得把 sRGB 值直接当线性值**）。让朝下的面（天花板、屋檐底、门洞顶）不再死黑；缺省 `floorLight = 0` → 底色 `[0,0,0]`（= 现行行为：下半球纯黑）。只作用于 `natural`；`uniform` / 缺省分支不写这两个属性，行为一字不变。不加灯、不逐区、不动 `light` 标记。

**太阳方向光强度落点（`sunIntensity`，2026-12-27 用户拍板）**：`natural` 模式下把太阳方向光组件的 `intensity` 写成该值（唯一落点 = 方向光组件 `intensity`）。**可选**：缺省**不写这个键** = 不写方向光的 `intensity`、保持引擎默认（标尺关缺省不写方向光 intensity；背景光缺省继续写它现在的硬编码值），**不给缺省补默认值**。`day` / `night` 的取值写在工程级 `自然光.json` 对应一套（`day` 不写 = 保持引擎默认）；`custom` 可在关卡 `params` 里写。回读比对**仅在参数里存在 `sunIntensity` 时**才比对方向光强度，缺省不比对、不报错。仅作用于 `natural`；`uniform` / 缺省分支一字不变。

**太阳方向光颜色落点（`sunColor`，2026-12-30 用户拍板）**：`natural` 模式下把太阳方向光组件的 `light_color` 写成该值（唯一落点 = 方向光组件 `light_color`，sRGB `unreal.Color(r, g, b, a=255)`）。**可选**：缺省**不写这个键** = 不写方向光的 `light_color`、保持引擎默认白，**不给缺省补默认值**。形态与校验 / 归一规则与 `skyColor` 同款：3 个 0–255 的有限数（非整数四舍五入成整数）。`day` / `night` 的取值写在工程级 `自然光.json` 对应一套（`day` 不写 = 保持引擎默认白）；`custom` 可在关卡 `params` 里写。回读比对**仅在参数里存在 `sunColor` 时**才比对方向光颜色（逐通道整数相等），缺省不比对、不报错。仅作用于 `natural`；`uniform` / 缺省分支一字不变。

**缺省与坏值语义**：

- `mode` 缺省 / 坏值 → `uniform`；`preset` 缺省 / 坏值 → `day`（坏值校验报 P1，构建包与渲染按默认处理）。
- `preset` 为 `day` / `night` 时，**六个显式字段 + 可选 `floorLight` / `sunIntensity` / `sunColor` 不写**；若写了，按现有「坏值忽略用默认」的惯例处理 = **不生效、不写进构建包 `params`**（校验只出 P2 `SUNLIGHT_PARAM_IGNORED`，不判红）；本关要覆盖参数必须写 `preset: "custom"`。
- `preset: "custom"` 时六个显式字段必填：缺字段 → P1 `SUNLIGHT_PARAM_MISSING`；类型 / 越界 → P1 `SUNLIGHT_PARAM_BAD`。`floorLight` / `sunIntensity` 可选、不进必填集合（缺了不报 `SUNLIGHT_PARAM_MISSING`，不写该项），写了就必须是 ≥ 0 的有限数（类型错 / 越界 → P1 `SUNLIGHT_PARAM_BAD`）；`sunColor` 同样可选、不进必填集合（缺了不报 `SUNLIGHT_PARAM_MISSING`，不写该项），写了就必须是 `[r,g,b]` 三项 0–255 的有限数（与 `skyColor` 同款，不合法 → P1 `SUNLIGHT_PARAM_BAD`）。构建包逐个取**合法值**写入 `params`（缺失 / 越界的键不写），所以坏数据的 `params` 可能不完整；引擎侧拿不到完整六个必填参数时不得启用自然光。
- `sunlight` 下不认识的字段：P2 `SUNLIGHT_UNKNOWN_FIELD`（忽略，不参与构建包）。

**「未验证」判定与留痕**：不另存字段——`preset: "custom"` 即自动视为「未验证」；`day` / `night` 继承工程级已验证参数（`verified: true`）。覆盖后回标尺关重验，通过才把记录写进 `自然光.json` 的 `custom[]`；判定与留痕细则见 `references/自然光流程.md` §6。

**工程级已验证参数** `<工程>/BuildWhiteboxTool/标尺/自然光.json`（标尺流程的生成 / 回读 / 验收取样都读它；`acceptance` 验收通过后写入）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `schema` | string | 固定 `level-whitebox/sunlight/1` |
| `updatedAt` | string | ISO 8601 本地时间 |
| `day` / `night` | object | 两套已验证参数，字段与关卡 `custom` 六字段**同名同义**（`sunAzimuthDeg` / `sunElevationDeg` / `skyIntensity` / `skyColor` / `exposureBias` / `ambientFloor`）+ 可选 `floorLight`（天光下半球底色倍数，含义同关卡）+ 可选 `sunIntensity`（太阳方向光强度，含义同关卡；缺省不写 = 保持引擎默认）+ 可选 `sunColor`（太阳方向光颜色，含义同关卡；缺省不写 = 保持引擎默认白）；只在标尺关验收通过后写入 |
| `acceptance.threshold` | object | 死黑阈值口径：`luminance`（死黑亮度，线性 Rec.709 相对亮度）+ `maxRatio`（允许的死黑像素占比，0–1）；**数值只记在工程级 `自然光.json`，本文件与文档都不写死数值** |
| `acceptance.report` | string | 标尺关自然光验收报告路径（相对工程根，如 `BuildWhiteboxTool/标尺/自然光验收报告.md`） |
| `acceptance.date` | string | 验收通过日期 `YYYY-MM-DD` |
| `custom[]` | array | 可选：关卡覆盖的重验留痕 `{levelId, params, acceptance:{threshold, report, date}}`；只有重验通过才写；参数逐值相同且记录在案才算已验证 |

**校验（`validate_layout.py`）**：P1 `SUNLIGHT_BAD`（`sunlight` 不是对象）/ `SUNLIGHT_MODE_UNKNOWN` / `SUNLIGHT_PRESET_UNKNOWN` / `SUNLIGHT_PARAM_MISSING` / `SUNLIGHT_PARAM_BAD`（含 `floorLight` / `sunIntensity` 类型错 / 越界、`sunColor` 不是三项 0–255 的有限数）；P2 `SUNLIGHT_PARAM_IGNORED`（`day` / `night` 时写了六字段或 `floorLight` / `sunIntensity` / `sunColor`，已忽略）/ `SUNLIGHT_UNKNOWN_FIELD`（未知字段，已忽略）。老关卡缺省不写 `sunlight` → 不产生任何 `SUNLIGHT_*`。

**构建包 `sunlight`**（顶层对象，非空才进包 / 哈希）：

| 字段 | 说明 |
|---|---|
| `mode` / `preset` | 已补缺省：`uniform` / `day` |
| `verified` | `preset != "custom"`；`custom` 恒为 `false`（未验证） |
| `params` | 仅 `preset: "custom"` 且有合法字段时出现：`{sunAzimuthDeg, sunElevationDeg, skyIntensity, skyColor, exposureBias, ambientFloor}` 六个必填的合法项 + 可选 `floorLight` / `sunIntensity` / `sunColor`（合法才写，不写就不出现；数值按 3 位小数、`skyColor` / `sunColor` 取整）；`day` / `night` 时字段一律忽略、不出现 |

`sunlight` 非空才进 `packageHash` 与 `stats.sunlight`（= 1）；缺省 / 空对象不进包、不改 `packageHash`（老关卡哈希逐字不变）。

### 3.23 目标设计（`goalDesign`，可选顶层 · 2026-12-30 用户定稿）

**是什么**：体验层的策划视图（只在工作台「白盒 + 左栏体验页签」显示），**不进构建包 / UE / 计划图，也不改内容标记 / 地形 / 流程**。长期目标 1 句；中期目标多条，每条一段可换行文字 + 地图外的一个手工点；短期目标 = 既有引导项（`guides[]`），不另建短期文字。

**顶层**：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `goalDesign` | object | 否 | 缺省 = 空草稿（长期空、没有中期、3D 显示高度默认 20 米）；老关卡不迁移、不产生告警 |
| `longTerm` | string | 否 | 长期目标：整关 1 句（单行；空 = 留空草稿）。显示在白盒视口左上角，单击可改 |
| `midHeight` | number | 否 | 3D 显示高度门槛（米，≥ 0 的有限数）；缺省 / 坏值按默认 `20`。按「3D 镜头离本关地面零点（设计 z = 0）的高度」算；低于门槛时 3D 里所有中期点与连线隐藏（选中的那条也不破例） |
| `midGoals` | array | 否 | 中期目标清单（按队列顺序）；缺省 = 没有 |

**`midGoals[]` 每条**：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | `MG1`… 中期目标编号（唯一）；用户看到的序号按队列顺序从 `01` 起（「中期目标 01」） |
| `text` | string | 否 | 一段可换行文字（体验描述）；空 = 待补 |
| `pos` | [x, y, z] | 否 | 地图外的点（x / y 平面 + 贴本关地面的 z = 0）；空 = 待补。**必须在整关可玩区域合起来的最外矩形之外**：最外矩形 = 所有 `areas[].aabb` 的 x / y 并包（没有区域时退到 `birdseye.shapes[].aabb`）；落在矩形内 → P1 `GOAL_MID_POS_INSIDE` |

**短期目标 = 既有引导项**：`guides[].midGoalId` 指向 `midGoals[].id`；一个引导项同时只能属于一条中期目标；挂到另一条 = 直接改挂（界面提示「已从 XX 移到 YY」）。挂上 / 解绑 / 改挂都把该引导项 `verdict` 退回 `pending`；引导项原来挂路线节点的 `nodeId` 不动，两者互不影响。中期目标的文字用引导项已有的 `intent`（一句意图），不另建短期文字；设计文档不写短期目标。

**交互口径（工作台）**：

- 目标层只在「白盒 + 左栏体验页签」显示；切到场景 / 内容页签或别的页面就隐藏，切回来恢复。
- 左栏「目标设计」在「路线节点」上面：＋ 中期目标、3D 显示高度、各条中期目标（带待补小圆点）；点条目 = 选中并跳到它的点。
- 左上角：长期目标单击可改（回车或点别处保存、Esc 放弃）；下面只列中期目标文字——**未选中只占 1 行（超出省略），选中才展开全文**；点文字 = 选中并把视野移到它的点（2D 居中；3D 居中且保证镜头升到门槛以上）；✎ / 双击改字（可换行）；行尾 ⋮⋮ 拖动调整顺序。
- ＋ 中期目标 → 在 2D / 3D 地图外点一下（位置不合法不让落，屏幕正中提示）→ 自动选中并进入文字编辑；点只能拖动挪位置，拖进地图范围松手弹回原位并提示；没有「重新选位置」按钮。
- 2D 里中期点常显、可选中、可拖动；3D 里只在镜头高度 ≥ `midHeight` 时显示，悬停或选中才冒出这条中期的文字。
- 选中一条中期目标：2D / 3D 画出它到名下每个引导项的连线（3D 受门槛限制）；右栏属性卡列出名下引导项（名称 + 一句意图）、可解除关联、可删除中期目标；文字只读（去左上角改）；没有「重新选位置」。删除中期目标时名下引导项保留、只解除关联并退回「待检查」。
- 选中中期目标时按 <kbd>R</kbd>（2D / 3D 都行；3D 里 R 优先用于关联，不用于旋转）→ 进入「选引导项」状态 → 点一个引导项立刻完成并退出；Esc / 右键 / 点空白退出。一次只挂一个。
- 草稿允许留空（长期空、没有中期、缺文字 / 缺位置 / 没挂引导项都不拦保存、不报 P1）；待补项在左栏条目小圆点 + 阶段 13 阶段查看（`s13-goals`）列出；阶段查看自动项 `goals` 只在整套齐全（长期 1 句 + 至少 1 条中期 + 每条有文字、地图外位置、至少 1 个引导项）时算「已完成」。
- 「开发项检查 → 引导清单」每条引导项多显示「所属中期目标」（没有写「未归属」）。

**校验（`validate_layout.py`，P1）**：`GOAL_DESIGN_BAD` / `GOAL_LONG_BAD` / `GOAL_HEIGHT_BAD` / `GOAL_MIDS_BAD` / `GOAL_MID_BAD` / `GOAL_MID_ID_BAD` / `GOAL_MID_ID_DUP` / `GOAL_MID_TEXT_BAD` / `GOAL_MID_POS_BAD` / `GOAL_MID_POS_INSIDE` / `GUIDE_MID_GOAL_BAD` / `GUIDE_MID_GOAL_UNKNOWN`。缺 `id`、缺 `text`、缺 `pos`、没挂引导项不报错（草稿待补）。

## 4. 枚举汇总

- `area.kind` / `node.type`：`teaching` `explore` `combat` `narrative` `transition` `climax` `rest` `secret`
- `flow.nodes[].role`：`start` `junction` `end`（缺省 = 节拍节点）
- `flow.nodes[].access.kind`：`key` `lock`（`key` 需 `id`；`lock` 需 `requires[]`）
- `flow.nodes[].optional`：boolean，缺省 `false`（可选节点；豁免 `BAD_DURATION` / `DEAD_END` / `MULTI_ROOT`）
- `flow.nodes[].reentrant`：boolean，缺省 `false`（可重入；只做数据与校验）
- `flow.nodes[].bubbleId`：可选 string（气泡图映射的泡 id；不写 = 自己的同名外泡）
- `flow.edges[].route`：`main` `secondary` `special` `undetermined`（新访谈流程只用前三者，每条路径都定等级；`undetermined` 只给旧数据兼容）
- `flow.edges[].direction`：`one-way` `two-way`
- `flow.layout`：`order`（新关卡默认）`spatial` `layered` `radial` `sections`（后四个只对旧关卡有效）
- `bubble.nodes[].flowId`：可选 string（对应 `flow.nodes[].id`，由流程节点自动建出的同名外泡才写）
- `bubble.edges[].direction`：`one-way` `two-way`
- `edge.kind`（已废弃）：`main` `branch` `optional` `return`
- `shape.kind`：`floor` `wall` `ramp` `stair` `platform` `bridge` `doorway` `window` `railing` `prop` `door` `cylinder` `cone` `cube` `porch` `ledge` `mountain`
- `birdseye.tools[].type`（21）：`room` `corridor` `polyroom` `platform` `polyplatform` `wall` `railing` `door` `mechdoor` `cylinder` `ledge` `bridge` `brokenbridge` `porch` `window` `cone` `cube` `stair` `deck` `cut` `mountain`
- 山体工具（3c 重做；仍登记在 `TOOL_TYPES`）：`type: "mountain"`；`landform`：`peak` `ridge` `mesa` `cliff` `canyon`；字段 `id` / `areaId` / `polygon` / `z` / `height` / `canyonGap` / `rocks` / `seed` / `seeds` / `finalized`（旧 `slope` / `source` 已退役）
- `waterBodies[].kind`：`river` `canal` `pool` `sea`
- `birdseye.tools[].host.side`：房间 `n` `e` `s` `w`；通道 `left` `right`（斜接后不再有 `corner`）；装饰墙 `main`；自定义房间 `in`（`seg` = 轮廓边序号）
- `marker.kind`：`spawn` `checkpoint` `respawn` `encounter` `collect` `label` `challenge` `npc` `quest` `cutscene` `camera` `audio` `interact` `light` `concept`（现行 15 种；旧枚举已废止）
- `marker.facing`（`spawn` / `checkpoint` / `respawn` / `encounter`）：number（朝向，度，0 = +X、逆时针为正）
- `marker.ctype`（challenge）：`platforming` `puzzle` `chase` `timing` `combo`
- `marker.stage`（challenge）：`intro` `practice` `variant` `verify`
- `marker.precursor`（`challenge` 非 `intro` 必填）：非空字符串；旧 `mechanism` 的 `requires` / `fallback` 已停用（2026-12-17）
- `marker.tier`（encounter）：`core_boss` `boss` `elite` `strong` `normal` `weak`（陷阱怪同样必填；`tier:"trigger_summon"` 为触发召唤点，不参与设计关联）
- `marker.tier`（collect）：`misc` `important` `core` `key`
- `marker.role`（encounter）：`patrol` `guard` `ambush` `reinforcement` `lure` `trap`
- `marker.attackType`（encounter）：`ranged` `melee` `summon`（可选；空 = 不限）
- `marker.duties`（encounter）：`guide` `show` `escort` `drive` `ability_lock` `teach`（可选，**多选数组**；空 = 继承设计的 `duties`；`dutyType` 单值已废弃）
- `marker.abilityLockNote`（encounter）：字符串（可空，空 = 继承设计的 `abilityLockNote`）
- `marker.patrolMode`（encounter）：`loop` `pingpong`（可选；缺省界面按 `loop`）
- `marker.collectMethod`（collect）：`pickup` `chest`（可选）
- `marker.collectType`（collect）：`common_material` `rare_material` `core_material` `weapon` `armor` `accessory`（可选）
- `marker.devStatus`（开发项检查 · 完成度）：`not_started` `waiting` `in_progress` `done`（可缺省 = 未开始）
- `marker.devNote`（开发项检查 · 进行中备注）：字符串（可空）
- `marker.group`：字符串（编组名，如 `G1`）
- `marker.path`：`[[x,y], ...]`（巡逻航点，世界米；`patrol` 必填，其它 encounter 可选作路线预览）
- `marker.trigger`：number >0（陷阱触发距离，米）
- `monsterDesigns[].tier`：`core_boss` `boss` `elite` `strong` `normal` `weak`（必填）
- `monsterDesigns[].attackType`：`ranged` `melee` `summon`（必填，单选）
- `monsterDesigns[].activePassive`：`active` `passive`（可选）
- `monsterDesigns[].bodySize`：`t0` `t1` `t2` `t3` `t4` `t5` `t6` `t7` `t8`（可选，缺省 `t1`）
- `monsterDesigns[].moveMode`：`ground` `fly` `climb` `swim`（可选，缺省 `ground`；只在设计里）
- `monsterDesigns[].duties`：`guide` `show` `escort` `drive` `ability_lock` `teach`（可选，字符串数组，多选、不重复）
- `resource.state`：`reuse` `modify` `new` `ref`
- `topology.nodeLevel`：`area` `room` `flow`
- `topology.links[].direction`：`two-way` `one-way`
- `topology.exits[].gate`：`one-way` `locked`
- `area.floors[]`：`{z: number（米）, name: string}`
- `routeNodes[].kind`：`main` `secondary` `capillary` `special`（与 `flow.edges[].route` 不同：路线多 `capillary`，**不含** `undetermined`；节点类型组合不限）
- `routeNodes[].emotion[].label`：常用五档 `放松` `好奇` `警觉` `紧张` `压迫`，允许自定义词（无 `value`；门槛按词判：同时有 `紧张` / `压迫` 之一与 `放松`）
- `routeEdges[].oneWay`：boolean，缺省 `false`（双向）；`true` = 只能 `a → b`
- `guides[].nodeId`：可选 string（挂的路线节点 id，对应 `routeNodes[].id`；缺省只出 P2 `GUIDE_ROUTE_UNBOUND`）
- `guides[].children[].ref.type`：`marker` `shape` `water`；`guides[].children[].role` 同引导角色四值（`attract` `goal` `landmark` `distract`）
- `sections[].axis`：`x` `y`
- `sunlight.mode`：`uniform` `natural`（缺省 `uniform` = 现行均匀受光）
- `sunlight.preset`：`day` `night` `custom`（缺省 `day`；`custom` = 本关覆盖，自动视为「未验证」）
- `_状态.json` 的 `areas[].state`：`planned` `built` `tested` `handTuned` `approved`

## 5. 校验规则

| 级别 | 规则 |
|---|---|
| P0 | `schema` 不匹配 |
| P0 | id 在同类集合内重复；**非空** `areaId` 引用不存在的区域（空引用豁免，见 §5.1） |
| P0 | AABB 非法（min ≥ max） |
| P0 | 边端点不存在 |
| P0 | 形状/标记跑出其所属区域 AABB（容差 0.5 m） |
| P0 | 门洞宽 `< 2×capsuleRadius + 20cm` |
| P0 | 坡道坡度 `> maxSlopeDeg`（按 AABB 与 z 高差计算） |
| P1 | 可走面之间不连通（孤岛） |
| P1 | 两层 floor/platform 在 XY 与 Z 上同时重叠（穿插） |
| P1 | 老式（无 `tool` 归属）楼梯水平投影过短（`run < 1.2×高差`）；**2026-12-17 起新 `stair` 工具的楼梯改查单级高** `STAIR_STEP_TOO_HIGH`（`stepHeight > maxStep`），不再套此条 |
| P1 | 新楼梯工具的单级高超过角色可跨台阶高度（`STAIR_STEP_TOO_HIGH`，默认 `maxStep` 45 cm） |
| P1 | 标记 Z 超出区域 Z 范围 |
| P1 | `encounter` / `collect` 标记缺少 `tier`（`CONTENT_TIER_MISSING`）；`tier` 不在该 kind 的允许枚举内（`CONTENT_TIER_UNKNOWN`）；**2026-12-31 起陷阱怪（`role:"trap"`）同样必须有 `tier`** |
| P1 | `encounter` 标记缺少 `role`（`CONTENT_ROLE_MISSING`）或 `role` 未知（`CONTENT_ROLE_UNKNOWN`） |
| P1 | `encounter` 标记缺少 `ref`（怪物名/编号）或为空（`CONTENT_MOB_NAME_MISSING`）；六档投放点的 `ref` 不在 `monsterDesigns` 里（`CONTENT_MOB_REF_UNKNOWN`）；只读字段 `tier` / `attackType` / `activePassive` / `bodySize` 与同名设计不一致（`CONTENT_MOB_DESIGN_MISMATCH`，消息列出不一致字段名，见 §3.6.3） |
| P1 | `monsterDesigns[]` 非数组 / 含非对象元素（`MONSTER_DESIGNS_BAD`）；设计记录缺 `name` / `tier` / `attackType`、`tier` 不在六档、`attackType` / `moveMode` / `activePassive` / `bodySize` 不在值域、`duties` 不是数组或含未知值或含重复、`duties` 含 `ability_lock` 但 `abilityLockNote` 为空、`image` / `modelRef` / `animRef` 不是字符串（`MONSTER_DESIGN_BAD`）；`name` trim 后重复（`MONSTER_DESIGN_DUP`） |
| P1 | 投放点 `duties` 不是数组（`CONTENT_DUTIES_BAD`）或含未知值（`CONTENT_DUTY_UNKNOWN`） |
| P1 | `group` 不是非空字符串（`CONTENT_GROUP_BAD`）；`reinforcement` 缺 `group`（`CONTENT_GROUP_MISSING`） |
| P1 | `shape.group` 存在但不是 1–64 字符的非空字符串（`SHAPE_GROUP_BAD`） |
| P1 | `birdseye.tools[]` 不是数组、工具缺 id / id 重复 / `type` 未知 / `areaId` 非空但不存在（空引用豁免）/ 各类型必填量非法 / `hiddenWalls` 键非法、重复、指向不存在的墙段或写在其它工具上（`TOOL_BAD`，见 §3.6） |
| P1 | 工具物化出的 shape 带 `tool` 但工具不存在或缺 `part`；只有 `part` 没有 `tool`（`SHAPE_TOOL_BAD`） |
| P1 | `patrol` 缺 `path`（`CONTENT_PATROL_PATH_MISSING`）；`path` 不是 ≥2 个 `[x,y]` 航点（`CONTENT_PATROL_PATH_BAD`；任意 encounter 写了 `path` 都校验格式） |
| P1 | `encounter` 的 `attackType` / `patrolMode` 非空但不在枚举内（`CONTENT_ATTACK_TYPE_UNKNOWN` / `CONTENT_PATROL_MODE_UNKNOWN`）；`collect` 的 `collectMethod` / `collectType` 非空但不在枚举内（`CONTENT_COLLECT_METHOD_UNKNOWN` / `CONTENT_COLLECT_TYPE_UNKNOWN`） |
| P1 | `devStatus` 非空但不在 `not_started` / `waiting` / `in_progress` / `done`（`DEV_CHECK_STATUS_BAD`）；`devNote` 不是字符串（`DEV_CHECK_NOTE_BAD`） |
| P1 | `trap` 的 `trigger` 不是 >0 的数字（`CONTENT_TRIGGER_BAD`） |
| P1 | `count` 不是 ≥1 的整数（`CONTENT_COUNT_BAD`） |
| P1 | 流程图总时长与 `target` 区间偏差 > 25% |
| P1 | 区域没有被任何流程节点引用 |
| P1 | 区域 `story` 不是字符串（`STORY_BAD`）；允许省略，省略时概括图不标叙事 |
| P1 | `flow.nodes[].role`、`flow.edges[].route` / `direction` 未知枚举；节拍节点（无 `role`）缺少 `seconds` 或 ≤0（`optional: true` 的节点缺省或 0 豁免，负数照报） |
| P1 | `flow.nodes[].optional` / `reentrant` 存在但不是布尔（`NODE_OPTIONAL_BAD` / `NODE_REENTRANT_BAD`） |
| P1 | 段落边界圆节点（`role` 非空）带有正 `seconds`（圆节点只做段落标记，不计时长） |
| P1 | `access` 不是对象、`kind` 未知；钥匙（`key`）缺 `id`；锁（`lock`）的 `requires` 不是字符串数组，或引用了没有任何节点提供的钥匙（`UNKNOWN_KEY`）；同一钥匙 `id` 由多个节点提供（`DUP_KEY`） |
| P2 | 连线仍写 `edge.kind`（已废弃，改用 `route` + `direction`） |
| P2 | `access` 仍写字符串 `"key"` / `"lock"`（已废弃，改用对象） |
| P2 | 锁的 `requires` 为空/缺失（`LOCK_NO_KEYS`）；钥匙没有被任何锁需要（`UNUSED_KEY`）；一把钥匙被多把锁需要（`SHARED_KEY`，配色按第一把锁） |
| P2 | 有节拍节点但没有任何段落边界圆节点（`role: start/end/junction`） |
| P2 | 非 encounter / collect 标记带 `tier`（`CONTENT_TIER_UNUSED`）或带 `count`（`CONTENT_COUNT_UNUSED`）；非 encounter 带 `role` / `group` / `path` / `trigger`（`CONTENT_ROLE_UNUSED` / `CONTENT_GROUP_UNUSED` / `CONTENT_PATROL_PATH_UNUSED` / `CONTENT_TRIGGER_UNUSED`） |
| P2 | `path` 用在非 `patrol` 的 encounter（`CONTENT_PATROL_PATH_UNUSED`；2026-12-17 起仅提示路线作预览、不阻断）、`trigger` 用在非 `trap`（`CONTENT_TRIGGER_UNUSED`）；`role:"trap"` 没写 `trigger`（`CONTENT_TRIGGER_MISSING`，建议填）。`CONTENT_TRAP_TIER_UNUSED` 已删除（陷阱怪现在必须有 `tier`） |
| P2 | `attackType` / `duties` / `patrolMode` 写在非 `encounter`（`CONTENT_ATTACK_TYPE_UNUSED` / `CONTENT_DUTIES_UNUSED` / `CONTENT_PATROL_MODE_UNUSED`）；`collectMethod` / `collectType` 写在非 `collect`（`CONTENT_COLLECT_METHOD_UNUSED` / `CONTENT_COLLECT_TYPE_UNUSED`）。`CONTENT_DUTY_TYPE_UNUSED` / `CONTENT_DUTY_TYPE_UNKNOWN` 已删除（`dutyType` 字段废弃） |
| P2 | `reinforcement` 的 `group` 没有同组 `patrol` / `guard` 锚点（`CONTENT_GROUP_ANCHOR_MISSING`） |
| P2 | 巡逻 + 驻守的数量没有超过全部定位的 50%，且怪物总量 ≥3（`CONTENT_ROLE_MIX`）：本作以巡逻、驻守为主，只提示复核 |
| P2 | 区域内容偏薄（`CONTENT_DENSITY_THIN`）：某区 `shapes` / `markers` / `encounter` 低于 `budget.contentDensity` 下限（默认见 §3.6.4）；可用 `contentDensity.off` 关闭 |
| P2 | 有战斗/高潮节拍但没有任何 `encounter` 标记（`CONTENT_ENCOUNTER_MISSING`）；有钥匙节拍但无 `collect` `tier:"key"` 标记（`KEY_COLLECT_MISSING`）；有 key 收集物但流程没有钥匙节拍（`KEY_COLLECT_UNUSED`） |
| P1 | `challenge` 缺 `ctype` / `stage` 或枚举未知（`CONTENT_CHALLENGE_TYPE_MISSING` / `..._TYPE_UNKNOWN` / `..._STAGE_MISSING` / `..._STAGE_UNKNOWN`）；非 `intro` 缺 `precursor`（`CONTENT_CHALLENGE_PRECURSOR_MISSING`）；同一 `ctype` 首次出现不是 `intro`（`CONTENT_CHALLENGE_STAGE_ORDER`） |
| P2 | `challenge` 的 `intro` 带 `precursor`（`CONTENT_CHALLENGE_PRECURSOR_UNUSED`） |
| P2 | `challenge` 带 `tier` / `count` / `role` / `group` / `path` / `trigger`（沿用 `*_UNUSED`，字段隔离） |
| P2 | BOSS 两档（`core_boss` / `boss`）标记不在 `climax` 区域（`BOSS_AREA_KIND`） |
| P2 | `core_boss` 标记多于 1 个（`BOSS_COUNT_REVIEW`）：数量由用户拍板，校验不设上限，只提示复核 |
| P2 | `role: start` 有入边、`role: end` 有出边，或 `junction` 缺入边/出边 |
| P2 | 未提供 `topology`（P04/P05/P19 只能人工走查） |
| P0 | `topology.links` / `topology.exits` 端点不存在（无区域关卡按 area 级整体跳过，见 §5.1）；`topology` 不是对象；`room` 级缺少 `nodes` |
| P0 | 有 `topology` 时，沿通行方向从起点不可达全部节点 / 关卡出口不可达 |
| P1 | `topology` 的 `nodeLevel` / `direction` / `gate` 未知；`locked` 出口缺 `unlock`；`via` 引用不存在的形状/标记 |
| P2 | 流程有多个起点 / 有节点无出边且非出口（`optional: true` 的节点豁免 `MULTI_ROOT` / `DEAD_END`） |
| P2 | 段落边界圆节点（`role` 非空）同时 `optional: true`（`OPTIONAL_BOUNDARY`，圆节点不能当可选节点） |
| P2 | id 不符合 `<前缀><数字>` 约定 |
| P1 | `floors` 结构非法 / 层标高重复 / 层 `z` 超出区域 z 范围；≥2 层但没有梯、坡、平台或电梯（`FLOOR_BAD` / `FLOOR_Z_DUP` / `FLOOR_Z_BAD` / `FLOOR_CONNECTION_MISSING`，见 §3.13） |
| P0 | 网状路线结构：`routeNodes` / `routeEdges` 存在但不是数组（`ROUTE_NODES_BAD` / `ROUTE_EDGES_BAD`）；节点缺 id / id 重复 / `pos` 无效（`ROUTE_NODE_NO_ID` / `ROUTE_NODE_DUP_ID` / `ROUTE_NODE_BAD_POS`）；线段缺 id / id 重复 / 端点不存在 / 自环（`ROUTE_EDGE_NO_ID` / `ROUTE_EDGE_DUP_ID` / `ROUTE_EDGE_ENDPOINT_UNKNOWN` / `ROUTE_EDGE_SELF`，见 §3.14） |
| P1 | 网状路线类型与标记：节点 `kind` 未知 / `z` 无效 / `start`·`end` 非布尔 / 情绪点不是数组或缺词 / 情绪点带 `value`（`ROUTE_NODE_KIND_UNKNOWN` / `ROUTE_NODE_BAD_Z` / `ROUTE_NODE_BAD_FLAG` / `ROUTE_NODE_EMOTION_BAD` / `ROUTE_NODE_EMOTION_VALUE`）；线段 `oneWay` 非布尔 / 同一对节点重复线段（`ROUTE_EDGE_BAD_FLAG` / `ROUTE_EDGE_DUP`，见 §3.14） |
| P1 | 阶段 13 路线准出四条 + 情绪词门槛：没有节点（`ROUTE_EMPTY`）、没有起点 / 终点（`ROUTE_NO_START` / `ROUTE_NO_END`）、起点走不到终点（`ROUTE_START_BLOCKED`）、终点没有起点能走到（`ROUTE_END_ORPHAN`）、节点孤立（`ROUTE_NODE_ISOLATED`）、情绪词缺少「紧张 / 压迫」组或「放松」组（`ROUTE_EMOTION_GATE`，按词判、不排序，见 §3.14） |
| P2 | 引导未挂路线节点（`GUIDE_ROUTE_UNBOUND`，只提示不报错，见 §3.18） |
| P1 | 角色能力·跳距（`CAP_JUMP_GAP`，TASK-054 §6.1，主脑裁决 C1）：**同一区**两块可走面水平间隙 >0 且 ≤ `max(300, jumpDistance × 1.5)` cm、高差 ≤ 跳高，而间隙 > `jumpDistance`（由 `metrics` 推）。默认角色跳距 636.66 cm → 窗口 954.99 cm，间隙在 (636.66, 954.99] 报；弱角色窗口仍 300 cm |
| P1 | 角色能力·台阶（`CAP_STEP_TOO_HIGH`）：贴边两块可走面高差 > `maxStep`（默认 45 cm），且**在可通行图上走不通**——图边 = 贴边一步（高差 ≤ maxStep）/ 可用坡或梯贴边 / 水平间隙 ≤ 跳距且高差 ≤ 跳高。经楼梯 / 坡道 / 平台链接通的不再误报；坡 / 梯自身的坡度归 `RAMP_TOO_STEEP` / `STAIR_TOO_STEEP` |
| P1 | 角色能力·净高（`CAP_CEILING_TOO_LOW`）：`areas[].indoor = true` 的区，区内可走面到区顶的净高 < 432 cm（`ruler_spec` 的 R09）；**没声明 indoor 的区不判**（见 §3.4） |
| P1 | 角色能力·相机臂（`CAP_CAMERA_ARM_CLASH`，**近似**）：`kind=camera` 的 `attrs.arm` > 该区净空的一半（区 `aabb` 净高；找不到区时退回 `attrs.clearance`）。没算镜头实际扫过的遮挡，要人工确认 |
| P1 | 静态可达性（`REACH_UNREACHABLE_COLLECT` / `REACH_UNREACHABLE_QUEST` / `REACH_UNREACHABLE_CHALLENGE`）：从 spawn 所在可走面出发，按「贴边且高差 ≤ `maxStep` ／ 坡梯贴边 ／ 水平间隙 ≤ `jumpDistance` 且高差 ≤ 跳高」连成图，走不到关键点所在的可走面。**局限：只认 AABB**，门洞 / 窄檐 / 斜坡的真实通过性不判；关键点没落在任何可走面上时不判（不猜） |
| P2 | 数量对账（`CONTENT_TARGET_MISMATCH`）：`budget.contentTargets` 填了但与数据对不上（口径见 §3.11.1）；没填不对账 |
| P1 | `sections` 结构非法、`areaId` 非空但不存在（空引用豁免）、`axis` 未知、剖切线超出区域（`SECTION_*`，见 §3.15） |
| P0 | 水域 `waterBodies[].id` 缺失或重复（`TERRAIN_WATER_ID_DUP`）；`river` / `canal` 缺 `path` 或少于 2 点、缺 `width` 或 `width` ≤ 0，`pool` / `sea` 缺 `polygon` / 顶点少于 3 / 缺 `level`（`TERRAIN_WATER_GEOMETRY_MISSING`） |
| P1 | 山体工具 `source` 非空但不在 `manual` / `auto`（`TERRAIN_SOURCE_UNKNOWN`）；`waterBodies` 不是数组 / 元素不是对象（`TERRAIN_WATER_BODIES_BAD`）；`waterBodies[].kind` 未知（`TERRAIN_WATER_KIND_UNKNOWN`）；`path` / `polygon` / `level` 必填在场但形状错（`TERRAIN_WATER_GEOMETRY_BAD`） |
| P2 | `river` / `canal` 写了 `polygon`，或 `pool` / `sea` 写了 `path`（`TERRAIN_WATER_FIELD_UNUSED`） |

| P1 | 光源 `attrs.ltype` 未知 / 缺失（`LIGHT_TYPE_UNKNOWN`）；`attrs.lstyle` 非空但不在该类型样式清单里（`LIGHT_STYLE_UNKNOWN`）；壁灯 `attrs.host` 为空或格式不对（`LIGHT_HOST_MISSING`） |
| P0 | 壁灯缺 `attrs.lstyle`（`LIGHT_STYLE_REQUIRED`） |
| P1 | `sunlight` 不是对象（`SUNLIGHT_BAD`）；`mode` 未知（`SUNLIGHT_MODE_UNKNOWN`）；`preset` 未知（`SUNLIGHT_PRESET_UNKNOWN`）；`preset: custom` 缺六个显式字段之一（`SUNLIGHT_PARAM_MISSING`）或类型 / 越界（`SUNLIGHT_PARAM_BAD`，见 §3.22） |
| P2 | `sunlight.preset` 为 `day` / `night` 时写了六个显式字段（`SUNLIGHT_PARAM_IGNORED`，不生效、已忽略）；`sunlight` 下有未知字段（`SUNLIGHT_UNKNOWN_FIELD`，已忽略） |
### 5.1 无区域关卡（`areas` 可缺失 / 为空）

`areas` 不是必填：整段缺失或写成 `[]` 都是**合法数据**，表示这一关还没有划分区域（数据方向见 `SKILL.md`）。此时：

- **不再报 `NO_AREAS`**：`normalize()` 把缺失的 `areas` 补成 `[]`，不产生任何问题。
- **空区域引用豁免**：`areaId` 缺失 / `null` / `""`（含只含空白的字符串），以及 `scenes[].areas` 里的空串成员，一律不报区域引用类问题（`MISSING_AREA` / `TOOL_BAD` 的「引用了不存在的区域」/ `SCENE_AREA_UNKNOWN` / `SECTION_AREA_UNKNOWN`）。数字、布尔、对象等**非字符串且非 `null`** 的值不算空引用，照旧按类型或未知引用报错。
- **非空但未知照旧报错**：`areaId` 写了值却不在 `areas` 里时，级别与规则码不变（流程节点 / 形状 / 可达标记 / 地形区域为 P0 `MISSING_AREA`；工具 / 场景 / 剖面为 P1）。
- **空 `areaId` 的标记仍校验 `pos`**：`BAD_POS`（缺失 / 不是三元组 / 不是数字）照旧报 P0。
- **area 级拓扑整体跳过**：`areas` 为空且 `topology.nodeLevel` 为 `area`（含缺省）时，所有基于区域集合的端点检查（`TOPOLOGY_BAD_LINK` / `TOPOLOGY_BAD_EXIT` / `TOPOLOGY_NO_EXIT` / `TOPOLOGY_NO_START` / `TOPOLOGY_DISCONNECTED`）都不产生；`nodeLevel` 为 `flow` / `room` 时照旧检查。`TOPOLOGY_MISSING` / `TOPOLOGY_BAD` / `TOPOLOGY_ENUM` / `TOPOLOGY_NO_NODES` / `TOPOLOGY_BAD_NODE` / `DUP_ID` 等结构性检查不变。
- **残留引用会继续报**：删了 `areas` 但 `scenes[].areas` 还写着 `A1`… 的旧文件，仍会报 `SCENE_AREA_UNKNOWN`——这些是待清理的残留引用（`scenes` 的删除是后续任务）。
- **下游**：`gen_plan.py` 没有区域无法出规划初稿（退出码 2）；`build_package.py` 不挡打包，图元 `label` 退化为 `{kind}_{id}`（空 `areaId` 前缀）。校验结果本身不设闸门——`build_package.py` / `gen_flow.py` / 工作台保存都不因 P0 拒绝执行。

## 6. 版本、快照与乐观锁

- `meta.version` 每次保存 +1；`meta.updatedAt` 同步更新。
- 每次拍板把整份文件冻结到 `versions/v<N>.json`，并在关卡 `<编号>_变更记录.md` 记 `版本 / 时间 / 批准人 / 摘要`。
- 工具与 Agent 载入时记录 `baseVersion` 与文件文本的 SHA-256；保存前重新读取比对：
  - 不一致 → **拒绝写入**，提示"文件已被修改，请重新载入后合并"。
  - 一致 → 写入，版本 +1。
- 白盒报告记录"对应 `level.json` 版本 vN"。

## 7. 差异（diff）语义

比较单位是对象，不是整份文件哈希：

- `added` / `removed` / `changed`（字段级）/ `moved`（AABB 或 pos 变化）
- 影响集 = 变更对象所属 `areaId` 的并集
- 联动建议：
  - 流程节点新增/删除/换区域 → 受影响区域的鸟瞰图需复核（遭遇点、空间尺寸、玩法标记）
  - 区域 AABB 变化 → 该区内所有形状与标记需复核
  - 形状变化 → 该区白盒需重铺
  - 标记 `tier` / `ref` 变化 → 该区怪物/收集物投放要按 `design.md` §7.1 与 `<编号>_怪物.md` 复核（`monsterDesigns[]` 变化同样要复核关联投放点）

## 房间 / 平台三轴倾斜（2026-12-19）

`room` / `polyroom` / `platform` / `polyplatform` 可选 `pitch`（倾斜）与 `roll`（翻滚）两个字段（度；缺省 / 0 = 不倾斜，0 不写字段）。在原有朝向（`room` / `platform` 的 `yaw`；自定义两类烘在 `polygon` 里）之上，把整件绕**自己的 3D 包围盒中心**做刚体转动：`R = Rz(yaw)·Ry(−pitch)·Rx(roll)`（与 `shape.obb` 同一套）；`pitch = asin(u.z)` 反解，pitch ±90° 取 yaw=0 的等价分解。

- 四类工具有非零 `pitch` / `roll` 时，物化出的所有 part 都带 `obb`（pitchLimit 180）、`aabb = obb 世界包围盒`；`pitch` / `roll` 为 0 时老路径逐值不变。
- 挂在它上面的门窗 / 窄檐 / 装饰 / 剔除沿 `host` 链套同一个旋转（`room-tilt.js` 的 `roomTiltTransformsOf`）；`buildToolParts` 出口统一注入。
- 倾斜 / 翻滚后 2D 拖手柄缩放被拒绝（提示用右栏数字改）；`setToolField` 的 `pitch` / `roll` 对四类走 `setRoomTiltAxis`，装饰圆柱 / 圆锥 / 立方体仍走原来的装饰三轴。
- 内容标记随宿主平移 / 缩放 / 转向 / 倾斜 / 删除（`workbench/src/shared/host-follow.js`）。
- 工作台「关卡骨架」模式只是同一份数据的简化视图，不新增字段、不另存一份：只显示 / 编辑这四类 + `corridor` + `spawn` / `checkpoint`（`workbench/src/shared/skeleton.js`）。全工作台 `spawn` 只允许一个（旧关卡已有多条的不动、不提示，只是不能再新增）。

## 房间 / 平台 3D 旋转手柄（2026-12-26）

3D 的旋转模式（W / E / R 的 E）在圆柱 / 圆锥 / 立方体外，也接 `room` / `polyroom` / `platform` / `polyplatform` 四类。一次拖动仍是「从拖动基准算总旋转」，不累积：绕世界轴（或自身轴）的 3×3 旋转 `R`、支点 `pivot` 交给 `rotateRoomTiltByMatrix(doc, id, R, pivot)`，整件按同一刚体变换走。

- 矩形房间 / 矩形平台：完整姿态 `Rz(yaw)·Ry(−pitch)·Rx(roll)`，反解新 `yaw` / `pitch` / `roll`；`yaw` 的平面变化走 `captureRotation` / `applyRotation`，倾斜 / 翻滚走 `setRoomTilt`。
- 自定义房间 / 自定义平台：多边形姿态是 `Ry(−pitch)·Rx(roll)·Rz(轮廓角)`；先把 `R·旧姿态` 拆成「先转轮廓、再倾斜」，再走同一条平面旋转 + 倾斜链路。多边形转完的包围盒中心不再等于原中心的旋转点，所以位移用随刚体转的多边形顶点平均点核对（`rotateRoomTiltByMatrix` 内）。
- 挂件随宿主转：`applyRotation` 带门 / 窗 / 窄檐 / 挂载装饰 / 剔除 / 内容标记；`setRoomTilt` 继续带倾斜继承；最后按 `pivot + R·(旧中心 − pivot)` 补整件位移。多选绕最后选中件的**整个工具** AABB 中心（不是点中那片墙的 AABB）。
- 自身坐标下，房间 / 平台有 `pitch` / `roll` 时 `toolLocalAxes` 的三根轴跟着 `roomTiltRotation` 转；没倾斜时与原来的 yaw / 首段方向逐值一致。
- 墙、通道、桥 / 断桥、楼梯、栏杆仍不在 3D 旋转范围：选中后会按原规则在画面正中提示整组不转；2D 的框角旋转不变。
