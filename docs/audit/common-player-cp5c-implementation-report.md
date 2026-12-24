# Common Player CP-5C Implementation Report

**Status:** Implemented and locally verified — pending owner review and GitHub panel sync (not pushed, closed, deployed, or migrated).
**Date:** 2026-12-24
**Verified Remote Baseline (`main`):** `c95d28383ce21d5e2459e0ca2aa589a03a7c2dfe` (re-verified read-only via `git ls-remote https://github.com/palaniarul/Crease---Scorecard-.git refs/heads/main`; history preserved untouched — no commits, pushes, squashes, rewrites, or force-pushes performed).

---

## 1. Exact CP-5C File Scope (5 Files)

| File | Action | SHA-256 |
| --- | --- | --- |
| `src/components/MatchSetupView.tsx` | Modified | `4c91b120a6acf22571e3573f3f61848277fb8205958e5acd1e4e16b549cb49d9` |
| `src/components/MembershipSheet.tsx` | Created | `3e8e531dfaa57bd9dc91f590de01ba933550250edab4b6c184588f2a148ca9dc` |
| `src/components/LiveScoringView.tsx` | Modified | `9444a03c995bb494793932d248f176efbf13947c6952a31b5048db68d4fb01be` |
| `tests/common-player-cp5.test.ts` | Modified | `44065d04c7e9d8a58b957c235dce63318f982a5f22c659674ac2c645be8401f2` |
| `docs/audit/common-player-cp5c-implementation-report.md` | Created | *(this report)* |

### Explicitly Untouched Boundaries
No changes were made to `src/db/database.ts`, `src/engine/*`, `src/types/cricket.ts`, `src/utils/*`, `src/components/EditDeliveryModal.tsx`, `src/components/RecentBallsDrawer.tsx`, `src/components/ScorecardView.tsx`, `src/components/HistoryStatsView.tsx`, `src/components/PlayerProfileModal.tsx`, `src/components/PlayersView.tsx`, `src/App.tsx`, Dexie v2 schema, Backup v4, `package.json`, `bun.lock`, or prior audit reports.

---

## 2. Summary of Changes

### A. Pre-Match Common Player Opt-In (`src/components/MatchSetupView.tsx`)
- Added exported pure helper `buildInitialCommonPlayerFields(mode, selectedCommonPlayerIds, sideAPlayerIds, sideBPlayerIds)`:
  - Defaults to `{ commonPlayerMode: 'none' }` (omitting `commonPlayerIds` and `membershipHistory`) so `isCommonPlayerEnabled(match) === false`.
  - When explicitly set to `'explicit'`, persists deduplicated, squad-filtered `commonPlayerIds` without ever auto-classifying overlapping casual players.
- Added exported pure helper `applyCommonPlayersToSides(sideA, sideB, mode, selectedCommonPlayerIds)`:
  - In both **Team vs Team** and **Casual** modes, when `commonPlayerMode === 'explicit'`, appends explicitly selected Common Players onto both match-only side rosters (`match.sideA.playerIds` and `match.sideB.playerIds`), filtering to players already in either base side and deduplicating without mutating saved `Team` records.
  - Leaves both sides untouched when `commonPlayerMode === 'none'` or when a player is unchecked.
- Added Step 1 **Common Player Mode** toggle (`Standard (Off)` | `Explicit CP`) defaulting to `Standard (Off)`, plus an explicit multi-select initial `commonPlayerIds` picker showing `Added to both` / `Both sides` labels and a live match-squad size summary (`Match squads: RVI N · AVE M`).
- Preserved single-side auto-move behavior in casual mode when `'none'`; allowed dual-side selection only when `'explicit'`. Switching back to `'none'` clears `commonPlayerIds` and removes casual overlap.
- Updated Step 3 opener defaults to avoid choosing an opening batter as the default opening bowler in explicit CP mode, displayed `(CP)` and disabled opening batters as `— currently batting` in the Opening Bowler `<select>`, and retained opening bowler vs. batter validation in `handleStartMatch`.

### B. In-Match Membership Controls (`src/components/MembershipSheet.tsx`)
- Added exported `MEMBERSHIP_FORCED_EXCEPTION_OPTIONS` (`sole-remaining-batter`, `injury`, `unable-to-continue`) and pure helper `buildPromoteAndAddEvents(playerId, targetSideId, isAlreadyCommon)` returning the atomic `['promote-common', 'add-side']` pair with reason `'mid-match-common-player'` when the player is not yet common, or a single `['add-side']` event otherwise.
- Renders only when `open && isCommonPlayerEnabled(match)`.
- Displays exact effective bowled delivery count (`Effective after N bowled delivery/deliveries`), immutable baseline notice, per-side member rows (`Eligible` / `Deactivated` / `Also on X`), and non-retrospective `formatPlayerDisplayName(..., currentBowledCount)`.
- Wired all writes through `applyMembershipChangeAtomically` via `onRunWrite` (`runExclusiveWrite`), reusing `ConfirmModal` for `Deactivate` and `Remove`, plus `Reactivate`, atomic `+ {otherShortCode}` share, **Add player to side** (with optional atomic promote), and collapsible append-only `Membership History`.
- Passes `activeFielderId` on every membership call to preserve independent fielding-role protection.
- Handles `requiresExplicitBowlerReplacement === true` inline by requiring an explicit `ForcedMembershipExceptionReason` and replacement bowler selection (disabling active batters, annotating previous-over/quota-capped bowlers, never auto-picking), then re-submitting with `forcedException: { reason, replacementBowlerId, explicitlySelectedByScorer: true }`.
- Forwards `(message, replacementBowlerId, appliedReason)` to `onApplied` so the next immediate unfinished-over delivery carries the replacement reason without double-prompting.

