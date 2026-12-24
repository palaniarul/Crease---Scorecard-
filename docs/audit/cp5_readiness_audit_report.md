# Crease Cricket Scorecard — CP-5 Readiness Audit Report

**Date:** 2026-12-23  
**Mode:** Read-only audit (zero repository files, tests, dependencies, schemas, or backups modified)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-` (`main`)  
**Verified Baseline:** `d172e5d85e8957d3e5b744e68b4ff5edcabf0707`

---

## Executive Summary

1. **Stage 1 (CP-4 Sync Verification):** Complete. Remote `main` already contains all 10 accepted CP-4 files across two commits ahead of `a3e3299a6863a926c1cda0cd3f8dddbf13dc546c`, with **103/103** remote blobs matching the local workspace byte-for-byte.
2. **Stage 2 (CP-5 Readiness):** Ready to begin once three minor product choices are confirmed. All underlying CP-1 through CP-4 engine helpers, types, and atomic Dexie transactions already exist and require **no** database schema, Backup v4, or engine changes.
3. **Recommended Approach:** Deliver CP-5 in three small, verifiable slices: **CP-5A** (career diagnostics, team-wise stats, and non-retrospective `(CP)` display), **CP-5B** (timeline-filtered pickers and bowler replacement-reason UX), and **CP-5C** (in-match membership controls and optional pre-match CP opt-in).

---

## Stage 1 — Accepted CP-4 GitHub Sync Verification

| Check | Result |
|---|---|
| Pre-CP-4 baseline SHA | `a3e3299a6863a926c1cda0cd3f8dddbf13dc546c` |
| Current remote `main` HEAD SHA | `d172e5d85e8957d3e5b744e68b4ff5edcabf0707` |
| Compare status | `ahead` (`ahead_by: 2`, `behind_by: 0`) |
| Commits in range | `768e7a8af7` — `feat(scoring): integrate common player rules and match config tracking`<br>`d172e5d85e` — `test(db): integrate fake-indexeddb for real Dexie tests` |
| Accepted CP-4 files changed | Exact 10 files: `bun.lock`, `docs/audit/common-player-cp4-implementation-report.md`, `package.json`, `src/components/EditDeliveryModal.tsx`, `src/components/LiveScoringView.tsx`, `src/components/MatchSetupView.tsx`, `src/components/ScorecardView.tsx`, `src/db/database.ts`, `src/utils/scoringUi.ts`, `tests/common-player-cp4.test.ts` |
| Workspace parity | **103/103** files match remote `main` byte-for-byte |
| Package manager / lockfile | Bun (`bun.lock`, tracked on `main`); no `package-lock.json` |
| Accepted CP-4 test totals | `common-player-cp4.test.ts`: **15/15 passed** (real Dexie v2 + `fake-indexeddb@^6.2.9` devDependency)<br>Full suite: **271/271 passed** (74 suites, 0 failed)<br>`tsc --noEmit`: **0 errors** · Vite build: **succeeded** |

> **Workspace Git note:** The shell has no `.git` metadata, `gh` CLI, or push credentials. Remote verification used read-only public GitHub API checks. No sync action was required.

---

## Stage 2 — Current UI State & Gap Inventory

| CP-5 Capability | Status | Verified Code Locations |
|---|---|---|
| **Career diagnostics & team-wise stats** | Not wired | `src/App.tsx:10,186` calls `computeAllPlayerCareerStats` only; `computeAllPlayerCareerStatsWithDiagnostics` (`src/engine/scoring.ts:2165`) has zero UI callers. `HistoryStatsView.tsx:4-10`, `PlayersView.tsx:14-18`, and `PlayerProfileModal.tsx:5-9` receive only unified `PlayerCareerStats` (no `teamStats`, no `excludedMatches`). |
| **In-match membership controls** | Not wired | `applyMembershipChangeAtomically` (`src/db/database.ts:966`) has zero UI callers. `LiveScoringView.tsx:1226-1244` header currently exposes only `Rules` and `Scorecard`. |
| **Timeline-filtered player selectors** | Not wired | Static `*.playerIds` are still used in:<br>• `LiveScoringView.tsx:214-217` (Innings 2 default openers)<br>• `LiveScoringView.tsx:1679,1695,1713` (Innings 2 opener selects)<br>• `LiveScoringView.tsx:2166` (wicket fielder select)<br>• `LiveScoringView.tsx:2281` (bowler sheet)<br>• `EditDeliveryModal.tsx:578,604,622,731,752` (all 5 player selects)<br>• `ScorecardView.tsx:82` (`didNotBat`)<br>Note: `startSecondInningsAtomically` (`src/db/database.ts:1282-1295`) already validates submitted openers against `getEligibleRosterForSideAtDeliveryCount`. |
| **Bowler replacement-reason UX** | Not wired | `LiveScoringView.tsx:2283-2299` dims previous-over / quota-capped bowlers (`opacity-50`) without blocking selection or collecting `BowlerReplacementReason` (`src/types/cricket.ts:59-64`). `recordDeliveryAtomically` call (`LiveScoringView.tsx:331-349`) omits `bowlerReplacementReason` despite `src/db/database.ts:579` supporting it. `EditDeliveryModal.tsx` has no replacement-reason control. |
| **Non-retrospective `(CP)` display** | Not wired | `isCommonPlayerInMatch` (`src/engine/commonPlayer.ts:528`) and `formatPlayerDisplayName` (`src/engine/commonPlayer.ts:561`) have zero callers in `src/components/`. `ScorecardView.tsx:257,298,325,358,378,449,508` displays raw names. |
| **Pre-match CP opt-in setup** | Absent | `MatchSetupView.tsx` only imports `computeMaxWicketsFromConfig` (`line 5`) and builds `Match` (`lines 303-331`) without `commonPlayerMode: 'explicit'` or initial `commonPlayerIds`. |

---

## Existing Backend & Engine Contracts Ready to Reuse

| Symbol | File & Line | Contract Summary |
|---|---|---|
| `recordDeliveryAtomically` | `src/db/database.ts:596` | Accepts optional `bowlerReplacementReason?: BowlerReplacementReason` (`line 579`); validates CP eligibility and side attribution inside one Dexie RW transaction. |
| `applyMembershipChangeAtomically` | `src/db/database.ts:966` | Accepts `events` (single or atomic pair such as `['promote-common', 'add-side']`), optional `forcedException`, and optional `activeFielderId`; returns `requiresExplicitBowlerReplacement` when a replacement bowler is needed. |
| `startSecondInningsAtomically` | `src/db/database.ts:1247` | Recomputes 1st innings authoritatively and validates openers via `getEligibleRosterForSideAtDeliveryCount` (`lines 1282-1295`). |
| `countBowledDeliveries` | `src/engine/commonPlayer.ts:272` | Counts bowled deliveries (wides/no-balls included; non-delivery retirement/timed-out events excluded). Already imported in `LiveScoringView.tsx:30`. |
| `getMembershipStateAtDeliveryCount` | `src/engine/commonPlayer.ts:294` | Returns side membership and classification state at an exact bowled delivery count. |
| `getEligibleRosterForSideAtDeliveryCount` | `src/engine/commonPlayer.ts:506` | Returns eligible player IDs for a side at an exact bowled delivery count. |
| `isCommonPlayerInMatch` / `formatPlayerDisplayName` | `src/engine/commonPlayer.ts:528,561` | Pure display-only helpers appending `" (CP)"`. Require exact `atDeliveryCount` for historical/per-delivery surfaces. |
| `computeAllPlayerCareerStatsWithDiagnostics` | `src/engine/scoring.ts:2165` | Returns `CareerStatsWithDiagnosticsResult` (`{ stats, teamStats, excludedMatches }`, `src/types/cricket.ts:472-479`). |
| Types | `src/types/cricket.ts:40-64,449-479` | `CommonPlayerMode`, `MatchMembershipAction`, `MatchMembershipReason`, `BowlerReplacementReason`, `PlayerTeamStats`, `ExcludedCareerMatch`, `CareerStatsWithDiagnosticsResult`. |

---

## Recommended Smallest Safe Implementation Sequence

### CP-5A — Career Diagnostics, Team Breakdown & `(CP)` Display *(Read-Only UI)*
- Switch `src/App.tsx` from `computeAllPlayerCareerStats` to `computeAllPlayerCareerStatsWithDiagnostics` while passing the unified `stats` map to `PlayersView` unchanged.
- Pass `teamStats` and `excludedMatches` to `HistoryStatsView` and add a non-destructive diagnostic panel/banner listing excluded matches (`title`, `date`, `inningsNumbers`, `reasons`, `issueCodes`).
- Pass the selected player's `teamStats` map to `PlayerProfileModal` and render a per-`MatchSide.id` breakdown section (showing `sideName` / `sideShortCode`).
- Wire `formatPlayerDisplayName`:
  - **Per-delivery / historical views** (`ScorecardView.tsx:508` ball-by-ball, live active batter/bowler chips): pass the exact `atDeliveryCount`.
  - **Final/latest match summaries** (`ScorecardView` batting/bowling summary tables, `didNotBat` when summarizing current match): omit `atDeliveryCount`.

### CP-5B — Timeline-Filtered Pickers & Bowler Replacement-Reason UX
- Use `getEligibleRosterForSideAtDeliveryCount` when `isCommonPlayerEnabled(match)` is `true` (falling back to static `playerIds` unchanged for non-CP matches) in:
  - `LiveScoringView.tsx`: Innings 2 opener defaults & selects, wicket fielder select, bowler sheet.
  - `EditDeliveryModal.tsx`: bowler, striker, non-striker, fielder, and incoming batter selects using the bowled count immediately **before** `targetBall`.
  - `ScorecardView.tsx`: `didNotBat` list using final match bowled count.
- Add structured `BowlerReplacementReason` selection in `LiveScoringView`'s bowler sheet (and optional display/edit in `EditDeliveryModal` when applicable) and forward it to `recordDeliveryAtomically`.

### CP-5C — In-Match Membership Controls & Pre-Match CP Opt-In
- Add a compact `Squad / CP` action button to `LiveScoringView.tsx:1226-1244` (visible only when `isCommonPlayerEnabled(match)` is `true`) opening a focused membership sheet wired to `applyMembershipChangeAtomically`.
- Support:
  - Atomic `promote-common` + `add-side` pairing in a single `events` array.
  - `add-side`, `activate-side`, `deactivate-side`, and `remove` actions with confirmation.
  - Passing `activeFielderId` when a wicket sheet fielder is currently selected so fielding-role protection is honored.
  - Inline forced-exception replacement-bowler picker when the transaction returns `requiresExplicitBowlerReplacement`.
- Add an opt-in `Common Player Mode` toggle and initial `commonPlayerIds` selector in `MatchSetupView.tsx`, defaulting strictly to `'none'` so standard match setup remains unchanged.

---

## Exact Files Likely to Change

| Phase | Files |
|---|---|
| CP-5A | `src/App.tsx`, `src/components/HistoryStatsView.tsx`, `src/components/PlayerProfileModal.tsx`, `src/components/ScorecardView.tsx`, `src/components/LiveScoringView.tsx` |
| CP-5B | `src/components/LiveScoringView.tsx`, `src/components/EditDeliveryModal.tsx` |
| CP-5C | `src/components/MatchSetupView.tsx`, `src/components/LiveScoringView.tsx`, optional new `src/components/MembershipSheet.tsx` |
| Tests | New focused test file(s) under `tests/` (e.g., `tests/common-player-cp5.test.ts`) |

**Files intentionally untouched:** `src/db/database.ts`, `src/engine/*`, `src/types/cricket.ts`, Dexie v2 schema, and Backup v4 format.

---

## Existing UI Patterns to Reuse

- **Bottom-sheet / modal layout:** `fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs` with `rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border-[#DFE4E1] dark:border-[#23302A]` (as in `PlayersView.tsx:254-264`, `LiveScoringView.tsx:2257-2266`, and `PlayerProfileModal.tsx:19-28`).
- **Destructive confirmations:** `ConfirmModal` (`LiveScoringView.tsx:2410-2456`).
- **Feedback & concurrency:** `flashNotice(msg, 'info' | 'error')` (`LiveScoringView.tsx:265`), `isSaving` disabled states, and `runExclusiveWrite`.
- **Visual tokens:** `font-display` headings, `font-mono-num` stat cells, `min-h-[44px]` touch targets, segmented pill tabs (`bg-[#E7ECE9] dark:bg-[#18221D]`), primary `#0E6B47` / `#22A06B`, error `#C02E2E` / `#EF5350`.

---

## Correctness & Data-Integrity Risks

1. **Retrospective `(CP)` labeling:** Passing `undefined` for `atDeliveryCount` on `ScorecardView.tsx:508` or historical delivery editors would retroactively label a later-promoted CP on earlier deliveries. Always pass the exact historical bowled count for per-delivery views.
2. **Stale static rosters:** Leaving `EditDeliveryModal.tsx:578,604,622,731,752` or `LiveScoringView.tsx:1679,1695,1713,2166,2281` on static `playerIds` allows selecting ineligible players or hides newly added CP members until transaction failure.
3. **Unfinished-over vs. end-of-over bowler state:** `currentBowlerId` remains populated when `awaitingNewBowler` is `true` (`src/db/database.ts:1012-1015`). Forced-exception and replacement-reason prompts must check `!awaitingNewBowler && currentOverBalls.length > 0` before treating a bowler as mid-over active.
4. **Independent active fielder protection:** Pass `activeFielderId` (`src/db/database.ts:931`) so an in-progress fielder selection is warned rather than silently cleared on deactivation/removal.
5. **Immutable CP baseline & atomic pairing:** Never mutate `match.commonPlayerIds` mid-match; always send `promote-common` + `add-side` together in one `events` array (`src/db/database.ts:920,958`).
6. **Non-destructive diagnostics:** `excludedMatches` must only inform the user — never auto-delete, auto-repair, or hide match records.
7. **Casual side disambiguation:** `PlayerTeamStats` (`src/types/cricket.ts:449-456`) keys by `MatchSide.id` (`${matchId}_a` / `_b` for casual matches in `MatchSetupView.tsx:292-294`). UI must render separate rows clearly rather than visually merging casual teams with identical names.
8. **Legacy non-CP parity & transient state:** Standard matches (`commonPlayerMode !== 'explicit'`) must show no CP badges, membership controls, or forced replacement prompts. Reset `pendingBowlerId` and replacement reason state on save/cancel.

---

## Focused Acceptance Tests for CP-5

- **Diagnostics & team breakdown:** Matches with blocking validation errors appear in `excludedMatches` with accurate `title`, `inningsNumbers`, `reasons`, and `issueCodes`; valid matches produce both unified and per-`MatchSide.id` stats (including casual matches).
- **Non-retrospective `(CP)`:** Player promoted after delivery `k` renders without `(CP)` on deliveries `1..k` and with `(CP)` on deliveries `> k` and latest match summary; legacy overlapping non-CP rosters never display `(CP)`.
- **Timeline-filtered selection:** Added/activated/deactivated/removed members update selectable options across Innings 2 openers, fielder select, bowler sheet, and `EditDeliveryModal` using exact bowled counts (wides/no-balls included; non-delivery events excluded).
- **Replacement-reason UX:** Mid-over bowler switches forward a valid `bowlerReplacementReason` to `recordDeliveryAtomically`; forced membership exceptions prompt for an explicit replacement bowler when `requiresExplicitBowlerReplacement` is returned and preserve original bowler attribution.
- **Pre-match CP opt-in:** Default stays `'none'` with zero change to existing setup flows; enabling `'explicit'` persists `commonPlayerMode` and `commonPlayerIds` without altering legacy matches.
- **Membership transaction safety:** Double-submit is prevented while `isSaving`; validation failures surface clearly without mutating roster state; `promote-common` + `add-side` commits atomically.

---

## Open Product Decisions (No Technical Blockers)

No technical blocker prevents CP-5 implementation. Confirm these three product preferences before CP-5B/CP-5C:

1. **Pre-match CP opt-in in `MatchSetupView`:** Include the `commonPlayerMode: 'explicit'` toggle + initial `commonPlayerIds` picker in CP-5C, or defer pre-match setup?
2. **Casual side naming in `PlayerProfileModal`:** How should separate casual `MatchSide.id` rows with identical names be distinguished (e.g., compact `Casual` badge or latest match date)?
3. **Bowler sheet replacement-reason friction:** Prompt for `bowlerReplacementReason` only when replacing an active unfinished-over / restricted bowler, or also offer it as an optional selector on any manual mid-over bowler switch?

---

**Read-only guarantee:** Zero repository files, tests, dependencies, database schemas, backups, commits, pushes, or deployments were modified to produce this report.
