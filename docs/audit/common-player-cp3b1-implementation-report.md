# Common Player — CP-3B-1 Reconstruction Correctness Implementation Report

- **Stage:** CP-3B-1 (Reconstruction Correctness Only)
- **Status:** Implemented & Validated — **Pending Owner Review (NOT Declared Accepted/Closed)**
- **CP-3B-2 Status:** **NOT Started** (career statistics, `PlayerTeamStats`, and excluded-match diagnostics untouched)
- **Deployment / Migration / Git Commit / Push:** **NOT Performed**

---

## 1. Baseline Repository & Main SHA

- **Repository:** `https://github.com/palaniarul/Crease---Scorecard-`
- **Referenced Baseline SHA (prompt):** `e8076c704af13072bea107511b0a0f5c35ff4170`
- **Verified Remote GitHub `main` HEAD Before Editing:** `9470ae148933721a63685bcbcab935339ab81728`
  - Direct child of `e8076c704af13072bea107511b0a0f5c35ff4170`.
  - Sole diff vs `e8076c704af13072bea107511b0a0f5c35ff4170`: `A docs/audit/common-player-cp3a-github-preservation-report.md` (`df207214c6626ab9ba8b79c67cd971fc16812246`, exact match with local workspace).
- **Local `.git` metadata:** Not present in container shell; remote parity verified read-only via `git ls-remote` and shallow clone check prior to editing.
- **Pre-edit CP-3A Baseline Blob SHA-1 Hashes Verified:**
  - `src/engine/scoring.ts`: `9348255cad2d3cf494257c2aa561b64a5db277b5` (112,094 bytes) — **EXACT MATCH**
  - `src/db/database.ts`: `a8373119135462bc08b5957a036cafc98da03c49` (11,524 bytes) — **EXACT MATCH**
  - `tests/common-player-cp3.test.ts`: `6f3d999c659f70c7c4913ef1d4ee90dc6998974c` (68,593 bytes) — **EXACT MATCH**

---

## 2. Exact Files Modified / Created

Authorized scope only:
1. **Modified:** `src/engine/scoring.ts`
2. **Created:** `tests/common-player-cp3b.test.ts`
3. **Created:** `docs/audit/common-player-cp3b1-implementation-report.md` (this report)

No other files were modified, created, deleted, or reformatted.

---

## 3. Summary of Implementation Changes (`src/engine/scoring.ts`)

1. **Reconstruction Change Detection (`hasStreamChange` & `changedDeliveryIds`):**
   - Extended `hasStreamChange` to compare `matchId`, `battingSideId`, `bowlingSideId`, `bowlerReplacementReason`, `manualBowler`, `manualIncomingBatterId`, and `manualIncomingBatterEnd` in addition to all existing scoring, wicket, swap, and player fields.
   - Extended `changedDeliveryIds` to also detect reconstruction mutations to `battingSideId`, `bowlingSideId`, and `bowlerReplacementReason` while keeping its existing contract (comparing reconstructed `nextEv` vs candidate `ev`, preserving existing `phase4cd-reconstruction.test.ts` assertions).
2. **CP-Specific Reconstruction Issue Codes & Severity Behavior:**
   - Extended `ReconstructionIssueCode` (preserving all 12 existing codes unchanged) with:
     - `Exclude<CommonPlayerScoringIssueCode, 'bowler-quota-exceeded-warning'>` (`invalid-explicit-sides`, `partial-explicit-sides`, `membership-history-error`, `missing-replacement-reason`, `invalid-bowler-replacement-reason`, `batter-not-eligible-on-side`, `pending-batter-not-eligible-on-side`, `duplicate-crease-batter`, `bowler-not-eligible-on-side`, `fielder-not-eligible-on-side`, `simultaneous-bat-and-bowl`, `simultaneous-bat-and-field`, `bowler-committed-to-unfinished-over`, `sole-remaining-batter-requires-bowler-replacement`, `bowler-bowled-previous-over`, `bowler-team-quota-exceeded`, `replacement-requires-explicit-selection`), and
     - `'invalid-baseline-snapshot'`.
   - Every blocking CP, side-attribution, membership, replacement, quota, or corrupt-baseline error is emitted directly in `recon.issues` with `severity: 'error'` and deterministic deduplication (`pushUniqueReconIssue`).
   - Added deterministic post-`computeInnings` mirroring of `computed.validationIssues` (excluding `'bowler-quota-exceeded-warning'`, which stays mapped to legacy `'bowler-max-overs-exceeded'` `'warning'` in non-CP mode) so no blocking CP issue is ever trapped solely in `recon.computed.validationIssues` and no issue is duplicated.
   - Preserved the CP-3A `canAutoApply` gate intact (`!issues.some(i => i.severity === 'error' || i.severity === 'confirm') && !computed.hasBlockingValidationErrors`).
