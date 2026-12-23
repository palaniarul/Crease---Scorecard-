# Follow-Up Read-Only Investigation Report — Android Standalone PWA Direct-Run First-Delivery Freeze

**Date:** 2026-12-23
**Target URL:** `https://crease-scorecard.vercel.app/`
**Prior Report:** `docs/audit/standalone-pwa-first-delivery-freeze-investigation.md`
**Scope:** Strictly read-only follow-up investigation incorporating new physical-device evidence. Zero source files, tests, configuration, dependencies, databases, GitHub files, or Vercel settings were modified. No database storage was cleared, and no repeated risky reproduction attempts were run.

> **Attachment & Device Access Notice:** No attached detailed investigation specification `.md` file was present in the repository root or `/docs/`. The affected physical Android device was **not** accessed or tested directly during this investigation.

---

## 1. New Physical-Device Evidence & Why It Invalidates the Bottom-Sheet Explanation

Confirmed observations reported from the physical Android device:
1. The freeze happens after tapping a **direct run button (`0–6`)**, **not** an Extras or Wicket bottom sheet.
2. **Chrome was already open in the background.**
3. The score does not update.
4. **Scorecard** and **Back (`Dashboard`)** buttons also stop responding.
5. Switching to Chrome and returning to the standalone app sometimes restores normal operation temporarily.
6. Initial loading and navigation are otherwise fast; player creation and team creation work normally.
7. **Both Chrome and the installed standalone app have subsequently displayed the same ongoing matches and scores** — confirming both contexts share the same origin, `CreaseCricketDB` IndexedDB database, and `BroadcastChannel('x-storagemutated-1')`.

**Impact on prior explanation:** In `src/components/LiveScoringView.tsx:1801–1831`, direct run buttons (`0–6`) invoke `recordDelivery({ batRuns: r, extraRuns: 0 })` without opening any modal or `fixed inset-0 z-50` overlay. Therefore, the locked bottom-sheet overlay explanation (`LiveScoringView.tsx:1943, 2083`) is **insufficient and ruled out for this incident**.

---

## 2. Direct-Run (`0–6`) First-Delivery Execution Path (Verified in Source)

### Synchronous Click Dispatch & Write Start
1. User taps `0`, `1`, `2`, `3`, `4`, or `6` (`src/components/LiveScoringView.tsx:1802–1831`).
   - Buttons carry `active:scale-[0.96] transition-transform` (GPU-composited transform animation on tap) and `disabled={isSaving}`.
2. `recordDelivery({ batRuns: r, extraRuns: 0 })` (`src/components/LiveScoringView.tsx:295–399`) runs synchronous guard checks (not abandoned, innings incomplete, striker/bowler present) and enters `runExclusiveWrite` (`lines 274–293`):
   - Sets `writingRef.current = true` and `setIsSaving(true)`.
   - Disables keypad buttons, **Rules** (`line 1246`), bowler button, edit-ball buttons, and utility buttons.
   - **Does NOT disable `Dashboard` (`lines 1230–1237`) or `Scorecard` (`lines 1253–1260`).**

### Asynchronous IndexedDB Transaction (`rw`)
3. Enters `db.transaction('rw', [db.matches, db.deliveries], ...)` (`LiveScoringView.tsx:326–385`):
   - `db.matches.get(match.id)` (`line 327`)
   - `db.deliveries.where('matchId').equals(match.id).count()` (`line 346`) — redundant read
   - `getNextMatchDeliverySequence(match.id)` → `db.deliveries.where('matchId').equals(match.id).toArray()` (`line 350`, `src/db/database.ts:154–161`)
   - `buildRecordedDeliveryEvent(...)` (`src/utils/scoringUi.ts:541–591`) — pure synchronous object build
   - `db.deliveries.put(event)` (`LiveScoringView.tsx:375`) — writes primary + 6 secondary/compound indexes (`src/db/database.ts:99`)
   - **First delivery only:** `if (existingCount === 0 && latest.config.rulesLockedAt === undefined) await db.matches.put(...)` (`LiveScoringView.tsx:376–382`)
   - `refreshMatchSummary(match.id)` (`line 383`, `src/db/database.ts:163–263`) — re-reads `matches.get`, re-reads `deliveries.where('matchId').toArray()`, runs `computeInnings`, and executes a **second `db.matches.put(updated)`** (`database.ts:261`)

