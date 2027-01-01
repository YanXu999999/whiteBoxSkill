# 3C 标尺关卡（阶段 4）

> **权威口径是独立的 `ruler-level` skill**：阶段 4 开工前必须先加载它的正文，构成、场地布局、十站、实测门槛与初步验收以它为准。本文只是 `level-whitebox` 的接入点与命令摘要；两者打架时先改本文 / 脚本，再开工。
>
> **2026-12-19 更正（优先于下文旧的走廊描述）**：默认且符合规则的场地是 **展台阵列**，不是旧的「走廊」。`ruler_spec.py` 命令行不传布局参数时现在也默认输出展台阵列。

## 1. 为什么要有标尺

- 3C 数值（`jumpZ` / `maxStep` / `maxSlopeDeg` …）是**声明**，不是事实。角色的移动组件、胶囊尺寸、台阶判定、斜坡判定会让「理论值」和「实际能不能过」差一截。
- 白盒里所有门洞、台阶、坡度、跳距都从 `metrics` 推。`metrics` 没在工程里跑过，整关就建在假设上。
- 标尺关卡把 3C 变成**十个看得见、量得出的测站**：人跑一遍，确认整关**通过初步验收**，后续所有尺度才有依据。「可」是设计上限，「不可」是不允许通过时最少要多少参数。

## 2. 何时建、何时更新

| 项 | 规则 |
|---|---|
| 时机 | 启动闸门**五问答齐**、阶段 1 环境全绿、阶段 3 数值成表之后，**阶段 4 建标尺时**（阶段 5 内容设计锁稿之前） |
| 归属 | **工程级、一次建**：`/Game/Whitebox/标尺`，所有关卡共用，不按关卡复制 |
| 可复用 | 本工程已有通过初步验收的标尺，**用户主动提出**（或 Agent 问后同意）可沿用：阶段查看记「已完成」并备注「沿用自 XX」，不重新建、不重新跑 |
| 必须重跑 | 3C 任一字段变了 / 换角色蓝图 / 引擎大版本升级后手感变化 |
| 不允许 | 每关一份标尺；没做初步验收就把标尺的 `实测` 填成 `通过`（没验过的站写 `未实测`） |

## 3. 十站（摆放顺序，显示编号 01–10）

默认站序 `--order pairs`：可 / 不可成对相邻。**地面文字编号 = 摆放顺序（显示编号）**；站 id 是内部键，不按数字猜显示号。

| 显示编号 | 站 id | 测站 | 关键量（从 `metrics` 推） |
|---|---|---|---|
| 01 | R01 | 门 | 净宽 `2r+20` / 净高 `2h+10`，可通行 |
| 02 | R02 | 可跳跃栏杆 | `jumpHeight` 向下取整到 5 cm |
| 03 | R05 | 不可跳跃栏杆/窗口 | 可跳上限 × 1.3，向上取整 5 cm |
| 04 | R03 | 可跳上台阶 | 同 02 |
| 05 | R06 | 不可跳上台阶 | 同 03 |
| 06 | R04 | 可上坡度 | `maxSlopeDeg` 向下取整到 1° |
| 07 | R07 | 不可上坡度 | 可上坡度 × 1.3，向上取整 1° |
| 08 | R08 | 最长可跳跃距离 | `airTime × 移动速度`（另给 0.7 安全值） |
| 09 | R09 | 室内天花板 | `1.5 × 角色包络高` × 1.5 = 432 cm（拍板抬高；基准 288） |
| 10 | R10 | 无障碍落差 | `maxStep` 向下取整到 5 cm |

