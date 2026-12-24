# Common Player — CP-3B-2 Team-Wise Career Statistics & Diagnostics Implementation Report

- **Stage:** CP-3B-2 (Team-Wise Career Statistics & Invalid-Match Diagnostics)
- **Prior Stage Status:** CP-3B-1 accepted and closed by owner; preserved intact.
- **Status:** Implemented & Validated — **Pending Owner Review (NOT Declared Accepted/Closed)**
- **CP-4 / CP-5 / Deployment / Migration / Commit / Push:** **NOT Started / NOT Performed**

---

## 1. Exact Files Modified / Created

Authorized scope only:
1. **Modified:** `src/types/cricket.ts` (`1996b8c7929731df0e3e0406b93c181f988367f8`, 15,627 bytes)
2. **Modified:** `src/engine/scoring.ts` (`fa71dfa0cfa8bc774c4e67c798d62160ba6f8b20`, 150,622 bytes)
3. **Modified:** `tests/common-player-cp3b.test.ts` (`f67eedcbf5848ebd90a8b9a78e4111b5ad7ff9f0`, 47,009 bytes)
4. **Created:** `docs/audit/common-player-cp3b2-implementation-report.md` (this report)

### Unchanged Out-of-Scope Files (Verified Exact SHA-1 Match)
| File | Git Blob SHA-1 | Bytes | Status |
| :--- | :--- | ---: | :--- |
| `src/engine/commonPlayer.ts` | `540dced7183f69d6c98535dcdc968d7622c7430f` | 40,689 | **UNCHANGED** |
| `src/db/database.ts` | `a8373119135462bc08b5957a036cafc98da03c49` | 11,524 | **UNCHANGED** (Dexie v2 intact) |
| `src/utils/backup.ts` | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | 63,642 | **UNCHANGED** (Backup v4 intact) |
| `src/App.tsx` | `e1d56e3565189acaa9efc93022c26524cac16698` | 12,621 | **UNCHANGED** |
| `tests/common-player-cp1.test.ts` | `e568ed97a0a626262358640315a290be6cd2ac39` | 54,399 | **UNCHANGED** |
| `tests/backup.test.ts` | `313516f6e7e50561896c421e6aca028974a789ae` | 46,967 | **UNCHANGED** |
| `tests/phase6.test.ts` | `0df59952454c3859523de8c738ee508d743deb46` | 9,275 | **UNCHANGED** |
| `tests/common-player-cp3.test.ts` | `9ebd04852209a8483227a7ea7395b1d8e7cb6df0` | 68,724 | **UNCHANGED** |

---

## 2. Summary of Implementation Changes

### Additive Types (`src/types/cricket.ts`)
- Preserved `PlayerCareerStats` completely unchanged.
- Added:
  - `PlayerTeamStats extends PlayerCareerStats` with `sideId` (`MatchSide.id`, including generated casual side IDs), optional `sideName`, and optional `sideShortCode`.
  - `ExcludedCareerMatch` with `matchId`, `title`, `date`, `inningsNumbers`, `reasons`, `issueCodes`, and `errorCount`.
  - `CareerStatsWithDiagnosticsResult` returning `{ stats, teamStats, excludedMatches }` where `teamStats` is `Map<string, Map<string, PlayerTeamStats>>`.

### Engine Integration (`src/engine/scoring.ts`)
1. **Backward-compatible API & Delegation:**
   - Added `computeAllPlayerCareerStatsWithDiagnostics(matches, deliveries, playerNameMap = {}): CareerStatsWithDiagnosticsResult`.
   - Kept `computeAllPlayerCareerStats(matches, deliveries, playerNameMap = {}): Map<string, PlayerCareerStats>` signature unchanged and delegated directly to `computeAllPlayerCareerStatsWithDiagnostics(...).stats`.
2. **Invalid-Match Exclusion & Diagnostics:**
   - Evaluates both `inn1Computed` and `inn2Computed` (passing `{ match }`) **before** crediting `matches` or aggregating any batting, bowling, or fielding stats.
   - If either innings has `hasBlockingValidationErrors === true`, the **entire match** is excluded from both `stats` and `teamStats` (zero match credits, zero provisional stats) and appended to `excludedMatches` with `inningsNumbers`, `reasons`, `issueCodes`, and `errorCount`.
   - Abandoned matches and 0-delivery matches remain skipped silently (not added to `excludedMatches`).
