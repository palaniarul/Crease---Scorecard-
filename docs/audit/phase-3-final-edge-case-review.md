# Phase 3 Final Edge-Case Review (Read-Only)

**Project:** Crease Cricket Scorecard PWA  
**Scope:** Read-only code review of Scenarios A and B in `src/utils/backup.ts` and `src/db/database.ts`  
**Files Modified:** None (source files, tests, `package.json`, and IndexedDB/backup schemas untouched)  
**Verdict:** **Both scenarios contain confirmed edge-case bugs** that can cause silent data loss or inconsistent innings state under crafted or divergent `merge` backups. Minimal targeted fixes are recommended before starting Phase 4.

---

## Summary Matrix

| Scenario | Verdict | Can Silently Lose Data or Corrupt State? | Recommended Fix |
| --- | --- | --- | --- |
| **A. Cross-match delivery ID collision** (incoming match wins under `newest`) | **Confirmed Bug (High)** | **Yes — worse than skipping.** `bulkPut` silently **steals** the colliding delivery ID from the unrelated local match (`M_other`), leaving `M_other` incomplete and its `summary` stale (it is never refreshed). The same steal can also happen for a **brand-new** incoming match (`!localMatch`). | Add a pre-flight check in `buildRestorePlan` rejecting the restore atomically if any delivery in `deliveriesToPut` has an existing local `id` belonging to a different `matchId` that is **not** being deleted by `matchIdsToDeleteDeliveries`. |
| **B. Sequence collisions for local-only matches** (deliveries target a local match absent from backup) | **Confirmed Bug (High)** | **Yes.** Individual conflicting deliveries are skipped while non-overlapping deliveries from the same stream are still inserted, **splicing divergent streams together**. Additionally, a same-ID update that changes `sequence` can bypass `localBySeq` and create duplicate sequence numbers. | Never merge deliveries per-ball into a local-only match. Either reject atomically on any conflict/non-append delivery for that `matchId` (recommended to preserve `B2.3` compatibility safely) or require the full parent `Match` record in `payload.matches`. |

---

## Scenario A — Cross-Match Delivery ID Collision

### 1. Exact Code Trace

- **`src/utils/backup.ts`**
  - `validateAndNormalizeBackup` (**lines 855–874**): Checks uniqueness of `delivery.id` and `(matchId, sequence)` **within the incoming backup payload only**. It has no knowledge of local database records.
  - `buildRestorePlan` (**lines 1007–1009**): Builds `existingDeliveriesById = new Map(existing.deliveries.map((d) => [d.id, d]))`.
  - `buildRestorePlan` (**lines 1078–1108**): Loops over `payload.matches`:
    - **New incoming match (`!localMatch`, lines 1084–1090):** Pushes the entire `incomingStream` into `deliveriesToPut` with **no check** against `existingDeliveriesById`.
    - **Conflicting incoming match winning under `newest`/`overwrite` (`takeIncoming === true`, lines 1094–1100):**
      - Calls `shouldTakeIncoming(match.updatedAt, localMatch.updatedAt, policy)` (**line 914–922**).
      - Pushes `match.id` to `matchIdsToDeleteDeliveries` (**line 1097**).
      - Pushes the **entire** `incomingStream` into `deliveriesToPut` (**line 1098**).
      - Adds only `match.id` to `matchIdsToRefresh` (**line 1099**).
      - **Never checks `existingDeliveriesById`** for cross-match `id` ownership!
  - Note: The cross-match guard (`if (localById.matchId !== d.matchId)`) **only** exists inside the local-only-match branch at **lines 1121–1124**, which is skipped for matches in `handledMatchIds` (**line 1112**).

- **`src/db/database.ts`**
  - `restoreBackupPayload` (**lines 287–346**):
    - Line **324**: `await db.deliveries.where('matchId').anyOf(plan.matchIdsToDeleteDeliveries).delete();` deletes local deliveries **only** for winning incoming matches (e.g., `M_target`), leaving unrelated local match `M_other` intact.
    - Line **337**: `await db.deliveries.bulkPut(plan.deliveriesToPut);` writes every delivery by primary key **`id`**. Because IndexedDB `put` replaces any existing row with the same primary key regardless of `matchId`, the incoming delivery for `M_target` **overwrites** the existing row for `M_other` in place.
    - Lines **340–342**: Calls `refreshMatchSummary(matchId, { preserveUpdatedAt: true })` **only** for `plan.matchIdsToRefresh`. `M_other` is **not** in `plan.matchIdsToRefresh`.