### Commit, `BroadcastChannel`, & React Re-Render
4. Dexie attaches `idbtrans.oncomplete` (`node_modules/dexie/dist/dexie.mjs:3041–3047`), firing `globalEvents.storagemutated` **once per transaction commit** with the coalesced `mutatedParts` (15 index keys across `deliveries` and `matches`, verified in prior isolated live trace).
5. **Cross-context broadcast (`node_modules/dexie/dist/dexie.mjs:6460–6509`):**
   - Local DOM dispatch runs with `propagatingLocally = true` (`line 6468`), then resets to `false`.
   - `bc.postMessage(changedParts)` (`line 6506`) transmits those 15 keys over `BroadcastChannel('x-storagemutated-1')`.
   - **No self-echo loop:** `BroadcastChannel` never delivers messages back to the sender, and `propagateLocally` guards with `propagatingLocally = true` (`line 6483`).
   - **Background Chrome wake-up:** Chrome's open tab receives `bc.onmessage` (`line 6498`) and calls `propagateLocally(ev.data)`, triggering Chrome's mounted `useLiveQuery` hooks immediately:
     - Always `db.matches.toArray()` (`src/App.tsx:148`).
     - If Chrome is on `#/players` or `#/stats`: **full-table `db.deliveries.toArray()`** (`src/App.tsx:149–152`) plus `computeAllPlayerCareerStats` (`src/App.tsx:183–189`).
     - If Chrome is on `#/live/...` or `#/scorecard/...`: `db.deliveries.where('matchId').equals(activeMatchId).toArray()` (`src/App.tsx:157–163`).
6. In the standalone app, `useLiveQuery` (`node_modules/dexie-react-hooks/dist/dexie-react-hooks.mjs:10–99`) executes asynchronously via `setTimeout(doQuery, 0)` and Promise resolution (`dexie.mjs:6333, 6367`). Updates retain `monitor.current.result`, so `isLoadingData` (`App.tsx:165–169`) stays `false` and `LiveScoringView` does **not** unmount.
7. On `deliveries.length` transitioning `0 → 1`, `LiveScoringView` updates:
   - Score text (`1302–1304`, `font-display`, `tabular-nums`)
   - Current-over ball tracker swaps `<span>` → `<button>` (`1360–1384`)
   - Mounts mobile Recent Balls Strip (`1474–1509`) / desktop log (`1512–1571`)

### Static Loop / Write-Cycle Checks (Verified Clean)
- **Zero `while` loops** exist in `src/engine/scoring.ts` or `src/utils/scoringUi.ts`; all `for` loops iterate bounded arrays/maps.
- **Zero `useEffect` hooks** anywhere in `src/` write to IndexedDB (only `LiveScoringView.tsx:190` clears a notice timer and `line 200` initializes 2nd-innings opener drafts during `innings-break`).
- **Zero custom `visibilitychange`/`focus`/`blur`/`pagehide`/`pageshow` listeners** exist in `src/`. Only Dexie registers `pagehide`/`pageshow` (`dexie.mjs:6511–6530`), acting solely when `event.persisted === true`.
- `usePWAUpdate.ts:38` uses `registerSW({ immediate: false })` with `registerType: 'prompt'` (`vite.config.ts:17`). No automatic SW skip-waiting runs during scoring.
- `StorageErrorBoundary` (`src/App.tsx:59–101`) is active around `<AppContent />`, so an uncaught render error would replace the page with the `"Unable to load Crease"` card rather than freezing silently.

---

## 3. Why Unrelated Navigation Buttons (`Dashboard` & `Scorecard`) Can Stop Responding on a Direct Run Tap

