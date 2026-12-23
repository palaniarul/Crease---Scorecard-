# Phase 6 Implementation Report — PWA Update Safety, Offline Fonts & Safe Area

**Date:** 2026-12-22  
**Scope:** Phase 6 only (`B7.1`, `B7.2`, `B7.3`, `B7.4`, `I6.1`, `I7.1`, `I7.2`) across Gates `6A`–`6F`  
**Status:** Complete — awaiting user review (no further phases started)

---

## 1. Repository State & Baseline
- **Git status / branch / commit hash:** `.git` directory is not present in this workspace container (`git status -sb`, `git rev-parse HEAD`, `git log -n 1 --oneline` returned `fatal: not a git repository`). No git history operations were performed.
- **Dependencies:** Zero dependencies added or upgraded (`vite-plugin-pwa`, `vite`, `react`, `dexie`, `typescript` already installed).
- **Schema preservation:**
  - IndexedDB schema unchanged: **Dexie v2** (`this.version(2).stores(...)`, native IndexedDB version `20`).
  - Backup JSON schema unchanged: **`LATEST_BACKUP_SCHEMA_VERSION = 3`**.
- **Scope boundary:** Common Player / Both-er functionality was **NOT** designed or implemented. Player identity, team membership, scoring engine, match rules, and Phase 5 career-statistics/query optimizations were untouched.

---

## 2. Files Added & Modified

| Action | Path | Gate / Requirement |
|---|---|---|
| Added | `src/utils/pwa.ts` | `B7.1`, `B7.3`, `I6.1` — Pure unit-testable helpers for SW dev gating, active-match detection, reactive standalone detection, session-scoped install-guide dismissal, and best-effort persistent storage |
| Added | `src/hooks/usePWAUpdate.ts` | `B7.1` — Prompt-only SW registration gated by `VITE_PWA_DEV`, non-blocking defer state, error resilience, no auto-reload |
| Added | `src/components/PWAUpdateBanner.tsx` | `B7.1` — Non-blocking update notification with `Later`/`Update later`, dismiss button, and `ConfirmModal` guard when any persisted match is active |
| Added | `tests/phase6.test.ts` | `6F` — 14 Phase 6 unit & configuration regression tests |
| Modified | `vite.config.ts` | `B7.1`, `B7.2`, `I7.1`, `I7.2` — `loadEnv` + `VITE_PWA_DEV` gating (default `false`), `registerType: 'prompt'`, `manifest.orientation: 'any'`, `workbox.navigateFallbackDenylist`, `StaleWhileRevalidate` for Google Fonts CSS, `maxEntries: 60` for font files |
| Modified | `src/main.tsx` | `B7.1` — Removed unconditional `registerSW({ immediate: true })` |
| Modified | `src/App.tsx` | `B7.1`, `I6.1` — Mounted `<PWAUpdateBanner hasActiveMatch={hasActiveMatch} />` using persisted `matches` status (`live` \| `innings-break`), triggered fire-and-forget `requestPersistentStorageOnce()` on mount |
| Modified | `src/hooks/usePWAInstall.ts` | `B7.3` — Reactive `matchMedia('(display-mode: standalone)')` subscription with cleanup (plus legacy `addListener`/`removeListener` fallback), `navigator.standalone` check, accurate `isInstalled` semantics, session-scoped guide dismissal |
| Modified | `src/components/PWAInstallButton.tsx` | `B7.3` — Hidden in standalone/installed mode, dismissible fallback guide suppressed for the current session on compact Dashboard mount while remaining explicitly accessible from Data Settings |
| Modified | `src/components/DataSettingsView.tsx` | `B7.3` — Hides the entire `Install Offline App` row when already running in standalone/installed mode |
| Modified | `src/components/LayoutShell.tsx` | `B7.4` — Moved `h-12 md:h-14` to inner flex container and applied `pt-safe` to outer `<header>` without double-counting inset padding |
| Modified | `.env.example` | `B7.1` — Documented `VITE_PWA_DEV="false"` |
| Added | `docs/audit/phase-6-implementation-report.md` | `6F` — This report |

---

## 3. Gate-by-Gate Implementation Summary

