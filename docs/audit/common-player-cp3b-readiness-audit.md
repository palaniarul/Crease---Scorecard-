# Common Player CP-3B — Readiness and Scope Audit

- **Stage:** CP-3B (Read-Only Readiness & Scope Assessment)
- **Status:** Audit Complete — **Implementation NOT Authorized / NOT Started**
- **Repository:** `https://github.com/palaniarul/Crease---Scorecard-`
- **Historical Committed CP-3A Base Referenced in Audit History:** `ae7c7fd37b2d2b3d63d7ca1bb63208f7ca429658`
- **Audit Mode:** Strictly read-only. Only this audit report (`docs/audit/common-player-cp3b-readiness-audit.md`) was created. Zero source, test, configuration, existing documentation, database, schema, or Git state modifications were performed.

---

## 1. Current Workspace and GitHub Baseline Status

### GitHub / Git Metadata Limitation
- **`.git` directory present in workspace:** **No (`has .git: false`).**
- **Remote GitHub `main` queryable from workspace shell:** **No.**
- Therefore, remote GitHub parity is **`NOT VERIFIED`**. The workspace must **not** be assumed to match GitHub `main`, and GitHub `main` must **not** be assumed to contain the accepted uncommitted/unpushed CP-3A hardening changes (the CP-3A hardening implementation report explicitly notes those changes were uncommitted/unpushed).

### Local Workspace Exact Git Blob SHA-1 Hashes & Byte Sizes

Computed read-only directly against the current workspace files:

| File | Git Blob SHA-1 | Bytes | Role / Baseline Note |
| :--- | :--- | ---: | :--- |
| `src/engine/scoring.ts` | `9348255cad2d3cf494257c2aa561b64a5db277b5` | 112,094 | CP-3A accepted hardened source |
| `src/db/database.ts` | `a8373119135462bc08b5957a036cafc98da03c49` | 11,524 | CP-3A accepted hardened source |
| `tests/common-player-cp3.test.ts` | `6f3d999c659f70c7c4913ef1d4ee90dc6998974c` | 68,593 | CP-3A accepted test suite |
| `src/engine/commonPlayer.ts` | `540dced7183f69d6c98535dcdc968d7622c7430f` | 40,689 | CP-1 accepted core engine |
| `src/types/cricket.ts` | `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` | 14,236 | CP-1 accepted types |
| `src/utils/backup.ts` | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | 63,642 | CP-2 accepted Backup Schema v4 |
| `src/App.tsx` | `e1d56e3565189acaa9efc93022c26524cac16698` | 12,621 | App shell (`computeAllPlayerCareerStats` consumer) |
| `tests/common-player-cp1.test.ts` | `e568ed97a0a626262358640315a290be6cd2ac39` | 54,399 | CP-1 test suite |
| `tests/backup.test.ts` | `313516f6e7e50561896c421e6aca028974a789ae` | 46,967 | CP-2 backup test suite |
| `tests/phase6.test.ts` | `0df59952454c3859523de8c738ee508d743deb46` | 9,275 | Phase 6 integration test suite |
| `docs/audit/common-player-cp3a-implementation-report.md` | `d094d42631f48f96c72d8473a5d2c1cd41cf2535` | 12,696 | CP-3A implementation report |
| `docs/audit/common-player-cp3a-targeted-correctness-audit.md` | `0c49570d6ca63158b771b97db1417b8c70adba5c` | 28,419 | CP-3A targeted audit |
| `docs/audit/common-player-cp3a-hardening-implementation-report.md` | `819bae51bbb66ac5128e4ee4a98213f4372a152c` | 16,468 | CP-3A hardening report |
| `docs/audit/common-player-cp3a-final-post-hardening-audit.md` | `623372b65036be655c1db054799f279d4615aaec` | 13,432 | CP-3A final post-hardening audit (**PRESENT**) |
| `docs/audit/common-player-cp3-scoring-integration-readiness-audit.md` | `7d3049c9e2afe3949b2a4c209f6366ae05403c46` | 37,686 | CP-3 readiness audit |