### 2. Does It Silently Skip the Delivery and Leave an Incomplete Stream?

No — the **opposite** and more dangerous failure occurs:

1. **Incoming match `M_target`:** Receives its **complete** incoming delivery stream (the colliding delivery is **not** skipped).
2. **Unrelated local match `M_other`:** Silently **loses** the colliding delivery row from IndexedDB (data loss / corruption in a match the user never agreed to modify!).
3. **Stale summary in `M_other`:** Because `M_other` is not refreshed, `M_other.summary`, `M_other.status`, and `M_other.result` continue displaying the old score while its ball-by-ball scorecard and live scoring view lose that delivery permanently.
4. **Same vulnerability applies to:**
   - A conflicting `M_target` winning under `overwrite`.
   - A conflicting `M_target` winning under `newest`.
   - A **new** incoming match (`!localMatch`) that shares a delivery `id` with any existing local match.
   - A case where `M_other` is in the same backup and **loses** to the local copy (kept local).
5. **Non-bug exception:** If `M_other` is in the same backup, **wins** over local, and its incoming stream no longer contains that delivery ID, line **324** deletes the old `M_other` delivery before line **337** writes the `M_target` delivery, so no live conflict remains.

### 3. Minimal Recommended Fix (Scenario A)

Add a single atomic pre-flight check in `buildRestorePlan` (`src/utils/backup.ts`) immediately after both loops populate `deliveriesToPut` and `matchIdsToDeleteDeliveries` (before returning `{ valid: true, ... }`):

```ts
const deletedMatchIds = new Set(matchIdsToDeleteDeliveries);
for (const d of deliveriesToPut) {
  const localById = existingDeliveriesById.get(d.id);
  if (localById && localById.matchId !== d.matchId && !deletedMatchIds.has(localById.matchId)) {
    return {
      valid: false,
      error:
        `Delivery "${d.id}" in match "${d.matchId}" conflicts with an existing delivery ` +
        `belonging to match "${localById.matchId}". Restore aborted to protect both matches.`,
      playersToPut: [],
      teamsToPut: [],
      matchesToPut: [],
      deliveriesToPut: [],
      matchIdsToDeleteDeliveries: [],
      matchIdsToRefresh: [],
      preview: emptyPreview,
    };
  }
}
```

**Why this is minimal and safe:**
- Zero schema or UI architecture changes required.
- `previewBackupRestore` surfaces `plan.error` and automatically disables **Restore Now** in `DataSettingsView`.
- `restoreBackupPayload` throws before executing any clears, deletes, or `bulkPut` calls inside the `rw` transaction, preserving both `M_target` and `M_other` intact.
- Preserves the complete-stream guarantee for `M_target` and prevents silent cross-match delivery theft from `M_other`.

### 4. Targeted Tests to Add (Scenario A)

