# Common Player CP-3A — Targeted Correctness Audit (Read-Only)

**Audit Date:** 2026-12-24 (session timestamp 2026-12-23T20:39-08:00 local)  
**Scope:** Strictly read-only correctness audit of CP-3A Core Scoring Engine Integration  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Verdict:** **CONDITIONAL — Fix 3 High-severity defects (Findings 1–3) and 1 crash guard (Finding 6) before final CP-3A acceptance; CP-3B should wait until those corrections and regression tests are in place.**

---

## 1. GitHub SHA & Workspace Parity Evidence

| Item | Value / Status | Evidence Basis |
| --- | --- | --- |
| Historical baseline cited in CP-3A implementation report | `46297958db3e57e71e3e0ef37e611327e4fac7c9` | Referenced in prompt and `docs/audit/common-player-cp3a-implementation-report.md` |
| GitHub `main` / `HEAD` observed earlier in this audit | `ae7c7fd37b2d2b3d63d7ca1bb63208f7ca429658` (`feat(scoring): integrate Common Player CP-3A into core scoring engine`, parent `46297958db3e57e71e3e0ef37e611327e4fac7c9`) | Recorded from the earlier read-only verification step in this audit turn |
| Local `.git` directory | Not present | Workspace environment has no `.git` metadata |
| Byte-for-byte parity for the 4 CP-3A files | **EXACT MATCH** against `ae7c7fd37b2d2b3d63d7ca1bb63208f7ca429658` | Git blob SHA-1 hashes verified locally via `node` crypto (Section 2 below) match the committed SHAs recorded earlier |
| Note on post-verification state | Only this audit report (`docs/audit/common-player-cp3a-targeted-correctness-audit.md`) is created | No source, test, config, DB, deployment, or Git changes made |

---

## 2. Exact Files Inspected & Hashes

Computed directly from the active workspace using Node `crypto` (both Git blob SHA-1 and SHA-256 prefix):

| File | Bytes | Git Blob SHA-1 | SHA-256 (prefix) |
| --- | ---: | --- | --- |
| `src/engine/scoring.ts` | 107,174 | `f136fbe9fed9f656686acfd18659ff5f2edbcd6e` | `288945cdbc552e4e...` |
| `src/db/database.ts` | 11,262 | `8b5b14d24cd150dd8bf3567a1c5e066a4ebed773` | `7c520d37506de1be...` |
| `src/engine/commonPlayer.ts` | 40,689 | `540dced7183f69d6c98535dcdc968d7622c7430f` | `77820557acb6cf72...` |
| `src/types/cricket.ts` | 14,236 | `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` | `2374373a10508155...` |
| `src/utils/backup.ts` | 63,642 | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | `b8aa413304aeab5c...` |
| `src/components/LiveScoringView.tsx` | 107,649 | `904a9eb6e4a5ec848df3c494893182c92d402aa0` | `46d865a81e04b744...` |
| `src/components/ScorecardView.tsx` | 25,656 | `385297c952cb727eb43a8e405ff518092703cdbc` | `53997f121e0c31c8...` |
| `src/components/EditDeliveryModal.tsx` | 37,031 | `7d41a72ee8a0f9761817d25f7886c16f8dd53d47` | `a7e83cb447045206...` |
| `tests/common-player-cp3.test.ts` | 40,879 | `87c957fec3208fbf21fed78014cc377d019ed434` | `8f6898ace686abb8...` |
| `tests/common-player-cp1.test.ts` | 54,399 | `e568ed97a0a626262358640315a290be6cd2ac39` | `c74745f9e1dc15dc...` |
| `tests/backup.test.ts` | 46,967 | `313516f6e7e50561896c421e6aca028974a789ae` | `0e2a290f3ee10af8...` |
| `tests/phase6.test.ts` | 9,275 | `0df59952454c3859523de8c738ee508d743deb46` | `8b73e83bb09d8f1f...` |
| `docs/audit/common-player-cp3a-implementation-report.md` | 12,696 | `d094d42631f48f96c72d8473a5d2c1cd41cf2535` | `d5bb6856679129c5...` |