- **「可」= 3C 最大值，「不可」= max(可 × 1.3, 可 + 20 cm)**（坡度差 ≥ 10°）。高度差至少 20 cm、坡度差至少 10°；「不可」取的是挡得住的最小值，不是越大越保险。
- 取整只朝安全侧：可跳高度 / 台阶向下取整 5 cm；不可跳向上取整 5 cm；可上坡的水平距离**向上**取整到 1 cm、不可上坡的水平距离**向下**取整到 1 cm。UE 的 `IsWalkable` 没有容差；可上坡取整不足会越限。水平距离向上取整，实际坡角才 ≤ 上限。
- R09 的门洞复用 R01 的门洞宽度；R08 的净空 = jumpDistance，安全跨距 = 0.7 ×。
- **实测过的门槛要沿用**：例如当前工程用门洞放大 1.8（宽）/ 1.5（高）→ 187.2×303 cm；不可跳 105 cm 在实测时被跳过，用户拍板抬到 120 cm。推荐用 `--from-spec <上次实测通过的 标尺_Ruler.json>` 把这三个校准字段（`layout.doorWidthScale / doorHeightScale / blockedMinHeightCm`）**显式带入本次**；也可以用 `--door-width-scale 1.8 --door-height-scale 1.5 --blocked-height-cm 120` 单独传（单传的 CLI 参数优先于旧规格）。**这些是每关显式带入的校准，不是全局默认**；不带校准时门 / 障碍仍按本次公式出 104×202 / 105 cm，其余门槛（可跳、跳距、净高、落差、坡度）永远随本次 `metrics` 重算。换一份 3C / 角色要按实测重新确认。

### 3.1 蹲伏展台（非测站）

展台布局在十站之外还建一块蹲伏展台 **X01**（排在十站之后）：20×20 m 展台 + 矮门墙，净宽沿用 R01 的放大后门洞、净高 = 蹲姿胶囊总高 + 5 cm 余量（本工程 120 + 5 = 125 cm）。它是一个基础操作展台，不是测站：不占十站编号、不参与站序 / 站距校验。展台布局共 10 站 + 1 蹲伏展台 = 12 条地面文字。

## 4. 数值口径

| 项 | 公式 | 取整 |
|---|---|---|
| 门宽 / 门高 | `2×capsuleRadius + 20` / `2×capsuleHalfHeight + 10` | 1 cm；可按工程拍板放大 |
| 可跳栏杆 / 可跳台阶 | `jumpHeight = jumpZ²/(2·|g|) + |g|×apexHangTime²/2` | 向下取整 5 cm |
| 不可跳栏杆 / 台阶 | max(可 × 1.3, 可 + 20 cm) | 向上取整 5 cm；实测挡不住再按用户拍板抬档 |
| 可上坡度 | `maxSlopeDeg` 向下取整 1° | 水平距离向上取整 1 cm（实际坡角 ≤ 上限） |
| 不可上坡度 | 可 × 1.3（坡度差 ≥ 10°） | 角度向上取整 1°；水平距离向下取整 1 cm |
| 跳距 | `airTime = jumpZ/|g| + apexHangTime + √(2×jumpHeight/|g|)`；× 移动速度（有 runSpeed 用跑速，没有用走速并注明无冲刺） | 1 cm |
| 天花板 | `1.5 × 角色包络高 × 1.5`（本工程 432 cm） | 1 cm |
| 无障碍落差 | `maxStep` | 向下取整 5 cm |

**顶点滞空** `apexHangTime`：顶点零重力窗；窗内角色继续上飘，所以既加跳高也加滞空。它是角色蓝图实现的量，不是 UE 现成 CDO 字段；实测跳高或跳距偏差 >5% 时按实测回填 `metrics` 后重跑规格。`apexHangTime = 0` 退回纯抛物线。

## 5. 场地布局：展台阵列（默认、规则要求）

> 这一节是 2026-12-19 更正后的现行口径。旧的 `corridor`（沿 +X 的 14 m 间距直走道、两侧墙、坑内回程坡）只是**脚本里保留的旧布局**，需要显式 `--layout corridor` 才会出；它不是本 skill 的交付，也不是默认。

现有口径（`exhibits`，即 `ruler-level` 的展台阵列）：

