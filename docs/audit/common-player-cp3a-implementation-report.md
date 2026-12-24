# Common Player — CP-3A Core Scoring Engine Integration Implementation Report

**Implementation Timestamp:** `2026-12-24 09:56 IST` (`2026-12-24 04:26 UTC`)  
**Stage:** CP-3A — **Core Scoring Engine Integration (Complete — Uncommitted / Unpushed)**  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Authorized Starting Baseline SHA:** `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff`  
**Observed GitHub `main` / `HEAD` SHA:** `46297958db3e57e71e3e0ef37e611327e4fac7c9` *(parent `9dcc6e5a...`; added only `docs/audit/common-player-cp3-scoring-integration-readiness-audit.md`)*  
**Report Path:** `docs/audit/common-player-cp3a-implementation-report.md`

---

## 1. Starting Workspace / GitHub SHA & Parity Status

- Before making any edits, `git ls-remote` confirmed GitHub `main`/`HEAD` is at `46297958db3e57e71e3e0ef37e611327e4fac7c9` (`2026-12-24T04:19:42Z`, *"docs: add common player cp3 scoring integration readiness audit"*), whose sole parent is `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` and whose only changed file is `docs/audit/common-player-cp3-scoring-integration-readiness-audit.md` (blob `7d3049c9e2afe3949b2a4c209f6366ae05403c46`, exact local match).
- Every checked source and test file (`src/engine/scoring.ts`, `src/db/database.ts`, `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `src/utils/backup.ts`, `tests/common-player-cp1.test.ts`, `tests/backup.test.ts`, `tests/phase6.test.ts`) matched **both** `9dcc6e5a...` and `46297958...` byte-for-byte prior to editing.
- Workspace has no `.git` directory; no Git operations were executed.

---

## 2. Exact Files Changed & Created

**Modified (2 authorized files only):**
1. `src/engine/scoring.ts`
2. `src/db/database.ts` *(minimal `{ match }` pass-through in `refreshMatchSummary` only)*

**Created (2 authorized files only):**
3. `tests/common-player-cp3.test.ts`
4. `docs/audit/common-player-cp3a-implementation-report.md`

**Verified Untouched (identical Git blob SHA-1 before & after):**
- `src/types/cricket.ts`: `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617`
- `src/engine/commonPlayer.ts`: `540dced7183f69d6c98535dcdc968d7622c7430f`
- `src/utils/backup.ts`: `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4`
- `tests/common-player-cp1.test.ts`: `e568ed97a0a626262358640315a290be6cd2ac39`
- `tests/backup.test.ts`: `313516f6e7e50561896c421e6aca028974a789ae`
- `tests/phase6.test.ts`: `0df59952454c3859523de8c738ee508d743deb46`
- All UI components, `src/utils/scoringUi.ts`, `package.json`, `vite.config.ts`, and Dexie schema (remains **v2**).

---

## 3. Functions & Integration Points Changed

### `src/engine/scoring.ts`
- Imported pure helpers from `./commonPlayer` (`countBowledDeliveries`, `getBowlerLegalBallsForSide`, `getEligibleRosterForSideAtDeliveryCount`, `getMembershipStateAtDeliveryCount`, `isCommonPlayerEnabled`, `resolveDeliverySides`, `resolveFrozenMaxWickets`, `validateCommonPlayerDeliveryEligibility`). Remains strictly acyclic.
- Exported `CommonPlayerScoringIssueCode`, `CommonPlayerScoringIssue`, `ComputeInningsCommonPlayerOptions`, and `ComputedInningsResult` (`ComputedInnings` extended with optional `validationIssues` and `hasBlockingValidationErrors`) without modifying `src/types/cricket.ts`.
- Added internal helpers `resolveDeliverySidesSafely`, `validateStructuralExplicitSides`, and `collectPriorInningsDeliveries`.
- **`computeInnings`**: Added optional trailing `options?: ComputeInningsCommonPlayerOptions` parameter; wired explicit side-attribution validation, cross-innings bowled-delivery count continuity, `getMembershipStateAtDeliveryCount` replay, `resolveFrozenMaxWickets`, `getBowlerLegalBallsForSide` (explicitly pre-validated against malformed attribution), `validateCommonPlayerDeliveryEligibility`, forced mid-over replacement metadata checks, legacy non-CP quota warnings, and CP-replayed `availableBatters`.
- **`computeMatchResult`**: Switched `getMaxWickets(...)` to `resolveFrozenMaxWickets(match, 2, uniqueInn2PlayerCount)`.
- **`ReconstructInningsOptions`**: Added optional `match?: Match`.
- **`captureBaselineSnapshots`**: Added optional trailing `match?: Match`; switched `getMaxWickets(...)` to `resolveFrozenMaxWickets` when `match` is supplied.
- **`reconstructInningsDeliveries`**: Switched `getMaxWickets(...)` to `resolveFrozenMaxWickets` when `options.match` is supplied and passed `options.match` to `captureBaselineSnapshots` and its two internal `computeInnings` calls. **Did not** modify `hasStreamChange`, `changedDeliveryIds`, CP reconstruction issue families, or `bowlerLegalBalls` reconstruction semantics (strictly deferred to CP-3B).

### `src/db/database.ts`
- **`refreshMatchSummary`**: Passed `{ match }` as the optional 8th argument to both `computeInnings` calls (Innings 1 and Innings 2). Existing Dexie `'rw'` transaction behavior and **Dexie v2** schema remain completely unchanged.

---

## 4. Legacy Compatibility Preservation

- All existing positional parameters for `computeInnings`, `computeMatchResult`, `captureBaselineSnapshots`, and `reconstructInningsDeliveries` are preserved unchanged.
- Callers omitting `options.match` continue to run the exact legacy path (still failing closed with structured errors if malformed explicit `battingSideId`/`bowlingSideId` fields appear on a delivery).
- Legacy non-CP matches (`commonPlayerMode` absent or `'none'`) perform zero CP roster replay, never auto-promote overlapping team rosters, and omit `validationIssues`/`hasBlockingValidationErrors` keys entirely when no issues exist — preserving exact `deepEqual` compatibility.
- Legacy `maxOversPerBowler` exceedances emit `severity: 'warning'` (`bowler-quota-exceeded-warning`) with `hasBlockingValidationErrors: false`.
- Neither `match`, `match.inningsMeta`, nor `match.membershipHistory` is mutated during calculation.

---

## 5. Explicit Attribution & Membership-History Replay

- **Runtime-safe side resolution (`resolveDeliverySidesSafely`):** Guards against non-string values (`null`, numbers, objects) before delegating to CP-1 `resolveDeliverySides`, preventing unhandled `TypeError`s on `.trim()`.
- Both `battingSideId` and `bowlingSideId` genuinely `undefined` fall back cleanly to legacy innings side mapping.
- Partial, `null`, empty, whitespace-only, identical, or unknown explicit side IDs produce structured blocking errors (`severity: 'error'`, code `'partial-explicit-sides'` or `'invalid-explicit-sides'`) and are excluded from side-scoped quota counts.
- **Membership replay (`getMembershipStateAtDeliveryCount`):**
  - Initial `commonPlayerIds` apply from bowled-delivery count `0`.
  - Events with `effectiveAfterDeliveryCount = k` apply strictly after `k` bowled deliveries and before delivery `k + 1`, retaining array append order regardless of `recordedAt`.
  - Wides and no-balls increment `bowledCountSoFar`; non-delivery events (`retired-hurt`, `retired-out`, `timed-out`) do **not**.
  - Cross-innings continuity: `collectPriorInningsDeliveries` gathers prior innings deliveries from `options.priorDeliveries ?? options.allMatchDeliveries ?? rawEvents` (deduped by ID) and initializes `bowledCountSoFar = countBowledDeliveries(priorInningsEvents, isNonDeliveryMatchEvent)`.

---

## 6. Frozen Wickets & Per-Side Bowling Quota

- **Frozen maximum wickets:** All four `getMaxWickets` call sites (`computeInnings`, `computeMatchResult`, `captureBaselineSnapshots`, `reconstructInningsDeliveries`) now route through `resolveFrozenMaxWickets` when `Match` context is available, falling back cleanly to `computeMaxWicketsFromConfig` / `getMaxWickets` when `maxWicketsAtStart` is absent or invalid. Post-start membership changes cannot alter a valid frozen limit.
- **Per-side bowling quotas:**
  - In explicit CP mode, every prior delivery (including prior-innings deliveries) is validated via `resolveDeliverySidesSafely` before counting via `getBowlerLegalBallsForSide(match, priorValidatedForQuota, bowlerId, bowlingSideId, isLegalDelivery)`.
  - Uses existing `isLegalDelivery` (honoring `reballWides`, `reballNoBalls`, and excluding non-delivery events).
  - Unattributed legacy deliveries prior to CP introduction resolve via legacy innings mapping and contribute to the correct team's quota; Team A and Team B quotas remain strictly independent.
  - Exceeding quota in explicit CP mode emits a blocking `'error'` (`bowler-team-quota-exceeded`); malformed attribution emits a blocking `'error'` and never silently shrinks quota usage.
- **Unfinished-over & forced replacement validation:** Tracks `currentUnfinishedOverBowlerId` using both `overMap` presence (covering ball-1 wides/no-balls where `legalBalls === 0`) and post-ball over-ending state (covering ball-1 wickets with `wicket.nextBatterId`). Requires explicit scorer selection (`manualBowler: true`) and a valid forced `bowlerReplacementReason` (`sole-remaining-batter`, `injury`, `unable-to-continue`) when a committed unfinished-over bowler enters batting on a mid-over replacement.

---

## 7. Structured Error Behavior

- `computeInnings` never throws untyped exceptions for malformed explicit side attribution, membership-history errors, invalid `bowlerReplacementReason`, eligibility failures, or CP quota violations.
- Returns structured `validationIssues: CommonPlayerScoringIssue[]` (`severity: 'warning' | 'error'`, `code`, `message`, optional `deliveryId`, `sequence`, `playerId`, `sideId`) plus `hasBlockingValidationErrors: boolean` whenever one or more issues occur.
- `refreshMatchSummary` receives `ComputedInningsResult` without throwing unhandled UI exceptions.

---

## 8. TypeScript & Full Test Results

- **`npx tsc --noEmit`**: **PASS** (exit code `0`, 0 errors)
- **`npx tsx --test --test-reporter=spec tests/*.test.ts`**: **PASS**
  - **14 test files**, **61 suites**, **221 tests**, **221 pass**, **0 fail**, **0 cancelled**, **0 skipped**, **0 todo** (`4,615.94ms`)
  - Includes all **196 pre-existing tests** (CP-1, CP-2 Backup v4, Phase 6, Scoring, Reconstruction, etc.) **+ 25 new CP-3A tests** in `tests/common-player-cp3.test.ts` (6 suites, 25/25 pass).
  - *Initial test catch fixed during CP-3A:* Test #16 caught a genuine ball-1 edge case where `legalBalls % bpo === 0` (`0 % 6 === 0`) cleared `currentUnfinishedOverBowlerId` on a ball-1 wicket or ball-1 illegal delivery; fixed cleanly using `overMap` presence and post-ball over-ending logic, then re-verified 221/221 green.

---

## 9. Isolated Production Build Results & Warnings

- **`npx vite build --outDir /tmp/crease-cp3a-verify --emptyOutDir`**: **PASS**
  - `vite v8.4.4`, `1694 modules transformed`, built in **`1.00s`**
  - `PWA v2.0.0`, `mode: generateSW`, **15 precache entries (`977.22 KiB`)**
  - Temporary directory `/tmp/crease-cp3a-verify` removed cleanly afterward.
- **Pre-existing non-blocking warnings (separate from failures):**
  1. Vite config warning: `__dirname` at `vite.config.ts:101:40` (use `import.meta.dirname` for future native configLoader).
  2. Chunk size advisory: `index-Bh68NBpk.js` is `925.46 kB` (> 500 kB after minification).

---

## 10. Deviations from Prompt & Rationale

- **Starting SHA note:** GitHub `main` had advanced by one docs-only commit (`46297958...`) from `9dcc6e5a...` adding the CP-3 readiness audit report. Zero source/test/config files differed from `9dcc6e5a...`, so implementation proceeded safely.
- **Kept `src/types/cricket.ts` untouched:** Rather than expanding file scope beyond the 4 authorized files, `ComputedInningsResult`, `CommonPlayerScoringIssue`, and `ComputeInningsCommonPlayerOptions` are defined and exported directly from `src/engine/scoring.ts`.

---

## 11. Out-of-Scope Stages Confirmation

- **CP-3B** (reconstruction `hasStreamChange`/`changedDeliveryIds`, CP reconstruction issue families, downstream edited-delivery replay, team-wise career stats `PlayerTeamStats`, `add-side` match counting): **NOT started.**
- **CP-3C**: **NOT started.**
- **CP-4** (`maxWicketsAtStart` persistence at innings start, live delivery write-path attribution, live bowler/batter/fielder sheets, atomic Dexie membership-change transactions): **NOT started.**
- **CP-5** (`EditDeliveryModal`, `ScorecardView`, `"(CP)"` display formatting, team-wise stats UI): **NOT started.**

---

## 12. Git, Deployment & Database Confirmation

- **No Git commits, pushes, branches, resets, or checkouts were performed.**
- **No deployments or live user data modifications were performed.**
- **No Dexie migration or schema change** (remains **v2**).
- **No Backup schema change** (remains **v4**; `src/utils/backup.ts` untouched).
- **No dependency or package script changes.**

Stopped after CP-3A implementation, verification, and report creation for owner review.