### Gate 6A — `B7.1`: Safe Service-Worker Update Behaviour
- **Development default:** `vite.config.ts` now reads `loadEnv(mode, process.cwd(), '')` and computes `enablePwaDev = env.VITE_PWA_DEV === 'true' || process.env.VITE_PWA_DEV === 'true'`. `devOptions.enabled` defaults to `false`.
- **Runtime registration gate:** `src/main.tsx` no longer registers any service worker unconditionally. `usePWAUpdate` calls `shouldRegisterServiceWorker(import.meta.env.DEV, import.meta.env.VITE_PWA_DEV)`, so in development mode `registerSW` is skipped completely unless `VITE_PWA_DEV === 'true'`.
- **Prompt-only activation:** `registerType: 'prompt'` with `immediate: false` inside `registerSW`. Generated `dist/sw.js` only invokes `self.skipWaiting()` upon receiving `{ type: 'SKIP_WAITING' }` (no automatic `skipWaiting()` or `clientsClaim()`).
- **Non-blocking notification & active-match safety:**
  - `hasActiveMatch` is derived from persisted `matches.some(m => m.status === 'live' || m.status === 'innings-break')` in `src/App.tsx` — NOT solely from `activeView === 'live'`. Navigating away to Dashboard, Stats, Teams, or Data while a match is live or at innings break still enforces active-match safety.
  - `PWAUpdateBanner` renders a compact inline card inside `<main>` (never overlapping bottom navigation or scoring buttons), displays contextual copy when a match is in progress, and provides `Update now`, `Update later`/`Later`, and dismiss (`X`).
  - Clicking `Update now` while `hasActiveMatch` is `true` opens `ConfirmModal` (`"Update during active match?"`) requiring explicit second confirmation (`"Reload & Update"` vs `"Keep Scoring"`) before calling `applyUpdate()`.
  - Registration errors (`onRegisterError`), synchronous throws, and rejected `updateServiceWorker(true)` promises surface gracefully as inline text without crashing the app.

### Gate 6B — `B7.2`: Offline Google Fonts Caching
- Verified `index.html` loads Google Fonts from `https://fonts.googleapis.com/css2?family=Barlow+Condensed...&family=DM+Sans...&family=JetBrains+Mono...` and font binaries from `https://fonts.gstatic.com`.
- Updated `vite.config.ts` runtime caching rules (and verified compiled output in `dist/sw.js`):
  - `google-fonts-cache`: `/^https:\/\/fonts\.googleapis\.com\/css2?\b/i`, `StaleWhileRevalidate`, `maxEntries: 20`, `maxAgeSeconds: 31536000` (1 year), `statuses: [0, 200]`.
  - `gstatic-fonts-cache`: `/^https:\/\/fonts\.gstatic\.com\/s\/.*\.(?:woff2?|ttf|otf)(?:\?.*)?$/i`, `CacheFirst`, `maxEntries: 60`, `maxAgeSeconds: 31536000` (1 year), `statuses: [0, 200]`.
- Note: First-ever offline font availability is **not** claimed; fonts must be fetched online at least once before they can be served from cache offline.

### Gate 6C — `B7.3`: Reactive Standalone/Install-State Guidance
- `getStandaloneState` safely checks `navigator.standalone === true` (iOS Safari) and `matchMedia('(display-mode: standalone)').matches`.
- `subscribeStandaloneChange` listens to `change` events via `addEventListener`/`removeEventListener` with `addListener`/`removeListener` fallback and cleans up listeners on unmount.
- Preserved `beforeinstallprompt` and `appinstalled` handlers. Firing `beforeinstallprompt` or dismissing the fallback guide does **not** mark the app as installed.
- Fallback install guide includes explicit `"Dismiss for session"` action (persisted in `sessionStorage` key `crease_install_guide_dismissed` wrapped in `try/catch`). Dismissing suppresses the compact Dashboard trigger for the current session while leaving manual access available from `Data -> Install Offline App` when not installed.
- When `isStandalone || isInstalled` is `true`, both `PWAInstallButton` and the `DataSettingsView` `"Install Offline App"` row are hidden.

### Gate 6D — `B7.4`: Safe-Area Header Layout
- Updated `src/components/LayoutShell.tsx`:
  - Outer `<header>` now uses `sticky top-0 z-30 pt-safe border-b ...` (no fixed height on outer element, preventing inset double-counting or content clipping).
  - Inner flex `<div>` now owns `h-12 md:h-14` (`48px` mobile, `56px` desktop).
  - Preserved desktop active-nav underline (`-bottom-[17px]`), backdrop blur, borders, and 3-zone layout verbatim.
