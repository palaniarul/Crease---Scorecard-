# Crease Cricket Scorecard PWA — Phase 4C / 4D & Match Rules Implementation Report

## 1. Executive Summary

The combined **Phase 4C** (deterministic delivery reconstruction, expanded Edit Ball modal, scorer intent persistence, and responsive Recent Balls drawer), **Phase 4D** (declared-innings reopen/undo, empty 2nd-innings rollback, retired-hurt partnership splitting, and UI consistency polish), and **Match Rules** programme has been implemented sequentially across checkpoints **CP1 through CP6** while preserving all Phase 1–4B guarantees.

- **IndexedDB / Dexie schema:** Remains **v2** (native IndexedDB version `20`, no migration added).
- **Backup JSON schema:** Upgraded to **v3** (`SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]`, rejecting newer unknown schemas cleanly).
- **Dependencies:** No new external dependencies, backend services, login/accounts, or AI APIs added.
- **Verification status:** Automated suite **142/142 tests passing** across **41 suites**, `tsc --noEmit` **0 errors**, production build (`compile_applet`) **succeeded**.

---

## 2. Checkpoint Delivery Summary

### CP1 — Shared Data Contracts, Rule Defaults, Backup v3 & Extras Engine
- Defined Match Rules defaults and optional per-match rule fields on `MatchConfig` (`allowByes`, `allowLegByes`, `allowOverthrows`, `allowPenaltyRuns`, `allowRetiredHurt`, `allowRetiredHurtReturn`, `allowRetiredOut`, `allowDeclarations`, `allowAbandonment`, `allowedDismissals`, `maxWicketsOverride`, `rulesLockedAt`).
- Set new-match `noBallPenalty` default to `0` while retaining stored values on existing saved matches.
- Implemented mutually exclusive no-ball classification: batter-hit runs (`batRuns`) cannot be combined with running byes or leg-byes (`noBallExtraType` / `noBallExtraRuns` / `extraRuns`).
- Added MCC Law 19.8 overthrow fields (`overthrowRuns`, `overthrowIsBoundary`, `crossedBeforeThrow`) and delivery-attached penalty runs (`penaltyRuns`, `penaltyAwardedTo`: `'batting' | 'fielding'`).
- Upgraded backup validation/export to schema **v3** supporting v1/v2 migration and stripping derived `isFreeHit`.

### CP2 — Deterministic Reconstruction Engine & Retired-Hurt Policy
- Implemented pure `reconstructInningsDeliveries()` in `src/engine/scoring.ts` with:
  - Preservation of explicit scorer intent (`swapStrikeBefore`, `manualBowler`, `manualIncomingBatterId`, `manualIncomingBatterEnd`).
  - Legacy unflagged swap and mid-over bowler-change ambiguity detection (`severity: 'confirm'`).
  - Over-boundary bowler conflict detection when legality changes shift deliveries across overs.
  - Hard-block (`severity: 'error'`) when editing/deleting a 1st-innings delivery would make innings 1 incomplete while 2nd-innings deliveries exist.
  - Free Hit downstream wicket detection.
- Implemented Option A/C retired-hurt partnership policy (`F4-D4`): closes the existing partnership as unbroken on retirement, opens a fresh partnership for the incoming batter, and clears `isRetiredHurt` when the batter returns.
- Cleaned up tentative `run-out` crossed comment (`F4-D9`).

### CP3 — Phase 4D Lifecycle Fixes & Polish
- **Declared innings reopen / undo (`F4-C1`):** Added `clearInningsDeclarationMeta`, `buildReopenDeclaredInningsMatch`, and live UI actions to reopen a declared innings while keeping balls or undo the last ball & reopen.
- **Empty 2nd-innings rollback (`F4-C2`):** Added `canRollbackSecondInnings`, `buildSecondInningsRollbackResult`, and confirmable `Return to Innings Break` action restoring prior draft opener selections without `useLiveQuery` race conditions.
- **Busy gating & polish:** Enforced write busy gating (`F4-C3`), added the Extras / `This ov` secondary row to the 2nd-innings chase card (`F4-D6`), deduplicated `Did Not Bat` in `ScorecardView.tsx` (`F4-D7`), disabled `Swap` when fewer than two batters are active (`F4-D8`), and wired `getExternalFieldingPenaltyRuns` into both `LiveScoringView` and `ScorecardView`.
- Added `maybeClearRulesLockedAt` on undo/delete back to zero deliveries.

### CP4 — Match Rules Setup, Live Rules Modal & Transaction-Level Locking
- Created reusable `src/components/MatchRulesEditor.tsx` with `readOnly`, `disabled`, `lockReason`, `minPlayersPerSide`, and explicit validation (no silent clamping).
- Upgraded `MatchSetupView.tsx` to a 3-step wizard (`setup` → `rules` → `openers`) defaulting new-match `noBallPenalty` to `0`.
- Added live `Rules` modal in `LiveScoringView.tsx` with Dexie transaction-level locking (`isMatchRulesLocked`), squad-size validation, and `rulesLockedAt` stamped on delivery #1.
- Enforced `allowRetiredHurtReturn` in `src/engine/scoring.ts` and rule gating across extras, dismissals, declarations, and abandonment.

