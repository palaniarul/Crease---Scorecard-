# Read-Only Investigation Report — Intermittent First-Delivery Freeze (Standalone PWA)

**Date:** 2026-12-23
**Target URL:** `https://crease-scorecard.vercel.app/`
**Scope:** Strictly read-only investigation. Zero source files, tests, configuration, dependencies, databases, GitHub files, or Vercel settings were modified. No user browser storage or real match data was touched. All live probing ran in an isolated disposable in-memory Chromium profile (`f1inv`, closed after completion).

---

## 1. Critical Diagnostic Clue: Why `Dashboard` & `Scorecard` Stopping Rules Out a Keypad-Only Lock

- In `src/components/LiveScoringView.tsx:1230–1261`, neither **Dashboard** (`onClick={onBack}`, line 1232) nor **Scorecard** (`onClick={onOpenScorecard}`, line 1255) sets `disabled={isSaving}` or checks `writingRef.current`. Only **Rules** (line 1246) and scoring buttons are disabled while `isSaving` is `true`.
- In `src/App.tsx:209–215`, `handleNavigate` only calls `setRoute(...)` and `window.scrollTo({ top: 0, behavior: 'auto' })`. `DashboardView` does not block on `isLoadingData`.
- **Exception:** If the first delivery was recorded from an **Extras** (`Wide`/`No Ball`/`Bye`/`Leg Bye`) or **Wicket** bottom sheet, the sheet renders a `fixed inset-0 z-50` overlay (`src/components/LiveScoringView.tsx:1943, 2083`) that **ignores backdrop/close clicks whenever `isSaving` is `true`** (`lines 1945, 2085`). A hung transaction *while a sheet is open* blocks taps on **Dashboard** and **Scorecard** behind the overlay.
- If the freeze happens after tapping a direct run button (`0–6`) with no sheet open, a stuck `isSaving` alone **cannot** explain why **Dashboard** and **Scorecard** stop responding — pointing instead to a main-thread, compositor, or standalone WebAPK input/frame-scheduling stall.

---

## 2. First-Delivery Execution Path vs. Other Flows

| Flow | File & Lines | IndexedDB Pattern |
|---|---|---|
| Player creation | `src/components/PlayersView.tsx:116` | Single `db.players.put(record)` |
| Team creation | `src/components/TeamsView.tsx:132` | Single `db.teams.put(record)` |
| **First delivery (`ball 1`)** | `src/components/LiveScoringView.tsx:274–399`, `src/db/database.ts:154–263` | `runExclusiveWrite` (no timeout) → `db.transaction('rw', [db.matches, db.deliveries])` with **8 sequential IDB ops** + **2 `useLiveQuery` reads** (**10 total**) |
| Subsequent deliveries (`ball 2+`) | Same | **7 tx ops** + **2 `useLiveQuery` reads** (**9 total**) |

### Exact First-Delivery Transaction Sequence
1. `db.matches.get(match.id)` (`src/components/LiveScoringView.tsx:327`)
2. `db.deliveries.where('matchId').equals(match.id).count()` (`src/components/LiveScoringView.tsx:346`) — **redundant**
3. `getNextMatchDeliverySequence(match.id)` → full `db.deliveries.where('matchId').equals(match.id).toArray()` (`src/components/LiveScoringView.tsx:350`, `src/db/database.ts:154–161`)
4. `db.deliveries.put(event)` (`src/components/LiveScoringView.tsx:375`) — writes primary key + 6 secondary/compound indexes (`src/db/database.ts:99`)
5. **Unique to ball 1:** `if (existingCount === 0 && latest.config.rulesLockedAt === undefined) await db.matches.put(...)` (`src/components/LiveScoringView.tsx:376–382`) — **extra `matches.put`**
6. `refreshMatchSummary(match.id)` (`src/components/LiveScoringView.tsx:383`, `src/db/database.ts:163–263`) — re-reads `matches.get`, re-reads `deliveries.where('matchId').toArray()`, runs `computeInnings`, and performs a **second `db.matches.put(updated)`** (`src/db/database.ts:261`)

### Post-Commit Cascade
- Dexie emits `storagemutated` across **`BroadcastChannel('x-storagemutated-1')`** (`node_modules/dexie/dist/dexie.mjs:3045, 6506`) with **15 mutated index keys** (8 `deliveries` + 7 `matches`, verified live).
- Two `useLiveQuery` hooks re-run (`src/App.tsx:148, 157–163`): `db.matches.toArray()` and `db.deliveries.where('matchId').equals(activeMatchId).toArray()`.
- When `deliveries.length` moves `0 → 1`, `LiveScoringView.tsx` mounts the recent-balls strip (mobile, line 1474) / desktop ball log (line 1512) and swaps the current-over tracker placeholder `<span>` for a `<button>` (lines 1360–1384).

