# Komari Pane

![Version](https://img.shields.io/badge/version-v1.0.4-18181b?style=flat-square)
![Design System](https://img.shields.io/badge/Solid%20Glass-3--Tier%20Materiality-3f3f46?style=flat-square)
![Theme](https://img.shields.io/badge/Komari%20Monitor-Theme-52525b?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-63ba89?style=flat-square)

[中文文档](#中文文档) · [English Overview](#english-overview)

![Komari Pane Preview](./preview.png)

---

## 中文文档

**Komari Pane** 是面向 [Komari Monitor](https://github.com/komari-monitor/komari) 的监控主题，使用 **JavaScript、Vite、Tailwind CSS v4** 和 **Solid Glass** 设计系统，将节点状态、流量和历史指标集中呈现在一个面板中。

### 核心特性

- **外观与材质**：采用 Solid Glass 玻璃视觉风格，支持深色 / 浅色 / 跟随系统切换、中英双语切换、低透明高性能模式，并覆盖常见机房地区的内置矢量国旗。
- **世界地图**：点阵式全球节点分布图，支持实时太阳晨昏线、本地时区时钟与重合节点聚合 / 微散开显示，点击可直达节点详情。
- **遥测与节点详情**：实时展示全网与单节点网络速率及累计流量汇总；节点详情支持独立直达链接（`/instance/<uuid>`），支持刷新保持、浏览器返回关闭及一键复制分享，并提供 CPU / 内存负载历史，以及多轨 Ping 延迟与丢包可视化。
- **多视图、布局密度与筛选**：提供卡片与列表两种视图，支持紧凑 / 标准 / 宽松三档全局布局密度与自定义显示项（费用与到期时间仅在登录后显示），以及分组、搜索、仅看在线筛选和多维度排序。
- **访客偏好与站点默认**：后台托管配置支持设置顶部自定义标语、置顶服务器、公告（支持纯文本或 `<a>`、`<strong>` 等基础标签，留空即隐藏）、指定重点 Ping 线路优先展示、全站默认视图、默认布局密度与首页模块开关以及加载动画；管理员登录后也可在抽屉内直接编辑标语、置顶服务器与加载动画并实时保存。访客可在本地自由覆盖外观、语言、视图、布局密度与面板显隐等偏好（保存在浏览器本地，不影响站点设置），并支持一键恢复站点默认。

### 界面预览

| 列表视图（浅色主题） | 主题配置抽屉 |
| :---: | :---: |
| ![列表视图](./docs/table-view.png) | ![主题配置抽屉](./docs/theme-settings.png) |
| **节点详情 · 负载与网络历史** | **节点详情 · 多轨 Ping 延迟** |
| ![节点详情负载历史](./docs/detail-load.png) | ![节点详情 Ping 延迟](./docs/detail-ping.png) |

---

### 安装与使用

1. 前往 [GitHub Releases](https://github.com/PRSSTRA/komari-theme-pane/releases) 下载最新打包产物 `komari-theme-pane-<版本号>.zip`（例如 `komari-theme-pane-1.0.4.zip`），**不要下载** GitHub 自动生成的 `Source code (zip)` / `Source code (tar.gz)` 源码压缩包，也无需解压。
2. 登录你的 Komari Monitor 管理后台，进入 **主题管理（Theme Management）**。
3. 上传该 ZIP 包并启用 **Pane（Komari Pane）**，打开站点首页即可查看节点。
4. 可在 Komari 后台 **主题配置** 中修改顶部自定义标语、置顶服务器、公告（支持纯文本和 `<a>` 链接、`<strong>` 加粗等基础标签，留空则隐藏）、重点 Ping 线路、默认界面布局与布局密度和加载动画；管理员登录后也可在首页 **主题配置** 抽屉内直接修改标语、置顶服务器和加载动画。

> 如需基于源码自行构建主题包，可参考下方 [本地开发与自行构建](#本地开发与自行构建)。

---

### 本地开发与自行构建

```bash
# 克隆仓库并安装锁定依赖
git clone https://github.com/PRSSTRA/komari-theme-pane.git
cd komari-theme-pane
npm ci

# 校验、构建并打包主题 ZIP
npm run package
```

打包产物将输出到 `temp/komari-theme-pane-<版本号>.zip`（例如 `temp/komari-theme-pane-1.0.4.zip`），可直接上传至 Komari 后台启用。如需本地联调预览，可启动开发服务器并将 API 和 WebSocket 代理到可访问的 Komari 实例：

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

---

## English Overview

**Komari Pane** is a theme for [Komari Monitor](https://github.com/komari-monitor/komari), built with **JavaScript, Vite, Tailwind CSS v4**, and the **Solid Glass** design system.

### Highlights

- **Appearance & Materiality**: Solid Glass styling with Dark / Light / System modes, Chinese & English UI, a reduced-transparency performance mode, and built-in vector flag coverage for common data-center regions.
- **World Map**: Dot-matrix global node map with a live solar terminator, local-timezone clock, overlap clustering or spreading, and quick access to node details.
- **Telemetry & Node Details**: Live aggregate and per-node network throughput and cumulative traffic totals; node details support direct links (`/instance/<uuid>`) with refresh persistence, browser-back dismissal, and one-click share copying, alongside CPU/RAM load history and multi-track Ping latency with packet-loss visualization.
- **Multiple Views, Layout Density & Filtering**: Switch between card and table views with three global layout density levels (Compact, Standard, and Roomy), customizable display items (billing info is shown only when signed in), plus group tabs, search, online filtering, and sorting.
- **Visitor Preferences & Site Defaults**: Managed backend configuration supports the hero wordmark, pinned servers, announcement (plain text or basic inline markup such as `<a>` and `<strong>`; hidden when blank), priority display for featured Ping routes, site-wide default view, layout density, and homepage module toggles, and loading animation; signed-in admins can also edit the wordmark, pinned servers, and loading animation directly in the drawer with instant saving. Visitors can freely override local preferences—such as appearance, language, view, layout density, and panel visibility—in their browser without altering site-wide settings, and reset to site defaults in one click.

### Screenshots

| Table View (Light Theme) | Theme Settings Drawer |
| :---: | :---: |
| ![Table View](./docs/table-view-en.png) | ![Theme Settings Drawer](./docs/theme-settings-en.png) |
| **Node Details · Load & Network History** | **Node Details · Multi-Track Ping Latency** |
| ![Node Load History](./docs/detail-load-en.png) | ![Node Ping Latency](./docs/detail-ping-en.png) |

---

### Quick Start

1. Download the latest release archive `komari-theme-pane-<version>.zip` (for example `komari-theme-pane-1.0.4.zip`) from [GitHub Releases](https://github.com/PRSSTRA/komari-theme-pane/releases). **Do not** download GitHub's auto-generated `Source code (zip)` / `Source code (tar.gz)` archives, and do not extract the ZIP.
2. Open your Komari Admin panel → **Theme Management**.
3. Upload the ZIP, activate **Pane (Komari Pane)**, and open your site's home page to view its nodes.
4. Optionally configure the hero wordmark, pinned servers, announcement (accepts plain text and basic HTML such as `<a>` links and `<strong>`; hidden when blank), featured Ping routes, default layout & density, and loading animation in Komari Admin **Theme Settings**. Signed-in admins can also edit the hero wordmark, pinned servers, and loading animation directly from the **Theme Settings** drawer on the dashboard.

> If you prefer building from source, see [Development & Build](#development--build) below.

---

### Development & Build

```bash
# Clone the repository and install locked dependencies
git clone https://github.com/PRSSTRA/komari-theme-pane.git
cd komari-theme-pane
npm ci

# Verify, build, and package the theme ZIP
npm run package
```

The archive is written to `temp/komari-theme-pane-<version>.zip` (for example `temp/komari-theme-pane-1.0.4.zip`) and can be uploaded directly in Komari Admin. For local development, point the dev server at a running Komari backend to proxy API and WebSocket traffic:

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

---

## Credits & License

- **[Komari Monitor](https://github.com/komari-monitor/komari)** — Server monitoring backend and theme ecosystem
- **[Solid Glass (`deeplethe/solid-glass`)](https://github.com/deeplethe/solid-glass)** — Physical glass surface tokens and component styling
- **Repository**: [https://github.com/PRSSTRA/komari-theme-pane](https://github.com/PRSSTRA/komari-theme-pane)
- **License**: Released under the [MIT License](./LICENSE) © 2026 **Prstra**