### Independent Baseline Verification (Read-Only, Earlier in This Turn)
- `npx tsc --noEmit`: **PASS** (exit 0)
- `npx tsx --test --test-reporter=tap tests/*.test.ts`: **PASS** — 61 suites, 221 tests, 221 pass, 0 fail, 0 skipped
- Isolated `npx vite build --outDir /tmp/crease-cp3a-audit-verify --emptyOutDir` (temp dir removed): **PASS** (`vite v8.4.4`, 1,694 modules, PWA precache 15 entries / 977.22 KiB); pre-existing warnings only (`__dirname` in `vite.config.ts:101:40`, chunk > 500 kB)

---

## 3. Caller-by-Caller Integration Matrix (Audit A)

Verified via `grep` across all of `src/` plus direct file reads.

### `computeInnings` Call Sites
| Caller File & Line | Passes `{ match }`? | Passes `priorDeliveries` / `allMatchDeliveries`? | Checks `hasBlockingValidationErrors` / `validationIssues`? | Notes |
| --- | :---: | :---: | :---: | --- |
| `src/db/database.ts:177` (`refreshMatchSummary`, Inn 1) | **Yes** (`{ match }`) | N/A (Inn 1) | **No** | Persists `summary`, `status`, `result` unconditionally |
| `src/db/database.ts:202` (`refreshMatchSummary`, Inn 2) | **Yes** (`{ match }`) | Relies on `rawEvents = allDeliveries` | **No** | Persists `summary`, `status`, `result` unconditionally |
| `src/engine/scoring.ts:1968` (`computeAllPlayerCareerStats`, Inn 1) | **No** | N/A | **No** | Ignores `maxWicketsAtStart` & CP validation |
| `src/engine/scoring.ts:1981` (`computeAllPlayerCareerStats`, Inn 2) | **No** | Passes `matchDeliveries` (unused without `match`) | **No** | Ignores `maxWicketsAtStart` & CP validation |
| `src/engine/scoring.ts:2416` (`reconstructInningsDeliveries`, `oldComputed`) | Conditional (`options.match`) | **No** (`oldSorted` is filtered to `meta.inningsNumber`) | **No** | **Resets Inn 2 delivery count to `0`** (Finding 1) |
| `src/engine/scoring.ts:2912` (`reconstructInningsDeliveries`, `computed`) | Conditional (`options.match`) | **No** (`reconstructedEvents` is filtered to `meta.inningsNumber`) | **No** (`canAutoApply` ignores it) | **Resets Inn 2 delivery count to `0` & lies on `canAutoApply`** (Finding 1) |
| `src/components/LiveScoringView.tsx:98` (Inn 1) | **No** | N/A | **No** | UI phase not yet wired |
| `src/components/LiveScoringView.tsx:113` (Inn 2) | **No** | Passes `deliveries` (unused without `match`) | **No** | UI phase not yet wired |
| `src/components/LiveScoringView.tsx:1012` (edit save, Inn 1 total) | **No** | N/A | **No** | UI phase not yet wired |
| `src/components/LiveScoringView.tsx:1121` (delete, Inn 1 total) | **No** | N/A | **No** | UI phase not yet wired |
| `src/components/ScorecardView.tsx:50` (Inn 1) | **No** | N/A | **No** | UI phase not yet wired |
| `src/components/ScorecardView.tsx:65` (Inn 2) | **No** | Passes `deliveries` (unused without `match`) | **No** | UI phase not yet wired |

### Other CP-3A Functions
| Function | Call Site(s) | Passes `match`? | Checks Validation Flags? |
| --- | --- | :---: | :---: |
| `computeMatchResult` | `src/db/database.ts:227` | **Yes** (`match`) | **No** (accepts `inn1`/`inn2` without checking `hasBlockingValidationErrors`) |
| `captureBaselineSnapshots` | `src/engine/scoring.ts:2427` | Conditional (`options.match`) | N/A (voids unused `maxWickets`) |
| `reconstructInningsDeliveries` | `src/components/EditDeliveryModal.tsx:113` | **No** | Only checks `recon.issues` |
| `reconstructInningsDeliveries` | `src/components/LiveScoringView.tsx:432` | **No** | Only checks `recon.issues` |
| `reconstructInningsDeliveries` | `src/components/LiveScoringView.tsx:1023` | **No** | Only checks `recon.issues` |
| `reconstructInningsDeliveries` | `src/components/LiveScoringView.tsx:1132` | **No** | Only checks `recon.issues` |
| `refreshMatchSummary` | `MatchSetupView.tsx:330`, `LiveScoringView.tsx:383,482,514,555,590,672,868,909,1054,1177`, `database.ts:377`, `seed.ts:256` | Loads `match` from Dexie | Returns `Match` only; no validation surface |

