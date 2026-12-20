# Crease Cricket Scorecard PWA — Phase 4B Implementation Report

**Date:** 2026-12-20  
**Scope:** Phase 4B only (based on `docs/audit/phase-4-read-only-audit.md` and accepted Phase 4A implementation)  
**Baseline:** Phases 1, 2, 3, and 4A  
**Database Schema:** IndexedDB v2 (`CreaseCricketDB`, Dexie v2 / native IndexedDB version `20`) — unchanged  
**Backup Schema:** v2 — unchanged  
**Dependencies:** None added (`package.json` unchanged)

---

## 1. Exact Files Changed

| File | Type | Purpose |
| --- | --- | --- |
| `src/engine/scoring.ts` | Modified | Pre-check fix: hoisted `isRetirementOnly = isNonDeliveryMatchEvent(event)` above the `event.bowlerId` check and guarded `if (!isRetirementOnly && event.bowlerId)` so `retired-hurt`, `retired-out`, and `timed-out` cannot clear `awaitingNewBowler` or overwrite `currentBowlerId` between overs. |
| `src/db/database.ts` | Modified | Synchronized persisted `match.inningsMeta[2].target = inn1.totalRuns + 1` inside `refreshMatchSummary` when `match.inningsMeta[2]` exists (**F4-B5**). |
| `src/components/ConfirmModal.tsx` | Modified | Added optional `busy?: boolean` prop to block backdrop dismissal, Cancel, and Confirm clicks while an async write is in flight (**F4-B2, F4-C3**). |
| `src/utils/scoringUi.ts` | Modified | Added Phase 4B pure helpers: `MAX_EDIT_RUNS`, `RecordDeliveryOutcome`, `shouldCloseSheetAfterSave`, `isMatchWritable`, `clampEditRuns`, `stripDerivedDeliveryFields`, `normalizeEditedDelivery`, `applyEditExtraTypeChange`, and `getInitialInningsBreakSelection`. |
| `src/components/LiveScoringView.tsx` | Modified | Implemented Edit Ball validation/normalization, derived `isFreeHit` stripping, Delete `ConfirmModal`, transient crease-state clearing after successful edit/delete/declare/abandon, abandoned read-only panel + mutation guards (including Bowler selector button, current-over chips, Recent Balls rows, and in-transaction checks), run-once Innings Break defaults via `useEffect`, `RecordDeliveryOutcome` sheet gating, and `disabled={isSaving}` / `busy={isSaving}` guards. |
| `tests/phase4b.test.ts` | Created | Added 12 regression/unit tests covering the Free Hit retirement pre-check (including between overs), Edit Ball normalization/validation, `isFreeHit` stripping, sheet gating, abandoned match writeability, and Innings Break default selection. |
| `docs/audit/phase-4b-implementation-report.md` | Created | This report. |

---

## 2. Findings Addressed (Mapped to Audit IDs)