3. **Per-Delivery CP Validation & Cascade Prevention (`validateCommonPlayerDeliveryForReplay`):**
   - Runs inside the reconstruction replay loop for every delivery (both edited and untouched streams).
   - Tracks `bowledCountSoFar` across all bowled delivery events (including wides and no-balls, excluding non-delivery match events such as `retired-hurt`, `retired-out`, and `timed-out`), seeded from `priorInningsDeliveries` for Innings 2.
   - Fails closed on partial, empty, whitespace, null, non-string, identical, or unknown explicit side attribution (never falls back to legacy innings mapping when explicit fields are malformed; preserves legacy fallback only when both fields are genuinely `undefined`).
   - Runs structural side validation (`validateStructuralExplicitSides`) even when `options.match` is omitted.
   - Replays `getMembershipStateAtDeliveryCount(match, deliveryCountBefore)` and validates active batters, pending incoming batters, bowlers, fielders, simultaneous roles, unfinished-over commitments, and forced replacement rules immediately before each delivery.
   - Rejects invalid replacement bowlers and ineligible batters **before** propagating them into subsequent deliveries (retaining `enteringBowlerId` / `enteringStrikerId` / `enteringNonStrikerId` for downstream replay while keeping the edited delivery intact for `computeInnings` diagnostics).
   - Validates non-delivery events (retired-hurt / retired-out / timed-out) for batter eligibility and unfinished-over pending-batter conflicts without imposing active-bowler quota checks or incrementing `bowledCountSoFar`.
   - Note: `computeInnings` itself was **not** modified.
4. **Per-Side Bowling Quota & Continuity:**
   - Explicit CP mode (`cpEnabled === true`): uses `getBowlerLegalBallsForSide` over `[...validatedPriorDeliveries, ...validatedCurrentInningsDeliveries]` (only valid-attribution deliveries are appended; only legal deliveries per `isLegalDelivery` count toward quota, so wides/no-balls do not consume legal-ball quota). Quota violations emit blocking `'bowler-team-quota-exceeded'` (`severity: 'error'`) and do **not** also emit legacy warning `'bowler-max-overs-exceeded'`.
   - Prior-innings deliveries with invalid side attribution emit blocking errors in `recon.issues` and are excluded from quota seeding.
   - Legacy / non-CP mode (`cpEnabled === false`): retains existing warning-only `'bowler-max-overs-exceeded'` (`severity: 'warning'`, emitted only on `hasStreamChange`), keyed by `${bowlingSideId}:${bowlerId}` when `Match` side resolution is valid (or `bowlerId` without `Match`). No CP mode inference from overlapping player IDs.
5. **Replacement Reason Handling:**
   - Rejects any non-string or unknown `bowlerReplacementReason` (including `null`, empty string, whitespace, or unsupported labels) with `'invalid-bowler-replacement-reason'` (`severity: 'error'`). Never normalizes or invents reason values.
   - Enforces required forced-replacement reasons (`'sole-remaining-batter'`, `'injury'`, `'unable-to-continue'`) when a mid-over replacement releases an unfinished-over bowler entering batting (`'missing-replacement-reason'`, `severity: 'error'`).
   - Preserves outgoing bowler's completed legal deliveries and does not restart the over on forced mid-over replacement.
