# Phase 6 Verification Follow-up Investigation

**Task type:** Non-mutating verification-only investigation  
**Phase:** 6 — PWA Update Safety, Offline Fonts & Safe Area  
**Authorization:** Investigation and evidence refinement only — **zero** application, configuration, test, package, or deployment files modified.

---

## 1. Date / Time (with Timezone)
- **Investigation UTC timestamp:** `2026-12-23T07:28:16Z`
- **Container local timezone:** `UTC` (`2026-12-23T07:28:16+0000 (UTC)`)
- **India Standard Time (IST, UTC+05:30):** `2026-12-23 12:58:16 IST (+0530)`
- **Pacific Standard Time (PST, UTC-08:00):** `2026-12-22 23:28:16 PST (-0800)`

---

## 2. Exact Repository & Build Environment
- **OS / Kernel:** `Linux 4.19.0-gvisor x86_64`
- **Node.js:** `v22.24.0`
- **npm:** `10.9.9`
- **Lockfile / package manager artifact present:** `bun.lock` (no `package-lock.json` or `pnpm-lock.yaml`)
- **Installed Vite:** `8.4.4` (`package.json` range: `^8.3.0`)
- **Installed `vite-plugin-pwa`:** `2.0.0`
- **Inherited shell env:** `NODE_ENV=development`, `VITE_PWA_DEV=<unset>`, `PORT=8080`
- **Git repository:** Not present (`.git` absent in container)
- **Browser automation:** `playwright-cli v0.1.22` (isolated disposable sessions `p6fub`, `p6fuc`)
- **Isolated test origin:** `http://127.0.0.1:4195` (Node static HTTP server serving `/tmp/p6fu-serve-a` and `/tmp/p6fu-serve-b`, with `Cache-Control: no-cache, no-store, must-revalidate` on HTML, manifest, and `sw.js`, and real HTTP `404` on missing static files and `/api/*`)
- **Build A `index.html` precache revision:** `1675acb568bcb297813a6504415d09ea`
- **Build B `index.html` precache revision:** `682cb91f1fc0e4c2c3875873c273b8f3` (harmless `<meta name="x-p6fu-build" content="B" />` and `/* p6fu-verify-build: B */` header comment only)

---

## 3. Investigation A — Production Build Variant Results

All runs wrote to isolated temporary directories under `/tmp/p6fu-b-*` (without modifying the repo).

| Variant | Exact Command | `NODE_ENV` | `VITE_PWA_DEV` | Exit | Total Duration | Vite Build Time | `assets/index-*.js` Size | Precache Output | `sw.js` | `manifest.webmanifest` | `sw.js` Refs in JS Bundle | `react-devtools` Refs in JS Bundle | Prod Behaviour? |
|---|---|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---|
| `unset` | `env -u NODE_ENV -u VITE_PWA_DEV npm run build -- --outDir /tmp/p6fu-b-unset --emptyOutDir` | `<unset>` | `<unset>` | `0` | `5616 ms` | `941 ms` | `616,943 B` | `15 entries (675.48 KiB)` | Yes (`2,410 B`) | Yes (`609 B`) | **`2`** | **`0`** | **Yes** |
| `dev` | `env -u VITE_PWA_DEV NODE_ENV=development npm run build -- --outDir /tmp/p6fu-b-dev --emptyOutDir` | `development` | `<unset>` | `0` | `5084 ms` | `1.19 s` | `903,576 B` | `15 entries (955.40 KiB)` | Yes (`4,854 B`) | Yes (`609 B`) | **`0`** | **`3`** | **No** (dev bundle; SW registration omitted) |
| `prod` | `env -u VITE_PWA_DEV NODE_ENV=production npm run build -- --outDir /tmp/p6fu-b-prod --emptyOutDir` | `production` | `<unset>` | `0` | `5268 ms` | `880 ms` | `616,943 B` | `15 entries (675.48 KiB)` | Yes (`2,410 B`) | Yes (`609 B`) | **`2`** | **`0`** | **Yes** |
| `modeprod` *(comparison)* | `env -u NODE_ENV -u VITE_PWA_DEV npx vite build --mode production --outDir /tmp/p6fu-b-modeprod --emptyOutDir` | `<unset>` | `<unset>` | `0` | `5784 ms` | `891 ms` | `616,943 B` | `15 entries (675.48 KiB)` | Yes (`2,410 B`) | Yes (`609 B`) | **`2`** | **`0`** | **Yes** |
| `dev_modeprod` *(comparison)* | `env -u VITE_PWA_DEV NODE_ENV=development npx vite build --mode production --outDir /tmp/p6fu-b-dev_modeprod --emptyOutDir` | `development` | `<unset>` | `0` | `4950 ms` | `951 ms` | `903,576 B` | `15 entries (955.40 KiB)` | Yes (`4,854 B`) | Yes (`609 B`) | **`0`** | **`3`** | **No** (`--mode production` did NOT override inherited `NODE_ENV=development`!) |