1. **`merge` + `newest`:** Incoming `M_target` (`updatedAt` newer) includes delivery `id: "d_shared"`, while local `M_other` (absent from backup) already owns `"d_shared"`. Assert `plan.valid === false`, clear error message mentioning `"d_shared"`, `"M_target"`, and `"M_other"`, and no planned writes/deletes.
2. **`merge` + `newest` (new incoming match):** New incoming `M_new` shares `"d_shared"` with local `M_other`. Assert `plan.valid === false`.
3. **`merge` + `overwrite`:** Incoming `M_target` wins while `M_other` is also in backup and kept local (or absent). Assert `plan.valid === false`.
4. **Safe handoff exception:** `M_other` IS in backup, wins, and drops `"d_shared"`, while `M_target` wins and uses `"d_shared"`. Assert `plan.valid === true` (since `M_other`'s old stream is deleted first in `matchIdsToDeleteDeliveries`).

---

## Scenario B — Sequence Collisions for Local-Only Matches

### 1. Exact Code Trace

- **`src/utils/backup.ts`**
  - `validateDeliveryReferences` (**lines 892–912**): In `merge` mode (**line 900**), allows deliveries whose `matchId` is **absent** from `payload.matches` as long as `existingMatchIds.has(d.matchId)` is `true`.
  - `buildRestorePlan` (**lines 1110–1145**): Loops over `incomingDeliveriesByMatch` for any `matchId` not in `handledMatchIds`:
    - Builds `localSequences = new Map(localStream.map((d) => [d.sequence, d]))` (**line 1114**).
    - **Branch 1 — `if (localById)` (lines 1121–1130):**
      - If `localById.matchId !== d.matchId`, skips `d` (**lines 1123–1124**).
      - Else compares `shouldTakeIncoming(d.timestamp, localById.timestamp, policy)` (**line 1125**), pushing **only that individual delivery** `d` into `deliveriesToPut` and setting `matchTouched = true`.
      - **Secondary bug:** This branch **never checks `localBySeq`**! If incoming `d` has the same `id` and same `matchId` as `localById` but a **changed `sequence`** that matches a *different* local delivery (`localBySeq.id !== d.id`), both rows end up with the same `sequence` number in the same match.
    - **Branch 2 — `else if (localBySeq)` (lines 1131–1134):**
      - Increments `conflictingDeliveries` and `deliveriesSkipped` and **silently skips only that single delivery** `d`.
    - **Branch 3 — `else` (lines 1135–1139):**
      - Increments `newDeliveries`, pushes `d` into `deliveriesToPut`, and sets `matchTouched = true`.
    - **Lines 1142–1144:** If *any* delivery in the stream was written, adds `matchId` to `matchIdsToRefresh`.

- **`src/db/database.ts`**
  - `restoreBackupPayload` (**lines 336–342**): Runs `bulkPut(plan.deliveriesToPut)` and refreshes the match summary, **without** deleting or rejecting the rest of the conflicting stream.
  - Because `plan.valid` stays `true`, `DataSettingsView` leaves **Restore Now** enabled and proceeds with the partial merge.

### 2. Can Skipping Individual Deliveries Produce an Incomplete or Inconsistent Innings?

**Yes — confirmed.** Consider local match `local_m1` with local deliveries `seq 1, 2`, and an incoming backup (without `local_m1` in `payload.matches`) containing `seq 1` (different ID), `seq 3`, and `seq 4`:

1. **Divergent stream splicing:** `seq 1` is skipped silently, while `seq 3` and `seq 4` **are written** into `local_m1`. The resulting stream is `[local seq 1, local seq 2, incoming seq 3, incoming seq 4]`.
2. **Causal state corruption:** In Crease's event-sourced scoring engine (`computeInnings`), every delivery depends on the accumulated state of all prior deliveries (striker, non-striker, bowler, free-hit flag, available batters, retired-hurt list, wickets, and over progress). Splicing deliveries from two divergent histories can silently corrupt:
   - Who is on strike or out.
   - Free-hit carryover state.
   - Over ball counts, bowler attribution, and maiden calculation.
   - `match.summary`, `status`, and `result` when `refreshMatchSummary` runs.
3. **In-place duplicate sequence:** Under Branch 1 (`localById`), changing a delivery's `sequence` to collide with another existing delivery's `sequence` is never checked against `localBySeq`, creating duplicate sequence numbers inside `local_m1`.
4. **Silent partial merge UX:** The preview shows counts (`new · conflict`), not that a single match stream is being partially spliced; `Restore Now` remains clickable.
5. **Timestamp causality flaw:** Comparing individual `d.timestamp` against `localById.timestamp` (**line 1125**) does not reflect whole-match editing causality (e.g., an older delivery corrected later with a newer timestamp can invalidate subsequent balls already recorded locally).

### 3. Intended Merge Semantics & Recommended Safe Policy

In Crease, **a match and its ordered delivery stream form one indivisible causal unit** (as established in `B3.2`). Individual deliveries should **not** be selectively skipped or spliced into a match stream.

There are two safe policies depending on whether delivery-only backups for local-only matches must remain supported per `B2.3`:

- **Recommended Policy (Strict Per-Match All-or-Nothing — preserves `B2.3` compatibility):**
  For any incoming delivery batch targeting a local-only match (`!handledMatchIds.has(matchId)`):
  1. Treat the batch as **all-or-nothing** for that `matchId` — never skip individual deliveries while inserting others from the same batch.
  2. Reject the restore atomically (`valid: false`, clear error message) if **any** delivery in that batch:
     - has a `id` belonging to a different local match (`localById.matchId !== d.matchId`), OR
     - collides on `sequence` with a local delivery having a different `id` (`localBySeq && localBySeq.id !== d.id`), OR
     - updates an existing delivery via `localById` (or inserts at `d.sequence <= maxLocalSequence`) — i.e., mutates or back-fills history without providing the parent `Match` record.
  3. Only allow the batch if it is a **pure, non-overlapping append** (`d.sequence > maxLocalSequence` for every delivery in the batch, and no ID collisions) — or, under `policy === 'skip'` when the match already has local deliveries, skip the **entire** batch consistently.
  - **Bonus safeguard:** Even if a partial per-match `skip` option is ever desired, skip the **whole batch** for that `matchId` (never individual balls).
- **Stricter Alternative (Simplest overall):**
  Disallow delivery-only backups without their parent `Match` record in `merge` mode too (requiring every `delivery.matchId` to exist in `payload.matches`). Because Crease's own `exportBackupPayload` always exports complete matches together with their deliveries, this eliminates the entire local-only-match category. Note this would slightly tighten the original `B2.3` wording (`"merge mode: referenced matches may exist in the payload or the existing database"`), so confirm explicitly before adopting it.

### 4. Minimal Recommended Changes & Targeted Tests (Scenario B)

- **Code change (`src/utils/backup.ts`, lines 1110–1145):**
  Replace the per-delivery `for (const d of incomingStream)` merge loop with a batch-level check per `matchId`:
  - Compute `maxLocalSeq = localStream.reduce((max, d) => Math.max(max, d.sequence), 0)`.
  - If any delivery has a cross-match ID collision, a sequence overlap with a different ID, or `d.sequence <= maxLocalSeq` (including same-ID historical mutations without a parent `Match` record), return `{ valid: false, error: ... }` explaining that the match record must be included in the backup to resolve the conflict safely.
  - Also keep the Scenario A pre-flight check across all `deliveriesToPut` so both branches share one guaranteed invariant: **no restore can overwrite another match's delivery ID**.
- **Targeted tests to add (`tests/backup.test.ts`):**
  1. Local-only `local_m1` has `seq 1, 2`; incoming backup (without `local_m1`) has `seq 1` (different ID) + `seq 3, 4`. Assert `plan.valid === false` (no partial splice of `seq 3, 4`!).
  2. Local-only `local_m1` has `seq 1` (`d1`) and `seq 2` (`d2`); incoming updates `d1` with `sequence: 2` (colliding with `d2`). Assert `plan.valid === false` (no duplicate sequence!).
  3. Local-only `local_m1` has `seq 1, 2`; incoming has pure append `seq 3, 4` (no ID collisions). Assert `plan.valid === true`, `deliveriesToPut` contains `[seq 3, seq 4]`, and `matchIdsToRefresh` contains `['local_m1']`.
  4. *(Optional, if strict alternative is approved):* Any delivery targeting a local-only match returns `plan.valid === false`.

---

## Minor Additional Observation

- In `src/utils/backup.ts` (**line 1125**), when a local-only match receives a delivery with the same `id`, `shouldTakeIncoming` compares `d.timestamp` vs `localById.timestamp`, whereas `payload.matches` compares `match.updatedAt`. Adopting the recommended batch-level rule for Scenario B eliminates that inconsistency as well.
- Current test `tests/backup.test.ts` (`"prevents sequence and cross-match id collisions for deliveries targeting local-only matches"`) explicitly asserts the current partial-skip behavior (`deliveriesToPut: ['d_new_seq3']`, `deliveriesSkipped: 2`). If the recommended atomic-reject policy is approved, that test should be updated to assert `plan.valid === false`.

---

## Confirmation

- **Read-only review complete.**
- **No source files, tests, `package.json`, or database schemas were modified.**
- **Stopped after saving `docs/audit/phase-3-final-edge-case-review.md`.**
