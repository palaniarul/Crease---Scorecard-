# Crease Cricket Scorecard PWA — Phase 5 Implementation Report

**Date:** 2026-12-20  
**Scope:** Phase 5 only — Career Statistics & Query Scaling (`B5.5`, `B6.5`)  
**Baseline:** Phases 1, 2, 3, 4A, 4B, and approved Phase 4C/4D & Match Rules (`CP1–CP6`)  
**Database Schema:** IndexedDB v2 (`CreaseCricketDB`, Dexie v2 / native IndexedDB version `20`) — unchanged  
**Backup Schema:** v3 (`SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]`) — unchanged  
**Dependencies:** None added (`package.json` unchanged)

---

## 1. Executive Summary

Phase 5 resolves the career-statistics correctness issues (`B5.5`) and live-scoring query-scaling bottleneck (`B6.5`). Career calculations now exclude abandoned and zero-ball matches, track exact dismissals without inflating unbeaten batting averages, compute exact `equivalentOvers` and economy rates across mixed `ballsPerOver` formats, pass innings-2 targets and external fielding penalty runs into `computeInnings`, and sort zero-legal-ball bowlers and unbeaten batters cleanly. On the query side, `src/App.tsx` now scopes Dexie `useLiveQuery` subscriptions to the active view and indexed `matchId`, eliminating full-table `deliveries` scans and career-stats recomputation on every delivery recorded during live scoring.

- **Automated tests:** **149 / 149 passed** across **42 suites** (0 failed, 0 skipped).
- **TypeScript check (`tsc --noEmit`):** **Passed** (0 errors).
- **Production build (`compile_applet` / Vite build):** **Succeeded**.
- **Schema & compatibility:** IndexedDB remains **v2**; backup JSON remains **v3**.

---

## 2. Exact Files Changed

| File | Type | Purpose |
| --- | --- | --- |
| `src/types/cricket.ts` | Modified | Added optional backward-compatible fields `dismissals?: number` (line `350`), `equivalentOvers?: number` (line `364`), and `hasMixedOversFormat?: boolean` (line `365`) to `PlayerCareerStats`. |
| `src/engine/scoring.ts` | Modified | Updated `computeAllPlayerCareerStats()` to skip abandoned and 0-ball matches, pass innings-2 `target` and `getExternalFieldingPenaltyRuns(...)` for both innings, track `dismissals` with unbeaten `average = 0`, accumulate `equivalentOvers` across mixed `ballsPerOver` formats (tracking per-bowler formats via `bowlerBallsPerOverSet`, line `1375`), format single-format overs using the match's own `ballsPerOver`, and simplify `bestWickets` / `bestRuns` updates. |
| `src/components/HistoryStatsView.tsx` | Modified | Updated batting `average` sort (line `41`) and bowling `economy` sort (line `58`) to place undefined values (`dismissals === 0` and `legalBallsBowled === 0`) after valid entries, rendered `—` instead of fake averages / `0.00` economy, displayed `eq.` suffix for mixed-format overs (line `275`), and added an `'Abandoned'` status fallback label (line `154`). |
| `src/components/PlayerProfileModal.tsx` | Modified | Displayed `—` for `Average` when `dismissals === 0` (line `65`), `—` for `Economy` when `legalBallsBowled === 0` (line `101`), and `'Overs (eq.)'` when `hasMixedOversFormat` is true (line `99`). |
| `src/App.tsx` | Modified | Replaced unconditional global `db.deliveries.toArray()` with view-scoped `useLiveQuery` hooks (`needsAllDeliveries` line `136`, `needsDeliveryCount`, `needsMatchDeliveries` line `138`), queried `db.deliveries.where('matchId').equals(activeMatchId).toArray()` for `live`/`scorecard`, used `db.deliveries.count()` for `data`, skipped delivery queries on `dashboard`/`teams`/`new-match`, and guarded `careerStats` computation behind `needsAllDeliveries`. |
| `tests/phase5.test.ts` | Created | Added 7 targeted unit tests verifying all `B5.5` career-statistics rules and edge cases. |
| `docs/audit/phase-5-implementation-report.md` | Created / Updated | This report. |