- `index.html` already includes `viewport-fit=cover` and `.pt-safe` uses `padding-top: env(safe-area-inset-top, 0px)`.

### Gate 6E — `I6.1`, `I7.1`, `I7.2`: Persistent Storage, Manifest Orientation & Navigation Fallback
- **`I6.1` Best-effort persistent storage:** `requestPersistentStorageOnce()` feature-detects `navigator.storage.persist`, guards against repeat requests in the same session, returns structured statuses (`granted | denied | unsupported | error | already-requested`), treats `false` as a normal browser decision, never throws, and is invoked fire-and-forget in `useEffect` without blocking startup or match writes. Persistence is not claimed to be guaranteed.
- **`I7.1` Manifest orientation:** Set `orientation: "any"` in `vite.config.ts` and verified compiled `dist/manifest.webmanifest` retains all existing metadata and all 3 icon definitions.
- **`I7.2` Navigation fallback safety:** Added `navigateFallbackDenylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/]` alongside `navigateFallback: '/index.html'`, keeping root `/` and client-side routes falling back to `/index.html` while excluding API-like paths and static asset filenames with extensions.

---

## 4. Automated Verification Results

| Command | Exit Code | Result |
|---|---|---|
| `npx tsx --test --test-reporter=spec tests/*.test.ts` | `0` | **163 passed, 0 failed, 0 cancelled, 0 skipped** across **46 suites** (`7838.4 ms`) — includes 14 new Phase 6 tests + all 149 Phase 1–5 scoring, recovery, backup/restore, rules, and career-stats/query tests |
| `lint_applet` (`tsc --noEmit`) | `0` | **0 errors** |
| `compile_applet` (Vite production build) | `0` | **Build succeeded** (`dist/manifest.webmanifest` and `dist/sw.js` generated & inspected) |

*(Note: During initial verification, 3 TypeScript/regex issues were caught in the newly written `tests/phase6.test.ts` — `'setup'` not in `MatchStatus`, closure narrowing for mock listener, and multiline `version(2).stores(` / `LATEST_BACKUP_SCHEMA_VERSION` location in `src/utils/backup.ts` — all fixed in `tests/phase6.test.ts` before the clean final run above.)*

### Inspected Build Artifacts
- **`dist/manifest.webmanifest`:** `{"name":"Crease — Cricket Scorecard","display":"standalone","orientation":"any","start_url":"/","icons":[3 icons]}`.
- **`dist/sw.js`:**
  - Message-only `SKIP_WAITING` listener (no auto `skipWaiting()` / `clientsClaim()`).
  - `NavigationRoute` bound to `/index.html` with `denylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/]`.
  - `StaleWhileRevalidate` on `/^https:\/\/fonts\.googleapis\.com\/css2?\b/i` (`google-fonts-cache`, `maxEntries: 20`, `maxAgeSeconds: 31536e3`, `statuses: [0, 200]`).
  - `CacheFirst` on `/^https:\/\/fonts\.gstatic\.com\/s\/.*\.(?:woff2?|ttf|otf)(?:\?.*)?$/i` (`gstatic-fonts-cache`, `maxEntries: 60`, `maxAgeSeconds: 31536e3`, `statuses: [0, 200]`).

---

## 5. Browser / PWA Verification Matrix

