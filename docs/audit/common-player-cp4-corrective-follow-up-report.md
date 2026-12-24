# CP-4 Corrective Follow-up — Sole-Remaining-Batter Unfinished-Over Replacement Report

**Date:** 2026-12-24  
**Authorization:** Explicitly approved corrective follow-up on 2026-12-24  
**Status:** Ready for owner review (NOT formally closed; CP-5B also remains pending owner review/sync)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-` (`main`)

---

## 1. Baseline & Preservation Evidence

- **Git availability in workspace:** No `.git` metadata, no `gh` CLI, and no push credentials exist in this AI Studio container. Remote `main` could not be fetched directly; the previously verified remote `main` baseline before CP-5B was `484d3303ae45530add3fc4def135371e163f779d`.
- **Preserved CP-5B & audit artifacts (SHA-256 unchanged pre- and post-edit):**

| File | SHA-256 (Pre = Post) |
|---|---|
| `src/components/LiveScoringView.tsx` | `2cdff43ce44e36d5a218ee7229731a6a9afc23476bac53be1b66ae8b009df661` |
| `src/components/EditDeliveryModal.tsx` | `d4ae39ca2dd6da2cc846a2b0fd7191305918ccf938a2ccb161849327dc86ed90` |
| `src/components/RecentBallsDrawer.tsx` | `5a66a23782fa26e89e5c2f4c6db7c7c1ede8d45df4fadf678bb956051e55dc5a` |
| `docs/audit/common-player-cp5b-implementation-report.md` | `cb81afce14b87fd16238bb1e122c40dedaa8ab1a55c2deca12d4775af71e948c` |
| `docs/audit/cp5_readiness_audit_report.md` | `2dc91bfbe06ebc2374bb347f0ff840d31022e4cd0e0fd0c002dff4a3652ef234` |

- All accepted CP-1 through CP-4, CP-5A, and CP-5B UI work was preserved untouched. No Dexie schema/migration, `backup.ts`/Backup v4, `package.json`/`bun.lock`, or CP-5C files were modified.

---

## 2. Exact Changed Files & SHA-256 Hashes

| File | Slice | Pre-Edit SHA-256 | Post-Edit SHA-256 |
|---|---|---|---|
| `src/db/database.ts` | CP-4 corrective | `c5fbba486a93eed9c9d499e9ef627abe708e1e95c7263b559b9736115bad95a1` | `d1501014a22a2ca1908741c5a161b56f42b8c3c8d74d3f77678717f5eb8f1093` |
| `src/engine/commonPlayer.ts` | CP-4 corrective | `77820557acb6cf72437d529893ad6a392d37926bda928c7aecd03c7f458a78df` | `018559049554409d57d5fbf530601ac117a4c1c55bd1bbda7133bde4e4d25394` |
| `src/engine/scoring.ts` | CP-4 corrective | `353057960214d5b5d31e61b95b472f3f3a19431fec4d6dd6637c8dddc116468c` | `e00acf85b18b3b304d23d8878f9363f1ca4e94ddb232fb2f030b908c06c53862` |
| `tests/common-player-cp4.test.ts` | CP-4 corrective | `da5b5cdd9b87fe12622a009caab5ef24474253cb562b84da3316f02b3c6aa01f` | `6c076c44288788f0a57ea126511591d97f5f0ce554000c38b0435d7eca23c2dc` |
| `tests/common-player-cp5.test.ts` *(single flipped assertion updated)* | CP-4 corrective / CP-5B parity | `16773b70264abdaa785efc94b6931d05e6f91ddfc5e86633ba99d2b664076cae` | `866ed417e74c37a34f4ab5a89a3720513e9e6ca107394a361662ee17b1a3a944` |
| `docs/audit/common-player-cp4-corrective-follow-up-report.md` *(new)* | CP-4 corrective | — | *(this report)* |

*Note on `tests/common-player-cp5.test.ts`:* This single test file was updated strictly because the CP-5B focused clarification test previously asserted the old pre-existing blocker (`validation-blocked` when `sole-remaining-batter` was passed to `recordDeliveryAtomically`). After fixing the blocker, it was updated to verify that the valid explicit handover now returns `saved`, persists `DeliveryEvent.bowlerReplacementReason === 'sole-remaining-batter'`, preserves ball 1's bowler attribution, and leaves `membershipHistory` unchanged.

---

## 3. Root Cause & Precise Correction

### Root Cause
1. **`src/db/database.ts` (`getRemainingEligibleBattersAtCount`):** Only excluded `isOut` and non-returning `isRetiredHurt` batters, leaving active non-out batters occupying the crease (`activeInnings.strikerId`, `activeInnings.nonStrikerId`) in the remaining incoming-batter count.
2. **`src/db/database.ts` (`recordDeliveryAtomically`) & `src/engine/commonPlayer.ts` (`validateCommonPlayerDeliveryEligibility`):** `recordDeliveryAtomically` did not pass `bowlerReplacementReason` to `validateCommonPlayerDeliveryEligibility`, and `validateCommonPlayerDeliveryEligibility` unconditionally emitted `bowler-committed-to-unfinished-over` / `sole-remaining-batter-requires-bowler-replacement` whenever `currentUnfinishedOverBowlerId` entered batting — even when the explicit replacement bowler and exact `'sole-remaining-batter'` exception were supplied. `recordDeliveryAtomically` also accepted `'injury'`/`'unable-to-continue'` instead of requiring `'sole-remaining-batter'` when `enteringBowlerEnteredBatting` was `true`.
3. **`src/engine/scoring.ts` (`computeInnings` & `reconstructInningsDeliveries`):** `forcedReplacementCommitted` accepted any forced reason without checking that `enteringBowlerEnteredBatting` had `bowlerReplacementReason === 'sole-remaining-batter'` AND `remainingEligibleBatters.length === 0`, and did not forward `event.bowlerReplacementReason` to `validateCommonPlayerDeliveryEligibility`.

### Precise Changes Applied
1. **`src/db/database.ts`:**
   - Excluded `activeInnings.strikerId` and `activeInnings.nonStrikerId` in `getRemainingEligibleBattersAtCount` (fixing both `recordDeliveryAtomically` and `applyMembershipChangeAtomically`).
   - Added fail-closed check requiring `persistedReplacementReason === 'sole-remaining-batter'` when `isMidOverReplacement && enteringBowlerEnteredBatting && input.manualBowler === true`.
   - Forwarded `bowlerReplacementReason: persistedReplacementReason` into `validateCommonPlayerDeliveryEligibility`.
2. **`src/engine/commonPlayer.ts`:**
   - Added optional `bowlerReplacementReason?: BowlerReplacementReason` to `DeliveryEligibilityInput`.
   - Inside `validateCommonPlayerDeliveryEligibility`, resolved the unfinished-over conflict **only** when all conditions hold: `isMidOverReplacement === true`, `explicitlySelectedByScorer === true`, non-empty `bowlerId !== committedBowler`, `!activeBatters.has(bowlerId)`, `bowlerReplacementReason === 'sole-remaining-batter'`, `isSoleRemaining === true`, and `pendingIncomingBatterId !== committedBowler`. Every other active-role, side-membership, eligibility, quota, and previous-over check still executes unchanged.
3. **`src/engine/scoring.ts`:**
   - In both `computeInnings` and `reconstructInningsDeliveries`, required `event.bowlerReplacementReason === 'sole-remaining-batter'` and `remainingEligibleBatters.length === 0` for `forcedReplacementCommitted` when `enteringBowlerEnteredBatting` is `true` (preserving `hasValidForcedReason` unchanged when the departing bowler is **not** entering batting).
   - Forwarded `bowlerReplacementReason: event.bowlerReplacementReason` to `validateCommonPlayerDeliveryEligibility`.

---

## 4. Regression Test Scenarios & Real Dexie v2 / Rollback Evidence

All new tests execute against the **real Dexie v2 database backed by `fake-indexeddb/auto`** (no mocked transactions or snapshot-rollback simulations):

- **`C1` (`tests/common-player-cp4.test.ts`):** Sole remaining eligible Common Player (`cp1`) enters batting during an unfinished over (active non-out `a2` excluded automatically) via explicit replacement bowler `b1` (`manualBowler: true`, `bowlerReplacementReason: 'sole-remaining-batter'`). Verifies `DeliveryEvent.bowlerReplacementReason === 'sole-remaining-batter'`, `membershipHistory` unchanged, completed deliveries 1–3 retain `cp1`, wide (ball 2) and no-ball (ball 5, `noBallPenalty: 1`) do not count as legal balls or restart over 1, `overs[0]` completes with `legalBalls === 6` and `bowlerIds: ['cp1', 'b1']`, `cp1` has `legalBalls: 2, wides: 1`, `b1` has `legalBalls: 4, noBalls: 1`, and `extras.wides === 1, extras.noBalls === 1`.
- **`C2`:** Same operation rejected when another eligible incoming batter (`a3`) remains across `recordDeliveryAtomically`, `applyMembershipChangeAtomically`, `computeInnings`, and `reconstructInningsDeliveries` (`bowler-committed-to-unfinished-over`), leaving `db.deliveries` at 1 row.
- **`C3`:** Rejects missing reason, wrong reasons (`'injury'`, `'unable-to-continue'`, `'manual'`, `'bogus-reason'`), missing replacement bowler (`''`), implicit replacement (`manualBowler: false`), ineligible replacement bowler (`'a2'`), and departing bowler continuing while batting (`'cp1'`), leaving `db.deliveries` unchanged. Also verifies `applyMembershipChangeAtomically` succeeds with `forcedException: { reason: 'sole-remaining-batter', ... }` when `a2` is the only active non-out batter.
- **`C4`:** Rejects replacement bowler (`b1`) who reached `maxOversPerBowler` on `sideB` during an earlier non-adjacent over specifically with `bowler-team-quota-exceeded` (over 1 `b1`, over 2 `b2`, over 3 ball 1 `cp1`), leaving `db.deliveries` at 9 rows.
- **`C5` (Dexie transaction rollback evidence):** Uses `withFailOnNthMatchPut(1, new Error('simulated post-delivery-put failure'), ...)` to throw after `db.deliveries.put` inside `recordDeliveryAtomically` during a valid `sole-remaining-batter` handover. Verified real IndexedDB abort rolled back both `db.deliveries` and `db.matches` to exact pre-transaction deep equality (`assert.deepEqual`).
- **Existing `injury` / `unable-to-continue` paths:** Verified passing in both CP-4 test #8 (`applyMembershipChangeAtomically` + `recordDeliveryAtomically`) and CP-5B persistence tests (`tests/common-player-cp5.test.ts`).

---

## 5. Validation Results

| Command / Check | Result |
|---|---|
| `npx tsx --test tests/common-player-cp4.test.ts` | **20/20 passed** (5 suites, 0 failed) |
| `npx tsx --test tests/common-player-cp1.test.ts tests/common-player-cp3.test.ts tests/common-player-cp3b.test.ts` | **87/87 passed** (23 suites, 0 failed) |
| `npx tsx --test tests/common-player-cp5.test.ts` | **16/16 passed** (7 suites, 0 failed) |
| `npx tsx --test tests/*.test.ts` | **292/292 passed** (82 suites, 0 failed) |
| `npm run lint` (`tsc --noEmit`) | **0 errors** |
| `npm run build` (`vite build`) | **Succeeded** |

*(During first test run, 2 new test fixtures failed: C1 asserted `noBalls === 1` with default `noBallPenalty: 0`, and C4 left `openingBowlerId: 'cp1'` while bowling over 1 with `b1`. Fixed both test fixtures cleanly and re-ran all suites above to 100% green.)*

---

## 6. GitHub Sync Status & Panel Instructions

- **Push performed:** No (no `.git`, `gh` CLI, or push credentials in this AI Studio workspace).
- **Remote verification:** Not performed; last verified remote `main` SHA before CP-5B was `484d3303ae45530add3fc4def135371e163f779d`.
- **Complete pending change set to sync via AI Studio GitHub panel (do not force-push):**
  - **CP-5B files (5 files, suggested commit 1 — `feat(cp5b): timeline-filtered selectors and bowler replacement reason UX`):**
    1. `src/components/LiveScoringView.tsx`
    2. `src/components/EditDeliveryModal.tsx`
    3. `src/components/RecentBallsDrawer.tsx`
    4. `tests/common-player-cp5.test.ts` *(includes updated sole-remaining-batter assertion)*
    5. `docs/audit/common-player-cp5b-implementation-report.md`
  - **CP-4 Corrective Follow-up files (5 files, suggested commit 2 — `fix(cp4): enable sole-remaining-batter unfinished-over replacement handover`):**
    1. `src/db/database.ts`
    2. `src/engine/commonPlayer.ts`
    3. `src/engine/scoring.ts`
    4. `tests/common-player-cp4.test.ts`
    5. `docs/audit/common-player-cp4-corrective-follow-up-report.md`
  - *(Keep `docs/audit/cp5_readiness_audit_report.md` intact — already on remote `main`.)*

---

## 7. Remaining Limitations / Notes

- No deployment, Dexie schema migration, or CP-5C implementation was performed.
- Neither CP-4 corrective follow-up nor CP-5B is declared formally closed here; both await owner review and remote sync verification.
- Pre-match `commonPlayerMode: 'explicit'` opt-in and in-match membership management UI (`applyMembershipChangeAtomically`) remain deferred to CP-5C.