**Grep confirmation:** Outside `src/engine/scoring.ts`, there are **zero** production references to `hasBlockingValidationErrors` or `validationIssues` anywhere in `src/`.

---

## 4. Findings by Severity

### `HIGH`

#### H1 (Audit B) — `reconstructInningsDeliveries` drops prior-innings deliveries on Innings 2 and ignores `computed.hasBlockingValidationErrors` in `canAutoApply`
- **Locations:** `src/engine/scoring.ts:2144–2156`, `:2409–2425`, `:2912–2921`, `:2939`
- **Details:**
  1. `oldSorted` (`:2409–2411`) and `candidateSorted` (`:2412–2414`) are filtered to `e.inningsNumber === meta.inningsNumber`.
  2. Both internal `computeInnings` calls (`:2416–2425` and `:2912–2921`) pass `{ match: options.match }` **without** `priorDeliveries` or `allMatchDeliveries`.
  3. `ReconstructInningsOptions` (`:2144–2156`) provides no `priorDeliveries` / `allMatchDeliveries` field.
  4. Therefore, for **every** Innings 2 reconstruction call — even when the caller supplies the complete cross-innings delivery stream — `collectPriorInningsDeliveries` (`:168–184`) sees only Innings 2 events and resets `inningsStartDeliveryCount` to `0` instead of Innings 1's bowled-delivery count. This breaks membership replay and cross-innings per-side bowler quota tracking.
  5. Additionally, `canAutoApply` (`:2939`) is computed strictly from `issues` (`!issues.some(i => i.severity === 'error' || i.severity === 'confirm')`), ignoring `computed.hasBlockingValidationErrors`.
- **Concrete Failure Path (Verified In-Memory):** See `PROBE1_RECON_INN2` in Section 6.

#### H2 (Audit D) — Over-ending ball fallthrough falsely sets `currentUnfinishedOverBowlerId`
- **Location:** `src/engine/scoring.ts:1119–1131`
- **Details:**
  ```ts
  const isOverEndingOnThisBall =
    !isRetirementOnly && isLegalDelivery(event, config) && (legalBalls + 1) % bpo === 0;
  const currentOverInProgress = overMap.has(Math.floor(legalBalls / bpo) + 1);
  const currentUnfinishedOverBowlerId = forcedReplacementCommitted
    ? null
    : !isRetirementOnly &&
        pendingIncomingBatterId &&
        !isOverEndingOnThisBall &&
        effCandidateBowler
      ? effCandidateBowler
      : !wasAwaitingNewBowler && currentOverInProgress && enteringBowlerId
        ? enteringBowlerId
        : null;
  ```
  When a wicket falls on the **final legal ball of an over** (`isOverEndingOnThisBall === true`) with a `pendingIncomingBatterId`, the second branch evaluates `false` and **falls through** into the third branch (`!wasAwaitingNewBowler && currentOverInProgress && enteringBowlerId`), returning `enteringBowlerId` even though the over is completing on that exact ball.
- **Concrete Failure Paths (Verified In-Memory):** See `PROBE2_OVER_END_PENDING_BOWLER` (`bowler-committed-to-unfinished-over`) and `PROBE17_OVER_END_SOLE_REMAINING_FALSE_POS` (`sole-remaining-batter-requires-bowler-replacement`) in Section 6.
- **Ownership Clarification:** On the same delivery, `simultaneous-bat-and-bowl` is emitted by CP-1's `validateCommonPlayerDeliveryEligibility` (`src/engine/commonPlayer.ts:851–857`) whenever `pendingIncomingBatterId === bowlerId`. The false `bowler-committed-to-unfinished-over` / `sole-remaining-batter-requires-bowler-replacement` error is specifically caused by the CP-3A fallthrough in `src/engine/scoring.ts:1122–1131`.

