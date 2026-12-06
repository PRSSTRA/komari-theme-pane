<p align="center">
  <img src="./public/favicon.svg" width="88" height="88" alt="Komari Pane icon">
</p>

<h1 align="center">Komari Pane</h1>

<p align="center">A Solid Glass dashboard theme for Komari Monitor combining live probe telemetry, a dot-matrix world map, and shareable node diagnostics in one workspace.</p>

<p align="center">
  <a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/PRSSTRA/komari-theme-pane/releases"><img src="https://img.shields.io/badge/version-v1.0.5-18181b?style=flat-square" alt="Version v1.0.5"></a>
  <a href="https://github.com/deeplethe/solid-glass"><img src="https://img.shields.io/badge/Solid%20Glass-3--Tier%20Materiality-3f3f46?style=flat-square" alt="Solid Glass 3-Tier Materiality"></a>
  <a href="https://github.com/komari-monitor/komari"><img src="https://img.shields.io/badge/Komari%20Monitor-Theme-52525b?style=flat-square" alt="Komari Monitor Theme"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-63ba89?style=flat-square" alt="License MIT"></a>
</p>

![Komari Pane dark and light desktop dashboard alongside mobile responsive view](./preview.png)

**Komari Pane** is built with vanilla JavaScript, Vite, Tailwind CSS v4, and the **Solid Glass** design system for [Komari Monitor](https://github.com/komari-monitor/komari). It brings global node status, real-time network throughput, event alerts, and historical load and Ping charts into a single dark/light adaptive panel across desktop and mobile viewports.

## Highlights

| Highlight | What it delivers |
|---|---|
| Live Probe Status & Custom Refresh | Top-left status pill displays online/total node counts and connection state, with `1s / 2s / 5s / 10s / Pause` presets, custom `1–60s` intervals, one-click manual refresh, and automatic background-tab suspension with instant foreground catch-up. |
| Solid Glass 3-Tier Materiality | Dark, Light, and System modes, Chinese and English UI, a reduced-transparency performance mode, and built-in vector region flags. |
| Dot-Matrix Global Topology | Interactive world map with a live solar terminator, local-timezone clock, cluster/spread overlap strategies, and click-through to node details. |
| Live Telemetry & Shareable Diagnostics | Dynamic-axis aggregate and per-node network throughput charts, direct node URLs (`/instance/<uuid>`) with refresh persistence and one-click link copy, CPU/RAM load history, and multi-track Ping latency with packet-loss markers. |
| Multi-View Layout & Two-Tier Settings | Card and table views, Compact / Standard / Roomy densities, group/search/online filtering and sorting, site-wide managed defaults in Komari Admin, and visitor-local browser overrides with one-click reset. |
| Mobile Touch Support | Adaptive mobile layout with a floating bottom navigation bar, swipeable overview carousel, bottom sheets, and a mobile-default hidden hero wordmark (toggleable on both desktop and mobile). |

## Screenshots

| Table View (Light) | Theme Settings Drawer |
|---|---|
| ![Table view in light theme](./docs/table-view-en.png) | ![Theme settings drawer](./docs/theme-settings-en.png) |
| **Node Details: Load & Network** | **Node Details: Multi-Track Ping** |
| ![Node load and network history](./docs/detail-load-en.png) | ![Node multi-track Ping latency](./docs/detail-ping-en.png) |
| **Mobile Home & Overview Carousel** | **Mobile Bottom Sheets: Details & Theme Settings** |
| ![Mobile home view in dark and light themes](./docs/mobile-home-en.png) | ![Mobile node details and theme settings bottom sheets](./docs/mobile-sheet-en.png) |

## Quick Install

### Option 1: Komari Theme Store (Recommended)

1. Sign in to your Komari Monitor admin panel and open **Theme Management**.
2. Find **Pane** in the Komari Theme Store, install it, and activate it.

### Option 2: Manual Upload from GitHub Releases

1. Download the packaged release archive `komari-theme-pane-<version>.zip` (for example, `komari-theme-pane-1.0.5.zip`) from [GitHub Releases](https://github.com/PRSSTRA/komari-theme-pane/releases).
   Do not download GitHub's auto-generated `Source code (zip)` or `Source code (tar.gz)` archives, and do not extract the ZIP.
2. Sign in to your Komari Monitor admin panel and open **Theme Management**.
3. Upload the ZIP archive and activate **Pane**.

## Quick Start

1. Open your Komari Monitor homepage after activating **Pane** to view live telemetry across the topology map, network panel, live events, and server list.
2. Click the top-left **Probe Status** pill to inspect online/high-load/offline counts, trigger an immediate refresh, switch between `1s / 2s / 5s / 10s / Pause`, or enter a custom `1–60s` interval.
3. Click **Theme** in the top-right bar (or in the mobile bottom dock) to adjust local display preferences (hero wordmark, overview merge, view, density, refresh interval, panel visibility, and reduced transparency), or restore site defaults in one click.
4. For site-wide defaults, configure **Pane Theme Settings** in Komari Admin; signed-in admins can also edit the hero wordmark, pinned servers, and loading animation directly inside the dashboard **Theme** drawer.

## Configuration

Site-wide defaults are managed through `komari-theme.json` in Komari Admin. Visitors can override display and refresh preferences locally in their browser (`komari-pane-preferences`) without modifying site-wide settings. Billing details are shown only to signed-in sessions, and private-site boundaries are preserved.

| Key | Type | Default | Description |
|---|---|---|---|
| `hero_title` | `string` | `Komari Pane` | Custom wordmark displayed at the top of the homepage. |
| `featured_nodes` | `nodes` | `[]` | Servers pinned to the top of the node list. |
| `site_notice` | `richtext` | `""` | Optional announcement strip (plain text and basic HTML such as `<a>` and `<strong>`; hidden when empty). |
| `featured_ping_tasks` | `pingtasks` | `[]` | Priority Ping routes displayed first in selection order on matching nodes. |
| `default_view` | `select` | `cards` | Default node view (`cards` or `table`). |
| `default_density` | `select` | `standard` | Default layout density (`compact`, `standard`, or `roomy`). |
| `default_show_map` | `switch` | `true` | Show the global node map by default. |
| `default_show_network` | `switch` | `true` | Show the network and traffic panel by default. |
| `default_show_events` | `switch` | `true` | Show the live events panel by default. |
| `default_show_terminator` | `switch` | `true` | Show the solar day–night terminator on the map by default. |
| `default_mobile_overview_inline` | `switch` | `true` | Merge overview and nodes into one Home view on mobile and collapse narrow desktop overview into a carousel by default. |
| `default_show_wordmark` | `switch` | `true` | Show the homepage hero wordmark on desktop by default. |
| `default_mobile_show_wordmark` | `switch` | `false` | Show the homepage hero wordmark on mobile by default (hidden when `false`). |
| `default_refresh_interval` | `number` | `2` | Default live telemetry polling interval in seconds (`1–60`), or `0` to pause by default. |
| `loading_effect` | `select` | `drive` | Global loading sweep style (`drive`, `blade`, `radar`, `ripple`, `chart`, or `telemetry`). |

## Development & Build

Requires Node.js `^20.19.0` or `>=22.12.0`.

```bash
# Clone the repository and install locked dependencies
git clone https://github.com/PRSSTRA/komari-theme-pane.git
cd komari-theme-pane
npm ci

# Run design checks and production build
npm run verify

# Build and package the uploadable theme archive
npm run package
```

`npm run package` outputs `temp/komari-theme-pane-<version>.zip` (for example, `temp/komari-theme-pane-1.0.5.zip`), ready to upload in Komari Admin.

To run the local dev server proxied against a reachable Komari instance:

```bash
VITE_API_TARGET=http://127.0.0.1:25774 npm run dev
```

## Credits & License

- **[Komari Monitor](https://github.com/komari-monitor/komari)** — Server monitoring backend and theme ecosystem
- **[Solid Glass (`deeplethe/solid-glass`)](https://github.com/deeplethe/solid-glass)** — Physical glass surface tokens and component styling
- **License**: Released under the [MIT License](./LICENSE) (c) 2026 Prstra
