<div align="center">

# AGY PowerDashboard

**Antigravity Desktop 一体化遥测状态栏、六视图分析面板与多模型指纹检测插件**

零第三方依赖 · 不修改 `app.asar` · 纯本地回环通信 · 原生 `plugin://` 侧边栏集成

[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&labelColor=1c1e24)](package.json)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=flat-square&labelColor=1c1e24)](manage.py)
[![Platforms](https://img.shields.io/badge/Host-Windows%20%7C%20macOS%20%7C%20Linux-5b8def?style=flat-square&labelColor=1c1e24)](#安装方式)

[功能特性](#功能特性) · [界面预览](#界面预览) · [安装方式](#安装方式) · [常用管理命令](#常用管理命令)

</div>

---

## 功能特性

- **输入框内嵌状态栏与回复遥测脚注**
  - 在输入框旁常驻极简英文胶囊条（`tok/s | Ctx % | M tok | Wk %`），支持周额度单环、胶囊/经典样式、自由排序与配色定制，并通过 **Measured-Free-Gap 布局引擎**彻底杜绝运行时误收缩成仅图标的问题。
  - **45ms 极速悬浮详情卡**：分别查看实时解码速率（含 E2E、TTFT 与峰值曲线）、8 分类上下文构成与压缩趋势、Token 缓存命中明细，以及 **Gemini 专属 5 小时 / 周额度**（右下角内置更新检查按钮）。
  - **每轮回复底部摘要**：自动在助手回复下方呈现 `Model · In · Out · Cache · Avg tok/s · Took`，悬停或点击即可展开本轮完整拆解。

- **六视图统一分析面板（默认简体中文）**
  - **概览**：支持 `近 24 小时 / 近 7 天 / 近 1 个月 / 全部` 四档连贯活跃热力图（0ms 即时悬浮读数）、请求/Token/缓存命中 KPI 折线卡、模型与 Token 构成双环形图，以及真实会话名称用量排行（悬停查看完整会话 ID）。
  - **会话 / 请求 / 额度**：按会话钻取上下文构成与轮次明细，按模型/关键字分页筛选请求日志，集中监控额度周期与重置倒计时。

- **多模型指纹检测（Dubias）**
  - 基于 [Ikaleio/dubias](https://github.com/Ikaleio/dubias) 统计学随机整数分布，直接读取本机 Antigravity 可用模型列表，支持任意模型切换、快捷芯片与自定义模型 ID。
  - 仅发送 3 道隔离数字采样题、回答完全在本机评分并自动清理临时会话；内置**磁盘断点持久化与自动续测**，切换标签页、切换对话或重启 sidecar 均可无缝续跑，并保留多模型横向对比记录与离线手动粘贴评分模式。

- **双栏可搜索设置页与无感更新提醒**
  - 支持 `Ctrl+F` 全局检索、5 大功能分组、`已修改` 筛选、便携 JSON 导入/导出、壁纸与多套配色预设，以及从旧版 `antigravity-pulse` 无损迁移历史账本（`history-v1` / `usage-v1`）与偏好设置。
  - 每 24 小时静默检查一次 GitHub Releases，有新版本时在状态栏额度芯片推送红点提醒；用户聚焦或悬停到更新按钮后，无论是否更新，该版本红点均自动消除。

---

## 界面预览

### 1. 内嵌状态栏、回复脚注与四张悬浮详情卡

<img src="docs/assets/inline-bar.png" width="100%" alt="内嵌状态栏、回复脚注与四张悬浮详情卡" />

### 2. 概览仪表盘（KPI、活跃热力图与双环形分布）

<img src="docs/assets/overview.png" width="100%" alt="概览仪表盘" />

### 3. 多模型指纹检测（Dubias）

<img src="docs/assets/fingerprint.png" width="100%" alt="多模型指纹检测" />

### 4. 双栏可搜索设置页

<img src="docs/assets/settings.png" width="100%" alt="双栏可搜索设置页" />

<sub>以上界面均由当前仓库真实前端源码与脱敏示例数据直接渲染。</sub>

---

## 安装方式

适用环境：**Windows / macOS / Linux 上的 Antigravity Desktop 客户端 + Node.js 20+ + Python 3.10+**（零第三方 npm / pip 依赖）。

> [!IMPORTANT]
> 请务必将源码目录克隆或解压到 **`~/.gemini/config/plugins/` 之外的独立目录**（例如 `~/src/agy-PowerDashboard`），切勿直接放入 `plugins/` 目录，避免触发同名插件冲突。

### 方式一：Agent 一句话自动安装（推荐）

直接把下面这句话发给 Antigravity，Agent 会自动克隆仓库、部署插件并提示启用：

```text
帮我安装并启用这个 Antigravity 插件（源码请放在 ~/.gemini/config/plugins 之外的独立目录）：https://github.com/Wkingxc/agy-PowerDashboard
```

如果你此前使用过旧版 `antigravity-pulse` 并希望无损迁移历史用量与偏好设置，可发送：

```text
帮我安装并启用这个 Antigravity 插件，并从旧版 antigravity-pulse 无损迁移历史数据与设置（源码请放在 ~/.gemini/config/plugins 之外的独立目录）：https://github.com/Wkingxc/agy-PowerDashboard
```

### 方式二：手动安装

在独立目录中克隆仓库并运行安装脚本（macOS / Linux 请将 `python` 替换为 `python3`）：

```bash
git clone https://github.com/Wkingxc/agy-PowerDashboard.git
cd agy-PowerDashboard

# 标准安装（同时生成调试端口启动脚本）
python manage.py install --with-launcher

# 如需从旧版 antigravity-pulse 无损迁移历史账本与偏好设置，附加 --migrate：
python manage.py install --migrate --with-launcher
```

安装完成后：
1. 在 Antigravity Desktop 中打开 **Plugins（插件）**，启用 **AGY PowerDashboard**（若同时装有旧版 `antigravity-pulse`，建议停用旧版）。
2. 完全退出并重新打开 Antigravity Desktop（或在侧栏/终端运行 `python manage.py launch --relaunch` 带调试端口重启）即可生效。

---

## 常用管理命令

在仓库目录下执行（macOS / Linux 使用 `python3`）：

| 操作 | 命令 | 说明 |
| --- | --- | --- |
| 安装 / 覆盖更新 | `python manage.py install` | 同步最新运行时文件到 `~/.gemini/config/plugins/agy-powerdashboard`，保留用户数据 |
| 无损迁移旧版数据 | `python manage.py migrate` | 从旧版 `antigravity-pulse` 迁移 `history-v1` / `usage-v1` 与偏好配置 |
| 查看状态 | `python manage.py status` | 检查安装路径、启用状态与迁移记录 |
| 停用 / 启用 | `python manage.py disable` / `enable` | 切换插件自身启用状态（不读写宿主 `config.json`） |
| 带调试端口重启 | `python manage.py launch --relaunch` | 以本地回环调试端口启动 Antigravity Desktop |
| 卸载运行时 | `python manage.py uninstall` | 移除插件运行时文件，默认保留历史账本与本地状态 |
| 运行自测 | `npm test` | 执行全量后端、契约、布局引擎、更新检查与 Dubias 单元测试 |

---

## 隐私与开源致谢

- **本地优先**：所有遥测采集与状态栏挂载均仅通过本机回环地址（`127.0.0.1`）通信，不修改 `resources/app.asar`，不上传对话正文或账号凭据；仅在启用自动更新检查或首次加载 Dubias 公开参考库时访问只读公共资源。
- **设计参考与致谢**：遥测口径与状态栏视觉参考自 [agy-context-dashboard](https://github.com/Wkingxc/agy-context-dashboard)，设置面板信息架构参考自 [NiceAsiv/codex-powertools](https://github.com/NiceAsiv/codex-powertools)，模型指纹统计方法基于 [Ikaleio/dubias](https://github.com/Ikaleio/dubias)。