#### H3 (Audit A & E) — `computeAllPlayerCareerStats` omits `{ match }` context at both `computeInnings` call sites
- **Location:** `src/engine/scoring.ts:1968–1976`, `:1981–1989`
- **Details:** Both calls pass `(innMeta, matchDeliveries, battingSide, match.config, playerNameMap, target, externalPenaltyRuns)` with **no 8th argument `{ match }`**. Inside `src/engine/scoring.ts` itself, career statistics silently bypass `resolveFrozenMaxWickets` (falling back to live roster size), explicit delivery-side attribution validation against `match.sideA`/`match.sideB`, and CP eligibility/quota checks.
- **Concrete Failure Path (Verified In-Memory):** See `PROBE8_CAREER_STATS_MAX_WICKETS` in Section 6.

---

### `MEDIUM`

#### M1 (Audit A) — `refreshMatchSummary` ignores `hasBlockingValidationErrors` / `validationIssues`
- **Location:** `src/db/database.ts:177–264`
- **Details:** `refreshMatchSummary` is the only production DB caller passing `{ match }` to `computeInnings`, yet it never inspects `inn1.hasBlockingValidationErrors`, `inn1.validationIssues`, `inn2.hasBlockingValidationErrors`, or `inn2.validationIssues`. It unconditionally computes `status`, `result`, and `summary` and writes them back to Dexie (`db.matches.put(updated)` at `:263`).

#### M2 (Audit C) — `computeInnings` continues accumulating runs, wickets, and legal balls on deliveries with blocking validation errors
- **Location:** `src/engine/scoring.ts:968–987`, `:1270+`
- **Details:** When `resolveDeliverySidesSafely` or `validateStructuralExplicitSides` fails (e.g., partial/null/invalid explicit side IDs), CP-3A records a blocking `'error'` issue and skips CP eligibility/quota checks, **but still executes the downstream scoring loop** for that delivery. Because no production caller checks `hasBlockingValidationErrors` (M1), malformed deliveries still alter `totalRuns`, `legalBalls`, `wickets`, and persisted summaries.
- **Concrete Failure Path (Verified In-Memory):** See `PROBE10_PARTIAL_SCORES` in Section 6.

#### M3 (Audit C) — Non-array `match.membershipHistory` throws an unhandled `TypeError`
- **Locations:** `src/engine/scoring.ts:1009`; `src/engine/commonPlayer.ts:325–335`, `:256–257`
- **Details:** Unlike `resolveDeliverySidesSafely` (which guards against non-string side IDs), `computeInnings` delegates `match.membershipHistory` directly to `getMembershipStateAtDeliveryCount` → `sortMembershipEvents`, which calls `events.map(...)` without an `Array.isArray(history)` guard. A corrupt non-array `membershipHistory` throws instead of failing closed with a structured validation issue.
- **Concrete Failure Path (Verified In-Memory):** See `PROBE12_THREW` in Section 6.

#### M4 (Audit A & E) — All UI callers omit `{ match }` context
- **Locations:**
  - `src/components/LiveScoringView.tsx:98, :113, :432, :1012, :1023, :1121, :1132`
  - `src/components/ScorecardView.tsx:50, :65`
  - `src/components/EditDeliveryModal.tsx:113`
- **Details:** None of the UI views or edit/delete modal paths supply `{ match }` yet. As a result, live scoring UI, scorecard rendering, and edit/delete reconstruction do not enforce `maxWicketsAtStart` or CP-3A validation rules. Expected if UI integration is deferred to CP-3B/CP-4, but must be tracked explicitly.

---

### `LOW`