### C. Live Scoring Integration (`src/components/LiveScoringView.tsx`)
- Added `Squad / CP` header trigger rendered only when `cpEnabled && !isAbandoned`.
- Mounted `<MembershipSheet>` wired to `orderedMatchDeliveries`, `activeSides.bowlingSide.id`, `activeBatterIds` (narrowed to `string[]` with type predicate), `activeInnings.lastOverBowlerId`, `activeInnings.awaitingNewBowler`, `activeFielderId={wicketSheetOpen && fielderId ? fielderId : null}`, `runExclusiveWrite`, and `onApplied` updating `pendingBowlerId` / `pendingBowlerReplacementReason` and flashing a notice.
- Note: Fixed a TypeScript narrowing error (`TS2322`) on `activeBatterIds` by changing `.filter(Boolean)` to `.filter((id): id is string => Boolean(id))`.

### D. Focused Tests (`tests/common-player-cp5.test.ts`)
Added 5 new CP-5C tests under `CP-5C: Pre-Match Common Player Opt-In & In-Match Membership Controls`:
1. Default `'none'` behavior of `buildInitialCommonPlayerFields`, explicit deduplicated/filtered `'explicit'` output, and `MatchSetupView` SSR default to `Standard (Off)`.
2. `LiveScoringView` `Squad / CP` trigger rendered only on writable `'explicit'` matches (hidden on `'none'` and `'abandoned'`).
3. `buildPromoteAndAddEvents` atomic pair vs. single event, and `MembershipSheet` SSR rendering guards (empty when closed or non-CP; renders `(CP)` and history count when open on CP match).
4. Real Dexie v2 + `fake-indexeddb` integration test of `applyMembershipChangeAtomically`: atomic `promote-common` + `add-side` counting wides and excluding non-delivery `retired-hurt` (baseline `commonPlayerIds` unchanged), independent `activeFielderId` protection (`active-role-protected-fielder`), unfinished-over bowler deactivation returning `requiresExplicitBowlerReplacement: true`, and explicit forced replacement (`injury` + `p5`) committing atomically without modifying deliveries.
5. Pre-match dual-side sharing via `applyCommonPlayersToSides` for Team vs Team & Casual parity (Ravi 6 vs. Avengers 5 with Tamizh selected as CP produces 6 vs. 6 match squads without mutating saved team arrays, leaves `'none'` untouched, reverts cleanly when unchecked, and makes Tamizh eligible in Avengers' bowling roster at delivery count 0).

---

## 3. Validation Results

| Check | Command / Tool | Result |
| --- | --- | --- |
| CP-5 focused suite | `npx tsx --test tests/common-player-cp5.test.ts` | **21/21 passed** (8 suites, 0 failed) |
| CP-1/CP-3/CP-3B/CP-4 regression | `npx tsx --test tests/common-player-cp4.test.ts tests/common-player-cp1.test.ts tests/common-player-cp3.test.ts tests/common-player-cp3b.test.ts` | **107/107 passed** (28 suites, 0 failed) |
| Full test suite (final post-update) | `npx tsx --test tests/*.test.ts` | **297/297 passed** (83 suites, 0 failed, 13.41s) |
| TypeScript check (final post-update) | `lint_applet` (`tsc --noEmit`) | **0 errors** (exit 0) |
| Production build (final post-update) | `compile_applet` (`vite build`) | **Build succeeded** |
| Secret scan (4 code/test files) | `grep -rnIE ...` | **NO_SECRETS_FOUND** |
| Remote `main` baseline check | `git ls-remote ... refs/heads/main` | **`c95d28383ce21d5e2459e0ca2aa589a03a7c2dfe`** (unchanged) |

---

## 4. GitHub Sync Instructions (Pending Owner Review)

This workspace has no `.git` metadata, no `gh` CLI, and no shell push credentials. After owner review and approval, sync **only** the 5 CP-5C files using the **AI Studio GitHub panel**:

1. Open the GitHub panel in AI Studio.
2. Confirm the target repository is `palaniarul/Crease---Scorecard-`, branch `main`, and that remote `main` is still at `c95d28383ce21d5e2459e0ca2aa589a03a7c2dfe`.
3. Stage/select **only** these 5 files:
   - `src/components/MatchSetupView.tsx`
   - `src/components/MembershipSheet.tsx`
   - `src/components/LiveScoringView.tsx`
   - `tests/common-player-cp5.test.ts`
   - `docs/audit/common-player-cp5c-implementation-report.md`
4. Commit message:
   `feat(cp5c): pre-match common player opt-in and in-match membership controls`
5. Push without force-pushing, squashing, or rewriting history.
6. Verify the resulting remote `main` SHA and confirm no unintended files were modified.