---

## 2. Confirmation That Accepted CP-3A Changes Remain Intact

**Verdict: `PASS` (Local Workspace Parity Verified)**

All three accepted CP-3A implementation/test files match the exact blob SHA-1 hashes and byte counts recorded in `docs/audit/common-player-cp3a-final-post-hardening-audit.md` (**100% byte-for-byte intact**):
- `src/engine/scoring.ts` — intact (`9348255cad2d3cf494257c2aa561b64a5db277b5`, 112,094 bytes).
- `src/db/database.ts` — intact (`a8373119135462bc08b5957a036cafc98da03c49`, 11,524 bytes).
- `tests/common-player-cp3.test.ts` — intact (`6f3d999c659f70c7c4913ef1d4ee90dc6998974c`, 68,593 bytes).

Verified CP-3A hardening guarantees still present in source:
- **H1:** `reconstructInningsDeliveries` passes `options.match` and `priorInningsDeliveries` into both `oldComputed` (`src/engine/scoring.ts:2539`) and `computed` (`src/engine/scoring.ts:3035`), and `canAutoApply` (`src/engine/scoring.ts:3062–3064`) rejects when `computed.hasBlockingValidationErrors` is true.
- **H3:** `computeAllPlayerCareerStats` passes `{ match }` to both `computeInnings` calls (`src/engine/scoring.ts:2080`, `2094`).
- **Final Audit Doc:** `docs/audit/common-player-cp3a-final-post-hardening-audit.md` is present and intact.
- **Unchanged Prior Stages:** CP-1 (`src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `tests/common-player-cp1.test.ts`) and CP-2 (`src/utils/backup.ts`, `tests/backup.test.ts`, `tests/phase6.test.ts`) remain completely untouched.

---

## 3. Part A — Reconstruction Correctness Findings (`src/engine/scoring.ts:2227–3072`)

### A.1 `hasStreamChange` & `changedDeliveryIds` — **GAP (Must Fix in CP-3B)**
- **`hasStreamChange` (`src/engine/scoring.ts:2561–2585`):** Compares `batRuns`, `extraType`, `extraRuns`, `noBallExtraType`, `noBallExtraRuns`, `overthrowRuns`, `overthrowIsBoundary`, `crossedBeforeThrow`, `penaltyRuns`, `penaltyAwardedTo`, `swapStrikeBefore`, `strikerId`, `nonStrikerId`, `bowlerId`, and `wicket`.
  - **Omitted CP-1 / reconstruction-control fields:** `battingSideId`, `bowlingSideId`, `bowlerReplacementReason`, `manualBowler`, `manualIncomingBatterId`, and `manualIncomingBatterEnd`.
  - **Impact:** Editing **only** `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason` on a delivery is classified as `hasStreamChange = false` (untouched replay), even though the delivery's side attribution or mid-over bowler-replacement rationale changed.
- **`changedDeliveryIds` (`src/engine/scoring.ts:2945–2951`):** Compares **only** `strikerId`, `nonStrikerId`, and `bowlerId`.
  - **Impact:** Changes to `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason` are omitted from `changedDeliveryIds`, leaving downstream diffs and audit summaries blind to CP-field mutations.

### A.2 CP-Aware Edited-Delivery Replay & Issue Surfacing — **GAP (Must Fix in CP-3B)**
- Inside the delivery reconstruction loop (`src/engine/scoring.ts:2650–2867`), `reconstructInningsDeliveries` does **not**:
  - invoke `resolveDeliverySides`,
  - invoke `getMembershipStateAtDeliveryCount`,
  - invoke `validateCommonPlayerDeliveryEligibility`, or
  - maintain `bowledCountSoFar` (`deliveryCountBefore`) ball-by-ball.
- Currently, CP validation runs only at the **end** via the trailing `computeInnings(..., reconComputeOptions)` call (`src/engine/scoring.ts:3035`, with baseline `oldComputed` at `:2539`).
- **What works today (CP-3A H1):** `recon.computed.validationIssues` **does** capture CP errors and `recon.canAutoApply` (`:3062–3064`) **does** become `false` when `computed.hasBlockingValidationErrors` is true.
- **What fails today:**
  1. CP validation errors do **not** appear in `recon.issues`. Existing UI callers (`LiveScoringView.tsx:451`, `:1039`, `:1147` and `EditDeliveryModal.tsx`) inspect `recon.issues` rather than `recon.computed.validationIssues` (and still omit `{ match }`, which belongs to CP-4/CP-5).
  2. Downstream propagation (`src/engine/scoring.ts:2679–2866`) can carry an edited invalid bowler or batter forward across subsequent deliveries before `computeInnings` catches it at the end.
  3. Rewriting `nextEv.bowlerId = currentBowlerId` mid-over (`src/engine/scoring.ts:2864`) or shifting `manualBowler` across an over boundary (`:2792–2802`) does not inspect or flag orphaned/missing `bowlerReplacementReason` or mid-over eligibility changes inside the replay loop.
  4. `stripDerivedFreeHit` (`:2287–2290`) preserves `oldEv.battingSideId`, `oldEv.bowlingSideId`, and `oldEv.bowlerReplacementReason` via rest-spread, which avoids accidental stripping, but does not revalidate them when upstream state changes.

### A.3 Membership-History Replay During Reconstruction — **PARTIAL**
- Membership-history validation is covered indirectly at the end by `oldComputed` (`:2539`) and `computed` (`:3035`) with `priorInningsDeliveries`.
- It is **not** tracked inside the reconstruction loop itself (no `bowledCountSoFar`, no per-delivery `getMembershipStateAtDeliveryCount` check during edited-stream replay).

### A.4 CP-Specific `ReconstructionIssueCode` Families & Severity — **GAP (Must Fix in CP-3B)**
- `ReconstructionIssueCode` (`src/engine/scoring.ts:2227–2248`) currently defines 12 codes only:
  `ambiguous-legacy-swap`, `ambiguous-legacy-bowler-change`, `orphaned-incoming-batter`, `dismissed-batter-reappears`, `free-hit-invalidates-downstream-wicket`, `over-boundary-bowler-conflict`, `bowler-consecutive-overs`, `bowler-max-overs-exceeded`, `delivery-after-innings-complete`, `innings-1-incomplete-with-innings-2`, `missing-batter-or-bowler`, `disallowed-rule-violation`.
- **Missing CP-specific issue families:**
  - partial or invalid explicit side attribution (`battingSideId` / `bowlingSideId`),
  - ineligible batter, bowler, or fielder for the delivery's side / membership state,
  - simultaneous batting/bowling role conflict,
  - unfinished-over bowler commitment violation,
  - missing or invalid `bowlerReplacementReason` (or orphaned replacement reason when bowler no longer changes mid-over),
  - per-side bowling quota exceeded (blocking `'error'` in explicit CP mode vs warning in legacy mode),
  - invalid `membershipHistory` / membership-state replay errors.

### A.5 `bowlerLegalBalls` & Per-Side Quota Semantics — **GAP (Must Fix in CP-3B)**
- Loop-level `bowlerLegalBalls` (`src/engine/scoring.ts:2604`) is keyed solely by `currentBowlerId` (a single innings-wide map):
  - **not** keyed per `bowlingSideId`,
  - **does not** seed prior-innings legal balls for cross-innings continuity, and
  - emits **only** `severity: 'warning'` (`bowler-max-overs-exceeded`, `:2877–2883`).
- Only the trailing `computeInnings` call (`:3035`) enforces independent per-side quotas and blocking `'error'` severity in explicit CP mode.
- **Compatibility constraint:** Preserve existing legacy `'warning'` behavior when CP mode is inactive / legacy match, while promoting explicit CP mode quota violations to blocking `'error'` inside `recon.issues`.

### A.6 `canAutoApply` & Blocking-Validation Gate — **`PASS` (with Caller Gap Noted for CP-4/CP-5)**
- `reconstructInningsDeliveries` (`src/engine/scoring.ts:3062–3064`) checks:
  `!issues.some((i) => i.severity === 'error' || i.severity === 'confirm') && !computed.hasBlockingValidationErrors`.
- **Observed note:** `oldComputed.hasBlockingValidationErrors` is not explicitly surfaced as a separate pre-existing baseline warning inside `recon.issues`; if a baseline innings is already corrupt, editing an unrelated delivery still safely blocks `canAutoApply` via `computed.hasBlockingValidationErrors`.
- **Downstream caller note (CP-4 / CP-5 scope, NOT CP-3B):** `LiveScoringView.tsx` (`:451`, `:1039`, `:1147`) and `EditDeliveryModal.tsx` still inspect `recon.issues` without checking `recon.canAutoApply` / `recon.computed.hasBlockingValidationErrors` and omit `{ match }`.

---

## 4. Part B — Career Statistics and Invalid-Match Handling Findings

### Relevant Call Sites & Consumers
- Definition: `computeAllPlayerCareerStats` in `src/engine/scoring.ts:1993–2193`.
- Types: `PlayerCareerStats` in `src/types/cricket.ts:409–447`.
- Consumers (`grep` across `src/`):
  - `src/App.tsx:10, :186, :331` (computes career stats inside `useMemo` at `:183–189` and passes to views).
  - `src/components/PlayersView.tsx:7, :16` (`careerStats: Map<string, PlayerCareerStats>`).
  - `src/components/HistoryStatsView.tsx:2, :7, :38, :55`.
  - `src/components/PlayerProfileModal.tsx:3, :7` (`stats?: PlayerCareerStats`).

### B.1 Unified Totals & Team-Wise Attribution — **GAP (Must Fix in CP-3B)**
- `PlayerCareerStats` (`src/types/cricket.ts:409–447`) contains **unified totals only**. There is **no** `PlayerTeamStats` / per-team breakdown structure yet.
- Unified individual totals remain one player identity across both teams (compliant with CP-1).
- Per-team attribution is not yet implemented. When added, it must resolve team side **per delivery** via `resolveDeliverySides(match, event)` (not solely from `meta.battingSideId` / `meta.bowlingSideId`):
  - `battingSideId` → batting stats,
  - `bowlingSideId` → bowling and fielding stats,
  - deduplicated match count per `(playerId, sideId)` per match.
- **Ambiguity flagged:** `MatchSide.id` holds the real team ID for team matches and a generated side ID for casual matches. Owner confirmation is required on whether `PlayerTeamStats` should include generated casual side IDs or only team-match team IDs.

### B.2 Match Participation Counting (`src/engine/scoring.ts:2065–2068`) — **GAP (Must Fix in CP-3B)**
- Current logic:
  `const seenPlayers = new Set<string>([...match.sideA.playerIds, ...match.sideB.playerIds]);`
  - **Strength:** Deduplicates base-roster dual-member Common Players to **1 match** each.
  - **Defect:** Omits players added solely via `membershipHistory` (`action: 'add-side'`) who were not listed in initial `sideA.playerIds` or `sideB.playerIds`. If such a player bats, bowls, or fields, they accumulate batting/bowling/fielding stats while showing **`matches: 0`**.
- **Ambiguity flagged:** If a mid-match `add-side` player never actually bats, bowls, or fields, owner decision is needed on whether they should increment `matches` (only participating players vs deduplicated union of base roster + `add-side` players).

### B.3 Separate Batting and Bowling Appearances (`src/engine/scoring.ts:2102–2167`) — **`PASS`**
- Iterates both `inn1Computed` and `inn2Computed` with `{ match }` passed to both `computeInnings` calls (`:2080`, `:2094`, fixed in CP-3A H3).
- A Common Player batting for Side A in Innings 1 and Side B in Innings 2 increments `inningsBatted` separately (`+1` each) when `b.balls > 0 || b.isOut` (`:2107`).
- Bowling increments `inningsBowled` separately when `legalBalls + wides + noBalls > 0` (`:2126`).
- Fielding excludes free-hit disallowed dismissals (`:2156`).
- Abandoned and 0-delivery matches are skipped (`:2056–2058`).

### B.4 Invalid-Match Exclusion & Diagnostics Policy — **GAP (Must Fix in CP-3B)**
- **Current defect:** `computeAllPlayerCareerStats` (`src/engine/scoring.ts:2065–2167`) increments `matches` **before** calling `computeInnings`, and aggregates batting/bowling/fielding stats **without** checking `inn1Computed?.hasBlockingValidationErrors || inn2Computed?.hasBlockingValidationErrors`. Provisional stats from invalid matches silently pollute authoritative career totals.
- **Recommended backward-compatible safety design (for CP-3B implementation — NOT implemented here):**
  1. **Preserve existing signature unchanged:**
     `computeAllPlayerCareerStats(matches: Match[], deliveries: DeliveryEvent[], playerNameMap?: Record<string, string>): Map<string, PlayerCareerStats>`
     so `src/App.tsx:186`, `PlayersView.tsx`, `HistoryStatsView.tsx`, and `PlayerProfileModal.tsx` continue compiling and working with zero breaking changes.
  2. **Add a companion pure helper:**
     `computeAllPlayerCareerStatsWithDiagnostics(matches, deliveries, playerNameMap)` returning:
     - `stats: Map<string, PlayerCareerStats>` (authoritative unified totals excluding invalid matches),
     - `teamStats: Map<string, Record<string, PlayerTeamStats>>` (or `Map<string, Map<string, PlayerTeamStats>>` — team-wise breakdown keyed by player then side/team ID),
     - `excludedMatches: ExcludedCareerMatch[]` (match ID, innings number(s), blocking issue codes/messages/counts so CP-5 UI can surface clear warnings without altering existing consumers).
  3. **Delegate:** Make `computeAllPlayerCareerStats` call `computeAllPlayerCareerStatsWithDiagnostics(...).stats`.
  4. **Exclusion rule:** Before incrementing `matches` or aggregating *either* innings of a match, evaluate both `inn1Computed` and `inn2Computed`. If **either** innings has `hasBlockingValidationErrors === true`, skip the entire match from `stats` and `teamStats` (zero match count, zero runs/balls/wickets/dismissals) and record it in `excludedMatches`.

---

## 5. Part C — Exact Proposed File Scope & Staged Implementation Plan

### Proposed CP-3B File Scope
1. `src/engine/scoring.ts` — CP-aware reconstruction diffing, CP issue codes/mapping, per-side quota tracking in reconstruction, `add-side` match counting, invalid-match exclusion, team-wise attribution, and companion diagnostics helper.
2. `src/types/cricket.ts` *(additive optional interfaces only, if owner prefers types here rather than `src/engine/scoring.ts`)* — `PlayerTeamStats`, `ExcludedCareerMatch`, and optional result interface. Zero breaking changes to CP-1 types or `PlayerCareerStats`.
3. `tests/common-player-cp3b.test.ts` *(new dedicated test file recommended so accepted CP-3A tests in `tests/common-player-cp3.test.ts` remain untouched).*
4. `docs/audit/common-player-cp3b-implementation-report.md` *(created upon completion of implementation).*

### Files That Must Remain Strictly Untouched in CP-3B
- `src/engine/commonPlayer.ts` (CP-1)
- `src/utils/backup.ts` (CP-2 Backup Schema v4)
- `src/db/database.ts` (Dexie v2)
- `src/App.tsx` and all `src/components/*` (CP-4 / CP-5)
- `tests/common-player-cp1.test.ts`, `tests/backup.test.ts`, `tests/phase6.test.ts`, and `tests/common-player-cp3.test.ts` (preserve accepted CP-3A test file intact)
- All prior audit reports under `docs/audit/`

### Dependencies on CP-4 / CP-5
- **CP-3B does NOT depend on CP-4 or CP-5** to implement or unit-test as pure engine functions.
- **CP-4 (Live Scoring & Persistence Runtime):** Passing `{ match }` into `reconstructInningsDeliveries` from `LiveScoringView.tsx`, enforcing `recon.canAutoApply` / `recon.issues` on live edit/delete paths, and atomic Dexie write-path validation.
- **CP-5 (UI / Display):** Rendering `PlayerTeamStats` breakdowns and `excludedMatches` diagnostic banners in `App.tsx`, `HistoryStatsView.tsx`, `PlayersView.tsx`, `PlayerProfileModal.tsx`, `ScorecardView.tsx`, and `EditDeliveryModal.tsx`.

### Recommended Sub-Stage Split (Yes — Safely Splittable)
Splitting CP-3B into two tightly scoped sub-stages reduces regression risk and keeps diffs easy to audit:

- **CP-3B-1 — Reconstruction Hardening**
  - Files: `src/engine/scoring.ts`, `tests/common-player-cp3b.test.ts` (zero changes to `src/types/cricket.ts`).
  - Scope:
    - Extend `hasStreamChange` and `changedDeliveryIds` to include `battingSideId`, `bowlingSideId`, `bowlerReplacementReason` (plus `manualBowler`, `manualIncomingBatterId`, `manualIncomingBatterEnd` in `hasStreamChange`).
    - Define CP-specific `ReconstructionIssueCode` entries.
    - Track per-side `bowlerLegalBalls` (seeded from `priorInningsDeliveries` when applicable) and `bowledCountSoFar` inside `reconstructInningsDeliveries`; emit blocking `'error'` in explicit CP mode while retaining `'warning'` in legacy mode.
    - Map blocking CP errors from `computeInnings` into `recon.issues` so callers inspecting `recon.issues` cannot miss them.
    - Check mid-over `bowlerReplacementReason` consistency when `bowlerId` rewrites downstream.
- **CP-3B-2 — Career Statistics & Team-Wise Attribution**
  - Files: `src/engine/scoring.ts`, `src/types/cricket.ts` (if owner approves additive interfaces there), `tests/common-player-cp3b.test.ts`.
  - Scope:
    - Implement invalid-match exclusion (exclude entire match if either innings has `hasBlockingValidationErrors === true`, including zero `matches` increment).
    - Fix `add-side` match participation counting per owner decision.
    - Add per-delivery side-attributed `PlayerTeamStats` and `ExcludedCareerMatch` diagnostics via `computeAllPlayerCareerStatsWithDiagnostics`.
    - Delegate `computeAllPlayerCareerStats` to preserve 100% backward compatibility.

---

## 6. Regression Test Plan (Missing Tests & Concrete Scenarios)

The following scenarios should be added in `tests/common-player-cp3b.test.ts` during implementation:

### Reconstruction (CP-3B-1)
1. **CP-field-only edit detection:** Editing *only* `battingSideId` triggers `hasStreamChange = true` and includes the delivery ID in `changedDeliveryIds`.
2. **CP-field-only edit detection (`bowlingSideId`):** Editing *only* `bowlingSideId` triggers `hasStreamChange = true` and includes the delivery ID in `changedDeliveryIds`.
3. **CP-field-only edit detection (`bowlerReplacementReason`):** Editing *only* `bowlerReplacementReason` triggers `hasStreamChange = true` and includes the delivery ID in `changedDeliveryIds`.
4. **Control-field edit detection:** Editing `manualBowler`, `manualIncomingBatterId`, or `manualIncomingBatterEnd` triggers `hasStreamChange = true`.
5. **Downstream eligibility / membership invalidation:** Editing an earlier delivery or changing bowler/batter produces blocking CP issue(s) in `recon.issues` **and** `canAutoApply === false`.
6. **Downstream mid-over bowler replacement reason loss:** Editing ball 1's bowler so a subsequent mid-over delivery no longer matches or loses its required `bowlerReplacementReason` surfaces a CP-specific reconstruction issue.
7. **Per-side quota continuity across reconstruction:** Reconstructing Innings 2 with a dual-member CP bowling for Side A in Innings 1 and Side B in Innings 2 tracks independent per-side quotas; exceeding Side A's quota emits a blocking `'error'` in explicit CP mode while leaving legacy mode at `'warning'`.
8. **Legacy parity:** Non-CP legacy match reconstruction emits identical issues, severities (`bowler-max-overs-exceeded` remains `'warning'`), and `canAutoApply` behavior as before.
9. **Corrupt baseline innings:** Editing an unrelated delivery when `oldComputed.hasBlockingValidationErrors` is already true keeps `canAutoApply === false` and surfaces blocking issue diagnostics in `recon.issues`.

### Career Statistics (CP-3B-2)
10. **Dual-member cross-innings unified & team-wise stats:** CP bats for Side A in Innings 1 and Side B in Innings 2 (and bowls for opposite sides): `matches === 1` in unified `PlayerCareerStats`, `inningsBatted === 2`, `inningsBowled === 2`, unified totals equal sum of both sides, and `teamStats` accurately splits batting to `battingSideId` and bowling/fielding to `bowlingSideId` with `matches === 1` per side.
11. **Mid-match `add-side` player participation:** Player added solely via `membershipHistory` (`action: 'add-side'`) who bats/bowls/fields gets `matches === 1` (never `0`). Also cover non-participating `add-side` player according to the confirmed owner rule.
12. **Invalid-match exclusion (Innings 1 blocking error):** Match with a blocking CP validation error in Innings 1 (and valid Innings 2) contributes **0** matches and **0** batting/bowling/fielding stats to both unified `stats` and `teamStats`, and appears in `excludedMatches` with Innings 1 diagnostics.
13. **Invalid-match exclusion (Innings 2 blocking error):** Match with valid Innings 1 and blocking CP validation error in Innings 2 excludes **both** innings completely from `stats` and `teamStats`, and appears in `excludedMatches` with Innings 2 diagnostics.
14. **Clean recovery:** Correcting the invalid delivery causes the match to disappear from `excludedMatches` and re-enter unified `stats` and `teamStats` accurately.
15. **Mixed valid + invalid dataset:** Career aggregates across one valid match and one invalid match reflect only the valid match; `computeAllPlayerCareerStats` returns the exact same `Map` as `computeAllPlayerCareerStatsWithDiagnostics(...).stats`.
16. **Casual / legacy / abandoned / zero-delivery parity:** Existing casual and legacy matches retain exact totals; abandoned and 0-delivery matches remain skipped without polluting `excludedMatches`.

---

## 7. Verdict Matrix

| Area | Verdict | Summary |
| :--- | :--- | :--- |
| Accepted CP-3A local file integrity | **`PASS`** | Exact blob SHA-1 match for `scoring.ts`, `database.ts`, `common-player-cp3.test.ts`; final CP-3A audit doc present |
| Remote GitHub `main` parity | **`NOT VERIFIED`** | `.git` directory absent from workspace; remote cannot be queried |
| CP-3A `canAutoApply` blocking gate | **`PASS`** | Rejects when `computed.hasBlockingValidationErrors` is true |
| Separate batting/bowling appearance counting | **`PASS`** | `inningsBatted` and `inningsBowled` counted independently per innings with `{ match }` context |
| `hasStreamChange` & `changedDeliveryIds` CP fields | **`BLOCKER`** *(for CP-3B)* | Missing `battingSideId`, `bowlingSideId`, `bowlerReplacementReason` (and `manual*` fields in `hasStreamChange`) |
| Loop-level CP replay & `recon.issues` surfacing | **`BLOCKER`** *(for CP-3B)* | CP errors only appear in `recon.computed.validationIssues`, not `recon.issues`; no ball-by-ball membership/eligibility replay |
| CP-specific `ReconstructionIssueCode` & per-side quota | **`BLOCKER`** *(for CP-3B)* | Zero CP issue codes; loop-level `bowlerLegalBalls` is innings-wide, non-side-keyed, warning-only |
| `add-side` player match participation counting | **`BLOCKER`** *(for CP-3B)* | Players added only via `membershipHistory` (`add-side`) receive `matches: 0` |
| Invalid-match exclusion in career stats | **`BLOCKER`** *(for CP-3B)* | Invalid matches silently increment `matches` and aggregate provisional totals |
| Team-wise `PlayerTeamStats` & excluded-match diagnostics | **`BLOCKER`** *(for CP-3B)* | Not yet implemented; only unified `PlayerCareerStats` exists |
| CP-4 / CP-5 live caller integration | **`NOT VERIFIED`** *(Out of CP-3B Scope)* | `LiveScoringView.tsx` and `EditDeliveryModal.tsx` still omit `{ match }` and check only `recon.issues` |

---

## 8. Readiness Recommendation & Owner Decisions Needed

### Recommendation
**Ready for scoped implementation once the owner confirms the 7 decisions below — starting with `CP-3B-1` (Reconstruction Hardening), followed by `CP-3B-2` (Career Stats & Team-Wise Attribution).** Do **not** begin coding until explicitly authorized by the owner.

### Owner Decisions Required Before Coding
1. **Non-participating mid-match `add-side` player:** Should a player added via `membershipHistory` (`action: 'add-side'`) who never bats, bowls, or fields increment `matches`? *(Recommended: count only participating players, or clarify if union with base roster is required.)*
2. **Casual match keying in `PlayerTeamStats`:** Should `teamStats` key by `MatchSide.id` (including generated casual side IDs) or only real team-match team IDs?
3. **Mirroring `computeInnings` CP errors into `recon.issues`:** Confirm mirroring blocking CP validation errors from `computeInnings` into `recon.issues` with `severity: 'error'` so callers inspecting `recon.issues` catch them immediately. *(Recommended: Yes.)*
4. **Type placement:** Confirm whether additive CP-3B interfaces (`PlayerTeamStats`, `ExcludedCareerMatch`, result type) belong in `src/types/cricket.ts` or local to `src/engine/scoring.ts` (matching CP-3A's `ComputedInningsResult`).
5. **Sub-stage split:** Confirm splitting into **CP-3B-1** (reconstruction hardening) then **CP-3B-2** (career stats & diagnostics) vs a single CP-3B pass. *(Recommended: Split.)*
6. **Invalid-match exclusion rule:** Confirm excluding the **entire** match (including `matches: 0` increment for all participants) whenever **either** innings has `hasBlockingValidationErrors === true`. *(Recommended: Yes.)*
7. **GitHub remote baseline sync:** Because this workspace has no `.git` metadata, verify/push the accepted uncommitted CP-3A hardening state to GitHub `main` before authorizing CP-3B edits.

---

### Read-Only Confirmation
- **Files created:** `docs/audit/common-player-cp3b-readiness-audit.md` only.
- **Files modified / deleted / reformatted:** None.
- **Git / DB / schema / build / deployment actions:** None.
- **CP-3B implementation status:** **NOT started.**
