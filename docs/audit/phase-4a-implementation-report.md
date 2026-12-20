# Crease Cricket Scorecard PWA — Phase 4A Implementation Report

**Phase:** 4A — Free-Hit UI & Scorecard Corrections  
**Baseline:** Phases 1, 2, and 3 accepted  
**Database Schema:** IndexedDB v2 (**unchanged**)  
**Backup Schema:** v2 (**unchanged**)  
**Status:** Complete — awaiting approval before Phase 4B

---

## 1. Exact Files Changed

| File | Action | Purpose |
|---|---|---|
| `src/utils/scoringUi.ts` | Created | Pure, dependency-free Phase 4A helpers delegating strictly to Phase 1 exports (`FREE_HIT_ALLOWED_DISMISSALS`, `NON_DELIVERY_MATCH_EVENTS`, `isDismissalAllowedOnFreeHit`, `DISMISSAL_LABELS`) |
| `src/components/LiveScoringView.tsx` | Modified | Wired Phase 4A helpers into Wicket sheet, defensive submission validation, disallowed free-hit label suppression in Recent Balls, and high-contrast `FREE HIT` scoreboard badge |
| `src/components/ScorecardView.tsx` | Modified | Displayed all unique bowlers from `ov.bowlerIds` (with `ov.bowlerId` fallback) and suppressed active dismissal styling for historical disallowed free-hit dismissals in Ball-by-Ball view |
| `tests/phase4a.test.ts` | Created | 12 focused regression tests across 5 suites covering all Phase 4A requirements |
| `docs/audit/phase-4a-implementation-report.md` | Created | This report |

No changes were made to `src/engine/scoring.ts`, `src/db/database.ts`, `src/utils/backup.ts`, `src/types/cricket.ts`, `package.json`, IndexedDB version, or backup schema.

---

## 2. Findings Addressed

| Finding | Summary | Implementation |
|---|---|---|
| **F4-A1** | Free-hit dismissal UI restrictions | `openWicketSheet()` defaults to `'run-out'` when `activeInnings.nextBallIsFreeHit` is true (`getDefaultDismissalType`). Wicket sheet `<select>` renders only `getAvailableDismissalOptions(isFreeHit)`, derived strictly from `FREE_HIT_ALLOWED_DISMISSALS`, `isDismissalAllowedOnFreeHit`, and `NON_DELIVERY_MATCH_EVENTS` (`run-out`, `obstructing-field`, `retired-hurt`, `retired-out`, `timed-out`). Non-delivery match events are annotated `(keeps Free Hit)` when a free hit is active. `handleConfirmWicket` runs `buildWicketDeliveryPayload()` defensively and shows a visible error notice if an invalid dismissal is submitted, never calling `recordDelivery`. |
| **F4-A2** | Disallowed free-hit dismissal display | Both `LiveScoringView.tsx` (Recent Balls) and `ScorecardView.tsx` (Ball-by-Ball tab) now use `getDeliveryDismissalDisplay(d)`. Disallowed free-hit `event.wicket` entries (`isWicketDisallowedOnFreeHit === true`) are rendered in muted italic text (`<Dismissal> (not out — Free Hit)`) instead of active/red dismissal styling. Permitted dismissals and non-delivery match events keep normal styling. |
| **F4-A3** | Stale run-out fields & numeric validation | Added `handleDismissalTypeChange` using `normalizeWicketFormForDismissal()`: switching away from `'run-out'` clears `wicketRuns`, `wicketExtraType`, and `wicketCrossed`; switching to a dismissal without fielder support clears `fielderId`; switching to a striker-only dismissal resets `dismissedId` to the striker. Added `clampWicketRuns()` (integer floor, non-negative, upper bound `MAX_WICKET_RUNS = 6`) on both the `<input>` (`min={0} max={6} step={1}`) and inside `buildWicketDeliveryPayload()`. Non-run-out submissions also explicitly zero `batRuns`, `extraType`, `extraRuns`, and `crossed`. |
| **F4-A4** | Striker-only dismissal selection | Added `canDismissNonStriker()` (`run-out`, `obstructing-field`, `retired-hurt`, `retired-out`, `timed-out` allow non-striker; `caught`, `bowled`, `lbw`, `stumped`, `caught-and-bowled`, `hit-wicket` are striker-only). Disables non-striker button with `(striker only)` label, auto-resets `dismissedId` to striker on type change, and validates inside `buildWicketDeliveryPayload()`. |
| **F4-A5** | Free Hit visual indicator visibility | Replaced inline `FREE HIT · ` text with a high-contrast amber badge (`role="status"`, `bg-[#F59E0B] text-[#111815] font-bold`) in the scoreboard header alongside `CRR`, with `flex-wrap` so mobile and desktop keep the layout compact without overflowing. |
| **F4-D5** | Shared-over bowler display in Scorecard | `ScorecardView.tsx` Overs tab uses `getOverBowlerNames(ov, resolveName)` to show all unique bowlers from `ov.bowlerIds` joined with `' / '`, deduplicating repeated IDs/names and falling back to `[ov.bowlerId]` for older records without `bowlerIds`. Maiden calculation and scoring engine behavior remain untouched. |

