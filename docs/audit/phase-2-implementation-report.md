# Phase 2 Implementation Report — Atomic Transactions, Write Locks & Match Recovery

**Project:** Crease Cricket Scorecard PWA  
**Scope:** Phase 2 only (`B6.1`, `B6.2`, `B6.3`, `B6.4`, and `B5.8` Phase 2 portion)  
**Database Schema Version:** Unchanged (`CreaseCricketDB` v2)  
**Backup Schema Version:** Unchanged (`v2`)

---

## 1. Implementation Summary

Phase 2 hardened IndexedDB transaction atomicity, prevented double-tap duplicate delivery writes, added active match/view recovery across page reloads with explicit loading guards, surfaced IndexedDB lifecycle and quota errors to users, and clamped/validated numeric match setup inputs before saving.

| Audit Item | Status | Summary of Changes |
| --- | --- | --- |
| **B6.1** — Atomic transactions | Implemented | Wrapped seed initialization and all live scoring mutations (`recordDelivery`, `handleUndo`, `handleStartSecondInnings`, `handleDeclareInnings`, `handleAbandonMatch`, `handleSaveEditedBall`, `handleDeleteEditedBall`) plus `MatchSetupView` match creation together with `refreshMatchSummary(matchId)` inside Dexie read-write transactions. `DashboardView` match deletion was already atomic and left unchanged. |
| **B6.2** — Reload recovery & async loading guard | Implemented | Added `src/utils/recovery.ts` for hash + `localStorage` (`crease:last-route`) route persistence and resolution. Updated `src/App.tsx` to drop default `[]` values on `useLiveQuery` calls so `undefined` distinguishes initial loading from empty/missing records, render a loading card while data loads, and show a `"Match not found"` recovery card when a persisted match ID no longer exists. |
| **B6.3** — Write locks, transactional sequence allocation & write error feedback | Implemented | Added `getNextMatchDeliverySequence(matchId)` in `src/db/database.ts` for transactional sequence allocation inside `recordDelivery`. Added a synchronous `writingRef` lock and `isSaving` state via `runExclusiveWrite` in `src/components/LiveScoringView.tsx`, disabled scoring/undo/modal submit buttons while saving, kept Extra/Wicket/Edit modals open on failure, and displayed `role="alert"` error banners with `getDatabaseErrorMessage`. |
| **B6.4** — IndexedDB lifecycle & storage error handling | Implemented | Registered Dexie `blocked` and `versionchange` listeners in `CreaseDatabase` constructor (closing the DB on `versionchange`), guarded initial `db.open().catch(...)` for non-browser environments, exposed `subscribeStorageIssue` / `clearStorageIssue` / `getDatabaseErrorMessage`, added a `role="alert"` Reload/Dismiss banner in `src/App.tsx`, and wrapped `<AppContent />` in a lightweight `StorageErrorBoundary`. |
| **B5.8 (Phase 2 portion)** — Match setup input clamping & start error handling | Implemented | Added `clampInt` in `src/utils/recovery.ts`, validated/clamped numeric inputs (`oversPerInnings`, `ballsPerOver`, `widePenalty`, `noBallPenalty`, `playersPerSide`, and optional `maxOversPerBowler`) in `src/components/MatchSetupView.tsx`, added `step={1}` attributes where appropriate, wrapped `quickAddCasualPlayer` and `handleStartMatch` in `try/catch` with user-visible error messages, added a `submitting` guard, and made match creation + summary refresh atomic. |

---

## 2. Files Created and Modified

### Created
- `src/utils/recovery.ts` — Pure TypeScript helpers (`PersistedView`, `RouteState`, `LAST_ROUTE_STORAGE_KEY`, `clampInt`, `formatRouteHash`, `parseRouteFromHash`, `serializeStoredRoute`, `parseStoredRoute`, `resolveInitialRoute`).
- `tests/recovery.test.ts` — Unit tests covering `clampInt`, hash formatting/parsing, stored route serialization/parsing, `resolveInitialRoute`, `getDatabaseErrorMessage`, and `subscribeStorageIssue`/`clearStorageIssue`.
- `docs/audit/phase-2-implementation-report.md` — This report.

### Modified
- `src/db/database.ts` — Added `StorageIssue`, `subscribeStorageIssue`, `clearStorageIssue`, `getDatabaseErrorMessage`, `blocked`/`versionchange` listeners, guarded `db.open().catch(...)`, and `getNextMatchDeliverySequence(matchId)`.
- `src/db/seed.ts` — Moved `refreshMatchSummary(matchId)` inside the seed `db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], ...)`.
- `src/components/LiveScoringView.tsx` — Added `runExclusiveWrite`, `writingRef` synchronous lock, `isSaving` button disables, `noticeTimerRef` cleanup, error-styled `role="alert"` notice banner, transactional `getNextMatchDeliverySequence`, and atomic transactions on all 7 match/delivery mutations.
- `src/components/MatchSetupView.tsx` — Added `clampInt` clamping and integer validation, `step={1}` on integer inputs, `submitting` double-click guard, transactional match creation + `refreshMatchSummary`, and `try/catch` error reporting via `getDatabaseErrorMessage`.
- `src/App.tsx` — Added initial route recovery from URL hash and `localStorage`, `hashchange` sync, `useLiveQuery` loading detection with stable module-level `EMPTY_*` arrays, loading state and `"Match not found"` recovery cards for `live`/`scorecard` views, storage issue banner, and `StorageErrorBoundary`.