**Core technical fact:** An unresolved or slow IndexedDB promise (`await db.transaction(...)`) **does NOT block the JavaScript main thread**. It yields to the event loop. Even if `recordDelivery`'s transaction stalled forever, JavaScript would still handle `onClick={onBack}` (`LiveScoringView.tsx:1232`) and `onClick={onOpenScorecard}` (`line 1255`) immediately, because:
- Neither button has `disabled={isSaving}` or checks `writingRef.current`.
- `handleNavigate` (`src/App.tsx:209–215`) and `openScorecard` (`App.tsx:204–207`) only run synchronous `setRoute(...)` and `window.scrollTo({ top: 0, behavior: 'auto' })`.
- `DashboardView` does not block on `isLoadingData` (`src/App.tsx:275`).
- No `fixed inset-0 z-50` overlay is rendered during a direct `0–6` tap.

Therefore, **both `Dashboard` and `Scorecard` appearing unresponsive after a direct `0–6` tap requires a layer *above* application-level `isSaving` gating:**

1. **Compositor / Frame-Presentation Freeze (JS alive, stale frame shown)**
   - The renderer stops submitting/presenting new frames after the tap (e.g., Android WebAPK GPU/Viz surface stall triggered during `active:scale-[0.96] transition-transform` + DOM mutation `0 → 1` under sticky `backdrop-blur-md` `<header>` at `src/components/LayoutShell.tsx:52`, which remains mounted on `live` even though the bottom nav at `line 135` is hidden via `App.tsx:222`).
   - In this state, **the score update and `Dashboard`/`Scorecard` clicks may actually execute internally** (updating React state, `location.hash`, `localStorage`, and even IndexedDB!), while the screen displays the frozen pre-tap frame until switching to Chrome and returning forces Activity `onStop`/`onStart` and surface recreation.

2. **Android WebAPK Touch / Input-Routing Stall**
   - The browser compositor/window host stops dispatching touch events to the standalone WebAPK's renderer/main thread until app switching resets window focus and input routing.

3. **Renderer Main-Thread Stall Outside App JS (Blink / IPC / Shared-Profile Process)**
   - No synchronous loop exists in Crease's JS, yet Chromium's renderer main thread can stall on style/layout/rasterization/font/blur work or on IPC contention while Chrome and the standalone WebAPK share the same Android browser profile and renderer/storage services.

4. **Why Chrome Background `BroadcastChannel` Activity Alone Is NOT Sufficient**
   - Cross-tab `BroadcastChannel('x-storagemutated-1')` wake-ups and shared IndexedDB reads explain *delayed async transaction commits* (score updating slowly) — **not** unresponsive `Dashboard`/`Scorecard` buttons — unless paired with a Chromium-level IPC/compositor/main-thread stall in the shared Android WebAPK/Chrome runtime.

---

## 4. Reassessment of All Previous Hypotheses & Previously Proposed Fixes

### Hypotheses