*(All 5 variants emitted `workbox-window.prod.es5-Bd17z0YL.js`. Note: `dev` and `dev_modeprod` emitted unminified `workbox-0791036e.js` and `4,854 B` `sw.js`, whereas `unset`, `prod`, and `modeprod` emitted minified `workbox-1c53b24d.js` and `2,410 B` `sw.js`. An initial shell invocation placed `-u` after `NODE_ENV=...` and exited `127` before running Vite; it was immediately re-run with GNU `env -u` ordering shown above.)*

---

## 4. Relevant `package.json` Scripts & Vite Version
From `package.json` (read-only):
```json
{
  "scripts": {
    "dev": "vite --port=3000 --host=0.0.0.0",
    "build": "vite build",
    "preview": "vite preview",
    "clean": "rm -rf dist server.js",
    "lint": "tsc --noEmit",
    "test": "tsx --test tests/scoring.test.ts"
  }
}
```
- No `"deploy"` script is defined in `package.json`.
- Installed Vite version: `8.4.4` (`^8.3.0`).
- Installed `vite-plugin-pwa`: `2.0.0`.
- `src/hooks/usePWAUpdate.ts` calls `shouldRegisterServiceWorker(import.meta.env.DEV, import.meta.env.VITE_PWA_DEV)`, so whenever Vite sets `import.meta.env.DEV = true`, the production bundle omits service-worker registration (unless `VITE_PWA_DEV=true`).

## 5. Deployment Configuration Availability
- Checked workspace root for `.github`, `vercel.json`, `netlify.toml`, `firebase.json`, `Dockerfile`, `app.yaml`, and `cloudbuild.yaml`: **none exist in the workspace**.
- Therefore, the actual production deployment workflow and its inherited `NODE_ENV` remain **unknown**.

## 6. Findings & Classification — Investigation A
- **Classification:** **Expected Vite behaviour with a non-production environment / Deployment-environment configuration risk.**
- **Root cause proven by evidence:**
  - When `NODE_ENV` is **unset** or **`production`**, `npm run build` (`vite build`) produces the full minified production bundle (`616,943 B` JS, `675.48 KiB` precache, `0` React DevTools strings, `2` `sw.js` references).
  - When **`NODE_ENV=development`** is inherited from the shell (as in this container), Vite `8.4.4` **still** compiles with `import.meta.env.DEV = true` and emits a development React bundle (`903,576 B` JS, `955.40 KiB` precache, `3` React DevTools strings, `0` `sw.js` references) — **even when `--mode production` is passed explicitly**.
- **Reliable build command (based on evidence, not modified in repo):** Run `npm run build` with `NODE_ENV` either **unset** or explicitly set to **`production`** (e.g., `env -u NODE_ENV npm run build` or `NODE_ENV=production npm run build` on Unix/CI).
- **Cross-platform options assessed conceptually (NOT implemented):**
  1. **CI / deployment environment configuration (smallest change):** Ensure the build host does not export `NODE_ENV=development` (unset it or set `NODE_ENV=production`).
  2. **Zero-dependency cross-platform wrapper script:** A small Node script (`node scripts/build.mjs`) that sets `process.env.NODE_ENV = 'production'` before spawning Vite — works identically on Windows, macOS, and Linux without adding `cross-env` or using Unix-only `NODE_ENV=production ...` syntax.
  3. **Ineffective option ruled out by test:** Changing `"build"` to `"vite build --mode production"` alone does **not** override an inherited `NODE_ENV=development` in Vite `8.4.4`.

---

## 7. Investigation B — Live `innings-break` Update Protection (`p6fub`)

All steps executed against true production builds (`NODE_ENV=production`), isolated origin `http://127.0.0.1:4195`, disposable browser session `p6fub`.