### Explicitly Untouched (Constraint Verification)
- **Phase 1 files preserved:** `src/engine/scoring.ts`, `src/types/cricket.ts`, `tests/scoring.test.ts`
- **Backup/restore untouched:** `exportBackupPayload`, `validateBackupPayload`, `restoreBackupPayload`, `clearAllData`, `src/components/DataSettingsView.tsx`
- **PWA & unrelated UI untouched:** `vite.config.ts`, `src/main.tsx`, `src/hooks/usePWAInstall.ts`, `src/components/PWAInstallButton.tsx`, `src/components/LayoutShell.tsx`, `index.html`, `src/index.css`
- **Dependencies untouched:** `package.json` (no packages added or removed)

---

## 3. Key Code Changes & Transaction Boundaries

### Database & Transaction Boundaries (`src/db/database.ts`, `src/db/seed.ts`)
- **`getNextMatchDeliverySequence(matchId)`** queries `db.deliveries.where('matchId').equals(matchId).toArray()` and returns `maxSeq + 1`. Called inside a `db.transaction('rw', [db.matches, db.deliveries], ...)` block so sequence numbers cannot collide under rapid double-taps or stale React props.
- **`blocked` handler** notifies subscribed UI that another open Crease tab is blocking a schema upgrade.
- **`versionchange` handler** calls `this.close()` to release the lock promptly and notifies subscribed UI to reload.
- **`typeof indexedDB !== 'undefined'` guard** prevents eager `db.open()` rejection when `src/db/database.ts` is imported in Node-based tests without a browser IndexedDB implementation.
- **Seed transaction** now runs `refreshMatchSummary(matchId)` inside the same `rw` transaction over `[db.players, db.teams, db.matches, db.deliveries]`.

### Live Scoring Write Lock & Atomic Mutations (`src/components/LiveScoringView.tsx`)
All 7 mutations run through `runExclusiveWrite` (synchronous `writingRef` mutex + `isSaving` UI disable state) and wrap their reads, writes, and `refreshMatchSummary(match.id)` inside `db.transaction('rw', [db.matches, db.deliveries], ...)`:
1. `recordDelivery` — Allocates `sequence` transactionally, puts `DeliveryEvent`, calls `refreshMatchSummary`; returns `Promise<boolean>` so Extra/Wicket modals stay open if a write fails.
2. `handleUndo` — Queries `[matchId+inningsNumber]` inside the transaction, deletes the latest delivery by `(sequence, timestamp)`, and refreshes summary.
3. `handleStartSecondInnings` — Re-reads `latest = await db.matches.get(match.id)` inside the transaction and guards `!latest || latest.inningsMeta[2]` before updating.
4. `handleDeclareInnings` — Re-reads `latest` inside the transaction, marks `declared: true`, and refreshes summary.
5. `handleAbandonMatch` — Updates match status inside the transaction and only navigates to the scorecard on success.
6. `handleSaveEditedBall` — Captures `editingBall`, puts the updated event, and refreshes summary atomically.
7. `handleDeleteEditedBall` — Captures `editingBall.id`, deletes it, and refreshes summary atomically.

### Reload Recovery & Loading Guards (`src/utils/recovery.ts`, `src/App.tsx`)
- **Priority order in `resolveInitialRoute(hash, storedRaw)`:**
  1. Valid URL hash (`#/live/:id`, `#/scorecard/:id`, `#/players`, etc.)
  2. Explicit root hash `#/` → `{ view: 'dashboard', matchId: null }`
  3. Valid `localStorage` entry under `crease:last-route`
  4. Default `{ view: 'dashboard', matchId: null }`
- **`useLiveQuery` loading state:** Removed default `[]` arguments so `undefined` distinguishes pending IndexedDB reads from an empty store. Module-level `EMPTY_PLAYERS`, `EMPTY_TEAMS`, `EMPTY_MATCHES`, and `EMPTY_DELIVERIES` keep `useMemo` references stable during initial load.
- **Recovery cards:** While `isMatchView && isLoadingData`, displays `"Loading match from local storage..."`. Once loaded, if `!activeMatch`, displays `"Match not found"` with a `"Back to Dashboard"` button instead of rendering a blank screen or silently redirecting.
- **History & storage safety:** Both `localStorage` read/write and `window.history.replaceState` are wrapped in `try/catch` for restricted or private-browsing environments.

