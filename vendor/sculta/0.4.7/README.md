# Sculta 0.4.7（随 level-whitebox 分发）

本目录是 [Sculta](https://github.com/wrong-nebula/sculta) **v0.4.7** 的 Windows x86_64 建模引擎，由 wrong-nebula 开发，按 **GPL-3.0-or-later** 授权，随 level-whitebox 一起分发。文件均取自上游 v0.4.7 官方产物，本仓库没有修改 Sculta。

## 目录

| 文件 | 说明 |
|---|---|
| `sculta.exe` | Sculta 0.4.7 建模引擎（Windows x86_64），取自官方发布包 `sculta-windows-x86_64.zip` |
| `LICENSE` | GPL-3.0-or-later 许可证原文，取自上游 v0.4.7 源码包 |
| `sculta-0.4.7-source.tar.gz` | 与上述二进制对应的完整源码归档（官方 v0.4.7 标签，未修改） |

## 校验值（SHA-256）

| 文件 | SHA-256 |
|---|---|
| `sculta.exe` | `9cba7fc88b806b938131be514e0370b28c3f49d01be3ac9f7ffba17a9acfed4f` |
| `sculta-0.4.7-source.tar.gz` | `8b3203c224b78244b2f187aadd5a64976e1b52c4aa4d6d46992a47549f78a6d3` |
| `LICENSE` | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |

官方发布包 `sculta-windows-x86_64.zip` 的 SHA-256 是 `e3219806d314595138a8cba5ab9cbee6c8dc3f2d212ceaa5bbff75808eb30eea`，与官方 Release 的 `.sha256` 文件一致；包内 `sculta.exe` 的 SHA-256 与上表一致，`sculta.exe --version` 输出 `sculta 0.4.7`。

## 用法

Windows 下直接运行 `sculta.exe`，例如：

```powershell
.\vendor\sculta\0.4.7\sculta.exe eval --strict --scene --out preview.glb --render preview.png model.sculta
```

完整用法、语言说明与导出格式见上游 README 和 `SKILL.md`。本目录只随带建模引擎 `sculta.exe`；没有带 MCP 服务程序 `sculta-mcp.exe`，需要 MCP 时按上游说明配置。

## 来源与对应源码

- 仓库：<https://github.com/wrong-nebula/sculta>
- 版本标签：`v0.4.7`，提交 `72f85d57e766fcaab7cf7d23e638c77cd653566a`
- 源码归档：<https://codeload.github.com/wrong-nebula/sculta/tar.gz/refs/tags/v0.4.7>（同目录的 `.tar.gz` 即此归档）
- 许可证：GPL-3.0-or-later，原文见同目录 `LICENSE`；构建方式见源码包内 `README.md`

## macOS / Linux

本目录的 `sculta.exe` 是 Windows 程序，macOS / Linux 不能运行。需要建模时请按[上游官方说明](https://github.com/wrong-nebula/sculta#readme)安装 Sculta（例如 `npx -y sculta-3d ...`，或官方安装脚本）；不建模则无需安装。
