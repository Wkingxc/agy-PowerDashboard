# AGY PowerDashboard — Architecture & Phase 2 Contract Specification

## 1. Overview & Hard Constraints

**AGY PowerDashboard** (`plugin.json` ID: `agy-powerdashboard`, display name: `AGY PowerDashboard`) is a clean-sheet Antigravity Desktop plugin.

- **Target Host**: Antigravity Desktop ONLY (no IDE VSIX, no CLI statusline).
- **Zero Third-Party Runtime Dependencies**:
  - Sidecar & shared modules: Node.js 20+ ESM (`.mjs`) using `node:*` built-ins only.
  - Unified panel UI & inline status bar: lightweight vanilla browser JS/CSS (no React/bundler/CDN).
  - Installer / launcher / migrator (`manage.py`): Python 3.10+ stdlib only.
- **Unified UI Architecture**:
  - One single-page web UI served by the sidecar (`sidecars/panel/ui/`) with a single top pill navigation of 6 tabs: `overview` (概览), `session` (会话), `requests` (请求), `quota` (额度), `prices` (价格), `settings` (设置).
  - Left-sidebar host entry (`host/sidebar-shell.js`) is a thin ~200-line mount shell opening the unified panel (replacing legacy multi-thousand-line Shadow DOM settings pages).
  - Settings tab uses a 2-column layout (sticky left rail with `Ctrl+F` search + 6 groups + `已修改` filter):
    1. `general` (常规与外观)
    2. `bar` (状态栏与浮窗)
    3. `usage` (用量与费用)
    4. `model` (模型检测 — Dubias fingerprinting ONLY)
    5. `accounts` (账号管理 — opt-in default-off local manual switcher)
    6. `system` (系统与维护)
  - Explicitly excluded: chat visual fluff (no user message bubbles, no compact chat CSS, no composer glow, no quota halo, no chat outline).
- **Security & Privacy**:
  - Never patch `app.asar` by default (`hostMenuPatchDesired: false` default, strictly opt-in).
  - Sidecar HTTP binds strictly to loopback (`127.0.0.1`).
  - No credentials, session cookies, or raw user prompt text in renderer payloads or persisted files.
  - CSP (`SECURITY_CSP_DIRECTIVES`) and Trusted Types safe (no `eval`, no `new Function`, no inline event handlers, DOM built via safe nodes/sanitized templates).

---

## 2. Directory Layout & Strict Phase 2 File Ownership Map

Phase 1 (Architect) freezes root manifests, `docs/ARCHITECTURE.md`, `shared/`, and `tests/contracts.test.mjs`.
Phase 2 workers MUST edit ONLY files in their assigned ownership slice.

```text
agy-PowerDashboard/
├── .gitignore                          [Phase 1 - Architect - FROZEN]
├── package.json                        [Phase 1 - Architect - FROZEN]
├── plugin.json                         [Phase 1 - Architect - FROZEN]
├── assets/
│   └── logo.svg                        [Phase 1 - Architect - FROZEN]
├── docs/
│   └── ARCHITECTURE.md                 [Phase 1 - Architect - FROZEN]
├── shared/                             [Phase 1 - Architect - FROZEN]
│   ├── constants.mjs
│   ├── paths.mjs
│   ├── preferences-schema.mjs
│   ├── api-contract.mjs
│   ├── theme-tokens.mjs
│   ├── i18n.mjs
│   └── locales/
│       ├── zh-CN.json
│       ├── en.json
│       └── zh-TW.json
├── sidecars/panel/
│   ├── sidecar.json                    [Phase 1 - Architect - FROZEN]
│   ├── main.mjs                        [Phase 2 - core-backend]
│   ├── server.mjs                      [Phase 2 - core-backend]
│   ├── telemetry/                      [Phase 2 - core-backend]
│   │   ├── log-collector.mjs
│   │   ├── session-auditor.mjs
│   │   ├── quota-tracker.mjs
│   │   └── aggregator.mjs
│   ├── services/                       [Phase 2 - core-backend]
│   │   ├── accounts-service.mjs
│   │   ├── native-i18n-service.mjs
│   │   ├── wallpaper-service.mjs
│   │   ├── migrate-service.mjs
│   │   └── debug-relaunch-service.mjs
│   ├── pricing/                        [Phase 2 - dubias-pricing]
│   │   ├── catalog.mjs
│   │   ├── calculator.mjs
│   │   └── pricing-service.mjs
│   ├── dubias/                         [Phase 2 - dubias-pricing]
│   │   ├── lmfpd.mjs                   (vendored MIT lmfpd-sdk@0.3.0, zero deps)
│   │   ├── bank.mjs
│   │   ├── scorer.mjs
│   │   └── dubias-service.mjs
│   └── ui/                             [Phase 2 - panel-ui]
│       ├── index.html                  (loads classic /app.js & /styles.css — plugin:// safe)
│       ├── app.js                      (bootstrapper concatenated into /app.js)
│       ├── state.js
│       ├── api-client.js
│       ├── styles/
│       │   ├── tokens.css
│       │   ├── layout.css
│       │   └── settings.css
│       └── views/
│           ├── overview-view.js
│           ├── session-view.js
│           ├── requests-view.js
│           ├── quota-view.js
│           ├── prices-view.js
│           └── settings-view.js
├── host/                               [Phase 2 - inline-bar]
│   ├── sidebar-shell.js                (~200-line thin host sidebar mount shell)
│   ├── inline-bar.js                   (Shadow DOM status bar + hover cards + turn footer + live sessions)
│   ├── inline-layout-engine.js         (Measured-free-gap layout engine)
│   └── inline-bar.css
├── manage.py                           [Phase 2 - core-backend]
└── tests/
    ├── contracts.test.mjs              [Phase 1 - Architect - FROZEN]
    ├── backend.test.mjs                [Phase 2 - core-backend]
    ├── dubias-pricing.test.mjs         [Phase 2 - dubias-pricing]
    ├── inline-layout.test.mjs          [Phase 2 - inline-bar]
    └── e2e-verify.test.mjs             [Phase 2 - verifier]
```