| Audit ID | Status | Summary of Implementation |
| --- | --- | --- |
| **Mandatory pre-check** (`retired-out` / `timed-out` on Free Hit) | Verified & Fixed | Verified in `computeInnings` that neither event advances legal/illegal delivery counts, over count, bowler stats, or batter balls, neither consumes `nextBallIsFreeHit`, and neither triggers unintended strike rotation. Fixed one subtle edge case in `src/engine/scoring.ts`: non-delivery match events recorded between overs no longer clear `awaitingNewBowler` or overwrite `currentBowlerId`. Covered by regression tests in `tests/phase4b.test.ts`. |
| **F4-B2** | Implemented | Edit Ball modal now uses `clampEditRuns` (`0..6`, integer), disables `batRuns` on `wide`/`bye`/`leg-bye` and `extraRuns` when `extraType` is `None`, applies clean transitions via `applyEditExtraTypeChange`, validates via `normalizeEditedDelivery`, rejects contradictory values (including `no-ball` with both `batRuns > 0 && extraRuns > 0`), preserves valid no-ball runs without silently discarding fields, displays clear inline `role="alert"` error messages, keeps the modal open on failure, blocks close/backdrop while saving, and routes `Delete` through `ConfirmModal`. |
| **F4-B3** | Implemented | `stripDerivedDeliveryFields` removes derived `isFreeHit` without mutating the source object. Applied in `openEditBall` (which reads the raw stored event from `deliveries` by ID), `normalizeEditedDelivery`, and `applyEditExtraTypeChange` before saving back to IndexedDB. Verified in raw IndexedDB after editing a Free Hit delivery (`hasIsFreeHit: false`). |
| **F4-B4** | Implemented | Added `clearTransientCreaseState()` (`manualSwapForSeq`, `pendingBatterId`, `pendingBowlerId`). Called strictly after successful edit or delete transactions in `handleSaveEditedBall` and `handleDeleteEditedBall` — never before a failed validation or failed write. Verified in browser that failed save kept `Swap` override intact and successful save cleared it. |
| **F4-B5** | Implemented | Inside `refreshMatchSummary` (`src/db/database.ts`), whenever `match.inningsMeta[2]` exists, `inningsMeta[2].target` is updated to `inn1.totalRuns + 1` in the same `db.matches.put(updated)` call. |
| **F4-C3** | Implemented | Added `disabled={isSaving}` guards on live scoring header/action controls (including Bowler selector button, Match Complete Undo, Innings Break Start/Undo, Extras/Swap/Bowler/End innings/Abandon match buttons), modal/sheet close and backdrop handlers, and `busy={isSaving}` on `ConfirmModal` instances. |
| **F4-C4** | Implemented | Called `clearTransientCreaseState()` after successful `handleDeclareInnings` and `handleAbandonMatch` transactions. |
| **F4-D1** | Implemented | Added `isMatchWritable(status)` (`status !== 'abandoned'`), defensive `isAbandoned` guards before and inside Dexie write transactions across `recordDelivery`, `handleUndo`, `handleStartSecondInnings`, `handleDeclareInnings`, `handleAbandonMatch`, `handleSaveEditedBall`, and `handleDeleteEditedBall`. When an abandoned match is opened directly via `#/live/<matchId>`, `LiveScoringView` renders a `"Match Abandoned · Read-Only"` panel (with View Full Scorecard and Back to Dashboard buttons) and disables current-over ball chips, Recent Balls rows, and the active Bowler selector button. |
| **F4-D2** | Implemented | Moved `initInningsBreakDefaults()` out of render into a run-once-per-entry `useEffect` guarded by `inningsBreakInitRef` using `getInitialInningsBreakSelection`. Clearing a dropdown keeps it cleared instead of overwriting it on re-render, and eliminates render-phase `setState`. |
| **F4-D3** | Implemented | Updated `recordDelivery` to return `Promise<RecordDeliveryOutcome>` (`'saved' | 'blocked' | 'failed'`). `handleConfirmExtra` and `handleConfirmWicket` close sheets strictly when `shouldCloseSheetAfterSave(outcome)` is true (`outcome === 'saved'`), keeping sheets open with user feedback on `'blocked'` or `'failed'`. `openExtraSheet` / `openWicketSheet` guard `isAbandoned` / `isSaving` / `isComplete` and redirect to batter/bowler selection when required. |

---

## 3. Important Decisions

1. **Reject contradictory `no-ball` edits instead of silently discarding fields:** In `normalizeEditedDelivery`, editing a `no-ball` with both `batRuns > 0` and `extraRuns > 0` returns an explicit validation error explaining that only one run field may be entered under the existing documented no-ball model. Valid combinations (`0/0`, `4/0`, `0/2`) are accepted untouched.
2. **Pre-check `isRetirementOnly` guard in `src/engine/scoring.ts`:** Hoisting `isRetirementOnly` above `if (event.bowlerId)` ensures non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`) never clear `awaitingNewBowler` or overwrite `currentBowlerId` when recorded between overs, without altering any normal delivery semantics.
3. **Browser verification caught an unguarded Bowler button on abandoned matches:** During live verification of `#/live/<abandoned-id>`, the active Bowler name button inside the Batters at Crease card remained clickable. Fixed in `src/components/LiveScoringView.tsx` by adding `disabled={isAbandoned || isSaving}` and an `if (!isAbandoned && !isSaving)` click guard, then rebuilt and re-verified in the browser.
4. **No new test dependencies (`fake-indexeddb` omitted):** Because no new dependencies are permitted in Phase 4B, unit tests remain pure Node `tsx --test` tests (`node:test` + `node:assert/strict`), and raw IndexedDB persistence checks (no `isFreeHit` persisted, Dexie schema version `20`, `inningsMeta[2].target`) were verified directly against live IndexedDB in headless Chromium.