#### L1 (Audit C) — CP-1 membership validation issue codes are collapsed to `'membership-history-error'`
- **Location:** `src/engine/scoring.ts:1010–1023`
- **Details:** Every `mIssue` from `getMembershipStateAtDeliveryCount` has its specific `code` replaced with the generic `'membership-history-error'` and is attached to whichever `event.id`/`event.sequence` first encountered it. Message text is preserved, so humans can still diagnose it, but programmatic consumers lose the CP-1 code. (See `PROBE5_MALFORMED_SIDE_AND_HISTORY`.)

#### L2 (Audit C) — Malformed `commonPlayerMode`, non-array `commonPlayerIds`, and duplicate `commonPlayerIds` fail open silently
- **Locations:** `src/engine/scoring.ts:823`; `src/engine/commonPlayer.ts:243–245`, `:321`
- **Details:** `isCommonPlayerEnabled` returns `match.commonPlayerMode === 'explicit'`, so an invalid mode string (e.g., `'invalid'`) silently downgrades to legacy `'none'` without emitting an issue (`PROBE4_INVALID_MODE`). Non-array or duplicate `commonPlayerIds` also emit zero issues (`PROBE11_NONARRAY_CPIDS`, `PROBE14_DUP_CPIDS`). Note: CP-2 backup validation rejects these on import, so this affects unvalidated/corrupt in-memory or IndexedDB records.

#### L3 (Audit D) — `forcedReplacementCommitted` suppresses unfinished-over diagnostics when replacement bowler names themselves as `nextBatterId`
- **Location:** `src/engine/scoring.ts:1113–1123`
- **Details:** If `b2` replaces `b1` mid-over with a valid forced reason and simultaneously names `b2` as `wicket.nextBatterId`, `currentUnfinishedOverBowlerId` is forced to `null`. The delivery is still **blocked** by `simultaneous-bat-and-bowl` (`PROBE7_FORCED_REPLACEMENT_SELF_NEXT`), so this is diagnostic-only rather than a bypass.

#### L4 (Audit D) — Cascading duplicate error codes when an invalid or non-forced reason is supplied on a forced bowler switch
- **Location:** `src/engine/scoring.ts:1068–1084`
- **Details:** Passing `bowlerReplacementReason: 'bogus'` or `'common-player-switch'` when `enteringBowler` enters batting produces cascading errors (`invalid-bowler-replacement-reason` + `missing-replacement-reason` + `bowler-committed-to-unfinished-over`). Fails closed properly (`PROBE15_INVALID_REASON`, `PROBE16_NONFORCED_REASON_FOR_FORCED_SWITCH`).

#### L5 (Audit D) — Legacy warning-only quota map covers current innings only
- **Location:** `src/engine/scoring.ts:1241–1269`
- **Details:** `legacyBowlerLegalBallsBySide` does not seed from `priorInningsEvents`. Safe in normal two-innings matches where teams swap bowling sides between innings; noted for parity completeness.

#### L6 (Audit F) — `tests/common-player-cp3.test.ts` test #25 asserts `refreshMatchSummary` via source regex only
- **Location:** `tests/common-player-cp3.test.ts:1073–1122`
- **Details:** Uses `fs.readFileSync('src/db/database.ts')` to count `{ match }` matches and check `this.version(2)` instead of executing `refreshMatchSummary` at runtime.

---

### `PASS` (Verified Sound)