6. **Defensive Corrupt-Input Handling:**
   - Added `isValidMatchForReplay` and `sanitizeDeliveryArrayForReplay` to guard malformed `options.match` (`sideA`, `sideB`, `config`), `battingSide.playerIds`, `oldRawEvents`, `candidateRawEvents`, and `priorDeliveries` without throwing uncaught exceptions.
   - Guards malformed `match.membershipHistory` via existing `validateMembershipHistoryShape` before calling `getMembershipStateAtDeliveryCount`, emitting `'membership-history-error'` (`severity: 'error'`) directly in `recon.issues`.
   - Never mutates source match records or input delivery arrays.
   - Fixed a TypeScript inference error (`TS7022`) by explicitly typing `const wasAwaitingNewBowler: boolean = awaitingNewBowler;`.

---

## 4. Tests Added (`tests/common-player-cp3b.test.ts`)

18 focused tests across 3 suites covering all 16 required scenarios plus 2 extra edge-case tests:
1. Changing only `battingSideId` triggers reconstruction.
2. Changing only `bowlingSideId` triggers reconstruction.
3. Changing only `bowlerReplacementReason` triggers reconstruction.
4. Changing only `manualBowler` triggers downstream reconstruction.
5. Changing only `manualIncomingBatterId` triggers reconstruction.
6. Changing only `manualIncomingBatterEnd` triggers reconstruction.
7. Changing `matchId` triggers stream-change detection.
8. Invalid / partial / empty / whitespace / null / unknown explicit side attribution appears once in `recon.issues` as `severity: 'error'` (both with and without `Match` context).
9. Invalid membership transition detected during replay and blocks reconstruction.
10. Batter/bowler eligibility evaluated against membership state immediately before each bowled delivery (wides/no-balls increment bowled count; retired-hurt does not).
11. Invalid/ineligible replacement bowler rejected before propagating onto next delivery.
12. Missing forced replacement reason rejected when unfinished-over bowler enters batting (`10b`).
13. Bowling quota tracked independently per bowling side in explicit CP mode (no duplicate legacy warning).
14. Prior-innings deliveries seed per-side quota and membership delivery count; invalid prior delivery surfaces in `recon.issues`.
15. Wides and no-balls do not consume legal-ball quota.
16. Mid-over forced replacement preserves completed deliveries and finishes the over at `1.0` without restarting.
17. Malformed `membershipHistory`, non-array/corrupt event arrays, malformed `battingSide.playerIds`, and malformed `match.sideA` emit controlled blocking issues without throwing.
18. Legacy non-CP reconstruction parity (overlapping player ID does not infer CP mode; `bowler-max-overs-exceeded` remains `severity: 'warning'` and `canAutoApply === true`).

---

## 5. Exact Executed Validation Results

All checks below were **actually executed**:

| Check | Command / Tool | Result | Exact Totals |
| :--- | :--- | :--- | :--- |
| CP-3B-1 targeted suite | `npx tsx --test tests/common-player-cp3b.test.ts` | **PASS** | 18/18 tests passed (3 suites, 0 failed) |
| CP-1 + CP-3A suites | `npx tsx --test tests/common-player-cp1.test.ts tests/common-player-cp3.test.ts` | **1 FAIL (Known Contract Transition)** | 62/63 tests passed (19 suites, 1 failed — see §8) |
| Full test suite (all 15 files) | `npx tsx --test tests/*.test.ts` | **1 FAIL (Same Known Test)** | 249/250 tests passed (69 suites, 1 failed — see §8) |
| TypeScript type-check | `lint_applet` (`tsc --noEmit`) | **PASS** | 0 errors |
| Production Vite build | `compile_applet` (`vite build`) | **PASS** | `Build succeeded - the applet is compiled` |

### Not Run / Not Performed
- Live browser E2E scoring checks (UI untouched in CP-3B-1).
- Git commit / push (not authorized).
- Deployment or database migration (not authorized).

---

## 6. Post-Implementation Blob SHA-1 Hashes

### Modified / Created Files
| File | Git Blob SHA-1 | Bytes |
| :--- | :--- | ---: |
| `src/engine/scoring.ts` | `6cab6fc74b9a0d3587bcdb5023af56fc2d1c311a` | 137,492 |
| `tests/common-player-cp3b.test.ts` | `bdd442c2149de76102d32eef40633d6d2d1bb922` | 30,875 |