3. **Match-Played Credit Rules (`collectMatchParticipation`):**
   - Base roster members (`sideA.playerIds`, `sideB.playerIds`) receive deduplicated unified and per-side match credits.
   - In explicit CP mode only (`isCommonPlayerEnabled(match)`), players explicitly added via `membershipHistory` with `action: 'add-side'`, valid `sideId` (`sideA.id` or `sideB.id`), non-empty `playerId`, and effective `effectiveAfterDeliveryCount <= countBowledDeliveries(matchDeliveries)` receive **1** unified match credit and **1** team-wise match credit for that `sideId` even without batting, bowling, or fielding.
   - Mere eligibility, `commonPlayerIds`-only entries, `promote-common`-only entries, or future `add-side` events (`effectiveAfterDeliveryCount > totalBowledDeliveries`) do **not** receive match credit.
   - Duplicate additions and base-roster + `add-side` overlaps never double-count.
   - Non-CP / legacy matches ignore `membershipHistory` completely.
4. **Unified & Team-Wise Attribution:**
   - Shared `createEmptyCareerStats`, `applyBattingAppearance`, `applyBowlingAppearance`, and `finalizeCareerStatsEntry` helpers ensure identical stat formulas and derived rates across unified and team-wise entries.
   - Team-wise breakdowns key by `MatchSide.id` (including casual matches).
   - Each delivery resolves sides via `resolveDeliverySidesSafely(match, d.event)`. When an innings has a uniform batting/bowling side, stats reuse the authoritative `inn.battingStats` / `inn.bowlingStats` directly for guaranteed zero-drift parity with unified totals; if an innings ever contains multiple distinct batting or bowling sides, per-delivery accumulation attributes runs, balls, wickets, maidens, and appearances to the actual represented side.
   - Fielding stats (`caught`, `caught-and-bowled`, `stumped`, `run-out`, excluding free-hit disallowed dismissals) attribute to the delivery's resolved `bowlingSideId`.
   - Separate batting and bowling appearances per innings are preserved.
   - Source match records and delivery arrays are never mutated.

---

## 3. Tests Added (`tests/common-player-cp3b.test.ts`)

Added 6 focused CP-3B-2 tests under `CP-3B-2 — Team-wise career statistics, participation & invalid-match diagnostics`:
1. Unified totals, `computeAllPlayerCareerStats` delegation parity, and dual-member cross-innings batting/fielding team-wise split.
2. Separate bowling/fielding attribution across innings (`caught-and-bowled`, wickets, runs) and casual match keying by generated `MatchSide.id`.
3. Effective `add-side` credit without appearance (including later removal), duplicate/base-roster deduping, and exclusion of `commonPlayerIds`-only, `promote-common`-only, and future `add-side` events.
4. Entire-match exclusion when either Innings 1 or Innings 2 has blocking errors (zero `stats` and `teamStats`), with `excludedMatches` diagnostics verified (`inningsNumbers: [1, 2]` when an invalid Innings 1 side attribution also triggers Innings 2's prior-delivery validation; `inningsNumbers: [2]` for an error strictly in Innings 2).
5. Mixed valid + invalid dataset aggregation and clean recovery after fixing the invalid delivery.
6. Legacy non-CP parity (ignoring stray `membershipHistory`), abandoned/zero-delivery skipping without diagnostics, and non-mutation of source match objects.

---

## 4. Exact Validation Results

| Check | Command / Tool | Result | Exact Totals |
| :--- | :--- | :--- | :--- |
| CP-3B suite (CP-3B-1 + CP-3B-2) | `npx tsx --test tests/common-player-cp3b.test.ts` | **PASS** | 24/24 tests passed (4 suites, 0 failed) |
| Full test suite (all 15 files) | `npx tsx --test tests/*.test.ts` | **PASS** | 256/256 tests passed (70 suites, 0 failed) |
| TypeScript type-check | `lint_applet` (`tsc --noEmit`) | **PASS** | 0 errors |
| Production Vite build | `compile_applet` (`vite build`) | **PASS** | `Build succeeded - the applet is compiled` |

### Not Run / Not Performed
- UI rendering of `teamStats` and `excludedMatches` banners (belongs to CP-5; `App.tsx` and components remain untouched).
- Live browser E2E checks, database/schema migrations, deployment, Git commit, and Git push.

---

## 5. Known Limitations & Remaining Work

1. **UI Display Not Yet Wired (CP-5 Scope):** `src/App.tsx`, `HistoryStatsView.tsx`, `PlayersView.tsx`, and `PlayerProfileModal.tsx` still call `computeAllPlayerCareerStats` (which now safely excludes invalid matches automatically!) and do not yet display `teamStats` breakdowns or `excludedMatches` diagnostic notices.
2. **Live Scoring Runtime Wiring (CP-4 Scope):** `LiveScoringView.tsx` and `EditDeliveryModal.tsx` remain untouched.
3. **Prior-Innings Validation Propagation:** When an Innings 1 delivery has malformed side attribution in a two-innings match, `computeInnings` validates Innings 1 as prior deliveries while computing Innings 2 as well, so `excludedMatches[i].inningsNumbers` accurately reports `[1, 2]`.
4. **Local Changes Only:** CP-3B-2 edits have not been committed or pushed to GitHub.