---

## 3. Findings Addressed (Mapped to Audit IDs)

| Audit ID / Item | Status | Summary of Implementation |
| --- | --- | --- |
| **B5.5 — Exclude abandoned & 0-ball matches** | Implemented | `computeAllPlayerCareerStats()` skips `match.status === 'abandoned'` (even if deliveries exist) and `matchDeliveries.length === 0` before incrementing `matches` or computing batting, bowling, or fielding credits. |
| **B5.5 — Innings-2 `target` & external fielding penalties** | Implemented | Computes innings 1 with `getExternalFieldingPenaltyRuns(matchDeliveries, 1)` and innings 2 with `target = inn1Computed.totalRuns + 1` and `getExternalFieldingPenaltyRuns(matchDeliveries, 2)`, matching `LiveScoringView` and `ScorecardView` without inflating bowler `runsConceded`. |
| **B5.5 — Unbeaten batting average (`dismissals === 0`)** | Implemented | Tracks `st.dismissals = st.inningsBatted - st.notOuts` and sets `st.average = dismissals > 0 ? round2(st.runs / dismissals) : 0`. Both `HistoryStatsView` and `PlayerProfileModal` render `—` when `dismissals === 0` and sort defined averages descending ahead of unbeaten batters (tie-broken by `runs` desc). |
| **B5.5 — Mixed `ballsPerOver` economy & overs display** | Implemented | Reads `matchBpo` per match (defaulting to `6` only if invalid/missing), accumulates `equivalentOvers += bw.legalBalls / matchBpo`, and computes `economy = eqOvers > 0 ? round2(st.runsConceded / eqOvers) : 0`. Single-format bowlers use exact `formatOvers(legalBallsBowled, singleBpo)`; mixed-format bowlers display `round2(eqOvers).toFixed(1)` with `hasMixedOversFormat = true` (`eq.` / `Overs (eq.)`). |
| **B5.5 — 0-legal-ball economy sorting & display** | Implemented | In `HistoryStatsView`, sorting by `economy` pushes bowlers with `legalBallsBowled === 0` (e.g., wides/no-balls only) to the bottom (tie-broken by `runsConceded` asc) instead of placing `0.00` at rank #1. Both `HistoryStatsView` and `PlayerProfileModal` render `—` when `legalBallsBowled === 0`. |
| **B5.5 — Best bowling figures edge case** | Implemented | Simplified the update condition to `st.inningsBowled === 1 || bw.wickets > st.bestWickets || (bw.wickets === st.bestWickets && bw.runsConceded < st.bestRuns)` so `0-0` first spells and improved `0-wicket` spells record accurately. |
| **B6.5 — Scoped live-scoring delivery queries** | Implemented | `src/App.tsx` scopes `db.deliveries` queries by `activeView` and uses the indexed `matchId` lookup on `live`/`scorecard`. `computeAllPlayerCareerStats()` runs only on `players` and `stats` views. |
| **Minor polish — Abandoned History fallback** | Implemented | `HistoryStatsView` displays `'Abandoned'` when `m.status === 'abandoned'` and `m.result?.summary` is absent. |

---

## 4. Technical Details & Design Decisions

### 4.1 Query Scoping Matrix (`src/App.tsx`)

| Active View (`AppView`) | `db.deliveries` Query Executed | `computeAllPlayerCareerStats()` Runs? |
| --- | --- | --- |
| `live` | `db.deliveries.where('matchId').equals(activeMatchId).toArray()` | No (returns empty `Map`) |
| `scorecard` | `db.deliveries.where('matchId').equals(activeMatchId).toArray()` | No (returns empty `Map`) |
| `players` | `db.deliveries.toArray()` | Yes |
| `stats` | `db.deliveries.toArray()` | Yes |
| `data` | `db.deliveries.count()` | No (returns empty `Map`) |
| `dashboard`, `teams`, `new-match` | None (`Promise.resolve(EMPTY_DELIVERIES)`) | No (returns empty `Map`) |