- **Legacy compatibility (Audit A):** Calling `computeInnings` without `{ match }` omits `validationIssues` and `hasBlockingValidationErrors` keys completely (`tests/common-player-cp3.test.ts:124–165`). Overlapping legacy rosters are never auto-promoted to Common Players.
- **Explicit delivery-side attribution (Audit C):** `undefined`/`undefined` uses legacy innings mapping; partial, `null`, empty, whitespace, non-string, identical, and unknown side IDs fail closed with structured errors both with and without `{ match }` (`src/engine/scoring.ts:92–166`).
- **Cross-innings bowled-delivery count in direct `computeInnings` (Audit B):** `collectPriorInningsDeliveries` (`:168–184`) obeys `options.priorDeliveries ?? options.allMatchDeliveries ?? rawEvents`, deduplicates by `id`, sorts deterministically, counts wides and no-balls, and excludes `retired-hurt`, `retired-out`, and `timed-out`.
- **Append-order membership replay (Audit B):** `sortMembershipEvents` (`src/engine/commonPlayer.ts:253–265`) sorts by `effectiveAfterDeliveryCount` ascending then original array index ascending; `recordedAt` is never used.
- **Independent per-side bowling quotas & legality (Audit D):** `getBowlerLegalBallsForSide` counts legal deliveries (respecting `reballWides`/`reballNoBalls`) across validated prior and current-innings deliveries, keeping each side's quota independent, counting unattributed legacy deliveries toward the innings bowling side, and preserving warning-only legacy parity vs blocking errors in explicit CP mode.
- **Non-delivery match events (Audit D):** `retired-hurt`, `retired-out`, and `timed-out` validate batters and pending incoming batters against eligible rosters and unfinished-over commitments without imposing active-bowler or quota checks (`src/engine/scoring.ts:1178–1238`, verified by `PROBE9_NONDEL_PENDING_COMMITTED_BOWLER`).
- **Frozen maximum wickets (Audit E):** All 4 sites (`computeInnings:915`, `computeMatchResult:1861`, `captureBaselineSnapshots:2195`, `reconstructInningsDeliveries:2398`) invoke `resolveFrozenMaxWickets(match, inningsNumber, uniqueCount)` whenever `match` is provided, and fall back cleanly to `getMaxWickets` when absent or invalid without mutating `inningsMeta`.
- **Dexie schema stability:** Remains at version 2 (`src/db/database.ts`).

---

## 5. Source Reference Index

| Finding | File | Function / Block | Line(s) |
| --- | --- | --- | --- |
| H1 | `src/engine/scoring.ts` | `ReconstructInningsOptions`, `reconstructInningsDeliveries` | `2144–2156`, `2409–2425`, `2912–2921`, `2939` |
| H2 | `src/engine/scoring.ts` | `computeInnings` (`currentUnfinishedOverBowlerId`) | `1119–1131` |
| H3 | `src/engine/scoring.ts` | `computeAllPlayerCareerStats` | `1968–1976`, `1981–1989` |
| M1 | `src/db/database.ts` | `refreshMatchSummary` | `177–264` |
| M2 | `src/engine/scoring.ts` | `computeInnings` (side validation → scoring accumulation) | `968–987`, `1270+` |
| M3 | `src/engine/scoring.ts` / `src/engine/commonPlayer.ts` | `getMembershipStateAtDeliveryCount` / `sortMembershipEvents` | `1009` / `256–257`, `325–335` |
| M4 | `LiveScoringView.tsx`, `ScorecardView.tsx`, `EditDeliveryModal.tsx` | UI callers | `98,113,432,1012,1023,1121,1132` / `50,65` / `113` |
| L1 | `src/engine/scoring.ts` | `computeInnings` (membership issue mapping) | `1010–1023` |
| L2 | `src/engine/scoring.ts` / `src/engine/commonPlayer.ts` | `isCommonPlayerEnabled`, `getMembershipStateAtDeliveryCount` | `823` / `243–245`, `321` |
| L3 | `src/engine/scoring.ts` | `computeInnings` (`forcedReplacementCommitted`) | `1113–1123` |
| L4 | `src/engine/scoring.ts` | `computeInnings` (`missing-replacement-reason`) | `1068–1084` |
| L5 | `src/engine/scoring.ts` | `computeInnings` (`legacyBowlerLegalBallsBySide`) | `1241–1269` |
| L6 | `tests/common-player-cp3.test.ts` | test #25 | `1073–1122` |

---

## 6. Concrete Failure Paths (Verified In-Memory via `npx tsx -e`)

No files were created or modified to run these probes.