| Step | Action | Evidence | Status |
|---|---|---|---|
| B1 | Create synthetic 2-over match `"Phase 6 Innings-Break Verify"`, score `4` and `2` (`6/0`, `0.2`), click real UI **`End innings`** button | Clicked `End innings` → `true` | PASS |
| B2 | Verify confirmation modal & click **`End Innings`** | Modal title `"End this innings?"`, confirm button `"End Innings"` present → clicked | PASS |
| B3 | Inspect IndexedDB read-only before update | `matchId: "m_6d12c12d-8c5"`, `status: "innings-break"`, `declared: true`, `summary.innings1: { runs: 6, wickets: 0, overs: "0.2", sideName: "Oakwood XI", shortCode: "OXI" }`, `matchDeliveryCount: 2` | PASS |
| B4 | Swap server to Build B, call `reg.update()` | `build: "A"` (**no auto-reload**), `waiting: true`, `banner: true`, `activeWarning: true` (`"A match is in progress"`) | PASS |
| B5 | Navigate across `#/`, `#/stats`, `#/data` while match in `innings-break` | Every route reported `build: "A"`, `banner: true`, `activeWarning: true` | PASS |
| B6 | Click **`Update now`** → verify modal → click **`Keep Scoring`** | Modal `"Update during active match?"` shown; after `Keep Scoring`: `buildAfterKeep: "A"`, `modalOpen: false`, `bannerStillVisible: true` | PASS |
| B7 | Click **`Update now`** → **`Reload & Update`** | Reloaded cleanly into `buildAfterApply: "B"` on `#/data` | PASS |
| B8 | Inspect IndexedDB read-only immediately after update | `status: "innings-break"`, `declared: true`, `summary.innings1: { runs: 6, wickets: 0, overs: "0.2" }`, **all 3 SHA-256 snapshot hashes equal** (see Section 9) | PASS |
| B9 | Console check | `Total messages: 0 (Errors: 0, Warnings: 0)` | PASS |

---

## 8. Investigation C — Live `Wide` Delivery Across Build A → Build B Update (`p6fuc`)

All steps executed via the real Live Scoring UI in a separate disposable browser session `p6fuc`.

| Step | Action | Evidence | Status |
|---|---|---|---|
| C1 | Create synthetic 2-over match `"Phase 6 Wide Update Verify"` on Build A; read initial DB counts | `totalMatches: 2`, `totalDeliveries: 50`, `matchId: "m_79a887bf-42f"`, `matchDeliveryCount: 0` | PASS |
| C2 | Click **`Wide`**, select **`+1`** additional run in `"wide"` sheet, click **`Record Extra`** | `sheetHeading: "wide"`, `clickedPlus1: true`, committed via `"Record Extra"` | PASS |
| C3 | Read IndexedDB snapshot before Build B | `totalDeliveries: 51`, `matchDeliveryCount: 1`, `status: "live"`, `summary.innings1: { runs: 2, wickets: 0, overs: "0.0" }`, delivery: `id: "d_eb7cd88a-b3e"`, `seq: 1`, `matchId: "m_79a887bf-42f"`, `inningsNumber: 1`, `batRuns: 0`, `extraType: "wide"`, `extraRuns: 1` (+ `widePenalty: 1` = `2` total runs), `strikerId: "p_noah"`, `nonStrikerId: "p_omar"`, `bowlerId: "p_arjun"`, `timestamp: 1798011084706` | PASS |
| C4 | Swap server to Build B, call `reg.update()` | `build: "A"` (**no auto-reload**), `waiting: true`, `banner: true`, `activeWarning: true` | PASS |
| C5 | Click **`Update now`** → confirm **`Reload & Update`** | Modal `"Update during active match?"` shown; after apply: `buildAfterApply: "B"`, `url: "#/live/m_79a887bf-42f"` | PASS |
| C6 | Read IndexedDB snapshot immediately after update | `matchDeliveryCount: 1`, `wideDelivery` fields identical, **all 3 SHA-256 snapshot hashes equal** (see Section 9) | PASS |
| C7 | Continue scoring **`+4`** on Build B | Score updated to `6/0 (0.1)`, `deliveryCountAfter: 2`, `wideDeliveryUnchanged: true`, new delivery `seq: 2` (`d_550af625-1b9`, `batRuns: 4`, `extraRuns: 0`, `strikerId: "p_omar"`, `nonStrikerId: "p_noah"`, `bowlerId: "p_arjun"` — strike rotation from `+1` wide preserved!). Snapshot hashes changed **as expected** after new scoring. | PASS |
| C8 | Open Scorecard (`#/scorecard/m_79a887bf-42f`) | `has6: true`, `hasExtras: true`, header `"6/0(0.1)"` — agrees with live scoring & IndexedDB | PASS |
| C9 | Console check | `Total messages: 0 (Errors: 0, Warnings: 0)` | PASS |

