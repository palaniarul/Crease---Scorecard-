# Common Player CP-5A — Implementation Report

**Date:** 2026-12-24  
**Slice:** CP-5A (Career Diagnostics, Team Breakdown, and Non-Retrospective `(CP)` Display)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-` (`main`)

---

## 1. Baseline Verification

- **Accepted CP-4 SHA (per owner):** `d172e5d85e8957d3e5b744e68b4ff5edcabf0707`
- **Observed Remote `main` HEAD before editing:** `5f688bdc55fc358e213d6c67f464e68b4ff5edcabf0707` (`ahead_by: 1`, `behind_by: 0` vs. `d172e5d85e8957d3e5b744e68b4ff5edcabf0707`)
  - Commit `5f688bdc55` (`Add files via upload`): added `docs/audit/cp5_readiness_audit_report.md` only; zero code differences vs. `d172e5d85e8957d3e5b744e68b4ff5edcabf0707`.
- **Workspace Git status:** No `.git` directory, `gh` CLI, or push credentials are present in this AI Studio shell. Automated shell commit/push is unavailable; no push or remote verification of CP-5A occurred.

---

## 2. Exact Changed Files (Authorized Scope Only)

1. `src/App.tsx` — switched career aggregation to `computeAllPlayerCareerStatsWithDiagnostics`; kept `PlayersView` receiving unified `careerDiagnostics.stats`; passed `excludedMatches` to `HistoryStatsView`; passed `teamStats`, `matches`, and `excludedMatches` to `PlayerProfileModal`.
2. `src/components/HistoryStatsView.tsx` — added collapsible, non-destructive `excludedMatches` diagnostic panel displaying title, date, innings numbers, reasons, distinct issue codes, and a read-only `View scorecard` button; added an inline `Excluded from stats` tag on corresponding Match History rows without hiding, deleting, repairing, or mutating any record.
3. `src/components/PlayerProfileModal.tsx` — added a `By Team / Side` breakdown keyed strictly by `MatchSide.id` (`data-side-id={entry.sideId}`), never merging teams by name; added a compact `Casual` badge and `Latest: YYYY-MM-DD` context for casual/side disambiguation while excluding invalid matches from metadata resolution; preserved existing unified Batting Career and Bowling & Fielding grids unchanged.
4. `src/components/ScorecardView.tsx` — wired `formatPlayerDisplayName` using:
   - latest effective state (`atDeliveryCount` omitted) for Batting summary, Bowling summary, Did Not Bat, and Partnerships tables;
   - exact historical `priorBowledCount` for Ball-by-Ball rows, Overs header (max `priorBowledCount` among that bowler's deliveries in the over), and Fall of Wickets (matched wicket event's `priorBowledCount`).
5. `src/components/LiveScoringView.tsx` — wired `formatPlayerDisplayName` using `currentBowledCount` (`countBowledDeliveries`) for active crease striker/non-striker/bowler rows, and exact historical `priorBowledCount` for inline Recent Balls entries. Stored `playerNameMap` and pickers remain untouched.
6. `tests/common-player-cp5.test.ts` *(new)* — 5 focused tests covering diagnostics rendering, non-mutation of inputs, separate casual `MatchSide.id` team-breakdown rows with `Casual` badge and dates, non-retrospective `(CP)` rendering with wides and non-delivery `retired-hurt` events, Fall of Wickets boundary behavior before/after promotion, and legacy non-CP overlapping rosters.
7. `docs/audit/common-player-cp5a-implementation-report.md` *(new)* — this report.

### Explicitly Untouched
- `src/engine/*`, `src/db/*`, `src/types/*`, `src/utils/*`, `src/components/MatchSetupView.tsx`, `src/components/EditDeliveryModal.tsx`, `src/components/PlayersView.tsx`, `src/components/RecentBallsDrawer.tsx`, `package.json`, `bun.lock`, Dexie v2 schema, and Backup v4 format.
- No CP-5B or CP-5C work started. No deployment or migration performed.

---

## 3. Validation Results

| Check | Result |
|---|---|
| `npx tsx --test tests/common-player-cp5.test.ts` | **5/5 passed** (3 suites, 0 failed) |
| `npx tsx --test tests/*.test.ts` | **276/276 passed** (77 suites, 0 failed) |
| `npm run lint` (`tsc --noEmit`) | **0 errors** |
| `npm run build` (`vite build`) | **Succeeded** |

*(During initial validation, `tsc --noEmit` caught a `DeliveryEvent.createdAt` typo — fixed to `DeliveryEvent.timestamp` in `ScorecardView.tsx` and `LiveScoringView.tsx` — plus fixture field mismatches in `tests/common-player-cp5.test.ts` for `Match.commonPlayerMode`, `MatchSide.accentColor`, and `DEFAULT_MATCH_CONFIG`, all corrected before the clean run above.)*

---

## 4. Remaining Limitations & Notes

- `src/components/RecentBallsDrawer.tsx` (the mobile/expanded ball log drawer) was outside the authorized CP-5A file list and still displays raw `playerNameMap` names; it can be updated in a small follow-up when authorized.
- `LiveScoringView.tsx` picker sheets (bowler, batter, fielder, Innings 2 openers) and `EditDeliveryModal.tsx` remain untouched per the CP-5A boundary and are deferred to CP-5B.
- `ScorecardView.tsx` Overs tab uses the bowler's latest `priorBowledCount` within that over so an over bowled completely before promotion never shows `(CP)` and an over containing deliveries at/after promotion shows `(CP)` without duplicating the bowler's name.
- `PlayerProfileModal.tsx` resolves `isCasual` and `latestDate` from valid (non-excluded) matches passed from `App.tsx`; if rendered standalone without `matches`, it still renders each `MatchSide.id` row separately without badges.

---

## 5. GitHub Sync Status

- **Push performed:** No (no `.git` metadata, `gh` CLI, or push credentials in this AI Studio workspace).
- **Remote verification of CP-5A:** Not performed (no commit pushed).
- **Suggested commit message:** `feat(cp5a): career diagnostics, team breakdown, and non-retrospective CP display`
- **Important sync note:** Remote `main` is at `5f688bdc55fc358e213d6c67f464e270b5ab0e80`, which contains `docs/audit/cp5_readiness_audit_report.md` uploaded via GitHub web UI. Preserve that file when syncing via the AI Studio GitHub panel.