`isLoadingData` waits on `playersQuery`, `teamsQuery`, `matchesQuery`, and — on match views only — `activeMatchDeliveriesQuery`. It never blocks live scoring on an unused full-table `deliveries` scan.

### 4.2 Career Statistics Formulas (`src/engine/scoring.ts`)

- **Dismissals:** `dismissals = inningsBatted - notOuts`
- **Batting Average:** `dismissals > 0 ? round2(runs / dismissals) : 0` (displayed as `—` when `dismissals === 0`)
- **Equivalent Overs:** `Σ (bowler.legalBalls / match.config.ballsPerOver)` across all non-abandoned, non-empty matches
- **Bowling Economy:** `equivalentOvers > 0 ? round2(runsConceded / equivalentOvers) : 0` (displayed as `—` when `legalBallsBowled === 0`)
- **Overs Bowled Display:**
  - Single `ballsPerOver` format across all spells: `formatOvers(legalBallsBowled, singleBpo)` (`hasMixedOversFormat = false`)
  - Multiple `ballsPerOver` formats across spells: `round2(equivalentOvers).toFixed(1)` (`hasMixedOversFormat = true`, UI appends `eq.` / labels `Overs (eq.)`)

### 4.3 Backward Compatibility & Fallbacks

- `dismissals`, `equivalentOvers`, and `hasMixedOversFormat` are typed as optional on `PlayerCareerStats` so any existing consumer expecting legacy `PlayerCareerStats` shapes stays type-compatible.
- `HistoryStatsView` and `PlayerProfileModal` compute `stats.dismissals ?? stats.inningsBatted - stats.notOuts` as a safe fallback.
- `match.config.ballsPerOver` falls back to `6` only if non-finite or `< 1`.

---

## 5. Tests Added & Exact Results

### 5.1 New Test File: `tests/phase5.test.ts` (7 tests, 1 suite)

1. **`excludes abandoned matches (even with deliveries) and 0-ball matches from career stats`** — confirms abandoned match with a wicket/catch and empty live match contribute 0 matches, 0 runs, and 0 catches.
2. **`tracks dismissals and avoids inflating unbeaten batting averages`** — verifies `dismissals === 0` yields `average === 0` across two unbeaten innings, and adding one dismissal yields `average === 25`.
3. **`computes exact equivalentOvers and economy across mixed ballsPerOver formats`** — 6 legal balls (6 runs) in a 6-ball match + 8 legal balls (6 runs) in an 8-ball match → `14` legal balls, `12` runs conceded, `equivalentOvers === 2`, `hasMixedOversFormat === true`, `oversBowled === '2.0'`, `economy === 6`.
4. **`uses match ballsPerOver for single-format non-6-ball matches`** — 10 legal balls (14 runs) in a 5-ball match → `equivalentOvers === 2`, `hasMixedOversFormat === false`, `oversBowled === '2.0'`, `economy === 7`.
5. **`keeps 0-legal-ball bowlers at 0 economy without breaking inningsBowled or best figures`** — two wides (`3` runs conceded, `0` legal balls) → `inningsBowled === 1`, `legalBallsBowled === 0`, `equivalentOvers === 0`, `economy === 0`, `bestWickets === 0`, `bestRuns === 3`.
6. **`updates best figures accurately across 0-wicket and multi-wicket spells`** — verifies `0-6 → 0-2 → 1-4` progression cleanly.
7. **`passes innings-2 target and external fielding penalties without inflating bowler runsConceded`** — confirms 5 fielding penalty runs from innings 1 apply to innings 2's chase without incrementing either bowler's `runsConceded`.

### 5.2 Full Suite Run Results