```text
PROBE1_RECON_INN2 (H1):
  Setup: Innings 1 has 2 bowled deliveries; membership event adds 'x2' to Side B at effectiveAfterDeliveryCount=2.
         Innings 2 delivery d3 has strikerId='x2'. Full allBalls passed to both functions.
  computeInnings(meta2, allBalls, ..., { match })          -> valid (no blocking errors)
  reconstructInningsDeliveries(meta2, allBalls, allBalls, ..., { match }):
    {"reconComputedHasBlocking":true,"reconComputedIssues":[{"code":"batter-not-eligible-on-side","playerId":"x2","message":"Striker \"x2\" is not eligible for batting side \"B\"."}],"reconCanAutoApply":true}

PROBE2_OVER_END_PENDING_BOWLER (H2):
  Setup: ballsPerOver=2; ball 2 of over 1 is a wicket by dual-member 'b1' with nextBatterId='b1'.
  Result: {"hasBlocking":true,"issues":[
    {"code":"simultaneous-bat-and-bowl","playerId":"b1",...},
    {"code":"bowler-committed-to-unfinished-over","playerId":"b1","message":"Player \"b1\" is committed to an unfinished over and cannot enter batting until an explicit replacement bowler is selected."}
  ]}

PROBE17_OVER_END_SOLE_REMAINING_FALSE_POS (H2):
  Setup: Same over-ending ball 2 with 'b1' as sole remaining eligible batter.
  Result: {"hasBlocking":true,"codes":["simultaneous-bat-and-bowl","sole-remaining-batter-requires-bowler-replacement"]}

PROBE8_CAREER_STATS_MAX_WICKETS (H3):
  Setup: maxWicketsAtStart=1 with 1 wicket recorded (live roster length=4).
  Result: {"withMatchIsComplete":true,"withoutMatchIsComplete":false}

PROBE10_PARTIAL_SCORES (M2):
  Setup: Delivery with batRuns=4 and partial explicit side (battingSideId='A', bowlingSideId undefined).
  Result: {"totalRuns":4,"legalBalls":1,"hasBlocking":true,"codes":["partial-explicit-sides"]}

PROBE12_THREW (M3):
  Setup: match.membershipHistory = 'not-an-array'.
  Result: TypeError: events.map is not a function

PROBE5_MALFORMED_SIDE_AND_HISTORY (L1):
  Setup: membership event h1 has effectiveAfterDeliveryCount=-3.
  Result: {"totalRuns":4,"legalBalls":1,"hasBlocking":true,"issues":[{"code":"membership-history-error","severity":"error","deliveryId":"d1","message":"Event \"h1\" has invalid effectiveAfterDeliveryCount: -3."}]}

PROBE4_INVALID_MODE (L2):   {}  (commonPlayerMode='invalid' silently treated as legacy)
PROBE11_NONARRAY_CPIDS (L2): {} (commonPlayerIds='not-an-array' silently produces no issues)
PROBE14_DUP_CPIDS (L2):      {} (commonPlayerIds=['a1','a1'] silently produces no issues)

PROBE7_FORCED_REPLACEMENT_SELF_NEXT (L3):
  {"hasBlocking":true,"issues":[{"code":"simultaneous-bat-and-bowl","playerId":"b2"}]}

PROBE15_INVALID_REASON (L4):
  {"hasBlocking":true,"codes":["invalid-bowler-replacement-reason","missing-replacement-reason","bowler-committed-to-unfinished-over"]}

PROBE16_NONFORCED_REASON_FOR_FORCED_SWITCH (L4):
  {"hasBlocking":true,"codes":["missing-replacement-reason","bowler-committed-to-unfinished-over"]}

PROBE3_BALL1_WIDE_PENDING_BOWLER (PASS):
  {"hasBlocking":true,"issues":[{"code":"simultaneous-bat-and-bowl","playerId":"b1"},{"code":"bowler-committed-to-unfinished-over","playerId":"b1"}]}

PROBE6_EMPTY_BOWLER (PASS):
  {"hasBlocking":true,"issues":[{"code":"bowler-not-eligible-on-side","message":"Bowler \"\" is not eligible for bowling side \"B\"."}]}

PROBE9_NONDEL_PENDING_COMMITTED_BOWLER (PASS):
  {"hasBlocking":true,"issues":[{"code":"bowler-committed-to-unfinished-over","playerId":"b1"}]}

PROBE13_NONSTRING_BOWLER (PASS):
  {"hasBlocking":true,"codes":["bowler-not-eligible-on-side","replacement-requires-explicit-selection"]}
```