---

## 3. No-Ball Model Note (Documented Without Changing Semantics)

Per the Phase 4A instructions, `DeliveryEvent` and `src/engine/scoring.ts` no-ball semantics were inspected and preserved intact:
- `buildWicketDeliveryPayload()` preserves the existing run-out mapping: `wide` / `bye` / `leg-bye` store runs in `extraRuns` (`batRuns = 0`), while `no-ball` and normal deliveries store runs in `batRuns` (`extraRuns = 0`).
- **Separate pre-existing model/UI limitations documented (not changed in Phase 4A):**
  1. `DeliveryEvent` has a single `extraType` and `extraRuns`, so a `no-ball` cannot simultaneously represent batter runs **and** running byes/leg-byes on the same ball, nor distinguish running **leg-byes** from **byes** off a no-ball (`scoring.ts:185–188` always adds them to `byeAdd`).
  2. In the Wicket sheet, a `run-out` off a `no-ball` maps `wicketRuns` to `batRuns` only (there is no separate input for running byes off a no-ball during a run-out).

---

## 4. Tests & Validation Results

### Automated Test Suites (`npx tsx --test`)
Executed using the repository's existing Node test runner (`tsx --test`, zero new dependencies):
- `tests/scoring.test.ts` — passed
- `tests/recovery.test.ts` — passed
- `tests/backup.test.ts` — passed
- `tests/phase4a.test.ts` — **12/12 passed (5 suites)** covering:
  1. Free-hit dismissal whitelist alignment with `FREE_HIT_ALLOWED_DISMISSALS` and `NON_DELIVERY_MATCH_EVENTS`, and disallowed types blocked.
  2. Default selection (`'run-out'` on free hit, `'caught'` on normal deliveries).
  3. Defensive submission validation (rejects disallowed free-hit dismissals with clear message, accepts permitted dismissals & non-delivery match events, rejects empty `dismissedId`, rejects non-striker on striker-only dismissals, preserves existing `run-out` extra mappings).
  4. Stale `run-out` field cleanup, unsupported fielder clearing, and striker reset when switching dismissal types.
  5. Striker-only vs non-striker allowed dismissal rules and fielder support rules.
  6. Negative, decimal, empty, `NaN`, `Infinity`, and oversized (`> 6`) `wicketRuns` clamping both in UI helper and inside submission builder.
  7. Free-hit persistence across wides, no-balls, and `retired-hurt` until a valid delivery completes.
  8. Suppression of active dismissal styling/labels for historical disallowed free-hit dismissals while preserving `Retired Hurt` and `Run Out`.
  9. Shared-over bowler display (`'A. Sharma / R. Khan'`), duplicate ID/name deduplication, and legacy fallback when `bowlerIds` is missing.

**Total test run:** `73 tests`, `20 suites`, **73 passed, 0 failed**.

### TypeScript & Production Build
- `tsc --noEmit` (`lint_applet`): **passed (exit code 0)**
- `vite build` (`compile_applet`): **passed — Build succeeded**

*(During verification, `tsc --noEmit` caught two missing fixture properties in the new `tests/phase4a.test.ts` — `mode: 'team'` and `accentColor: '#0E6B47'` — which were fixed immediately and re-verified clean.)*

