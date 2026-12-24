# Common Player — CP-4 Transactional Runtime Integration Readiness Audit

**Status:** Read-only readiness audit complete (awaiting owner scope confirmation before implementation)  
**Audit Date:** 2026-12-23  
**Accepted Prior Stages (preserved unchanged):** CP-1, CP-2 (Backup Schema v4), CP-3A (core scoring engine integration & hardening), CP-3B-1 (reconstruction correctness), CP-3B-2 (team-wise career statistics & diagnostics)

---

## 1. Repository, Branch & Workspace Baseline

| Item | Verified Value |
| --- | --- |
| **Repository** | `https://github.com/palaniarul/Crease---Scorecard-` |
| **Branch** | `main` |
| **Remote HEAD SHA** | `bf35e5ad7a497d04bbb545844bfd45db9829eb05` (`feat(stats): add team-wise career stats and match diagnostics`, `2026-12-24T07:02:19Z`) |
| **Workspace Parity** | **100/100** remote Git blobs matched local workspace files byte-for-byte (0 mismatches, 0 missing, 0 extra) |
| **Database Schema** | Dexie v2 (`CreaseCricketDB`) — no schema bump required for CP-4 |
| **Environment Limitation** | Workspace shell has no `.git` metadata, `gh` CLI, or Git push credentials; verification used read-only public GitHub API inspection |

---

## 2. Audit Scope & Governance

This audit establishes the safest, smallest implementation path for **CP-4 transactional runtime integration**. Only read-only inspections were performed; no source files, tests, database schemas, user data, commits, pushes, or deployments were modified or executed. Accepted CP-1, CP-2, CP-3A, and CP-3B design decisions are preserved as-is.

---

## 3. Confirmed Existing Architecture & Reusable Patterns

### 3.1 Dexie Transaction & Concurrency Patterns
- **Standard atomic boundary:** `db.transaction('rw', [db.matches, db.deliveries], ...)` is already used across `src/components/LiveScoringView.tsx` (`recordDelivery`, `handleUndo`, `handleReopenDeclaredInnings`, `handleRollbackSecondInnings`, `handleSaveMatchRules`, `handleStartSecondInnings`, `handleDeclareInnings`, `handleAbandonMatch`, `handleSaveEditedBall`, `handleDeleteEditedBall`), `src/components/MatchSetupView.tsx`, and `src/db/database.ts`.
- **Existing read-validate-write reference pattern:** `handleSaveEditedBall` (`LiveScoringView.tsx:982–1059`) and `handleDeleteEditedBall` (`LiveScoringView.tsx:1099–1179`) read `latest` match and `allLatest` deliveries inside the `rw` transaction, validate via `reconstructInningsDeliveries`, return `{ status: 'error', message }` before any write on blocking errors, and surface the error via `editBallError` and `flashNotice`.
- **UI write serialization:** `runExclusiveWrite` (`LiveScoringView.tsx:274–293`) prevents overlapping async writes and formats storage errors via `getDatabaseErrorMessage`.
- **Sequence allocation:** `getNextMatchDeliverySequence(matchId)` (`src/db/database.ts:154–161`) allocates monotonic sequence numbers inside an `rw` transaction.
- **Summary refresh safety (M1):** `refreshMatchSummary(matchId)` (`src/db/database.ts:163–271`) already passes `{ match }` to both `computeInnings` calls inside the caller's transaction, and refuses to overwrite summary, status, result, or target when either innings has `hasBlockingValidationErrors === true`.

### 3.2 Pure CP-1 / CP-3 Helpers Ready for Runtime Wiring
All of the following are implemented and exported, with **zero runtime UI/transaction callers in `src/` today** (confirmed via grep):

- **`src/engine/commonPlayer.ts`:**
  - `isCommonPlayerEnabled`
  - `countBowledDeliveries`
  - `getMembershipStateAtDeliveryCount`
  - `getEligibleRosterForSideAtDeliveryCount`
  - `getBowlerLegalBallsForSide`
  - `computeMaxWicketsFromConfig`
  - `resolveFrozenMaxWickets`
  - `validateCommonPlayerDeliveryEligibility`
  - `validateMembershipChangeAgainstActiveRoles`
- **`src/engine/scoring.ts`:**
  - `computeInnings(..., { match })`
  - `reconstructInningsDeliveries(..., { match })`
  - `isLegalDelivery`
  - `isNonDeliveryMatchEvent`

---

## 4. Confirmed Gaps Requiring CP-4 Integration