### Worker Boundaries
- **`core-backend`**: Owns `sidecars/panel/main.mjs`, `server.mjs`, `telemetry/*`, `services/*`, `manage.py`, and `tests/backend.test.mjs`. Wires `pricing-service.mjs` and `dubias-service.mjs` via clean exported factory functions (`createPricingService`, `createDubiasService`).
- **`dubias-pricing`**: Owns `sidecars/panel/pricing/*`, `sidecars/panel/dubias/*`, and `tests/dubias-pricing.test.mjs`. Exports `createPricingService(opts)` and `createDubiasService(opts)` adhering to `shared/api-contract.mjs`.
- **`panel-ui`**: Owns `sidecars/panel/ui/*`. Consumes `API_ROUTES` shapes and `shared/theme-tokens.mjs` / `shared/i18n.mjs` conventions. Must NOT modify backend files.
- **`inline-bar`**: Owns `host/*` and `tests/inline-layout.test.mjs`. Implements the measured-free-gap layout engine, inline status bar, hover cards, weekly single-ring quota, and thin sidebar mount shell.
- **`verifier`**: Owns `tests/e2e-verify.test.mjs`. Runs full test suite, verifies security/CSP/loopback invariants, checks zero third-party deps, and validates cross-module integration.

---

## 3. HTTP API Routes, `plugin://` Classic-Script Serving & Contracts

### `plugin://` Classic-Script Requirement
Antigravity Desktop loads sidecar Web UIs under a custom `plugin://` scheme where browser ES module relative imports (`<script type="module">` / `import './foo.mjs'`) are unreliable or blocked. Therefore:
- `sidecars/panel/ui/index.html` MUST load `/styles.css` and `/app.js` as **classic `<script defer src="/app.js"></script>`** (no `type="module"`).
- `sidecars/panel/server.mjs` concatenates and wraps the UI source files (`sidecars/panel/ui/state.js`, `api-client.js`, `views/*.js`, `app.js`) into a single IIFE classic script served at `GET /app.js`, and concatenates `sidecars/panel/ui/styles/*.css` at `GET /styles.css` at serve time (zero third-party bundler required).
- This guarantees identical behavior over both `plugin://` and `http://127.0.0.1:<port>`.

### Loopback & Security Headers
All routes are served on `http://127.0.0.1:<port>` (ephemeral or SDK-assigned loopback port). Every response sets:
- `Content-Type: application/json; charset=utf-8` (except `/api/wallpaper` binary `GET` and static UI assets `/`, `/app.js`, `/styles.css`)
- `Cache-Control: no-store`
- `Content-Security-Policy` from `SECURITY_CSP_DIRECTIVES`
- `X-Content-Type-Options: nosniff`
- Strict `Host` header check via `isLoopbackHost()` (rejects DNS rebinding / non-loopback requests with `403`).