---

## 7. Test Coverage Gaps (Audit F)

Reviewed all 25 tests in `tests/common-player-cp3.test.ts` (all pass):
1. **No test for Innings 2 `reconstructInningsDeliveries` with cross-innings membership events** (would have caught H1 immediately).
2. **No test asserting `recon.canAutoApply === false` when `recon.computed.hasBlockingValidationErrors === true`** (would have caught H1 part 2).
3. **No test for wicket on the final legal ball of an over (`isOverEndingOnThisBall === true`) with `pendingIncomingBatterId === bowlerId`** (would have caught H2).
4. **No test calling `computeAllPlayerCareerStats` on a match with `maxWicketsAtStart` differing from live roster size** (would have caught H3).
5. **No runtime test for `refreshMatchSummary`** — test #25 inspects source text via regex only (L6).
6. **No test for malformed non-array `match.membershipHistory`, malformed `commonPlayerMode`, or malformed/duplicate `commonPlayerIds`** (M3, L2).
7. **No test for non-delivery events (`retired-hurt` / `retired-out` / `timed-out`) naming a currently committed unfinished-over bowler as `nextBatterId`** (confirmed sound via `PROBE9`, not locked in by tests).
8. **No test verifying whether `totalRuns`/`legalBalls`/`wickets` should or should not advance on a delivery with blocking side-attribution errors** (M2).

---

## 8. Corrections Required Before CP-3A Acceptance

**No — CP-3A should NOT be accepted as-is.** Complete a narrow surgical hardening pass addressing:
1. **H1:** Add `priorDeliveries?: readonly DeliveryEvent[]` / `allMatchDeliveries?: readonly DeliveryEvent[]` to `ReconstructInningsOptions`, preserve/derive prior-innings deliveries before filtering `oldSorted`/`candidateSorted` in `reconstructInningsDeliveries`, forward them to both internal `computeInnings` calls (`:2416`, `:2912`), and factor `Boolean(computed.hasBlockingValidationErrors)` into `canAutoApply` (`:2939`).
2. **H2:** Fix the `currentUnfinishedOverBowlerId` ternary at `src/engine/scoring.ts:1119–1131` so `isOverEndingOnThisBall === true` yields `null` instead of falling through to `enteringBowlerId`.
3. **H3:** Pass `{ match }` to both `computeInnings` calls inside `computeAllPlayerCareerStats` (`src/engine/scoring.ts:1968`, `:1981`).
4. **M3 (recommended in the same pass):** Guard `Array.isArray(match.membershipHistory)` before calling `sortMembershipEvents` so corrupt non-array history fails closed with a structured validation error instead of throwing.
5. Add targeted regression tests in `tests/common-player-cp3.test.ts` covering H1, H2, H3, and M3 (plus optionally confirm intended policy for M1/M2).

*Note:* Findings **M1** (`refreshMatchSummary` ignoring validation error flags) and **M4** (UI callers omitting `{ match }`) should be explicitly assigned to **CP-3B / CP-4** by owner decision if not included in the CP-3A hardening pass.

---

## 9. Can CP-3B Safely Begin?

**Not yet.** Begin CP-3B **only after H1, H2, H3 (and ideally M3)** are fixed and covered by passing regression tests. Starting CP-3B on top of broken Innings 2 `reconstructInningsDeliveries` cross-innings replay (H1), misleading `canAutoApply: true` on blocking errors (H1), false over-ending unfinished-over errors (H2), and uncontextualized career stats (H3) would propagate scoring defects into the CP-3B integration layer.

---

## 10. Read-Only Confirmation

- No source files (`src/**`), test files (`tests/**`), configuration files, or pre-existing documentation files were modified, deleted, reformatted, or rewritten.
- No database migrations, live data changes, deployments, commits, pushes, or Git history operations were performed.
- All in-memory probes were executed via `npx tsx -e` without creating repository files.
- The isolated Vite verification build wrote exclusively to `/tmp/crease-cp3a-audit-verify`, which was deleted immediately after verification.
- The **only** file created by this audit is `docs/audit/common-player-cp3a-targeted-correctness-audit.md`.