### Gap 1 — `recordDelivery` Trusts Stale Closure State & Does Not Revalidate CP Eligibility
- **Location:** `src/components/LiveScoringView.tsx:325–386`
- **Confirmed behavior:**
  - Inside `db.transaction('rw', [db.matches, db.deliveries], ...)`, `recordDelivery` fetches only `latest` match and `existingCount` — it does **not** load `allLatest` deliveries or recompute authoritative innings state.
  - It trusts stale React closure values (`effStrikerId`, `effNonStrikerId`, `effBowlerId`, `isSwapped`, `activeInningsNumber`, `activeInnings.awaitingNewBatter`, `activeInnings.awaitingBatterEnd`).
  - It performs zero `validateCommonPlayerDeliveryEligibility` checks before calling `db.deliveries.put(event)`.
  - It does not persist `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason`.
- **Silent-commit hazard:** `refreshMatchSummary` returns `match` without throwing on `hasBlockingValidationErrors` (`src/db/database.ts:223–225`). Therefore, an invalid delivery written by `recordDelivery` **stays persisted in IndexedDB** and reports `'saved'` while leaving summary/status/result stale.

### Gap 2 — UI Scoring, Edit, and Delete Call Paths Omit `match` Context
Passing `{ match }` / `{ match: latest }` is required for CP-1/CP-3 validation, `membershipHistory` replay, and frozen `maxWicketsAtStart`:
- `src/components/LiveScoringView.tsx:98, 113` — live `computeInnings` memos omit `{ match }`.
- `src/components/LiveScoringView.tsx:432` — delete-from-drawer `reconstructInningsDeliveries` preview omits `match`.
- `src/components/LiveScoringView.tsx:1012, 1023` — `handleSaveEditedBall` omits `{ match: latest }` on Innings 1 `computeInnings` and `match: latest` on `reconstructInningsDeliveries`.
- `src/components/LiveScoringView.tsx:1121, 1132` — `handleDeleteEditedBall` omits `{ match: latest }` on Innings 1 `computeInnings` and `match: latest` on `reconstructInningsDeliveries`.
- `src/components/EditDeliveryModal.tsx:113` — live edit preview `reconstructInningsDeliveries` omits `match`.
- `src/components/ScorecardView.tsx:50, 65` — read-only `computeInnings` memos omit `{ match }`.

### Gap 3 — No Transactional Membership-Change Flow Exists in `src/`
- `validateMembershipChangeAgainstActiveRoles` has zero callers outside tests.
- No helper or UI path currently appends `MatchMembershipEvent` entries or coordinates forced-exception replacement-bowler selection atomically inside `db.transaction('rw', [db.matches, db.deliveries], ...)`.

### Gap 4 — Delivery Builder & Sanitizer Omit CP Fields
- **`buildRecordedDeliveryEvent`** (`src/utils/scoringUi.ts:541–591`) has no parameters for `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason`.
- **`stripDerivedDeliveryFields`** (`src/utils/scoringUi.ts:343–395`) does not sanitize empty/whitespace `battingSideId`/`bowlingSideId` or unused `bowlerReplacementReason`. Because `resolveDeliverySides` (`src/engine/commonPlayer.ts:590–621`) treats `""` as an explicit error (`invalid-explicit-sides`) rather than absent, blank strings must never be persisted.

### Gap 5 — Innings-Start Paths Do Not Freeze `maxWicketsAtStart`
- **`MatchSetupView.tsx:314–322`** (Innings 1) does not compute or store `inningsMeta[1].maxWicketsAtStart`.
- **`LiveScoringView.tsx:854–863`** (`handleStartSecondInnings`, Innings 2) does not compute or store `inningsMeta[2].maxWicketsAtStart`, and uses stale React `inn1.totalRuns` and `inn2Sides` instead of recomputing from `latest` + `db.deliveries` inside the `rw` transaction.

### Gap 6 — Selector Lists Use Static Rosters & Lack Hard Bowler Guards
- `LiveScoringView.tsx` reads static `activeSides.*.playerIds` for Innings 2 opener selects (`:1696–1732`), fielder select (`:2183`), and bowler sheet (`:2298–2332`).
- In the bowler sheet, previous-over and quota-capped bowlers are styled `opacity-50` only — clicking them still sets `pendingBowlerId`.
- `EditDeliveryModal.tsx` reads static `sides.*.playerIds` (`:572, 598, 616, 725, 746`).
- No `bowlerReplacementReason` state or propagation exists in `LiveScoringView.tsx` or `EditDeliveryModal.tsx`.

---

## 5. Critical Correctness Risks & Design Constraints

1. **Unfinished-over bowler trap (confirmed in `src/engine/scoring.ts:1777–1781`):**  
   On the final legal ball of an over, `computeInnings` sets `lastOverBowlerId = currentBowlerId` and `awaitingNewBowler = true` **without clearing `currentBowlerId` to `null`**. CP-4 MUST derive:
   ```ts
   const currentUnfinishedOverBowlerId =
     !inn.awaitingNewBowler && inn.currentOverBalls.length > 0 ? inn.currentBowlerId : null;
   ```
   Never pass `inn.currentBowlerId` unconditionally as an unfinished-over commitment.