| Route | Methods | Purpose | Contract Builder |
| --- | --- | --- | --- |
| `/api/metrics` | `GET` | Live inline-bar telemetry (speed, context, cache, quota, liveSessions) | `buildMetricsPayload` |
| `/api/overview` | `GET` | Aggregated usage (`?range=cycle\|today\|24h\|week\|7d\|month\|30d\|90d\|all\|custom&scope=local\|account`), `heatmap`, `topActivity`, `integrity` | `buildOverviewPayload` |
| `/api/sessions` | `GET` | Session list & active session ID | `buildSessionsPayload` |
| `/api/session-audit` | `GET` | Context composition segments & turn breakdown (`?sessionId=...`) | `buildSessionAuditPayload` |
| `/api/request-logs` | `GET` | Paginated request logs (`?page=1&pageSize=50&model=&project=&q=`) | `buildRequestLogsPayload` |
| `/api/pricing` | `GET, POST, PUT, DELETE` | Official catalog (`GET`), refresh (`POST`), save overrides (`PUT`), reset override (`DELETE`) | `buildPricingPayload` |
| `/api/dubias` | `GET, POST` | Detection state, bank metadata, optional `manualFallback` (`GET`); `{ action: 'start' \| 'stop' \| 'manual-challenges' \| 'manual-score' }` (`POST`) | `buildDubiasPayload` |
| `/api/preferences` | `GET, POST, PUT` | Read (`GET`), partial patch (`POST`), actions: `resetGroup`, `resetAll`, `export`, `import` (`PUT`) | `buildPreferencesPayload` |
| `/api/accounts` | `GET, POST` | Opt-in local manual switcher; returns `enabled: false, accounts: []` when disabled | `buildAccountsPayload` |
| `/api/native-i18n` | `GET, POST` | Host native Chinese / UI / Swarm localization & opt-in menu patch status | `buildNativeI18nPayload` |
| `/api/wallpaper` | `GET, POST, DELETE` | Serve custom wallpaper image or metadata, upload (size/MIME validated), or remove | `buildWallpaperPayload` |
| `/api/migrate` | `GET, POST` | Discover legacy `antigravity-pulse` state (`GET`) and run non-destructive migration (`POST`) | `buildMigratePayload` |
| `/api/relaunch-debug` | `GET, POST` | Probe debug port (`GET`) and trigger user-confirmed relaunch (`POST`) | `buildRelaunchDebugPayload` |
| `/api/integration` | `GET, POST` | Sidecar health, plugin version, host connection, language server discovery | `buildIntegrationPayload` |

### Dubias (`Ikaleio/dubias`) Execution Contract
- **Zero-Dependency Scoring**: Vendor MIT-licensed `lmfpd-sdk@0.3.0` as `sidecars/panel/dubias/lmfpd.mjs` and execute `loadDetector()` + `analyze()` inside a short-lived `node:worker_threads` `Worker` with `AbortController`. Renderer receives only bounded summary (`decision`, `used`, `date`, top 5 `rows`).
- **Isolated Probe Execution (No `agy` CLI dependency)**: Use the local Connect HTTP+JSON `ConversationService` (`POST http://127.0.0.1:<port>/product.v1.ConversationService/<Method>` with `Connect-Protocol-Version: 1` and CSRF headers from discovered `language_server`):
  1. `CreateConversation({ title: "Dubias Probe", tags: ["dubias-probe"], model: targetModelId, prompt: [{ text: challenge.prompt }] })` — **omit `projectId`/`environmentId`** so zero workspace files are attached.
  2. Poll `GetConversation({ conversationId })` until `state.runState === "RUN_STATE_IDLE"`.
  3. Read `PLANNER_RESPONSE` text via `LanguageServerService/GetCascadeTrajectorySteps({ cascadeId: conversationId })`; abort/reject if any tool-call steps occur.
  4. **Always** call `DeleteConversation({ conversationId })` in `finally` (on success, error, and cancel) to leave zero probe conversations behind.
- **Offline / Error Fallback**: If LS is offline or `CreateConversation` fails, return a typed error and expose `manual-challenges` (returns 3 number-only prompts) + `manual-score` (scores user-pasted answers locally via `lmfpd.mjs`).

---

## 4. Preferences Schema & Fork Defaults

Defined in `shared/preferences-schema.mjs` (`schema: 2`).