---

## 4. Tests Added & Exact Results

### New Test File: `tests/phase4b.test.ts` (12 tests)
- **Pre-check (`retired-out` and `timed-out` on a Free Hit):**
  - Does not advance `legalBalls`, `oversDisplay`, `overs.length`, `bowlingStats[0].legalBalls`, or striker `balls`; preserves `nextBallIsFreeHit === true`; ignores `bowlerId`; does not credit bowler wicket; preserves surviving batter end without strike swap.
  - Between overs (`awaitingNewBowler === true`), does not clear `awaitingNewBowler` or overwrite `currentBowlerId`.
- **Edit Ball normalization & derived field stripping (F4-B2, F4-B3):**
  - `stripDerivedDeliveryFields` removes `isFreeHit` (`'isFreeHit' in stripped === false`) without mutating source object.
  - `clampEditRuns` clamps negative, decimal, oversized, non-numeric, and `NaN` values to `[0, 6]`.
  - `normalizeEditedDelivery` rejects 14 invalid/contradictory cases (decimals, negatives, `> 6`, `NaN`, `extraRuns > 0` on `None`, `batRuns > 0` on `wide`/`bye`/`leg-bye`, `0`-run `bye`/`leg-bye`, `no-ball` with both `batRuns > 0 && extraRuns > 0`).
  - `normalizeEditedDelivery` accepts all valid `None`, `wide`, `bye`, `leg-bye`, and `no-ball` combinations and strips `isFreeHit`.
  - `applyEditExtraTypeChange` clears invalid leftover fields cleanly while preserving valid `no-ball` runs.
- **Sheet gating, abandoned guards, and innings-break defaults (F4-D1, F4-D2, F4-D3):**
  - `shouldCloseSheetAfterSave` returns `true` only for `'saved'`, `false` for `'blocked'` and `'failed'`.
  - `isMatchWritable` returns `false` for `'abandoned'`, `true` for `'live'`, `'innings-break'`, `'completed'`.
  - `getInitialInningsBreakSelection` selects distinct opener/non-striker and opening bowler safely for normal, duplicate, single-item, and empty arrays.

### Full Test Run Command & Result
```text
npx tsx --test tests/scoring.test.ts tests/recovery.test.ts tests/backup.test.ts tests/phase4a.test.ts tests/phase4b.test.ts
```
- **Exit code:** `0`
- **Suites:** `23`
- **Tests:** `85` (`73` baseline from Phases 1–4A + `12` new Phase 4B tests)
- **Pass:** `85`
- **Fail:** `0`
- **Cancelled / Skipped / Todo:** `0 / 0 / 0`
- **Duration:** `3217.17 ms`

---

## 5. TypeScript & Production Build Results

- **TypeScript check (`npm run lint` / `tsc --noEmit`):** Passed with `0` errors.
- **Production build (`compile_applet` / `vite build`):** Succeeded (`Build succeeded - the applet is compiled`).
- Re-executed both `compile_applet` and `lint_applet` after the Bowler-button abandoned-match guard fix; both passed with `0` errors.

---

## 6. Browser Verification Results

Verified against the restarted dev server at `http://localhost:3000/` using headless Chromium (`playwright-cli`, session `p4b`, cleaned up after testing).