---

## 3. Lifecycle, Error Handling, Service Worker & Compositor Findings

- **Async error handling:** `runExclusiveWrite` (`src/components/LiveScoringView.tsx:274–293`) resets `writingRef.current` and `isSaving` in `finally`, **but has no timeout/watchdog** if a Dexie transaction never settles. `StorageErrorBoundary` (`src/App.tsx:59–101`) only catches render errors.
- **Visibility/resume listeners:** The app registers **no** `visibilitychange`, `focus`, `blur`, `pagehide`, or `pageshow` listeners. Only Dexie registers `pagehide`/`pageshow` (`node_modules/dexie/dist/dexie.mjs:6511–6530`): on `event.persisted`, `pagehide` closes `bc` and calls `db.close({ disableAutoOpen: false })`, and `pageshow` recreates `bc` and triggers `propagateLocally`.
- **Service worker & storage:** `src/hooks/usePWAUpdate.ts:38` calls `registerSW({ immediate: false })` once on mount with `registerType: 'prompt'` (`vite.config.ts:17`). No automatic `SKIP_WAITING` runs during scoring. `src/App.tsx:116–118` invokes `requestPersistentStorageOnce()` on mount. Zero network calls happen during delivery recording.
- **Database contention listeners:** `db.on('blocked')` and `db.on('versionchange')` (`src/db/database.ts:118–131`) emit a `storageIssue` banner (`src/App.tsx:226–249`); `versionchange` closes the DB.
- **Compositor/blur layers:** Sticky `<header>` (`src/components/LayoutShell.tsx:52`) uses `backdrop-blur-md` (desktop/mobile). Fixed bottom nav (`src/components/LayoutShell.tsx:135`) also uses `backdrop-blur-md` (hidden on `live` via `src/App.tsx:222`). All modal/bottom sheets (`src/components/LiveScoringView.tsx:1943, 2083, 2275, 2341, 2480`) use `fixed inset-0 z-50 ... backdrop-blur-xs`.

---

## 4. Ranked Hypotheses

1. **Standalone PWA / WebAPK compositor, input-routing, or background-throttled IDB commit stall (Highest)**
   - *Supports:* Explains why even un-disabled `Dashboard` and `Scorecard` buttons stop responding, why Chrome browser scoring feels faster and generally works, and why switching to Chrome and returning temporarily restores responsiveness (OS activity switch forces `onStop`/`onStart`, surface recreation, and a fresh frame/input cycle). Sticky/modal `backdrop-blur-*` layers (`src/components/LayoutShell.tsx:52`; `src/components/LiveScoringView.tsx:1943, 2083`) can amplify Android WebAPK compositor stalls.
   - *Contradicts / Missing:* Could not reproduce in headless desktop Chromium.

2. **First-delivery redundant double-write transaction + lack of timeout in `runExclusiveWrite` (High if triggered via Extra/Wicket sheet)**
   - *Supports:* Ball 1 executes 8 sequential IDB ops including **two `matches.put` calls**, redundant `count()`, and duplicate `getAll('matchId')`, plus ~10× slower post-commit `useLiveQuery` reads on ball 1 (`20.3ms`/`21.7ms` vs `1.7ms`/`1.8ms` on ball 2). If stalled while an Extra or Wicket sheet is open, `fixed inset-0 z-50` + `isSaving === true` locks the entire screen including `Dashboard`/`Scorecard`.
   - *Contradicts:* If the freeze occurs on a direct `0–6` tap with no sheet open, `Dashboard` and `Scorecard` are not blocked by `isSaving`.

3. **Cross-context `CreaseCricketDB` / `BroadcastChannel('x-storagemutated-1')` contention between Chrome and installed PWA (Medium)**
   - *Supports:* On Android, Chrome and the installed WebAPK share the same origin, IndexedDB, and `BroadcastChannel`. Switching between them can trigger simultaneous reads/re-renders on the 15-key broadcast.
   - *Contradicts:* Clean two-tab probe on desktop Chromium processed the 1-message broadcast and updated `tab2` cleanly with zero errors or longtasks.