### Match Setup Validation & Clamping (`src/components/MatchSetupView.tsx`)
- `clampInt` constrains numeric inputs cleanly (flooring decimals, clamping to `[min, max]`, falling back on `NaN`/`Infinity`).
- `handleProceedToOpeners` verifies whole numbers for `oversPerInnings` (1–99), `ballsPerOver` (1–12), and optional `maxOversPerBowler` (1–`safeOvers`).
- `handleStartMatch` prevents duplicate submissions via `submitting`, clamps all numeric `config` fields before persisting, runs `db.matches.put(match)` + `refreshMatchSummary(matchId)` inside a single transaction, and surfaces failures via `getDatabaseErrorMessage`.

---

## 4. Tests Executed & Results

### Scoring Engine Regression Suite (`npm test` → `tests/scoring.test.ts`)
- **Result:** **20 / 20 passed** across **6 suites** (0 failed, 0 skipped, ~798 ms)
- **Suites covered:**
  1. Core scoring calculations & formatting
  2. Over management & strike rotation
  3. Wickets, extras & dismissal attribution
  4. Chase results, ties, and career statistics
  5. Phase 1 regressions: free-hit laws & persistence (`B1.2`, `I1.1`)
  6. Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (`B5.1`–`B5.7`, `I5.1`)

### Phase 2 Recovery & Error Mapping Suite (`npx tsx --test tests/recovery.test.ts`)
- **Result:** **17 / 17 passed** across **5 suites** (0 failed, 0 skipped, ~1210 ms)
- **Suites covered:**
  1. `clampInt` (4 tests) — valid bounds, decimal flooring, under-min/over-max clamping, `NaN`/`Infinity` fallback
  2. Route hash formatting and parsing (3 tests) — simple/match routes, URI encoding/decoding, invalid/malformed/missing-ID rejection
  3. Stored route serialization and parsing (3 tests) — round-trips, match view without ID normalized to dashboard, corrupt JSON/wrong shape/empty ID rejection
  4. `resolveInitialRoute` (4 tests) — hash precedence, explicit `#/` override, `localStorage` fallback, dashboard default
  5. Database error messaging and storage issue subscriptions (3 tests) — `QuotaExceededError`, `VersionError`, `DatabaseClosedError`, `InvalidStateError`, `OpenFailedError`, unknown error fallback, initial `null` delivery, clear notification, unsubscribe cleanup

*(Note: `npm test` in `package.json` runs `tsx --test tests/scoring.test.ts` only; `package.json` was left unmodified per constraints, so `tests/recovery.test.ts` was executed directly with `npx tsx --test tests/recovery.test.ts`.)*

---

## 5. TypeScript Validation & Production Build Results

| Command / Check | Result | Notes |
| --- | --- | --- |
| `tsc --noEmit` (`lint_applet`) | Passed (0 errors) | Clean type check across app and test sources |
| `vite build` (`compile_applet`) | Succeeded | Production bundle compiled cleanly |

---

## 6. Backward-Compatibility Assessment

- **IndexedDB schema unchanged:** `CreaseCricketDB` remains at schema version `2` with identical table names and indexes. No migration runs for existing users.
- **Backup payload compatibility:** `CURRENT_BACKUP_SCHEMA_VERSION` remains `2`; export/validate/restore/clear code was not modified.
- **Delivery sequence semantics preserved:** `sequence` remains strictly monotonic per `matchId` (starting at `1` for a match with no deliveries), matching existing persisted matches and replay ordering.
- **Route URLs backward compatible:** Opening the app root without a hash still lands on the dashboard when no prior route is saved, and explicitly navigating to `#/` always overrides any cached route.

---

## 7. Known Limitations & Unresolved Issues

### Testing Limitation (Phase 2)
- Full browser-level IndexedDB rollback, multi-tab `blocked`/`versionchange` events, and concurrent transaction interleaving were not executed in Node because `fake-indexeddb` is not installed and `package.json` was kept unchanged. Those behaviors should be smoke-tested in a browser (two tabs + DevTools storage/offline tools) or with an IndexedDB test shim if approved later.

### Deferred to Later Phases (Not Implemented Here)
- **Phase 3:** Backup schema validation/import safety, merge restore conflict handling, seed race guard refinement (`I3.1`), and JSON restore UI (`DataSettingsView.tsx`).
- **Phase 4:** Free-hit UI modal dismissal filtering, inline delivery correction state reconstruction, and remaining scoring UI edge cases (`B5.3` UI portion, `B5.8` remaining UI items).
- **Phase 5+:** Career statistics refinements, PWA service-worker update handling during live matches, and broader UX/accessibility enhancements.

---

## 8. Scope Confirmation

- **Phase 2 is complete.**
- **No Phase 3 or later work has been started.**
- Implementation stops here pending review and explicit approval for Phase 3.