- **展台**：10 块 20×20 m，沿 +Y 一字排开，站心 y = 0, 24, …, 216（间距 24 = 展台 20 + 空 4）。一块展台只占 x −2 → +6 m、y ±2.5 m 的测试带，其余面积留给助跑 / 落点 / 绕行。
- **地形**：400×400 m 的连续平地，比展台面低 1 cm（展台面 z = −0.01 m，地形面 z = −0.02 m），掉下展台也能走回来；展台间留 4 m 空档。
- **出生点**：(−13, −14, 0.99)，从展台南端进；沿 +X 从西侧通道进站。开篇标牌在 (−12, −20)，字高 52 cm。
- **地面文字**：每站 x = −12、y = 站心、z = 0.05，字高 44 cm；平铺朝向按 §6。
- **R08 跳距**：不挖坑。展台在中间断开，净空 = jumpDistance（本工程 636.7 cm，安全 0.7× = 445.7 cm）；两端各一条起跳 / 落地线。
- **灯光**：空关卡默认全黑；平行光（movable）+ SkyAtmosphere + SkyLight（movable，实时捕获）。不用烘焙。
- **布局不变量**：任何一站都不能把展台封死；失败后必须能绕过去或走回来继续测后面的站。

旧的走廊布局如果要出：`--layout corridor`。其尺寸来源与旧文档不同（站间距 14 m 等），**不是 `ruler-level` 规则的交付**；不要把它的布局说明当作现行规则。

## 6. 地面文字

- 每个测站一条三行文字：`编号 + 名称` / `关键量` / `判定`；编号用**显示编号**（摆放顺序），不是站 id。没有数字的标注不算标注。
- 现行可靠路径是**贴图文字**（系统中文 TTF → PNG → 地面平面贴图，不依赖 TextRender 字体）：`render_ruler_labels.py` 生成 `标尺/text/manifest.json` 与 11 + 1 张 PNG；配置 `rulerTextMode: "texture"`。**新建工程（env_check 带 `--level-id` 写出的配置）默认就是 `texture`**，不用再手改；旧工程配置里没写这个字段的，`gen_ruler_level.py` 仍走旧 TextRenderActor 路径（升级不改旧工程）。
- 旧 TextRenderActor 路径保留给显式选择：平铺（不是贴花、不是 Widget）用 `pitch=90, yaw=180`，UE Python 的 `unreal.Rotator` 构造顺序是 `(roll, pitch, yaw)`，不是 `FRotator(Pitch, Yaw, Roll)`。若在 5.9 上中文没有字形，需要离线 UFont / 材质；不可靠时改走贴图文字。
- 回读只能验证「数量、存在、平铺角度、有字」；**正反是否可读必须人眼确认一次**。真机若读出**镜像**，把 pitch 改成 −90 重跑（或在编辑器俯视图里调 yaw ±90，但跑动时会侧读）。
- 中文贴图文字走 `render_ruler_labels.py` 需要 Pillow；在无头生成材质时需要 `-AllowCommandletRendering`，否则会在文字这一步失败。

## 7. 生成与校验（一条命令备齐）

新工程配置里已经写好 `rulerTextMode: "texture"`、`rulerSpec`、`rulerLevelPath`。日常只跑 `ruler_pipeline.py`：它按顺序做「规格 → 中文贴图文字 → 工程配置 → 引擎命令」。

```bash
# 一条命令备齐（不执行引擎，只写好规格 / 12 张 PNG / 配置并打印两条引擎命令）
python <skill>/scripts/ruler_pipeline.py --project-dir <工程>
# 一条命令跑到底：再加 --run，引擎生成自动带 -AllowCommandletRendering，然后回读校验
python <skill>/scripts/ruler_pipeline.py --project-dir <工程> --run
# 显式沿用上次实测通过的校准（示例：1.8 / 1.5 / 120；不是全局默认）
python <skill>/scripts/ruler_pipeline.py --project-dir <工程> \
  --from-spec <旧工程>/BuildWhiteboxTool/标尺/标尺_Ruler.json --run
# 只想回读 / 或只需规格
python <skill>/scripts/ruler_pipeline.py --project-dir <工程> --run --skip-check   # 不跑回读
# 仍要旧走廊才加 --layout corridor（不是默认，不是规则要求的交付）
```