Isolated headless Chromium sessions (`playwright-cli`) were used against the dev server (restarted after `vite.config.ts` update) and a short-lived local `vite preview` server serving `dist/` (cleaned up on exit).

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Dev SW registration disabled by default (`VITE_PWA_DEV` unset) | **PASS** | `http://localhost:3000/` returned `devSwCount: 0` |
| 2 | Dev SW enabled only when `VITE_PWA_DEV=true` | **PASS (unit/config)** | Verified via `tests/phase6.test.ts` (`isPwaDevEnabled`, `shouldRegisterServiceWorker`, `vite.config.ts` inspection); not booted with `VITE_PWA_DEV=true` live in browser |
| 3 | Production preview registers SW with prompt activation (no auto-reload) | **PASS** | `dist/` preview on `:4173` returned `swCount: 1`, `state: "activated"`, `0` console errors/warnings; `dist/sw.js` contains message-only `SKIP_WAITING` handler |
| 4 | Defer update while continuing active match | **NOT VERIFIED (live SW update cycle)** | Verified via pure logic tests (`hasActiveMatches`, `shouldRequireActiveMatchConfirm`) and component code review; triggering a two-version SW rollout inside the single preview build was not simulated |
| 5 | Explicit user action required before applying update | **PASS (code + SW artifact)** | `registerType: 'prompt'`, `immediate: false`, `ConfirmModal` required when `hasActiveMatch` is `true`, no auto-reload on `controllerchange` |
| 6 | Match data intact across update | **NOT VERIFIED (live SW update cycle)** | IndexedDB v2 schema untouched and backup/recovery regression suite passing (`163/163`) |
| 7 | SW registration/update errors do not crash app | **PASS (code review)** | Wrapped in `try/catch` + `onRegisterError` state + safe rejected promise handling in `usePWAUpdate.ts` |
| 8 | Google Fonts cached after online visit and reused offline | **NOT VERIFIED (live network)** | `dist/sw.js` rules verified (`StaleWhileRevalidate` CSS, `CacheFirst` `maxEntries: 60` font files), but `fontCacheCount: 0` in the isolated container preview (external font host not populated in sandbox) |
| 9 | Standalone-mode detection reacts to `matchMedia` changes | **PASS** | Live `Set`-backed mock in `playwright-cli` on `#/data`: `before: true (listeners: 2)` -> `matches=true: false (listeners: 1, unmounted child cleaned up)` -> `matches=false: true (listeners: 2)` |
| 10 | Install guide dismissible & suppressed for session; hidden in standalone | **PASS** | Opened `Install Guide` dialog on Dashboard, clicked `Dismiss for session`, verified `sessionStorage.getItem("crease_install_guide_dismissed") === "1"` and compact Dashboard button hidden |
| 11 | Safe-area header layout at mobile (`375×812`) & desktop (`1280×800`) | **PASS (CSS/layout)** | Mobile: `overflowX: false`, `innerHeight: 48px`, `headerHeight: 49px` (`48 + 1px border`), `paddingTop: 0px`. Desktop: `overflowX: false`, `innerHeight: 56px`, `headerHeight: 57px` |
| 12 | Physical notched device safe-area inset | **NOT VERIFIED** | Requires physical iOS/Android device with notch/Dynamic Island |
| 13 | Persistent storage best-effort handling | **PASS (unit)** | `granted`, `denied` (`false`), rejected promise (`error`), `unsupported`, and single-request deduping all verified in `tests/phase6.test.ts` |
| 14 | Manifest `orientation: "any"` | **PASS** | Verified in `dist/manifest.webmanifest` served over HTTP (`orientation: "any"`, `display: "standalone"`, 3 icons) |
| 15 | Navigation fallback denylist rules | **PASS (artifact + unit)** | `dist/sw.js` contains `[/^\/api\//, /\/[^/?]+\.[^/]+$/]`; 11/11 path cases matched (`/` & SPA routes fallback; `/api/*` & static filenames excluded). Note: `vite preview` itself returns `200 text/html` for missing paths on direct HTTP requests because of Vite's own preview SPA middleware |

---

## 6. Known Limitations & Physical-Device Testing Checklist
- **Live two-version SW rollout:** Test deploying build A -> starting a live match -> deploying build B on a static host (HTTPS) to observe the `PWAUpdateBanner`, defer across Dashboard/Live/Stats routes, confirm via `ConfirmModal`, and verify persisted deliveries after reload.
- **Google Fonts offline test:** Load the production build online once on a real device/host so `google-fonts-cache` and `gstatic-fonts-cache` populate, then switch to Airplane Mode and verify Barlow Condensed, DM Sans, and JetBrains Mono still render.
- **Physical iOS/Android verification:**
  - Verify `pt-safe` header clearance below the notch/Dynamic Island in iOS Safari standalone mode.
  - Verify `Add to Home Screen` guidance and automatic hiding of both the Dashboard button and `Data -> Install Offline App` row when launched from the home screen.
  - Verify portrait/landscape rotation works smoothly (`orientation: "any"`).
  - Verify static hosting returns HTTP `404` (not `index.html`) for missing `.js`/`.css`/`.png` requests and `/api/*`.

---

## 7. Confirmation
- **IndexedDB schema:** Unchanged (Dexie v2 / native IndexedDB version `20`).
- **Backup JSON schema:** Unchanged (`v3`).
- **Common Player / Both-er:** Not included in Phase 6.
- **Exact report path:** `docs/audit/phase-6-implementation-report.md`