### Preserved Fork Defaults
- `barOrder`: `['speed', 'context', 'cache', 'quota']`
- `quotaDisplay`: `'weekly'` (single-ring weekly quota)
- `contextChipMode`: `'label'`
- `cacheChipMode`: `'tokens'` (`inlineCacheHit: false`)
- `defaultRange`: `'cycle'` (falls back to `'7d'` when no weekly quota window exists)
- `autoCheckUpdates`: `false` (upstream background checks disabled by default)
- `accountSwitcher`: `false` (opt-in local manual switching only)
- `hostMenuPatchDesired`: `false` (never patches `app.asar` by default)

### Settings Groups & `已修改` Filter
- Every preference declares `{ group, section, default, portable, validate }`.
- `diffFromDefaults(prefs)` compares each key via deep equality against `DEFAULT_PREFERENCES` to power the Settings rail `已修改` badge count, single-key reset button, and `恢复本组默认` action.
- Portable JSON export (`exportPortablePreferences`) emits format `agy-powerdashboard.preferences.v1` containing ONLY `portable: true` keys (excluding `hostMenuPatchDesired`, `accountSwitcher`, `autoRelaunchDebug`, and downgrading `panelWallpaper.type === 'custom'` to `'none'`).

---

## 5. Inline Status Bar — Measured-Free-Gap Layout Engine Spec

### Preserved Visual Aesthetics
- Shadow DOM `:host([data-visual-style="pill"]) .bar`: `height: 26px`, `padding: 0 7px`, `border-radius: 999px`, transparent at rest, hover `6.5%` / expanded `9.5%` foreground mix, `.chip` `padding: 1px 6px; gap: 3.5px; border-radius: 999px`, `1px x 10px` vertical chip dividers (`16%` foreground mix).
- Exact preserved dark/light palettes from `shared/theme-tokens.mjs`.

### Root Causes of Legacy Runtime `icons-only` Collapse (4 Bugs Fixed)
1. **Sticky `densityProbe` lock**: Stepping down to `icons` during a Send->Stop swap locked `startIdx` at `icons` until `rowWidth` increased by `+12px`, preventing recovery on the same window width.
2. **`reserveNativeSpace()` over-reservation**: `naturalFlexItemWidth` on flex-grow branches inflated `reserve` and crushed `--pulse-native-room` down to `~104px`.
3. **Empty flex-spacer false-negatives**: Measuring `composer.branch.children` without skipping empty zero-text/zero-SVG `flex-grow: 1` spacers made `barLeft - contentRight` appear `<= 0` despite 200px+ of open whitespace; fragile `0.5px` icon-width and `+1px` height baseline checks also tripped during streaming animations.
4. **`emptyCompact` transient flip**: Transient empty/partial polls while streaming flipped `emptyCompact = true`, forcing `icons-only`.

### Clean Measured-Free-Gap Algorithm (`host/inline-layout-engine.js`)
The new layout engine is pure, deterministic, and testable in Node.js without a browser:

1. **Measure True Painted Free Gap (Skip Empty Flex Spacers)**:
   Given the host toolbar container rect (`containerRect`), visible content-bearing left-side non-bar siblings (`leftSiblings`), and right-side fixed controls (`rightControls`):
   - Filter out hidden (`display: none`, `visibility: hidden`), out-of-flow (`position: absolute | fixed`), zero-rect, and **empty flex-spacer** elements (elements with no visible text and no SVG/img/control descendants).
   - `leftEdge = max(containerRect.left, ...leftSiblings.map(r => r.right))`
   - `rightEdge = min(containerRect.right, ...rightControls.map(r => r.left))`
   - `freeGapPx = Math.max(0, Math.floor(rightEdge - leftEdge - INLINE_LAYOUT_MIN_GAP_PX))` (`INLINE_LAYOUT_MIN_GAP_PX = 16`).
   - Do **NOT** pre-constrain `--apd-native-room` with `naturalFlexItemWidth`.

2. **5-Tier Ladder & Intrinsic Widths (`INLINE_LAYOUT_TIERS`)**:
   - `full` -> `compact` -> `dense` -> `icons-only` -> `minimal-icon` (also used when `stripMode === 'minimal'`).
   - Cache each tier's intrinsic width keyed solely by `(contentText, font, visualStyle, barOrder, barHidden)`.