---

## 9. Investigation D — Complete Record-Level Integrity Comparison & SHA-256 Hashes

Method: Read-only IndexedDB transaction over `["matches", "deliveries"]`. Full `match` object and all `deliveries` for that `matchId` (sorted by `sequence`) were recursively key-sorted (omitting `undefined`), JSON-serialized deterministically, and hashed using Web Crypto `SHA-256`.  
*(Accurate terminology: **complete record-level equality / deterministic snapshot equality** — not raw IndexedDB file-byte comparison.)*

### Match `m_6d12c12d-8c5` — Investigation B (`innings-break`, immediate post-update)

| Snapshot Scope | Before Update (Build A) | Immediately After Update (Build B) | Equal? |
|---|---|---|---|
| Full `match` record (`SHA-256`) | `0a20821d71c729e12aedec4b6f2d74aa44760db12c1d17d3e626a391df3500fe` | `0a20821d71c729e12aedec4b6f2d74aa44760db12c1d17d3e626a391df3500fe` | **TRUE** |
| All match `deliveries` (`2`, `SHA-256`) | `ba82b19a0989c12a0a642e8b27323345765ba998ee236eb91731f64f7e501949` | `ba82b19a0989c12a0a642e8b27323345765ba998ee236eb91731f64f7e501949` | **TRUE** |
| Combined snapshot (`SHA-256`) | `0fb6fa51941c762e83cddd69d80f37014a4d648b49bd507bd504361bdc699484` | `0fb6fa51941c762e83cddd69d80f37014a4d648b49bd507bd504361bdc699484` | **TRUE** |

### Match `m_79a887bf-42f` — Investigation C (`Wide` delivery, separated before / immediate after / post-scoring)

| Snapshot Scope | Before Update (Build A, `2/0`, 1 ball) | Immediately After Update (Build B, `2/0`, 1 ball) | Equal to Before? | After Continuing Scoring `+4` (Build B, `6/0`, 2 balls) |
|---|---|---|---|---|
| Full `match` record (`SHA-256`) | `8ca6d5cad295372f3b0ea3767847176871c59a25be09b1f781a7f77ea9960c54` | `8ca6d5cad295372f3b0ea3767847176871c59a25be09b1f781a7f77ea9960c54` | **TRUE** | `5facfc50281a4ff8a72c26564fbee167c047e0a1a365ad6935a9b53c70dacec7` *(expected change: summary `6/0 (0.1)`, `updatedAt`)* |
| All match `deliveries` (`SHA-256`) | `fea73ddc4cf7fb5c2c057100513ec08ef42f11b1ce9acae88f079c06a6ff30f3` | `fea73ddc4cf7fb5c2c057100513ec08ef42f11b1ce9acae88f079c06a6ff30f3` | **TRUE** | `9044e6a2f68d4f401900b583ec74308eb4be2d22d88502b4bbd1253e5c7d97cd` *(expected change: seq `2` appended; `deliveriesFull[0]` verified strictly equal)* |
| Combined snapshot (`SHA-256`) | `070d4e9ee511f6eda9933d2fb9b4ceee178551ddcea6d846ef7d5c8eb079ede2` | `070d4e9ee511f6eda9933d2fb9b4ceee178551ddcea6d846ef7d5c8eb079ede2` | **TRUE** | `c2eff5bd95d2bb3b62b9cc712753a11b20ccf65a9fceed7acceb1ea30d666f74` |

- Differences immediately after update: **None** (0 missing, 0 duplicated, 0 reordered, 0 altered fields).
- Differences after post-update scoring (`+4`): **Only expected additions** — `deliveryCount` `1 → 2`, `seq: 2` (`d_550af625-1b9`), summary `2/0 (0.0) → 6/0 (0.1)`, and `wideDeliveryUnchanged: true`.

---