2. **Forced mid-over replacement metadata requirement (confirmed in `src/engine/scoring.ts:1156–1193`):**  
   When a mid-over replacement bowler replaces a bowler who entered batting, `computeInnings` emits blocking error `missing-replacement-reason` unless `event.manualBowler === true` AND `event.bowlerReplacementReason` is one of `'sole-remaining-batter' | 'injury' | 'unable-to-continue'`.

3. **Validate-before-write (never rely on `refreshMatchSummary` to reject):**  
   All delivery and membership validation MUST execute on the authoritative transaction snapshot **before** `db.deliveries.put` or `db.matches.put` (or throw inside the `rw` transaction to roll back).

4. **Preserve append-only classification semantics:**  
   Mid-match promotions MUST append `{ action: 'promote-common', effectiveAfterDeliveryCount: k }` to `match.membershipHistory` — **never** mutate `match.commonPlayerIds` after match start. Compute `k` via `countBowledDeliveries(allPrior, isNonDeliveryMatchEvent)` (includes wides/no-balls; excludes non-delivery match events).

5. **Fail-closed quota count requirement (confirmed in `src/engine/commonPlayer.ts:1134–1156`):**  
   When `maxOversPerBowler >= 0`, CP-4 must compute `replacementBowlerLegalBallsForSide` as a finite non-negative integer via `getBowlerLegalBallsForSide(latest, allLatest, replacementId, bowlingSideId, isLegalDelivery)`; missing/invalid values fail closed with `replacement-bowler-quota-count-invalid`.

6. **Independent active-fielding protection (confirmed in `src/engine/commonPlayer.ts:1161–1168`):**  
   A forced bowling replacement never silently clears `activeFielderId`. Only pass `activeFielderId` when a fielding event is actively being applied, or validate the fielding transition explicitly.

7. **Unfinished-over continuity already supported by `computeInnings` (confirmed in `src/engine/scoring.ts:1744–1774`):**  
   `overMap` preserves `overNumber` and completed deliveries' `bowlerId`, records distinct bowlers in `over.bowlerIds`, and automatically suppresses maiden credit when `over.bowlerIds.length > 1`.

8. **Legacy / non-CP preservation:**  
   When `!isCommonPlayerEnabled(latest)`, CP-4 must not write unsolicited `commonPlayerMode`, `commonPlayerIds`, `membershipHistory`, or auto-classify overlapping rosters. (Note: `validateMembershipChangeAgainstActiveRoles` still validates replacement roster eligibility unconditionally if invoked.)

9. **Undo across a membership boundary (`LiveScoringView.tsx:463–516`):**  
   `handleUndo` deletes the last delivery without modifying `match.membershipHistory`. **Confirmed replay behavior:** membership events whose `effectiveAfterDeliveryCount` exceeds the reduced delivery count are treated as future events and ignored until deliveries reach that count again. *(Assumption/design note: keeping `membershipHistory` intact preserves append-only history without silent data loss; confirm with owner whether undo should show a notice when crossing a membership event boundary.)*

---

## 6. Smallest Safe Implementation Scope

Keep transaction orchestration inside `src/db/database.ts` (alongside `refreshMatchSummary` and `getNextMatchDeliverySequence`) so both UI callers and `fake-indexeddb` tests exercise the exact same atomic transactions directly without React coupling.