3. **Hysteresis Without Sticky Lock-In (`INLINE_LAYOUT_HYSTERESIS_PX = 10`..`16`)**:
   - **Downgrade** from current tier `T` immediately when `freeGapPx < requiredWidth(T)`.
   - **Upgrade immediately** on any layout pass to the widest tier `W` where `freeGapPx >= requiredWidth(W) + hysteresisPx` (default `10px`, configurable up to `16px`), regardless of whether `rowWidth` changed.
   - Replace fragile `0.5px` icon-width / `+1px` height checks with a direct overlap check (`barRect.right <= rightEdge - 4`).

4. **Streaming, Hydration & Weekly Single-Ring Invariants**:
   - Once `hydrated === true` or the active conversation is running/streaming, NEVER flip `emptyCompact = true` on transient empty polls (reset only on conversation switch).
   - When `quotaDisplay === 'weekly'`, the quota chip ALWAYS renders a single ring (`data-ring-mode="single"`), never dual concentric rings.

5. **Scheduling**:
   Driven by `ResizeObserver` on the composer toolbar + `requestAnimationFrame` coalescing (no `setInterval` layout thrashing).

---

## 6. Migration Spec (`antigravity-pulse` -> `agy-powerdashboard`)

1. **Read-Only Discovery (`GET /api/migrate`)**:
   - Calls `discoverLegacyPulse()` from `shared/paths.mjs` to inspect:
     - Windows: `%LOCALAPPDATA%\AntigravityPulse\preferences.json`, `settings.json`
     - macOS: `~/Library/Application Support/AntigravityPulse/...`
     - Linux: `$XDG_DATA_HOME/AntigravityPulse/...`
     - Sidecar data (`~/.gemini/antigravity/sidecar_data/antigravity-pulse/panel/data/`): `usage-v1/`, `history-v1/`, `insights-cache-v1/`, `pricing-catalog-v1.json`, `quota-snapshots-v1.json`, `wallpaper`
     - Plugin install dir: `~/.gemini/config/plugins/antigravity-pulse`
   - Never modifies or deletes any legacy file.

2. **One-Click Migration (`POST /api/migrate` or `python manage.py migrate`)**:
   - Gated by atomic sentinel `.migrated-from-pulse-v1.json` in `platformPaths().dataDir` (skip existing target files & symlinks).
   - Parses legacy `preferences.json` through `mapLegacyPreferences()` (deriving `cacheChipMode` from `inlineCacheHit` if absent) and writes to `AGYPowerDashboard/preferences.json` (`schema: 2`).
   - Migrates only safe `settings.json` keys (`inline`, `mode`, `enabled`, `appResources`, `profile`); never copies `managedLaunch`.
   - Copies sidecar data preserving exact relative paths and `<sha256>` bucket directory names: `usage-v1/`, `history-v1/`, `insights-cache-v1/`, `pricing-catalog-v1.json`, `quota-snapshots-v1.json`.
   - Explicitly **skips** transient/runtime files: `active-sidecar.json`, `debug-relaunch-guard.json`, `debug-relaunch-worker.log`, `integration-state.json`, `updates/`, `*.tmp`, `*-journal`.
   - If a legacy custom wallpaper exists and passes MIME/size validation (`<= 8 MB`, PNG/JPEG/WebP), copies it into `AGYPowerDashboard/wallpapers/` and increments `panelWallpaper.rev`.
   - Returns `{ legacyFound, migrated, importedKeys, skippedKeys, wallpaperCopied, dataCopied: { usageFiles, historyFiles, insightsFiles, pricingCatalog, quotaSnapshots, settings } }`.

---

## 7. Security, Privacy & Compliance Boundaries

- **No `app.asar` Modification by Default**: Installation (`manage.py install`) registers the plugin in `~/.gemini/config/plugins/agy-powerdashboard` and configures sidecar entrypoints without mutating Antigravity's `app.asar`.
- **Loopback-Only Sidecar**: HTTP server listens exclusively on `127.0.0.1` and rejects non-loopback `Host` headers.
- **No Sensitive Data Leakage**: Request logs store only metadata (timestamp, model, project hash/name, token counts, duration, estimated cost). Raw prompts, assistant text, API keys, and auth tokens are never persisted or exposed to the panel UI.
- **Dubias Privacy**: Dubias sends only standardized numeric benchmark prompts without attaching conversation context; statistical scoring runs locally in the sidecar.
- **Account Switcher Compliance**: Disabled by default (`accountSwitcher: false`). When explicitly enabled by the user, supports local manual switching of user-managed profiles only; never scrapes, harvests, or transmits credentials.