## 10. Investigation E — Date / Time Metadata Correction

The previous report (`docs/audit/phase-6-outstanding-verification-report.md`, not modified) listed:
- `**Date:** 2026-12-22 (UTC timestamp in container: 2026-12-23T07:05:43Z)`

Exact verified conversion of `2026-12-23T07:05:43Z`:
- **UTC (`+0000`):** `2026-12-23 07:05:43 UTC` (container system clock is UTC)
- **IST (`+0530`):** `2026-12-23 12:35:43 IST` (23 December, not 22 December)
- **PST (`-0800`):** `2026-12-22 23:05:43 PST` (source of the `2026-12-22` date shown in the session's additional metadata)

Root cause of the inconsistency: the previous report combined the Pacific Time date (`2026-12-22`) with the UTC timestamp (`2026-12-23T07:05:43Z`) without labeling the `2026-12-22` date as `PST (-08:00)`. Historical execution timestamps are unchanged; the previous report itself was left untouched as instructed.

---

## 11. Final Status Table

| Item | Status |
|---|---|
| Investigation A — Build variant matrix (`unset`, `dev`, `prod`, `modeprod`, `dev_modeprod`) | **PASS** *(finding classified as expected Vite behaviour / deployment-env risk)* |
| Investigation B — Live `innings-break` update protection & `Keep Scoring` abort | **PASS** |
| Investigation C — Live `Wide` (`+1`) delivery across Build A → Build B update & continuation | **PASS** |
| Investigation D — Deterministic full-record SHA-256 snapshot equality | **PASS** |
| Investigation E — Date/time metadata reconciliation | **PASS** |
| Previous Phase 6 item — Physical-device Test C | **BLOCKED** *(unchanged; no physical notched device available)* |
| Previous Phase 6 item — Production hosting Test E | **NOT VERIFIED** *(unchanged; no deployment config/host access in workspace)* |

---

## 12. Exact Files Inspected (Read-Only)
- `package.json`
- `src/components/LiveScoringView.tsx` (lines `1885–1935`, `1940–2085`, `2441–2459`)
- Workspace root directory listing (checking lockfile and deployment config presence)
- Build artifacts generated strictly inside `/tmp/p6fu-b-*` and `/tmp/p6fu-serve-*`

## 13. Confirmation of Zero Application Modifications
- **Explicit confirmation:** Zero application source files, configuration files, tests, `package.json`, lockfiles, deployment settings, or `docs/audit/phase-6-outstanding-verification-report.md` were modified. Only `docs/audit/phase-6-verification-follow-up-investigation.md` was created.

## 14. Confirmation of Zero Real User Data Touched
- **Explicit confirmation:** Zero real user browser profiles, real matches, or production databases were opened, altered, cleared, or seeded. All tests used disposable sessions (`p6fub`, `p6fuc`) and synthetic data on `http://127.0.0.1:4195`.

---

## 15. Proposed Minimal Fix (NOT Implemented)
- **Smallest justified action:** Verify that the actual deployment/CI platform builds with `NODE_ENV` unset or set to `production` (no code change needed if so).
- **If a repo-level safeguard is desired across Windows/macOS/Linux without adding dependencies:** Add a tiny Node wrapper script (e.g. `scripts/build.mjs`) that forces `process.env.NODE_ENV = 'production'` before invoking Vite, and point `package.json` `"build"` at `node scripts/build.mjs`.
  - **Do NOT** use `"vite build --mode production"` alone (proven ineffective against inherited `NODE_ENV=development` in Investigation A).
  - **Affected files if approved:** `package.json`, new `scripts/build.mjs` (0 runtime dependencies added).

## 16. Recommended Next Decision
All **software-level** Phase 6 verification gaps (`B7.1` live-match + `innings-break` + `Wide` extra + deterministic SHA-256 integrity, `B7.2` online/offline Google Fonts, `D` dev opt-in, `E` representative static host) are now **PASS** with zero console errors. The remaining open items are purely **environment/external**:
1. Confirm the production CI/deploy host's `NODE_ENV` (or approve the small cross-platform `scripts/build.mjs` guard).
2. Complete physical-device Test C (safe-area notch, home-screen install, portrait/landscape rotation) and production-host Test E (404/API check) on the intended hosting platform when ready.

*Report path:* `docs/audit/phase-6-verification-follow-up-investigation.md`
