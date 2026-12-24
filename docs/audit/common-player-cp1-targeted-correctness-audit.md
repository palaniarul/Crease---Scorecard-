# Common Player — CP-1 Targeted Post-Implementation Correctness Audit

**Audit Timestamp:** `2026-12-24 07:39:40 IST` (`2026-12-24 02:09:40 UTC`)  
**Audit Mode:** **Strictly Read-Only** (no source, test, config, dependency, database, Git, or deployment modifications)  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-` (`main`)  
**Verified Baseline Commit:** `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde` *(existing CP-1 implementation changes remain uncommitted and unpushed)*  
**Audited Files:**
- `docs/audit/common-player-cp1-final-technical-specification.md`
- `src/types/cricket.ts` (452 lines)
- `src/engine/commonPlayer.ts` (1,130 lines)
- `tests/common-player-cp1.test.ts` (921 lines)
- `src/engine/scoring.ts` (`isLegalDelivery`, `getMatchSidesForInnings`)

> **Prior Verified CP-1 Build/Test Snapshot (Unchanged — Nothing Modified Since):**  
> `npx tsc --noEmit` PASS (0 errors) · `npx tsx --test tests/*.test.ts` PASS (13 files, 54 suites, 184/184 tests) · isolated `vite build` PASS.

---

## Executive Summary

| Audit | Scope | Verdict | Blocks CP-1 Sign-Off? |
| --- | --- | --- | --- |
| **Audit 1** | Bowling quota continuity for ongoing legacy matches (`getBowlerLegalBallsForSide`) | **`PARTIAL`** | **No hard blocker** — legacy fallback and scoring semantics work accurately; minor diagnostic/test gaps recommended before CP-3 |
| **Audit 2** | Forced replacement for `injury` / `unable-to-continue` (`validateMembershipChangeAgainstActiveRoles`) | **`PARTIAL`** | **Conditional / recommend small hardening pass** — core protections work, but optional quota count can silently skip quota checks, legacy mode skips replacement eligibility, persistence union lacks `'unable-to-continue'`, and `injury`/`unable-to-continue` lack happy-path/coverage tests |

---

## Audit 1 — Bowling Quota Continuity for Ongoing Legacy Matches

### Verdict: **`PARTIAL`**

Legacy deliveries recorded *without* `battingSideId`/`bowlingSideId` **do** attribute cleanly to their legacy innings-level bowling side and **do** contribute to the correct team's bowling quota after explicit Common Player introduction. Legal-ball semantics match `scoring.ts` exactly via injected `isLegalDeliveryFn`.

The verdict is `PARTIAL` (rather than `PASS`) solely because of three minor contract/coverage gaps:
1. `getBowlerLegalBallsForSide` returns a plain `number`, so corrupted partial/invalid explicit deliveries are skipped **without misattribution**, yet callers receive **no diagnostic signal** of an excluded delivery (silent under-count risk).
2. Empty string `''` is treated identically to `undefined` in `resolveDeliverySides`, allowing `{ battingSideId: '', bowlingSideId: undefined }` to fall back to `'legacy-innings'` instead of failing closed as `'invalid-explicit-sides'`.
3. `tests/common-player-cp1.test.ts` has **no** test exercising a mixed ongoing match (pre-CP unattributed deliveries + mid-match CP promotion + post-CP explicitly attributed deliveries).

### Exact Code & Test References

| Symbol | Location | Role |
| --- | --- | --- |
| `getLegacyInningsSides` | `src/engine/commonPlayer.ts:222–235` | Maps `(match.battingFirstSideId, inningsNumber)` to `{ battingSideId, bowlingSideId }` |
| `getMatchSidesForInnings` | `src/engine/scoring.ts:1304–1317` | Existing authoritative innings-side mapping (exact parity with `getLegacyInningsSides`) |
| `resolveDeliverySides` | `src/engine/commonPlayer.ts:575–623` | Precedence: valid distinct explicit IDs → `'explicit'`; both absent → `'legacy-innings'`; partial/invalid → explicit error |
| `getBowlerLegalBallsForSide` | `src/engine/commonPlayer.ts:675–692` | Iterates deliveries, matches `bowlerId` and resolved `bowlingSideId`, counts `isLegalDeliveryFn(delivery, match.config)` |
| `isLegalDelivery` | `src/engine/scoring.ts:394–401` | Excludes non-delivery events, wides when `reballWides`, no-balls when `reballNoBalls` |
| Side-attribution tests | `tests/common-player-cp1.test.ts:401–457` | Tests explicit precedence, legacy fallback (inn 1 & 2), partial/same/unknown errors |
| Bowling-quota test | `tests/common-player-cp1.test.ts:533–571` | Tests explicit-only deliveries + 1 partial delivery + `reballWides: false` |

### Actual Behavior & Data Flow

1. **Legacy attribution without `bowlingSideId` (`resolveDeliverySides`, lines 579–622):**
   - Evaluates `hasBatting = delivery.battingSideId !== undefined && delivery.battingSideId !== ''` and `hasBowling = delivery.bowlingSideId !== undefined && delivery.bowlingSideId !== ''`.
   - When **both** are absent (pre-CP deliveries in an ongoing legacy match), line 616 calls `getLegacyInningsSides(match, delivery.inningsNumber)` and returns:
     `{ valid: true, battingSideId, bowlingSideId, source: 'legacy-innings' }`.
   - Parity check against `src/engine/scoring.ts:1304–1317` confirms identical side swapping across Innings 1 and Innings 2 regardless of whether `sideA` or `sideB` batted first.
2. **Quota continuity after Common Player introduction (`getBowlerLegalBallsForSide`, lines 675–692):**
   - `getBowlerLegalBallsForSide` does **not** restrict itself to `source === 'explicit'` and does **not** gate on `isCommonPlayerEnabled(match)`.
   - Line 684 skips deliveries where `delivery.bowlerId !== bowlerId`.
   - Line 685 resolves sides via `resolveDeliverySides(match, delivery)`.
   - Line 686 accepts **both** `'legacy-innings'` and `'explicit'` resolutions as long as `sides.valid && sides.bowlingSideId === bowlingSideId`.
   - Therefore, legal balls bowled *before* CP introduction (unattributed) and *after* CP introduction (explicitly attributed) aggregate seamlessly under the correct `bowlingSideId`, while keeping `sideA` and `sideB` quotas strictly independent.
3. **Preservation of wides, no-balls, re-balls, and non-delivery rules (lines 680, 687):**
   - Legality is delegated directly to the caller-injected `isLegalDeliveryFn(delivery, match.config)`.
   - Passing `isLegalDelivery` (`src/engine/scoring.ts:394–401`) guarantees exact parity:
     - `isNonDeliveryMatchEvent` (`retired-hurt`, `retired-out`, `timed-out`) → `false`.
     - `extraType === 'wide'` with `reballWides: true` → `false`; with `reballWides: false` → `true`.
     - `extraType === 'no-ball'` with `reballNoBalls: true` → `false`; with `reballNoBalls: false` → `true`.
     - Byes, leg-byes, dot balls, bat runs, standard wickets → `true`.
4. **Fail-closed handling of partial / invalid explicit attribution:**
   - `resolveDeliverySides` never falls back to legacy innings mapping when only one side ID is set (`partial-explicit-sides`, lines 607–614) or when side IDs are unknown/identical (`invalid-explicit-sides`, lines 587–597).
   - `getBowlerLegalBallsForSide` line 686 (`if (!sides.valid || sides.bowlingSideId !== bowlingSideId) continue;`) guarantees no corrupted delivery is ever misattributed to either team.
   - **Gap:** Because the return type is `number`, callers receive no indication that a delivery failed attribution and was skipped.
   - **Edge case:** Passing an empty string `''` (e.g., `battingSideId: ''`, `bowlingSideId: undefined`) is treated as absent (falls back to `'legacy-innings'`) rather than malformed explicit input. Passing an unknown target `bowlingSideId` parameter to `getBowlerLegalBallsForSide` silently returns `0`.
5. **Helper contract boundary:**
   - The helper contract is **intentionally NOT limited** to explicitly attributed deliveries; both `resolveDeliverySides` and `getBowlerLegalBallsForSide` natively support mixed legacy + explicit delivery arrays.
   - In CP-3, callers simply need to pass `isLegalDelivery` from `src/engine/scoring.ts` and validate/flag any deliveries failing `resolveDeliverySides` so silent skips cannot mask corrupted records.

### Missing / Insufficient Tests (Audit 1)

- **No mixed ongoing legacy → CP continuity test** in `tests/common-player-cp1.test.ts` (current test at lines 533–571 uses explicit `battingSideId`/`bowlingSideId` on every valid delivery `seqs 1–10`).
- **No `reballNoBalls: false` test** inside `getBowlerLegalBallsForSide`.
- **No `invalid-explicit-sides` (unknown side ID / equal side IDs) test** inside `getBowlerLegalBallsForSide`.
- **No empty-string `''` attribution edge test** in `resolveDeliverySides`.

### Concrete Test Scenario (Recommended Addition)

**Scenario:** *Ongoing legacy match introduces Common Player `p1` mid-innings 1; earlier unattributed legal balls count toward `side-b`'s quota alongside later explicit balls.*

- **Match setup:** `battingFirstSideId: 'side-a'`, `ballsPerOver: 6`, `maxOversPerBowler: 1`, `reballWides: true`, `reballNoBalls: true`.
- **Pre-CP legacy deliveries (innings 1, NO `battingSideId` or `bowlingSideId`):**
  1. `seq 1`: `bowlerId: 'p1'`, dot ball → legacy bowling side = `'side-b'`, legal → **+1** (`side-b`).
  2. `seq 2`: `bowlerId: 'p1'`, `batRuns: 1` → legacy bowling side = `'side-b'`, legal → **+1** (`side-b`).
  3. `seq 3`: `bowlerId: 'p1'`, `extraType: 'wide'` → legacy bowling side = `'side-b'`, illegal under `reballWides: true` → **+0**.
  4. `seq 4`: `bowlerId: 'p1'`, `wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p2' }` → non-delivery event → **+0**.
  5. `seq 5`: `bowlerId: 'p1'`, `extraType: 'bye'`, `extraRuns: 1` → legacy bowling side = `'side-b'`, legal → **+1** (`side-b`).
- **Mid-match CP introduction at `k = 4`** (`countBowledDeliveries` excludes `retired-hurt`):
  - `commonPlayerMode: 'explicit'`
  - Append `[ { action: 'promote-common', playerId: 'p1', effectiveAfterDeliveryCount: 4 }, { action: 'add-side', playerId: 'p1', sideId: 'side-b', effectiveAfterDeliveryCount: 4 } ]`.
- **Post-CP explicit deliveries (with `battingSideId` and `bowlingSideId`):**
  6. `seq 6` (inn 1): `bowlerId: 'p1'`, `battingSideId: 'side-a'`, `bowlingSideId: 'side-b'`, dot → explicit `'side-b'`, legal → **+1** (`side-b`).
  7. `seq 7` (inn 1): `bowlerId: 'p1'`, `battingSideId: 'side-a'`, `bowlingSideId: 'side-b'`, `extraType: 'no-ball'` → illegal under `reballNoBalls: true` → **+0**.
  8. `seq 8` (inn 1): `bowlerId: 'p1'`, `battingSideId: 'side-a'`, `bowlingSideId: 'side-b'`, dot → explicit `'side-b'`, legal → **+1** (`side-b`).
  9. `seq 9` (inn 2): `bowlerId: 'p1'`, `battingSideId: 'side-b'`, `bowlingSideId: 'side-a'`, dot → explicit `'side-a'`, legal → **+1** (`side-a`).
  10. `seq 10` (inn 2): `bowlerId: 'p1'`, `battingSideId: 'side-b'`, `bowlingSideId: 'side-a'`, `batRuns: 4` → explicit `'side-a'`, legal → **+1** (`side-a`).
- **Expected assertions:**
  - `getBowlerLegalBallsForSide(match, deliveries, 'p1', 'side-b', isLegalDelivery) === 5` *(3 legacy + 2 explicit; 1 wide, 1 no-ball, 1 retired-hurt excluded; 1 ball left in quota)*.
  - `getBowlerLegalBallsForSide(match, deliveries, 'p1', 'side-a', isLegalDelivery) === 2` *(independent quota)*.
  - With `reballWides: false`: `'side-b'` count becomes `6` *(quota reached)*.

### Blocks CP-1 Sign-Off?

**No.** Core legacy fallback, mixed-match quota continuity, and `scoring.ts` legality parity all work accurately as implemented.

### Smallest Safe Correction (Do Not Apply in This Read-Only Audit)

1. In `tests/common-player-cp1.test.ts`, add the mixed legacy-to-CP continuity scenario above plus `reballNoBalls: false` and `invalid-explicit-sides` assertions inside `getBowlerLegalBallsForSide`.
2. *(Optional before CP-3)* Either add a companion diagnostic helper (e.g., `getBowlerLegalBallsSummaryForSide` returning `{ legalBalls, skippedInvalidCount, issues }`) without breaking the existing `getBowlerLegalBallsForSide` signature, and treat empty string `''` explicitly as `invalid-explicit-sides` rather than absent in `resolveDeliverySides`.

---

## Audit 2 — Forced Replacement for Injury / Unable-to-Continue

### Verdict: **`PARTIAL`**

Ordinary `remove`/`deactivate-side` blocking on active roles, mandatory explicit scorer selection (no auto-pick), and both forced-exception reason literals (`'injury'`, `'unable-to-continue'`) alongside `'sole-remaining-batter'` are genuinely implemented in `src/engine/commonPlayer.ts`. Over continuation, immutable delivery attribution, and atomic Dexie `rw` commit/rollback are cleanly documented and deferred to CP-3/CP-4 per Spec Section 7.1.

The verdict is `PARTIAL` due to **four concrete code/type gaps** and **notable test coverage gaps**:
1. **Optional quota count silently skips quota enforcement:** `ForcedBowlerReplacementInput.replacementBowlerLegalBallsForSide` is optional (`?`), so omitting it silently bypasses the `maxOversPerBowler` check (unlike `DeliveryEligibilityInput.bowlerLegalBallsForSide`, which is required).
2. **Legacy mode skips replacement roster eligibility:** Roster eligibility for `replacementBowlerId` is gated behind `if (isCommonPlayerEnabled(input.match))`, allowing any arbitrary or opposing-team ID when `commonPlayerMode` is absent/`'none'`.
3. **Reason-literal drift between `cricket.ts` and `commonPlayer.ts`:** `ForcedMembershipExceptionReason` supports `'sole-remaining-batter' | 'injury' | 'unable-to-continue'`, while `MatchMembershipReason` and `BowlerReplacementReason` in `src/types/cricket.ts` lack `'unable-to-continue'` (and `BowlerReplacementReason` also lacks `'sole-remaining-batter'` / `'forced-bowler-replacement'`).
4. **`activeBowlerId` without `currentUnfinishedOverBowlerId` blocks valid forced exceptions:** If a caller populates `activeBowlerId` alone, `else if (isActiveBowler)` unconditionally rejects even a valid `injury`/`unable-to-continue` forced exception with an eligible replacement bowler.

### Exact Type, Helper & Test References

| Symbol | Location | Values / Behavior |
| --- | --- | --- |
| `MatchMembershipReason` | `src/types/cricket.ts:49–55` | `'common-player-setup' \| 'mid-match-common-player' \| 'forced-bowler-replacement' \| 'injury' \| 'unavailable' \| 'manual'` *(no `'unable-to-continue'`)* |
| `BowlerReplacementReason` | `src/types/cricket.ts:57–60` | `'common-player-switch' \| 'injury' \| 'manual'` *(no `'unable-to-continue'`, `'sole-remaining-batter'`, or `'forced-bowler-replacement'`)* |
| `ForcedMembershipExceptionReason` | `src/engine/commonPlayer.ts:130–133` | `'sole-remaining-batter' \| 'injury' \| 'unable-to-continue'` |
| `ForcedBowlerReplacementInput` | `src/engine/commonPlayer.ts:165–172` | `reason`, `replacementBowlerId?`, `explicitlySelectedByScorer?`, `replacementLastOverBowlerIdForSide?`, **`replacementBowlerLegalBallsForSide?`**, `remainingEligibleBatters?` |
| `ActiveRolesSnapshot` | `src/engine/commonPlayer.ts:156–163` | `strikerId?`, `nonStrikerId?`, `activeBowlerId?`, `activeFielderId?`, `currentUnfinishedOverBowlerId?`, `bowlingSideId?` |
| `validateMembershipChangeAgainstActiveRoles` | `src/engine/commonPlayer.ts:932–1129` | Pure active-role & forced-exception validator for `'remove'` and `'deactivate-side'` |
| Active-role protection tests | `tests/common-player-cp1.test.ts:802–920` | Ordinary block tests (`811–850`); forced exception tests (`852–919`) |

### Requirement-by-Requirement Verification Matrix

| Requirement | `sole-remaining-batter` | `injury` / `unable-to-continue` | Evidence & Notes |
| --- | --- | --- | --- |
| **1. Genuine representation in CP-1 types & validation** | **PASS** | **PARTIAL** | All 3 literals exist in `ForcedMembershipExceptionReason` (`commonPlayer.ts:130–133`). However, `'unable-to-continue'` is absent from both `MatchMembershipReason` (`cricket.ts:49–55`) and `BowlerReplacementReason` (`cricket.ts:57–60`), matching Spec Section 2 before Section 7.1's phrasing. |
| **2. Ordinary `remove` / `deactivate-side` blocked** | **PASS** | **PASS** | Without `forcedException`, lines `968–975`, `993–1000`, `1106–1113`, `1115–1122` reject active batter, unfinished-over bowler (`requiresExplicitBowlerReplacement: true`), active bowler, and active fielder. Verified for both actions (`tests:811–850`). |
| **3. Explicit reason validation** | **PASS** *(minor edge)* | **PASS** *(contract only)* | `sole-remaining-batter` checks `uniqueRemaining.length === 1 && uniqueRemaining[0] === event.playerId` (`commonPlayer.ts:1002–1015`; minor: `requiresExplicitBowlerReplacement` stays `false` on `forced-exception-not-applicable`). `injury` and `unable-to-continue` bypass that gate and require scorer-supplied replacement validation. |
| **4. Explicit scorer selection (no auto-pick)** | **PASS** | **PASS** | Lines `1017–1028` reject missing `replacementBowlerId` or `explicitlySelectedByScorer !== true` with `replacement-requires-explicit-selection` and `requiresExplicitBowlerReplacement: true`. Zero auto-pick logic exists. |
| **5. Replacement eligibility, role, quota & previous-over checks** | **PARTIAL** | **PARTIAL** | Checks self-replacement (`1031–1039`), active batting conflict (`1060–1071`), and previous over (`1073–1084`). **Gaps:** (a) optional `replacementBowlerLegalBallsForSide` skips quota check when omitted (`1091`), and lacks `Number.isFinite` check (`NaN` silently passes); (b) roster eligibility check (`1041–1058`) is skipped entirely in legacy mode (`!isCommonPlayerEnabled(match)`). |
| **6. `activeBowlerId` interaction with forced exception** | **PARTIAL** | **PARTIAL** | Lines `992` vs `1106`: `forcedException` is inspected **only** when `currentUnfinishedOverBowlerId` matches. If caller passes only `activeBowlerId`, valid `injury`/`unable-to-continue` forced replacements are unconditionally blocked with `active-role-protected-bowler`. |
| **7. Over continuation, immutable attribution & atomic CP-4 rollback** | **Deferred (Spec §7.1)** | **Deferred (Spec §7.1)** | Properly out of CP-1 scope (`commonPlayer.ts` is pure and stateless). CP-3/CP-4 own unfinished-over continuation without restart, preserving original `bowlerId` on completed deliveries, and atomic Dexie `rw` transaction commit/rollback (`docs/audit/common-player-cp1-final-technical-specification.md:254–264`). |

### Additional Subtle Observation (Caller Contract)

- **Active fielder overlap during injury replacement:** Lines `1115–1122` unconditionally block `remove`/`deactivate-side` when `isActiveFielder` is true (even if a valid `forcedException` was supplied). If CP-4 supplies a snapshot where an injured bowler was also credited as `activeFielderId`, that would block replacement unless CP-4 tracks `activeFielderId` strictly for the pending event or clears it when initiating forced bowler replacement.
- **Non-bowling side scoping works well:** Lines `961–962` (`!activeRoles.bowlingSideId || activeRoles.bowlingSideId === event.sideId`) allow removing/deactivating a dual-member CP from the *batting* side without falsely triggering bowler/fielder protection when `bowlingSideId` is explicitly supplied.

### Missing / Insufficient Tests (Audit 2)

In `tests/common-player-cp1.test.ts:802–920`:
- **No happy-path (`valid: true`) test for `reason: 'injury'`** (`injury` only appears in negative tests at lines `853–866` and `884–901`).
- **No test at all (positive or negative) for `reason: 'unable-to-continue'`.**
- **No test for omitted `replacementBowlerLegalBallsForSide`** when `maxOversPerBowler` is configured.
- **No tests for:** `replacement-bowler-same-as-departing`, `replacement-bowler-not-eligible-on-side`, or `replacement-bowler-simultaneous-batter`.
- **No test in legacy mode** (`commonPlayerMode` absent / `'none'`) verifying replacement bowler roster validation.
- **No test for `activeBowlerId` set without `currentUnfinishedOverBowlerId`** alongside `forcedException`.
- **No test verifying dual-side scoping** (removal on non-bowling side when `activeRoles.bowlingSideId` is the opposing side).

### Blocks CP-1 Sign-Off?

**Conditional / Recommend small hardening pass before CP-3/CP-4 depend on this contract.**  
While the main design invariants are intact and no D1–D6.15 decision needs reopening, the **silent quota-skip when `replacementBowlerLegalBallsForSide` is omitted**, **legacy-mode roster-eligibility bypass**, and **lack of positive `injury` / any `unable-to-continue` tests** create avoidable failure-mode risk once CP-4 wires the live forced-replacement dialog.

### Smallest Safe Correction (Do Not Apply in This Read-Only Audit)

1. **Quota fail-closed check (`src/engine/commonPlayer.ts`):** When `maxOversPerBowler` is configured (`>= 0` and finite), either make `replacementBowlerLegalBallsForSide` required when a replacement bowler is validated or fail closed with an explicit issue if it is omitted or not a finite non-negative integer.
2. **Legacy roster eligibility (`src/engine/commonPlayer.ts:1041`):** Validate `replacementBowlerId` against `getEligibleRosterForSideAtDeliveryCount` (which already returns deduplicated base rosters in legacy mode) unconditionally rather than only inside `if (isCommonPlayerEnabled(input.match))`.
3. **Persistence reason alignment (`src/types/cricket.ts:49–60`):** Decide explicitly whether to add `'unable-to-continue'` (and `'sole-remaining-batter'` / `'forced-bowler-replacement'`) to `BowlerReplacementReason` / `MatchMembershipReason`, or document an authoritative mapping in CP-4 (e.g., `'unable-to-continue'` → `MatchMembershipReason: 'unavailable'`, `BowlerReplacementReason: 'injury' | 'manual'`).
4. **Unfinished-over vs `activeBowlerId` clarity (`src/engine/commonPlayer.ts:992, 1106`):** Document explicitly that forced bowler replacement applies to `currentUnfinishedOverBowlerId`, or allow `forcedException` cleanly if `isActiveBowler` is set during an active over snapshot.
5. **Unit tests (`tests/common-player-cp1.test.ts`):** Add happy-path tests for `'injury'` and `'unable-to-continue'`, omitted/invalid quota count, self-replacement, ineligible replacement (explicit & legacy), simultaneous-batter replacement, and non-bowling-side dual-member removal.

---

## Overall CP-1 Sign-Off Recommendation

- **Audit 1:** **`PARTIAL`** — safe functionally; add the mixed legacy-to-CP test (and optional diagnostic wrapper before CP-3).
- **Audit 2:** **`PARTIAL`** — consider a tiny, surgical CP-1 hardening pass limited to the same three CP-1 files (`src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `tests/common-player-cp1.test.ts`) to close the silent quota skip, legacy roster-eligibility bypass, reason-literal drift, and missing `injury`/`unable-to-continue` tests **before** advancing to CP-2/CP-3/CP-4.
- **No architectural rework, schema migration, or D1–D6.15 reconsideration is required.**

---

## Explicit Read-Only Confirmation

- **No source files, test files, or configuration files were modified.**
- **No dependencies, database schemas, or backup formats were changed.**
- **No Git commits, pushes, branches, or deployments were performed.**
- **No silent fixes were applied.**
- **CP-2 and all later phases have NOT been started.**
- **All existing CP-1 implementation changes remain uncommitted and unpushed.**
- **Report saved solely to:** `docs/audit/common-player-cp1-targeted-correctness-audit.md` *(previously did not exist; all prior audit reports preserved untouched)*.