---

## 5. Browser Verification Results

Verified live in headless Chromium (`playwright-cli`) against `http://localhost:3000/` after restarting the dev server (sample squads loaded, live match created):

| Check | Result |
|---|---|
| `No Ball` → `FREE HIT` badge visible (desktop) | **Pass** — amber `FREE HIT` (`role="status"`) displayed beside `CRR 0.00`, score `1/0 (0.0)`. |
| `Wide` on free hit → `FREE HIT` persists | **Pass** — `FREE HIT` badge remained visible after `wd`, score `2/0 (0.0)`. |
| Wicket sheet on free hit | **Pass** — defaulted to `Run Out` (`[selected]`); only `Run Out`, `Retired Hurt (keeps Free Hit)`, `Retired Out (keeps Free Hit)`, `Obstructing Field`, and `Timed Out (keeps Free Hit)` appeared. Disallowed dismissals (`Caught`, `Bowled`, `LBW`, `Stumped`, `Caught & Bowled`, `Hit Wicket`) were absent/unselectable. |
| `Retired Hurt` on free hit | **Pass** — fielder/run-out controls hidden; after confirming, `FREE HIT` badge remained active, score remained `2/0`, and `Omar Farooq` replaced `Noah Bennett`. |
| Valid `Run Out` (+1 run) on free hit | **Pass** — consumed `FREE HIT` badge, score became `3/1 (0.1)`, badge `W+1`, `Daniel Hughes` replaced `Omar Farooq`. |
| Normal delivery Wicket sheet (`Caught`) | **Pass** — defaulted to `Caught`; label displayed `(striker only)`; non-striker button `L. Carter` rendered `[disabled]`. |
| Mid-over bowler change → Scorecard `Overs` tab | **Pass** — after replacing `Arjun Mehta` with `Rohan Kulkarni` mid-over, Scorecard `Overs` tab displayed `Over 1 · Arjun Mehta / Rohan Kulkarni` (`5 runs · 1 wicket`). |
| Mobile viewport (`375 × 812`) after `No Ball` | **Pass** — `FREE HIT` badge rendered visibly (`x: 202.8, y: 102, w: 64.2, h: 18.7`) with zero horizontal overflow (`scrollWidth: 375, innerWidth: 375`). |
| Console errors / warnings | **Pass** — zero errors or warnings (only standard React DevTools info message). |

*(Note: Historical disallowed free-hit dismissal display in `LiveScoringView` and `ScorecardView` was verified via unit tests driving `getDeliveryDismissalDisplay()` from `computeInnings()` output, because the hardened UI prevents creating new disallowed free-hit dismissals through normal live scoring.)*

---

## 6. Known Limitations & Deferred Issues

Out of scope for Phase 4A and intentionally **not** modified:
- **Phase 4B (deferred):** Edit Ball modal normalization/clamping/delete confirmation, stripping derived `isFreeHit`, clearing transient crease overrides on edit/delete, syncing `match.inningsMeta[2].target`, abandoned-match read-only panel + mutation guards, moving `initInningsBreakDefaults()` to `useEffect`, gating Extra/Wicket sheets when awaiting batter/bowler, and remaining `disabled={isSaving}` guards.
- **Phase 4C (deferred):** Deterministic downstream delivery reconstruction on edits/deletions, expanded Edit Ball modal (`bowlerId` / wicket fields), and mobile Recent Balls edit drawer.
- **Phase 4D (deferred):** Undo reopening declared innings and confirmable rollback of empty 2nd-innings start.
- **Engine/model items deferred:** `retired-hurt` partnership splitting (F4-D4) and `DeliveryEvent` no-ball simultaneous bat+bye / leg-bye distinction documented in Section 3.

---

## 7. Confirmation of Constraints

- **IndexedDB schema version remains v2** — unchanged.
- **Backup schema version remains v2** — unchanged.
- **No dependencies added.**
- **No Phase 4B, 4C, or 4D work started.**
- **All Phase 1, 2, and 3 functionality preserved and passing (73/73 tests).**
- **Stopping after Phase 4A pending explicit approval.**