| Hypothesis | Prior Rank | Revised Rank | Reason |
|---|---|---|---|
| **H1: Android WebAPK compositor, frame-presentation, or input-routing stall** | 1 (Highest) | **1 (Primary — sharpened)** | Only mechanism that explains unresponsive un-disabled `Dashboard` + `Scorecard` on a direct `0–6` tap with no overlay, fast Chrome scoring, and temporary recovery upon switching to Chrome and back. Splits into (a) stale-frame compositor freeze vs. (b) input-routing stall vs. (c) renderer/IPC stall. |
| **H3: Cross-context `CreaseCricketDB` / `BroadcastChannel` contention with background Chrome** | 3 (Medium) | **2 (Primary Co-Trigger / Amplifier)** | Confirmed both apps share the same matches/scores and Chrome was open in the background. Ball 1 broadcasts 15 mutated index keys, waking Chrome to run `useLiveQuery` reads (potentially full `deliveries.toArray()` if on `players`/`stats`). Insufficient *alone* to block un-disabled buttons, but a strong trigger/amplifier alongside H1. |
| **H2: First-delivery double-write transaction + missing `runExclusiveWrite` timeout locking an open bottom sheet** | 2 (High if sheet open) | **Ruled out for this incident** | Direct `0–6` tap opens **no** bottom sheet; unresolved IDB promises do not block JS event handlers on `Dashboard`/`Scorecard`. Extra ball-1 `matches.put` adds minor IDB latency/work only. |
| **H4: Dexie `pagehide`/`pageshow` bfcache teardown** | 4 (Low–Medium) | **Low** | Fires only when `event.persisted === true` (`dexie.mjs:6513, 6524`), not during an in-place tap. |
| **H5: SW update / `requestPersistentStorageOnce` / `rulesLockedAt` corruption / JS infinite loop** | 5 (Low) | **Low / Ruled out statically** | `registerType: 'prompt'`, zero `while` loops, zero `useEffect` DB writes, zero network calls on delivery, no `BroadcastChannel` self-echo. |

### Reassessment of Previously Proposed Fixes
- **Deduplicating ball-1 `count()` and double `matches.put` (`LiveScoringView.tsx:346–383`):** Clean hygiene improvement that slightly reduces IDB work on ball 1, **but NOT a fix for unresponsive `Dashboard`/`Scorecard` buttons**.
- **Adding a timeout guard to `runExclusiveWrite` (`LiveScoringView.tsx:274–293`):** Useful defensive hardening for *bottom-sheet* flows where `isSaving` blocks backdrop dismissal, **but NOT a fix for this direct-run freeze**, because neither `Dashboard` nor `Scorecard` depends on `isSaving` and a hung IDB promise does not block the JS main thread.

---

## 5. Limitations

1. **No physical Android device access:** The affected Android device, OS version, Chromium/WebAPK version, GPU model, and active Chrome tabs (e.g., whether Chrome was on `#/players`/`#/stats` or `#/live`) were not directly inspected.
2. **No new browser reproduction run:** Following the restriction against repeated risky reproduction attempts, no new live stress/reproduction loop was executed. Prior isolated Chromium measurements remain recorded in `docs/audit/standalone-pwa-first-delivery-freeze-investigation.md`.
3. **Missing attached specification file:** No attached detailed investigation prompt `.md` file was present in the repository.
4. **Indeterminate sub-cause of H1:** Without a live device observation (stale-frame test or `chrome://inspect`), we cannot yet distinguish between (a) frozen compositor repaint (JS alive), (b) stalled input routing, and (c) renderer/IPC main-thread stall.

---

## 6. Recommended Zero-Change Physical-Device Diagnostics (Smallest Next Step)

Run these three read-only checks on the affected Android device before authorizing any code change:

1. **Stale-Frame vs. Dead-Input Check:** When the freeze happens after tapping a direct run button (`0–6`), tap **Scorecard** *once*, switch to Chrome, and return to the standalone app.
   - If the **missing run appears** and/or the app has switched to **Scorecard** → JS and IndexedDB were alive; **compositor repaint stalled**.
   - If neither changed → **input routing or renderer main thread** stalled.
2. **Background Chrome Isolation Check:** Note which screen Chrome is on (especially `Players`/`Stats` vs `Live`), then close all Crease tabs in Chrome and score ball 1 of a synthetic test match in the standalone app only.
   - Helps isolate whether background Chrome `BroadcastChannel` wake-ups contribute to triggering H1.
3. **Remote DevTools (`chrome://inspect`):** While frozen, connect the Android device over USB and inspect the standalone WebAPK target in desktop Chrome:
   - Run `1 + 1` in Console (immediate reply proves the JS main thread is **not** blocked).
   - Check `location.hash` to confirm whether a `Dashboard`/`Scorecard` click actually updated the route behind a frozen frame.

**Status:** Follow-up investigation complete. Stopping and awaiting explicit owner authorization before implementing any change.
