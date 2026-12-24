# Common Player CP-5B — Implementation Report

**Date:** 2026-12-24  
**Slice:** CP-5B (Timeline-Filtered Player Selectors, Bowler Replacement-Reason UX, and `RecentBallsDrawer` Historical `(CP)` Labels)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-` (`main`)

---

## 1. Baseline Verification

- **Observed Remote `main` HEAD before editing:** `484d3303ae45530add3fc4def135371e163f779d` (CP-5A and `docs/audit/cp5_readiness_audit_report.md` already present on `main`).
- **Pre-edit workspace parity:** `MODIFIED: []`, `NEW_LOCAL: []`, `MISSING_LOCAL: []` — exact byte-for-byte parity with `484d3303ae45530add3fc4def135371e163f779d`.
- **Workspace Git status:** No `.git` metadata, `gh` CLI, or push credentials exist in this AI Studio shell. Automated shell commit/push is unavailable; no push or remote verification of CP-5B occurred.

---

## 2. Exact Changed Files (Authorized Scope Only)

1. `src/components/LiveScoringView.tsx`
   - Derived `currentBowledCount`, `orderedMatchDeliveries`, and `priorBowledCountById` from chronological match deliveries (`countBowledDeliveries` + `isNonDeliveryMatchEvent`).
   - Replaced static `*.playerIds` with `getEligibleRosterForSideAtDeliveryCount` for CP-enabled matches (preserving static `playerIds` unchanged for non-CP matches) in:
     - Innings 2 opener defaults (`getInitialInningsBreakSelection`) and all three Innings 2 opener `<select>` lists (`s2Striker`, `s2NonStriker`, `s2Bowler`);
     - wicket fielder selector (additionally excluding active striker, non-striker, and chosen incoming batter when CP mode is enabled);
     - Bowler Selection Sheet (disabling active batters, computing per-side legal-ball quota via `getBowlerLegalBallsForSide`, preserving previous-over indication).
   - Formatted picker option names with `formatPlayerDisplayName(..., currentBowledCount)` without mutating `playerNameMap` or stored player identities.
   - Added exported pure helpers `getUnfinishedOverBowlerIdForUi` (`!awaitingNewBowler && currentOverBalls.length > 0`), `getAllowedMidOverBowlerReplacementReasons` (returns `['sole-remaining-batter']` when the departing unfinished-over bowler entered batting, `['injury', 'unable-to-continue']` on other CP unfinished-over replacements, and `[]` on end-of-over, empty over, or non-CP matches), `isForcedMidOverBowlerReplacementRequired` (`getAllowedMidOverBowlerReplacementReasons(params).length > 0`), and `FORCED_BOWLER_REPLACEMENT_OPTIONS` (`sole-remaining-batter`, `injury`, `unable-to-continue`).
   - Added required inline replacement-reason selector inside the Bowler Selection Sheet whenever `requiresForcedReplacementReason` is `true` (no default selected; selecting the same bowler requires no reason; no prompt on ordinary end-of-over selection).
   - Forwarded `bowlerReplacementReason` to `recordDeliveryAtomically` on mid-over replacements (gated by `allowedReplacementReasons.some(...)`); cleared `pendingBowlerReplacementReason`, `draftReplacementReason`, and `bowlerSheetError` in `clearTransientCreaseState` (save/undo/declare/abandon/rollback/reopen/edit/delete) and `closeBowlerSheet(requiresForcedReplacementReason)` / `closeBowlerSheet(true)` (Cancel/`X`/backdrop).
   - Passed `match` and `priorBowledCountById` to `<RecentBallsDrawer>`.
2. `src/components/EditDeliveryModal.tsx`
   - Added exported pure helpers `getBowledDeliveryCountBeforeTarget` (counts wides/no-balls, excludes non-delivery retirement/timed-out events, spans both innings) and `getEditDeliveryEligibleRosters` (filters batting/bowling rosters via `getEligibleRosterForSideAtDeliveryCount` immediately **before** `targetBall`, excludes active striker/non-striker from `fielderPlayerIds` in CP mode, preserves static `playerIds` for non-CP matches).
   - Updated all 5 player selects (Bowler, Striker, Non-striker, Fielder/keeper, Incoming batter) to use `eligibleRosters` and format names via `formatPlayerDisplayName(..., eligibleRosters.priorBowledCount)`.
3. `src/components/RecentBallsDrawer.tsx`
   - Added optional `match` and `priorBowledCountById` props (with an internal exact-count fallback when `match` is provided without the map).
   - Formatted bowler and striker labels with `formatPlayerDisplayName(..., priorCount)` so deliveries prior to promotion never show `(CP)` and legacy non-CP matches never show `(CP)`.
4. `tests/common-player-cp5.test.ts`
   - Added 11 focused CP-5B tests (16 total across 7 suites): `RecentBallsDrawer` historical `(CP)` labels (with wide, no-ball, and non-delivery `retired-hurt`), legacy non-CP drawer parity, cross-innings `getBowledDeliveryCountBeforeTarget`, membership transition filtering, Innings 2 opener selector filtering, `getAllowedMidOverBowlerReplacementReasons` / `isForcedMidOverBowlerReplacementRequired` rules (sole-remaining-batter vs. injury/unable-to-continue vs. end-of-over/empty/non-CP), `LiveScoringView` reason gating/forwarding/reset checks, `EditDeliveryModal` export sanity check, and real Dexie v2 + `fake-indexeddb` persistence tests for `recordDeliveryAtomically` (`injury`, `unable-to-continue`, ordinary end-of-over, and the missing-reason guard + pre-existing `sole-remaining-batter` DB/engine blocker).
5. `docs/audit/common-player-cp5b-implementation-report.md` *(new)* — this report.

### Explicitly Untouched
- `src/engine/*`, `src/db/*`, `src/types/*`, `src/utils/*`, `src/components/MatchSetupView.tsx`, `src/components/HistoryStatsView.tsx`, `src/components/PlayerProfileModal.tsx`, `src/components/ScorecardView.tsx`, `src/components/PlayersView.tsx`, `src/App.tsx`, `package.json`, `bun.lock`, Dexie v2 schema, Backup v4 format, and `docs/audit/cp5_readiness_audit_report.md` (preserved on remote `main`).
- No CP-5C work started. No deployment or migration performed.

---

## 3. Validation Results

| Check | Result |
|---|---|
| `npx tsx --test tests/common-player-cp5.test.ts` | **16/16 passed** (7 suites, 0 failed) |
| `npx tsx --test tests/*.test.ts` | **287/287 passed** (81 suites, 0 failed) |
| `npm run lint` (`tsc --noEmit`) | **0 errors** |
| `npm run build` (`vite build`) | **Succeeded** |

*(During validation, `tsc --noEmit` flagged `string | null` assignability on the new `LiveScoringView` helper parameter types matching `ComputedInningsResult`; widened to `string | null | undefined` and re-ran all checks cleanly.)*

---

## 4. Remaining Limitations & Notes

- **Persistence location:** `recordDeliveryAtomically` persists `bowlerReplacementReason` on **`DeliveryEvent.bowlerReplacementReason`** (not on `match.membershipHistory`, which is only written by CP-5C's `applyMembershipChangeAtomically`).
- **Pre-existing DB/engine blocker (out of CP-5B scope to modify):** When a departing unfinished-over bowler enters batting, `recordDeliveryAtomically` (`src/db/database.ts:777-790`) blocks missing reasons with the `bowlerReplacementReason` guard, **but** even when `manualBowler: true`, replacement `bowlerId`, and `bowlerReplacementReason: 'sole-remaining-batter'` are supplied, it still forwards `currentUnfinishedOverBowlerId` to `validateCommonPlayerDeliveryEligibility` (`src/engine/commonPlayer.ts:872-898`) and `computeInnings` (`src/engine/scoring.ts:1323-1344`), which emit `bowler-committed-to-unfinished-over` / `sole-remaining-batter-requires-bowler-replacement` unconditionally. In addition, `getRemainingEligibleBattersAtCount` (`src/db/database.ts:518-534`) does not exclude active non-out batters. Completing the `sole-remaining-batter` direct-scoring persistence path requires a targeted `src/db/database.ts` + `src/engine/*` follow-up.
- `EditDeliveryModal` copies `targetBall` into local `draft` state inside `useEffect`, so interactive open-state rendering was verified via the exported pure `getEditDeliveryEligibleRosters` helper and TypeScript compilation rather than a browser/jsdom mount.
- In `LiveScoringView`, full end-to-end interactive clicking of the Bowler Selection Sheet radio buttons relies on React client state; the exact detection logic (`getUnfinishedOverBowlerIdForUi`, `getAllowedMidOverBowlerReplacementReasons`, `isForcedMidOverBowlerReplacementRequired`), reason options (`FORCED_BOWLER_REPLACEMENT_OPTIONS`), forwarding/gating, and transient-state reset paths are unit-tested directly.
- Full CP-5C membership management UI (`applyMembershipChangeAtomically`) and pre-match `commonPlayerMode: 'explicit'` setup remain intentionally deferred.

---

## 5. GitHub Sync Status

- **Push performed:** No (no `.git` metadata, `gh` CLI, or push credentials in this AI Studio workspace).
- **Remote verification of CP-5B:** Not performed (no commit pushed).
- **CP-5A status:** Already synced on remote `main` at `484d3303ae45530add3fc4def135371e163f779d` alongside `docs/audit/cp5_readiness_audit_report.md`.
- **Files to sync for CP-5B (5 files):**
  1. `src/components/LiveScoringView.tsx`
  2. `src/components/EditDeliveryModal.tsx`
  3. `src/components/RecentBallsDrawer.tsx`
  4. `tests/common-player-cp5.test.ts`
  5. `docs/audit/common-player-cp5b-implementation-report.md`
- **Suggested commit message:** `feat(cp5b): timeline-filtered selectors and forced bowler replacement reason UX`