### Confirmation of Unchanged Out-of-Scope Files (Verified Exact SHA-1 Match)
| File | Git Blob SHA-1 | Bytes | Status |
| :--- | :--- | ---: | :--- |
| `src/types/cricket.ts` | `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` | 14,236 | **UNCHANGED** |
| `src/engine/commonPlayer.ts` | `540dced7183f69d6c98535dcdc968d7622c7430f` | 40,689 | **UNCHANGED** |
| `src/db/database.ts` | `a8373119135462bc08b5957a036cafc98da03c49` | 11,524 | **UNCHANGED** (Dexie v2 intact) |
| `src/utils/backup.ts` | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | 63,642 | **UNCHANGED** (Backup v4 intact) |
| `src/App.tsx` | `e1d56e3565189acaa9efc93022c26524cac16698` | 12,621 | **UNCHANGED** |
| `tests/common-player-cp1.test.ts` | `e568ed97a0a626262358640315a290be6cd2ac39` | 54,399 | **UNCHANGED** |
| `tests/backup.test.ts` | `313516f6e7e50561896c421e6aca028974a789ae` | 46,967 | **UNCHANGED** |
| `tests/phase6.test.ts` | `0df59952454c3859523de8c738ee508d743deb46` | 9,275 | **UNCHANGED** |
| `tests/common-player-cp3.test.ts` | `6f3d999c659f70c7c4913ef1d4ee90dc6998974c` | 68,593 | **UNCHANGED** |
| `docs/audit/common-player-cp3a-github-preservation-report.md` | `df207214c6626ab9ba8b79c67cd971fc16812246` | 9,542 | **UNCHANGED** |
| `docs/audit/common-player-cp3a-final-post-hardening-audit.md` | `623372b65036be655c1db054799f279d4615aaec` | 13,432 | **UNCHANGED** |
| `docs/audit/common-player-cp3b-readiness-audit.md` | `8885ede78a1b17f837b50bee6f16f60d797148c4` | 27,957 | **UNCHANGED** |

---

## 7. Workspace / GitHub Synchronization Status

- Pre-edit baseline matched remote GitHub `main` (`9470ae148933721a63685bcbcab935339ab81728`, directly descended from `e8076c704af13072bea107511b0a0f5c35ff4170`).
- Post-edit CP-3B-1 changes (`src/engine/scoring.ts`, `tests/common-player-cp3b.test.ts`, and this report) are **local workspace changes only** (not committed or pushed).

---

## 8. Known Limitations & Unresolved Finding (Requires Owner Decision)

1. **Contract transition conflict with CP-3A Test #29 (`tests/common-player-cp3.test.ts:1308–1324`):**
   - Test #29 executes `reconstructInningsDeliveries(match.inningsMeta[1], [makeBall(1, { battingSideId: 'A' })], [makeBall(1, { battingSideId: 'A' })], match.sideA, match.config, { match })` and asserts:
     - `assert.equal(recon.issues.length, 0);` *(line 1321 — fails: actual `1`)*
     - `assert.equal(recon.computed.hasBlockingValidationErrors, true);`
     - `assert.equal(recon.canAutoApply, false);`
   - **Root cause:** In CP-3A, blocking CP errors were returned **only** in `recon.computed.validationIssues`, leaving `recon.issues` empty. CP-3B-1 Requirement 3C explicitly mandates exposing blocking CP/attribution errors (including `partial-explicit-sides`) directly in `recon.issues` with `severity: 'error'`, and Section 5.7 explicitly tests that behavior.
   - **Why test #29 was NOT modified:** `tests/common-player-cp3.test.ts` is strictly out of scope for CP-3B-1, and we must not rewrite/weaken existing tests or hide `partial-explicit-sides` behind `!hasStreamChange`.
   - **Owner decision needed:** Authorize updating CP-3A test #29 in a follow-up step to assert `recon.issues.some(i => i.code === 'partial-explicit-sides' && i.severity === 'error')` alongside `recon.computed.hasBlockingValidationErrors === true` and `recon.canAutoApply === false` (or specify an alternative contract).
2. **UI Caller Wiring (Out of Scope — CP-4 / CP-5):** `LiveScoringView.tsx` and `EditDeliveryModal.tsx` still omit `{ match }` when calling `reconstructInningsDeliveries`.
3. **Career Statistics & Team-Wise Attribution (Out of Scope — CP-3B-2):** Not started in this task.