### CP5 — Expanded Edit Ball Modal, Intent Persistence & Atomic Reconstruction Wiring
- Created `src/components/EditDeliveryModal.tsx` supporting runs/extras (mutually exclusive no-ball classification), MCC Law 19.8 overthrows, batting/fielding penalty runs, bowler/batter/strike-swap editing, wicket add/edit/remove, and a live `reconstructInningsDeliveries()` preview with blocking errors, confirmation checkbox for `'confirm'` issues, and warning notes.
- Updated `src/utils/scoringUi.ts`:
  - `stripDerivedDeliveryFields()` removes derived `isFreeHit` and redundant zero/empty optional fields.
  - `normalizeEditedDelivery(event, config?)` delegates to `validateDeliveryExtras()` (using its `{ valid, error }` contract), enforces contradictory extraType/run rules (rejecting `extraRuns > 0` on normal deliveries, `batRuns > 0` on wide/bye/leg-bye, and zero-run bye/leg-bye), checks `MatchConfig` rules, and validates striker-only dismissals.
  - `buildRecordedDeliveryEvent()` stores pre-swap ends alongside `swapStrikeBefore: true` so replay flips ends exactly once, and persists `manualBowler` and `manualIncomingBatterId`/`manualIncomingBatterEnd`.
  - `applyEditExtraTypeChange()` clears `noBallExtraType`/`noBallExtraRuns` when leaving `'no-ball'`.
- Rewired `handleSaveEditedBall` and `handleDeleteEditedBall` in `src/components/LiveScoringView.tsx` inside atomic Dexie transactions (`db.transaction('rw', [db.matches, db.deliveries], ...)`), re-running `reconstructInningsDeliveries()`, bulk-updating only changed downstream rows, clearing `rulesLockedAt` when returning to 0 deliveries, and calling `refreshMatchSummary(match.id)`.
- Added `tests/phase4cd-edit-intent.test.ts` (11 unit tests).

### CP6 — Responsive Recent Balls Drawer & Final Regression Sweep
- Created `src/components/RecentBallsDrawer.tsx`:
  - Responsive bottom sheet on mobile (`rounded-t-3xl`), centered modal on desktop (`sm:rounded-2xl sm:max-w-xl`), constrained to `max-h-[85dvh]` with scrollable ball list and horizontally scrollable over pills to prevent overflow on narrow screens.
  - Includes **1st Inn / 2nd Inn** toggle when a 2nd innings exists so scorers can inspect, edit, or delete 1st-innings balls during the chase.
  - Uses 1-indexed `overNumber` filter pills (`All`, `Ov 1`, `Ov 2`, ...).
  - Displays delivery badge, bowler → striker, dismissal label (honoring disallowed Free Hit dismissals via `getDeliveryDismissalDisplay`), compact tags for overthrows/penalties/swap intent, running score, and explicit **Edit** and **Delete** buttons (hidden in abandoned read-only matches).
- Wired `RecentBallsDrawer` into `src/components/LiveScoringView.tsx`:
  - Added a compact mobile Recent Balls strip (`lg:hidden`) showing the latest 4 badges (or 1st-innings ball count before 2nd innings ball 1) and a `View all (N)` trigger.
  - Added a `View all` trigger to the desktop inline Recent Balls card (`hidden lg:block`).
  - Added `handleRequestDeleteFromDrawer()`: runs a quick `reconstructInningsDeliveries()` preview—clean deletions open `ConfirmModal` directly, while deletions with blocking errors or `'confirm'` downstream impacts open `EditDeliveryModal` so the scorer sees the full impact preview and required confirmation checkbox.

---

## 3. Verification Results

| Check | Result |
| --- | --- |
| Automated unit & regression suite (`npx tsx --test --test-reporter=spec tests/*.test.ts`) | **142 / 142 passed** (41 suites, 0 failed) |
| TypeScript check (`npm run lint` / `tsc --noEmit`) | **Passed** (0 errors) |
| Production build (`compile_applet` / Vite build) | **Succeeded** |
| IndexedDB / Dexie schema version check (`src/db/database.ts`) | **v2** (only `version(1)` and `version(2)`) |
| Backup JSON schema check (`src/utils/backup.ts`) | **v3** (`SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]`, rejects `> 3`) |
| Prohibited dialog check (`window.alert` / `window.open`) | **None found** in `src/` |

---

## 4. Key CP5–CP6 Test Coverage Note

- Fixed a real defect caught during CP5 verification: `normalizeEditedDelivery()` initially checked `.ok` instead of `.valid` on `validateDeliveryExtras()`, and lacked the explicit Phase 4B contradictory extra/run checks (`extraRuns > 0` on normal ball, `batRuns > 0` on wide/bye/leg-bye, and zero-run bye/leg-bye). Both were corrected and verified against all 142 tests.
- Fixed `overNumber` display in `RecentBallsDrawer.tsx` to match the engine's 1-indexed `overNumber` (`Ov 1`, `Ov 2`, ...).

---

## 5. Manual Browser Verification Checklist (Recommended)

Interactive browser verification at `375×812` and desktop widths was not executed in this CLI pass; the following spot checks are recommended on the live preview URL:
1. On a `375×812` mobile viewport during live scoring, confirm zero horizontal overflow and open **View all** to inspect deliveries across overs.
2. Switch between **1st Inn** and **2nd Inn** in the Recent Balls drawer during a chase; edit a 1st-innings delivery and verify `Chasing X`, `Need Y`, and the scorecard target update immediately.
3. Delete an earlier delivery with downstream impact from the drawer and verify it routes to the Edit Delivery modal with the downstream confirmation checkbox rather than silently deleting.
4. Confirm abandoned matches keep the drawer read-only (no Edit/Delete buttons) and lock Rules/scoring controls.
