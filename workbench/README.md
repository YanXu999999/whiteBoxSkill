# 关卡白盒工作台（workbench）

给关卡策划用的 Windows 桌面工作台（Electron）：用来 2D / 3D 画房间、通道、门窗与地形，摆内容标记、灯光与机关原型，查看流程图与概括鸟瞰图，做阶段检查。规划和验收的完整口径以仓库根目录的 `SKILL.md` 与 `references/` 为准。

## 跑起来

```powershell
cd workbench
npm ci
npm start            # 开发：先 build 再起 Electron
npm run package      # 打包到 dist/白盒工作台-win32-x64/
npm test             # node --test tests/*.test.mjs
```

- 打包需要 Node.js 18+ 和网络（首次安装依赖）；`npm run package` 会自动重建 `runtime/`、`build/`、`dist/` 与渲染层 `src/renderer/bundle.js`。
- 五个页签：内容设计（F1）、流程图（F2，内嵌 drawio）、概括鸟瞰图（F3，可选）、白盒（F4，2D / 3D 编辑）、开发项检查（F5）。右上角另有「原型库」。
- 工作台只做查看、摆放与保存；生成、校验与引擎构建由 Agent 跑 `../scripts/` 里的脚本（打包时复制到 `runtime/scripts/`）。

## 目录

| 目录 | 内容 |
|---|---|
| `src/main/` | 主进程（窗口、文件读写、drawio 桥接、打包 / 校验调用） |
| `src/renderer/` | 渲染层（2D / 3D 画布、面板、流程图 / 气泡图 / 概览图） |
| `src/shared/` | 模型与纯函数（数据读写、几何、工具定义、引导与内容标签） |
| `tests/` | `node --test` 自动测试 |
| `tools/` | 构建与打包脚本（`build.mjs`、`package.mjs`）、drawio 提取脚本 |
| `vendor/drawio/` | 内置 drawio 网页版（Apache-2.0，见该目录 `LICENSE`）；只保留英 / 简中 / 繁中界面文字 |
| `runtime/`、`build/`、`preview/`、`dist/`、`node_modules/` | 生成物或缓存，不入库 |

## 界面速记

- 白盒 2D / 3D 编辑：房间类型、通道（含内置机关按钮）、门窗、装饰、内容标记、灯、原型与机关摆放；视图条可切 2D / 3D、世界坐标 / 自身坐标（Z）与吸附档；`?` 帮助有完整键鼠清单。
- 选中构件可拖坐标轴手柄：3D 有移动 / 旋转 / 缩放三种模式（W / E / R 或视图条按钮）；多选围绕最后点选的那一件。
- 选中构件可拖**坐标轴手柄**：2D 只沿轴移动；3D 用移动 / 旋转 / 缩放三种模式（W / E / R 或视图条按钮切换，一次只显示当前模式）。缩放两侧方块抓住哪边就从哪边伸缩（对面固定），中心方块等比；多选绕最后点选的那一件。
- 2D 平面整体放大 3 倍，最终输出时房间的尺寸不变（数据与输出不变）。
- 选中房间 / 地板时沿框外画尺寸线，标「长 X m」「宽 Y m」。
- 标记**外框 = 方式，内芯 = 类型**；图标统一 24 px；按 F 聚焦选中内容。
- 多选：<kbd>Ctrl</kbd> 或 <kbd>Shift</kbd> 点加减；拖过 4 px 就不算点击。
- 选区与取景（2D 缩放位置、3D 相机、选中的页签 / 楼层）按关卡记忆，重开工作台回到上次看到的位置。
- 开发项检查有四个并列页签：阶段查看、原型需求、内容投放、引导清单；阶段查看是 16 号流程的唯一清单（`../scripts/stage-checklist.json`）。
- 自动保存：保存 `level.json` 走版本 + 文件指纹乐观锁；保存后按数据变化自动重出受影响的图（流程图除外）并重建构建包。**关掉工作台前先保存。**
- 设置 → 自然光：整关一套自然光参数；工作台只作预览、不参与验收（验收只认 UE 截图，细则见 `../references/自然光流程.md`）。
- 水景 / 瀑布：数据保留，2D / 3D 只读预览；新增 / 编辑入口已隐藏，也不会生成到 UE（见根目录 README 的限制说明）。

## 数据与测试

- `level.json`（`BuildWhiteboxTool/<编号>_Level.json`）是唯一规划数据源；工程级阶段状态在 `BuildWhiteboxTool/阶段查看.json`。
- 自动测试：`node --test "tests/*.test.mjs"`；改了 `workbench/`、生成脚本或说明后一起跑根目录的 `python -m unittest discover -s tests`。
- 重新获取内置 drawio：从 jgraph/drawio 的 Releases 下载官方 `draw.war`，运行 `powershell -ExecutionPolicy Bypass -File tools/extract-drawio.ps1 -War <draw.war 路径>`，按需保留 `resources/dia.txt`、`dia_zh.txt`、`dia_zh-tw.txt`。

## 许可

GPL-3.0-or-later（见根目录 `LICENSE`）。内置 drawio 为 Apache-2.0（`vendor/drawio/LICENSE`）；随带的 Sculta 建模引擎在 `../vendor/sculta/`。
