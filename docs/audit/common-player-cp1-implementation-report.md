# Common Player — CP-1 Implementation Report

**Completion Timestamp:** `2026-12-24 02:42:51 IST` (`2026-12-23 21:12:51 UTC`)  
**Repository:** `palaniarul/Crease---Scorecard-`  
**Branch:** `main`  
**Verified Baseline Commit SHA:** `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`  
**Authoritative Spec:** `docs/audit/common-player-cp1-final-technical-specification.md`  
**Status:** **CP-1 Complete — All Acceptance Checks Passing (Uncommitted, Not Pushed)**

---

## 1. Baseline Confirmation

Before making any edits, the active workspace was re-verified against GitHub `main` (`898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`):
- `git ls-remote` confirmed both `HEAD` and `refs/heads/main` at `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`.
- SHA-256 fingerprints of core files (`src/types/cricket.ts`, `src/engine/scoring.ts`, `src/db/database.ts`, `src/utils/backup.ts`, `package.json`) matched the verified baseline byte-for-byte.
- Neither `src/engine/commonPlayer.ts`, `tests/common-player-cp1.test.ts`, nor `docs/audit/common-player-cp1-implementation-report.md` existed prior to CP-1.

---

## 2. Exact Files Changed

Verified via recursive Git tree SHA-1 comparison against commit `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`:

| Action | Path | Notes |
| --- | --- | --- |
| Modified | `src/types/cricket.ts` | Additive optional CP-1 types and fields only; zero existing field semantics changed. |
| Created | `src/engine/commonPlayer.ts` | Pure domain helpers; **type-only** import from `../types/cricket` (zero runtime imports). |
| Created | `tests/common-player-cp1.test.ts` | 8 new test suites / 21 focused unit tests covering the full CP-1 matrix. |
| Created *(report only)* | `docs/audit/common-player-cp1-implementation-report.md` | This implementation report (the single permitted documentation output). |

- **Deleted vs baseline:** None (`[]`).
- **Other tracked files modified:** None (pre-existing 5 gitignored `.playwright-cli/*.yml` snapshots remain untouched).

---

## 3. Types & Helpers Implemented

### `src/types/cricket.ts`
- Added types: `CommonPlayerMode`, `MatchMembershipAction` (`'add-side' | 'activate-side' | 'deactivate-side' | 'promote-common' | 'remove'`), `MatchMembershipReason`, `BowlerReplacementReason`, `MatchMembershipEvent` (no `order` field; `effectiveAfterDeliveryCount` + append order; `recordedAt` audit-only).
- Added optional fields only:
  - `DeliveryEvent`: `battingSideId?`, `bowlingSideId?`, `bowlerReplacementReason?`.
  - `InningsStateMeta`: `maxWicketsAtStart?`.
  - `Match`: `commonPlayerMode?`, `commonPlayerIds?` (initial pre-match set only), `membershipHistory?`.
- Existing `Player`, `Team`, and `MatchSide` interfaces untouched.

### `src/engine/commonPlayer.ts`
Type-only import from `../types/cricket`; zero imports from `scoring.ts`, React, Dexie, storage, UI, or network:
1. `isCommonPlayerEnabled` — `true` only when `commonPlayerMode === 'explicit'`.
2. `sortMembershipEvents` — strict two-key sort (`effectiveAfterDeliveryCount` asc, then original array index asc; `recordedAt` ignored).
3. `countBowledDeliveries` — counts only the caller-supplied chronological prefix (includes wides & no-balls; excludes non-delivery match events).
4. `getMembershipStateAtDeliveryCount` — replays events with `effectiveAfterDeliveryCount <= deliveryCountBefore`; supports legitimate dual membership & dual eligibility; keeps initial `commonPlayerIds` separate from mid-match `promote-common`; strict legacy isolation.
5. `getEligibleRosterForSideAtDeliveryCount` — deduplicated eligible roster wrapper.
6. `isCommonPlayerInMatch` — historical boundary lookup preventing retrospective `"(CP)"` classification; `atDeliveryCount` omitted only for final summary views; never infers legacy overlapping rosters.
7. `formatPlayerDisplayName` — display-only `' (CP)'` suffix; never mutates player names.
8. `resolveDeliverySides` — explicit valid distinct sides take precedence; both absent falls back to `'legacy-innings'`; partial or invalid explicit attribution returns explicit error without silent fallback.
9. `computeMaxWicketsFromConfig` — pure formula matching `src/engine/scoring.ts:379–392` (`playersPerSide`, `maxWicketsOverride`, `lastManBatting`).
10. `resolveFrozenMaxWickets` — honors valid `inningsMeta[inningsNumber].maxWicketsAtStart` (`1..playersPerSide`); otherwise falls back cleanly.
11. `getBowlerLegalBallsForSide` — per-`bowlingSideId` legal-ball counter using caller-injected `isLegalDeliveryFn` (skips partial/invalid explicit attribution).
12. `validateCommonPlayerDeliveryEligibility` — enforces distinct roles across active batting (`strikerId`, `nonStrikerId`), pending vacancy selection (`pendingIncomingBatterId`, never treated as active batting appearance), active bowling (`bowlerId` / `currentUnfinishedOverBowlerId`), and fielding (`fielderId`); per-team bowling quotas; previous-over restrictions; explicit mid-over replacement; and `sole-remaining-batter-requires-bowler-replacement` exception.
13. `validateMembershipChangeAgainstActiveRoles` — pure Section 7.1 active-role protection helper operating strictly on caller-supplied snapshots (guards active batter/bowler/fielder and unfinished-over bowler during `remove`/`deactivate-side` and validates approved forced exceptions with explicit eligible replacement bowler).