| File | Minimal Authorized Scope |
| --- | --- |
| **`src/db/database.ts`** | Add atomic `db.transaction('rw', [db.matches, db.deliveries], ...)` helpers:<br>• **`recordDeliveryAtomically(...)`**: reads `latest` + `allLatest`, computes authoritative innings state with `{ match: latest }`, checks rules + `validateCommonPlayerDeliveryEligibility` against `countBowledDeliveries` **before** persisting, attaches explicit `battingSideId`/`bowlingSideId` (CP mode) and `bowlerReplacementReason` (when present), sets `rulesLockedAt` on ball 1, calls `refreshMatchSummary`, returns typed `{ status: 'saved' | 'abandoned' | 'rule-blocked' | 'validation-blocked', error?, issues? }`.<br>• **`applyMembershipChangeAtomically(...)`**: reads `latest` + `allLatest`, computes `k`, active roles (`strikerId`, `nonStrikerId`, properly gated `currentUnfinishedOverBowlerId`, `activeBowlerId`, `bowlingSideId`, `remainingEligibleBatters`), `replacementBowlerLegalBallsForSide`, and `lastOverBowlerIdForSide`; validates via `validateMembershipChangeAgainstActiveRoles`; atomically appends event(s) (e.g., `promote-common` + `add-side` pair; never mutates `match.commonPlayerIds` mid-match); leaves deliveries and unfinished over intact.<br>• **`startSecondInningsAtomically(...)`** *(recommended minimal helper)*: recomputes `inn1` with `{ match: latest }` and freezes `inningsMeta[2].maxWicketsAtStart` inside the `rw` transaction. |
| **`src/utils/scoringUi.ts`** | Extend `buildRecordedDeliveryEvent` with optional `battingSideId`, `bowlingSideId`, `bowlerReplacementReason`. Update `stripDerivedDeliveryFields` so empty/whitespace side strings are never persisted and `bowlerReplacementReason` is kept only when non-empty. |
| **`src/components/LiveScoringView.tsx`** | Pass `{ match }` / `{ match: latest }` to all `computeInnings` and `reconstructInningsDeliveries` calls (`:98, 113, 432, 1012, 1023, 1121, 1132`). Route `recordDelivery` through `recordDeliveryAtomically` and surface blocking validation errors safely via `flashNotice` while keeping sheets open (`shouldCloseSheetAfterSave`). Route Innings 2 start through `startSecondInningsAtomically` (or freeze `maxWicketsAtStart` inside the transaction). Pass explicit `bowlerReplacementReason` only on forced mid-over replacement. |
| **`src/components/EditDeliveryModal.tsx`** | Pass `match` to `reconstructInningsDeliveries` (`:113`) so live edit previews match transactional save validation. |
| **`src/components/MatchSetupView.tsx`** | Compute and persist `inningsMeta[1].maxWicketsAtStart` via `computeMaxWicketsFromConfig` at match creation (leaving non-CP matches in legacy mode). |
| **`src/components/ScorecardView.tsx`** | *(Optional minimal parity)* Pass `{ match }` to `computeInnings` (`:50, 65`). |
| **`tests/common-player-cp4.test.ts`** *(new)* | Focused transactional tests against real Dexie / `fake-indexeddb`. |

### Confirmed vs. Assumption Boundary (Owner Input Needed Before CP-4 Implementation)
- **Confirmed:** All DB transaction gaps, missing `{ match }` parameters, `currentBowlerId` end-of-over behavior, `missing-replacement-reason` requirement, `stripDerivedDeliveryFields` gap, and `maxWicketsAtStart` omission are directly verified in current source.
- **Assumption / Scope Question:** Whether CP-4 should stay strictly at **transactional DB helpers + existing scoring/edit/delete/innings-start caller integration** (recommended — leaving full scorer-facing roster/membership UI controls and `teamStats`/`excludedMatches` display for CP-5), or include minimal in-match membership-change UI controls inside `LiveScoringView.tsx`.

---

## 7. Focused CP-4 Test Matrix (`tests/common-player-cp4.test.ts`)

1. **Stale-UI rejection inside `rw` transaction:** Player deactivated/removed in DB after UI read, wrong-side eligibility, simultaneous bat/bowl, previous-over bowler, and per-team quota exceeded all fail before write, leave `db.matches` and `db.deliveries` unchanged, and return structured blocking errors.
2. **Valid CP delivery persistence:** Persists explicit `battingSideId`/`bowlingSideId` (and `bowlerReplacementReason` on forced replacement), sets `rulesLockedAt` on delivery #1, and refreshes summary atomically.
3. **Membership change atomicity & rollback:** Ordinary `remove`/`deactivate-side` on active batter, active bowler, or unfinished-over bowler is rejected with zero DB change; forced exception succeeds only with explicit eligible replacement passing quota, previous-over, and non-simultaneous checks; thrown persistence/validation error rolls back completely.
4. **Mid-over replacement continuity & attribution:** Completed deliveries preserve original `bowlerId`; unfinished `overNumber` and legal-ball count continue without restart; wides/no-balls increment `effectiveAfterDeliveryCount` while non-delivery retirements do not; `over.bowlerIds` tracks both bowlers and suppresses maiden credit.
5. **Per-team quotas & frozen `maxWicketsAtStart`:** Quotas are strictly independent per `bowlingSideId`; `maxWicketsAtStart` is frozen on Innings 1 and Innings 2 creation and unaffected by subsequent membership events; mid-match `promote-common` never mutates `match.commonPlayerIds`.
6. **Edit & delete transactional parity:** Editing/deleting with `{ match: latest }` blocks invalid CP changes without partial updates (including Innings 1 recalculation for Innings 2 edits/deletions).
7. **End-of-over vs. unfinished-over distinction:** After a legal final ball of an over (`awaitingNewBowler === true`), `currentBowlerId` is not treated as an unfinished-over commitment when evaluating membership changes.
8. **Legacy / non-CP parity:** Legacy matches record, edit, delete, undo, start Innings 2, and refresh summaries identically with zero unsolicited CP metadata written.
