# Repository guide

## Stack and architecture

This theme uses TypeScript in strict mode, Preact, `@preact/signals`, Vite 8, and Tailwind CSS v4. Keep runtime state in Signals and keep Komari protocol handling separate from rendering.

The source tree is organized by responsibility:

- `src/core/`: shared contracts, Signals state, preferences, routing, history, telemetry, and the Komari API adapter in `src/core/komari.ts`.
- `src/data/`: static lookup tables. These are the only source modules exempt from the 400-line business-module limit.
- `src/canvas/`: Slats, loading, network, detail, and world-map renderers.
- `src/ui/`: shared primitives, icons, floating UI, and tactile interactions.
- `src/features/header/`, `overview/`, `nodes/`, `auth/`, `drawer/`, `detail/`, and `mobile/`: feature-owned UI and state machines.
- `src/dev/loader-preview.ts`: development-only preview code. It must remain behind `import.meta.env.DEV` and must tree-shake out of production builds.
- `src/app/`: application-level error handling.
- `src/App.tsx`: root composition.
- `src/main.ts`: production entry point and development-preview bootstrap.
- `tests/`: Vitest contract, logic, interaction, and integration coverage.

Do not add new business modules above 400 lines. Prefer extending the existing responsibility boundary over creating a second abstraction for the same concern.

## Verification

Use the narrow command while iterating and the full gate before release:

- `npm run typecheck`: strict TypeScript (`tsc --noEmit`).
- `npm run lint`: Oxlint.
- `npm run check`: source, DOM, Solid Glass, Canvas, and Komari design contracts.
- `npm test` or `vitest run`: all Vitest tests.
- `npm run verify`: typecheck, lint, design contracts, tests, production build, and `--dist` gates.
- `npm run package`: rerun the full verification and create the Komari release archive under `temp/`.

The `--dist` gate requires zero development-preview markers, no more than 346 KB total JavaScript in `dist/assets/`, and at least two non-empty lazy chunks outside the main bundle.

## Frozen Solid Glass contracts

- Never modify `src/solid-glass.css` except for a deliberate upstream upgrade with its pinned hash updated in the same change. Keep the calibrated `preset=03011202011` in `src/solid-glass-theme.css`; place local overrides in `src/pane.css`.
- Components must not use arbitrary pixel radii (`rounded-[…]`). The sole exception is `rounded-[1.5px]` on 6 px or 7 px status/legend dots.
- `.sg-spec-shell` surfaces use `bg-card`, never `glass-panel`.
- Canvas edge fades must save the context, set `globalCompositeOperation = 'destination-out'`, call `fillEasedVignette()`, and restore the context on every fill path.
- Switches expose `data-checked` only while selected and always expose a boolean-string `aria-checked`. Tooltips use `data-tooltip` and must not remove JSX-owned `title` attributes at runtime. Preserve the sibling relationship between `.sg-tactile-label` and its preceding target control.

## Komari host contracts

- `index.html` keeps `<title>Komari Monitor</title>`, the `A simple server monitor tool.` description, a bare `<body>`, and the first-paint theme/language script.
- Preserve `Powered by Komari Monitor.` and the semantic classes `km-layout`, `km-navbar`, `km-main`, `km-footer`, `km-node-display`, `km-node-card`, `km-node-badge`, `km-ui-table`, and `km-ui-table-row`.
- Keep the two-layer native dialog structure. Never flatten the outer native `<dialog>` and inner content container:
  - `#auth-modal.sg-native-dialog[closedby="any"]` contains `form#auth-dialog[method="dialog"][data-slot="dialog-content"].km-login-dialog.bg-popover`.
  - `#detail-modal.sg-native-dialog[closedby="any"]` contains `div#detail-dialog[data-slot="dialog-content"].km-page-instance.bg-popover`.
  - `#managed-drawer.sg-native-dialog` contains `aside#managed-drawer-panel[data-slot="drawer-content"].bg-popover`.
- Komari owns `/admin` and `/terminal`. Managed settings are saved only through `/api/admin/theme/settings`.
- Private-site data, pricing fields (`price`, `billingAmount`, `expireDays`), and `expiring` events render only when `loggedIn === true`.
- Keep `komari-theme.json` field names, types, defaults, mappings, and version compatibility intact, including `cards → card` and `standard → comfortable` normalization.
- Preserve the existing storage contracts: `komari-pane-preferences` (including legacy snapshot migration), `komari-pane-cached-loading-effect`, `appearance`, and `language`.
- Keep `?loader=preview`, `preview-node-1`, and all preview helpers isolated in `src/dev/loader-preview.ts`; production output must contain neither `preview-node-1` nor `loader-preview`.