---

## 4. Test Coverage Summary (`tests/common-player-cp1.test.ts`)

**8 new suites, 21 tests (all passing):**
- Dual membership & availability: simultaneous membership/eligibility on both sides; side-scoped `remove` preserving earlier replay; `deactivate-side`/`activate-side` toggling eligibility only; duplicate/invalid/non-member issue reporting.
- Explicit classification & legacy isolation: overlapping legacy rosters (`undefined`/`'none'`) never auto-promoted; initial `commonPlayerIds` vs mid-match `promote-common` at `k = 12` (zero retrospective `"(CP)"` at `0..11`); dual presence in both initial set and later promotion stays `true` from `k = 0` with `duplicate-promote-common` warning; source player names never mutated.
- Delivery-count boundaries & append ordering: wides/no-balls increment count; `retired-hurt`/`retired-out`/`timed-out` excluded; prefix contract verified; same-`k` append order preserved regardless of `recordedAt`.
- Delivery-side attribution: explicit precedence, legacy innings 1/2 fallback, rejection of partial and invalid explicit attribution.
- Frozen max wickets: exact parity verified against `scoring.ts` `getMaxWickets` across standard, `lastManBatting`, override, and clamped configs; frozen `maxWicketsAtStart` unaffected by post-start roster changes; invalid values fall back cleanly; shared identity deduplicated per side.
- Per-team bowling quota, legal balls & previous-over restrictions: independent counts for `side-a` vs `side-b`; `reballWides: true/false` and `reballNoBalls: true`; non-delivery events excluded; `cap * bpo - 1` allowed vs `cap * bpo` blocked; consecutive-over blocking; explicit mid-over replacement enforcement.
- Pending vs active batting & sole-remaining-batter exception: CP bats in both innings; valid `pendingIncomingBatterId` allowed without active batting appearance; simultaneous bat+bowl/bat+field and duplicate crease batters rejected; committed unfinished-over bowler blocked (non-sole and sole-remaining-batter) until explicit replacement bowler takes over.
- Active-role protection (Section 7.1): ordinary `remove`/`deactivate-side` rejected on active striker, bowler, fielder, and unfinished-over bowler; forced exception validated for `sole-remaining-batter` applicability, explicit selection, departing/replacement distinctness, side eligibility, non-simultaneous batting, previous-over restriction, and per-team quota.

---

## 5. Verification Results

| Check | Result | Details |
| --- | --- | --- |
| `npx tsc --noEmit` | **PASS** | Exit code `0`, 0 errors. |
| `npx tsx --test tests/*.test.ts` | **PASS** | **13 test files, 54 suites, 184 tests, 184 passed, 0 failed, 0 cancelled, 0 skipped** (`7,102.56ms`). *(Up from 12 files / 46 suites / 163 tests.)* |
| `npx vite build --outDir /tmp/crease-cp1-verify --emptyOutDir` | **PASS** | `vite v8.4.4`, built in `1.26s`, `PWA v2.0.0` (`generateSW`, 15 precache entries / `955.84 KiB`). Temp directory deleted immediately. |

Pre-existing non-blocking build warnings unchanged:
- `vite.config.ts:101:40` uses `__dirname` (future Vite `configLoader: 'native'` deprecation warning).
- Main JS bundle `index-DfgkpDJR.js` is `903.57 kB` (`232.79 kB` gzip).

---

## 6. Deviations from Approved Specification

- **Minor additive helper:** Added `validateMembershipChangeAgainstActiveRoles` (along with its input/output types) in `src/engine/commonPlayer.ts` to make Section 7.1 active-role protection directly unit-testable in `tests/common-player-cp1.test.ts` as required by the CP-1 prompt. It remains strictly pure and accepts only caller-supplied snapshots (zero Dexie/runtime assumptions).
- No other deviations from `docs/audit/common-player-cp1-final-technical-specification.md`.

---

## 7. Known Limitations & Items Deliberately Deferred to CP-2+

- **CP-2:** Backup schema v4 validation/serialization in `src/utils/backup.ts` (current validators still strip unrecognized optional fields until CP-2 lands).
- **CP-3:** Wiring `commonPlayer.ts` into `src/engine/scoring.ts` (`computeInnings`, `computeMatchResult` `:1331`, `reconstructInningsDeliveries` `:1860`), ordinal bowled-delivery prefix indexing past `NON_DELIVERY_MATCH_EVENTS`, and `PlayerTeamStats` breakdown alongside unified career stats.
- **CP-4:** Match setup (Casual + Team parity), mid-match Common Player workflow, atomic Dexie `rw` membership-change + forced replacement transactions (`[db.matches, db.deliveries]`), persisting `maxWicketsAtStart` and explicit `battingSideId`/`bowlingSideId` on new deliveries, and live UI keeping the separate Android standalone PWA freeze isolated.
- **CP-5:** `EditDeliveryModal.tsx` sequence-scoped selectors, display-only `"(CP)"` across scorecards/live/profile/stats views, team-wise career UI, and safe player/team delete guardrails.
- **Pre-existing non-blocking hygiene:** `package.json` `"test"` runs only `tests/scoring.test.ts` (not changed in CP-1).

---

## 8. Exclusions Confirmation

- **No database migration, Dexie schema change, or IndexedDB operation occurred.**
- **No backup-format changes (CP-2) occurred.**
- **No scoring-engine integration (CP-3) or UI changes (CP-4/CP-5) occurred.**
- **No dependency, package script, PWA/service-worker, or configuration changes occurred.**
- **No Git commit, push, branch creation, deployment, or Vercel change occurred.**
- All CP-1 changes remain **uncommitted and unpushed** for review before proceeding to CP-2.