| Check | Result |
| --- | --- |
| Load Sample Teams & Match → create 2-over match `"Phase 4B Verification"` → start live scoring | Passed |
| Record `No Ball` → record `4` on Free Hit | Passed (`5/0`, `0.1 ov`) |
| Tap `Swap` (pending override: `Liam Carter *`) → open Edit Ball on delivery #2 (`4`) | Passed (`Extra runs` input disabled when Extra type is `None`) |
| Switch Extra type to `No Ball`, set `extraRuns = 1` alongside `batRuns = 4`, click `Save Correction` | Passed: inline `role="alert"` displayed `"On a no-ball, enter either bat runs or running bye extra runs, not both at once."`, modal stayed open, `Swap` override (`Liam Carter *`) was **not** cleared |
| Switch Extra type to `None`, set `batRuns = 6`, click `Save Correction` | Passed: score updated to `7/0 (0.1 ov)`, modal closed, `Swap` override cleared (`Noah Bennett *` back on strike) |
| Inspect raw IndexedDB `CreaseCricketDB` | Passed: `db.version === 20` (Dexie v2), both deliveries (including edited Free Hit delivery #2) have `hasIsFreeHit: false` |
| Edit Ball → `Delete` → `ConfirmModal` (`Cancel`) → `Delete` → `ConfirmModal` (`Delete Delivery`) | Passed: Cancel kept `7/0`; Confirm deleted delivery #2, reverted score to `1/0 (0.0 ov)`, restored `FREE HIT` badge |
| End 1st innings → Innings Break defaults populate once → clear Opening Striker to `""` | Passed: dropdown stayed on `"Select striker..."` (not overwritten) |
| Select Opening Striker → Start 2nd Innings | Passed: persisted `match.inningsMeta[2].target === 2` in IndexedDB |
| Record `0` in 2nd innings → Abandon match → open `#/live/m_5b7a2df3-d56` directly | Passed: rendered `"Match Abandoned · Read-Only"` panel, zero scoring keypad/Edit controls, Recent Balls row `[disabled]`, over chip non-interactive, Bowler selector button `[disabled]` (verified after fix & reload) |
| Mobile viewport (`375×812`) overflow check | Passed: `scrollWidth === 375`, `innerWidth === 375`, `overflow: false` |
| Console logs | Passed: `0` errors, `0` warnings (including zero React render-phase `setState` warnings) |

---

## 7. Unresolved Issues & Limitations

- **Documented no-ball model limitation (unchanged per scope):** A `DeliveryEvent` stores either batter runs (`batRuns > 0`) OR running bye extras (`extraRuns > 0`) on a `no-ball`, not both simultaneously. Phase 4B enforces this constraint explicitly in Edit Ball validation without changing the underlying model or schema.
- **Automated unit test coverage of `refreshMatchSummary` target sync (F4-B5):** Because `fake-indexeddb` is not installed and new dependencies were excluded, `src/db/database.ts`'s `refreshMatchSummary` target sync was implemented and verified by code inspection and live IndexedDB checks (`inningsMeta[2].target === 2` on innings start). Editing a 1st-innings delivery while in the 2nd innings is not exposed via the current live UI (which shows active innings deliveries only) and remains covered structurally by `refreshMatchSummary`.
- **Deferred items (explicitly excluded from Phase 4B):**
  - F4-B1 downstream delivery reconstruction
  - Expanded Edit Ball modal (editing wicket/bowler/striker)
  - F4-B6 mobile Recent Balls drawer
  - F4-C1 Undo after declared innings
  - F4-C2 rollback of empty second-innings start
  - F4-D4 retired-hurt partnership splitting
  - Phase 5 (career stats) and Phase 6 (PWA) changes

---

## 8. Schema & Compatibility Confirmation

- **IndexedDB schema:** Unchanged at **v2** (verified live via `indexedDB.open('CreaseCricketDB')` → native version `20`).
- **Backup schema:** Unchanged at **v2** (no changes to `src/utils/backup.ts` or backup payloads).
- **Existing saved matches/deliveries:** Fully compatible; `stripDerivedDeliveryFields` safely omits any transient `isFreeHit` field on save.

---

## 9. Phase Boundary Confirmation

- **No Phase 4C, Phase 4D, Phase 5, or Phase 6 work has been started.**
- Implementation is stopped after Phase 4B pending explicit approval for the next phase.
