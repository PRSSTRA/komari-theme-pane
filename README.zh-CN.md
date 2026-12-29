<p align="center">
  <img src="./public/favicon.svg" width="88" height="88" alt="Komari Pane 图标">
</p>

<h1 align="center">Komari Pane</h1>

<p align="center">面向 Komari Monitor 的 Solid Glass 风格监控主题，将实时探针状态、点阵世界地图与可分享节点详情整合于同一面板。</p>

<p align="center">
  <a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/PRSSTRA/komari-theme-pane/releases"><img src="https://img.shields.io/badge/version-v1.0.6-18181b?style=flat-square" alt="版本 v1.0.6"></a>
  <a href="https://github.com/deeplethe/solid-glass"><img src="https://img.shields.io/badge/Solid%20Glass-3--Tier%20Materiality-3f3f46?style=flat-square" alt="Solid Glass 三层玻璃材质"></a>
  <a href="https://github.com/komari-monitor/komari"><img src="https://img.shields.io/badge/Komari%20Monitor-Theme-52525b?style=flat-square" alt="Komari Monitor 主题"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-63ba89?style=flat-square" alt="MIT 开源协议"></a>
</p>

![Komari Pane 桌面端深浅主题与移动端并排首页预览](./preview.png)

**Komari Pane** 基于 TypeScript、Preact、Vite、Tailwind CSS v4 与 **Solid Glass** 设计系统构建，面向 [Komari Monitor](https://github.com/komari-monitor/komari) 提供桌面端与移动端自适应的深浅监控面板，涵盖全球节点分布、动态网络吞吐、当前异常、事件记录以及负载与多轨 Ping 历史诊断。

## 核心亮点

| 特性 | 说明 |
|---|---|
| 探针在线状态与自定义刷新 | 导航栏状态胶囊显示在线节点数、遥测连接状态和当前异常数。展开后可查看事件记录，选择 `1s / 2s / 5s / 10s / 暂停` 预设、设置 `1–60s` 自定义间隔或立即刷新。切至后台时自动暂缓，回到前台立刻补刷。 |
| Solid Glass 三层玻璃材质 | 支持深色 / 浅色 / 跟随系统切换、中英双语切换、低透明高性能模式，并内置常见机房地区矢量国旗。 |
| 点阵式全球节点分布 | 地图支持实时太阳晨昏线、同区节点聚合 / 微散开显示，点击节点可直接打开详情诊断。导航栏独立显示本地时区时钟。 |
| 动态遥测与可分享详情 | 首页与详情页网络速率图均采用动态量程坐标轴；节点详情支持独立直达链接（`/instance/<uuid>`）、刷新保持与一键复制，并提供 CPU / 内存负载历史与多轨 Ping 延迟和丢包可视化。 |
| 多视图布局与双层配置体系 | 提供卡片与列表视图、紧凑 / 标准 / 宽松三档布局密度与多维筛选排序；站长可在后台配置全站默认值，访客可在浏览器本地自由覆盖并一键恢复站点默认。 |
| 移动端体验 | 提供浮动底部导航栏与底部抽屉。移动端默认在主页合并概览与节点，也可由站长设置为分栏。移动端默认隐藏顶部标语，桌面端与移动端均可在主题配置中切换。 |

## 界面预览

| 列表视图（浅色主题） | 主题配置抽屉 |
|---|---|
| ![浅色主题列表视图](./docs/table-view.png) | ![主题配置抽屉](./docs/theme-settings.png) |
| **节点详情 · 负载与网络历史** | **节点详情 · 多轨 Ping 延迟** |
| ![节点详情负载与网络历史](./docs/detail-load.png) | ![节点详情多轨 Ping 延迟](./docs/detail-ping.png) |
| **移动端首页** | **移动端底部抽屉 · 详情与主题配置** |
| ![移动端深浅主题首页](./docs/mobile-home.png) | ![移动端节点详情与主题配置底部抽屉](./docs/mobile-sheet.png) |

## 快速安装

### 方式一：Komari 主题商城安装（推荐）

1. 登录你的 Komari Monitor 管理后台，进入 **主题管理（Theme Management）**。
2. 在 **Komari 主题商城** 中找到 **Pane**，直接安装并启用。

### 方式二：从 GitHub Releases 手动上传

1. 前往 [GitHub Releases](https://github.com/PRSSTRA/komari-theme-pane/releases) 下载打包产物 `komari-theme-pane-<版本号>.zip`。
   请勿下载 GitHub 自动生成的 `Source code (zip)` 或 `Source code (tar.gz)` 源码归档，也无需解压。
2. 登录你的 Komari Monitor 管理后台，进入 **主题管理（Theme Management）**。
3. 上传该 ZIP 包并启用 **Pane**。

## 快速上手

1. 启用主题后打开站点首页，即可查看全球节点地图、网络与流量及服务器列表。在节点工具栏的「显示项」中切换卡片与列表视图并选择显示字段。
2. 点击导航栏的 **探针状态胶囊**，可查看在线 / 高载 / 离线节点统计、最近同步时间、当前异常与事件记录。点击事件可打开节点详情，也可点击「立即刷新」，或切换 `1s / 2s / 5s / 10s / 暂停` 与自定义 `1–60` 秒刷新间隔。
3. 点击右上角 **主题配置**（移动端在底部导航栏），可在浏览器本地调整顶部标语、导航栏时钟、布局密度、首页模块显隐与低透明模式，并随时点击「恢复站点默认」。
4. 管理员可在 Komari 后台 **主题配置** 中统一设置全站默认值；登录后也可在首页 **主题配置** 抽屉内直接编辑顶部标语与置顶服务器并实时保存。

## 配置说明

站点托管字段由 `komari-theme.json` 定义并在 Komari 后台生效；访客展示偏好与自定义刷新间隔保存在浏览器本地（`komari-pane-preferences`），不影响站点全局配置。费用与到期时间仅在登录后展示，并保留私有站点访问限制。

| 配置键 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `hero_title` | `string` | `Komari Pane` | 显示在首页顶部的自定义标语。 |
| `featured_nodes` | `nodes` | `[]` | 置顶显示在首页节点列表最前的服务器。 |
| `site_notice` | `richtext` | `""` | 首页公告栏，支持纯文本与 `<a>`、`<strong>` 等基础标签，留空则隐藏。 |
| `featured_ping_tasks` | `pingtasks` | `[]` | 节点已绑定的重点 Ping 线路按选择顺序优先展示。 |
| `default_view` | `select` | `cards` | 默认节点视图（`cards` 或 `table`）。 |
| `default_density` | `select` | `standard` | 默认布局密度（`compact`、`standard` 或 `roomy`）。 |
| `default_show_map` | `switch` | `true` | 默认显示全球节点分布地图。 |
| `default_show_network` | `switch` | `true` | 默认显示网络与流量面板。 |
| `default_show_events` | `switch` | `true` | 默认在探针状态菜单中显示事件记录。 |
| `default_show_terminator` | `switch` | `true` | 地图可见时默认标出太阳晨昏线。 |
| `default_mobile_overview_inline` | `switch` | `true` | 移动端默认合并概览与节点为主页。关闭后，若有概览内容，底部导航分为「节点」和「概览」。 |
| `default_show_wordmark` | `switch` | `true` | 桌面端默认显示首页顶部标语。 |
| `default_mobile_show_wordmark` | `switch` | `false` | 移动端默认显示首页顶部标语（默认关闭，即隐藏）。 |
| `default_refresh_interval` | `number` | `2` | 实时探针默认拉取间隔（`1–60` 秒），设为 `0` 表示默认暂停。 |

## 本地开发与自行构建

环境要求：Node.js `^20.19.0` 或 `>=22.12.0`。

```bash
# 克隆仓库并安装锁定依赖
git clone https://github.com/PRSSTRA/komari-theme-pane.git
cd komari-theme-pane
npm ci

# 运行设计契约校验与生产构建
npm run verify

# 校验、构建并打包可上传的主题 ZIP
npm run package
```

`npm run package` 会在 `temp/komari-theme-pane-<版本号>.zip`（例如 `temp/komari-theme-pane-1.0.6.zip`）生成发布包，可直接上传至 Komari 后台启用。

如需本地联调预览，可将开发服务器的 API 与 WebSocket 代理到可访问的 Komari 实例：

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

## 致谢与开源协议

- **[Komari Monitor](https://github.com/komari-monitor/komari)** — 服务器监控后端与主题生态
- **[Solid Glass (`deeplethe/solid-glass`)](https://github.com/deeplethe/solid-glass)** — 物理玻璃材质设计令牌与组件规范
- **开源协议**：基于 [MIT License](./LICENSE) 发布 (c) 2026 Prstra