Command:
```text
npx tsx --test --test-reporter=spec tests/*.test.ts
```

All 11 test files included: `backup.test.ts`, `phase4a.test.ts`, `phase4b.test.ts`, `phase4cd-edit-intent.test.ts`, `phase4cd-match-rules-ui.test.ts`, `phase4cd-reconstruction.test.ts`, `phase4cd-rules.test.ts`, `phase4d.test.ts`, `phase5.test.ts`, `recovery.test.ts`, `scoring.test.ts`.

- **Exit code:** `0`
- **Suites:** `42`
- **Tests:** `149` (`142` baseline from Phases 1–4D + `7` Phase 5 tests)
- **Pass:** `149`
- **Fail:** `0`
- **Cancelled / Skipped / Todo:** `0 / 0 / 0`
- **Duration:** `5884.9 ms` (`tests/phase5.test.ts` standalone: `7/7` passed in `13.9 ms`)

---

## 6. TypeScript & Production Build Results

- **TypeScript check (`lint_applet` / `tsc --noEmit`):** Passed with `0` errors.
- **Production build (`compile_applet` / Vite build):** Succeeded (`Build succeeded - the applet is compiled`).
- **Database & backup schema checks:** Confirmed `src/db/database.ts` remains at Dexie `version(2)` (native IndexedDB `20`) and `src/utils/backup.ts` remains at `LATEST_BACKUP_SCHEMA_VERSION = 3`.

---

## 7. Unresolved Issues, Limitations & Manual Verification Checklist

### 7.1 Scope Limitations
- **Cross-format career filtering (optional future enhancement):** Mixed-format bowlers currently get accurate `equivalentOvers` and economy with an `eq.` indicator rather than separate per-format tabs (`5-ball`, `6-ball`, `8-ball`).
- **`players` and `stats` views still scan `db.deliveries.toArray()`:** Intentional for local-first correctness because career statistics are derived live from saved deliveries with no denormalized career cache that could drift after edits/deletions/restores.
- **Interactive browser verification:** Automated CLI verification covered unit tests, TypeScript checks, and production build. Live browser testing of the Phase 5 UI changes was not executed in this pass.

### 7.2 Recommended Manual Browser Checks
1. Open **History & Stats → Batting**, sort by **Average**, and verify unbeaten batters (`dismissals === 0`) display `—` and appear below dismissed batters.
2. Open **History & Stats → Bowling**, sort by **Economy**, and verify a bowler who bowled only wides/no-balls (`0` legal balls) displays `—` and appears at the bottom instead of `#1 (0.00)`.
3. Record a match with a non-6-ball format (e.g., 5 or 8 balls per over) alongside a 6-ball match and verify mixed-format bowlers display `eq.` in `History & Stats` and `Overs (eq.)` in `PlayerProfileModal` with accurate economy.
4. Abandon a match after recording deliveries and confirm **Players** and **History & Stats** exclude its match count, runs, wickets, and fielding credits.
5. Open **Data & Backup** and verify the deliveries count matches total saved deliveries via `db.deliveries.count()`.
6. Return to a live match and record a ball to confirm smooth responsiveness (no full-table `deliveries` scan or career-stats recomputation).

---

## 8. Schema & Compatibility Confirmation

- **IndexedDB schema:** Unchanged at **v2** (native IndexedDB version `20`).
- **Backup JSON schema:** Unchanged at **v3** (`SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]`).
- **Dependencies:** No packages added or upgraded.
- **Existing saved matches/deliveries/backups:** 100% compatible without migration.

---

## 9. Phase Boundary Confirmation

- **No Phase 6 work has been started.**
- No PWA service-worker, manifest, offline-font caching, or safe-area header changes were made in Phase 5.
- Ready for review and approval to proceed to **Phase 6 — PWA Update Safety, Offline Fonts & Safe Area (`B7.1`–`B7.4`, `I6.1`, `I7.1`, `I7.2`)**.