4. **Dexie `pagehide`/`pageshow` bfcache close/reopen lifecycle (Low–Medium)**
   - *Supports:* Only Dexie handles `pagehide`/`pageshow` (`node_modules/dexie/dist/dexie.mjs:6511–6530`), closing and reopening `bc`/DB on persisted transitions.
   - *Contradicts:* Only triggers when `event.persisted === true` (navigation bfcache), not normally on the first tap during active scoring.

5. **Service worker update, `requestPersistentStorageOnce()`, `rulesLockedAt` corruption, or React infinite loop (Low)**
   - *Contradicts:* Zero network requests on delivery, `registerType: 'prompt'`, clean `mutations: 3` DOM mutation count per ball, zero console/page/rejection errors in live probes.

---

## 5. Live Reproduction Results (Isolated Disposable Profile `f1inv`)

All checks ran read-only against `https://crease-scorecard.vercel.app/` with synthetic casual matches (zero errors, zero warnings, zero unhandled rejections):

- **Environment:** Active SW controller (`hasController: true`, `state: "activated"`, `waiting: false`, `installing: false`), `persisted: false`, `displayModeStandalone: false`.
- **Desktop (`1440×900`), direct run buttons (`ball 1`–`4`):**
  - `ball 1` (`0`): **10 IDB ops** (extra `matches.put` for `rulesLockedAt`), `1` `BroadcastChannel` message (15 mutated keys), `3` DOM mutations, post-commit `useLiveQuery` reads spiked to `20.3ms` (`getAll matches`) / `21.7ms` (`getAll matchId`). Only 1 longtask observed overall (`54ms` at `start: 1770ms`).
  - `ball 2` (`1`), `ball 3` (`4`), `ball 4` (`6`): **9 IDB ops** each, `1` BC message, `3` DOM mutations; `ball 2` `useLiveQuery` reads were `1.7ms`/`1.8ms`, `ball 4` were `1.5ms`/`1.5ms`.
- **Mobile viewport (`390×844`) + Two simultaneous tabs viewing the same match + First delivery as `Wide` bottom sheet (`m_27efdcb5-bfb`):**
  - `Wide` sheet backdrop: `fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs`.
  - Recording `Wide` completed in `765ms` (including `350ms` test waits), dismissed the sheet (`openOverlaysAfter: 0`), executed **10 IDB ops** (all `ok: true`), emitted `1` BC message received by `tab2` (`hasOneWide: true`, updated to `1/0`), with **0 errors, 0 rejections, 0 longtasks** on both tabs.
  - `Scorecard` responded in `302ms` (incl. `250ms` wait) and `Dashboard` responded in `309ms` (incl. `250ms` wait).
- **Freeze reproduction status:** Not reproduced in headless desktop Chromium.

---

## 6. Limitations

1. **No physical standalone device:** Android Chrome WebAPK / iOS Home Screen standalone compositor, GPU rasterization, and OS background-throttling behaviors cannot be replicated in headless desktop Chromium (`displayModeStandalone: false`).
2. **Missing attached Markdown prompt:** No investigation specification `.md` file was present in the repository root or `/docs/audit/`, so this report followed the requirements given in the user message.
3. **Probe quirk:** `window.__inv.txs` recorded `0` even though `idbOps` and `BroadcastChannel` captured all 10/9 operations (transaction creation occurred outside the patched prototype timing/path).
4. **No freeze captured live:** Without reproducing the freeze on the affected device, root cause cannot yet be conclusively narrowed between Hypothesis 1 and Hypothesis 2.

---

## 7. Smallest Recommended Next Step

Before changing any code, capture two quick observations from the affected installed PWA:
1. Confirm whether the freeze happens after a **direct run tap (`0–6`)** or specifically inside an **Extra/Wicket bottom sheet**, and whether Chrome is open in the background at the same time.
2. If on Android, attach desktop Chrome via `chrome://inspect` to the installed PWA window during the freeze to check whether `Performance`/console shows a pending IndexedDB transaction or a stalled compositor/main thread.

If explicit authorization is granted for a minimal, targeted first code change instead, the smallest safe step is to **deduplicate the first-delivery transaction** in `src/components/LiveScoringView.tsx:346–383` (remove redundant `count()` and the double `matches.put` by folding `rulesLockedAt` into a single summary write) and add a **non-destructive timeout guard** in `runExclusiveWrite` (`src/components/LiveScoringView.tsx:274–293`) so `isSaving` can never lock an open sheet indefinitely.

**Status:** Investigation complete. Awaiting explicit authorization before making any code, configuration, or database changes.