- 3C 数值默认取 `<工程>/BuildWhiteboxTool/cdo-metrics.json`（自带测试角色安装时写出）；也可 `--metrics-json` 指定。引擎路径取配置的 `engineRoot`（或 `--editor-cmd`）。
- 也可以手动分步（与流水线等价）：
  ```bash
  python scripts/ruler_spec.py --metrics-json <...>/cdo-metrics.json \
    --out <...>/BuildWhiteboxTool/标尺/标尺_Ruler.json --md <...>/design/标尺_测站表.md
  python scripts/render_ruler_labels.py --spec <...>/标尺_Ruler.json --out-dir <...>/标尺/text
  UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript \
    -script="<skill>/scripts/gen_ruler_level.py" -unattended -nosplash -nop4 -AllowCommandletRendering
  UnrealEditor-Cmd.exe <项目>.uproject -run=pythonscript \
    -script="<skill>/scripts/ruler_check.py" -unattended -nosplash -nop4
  # 阶段 5 锁稿之前：level.json 的 metrics 必须与标尺一致
  python scripts/ruler_spec.py --check <工程>/BuildWhiteboxTool/<编号>_Level.json --spec <...>/标尺_Ruler.json
  ```
  **无头生成那条不能漏 `-AllowCommandletRendering`**（贴图文字要建材质）；流水线的 `--run` 已自动带上。
- **报告可信**：生成 / 回读报告都带 `status / ok / batch / startedAt / finishedAt`。生成一开始就把上一批报告覆盖成「进行中」，失败写「失败」+ 原因 + 本批时间，命令返回非 0；生成有错误或数量不齐不算通过。回读遇到 0 个 actor 也不会写「通过」。
- 配置：`rulerLevelPath`（默认 `/Game/Whitebox/标尺`）、`rulerSpec`（默认 `BuildWhiteboxTool/标尺/标尺_Ruler.json`）、`rulerTextMode`（新工程默认 `texture`；旧配置不写时仍是旧 TextRender）。
- 标尺构件标签固定取 `shape.id`（`R01_s01` 等），不跟随 `naming.labelTemplate`；`gen_ruler_level.py` 与 `ruler_check.py` 两端一致。
- 生成物统一打 `LW_RULER` 标签：重跑只清这一批，幂等；回滚 = 删带标签的 actor 或用备份覆盖关卡。`标尺_Ruler.json` 是派生文件（DO NOT EDIT）。
- 文本 / 贴图、生成报告和 `ruler_check` 的 P0/P1 回读都通过，才交用户跑；回读通过不代表「实测定稿」——`标尺_测站表.md` 的「实测」列仍是「未实测」，只有用户亲自跑完才填。

## 8. 初步验收（用户）

- 用户在 PIE 或独立进程里从出生点沿路跑完十站 + 蹲伏展台：报「可」的能过、报「不可」的过不去、地面文字能读、天花板下相机不穿顶。
- `标尺_测站表.md` 的 `实测` 列逐站只写 `通过` / `未通过`（没验过的写 `未实测`，不许先填 `通过`）；引擎实态 / 实测值记在 `当前数据` 列，用户说「更新标尺数据」时从引擎回读回填。**实测偏差 ≤5% 且判定一致** 才记 `通过`；判定不符按不符处理。 重出规格表时按测站编号保留这两列已填内容（B5）。
- 报「不可」却能过 → 先归因，再由用户**拍板**抬「不可」（例如 105 → 120）；报「可」却过不去 → 先查 3C 抄写与资产，确认后再下调。偏差 >5% 先怀疑 3C 抄错（单位、胶囊、重力、速度、冲刺），再怀疑资产。
- 改 `metrics` 前先**用户拍板**；改完重跑规格 → 建关 → 回读，并同步白盒的 `metrics`（`ruler_spec.py --check` 不得有 METRICS_DRIFT）。标尺定稿后是白盒的尺度基准，不随手改。
- 整关十站全部通过 → 「整关通过初步验收」；任一未过 → 不通过并指出哪一站。结论由用户判定并记进 `标尺_测站表.md`；这是阶段 4 的准出，也是阶段 5 锁稿的前置（硬规则 14）。墙上的文字与判定方向仍要人眼确认一次。

## 参考

- 独立 `ruler-level` skill 的正文与 `references/ruler-spec.md`、`references/acceptance.md`：构成 / 布局 / 验收的权威。
- 本文是接入摘要。本文与它冲突时，以 `ruler-level` 为准并修本文。
