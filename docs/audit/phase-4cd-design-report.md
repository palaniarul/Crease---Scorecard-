# Crease Cricket Scorecard PWA — Combined Phase 4C/4D & Match Rules Design Report

**Date:** 2026-12-20  
**Mode:** Design-Only Technical Planning (no source files, tests, `package.json`, IndexedDB schema, or backup schema modified)  
**Baseline:** Phases 1, 2, 3, 4A, and 4B (including Phase 4B targeted review corrections; 86/86 tests passing, TypeScript 0 errors, Vite build succeeding)  
**Current Schemas:** IndexedDB v2 (`CreaseCricketDB`, native version `20`) · Backup JSON v2  
**Repository:** `Crease---Scorecard-`

---

## 1. Executive Summary

This report defines the complete, implementation-ready technical design for the combined **Phase 4C** (delivery reconstruction, expanded Edit Ball modal, mobile Recent Balls drawer), **Phase 4D** (undo after declared innings, empty 2nd-innings rollback, retired-hurt partnership policy options, full lifecycle state consistency), and the **new Match Rules / Match Settings screen** (per-match configurable rules locked after the first delivery, preserved across JSON backup/restore and mid-match device handover).

### Headline Architectural Conclusion

**Delivery reconstruction and configurable Match Rules MUST be designed together — even though they are implemented in small sequential checkpoints.**

1. **Reconstruction depends directly on `MatchConfig` and `DeliveryEvent`:** Replaying an innings after editing or deleting an earlier ball computes legal-ball counts, over boundaries, strike rotation, Free Hit propagation, simultaneous no-ball runs, overthrows, penalty runs, wicket validity, and innings completion. Designing reconstruction without the final optional `DeliveryEvent` / `MatchConfig` shape would require reworking the replayer immediately afterward.
2. **Intentional user decisions must become durable on `DeliveryEvent`:** Today, `LiveScoringView` holds `manualSwapForSeq`, `pendingBatterId`, and `pendingBowlerId` purely in React state, and `recordDelivery()` stamps the resulting `strikerId`, `nonStrikerId`, and `bowlerId` onto *every* delivery indiscriminately. As a result, the engine cannot distinguish an intentional manual strike swap or mid-over bowler change from auto-computed continuity. Persisting minimal optional intent flags (reusing the already-existing, already-backup-validated `swapStrikeBefore?: boolean` plus lightweight optional flags) solves reconstruction deterministically **without** needing a separate event-sourcing table or IndexedDB schema migration.
3. **Zero IndexedDB migration needed:** Dexie v2 (native IndexedDB version `20`) already indexes every query key needed (`id`, `matchId`, `[matchId+inningsNumber]`, `[matchId+inningsNumber+sequence]`, `strikerId`, `bowlerId`, `timestamp`). Adding optional fields on `Match.config` and `DeliveryEvent` requires **no IndexedDB schema version bump**.
4. **Backup schema trade-off:** Adding optional backward-compatible fields can stay on backup JSON **v2** (if old builds may ignore unknown fields — though note current `backup.ts` reconstructs clean objects and strips unknown properties on import), OR bump to **v3** (explicitly accepting v1, v2, and v3 with migration defaults) so older v2 apps fail loudly instead of silently dropping custom match rules during a mid-match handover. Both options are detailed in Section 8 and surfaced for your decision in Section 13.

---

## 2. Current Architecture Findings

### 2.1 Files Inspected

- `docs/audit/phase-4-read-only-audit.md`
- `docs/audit/phase-4a-implementation-report.md`
- `docs/audit/phase-4b-implementation-report.md`
- `src/types/cricket.ts`
- `src/engine/scoring.ts`
- `src/db/database.ts`
- `src/db/seed.ts`
- `src/components/LiveScoringView.tsx`
- `src/components/MatchSetupView.tsx`
- `src/components/ScorecardView.tsx`
- `src/components/DataSettingsView.tsx`
- `src/utils/scoringUi.ts`
- `src/utils/backup.ts`
- `src/utils/recovery.ts`
- `src/App.tsx`

### 2.2 Key Codebase Discoveries

| Area | Current State (Exact Location) | Implication for Design |
| --- | --- | --- |
| **Unused `swapStrikeBefore` field** | `src/types/cricket.ts:108` declares `swapStrikeBefore?: boolean`, and `src/utils/backup.ts:747,768` already validates and preserves it. Neither `scoring.ts` nor `LiveScoringView.tsx` reads or writes it. | Ready-made, backward-compatible hook to persist intentional `Swap` button clicks. |
| **Unconditional lineup overrides on replay** | `src/engine/scoring.ts:407–455` treats every delivery's `strikerId`, `nonStrikerId`, and `bowlerId` as hard overrides (except non-delivery events for `bowlerId`, fixed in Phase 4B). | Root cause of **F4-B1**: editing ball 1 `0 → 1` is immediately undone by ball 2's frozen `strikerId`. |
| **Transient UI state never persisted** | `LiveScoringView.tsx:103–105` holds `manualSwapForSeq`, `pendingBatterId`, and `pendingBowlerId` in React state only. | Manual swaps and mid-over bowler picks vanish on reload before a ball is recorded, and leave no intent marker once recorded. |
| **Unused `extras.penalties` bucket** | `src/types/cricket.ts:200` and `src/engine/scoring.ts:363,477` already include `penalties: 0` in `ExtrasBreakdown.total`. | Penalty runs already fit cleanly into `ExtrasBreakdown` and scorecard totals. |
| **Existing `MatchConfig` rules** | `src/types/cricket.ts:40–52` already supports `oversPerInnings`, `ballsPerOver`, `playersPerSide`, `lastManBatting`, `widePenalty`, `noBallPenalty`, `reballWides`, `reballNoBalls`, `freeHitOnNoBall`, and `maxOversPerBowler`. | Half of the Match Rules requirement already exists in `MatchConfig` and `scoring.ts`! |
| **No-ball penalty default discrepancy** | `MatchSetupView.tsx:51,255` and `src/db/seed.ts:84` default `noBallPenalty` to **`1`**. Section 5.2 of the brief specifies default **`0`**. | **Requires explicit approval** (Section 13) before changing the default for new matches. |
| **Existing `playersPerSide` validation mismatch** | `MatchSetupView.tsx:252,713` allows `1..15`, while `src/utils/backup.ts:355` requires `2..30`. | A 1-player casual `lastManBatting` match created in setup would fail backup import validation! Must align bounds. |
| **Hardcoded `6` in career stats** | `src/engine/scoring.ts:1082–1083` calls `formatOvers(st.legalBallsBowled, 6)` and `calculateEconomy(..., 6)` regardless of per-match `ballsPerOver`. | Documented quirk for non-6-ball matches (e.g., 5-ball/8-ball overs); note for Phase 4D/5 awareness. |
| **Strict allow-list stripping in `backup.ts`** | `validateMatchConfig` (`backup.ts:398–410`) and `validateDelivery` (`backup.ts:753–769`) rebuild clean objects, silently dropping any unrecognized properties on import. | **Every** new optional property on `MatchConfig`, `DeliveryEvent`, or `WicketInfo` MUST be added to `backup.ts` validators. |
| **Sequence allocation & uniqueness** | `database.ts:149–156` allocates match-wide monotonic `sequence` (`1..N`); `backup.ts:864` rejects duplicate `${matchId}::${sequence}`. | Deletions leave harmless gaps (`1, 2, 4`), which `computeInnings` sorts properly; reconstruction must preserve existing `id` and `sequence` values. |
| **Compound index already present** | `database.ts:94` defines `[matchId+inningsNumber+sequence]` on `deliveries`. | Fast ordered innings queries already exist without any DB version bump. |
| **Undo skips `declared` / `endedAt`** | `LiveScoringView.tsx:320–356` deletes the last delivery in `activeInningsNumber` but never clears `inningsMeta[n].declared` or `endedAt`. | Root cause of **F4-C1**. |
| **Undo hits dead end on empty innings 2** | `LiveScoringView.tsx:98` sets `activeInningsNumber = match.inningsMeta[2] ? 2 : 1`; when innings 2 has 0 balls, `handleUndo` returns `'empty'`. | Root cause of **F4-C2**. |
| **Abandoned-match guards already solid** | Phase 4B guards all 7 Dexie write transactions in `LiveScoringView.tsx` with `if (!latest || !isMatchWritable(latest.status))`, and `refreshMatchSummary` preserves `status === 'abandoned'`. | Must be preserved verbatim on every new mutation path. |
| **Mobile Recent Balls hidden** | `LiveScoringView.tsx:919` uses `hidden lg:block` and caps desktop view at `.slice(0, 12)`. | Root cause of **F4-B6**: mobile users cannot edit balls from prior overs. |
| **`ScorecardView` `selectedInnings` pin** | `ScorecardView.tsx:30,64` uses `useState(match.inningsMeta[2] ? 2 : 1)` with safe fallback `selectedInnings === 2 && inn2 ? inn2 : inn1`. | Already handles rollback cleanly on render; can also deduplicate `didNotBat` via `Set` (`F4-D7`). |
| **`Swap` enabled with 1 batter** | `LiveScoringView.tsx:1206–1214` leaves `Swap` clickable even when `!effNonStrikerId` (`F4-D8`). | Easy fix alongside `swapStrikeBefore` persistence. |
| **2nd-innings chase card hides Extras/This ov** | `LiveScoringView.tsx:775–799` replaces Extras/`This ov` with chase target line (`F4-D6`). | Easy addition while updating scoreboard layout. |
| **Cross-innings UI editing** | `LiveScoringView` currently only lists deliveries from `activeInningsNumber`. | Editing 1st-innings deliveries while in 2nd innings should be reachable from the Recent Balls drawer (with innings toggle) so F4-B5 works end-to-end in UI. |
| **`run-out` comment clarity** | `src/engine/scoring.ts:635` has a confusing tentative comment though the logic is correct (`F4-D9`). | Clean up comment when touching `scoring.ts`. |

---

## 3. Phase 4C Design — Reconstruction, Expanded Edit Ball & Mobile Drawer

### 3.1 Delivery Reconstruction Engine (Audit Finding: F4-B1)

#### 1. Existing Implementation & Files
- `src/engine/scoring.ts` (`computeInnings`, lines 293–891)
- `src/components/LiveScoringView.tsx` (`recordDelivery`, `handleSaveEditedBall`, `handleDeleteEditedBall`, `handleUndo`, lines 239–356, 594–674)
- `src/db/database.ts` (`refreshMatchSummary`, lines 158–247)
- `src/types/cricket.ts` (`DeliveryEvent`, lines 89–111)

#### 2. Exact Problem Being Addressed
Editing or deleting delivery *k* leaves deliveries *k+1..N* with frozen `strikerId`, `nonStrikerId`, and `bowlerId` values computed under the old history. When `computeInnings` replays the innings, lines 407–455 unconditionally overwrite the simulated crease state with those stale stored IDs. This corrupts:
- Strike rotation after changing odd ↔ even runs or wide/no-ball running extras.
- Over boundaries and bowlers after changing legal ↔ illegal deliveries.
- Incoming batter continuity after deleting, adding, or changing a wicket or retirement event.
- Free Hit propagation after inserting, removing, or converting a `no-ball` (note: derived `isFreeHit` is already stripped on save per Phase 4B F4-B3, so replay handles Free Hit dynamically — **except** when a Free Hit change turns a previously valid downstream wicket into a disallowed dismissal or vice versa!).
- Partnerships, fall of wickets, maidens, economy, and innings completion.

#### 3. Proposed Solution: Intent-Preserving Deterministic Reconstruction

**Core Principle:** Separate *derived state* (recomputed from delivery 1 forward) from *intentional manual user decisions* (preserved as explicit optional flags on the `DeliveryEvent` where the decision took effect).

##### Durable Representation of Intentional User Decisions
When `recordDelivery()` saves a new event (or when Edit Ball explicitly edits a player assignment), record only the decisions the user intentionally made:

| User Decision | Existing Representation | Proposed Durable Marker (Optional, Backward-Compatible) |
| --- | --- | --- |
| Manual `Swap` button before a ball | Transient React `manualSwapForSeq` (lost on save/reload) | Reuse existing `event.swapStrikeBefore?: boolean` (already in `types/cricket.ts:108` & `backup.ts:747`). When `true`, swap simulated `strikerId` ↔ `nonStrikerId` before processing this event. |
| Mid-over bowler change or chosen opening bowler of new over | Transient React `pendingBowlerId` (overwrites `event.bowlerId`) | Add `event.bowlerChangeReason?: 'new-over' \| 'mid-over' \| 'edit'` (or minimal `event.manualBowlerId?: string` — recommendation: `event.manualBowler?: boolean`, meaning `event.bowlerId` was explicitly chosen by the user for this ball, distinct from auto-continuing the same bowler). Wait — distinguishing `'new-over'` vs `'mid-over'` is even cleaner: `manualBowler?: boolean` **on any delivery where `pendingBowlerId` was explicitly chosen**! When a legal ball shifts across an over boundary: if `event.manualBowler` is `true` and was a mid-over replacement, reconstruction flags a **confirmation prompt** rather than silently guessing. |
| Incoming batter after wicket or retirement | Either `wicket.nextBatterId` (if picked in Wicket sheet) or `pendingBatterId` stamped into next delivery's `strikerId`/`nonStrikerId` | Always store chosen batter in `wicket.nextBatterId` when known at wicket time; when chosen later via Batter sheet (`"Choose later"`), store `event.incomingBatter?: { playerId: string; end: 'striker' \| 'non-striker' }` (or backfill `manualStrikerId` / `manualNonStrikerId` + `end`). Better yet, **single clean optional object** `event.lineupOverrides?: { swapStrike?: boolean; bowler?: boolean; batter?: { id: string; end: 'striker' \| 'non-striker' } }` OR keep flat optional fields matching existing style (`swapStrikeBefore?: boolean`, `manualBowler?: boolean`, `manualIncomingBatterId?: string`, `manualIncomingBatterEnd?: 'striker' \| 'non-striker'`). Flat optional fields match `backup.ts` and `scoring.ts` conventions best — see Section 6! |
| Returning retired-hurt batter | Implicitly appears in `event.strikerId` or `event.nonStrikerId` | Also captured by `manualIncomingBatterId` + `manualIncomingBatterEnd` when selected from the Batter sheet (where retired-hurt players appear in `availableBatters`). |
| Legacy events recorded before Phase 4C (no intent flags) | Only `strikerId`, `nonStrikerId`, `bowlerId`, `wicket.nextBatterId` | Reconstruction uses **strict non-destructive inference** (below) and asks the scorer to confirm whenever an inferred change looks like a manual decision (e.g., unexplained mid-over bowler switch or unexplained batter swap). |

##### Exact Deterministic Reconstruction Algorithm (`reconstructInningsDeliveries`)

Add a pure function in `src/engine/scoring.ts`:

```ts
export interface ReconstructionIssue {
  code:
    | 'ambiguous-legacy-swap'
    | 'ambiguous-legacy-bowler-change'
    | 'orphaned-incoming-batter'
    | 'dismissed-batter-reappears'
    | 'free-hit-invalidates-downstream-wicket'
    | 'over-boundary-bowler-conflict'
    | 'bowler-consecutive-overs'
    | 'bowler-max-overs-exceeded'
    | 'delivery-after-innings-complete'
    | 'missing-batter-or-bowler'
    | 'disallowed-rule-violation';
  deliveryId: string;
  sequence: number;
  message: string;
  severity: 'warning' | 'confirm' | 'error';
  suggestedResolution?: string;
}

export interface ReconstructionResult {
  /** Reconstructed raw events for this innings (derived `isFreeHit` stripped) */
  events: DeliveryEvent[];
  /** Delivery IDs whose stored strikerId/nonStrikerId/bowlerId actually changed */
  changedDeliveryIds: string[];
  /** Computed innings snapshot after reconstruction */
  computed: ComputedInnings;
  /** Issues requiring scorer notice, confirmation, or blocking save */
  issues: ReconstructionIssue[];
  /** True if save can proceed automatically without asking the scorer */
  canAutoApply: boolean;
}
```

**Step-by-step replay for `events` sorted by `(sequence, timestamp)`:**

1. **Initialize crease state** from `meta` (`openerStrikerId`, `openerNonStrikerId`, `openingBowlerId`, `lastOverBowlerId = null`, `awaitingNewBowler = false`, `awaitingNewBatter = false`, `awaitingBatterEnd = undefined`, `nextBallIsFreeHit = false`, `outPlayers = Set`, `retiredHurtPlayers = Set`, `legalBalls = 0`, `wickets = 0`, `totalRuns = 0`).
2. **For each event `ev` in sequence order:**
   - **Pre-edit / non-touched check:** If `ev` is a **non-delivery match event** (`retired-hurt`, `retired-out`, `timed-out`):
     - Do **not** alter `currentBowlerId` or `awaitingNewBowler` (preserving the Phase 4B fix!).
     - Keep `strikerId` / `nonStrikerId` from simulated crease (applying `ev.swapStrikeBefore` if set).
     - Validate `ev.wicket.dismissedPlayerId` is currently on the crease (not already in `outPlayers`). If not → emit `dismissed-batter-reappears` / `error`.
   - **Check innings-already-complete:** If simulated `isComplete` was already `true` before `ev` (e.g., editing an earlier ball from `1` → `6` caused target chased or overs completed early):
     - Do **not** silently delete downstream deliveries! Emit `delivery-after-innings-complete` (`severity: 'confirm'`), showing the scorer which trailing balls would sit past innings completion so they can explicitly choose to cancel or truncate/confirm.
   - **Apply intentional strike swap:** If `ev.swapStrikeBefore === true` and both `strikerId` and `nonStrikerId` are present, swap them.
     - *Legacy inference (when `ev.swapStrikeBefore === undefined` and `ev.sequence > editSeq`):* If `ev` is untouched, **before** running the edit we can snapshot a baseline replay of the *old* stream to detect which legacy deliveries diverged from natural simulation!
       - If old ball *j* had `(oldEvent.strikerId, oldEvent.nonStrikerId) === (oldSim.nonStrikerId, oldSim.strikerId)` → **legacy manual swap detected!** Record as inferred `swapStrikeBefore: true` and emit `ambiguous-legacy-swap` (`severity: 'confirm'`) only if editing caused the ends to change unexpectedly.
       - Otherwise, treat old ball *j*'s stored `strikerId`/`nonStrikerId` as auto-computed continuity (safe to update silently to the new simulated `(strikerId, nonStrikerId)`!).
   - **Apply intentional incoming batter:**
     - If `awaitingNewBatter`:
       1. First use `ev.manualIncomingBatterId` (if present and not in `outPlayers`).
       2. Else (legacy event without flag): check if old ball *j* introduced a fresh/retired-hurt batter not equal to old simulated survivor; if valid and not in `outPlayers`, treat as incoming batter for `awaitingBatterEnd`!
       3. Else if `availableBatters` still has players, emit `missing-batter-or-bowler` (`severity: 'confirm'`) prompting the scorer to pick the incoming batter instead of guessing.
     - If NOT `awaitingNewBatter` (for example, the scorer **deleted** an earlier wicket ball so no vacancy exists):
       - If old ball *j* carried `ev.manualIncomingBatterId` (or a legacy newly-introduced batter from the deleted wicket): emit `orphaned-incoming-batter` (`severity: 'confirm'`) — asking whether to continue with the surviving batter (default suggested) or manually assign a batter on ball *j*.
   - **Apply bowler assignment:**
     - If `ev.manualBowler === true` (or user explicitly edited `ev.bowlerId`): keep `ev.bowlerId`, set `awaitingNewBowler = false`.
       - If `awaitingNewBowler` and `ev.bowlerId === lastOverBowlerId`, emit `bowler-consecutive-overs` (`severity: 'warning'`).
       - If `config.maxOversPerBowler` would be exceeded, emit `bowler-max-overs-exceeded` (`severity: 'warning'`).
     - Else (legacy / unflagged delivery):
       - Compute baseline old-stream divergence: if old ball *j* had `oldEvent.bowlerId !== oldSim.currentBowlerId` AND `oldSim.awaitingNewBowler === false`, it was a **legacy mid-over bowler change** → preserve `ev.bowlerId` (and flag `over-boundary-bowler-conflict` if legal-ball count shifted across an over boundary!).
       - If `awaitingNewBowler === true` (start of a new over): if `ev.bowlerId` is valid and differs from `lastOverBowlerId` (when old ball *j* was also an over start), preserve it; otherwise if legal-ball shift caused *j* to become the first ball of a new over with the *previous over's bowler*, emit `over-boundary-bowler-conflict` (`severity: 'confirm'`) asking the scorer to select/confirm the bowler for the new over!
       - If `awaitingNewBowler === false` (mid-over): continue simulated `currentBowlerId`!
   - **Write reconstructed IDs** onto the cloned delivery `nextEv` (stripping derived `isFreeHit`):
     - `nextEv.strikerId = strikerId || ''`
     - `nextEv.nonStrikerId = nonStrikerId || ''`
     - `nextEv.bowlerId = isRetirementOnly ? '' : (currentBowlerId || '')` (Wait: verify existing `backup.ts:720` accepts `''` for `bowlerId` — YES, `readString` allows empty string! Keeping existing `ev.bowlerId` when `isRetirementOnly` avoids noisy diffs on legacy records.)
   - **Check Free Hit downstream impact:**
     - If `wasFreeHit` is `true` and `nextEv.wicket` is a delivery dismissal NOT in `FREE_HIT_ALLOWED_DISMISSALS`:
       - Emit `free-hit-invalidates-downstream-wicket` (`severity: 'confirm'`) — warning the scorer that adding/keeping an earlier `no-ball` turns downstream delivery #*X*'s `Caught`/`Bowled`/etc. into a non-wicket Free Hit delivery!
   - **Check dismissed-batter consistency:**
     - If `nextEv.wicket` exists:
       - If `nextEv.wicket.dismissedPlayerId` is no longer on the crease (e.g., because an earlier edit swapped strike or deleted a wicket!), **never** silently substitute the wrong batter — emit `dismissed-batter-reappears` / `missing-batter-or-bowler` (`severity: 'confirm'` or `'error'`) so the scorer confirms who was dismissed!
       - If `nextEv.wicket.nextBatterId` is now in `outPlayers`, emit `orphaned-incoming-batter` (`severity: 'confirm'`).
   - **Advance simulation** (runs, extras, legal ball count, Free Hit, wicket/retirement, strike rotation using match rule toggles, end-of-over swap & `awaitingNewBowler`, completion checks).

3. **Result for Edit & Delete:**
   - **Edit flow:** Replace target event `id` in memory with the edited candidate → run `reconstructInningsDeliveries(meta, oldInningsEvents, candidateInningsEvents, ...)` →
     - If `issues` has any `'error'`: block save and show inline error.
     - If `issues` has any `'confirm'`: show a compact **Reconstruction Impact & Confirmation** summary inside the Edit Ball modal (listing exact count of downstream balls updated + each item needing confirmation, with inline pickers where needed, e.g., new-over bowler or orphaned wicket batter). Nothing writes until confirmed.
     - If `canAutoApply` (e.g., pure ball 1 `0 → 1` edit with no conflicts): show a subtle one-line preview (`"Will update striker/bowler on 3 later balls"`) and on Save commit all changed rows atomically in ONE `db.transaction('rw', [db.matches, db.deliveries], ...)` followed by `refreshMatchSummary(match.id)`.
   - **Delete flow:** Remove target event `id` from candidate array → run `reconstructInningsDeliveries(...)` →
     - Same exact confirmation/preview logic inside the Delete confirmation dialog! (For example, deleting ball 2 where a wicket fell warns the scorer about ball 3's orphaned incoming batter C before deleting.)
     - Keep original `sequence` numbers on remaining deliveries (no re-numbering needed; prevents breaking ID/sequence integrity during backup merges!).

**Note on Baseline Comparison:** For any *already-recorded* legacy innings (without `swapStrikeBefore`/`manualBowler`/`manualIncomingBatterId`), comparing each event against the **pre-edit baseline simulation** (`oldSim`) is completely pure, deterministic, requires zero database changes, and accurately detects legacy manual swaps, legacy mid-over bowler switches, and legacy incoming batters!

#### 4. Data-Model Implications
- Optional fields on `DeliveryEvent` (all optional, default `undefined`):
  - `swapStrikeBefore?: boolean` (already exists in `types/cricket.ts` & `backup.ts`!)
  - `manualBowler?: boolean`
  - `manualIncomingBatterId?: string`
  - `manualIncomingBatterEnd?: 'striker' | 'non-striker'`
- Zero changes to IndexedDB schema v2 (`CreaseCricketDB` native v20).

#### 5. Transaction & Persistence Implications
- Every edit/delete with reconstruction runs inside a **single** Dexie `rw` transaction on `[db.matches, db.deliveries]`:
  1. Re-read `latest = await db.matches.get(matchId)`; verify `isMatchWritable(latest.status)`.
  2. Re-read `currentInningsEvents` from DB inside the transaction (preventing stale React props from overwriting a concurrent update).
  3. Re-run `reconstructInningsDeliveries` on the fresh DB snapshot; if the fresh snapshot produced new unconfirmed `'confirm'` / `'error'` issues, abort cleanly and report to UI.
  4. `db.deliveries.delete(ballId)` (if delete) + `db.deliveries.bulkPut(changedEvents)` (only modified rows + edited target row, all stripped of derived `isFreeHit`).
  5. `await refreshMatchSummary(matchId)` (updates `summary`, `status`, `result`, and syncs `inningsMeta[2].target` per F4-B5!).
- On failure: IndexedDB rolls back the entire transaction atomically; transient UI state (`manualSwapForSeq`, `pendingBatterId`, `pendingBowlerId`) is NOT cleared (preserving Phase 4B F4-B4 contract).

#### 6. Test Strategy & Regression Risks
- **Tests:** Editing ball 1 `0 → 1`, editing `wide → 0` across over boundary, editing `0 → no-ball` before a downstream caught wicket (Free Hit invalidation prompt), deleting a wicket ball (orphaned incoming batter), preserving `swapStrikeBefore: true`, preserving `manualBowler: true`, legacy unflagged innings baseline inference, atomic rollback on write failure.
- **Risks:** Over-zealous auto-updating could override a scorer's unusual manual adjustment on a legacy match. *Mitigation:* Always show changed-ball count preview and trigger confirmation whenever legacy inference detects ambiguity.

#### 7. Dependencies
- **Depends on:** Unified optional `MatchConfig` + `DeliveryEvent` contract (Section 6).
- **Required by:** Expanded Edit Ball modal (Section 3.2), deleting/editing 1st-innings deliveries from mobile drawer (Section 3.3).

---

### 3.2 Expanded Edit Ball Functionality (Audit Finding: F4-B2 & deferred 4B)

#### 1. Existing Implementation & Files
- `src/components/LiveScoringView.tsx` (`openEditBall`, `handleSaveEditedBall`, Edit Ball modal lines 1706–1850)
- `src/utils/scoringUi.ts` (`normalizeEditedDelivery`, `applyEditExtraTypeChange`, `buildWicketDeliveryPayload`, `validateDeliveryRunCount`, `MAX_DELIVERY_RUNS = 20`)

#### 2. Exact Problem Being Addressed
Today's Edit Ball modal only allows editing `batRuns`, `extraType`, and `extraRuns`. Scorers cannot fix:
- Wrong wicket type, wrong dismissed batter, wrong fielder, or `crossed` flag.
- Adding a missed wicket to an existing ball, or removing a mistakenly tapped wicket.
- Wrong bowler, wrong striker, or wrong non-striker.
- Simultaneous no-ball bat runs + running bye/leg-bye extras (currently blocked by single-slot model).
- Overthrows or penalty runs (new Match Rules requirement).
- Manual strike swap toggle (`swapStrikeBefore`) directly on that historical ball.

#### 3. Proposed Solution
Redesign the Edit Ball modal as a **mobile-friendly full-height bottom sheet / centered dialog** (`max-h-[90dvh] overflow-y-auto`) organized into clear collapsible/stacked sections so the common case (fixing runs/extras) stays fast while advanced corrections are one tap away:

1. **Header & Context Strip:**
   - `Correct Delivery #seq · Over X.Y` (plus innings badge `1st Innings` / `2nd Innings`).
   - Subtle amber chip if `wasFreeHit` in current replay: `Bowled on Free Hit`.
   - Inline `role="alert"` banner separating **Input Validation Errors** (amber/red inline immediately next to fields) from **Database Write Failures** (distinct error banner: `"Could not save to device storage..."` with retry-safe state).
2. **Primary Section — Runs & Extras (always visible):**
   - `Extra type`: `None` / `Wide` / `No Ball` / `Bye` / `Leg Bye` (filtered/flagged against Match Rules — if a rule was disabled, allow preserving an existing historical value with a warning, don't silently wipe it!).
   - `Bat runs` (`0..MAX_DELIVERY_RUNS`, integer, raw validation). Enabled on `None` and `No Ball`.
   - `Extra runs` (`0..MAX_DELIVERY_RUNS` on `Wide`/`No Ball`, `1..MAX_DELIVERY_RUNS` on `Bye`/`Leg Bye`).
   - On `No Ball` (when new simultaneous no-ball fields are enabled): separate `Running extras type` (`None` / `Bye` / `Leg Bye`) and `Running extras runs` (`0..MAX_DELIVERY_RUNS`), completely eliminating the mutual-exclusion trap! (Disabled/hidden if user decides to keep legacy single-slot mode — see Section 13.)
   - `Overthrow runs` (when `allowOverthrows` is enabled): non-negative integer attributed to bat (or extra type on bye/leg-bye/wide/no-ball running extras — exact rules in Section 5.3).
   - `Penalty runs` (when `allowPenaltyRuns` is enabled): non-negative integer (`0..MAX_DELIVERY_RUNS`) added to `extras.penalties`.
3. **Expandable Section — Wicket / Match Event:**
   - Toggle button: `+ Add Wicket / Retirement` or `Remove Wicket` (with clear confirmation / impact note if downstream balls exist).
   - Reuses Phase 4A helpers verbatim (`getAvailableDismissalOptions(wasFreeHit && !isRuleDisabled)`, `canDismissNonStriker`, `supportsFielderSelection`, `normalizeWicketFormForDismissal`).
   - Controls: `Dismissal type`, `Dismissed batter` (striker/non-striker restricted properly), `Fielder / keeper`, `Batters crossed` (run-out only), `Incoming batter` (`nextBatterId` optional).
4. **Expandable Section — Players & Overrides (Advanced):**
   - `Bowler` dropdown (bowling side squad; marks `manualBowler: true` when changed from simulated bowler).
   - `Striker` & `Non-striker` dropdowns (batting side squad; validates distinct batters when `!lastManBatting`, rejects already-dismissed batters).
   - Checkbox: `Swap strike before this ball` (writes `swapStrikeBefore`).
5. **Live Reconstruction Preview Footer:**
   - Runs `reconstructInningsDeliveries()` reactively (`useMemo` debounced/instant — cricket innings are tiny, typically 12–300 balls, so replay takes < 1 ms!).
   - Shows one-line diff summary: e.g., `"Score: 10/0 → 11/0 · Updates 4 later deliveries"` or amber confirmation section listing any `confirm`-level issues needing scorer choice before `Confirm & Save`.
6. **Actions:**
   - `Delete` (opens Delete `ConfirmModal` enhanced with reconstruction impact summary!).
   - `Save Correction` (or `Confirm & Save` when `issues` require confirmation).
   - All buttons and backdrop disabled while `isSaving`.

#### 4. Data-Model, Persistence & Validation
- Reuses `validateDeliveryRunCount` (`0..MAX_DELIVERY_RUNS`, whole integers, no silent clamping).
- Validates against `match.config` rules **for the innings being edited** (e.g., Free Hit restriction, `allowedDismissals`, `allowByes`, `allowLegByes`), while gracefully allowing *preserving* unchanged values if a rule existed historically.
- Triggers atomic `reconstructInningsDeliveries` + `bulkPut` + `refreshMatchSummary` on save.
- Preserves Phase 4B `stripDerivedDeliveryFields` so `isFreeHit` is never written to IndexedDB.

#### 5. Test Strategy & Regression Risks
- Test all new controls (add wicket, remove wicket, change dismissal type, change bowler, change striker/non-striker, simultaneous no-ball runs, overthrows, penalty runs, swap toggle).
- Test validation error vs DB write error display distinction.
- Risk: modal complexity on small phones. *Mitigation:* keep Wicket & Players collapsed by default unless the delivery already has a wicket or manual override, with `min-h-[44px]` touch targets.

---

### 3.3 Mobile Recent Balls Drawer (Audit Finding: F4-B6)

#### 1. Existing Implementation & Files
- `src/components/LiveScoringView.tsx` lines 917–967 (`hidden lg:block`, capped at `.slice(0, 12)`).

#### 2. Exact Problem Being Addressed
On viewports `< 1024px` (all phones and portrait tablets), scorers can only tap current-over chips. Once an over finishes — or after the 2nd innings begins — earlier deliveries cannot be edited or deleted on mobile without repeatedly pressing Undo. Even on desktop, the list truncates at 12 events.

#### 3. Proposed Solution
- Add a compact, thumb-friendly **"Balls"** / **"All Balls (N)"** button in the scoreboard card header or utility bar (visible on mobile & tablet, also accessible on desktop via `"View all N balls"` link to remove the 12-ball truncation!).
- Opens a **bottom-sheet Drawer** (`fixed inset-0 z-50`, `max-h-[85dvh] flex flex-col`, `rounded-t-3xl`, zero horizontal overflow at `375px`):
  - **Sticky Header:** Title `Ball-by-Ball`, close `X` button (disabled while `isSaving`), and **Innings Toggle** (`1st Inn` / `2nd Inn` when `match.inningsMeta[2]` exists — unlocking UI editing of 1st-innings balls during the 2nd innings so F4-B5 works directly from the UI!).
  - **Optional Over Filter pills (horizontal scroll only inside filter row):** `All` | `Ov 1` | `Ov 2` … (grouped visually by over headers showing over total & shared bowlers via `getOverBowlerNames`).
  - **Scrollable List (newest first or over-grouped):** Each row displays:
    - Over.ball label (`0.3`, `0.2+`) + `#seq` muted tag
    - Color-coded badge (`4`, `6`, `W`, `1wd`, `nb+4`, `RH`, etc.) + compact amber `FH` tag when `wasFreeHit` (`d.event.isFreeHit` computed, **not** stored!)
    - Summary line: `Bowler to Batter` + extras breakdown (including simultaneous no-ball runs / overthrows / penalty runs if present) + Phase 4A `getDeliveryDismissalDisplay(d)` (suppressing disallowed free-hit dismissals!)
    - Score after (`42/2`)
    - Explicit action buttons when `!isAbandoned`: compact `Edit` icon button and `Trash` icon button (so users don't have to guess that rows are tappable; Delete opens the same reconstruction-aware `ConfirmModal`!).
  - **Read-only mode on abandoned matches:** Hides/disables Edit & Delete buttons and displays `"Read-only"` subtitle.
- Desktop inline Recent Balls card (`lg:block`) is preserved intact, with a `"View all"` trigger opening the same drawer!

#### 4. Data-Model, Persistence & Testing
- Zero schema changes. Zero new dependencies.
- Mobile viewport (`375×812`) test: confirm `scrollWidth === 375`, edit an over-1 delivery during over 3, delete an earlier ball via ConfirmModal, edit a 1st-innings ball during 2nd innings and confirm target updates.

---

## 4. Phase 4D Design — Undo & Innings Lifecycle

### 4.1 Undo After Declared Innings (Audit Finding: F4-C1)

#### 1. Existing Implementation & Files
- `src/components/LiveScoringView.tsx` (`handleUndo` lines 320–356, `handleDeclareInnings` lines 536–568, Match Complete screen line 1027, Innings Break screen line 1111)
- `src/db/database.ts` (`refreshMatchSummary` lines 203–220)
- `src/engine/scoring.ts` (lines 824–826)

#### 2. Exact Problem Being Addressed
`handleDeclareInnings` sets `inningsMeta[n].declared = true` and `endedAt = Date.now()`. When the scorer taps Undo on the Innings Break or Match Complete screen, `handleUndo` deletes the last delivery **without** clearing `declared` or `endedAt`. `computeInnings` sees `meta.declared === true` and leaves `isComplete = true`, trapping the match in `'innings-break'` or `'completed'` with a deleted ball and stale timestamp.

#### 3. Proposed Solution
Inside `handleUndo`'s atomic `db.transaction('rw', [db.matches, db.deliveries], ...)`:
1. Re-read `latest = await db.matches.get(match.id)` and verify `isMatchWritable(latest.status)`.
2. Read `targetMeta = latest.inningsMeta[activeInningsNumber]`.
3. **Case A — Declared innings with deliveries:**
   - Delete the last delivery in `activeInningsNumber`.
   - Clear `declared` (`delete nextMeta.declared` or `declared: undefined`) and `endedAt` (`endedAt: undefined`) on `targetMeta`.
   - Write updated `match` before calling `refreshMatchSummary(match.id)`.
   - Notice: `"Last ball undone and innings reopened."`
4. **Case B — Declared innings with 0 deliveries** (e.g., scorer declared at `0/0` by mistake and immediately tapped Undo):
   - Clear `declared` and `endedAt`, write `match`, call `refreshMatchSummary(match.id)`.
   - Notice: `"Innings declaration undone — innings reopened."`
   - *(Note: On Innings Break & Match Complete screens, also change the button label dynamically when `meta.declared === true` to `"Reopen innings"` or offer BOTH `"Reopen innings (keep balls)"` and `"Undo last ball & reopen"` so the scorer doesn't have to delete a valid ball just to undo an accidental declaration!)*
5. **Case C — Naturally completed innings (all-out / overs completed / target chased):**
   - `declared` is not set; deleting the last delivery causes `computeInnings` to return `isComplete = false`, and `refreshMatchSummary` automatically clears `match.result` and restores `status = 'live'`.
   - **Also clear `endedAt`** if it was ever set on that innings.
6. Always call `clearTransientCreaseState()` after successful undo/reopen.

#### 4. Data-Model & Edge Cases
- Zero schema changes (`declared?: boolean` and `endedAt?: number` are already optional in `InningsStateMeta`).
- `refreshMatchSummary` sets `status = 'live'` and `result = undefined` for Case A/B/C (unless `status === 'abandoned'`, which stays abandoned).
- **Important guard:** If `activeInningsNumber === 1` and `match.inningsMeta[2]` exists, 1st-innings Undo is NOT called directly — the scorer must roll back the empty 2nd innings first (Section 4.2).

---

### 4.2 Rollback of Empty Second-Innings Start (Audit Finding: F4-C2)

#### 1. Existing Implementation & Files
- `src/components/LiveScoringView.tsx` (`activeInningsNumber` line 98, `handleUndo` lines 320–356, `handleStartSecondInnings` lines 480–534)
- `src/components/ScorecardView.tsx` (`selectedInnings` line 30, already falls back safely on line 64)

#### 2. Exact Problem Being Addressed
After tapping `Start 2nd Innings`, `match.inningsMeta[2]` is created and `activeInningsNumber` flips to `2`. Before any ball is bowled, pressing `Undo` queries innings 2 deliveries, finds `0`, and displays `"No deliveries to undo."` — leaving the scorer stranded with no way to fix wrong 2nd-innings openers or undo the final ball of the 1st innings.

#### 3. Proposed Solution
1. **Detection:** `canRollbackSecondInnings = activeInningsNumber === 2 && !isAbandoned && inn2Deliveries.length === 0`.
2. **UX:**
   - When `canRollbackSecondInnings` is true, display a subtle action (e.g., inside the Undo tap → **confirmation dialog**, AND/OR a compact `"Return to Innings Break"` button on the empty 2nd-innings state before ball 1 is bowled).
   - **Crucial safety:** Never silently delete `inningsMeta[2]` on a stray single tap! Require a `ConfirmModal`: *"Return to Innings Break? No 2nd-innings deliveries have been recorded. First-innings score and target will be preserved."*
   - **Pre-fill selections on return:** Before removing `inningsMeta[2]`, stash the removed `openerStrikerId`, `openerNonStrikerId`, and `openingBowlerId` into React state (`s2Striker`, `s2NonStriker`, `s2Bowler`) and set `inningsBreakInitRef.current = match.id` so the scorer doesn't even lose their previous opener picks when adjusting one dropdown!
3. **Atomic Transaction (`handleRollbackSecondInnings`):**
   - Inside `db.transaction('rw', [db.matches, db.deliveries], ...)`:
     1. Re-read `latest = await db.matches.get(match.id)`.
     2. Verify `isMatchWritable(latest.status)`.
     3. Verify `latest.inningsMeta[2]` exists.
     4. **CRITICAL GUARD:** Re-query `db.deliveries.where('[matchId+inningsNumber]').equals([match.id, 2]).count()`. If `count > 0`, **abort and return `'has-deliveries'`** (showing notice: `"Cannot return to innings break after a 2nd-innings delivery has been recorded. Undo or delete 2nd-innings deliveries first."`).
     5. Build updated `match` with `inningsMeta: { 1: latest.inningsMeta[1] }` (dropping key `2` cleanly), `currentInningsNumber: 1`, `result: undefined`.
     6. Preserve `latest.inningsMeta[1]`, `latest.config`, `latest.sideA`, `latest.sideB`, `latest.tossWinnerSideId`, `latest.tossDecision`, `latest.createdAt`.
     7. `await db.matches.put(updated)` + `await refreshMatchSummary(match.id)` → sets `status = 'innings-break'` (if innings 1 is complete) or `'live'` (if innings 1 was not complete!).
   - Clear transient crease state (`clearTransientCreaseState()`).
4. **Target preservation:** While `inningsMeta[2]` is absent, the Innings Break screen computes target as `inn1.totalRuns + 1` (and when 2nd innings starts again, persists fresh `target: inn1.totalRuns + 1`).

---

### 4.3 Retired-Hurt Partnership Policy (Audit Finding: F4-D4)

#### 1. Existing Implementation
- `src/engine/scoring.ts:555–561`: adds dismissed player to `retiredHurtPlayers`, sets `isRetiredHurt = true`, `dismissalText = 'retired hurt'`. Does **not** increment `wickets`, does **not** push to `fallOfWickets`, and does **not** push/reset `activePartnership`.
- `src/engine/scoring.ts:440–449, 667–669`: backfills `activePartnership.batter2Id` only when it is `''`. Because the retired batter remains in `activePartnership.batter1Id` or `batter2Id`, **all runs scored by the replacement batter are credited to the old partnership with the retired batter!**

#### 2. Policy Options (For Your Explicit Approval — Not Chosen Yet)

| Aspect | Option A: Split Partnership on Retired Hurt (Standard Cricket Scoring) | Option B: Combined Unbroken Stand (Current Engine Behavior) | Option C: Split + Tag Returning Batter Segment |
| --- | --- | --- | --- |
| **On `retired-hurt` (A & B on 20, A retires, C enters & hits 4)** | Closes `A & B: 20 (x) *` (unbroken, marked `retiredHurtEnded: true`, does **not** increment `wicketNumber`). Starts new stand `B & C: 4 (y)`. | Single stand stays `A & B: 24 (x+y)` — C's name never appears in Partnerships! | Same as Option A, plus explicitly notes `(A ret. hurt)` in Scorecard and labels a later returning stand (e.g. `A & D`) as a separate partnership segment. |
| **Partnership totals sum** | Exact sum equals team total (minus any standalone penalty balls if applicable). | Exact sum equals team total, **but names are factually wrong**. | Exact sum equals team total; every pairing matches who was actually at the crease. |
| **Batter stats** | Unchanged (`A` remains `isRetiredHurt: true`, `not out` in career stats). | Unchanged. | Unchanged. |
| **Scorecard display** | Shows `A & B — 20* (ret. hurt)` and `B & C — 4`. | Shows `A & B — 24` (misleading when C batted). | Shows `A & B — 20* (ret. hurt)`, `B & C — 4`, and if A returns later with D: `D & A — 12* (resumed)`. |
| **Returning batter** | If C gets out and A returns with B, a fresh `B & A` segment starts cleanly (or optionally flags resumed stand). | Still misattributed to whichever two IDs sat in `batter1Id`/`batter2Id`. | Clear, chronological per-pair segments matching Cricbuzz / ESPNCricinfo / Play-Cricket scorecards. |
| **Data/schema impact** | Adds optional `retiredHurtEnded?: boolean` (computed only — never persisted in IndexedDB!). | None. | Adds optional computed `endedReason?: 'wicket' \| 'retired-hurt' \| 'retired-out' \| 'timed-out' \| 'innings-end'` and `resumed?: boolean` on `Partnership` interface only (never persisted). |

**Recommendation for approval:** **Option A (with Option C's display badge on Scorecard)**, because it matches official cricket scoring conventions and fixes factually wrong batter names on the Scorecard with zero persisted schema impact. *(Not selected until you approve in Section 13.)*

---

### 4.4 Lifecycle & State Consistency Matrix

Every transition must remain atomic inside `db.transaction('rw', [db.matches, db.deliveries], ...)` and re-check `latest.status` inside the transaction:

| Current Status | Action | Allowed? | Persisted Post-State | Guard / Recovery |
| --- | --- | --- | --- | --- |
| `live` (inn 1) | Record / Edit / Delete ball | Yes | `live` or `innings-break` (if inn 1 completes) | Clears transient crease state on success; locks Match Rules after first ball. |
| `live` (inn 1) | Declare innings | Yes | `inningsMeta[1].declared = true`, `endedAt`, `status = 'innings-break'` | Clears transient state; reversible via Undo/Reopen (F4-C1). |
| `innings-break` | Reopen / Undo last ball | Yes | Clears `declared` & `endedAt`, `status = 'live'` | Offers "Reopen (keep balls)" when `declared === true`. |
| `innings-break` | Start 2nd innings | Yes | Creates `inningsMeta[2]` with `target = inn1.totalRuns + 1`, `currentInningsNumber = 2`, `status = 'live'` | Run-once opener defaults (F4-D2). |
| `live` (inn 2, 0 balls) | Rollback to innings break | Yes (with confirm) | Deletes `inningsMeta[2]`, `currentInningsNumber = 1`, `status = 'innings-break'` (or `'live'`) | Re-checks `count === 0` inside transaction (F4-C2). |
| `live` (inn 2, ≥1 ball) | Rollback to innings break | **Blocked** | Unchanged | Message: undo/delete 2nd-innings balls first. |
| `live` (inn 2) | Edit/Delete 1st-innings ball (via drawer) | Yes | Reconstructs inn 1, syncs `inningsMeta[2].target = inn1.totalRuns + 1`, re-evaluates `inn2.isComplete` & `match.result`! | May flip `live ↔ completed` atomically via `refreshMatchSummary`! |
| `live` (inn 2) | Declare innings | Yes | `inningsMeta[2].declared = true`, `endedAt`, `status = 'completed'`, computes `match.result` | Reversible via Undo/Reopen (F4-C1). |
| `completed` | Undo / Reopen innings | Yes | Clears `declared`/`endedAt` (if set) and `result`, `status = 'live'` | Preserves `inningsMeta[2].target`. |
| `completed` | Edit/Delete delivery | Yes (via Scorecard/Drawer if opened in Live view) | Reconstructs & re-evaluates `status` and `result` | Could reopen `completed → live` if target no longer chased or ball deleted. |
| `live` / `innings-break` / `completed` | Abandon match | Yes (from live/break; confirm) | `status = 'abandoned'`, `result = { type: 'abandoned', summary: 'Match abandoned' }` | Clears transient state. |
| `abandoned` | **ANY** scoring / edit / delete / undo / declare / start-2nd / rollback mutation | **HARD BLOCKED** | Unchanged | Checked both in UI (`isAbandoned`) AND inside every Dexie transaction (`isMatchWritable(latest.status)`). |

Also fix remaining Phase 4 minor polish items in this pass:
- **F4-D6:** Show compact `Extras` + `This ov` secondary row on the 2nd-innings scoreboard card.
- **F4-D7:** Deduplicate `didNotBat` in `ScorecardView.tsx` via `Set`.
- **F4-D8:** Disable `Swap` button when `!effStrikerId || !effNonStrikerId || isSaving`.
- **F4-D9:** Clarify the `run-out` crossed comment in `src/engine/scoring.ts:635`.
- **F4-C3 audit:** Apply `disabled={isSaving}` / `busy={isSaving}` to all new Drawer, Edit Ball, Reopen, and Rollback controls.

---

## 5. Pre-Match Match Rules / Match Settings Screen Design

### Where It Fits in Match Setup
Convert `MatchSetupView.tsx` from a 2-step flow (`setup → openers`) into a **clean 3-step flow**:
1. **Step 1 of 3 — Match & Teams:** Mode (Team/Casual), title/venue/date, squads, toss.
2. **Step 2 of 3 — Match Rules:** Dedicated, scannable Match Rules screen (grouped cards with clear defaults, preset chips like `Standard T20/Club`, `Casual / Turf`, `Hundred-style 5-ball`, plus every configurable setting below).
3. **Step 3 of 3 — Select Openers:** Striker, non-striker, opening bowler → `Start Live Scoring` (with compact summary pill showing key rule overrides before locking!).

*(Alternatively, Step 2 shows sensible defaults so scorers can tap `Next: Openers` immediately with zero friction!)*

### 5.1 Wide Ball Rules
- **Wide penalty runs (`widePenalty`):** integer `0..10` (default **`1`**, matches existing `MatchConfig`).
- **Re-ball wides (`reballWides`):** boolean toggle (default **`Yes` / `true`**).
- **Allow wides (`allowWides`?):** Optional — standard cricket always allows wides; default `true`. Keep visible only if useful, otherwise wide penalty `0` + no re-ball already covers custom gully variants.

### 5.2 No-Ball Rules & Solving the Simultaneous Runs Limitation
- **No-ball penalty runs (`noBallPenalty`):** integer `0..10`.
  - **NOTE:** Current codebase (`MatchSetupView.tsx:51,255`, `seed.ts:84`) defaults to **`1`**. Section 5.2 requests default **`0`**. Surfaced for explicit approval in Section 13!
- **Re-ball no-balls (`reballNoBalls`):** boolean toggle (default **`Yes` / `true`**).
- **Free Hit on no-ball (`freeHitOnNoBall`):** boolean toggle (default **`Yes` / `true`**).

#### Solving the Documented Simultaneous No-Ball Runs Limitation
Today `DeliveryEvent` has only `batRuns: number`, `extraType?: ExtraType`, and `extraRuns: number`. On a `no-ball`, `scoring.ts:183–188` forces `if (batRuns > 0)` to ignore `extraRuns`, and treats `extraRuns` strictly as `byeAdd` (never `legByeAdd`).

**Proposed Clean, Backward-Compatible Extension on `DeliveryEvent`:**
```ts
// Existing fields remain unchanged:
batRuns: number;         // Runs hit off the bat (valid on normal ball AND no-ball!)
extraType?: ExtraType;   // 'wide' | 'no-ball' | 'bye' | 'leg-bye'
extraRuns: number;       // Wide additional runs, bye/leg-bye runs, OR legacy no-ball running byes

// New optional fields (only used when extraType === 'no-ball'):
noBallExtraType?: 'bye' | 'leg-bye'; // Distinguishes running leg-byes from byes off a no-ball
noBallExtraRuns?: number;            // Running bye/leg-bye runs taken alongside or instead of batRuns
```

**Exact `getDeliveryRuns` behavior when `extraType === 'no-ball'`:**
- `noBallAdd = config.noBallPenalty` (charged to bowler & `extras.noBalls`).
- `batRuns` (credited to batter, 4s/6s, AND charged to bowler).
- Running extras:
  - If `noBallExtraRuns !== undefined`: use `noBallExtraRuns` with `noBallExtraType === 'leg-bye' ? legByeAdd : byeAdd` (NOT charged to bowler!).
  - Else (legacy v1/v2 event without `noBallExtraRuns`): preserve existing behavior verbatim (`if (batRuns === 0 && extraRuns > 0) byeAdd = extraRuns`)!
- **Wait — what about simultaneous `batRuns > 0 && noBallExtraRuns > 0`?** (e.g., batter hits 1 off the bat AND batters steal 1 overthrow bye on a no-ball):
  - `totalRuns = noBallAdd + batRuns + noBallExtraRuns`
  - `bowlerRuns = noBallAdd + batRuns`
  - `batterRuns = batRuns`
  - `extras.noBalls += noBallAdd`; `extras.byes` or `extras.legByes += noBallExtraRuns`
  - **Strike rotation (`runningRuns`):** `batRuns + noBallExtraRuns` (total physical runs crossed between wickets!). Odd sum rotates strike!
  - **Badge label:** e.g. `1+1b+nb` (or `nb+1+1b`), clean and unambiguous.
- **UI (Extra sheet & Wicket sheet & Edit Ball modal):**
  - On `No Ball`, offer both `Runs off the bat` (`0, 1, 2, 3, 4, 6` or custom `0..20`) **AND** `Running extras` (`None` / `Bye` / `Leg Bye` + runs) independently, with zero silent discarding!
  - When `noBallBatRuns > 0 && noBallExtraRuns > 0`, persist `batRuns: noBallBatRuns`, `extraType: 'no-ball'`, `extraRuns: 0`, `noBallExtraType`, `noBallExtraRuns` (zero ambiguity with legacy `extraRuns`!).

### 5.3 Other Extras (Byes, Leg-Byes, Overthrows, Penalty Runs)
- **Allow Byes (`allowByes`):** boolean (default **`true`**). When `false`, hides/disables `Bye` in live Extras sheet, Wicket sheet run-out extra selector, and Edit Ball modal.
- **Allow Leg-Byes (`allowLegByes`):** boolean (default **`true`**). Same gating.
- **Allow Overthrows (`allowOverthrows`):** boolean (default **`true`**).
- **Allow Penalty Runs (`allowPenaltyRuns`):** boolean (default **`false`** or **`true`** — recommend **`true`** default with optional button so casual clubs aren't cluttered; confirm in Section 13!).

#### How Overthrows Should Work (Per Requirement: NOT a separate delivery)
Add optional `overthrowRuns?: number` on `DeliveryEvent`:
- **Attribution (under MCC Law 19.8):**
  - Normal delivery (`extraType === undefined`): `overthrowRuns` are added to **batter's runs** (`strikerStats.runs`), **bowler's `runsConceded`**, `totalRuns`, and `over.runs`. They do **NOT** automatically count as a `4` or `6` boundary (only actual bat-hit 4/6s count as boundaries unless the scorer enters them as bat runs — accurate under cricket statistics!).
  - `bye` / `leg-bye`: `overthrowRuns` add to `byeAdd` / `legByeAdd`, `totalRuns`, NOT bowler or batter.
  - `wide`: `overthrowRuns` add to `wideAdd`, `bowlerRuns`, `totalRuns`.
  - `no-ball`: if batter hit the ball (`batRuns > 0`) → overthrow runs add to batter & bowler; if no bat contact → add to `noBallExtraType` (`bye`/`leg-bye`) & NOT bowler.
- **Strike rotation:** For running overthrows (`completed + overthrow`), odd **completed runs** rotate strike (note: MCC Law 19.8 counts completed runs *plus* boundary-4 allowance for end determination; recommend adding `overthrowRuns` into `runningRuns` for simplicity OR letting scorer adjust with explicit `Swap` if overthrow ended in a boundary — document clearly in UI helper text!).
- **Backward compatibility:** When `overthrowRuns` is `undefined` or `0`, scoring is 100% identical to Phase 4B.

#### How Penalty Runs Should Work
Add optional `penaltyRuns?: number` on `DeliveryEvent`:
- Credited strictly to `extras.penalties` (already exists in `ExtrasBreakdown` at `types/cricket.ts:200`!), `totalRuns`, and `activePartnership.runs` (or team-only — note: in standard cricket, 5-run penalty balls do not credit batter or bowler; keeping `bowlerRuns` unchanged and `extras.penalties += penaltyRuns` is already exact!).
- Does **not** trigger strike rotation or count as a boundary.
- Can be attached to an existing delivery (Extras sheet / Edit Ball modal) **or** recorded as a standalone penalty match event (requires optional `isPenaltyOnly?: boolean` or a zero-ball match event check similar to `isNonDeliveryMatchEvent`). Recommendation: keep simple in Phase 4C by attaching `penaltyRuns` to a delivery (and confirm in Section 13 if standalone 5-run penalty events between balls are also desired!).

### 5.4 Over & Innings Settings
- **Overs per innings (`oversPerInnings`):** integer `1..99` (default `10`; preset chips `2, 5, 6, 8, 10, 12, 15, 20, 50`). Already implemented!
- **Legal balls per over (`ballsPerOver`):** integer `1..12` (default **`6`**). Already implemented in `computeInnings`, `formatOvers`, `calculateRunRate`, `calculateEconomy`.
  - **Bug discovered:** `computeAllPlayerCareerStats` (`scoring.ts:1082–1083`) hardcodes `6` for career overs/economy. Documented to fix carefully (if all matches are 6-ball, identical; if mixed formats exist, career overs should remain documented as 6-ball equivalents or clarified).
- **Max overs per bowler (`maxOversPerBowler`):** optional integer `1..oversPerInnings`. Already implemented!
- **Maximum wickets (`maxWickets`):** Derived automatically from `playersPerSide`, `battingSide.playerIds.length`, and `lastManBatting` via existing `getMaxWickets()` (`scoring.ts:96–102`). Optionally allow an explicit override (`maxWicketsOverride?: number`, `1..playersPerSide`) on the Match Rules screen for informal/gully formats (e.g., 11-player squad playing 8-wicket innings), defaulting to automatic (`playersPerSide - 1`, or `playersPerSide` when `lastManBatting` is true).
- **Align `playersPerSide` bounds:** Match `MatchSetupView.tsx` (`1..15` if `lastManBatting`, else `2..15`) and `backup.ts` (`1..30` instead of `2..30`) so 1-player casual matches pass backup validation!

### 5.5 Dismissal Rules
Allow toggling each **delivery dismissal** independently via `allowedDismissals?: Record<DeliveryDismissalType, boolean>` (all default `true`):
- `bowled` — Bowled
- `caught` — Caught *(note: `caught-and-bowled` shares the `caught` rule toggle, or gets its own toggle — recommend sharing `caught` to avoid confusion in UI!)*
- `lbw` — LBW
- `run-out` — Run Out
- `stumped` — Stumped
- `hit-wicket` — Hit Wicket
- `obstructing-field` — Obstructing the Field
- `timed-out` — Timed Out *(match event, treated separately from bowled balls)*

**Match Events (separate section, NOT ordinary bowler dismissals):**
- **Retired Hurt (`allowRetiredHurt`):** default **`true`** (does not increment wickets).
- **Allow retired-hurt batter to return (`allowRetiredHurtReturn`):** default **`true`**.
- **Retired Out (`allowRetiredOut`):** default **`true`** (increments wickets, no bowler credit).

**Free Hit interaction (strict Phase 1/4A invariant):**
- On a Free Hit, allowed delivery dismissals are the **intersection** of `FREE_HIT_ALLOWED_DISMISSALS` (`run-out`, `obstructing-field`) AND `config.allowedDismissals`!
- So if `run-out` is disabled in Match Rules, only `obstructing-field` (plus allowed non-delivery events `retired-hurt` / `retired-out` / `timed-out`) remains selectable on a Free Hit.
- `bowled`, `caught`, `caught-and-bowled`, `lbw`, `stumped`, `hit-wicket` remain strictly disallowed on a Free Hit regardless of Match Rules.
- If a scorer toggles *off* all dismissal types (edge case), Wicket sheet stays usable with a clear message or requires at least `run-out` or shows only enabled match events (`retired-hurt` etc.).

### 5.6 Configurable Rules vs Automatic Scoring Engine Behavior

To keep the Match Rules screen clean and intuitive, distinguish clearly:

| Category | Setting | Configurable? | Default |
| --- | --- | --- | --- |
| **Extras** | Wide penalty / re-ball | Yes | `1` / `Yes` |
| **Extras** | No-ball penalty / re-ball / Free Hit | Yes | `0` (pending approval; currently `1`) / `Yes` / `Yes` |
| **Extras** | Allow Byes / Leg-Byes / Overthrows / Penalty Runs | Yes | `Yes` / `Yes` / `Yes` / `Yes` (confirm) |
| **Format** | Overs per innings / Balls per over / Max overs per bowler | Yes | `10` / `6` / `No limit` |
| **Format** | Players per side / Last man batting / Optional max wickets override | Yes | Squad size / `No` / Auto |
| **Dismissals** | Bowled, Caught (incl. C&B), LBW, Run Out, Stumped, Hit Wicket, Obstructing Field, Timed Out | Yes | All `Yes` |
| **Retirements** | Allow Retired Hurt / Retired Hurt Returning / Retired Out | Yes | `Yes` / `Yes` / `Yes` |
| **Lifecycle** | Allow Innings Declaration / Allow Match Abandonment | Yes (optional toggles, or always allowed) | `Yes` / `Yes` |
| **Automatic Engine Behavior** | Strike rotation on odd runs | **No (standard cricket, always on)** | Automatic |
| **Automatic Engine Behavior** | End-of-over strike rotation | **No (standard cricket, always on)** | Automatic |
| **Automatic Engine Behavior** | Free Hit persistence across wides/no-balls/retirements | **No (Phase 1/4A invariant)** | Automatic |
| **Automatic Engine Behavior** | Manual `Swap`, manual bowler selection, manual batter selection | **Always available scoring actions (not rules)** | Always enabled when live |

*(Keeping automatic cricket invariants non-configurable avoids nonsensical states and prevents breaking reconstruction guarantees. Confirm in Section 13 whether you want odd-run / end-of-over strike rotation strictly automatic as recommended, or exposed as casual-cricket overrides.)*

### 5.7 Rule Persistence, Locking & Mid-Match Handover
- **Per-match storage:** Stored directly on `match.config` (copied at match creation time — changing a team or creating a new match never mutates historical matches).
- **Rule Locking:**
  - `isRulesLocked(deliveriesCount, matchStatus) => deliveriesCount > 0 || matchStatus === 'abandoned' || matchStatus === 'completed'`.
  - **Before the first delivery** (`deliveries.length === 0` and match is `'live'`): show a small `Rules` button in `LiveScoringView` header opening the Match Rules sheet in editable mode! Saving updates `match.config` atomically inside `db.transaction('rw', [db.matches, db.deliveries], ...)` (re-checking `deliveryCount === 0` inside the transaction so a race cannot edit rules after ball 1!).
  - **After the first delivery** (`deliveries.length > 0`): rules are **strictly locked**! Tapping `Rules` opens a **read-only Match Rules summary sheet** with badge `"Locked after first delivery"` (explaining why: changing penalties/over length mid-match would alter historical scoring).
  - *Edge case:* If the scorer records ball 1 and immediately presses **Undo** so `deliveries.length` returns to `0`, rules unlock again naturally because no delivery exists!
- **JSON Backup & Restore / Mid-Match Device Handover:**
  - Because rules live inside `match.config`, exporting a JSON backup automatically includes all rules for every match.
  - When a friend imports the backup on another device via **Merge (`newest` / `overwrite`)** or **Replace**, `backup.ts` validates and preserves the full `match.config` **and** all new `DeliveryEvent` intent/extra fields, then `refreshMatchSummary` recalculates exact scores under those rules so live scoring continues seamlessly on the friend's device!
  - Zero cloud sync, login, or accounts introduced.

---

## 6. Proposed Data Model (Minimal, Optional, Additive)

### 6.1 Extended `MatchConfig` (`src/types/cricket.ts`)

```ts
export interface DismissalRuleSet {
  bowled: boolean;
  caught: boolean;            // applies to both 'caught' and 'caught-and-bowled'
  lbw: boolean;
  'run-out': boolean;
  stumped: boolean;
  'hit-wicket': boolean;
  'obstructing-field': boolean;
  'timed-out': boolean;
}

export interface MatchConfig {
  // Existing required fields (unchanged)
  mode: MatchMode;
  oversPerInnings: number;
  ballsPerOver: number;
  playersPerSide: number;
  lastManBatting: boolean;
  widePenalty: number;
  noBallPenalty: number;
  reballWides: boolean;
  reballNoBalls: boolean;
  freeHitOnNoBall: boolean;
  maxOversPerBowler?: number;

  // New optional Phase 4C/4D Match Rules fields (all default via getEffectiveMatchConfig())
  allowByes?: boolean;                // default true
  allowLegByes?: boolean;             // default true
  allowOverthrows?: boolean;          // default true
  allowPenaltyRuns?: boolean;         // default true
  allowRetiredHurt?: boolean;         // default true
  allowRetiredHurtReturn?: boolean;   // default true
  allowRetiredOut?: boolean;          // default true
  allowDeclarations?: boolean;        // default true
  allowAbandonment?: boolean;         // default true
  maxWicketsOverride?: number;        // default undefined (use automatic getMaxWickets)
  allowedDismissals?: Partial<DismissalRuleSet>; // missing keys default true
  rulesLockedAt?: number;             // optional informational timestamp (effective lock is deliveries.length > 0)
}
```

### 6.2 Extended `DeliveryEvent` (`src/types/cricket.ts`)

```ts
export interface DeliveryEvent {
  // Existing fields (unchanged)
  id: string;
  matchId: string;
  inningsNumber: 1 | 2;
  sequence: number;
  timestamp: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  batRuns: number;
  extraType?: ExtraType;
  extraRuns: number;
  wicket?: WicketInfo;
  note?: string;
  swapStrikeBefore?: boolean;   // NOW ACTIVELY USED for intentional Swap button persistence
  isFreeHit?: boolean;          // derived only; stripped on save

  // New optional Phase 4C reconstruction-intent fields
  manualBowler?: boolean;                         // true when user explicitly selected bowler
  manualIncomingBatterId?: string;                // batter picked via Batter sheet after vacancy
  manualIncomingBatterEnd?: 'striker' | 'non-striker';

  // New optional extras fields
  noBallExtraType?: 'bye' | 'leg-bye';            // running extras type on a no-ball
  noBallExtraRuns?: number;                       // simultaneous running extras on a no-ball (0..20)
  overthrowRuns?: number;                         // overthrows attached to this delivery (0..20)
  penaltyRuns?: number;                           // penalty runs attached to this delivery (0..20)
}
```

### 6.3 Pure Default-Resolver Helper (Single Source of Truth)
Create `getEffectiveMatchConfig(config: MatchConfig)` returning resolved booleans + full `DismissalRuleSet` so `scoring.ts`, `scoringUi.ts`, `LiveScoringView.tsx`, and `MatchSetupView.tsx` never scatter `?? true` checks across the codebase.

---

## 7. Backward Compatibility Strategy

1. **Legacy saved matches (created in Phases 1–4B):**
   - Missing optional fields on `match.config` are resolved at runtime by `getEffectiveMatchConfig()` to match exact Phase 4B behavior (`allowByes: true`, `allowLegByes: true`, `allowOverthrows: true`, `allowPenaltyRuns: true`, `allowRetiredHurt: true`, `allowRetiredHurtReturn: true`, `allowRetiredOut: true`, `allowDeclarations: true`, `allowAbandonment: true`, all dismissals enabled).
   - **No automatic rewriting or migration of existing matches in IndexedDB.**
   - Old matches with `noBallPenalty: 1` keep `noBallPenalty: 1` permanently (changing default for *new* matches never alters saved matches!).
2. **Legacy deliveries (no intent or new extra fields):**
   - `noBallExtraRuns === undefined`: `getDeliveryRuns()` executes the exact existing legacy branch (`if (batRuns > 0) ... else if (extraRuns > 0) byeAdd = extraRuns`).
   - `overthrowRuns` / `penaltyRuns` undefined: treated as `0`.
   - `swapStrikeBefore` / `manualBowler` / `manualIncomingBatterId` undefined: `reconstructInningsDeliveries()` uses pre-edit baseline comparison to infer prior manual overrides deterministically, prompting confirmation on ambiguity.
3. **Existing JSON backups (v1 and v2):**
   - `validateAndNormalizeBackup` continues accepting v1 (migrating `updatedAt`) and v2 cleanly.
   - Missing optional `MatchConfig` / `DeliveryEvent` fields remain valid (optional) and resolve cleanly via `getEffectiveMatchConfig()`.
4. **Restore conflicts & match handover:**
   - Existing Phase 3 Scenario A (cross-match delivery ID collision) and Scenario B (local-only match batch validation) protections remain untouched.
   - Match-level atomic stream replacement carries the full `match.config` (including rules) and all new `DeliveryEvent` fields together — never mixing rules from one device with deliveries from another!

---

## 8. Database & Backup Schema Implications

### 8.1 IndexedDB (`CreaseCricketDB`)
- **Recommendation: Keep Dexie v2 (native IndexedDB version `20`) unchanged.**
- Every new field on `Match.config` and `DeliveryEvent` is a non-indexed optional property. IndexedDB stores arbitrary structured-clone object fields with zero migration risk and zero upgrade blockage across tabs.

### 8.2 JSON Backup Schema — Two Options (Decision Required in Section 13)

| Aspect | Option 1: Keep Backup Schema v2 (Additive Optional Fields) | Option 2: Bump Backup Schema to v3 (Accept v1, v2, v3) |
| --- | --- | --- |
| **Forward compatibility (old v2 app importing new export)** | Old v2 app *accepts* the file, **but silently strips** new `MatchConfig` / `DeliveryEvent` fields (`backup.ts` rebuilds clean objects), which would silently corrupt scores of matches using simultaneous no-ball runs / overthrows / penalty runs / custom rules! | Old v2 app **cleanly rejects** with `"Backup schema version v3 is newer than this app supports (v2). Please update Crease."` — zero silent data loss! |
| **Backward compatibility (new app importing v1/v2)** | Accepts v1 & v2 cleanly. | Accepts v1, v2, & v3 cleanly (explicit migration table: `v1 → v3`, `v2 → v3`). |
| **Complexity** | Tiny update to `validateMatchConfig` and `validateDelivery`. | Same validation update + `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]` and `LATEST_BACKUP_SCHEMA_VERSION = 3` (1-line change + tests). |

**Recommendation for approval:** **Option 2 (Backup JSON v3, accepting v1/v2/v3)** specifically because of the confirmed *mid-match friend handover* use case — if a friend happens to run an older cached PWA version, rejecting loudly prevents silent rule/score corruption! *(Not changed until approved in Section 13.)*

---

## 9. UI/UX Proposal

- **Match Rules screen (`Step 2 of 3` in Match Setup + `Rules` modal in Live Scoring):**
  - Clean card groups matching existing Crease light/dark emerald palette (`#0E6B47` / `#22A06B`, `#10201A` / `#131B17`, `#DFE4E1` / `#23302A`):
    1. *Presets* row (`Standard`, `Casual / Turf`, `Short Over (5-ball)`)
    2. *Format & Limits* (`Overs/innings`, `Balls/over`, `Players/side`, `Max overs/bowler`, `Last man batting`, optional `Max wickets`)
    3. *Wides & No-Balls* (`Wide penalty`, `Re-ball wides`, `No-ball penalty`, `Re-ball no-balls`, `Free hit on no-ball`)
    4. *Other Extras* (`Byes`, `Leg-byes`, `Overthrows`, `Penalty runs` toggles)
    5. *Dismissals & Retirements* (2-column checkbox grid matching existing `MatchSetupView` checkboxes, plus clear note: *"Free Hit always restricts delivery dismissals to allowed Run Out / Obstructing Field."*)
    6. *Match Actions* (`Declarations`, `Abandonment`)
  - Compact read-only badge strip in Step 3 (`Openers`) summarizing non-default rules before starting.
  - Lock indicator (`"Locked after 1st ball"`) when viewing Rules inside a live match with ≥1 delivery.
- **Extras Sheet (`LiveScoringView`):**
  - Hide/disable disallowed extra buttons (`Bye`, `Leg Bye`) based on `match.config`.
  - Add optional `Overthrows (+runs)` collapsible stepper/buttons inside the extra sheet (and optionally a `+ Overthrow / Penalty` option in a compact expandable row or on normal run tap via long-press/extra menu — simplest mobile UX: a small `Overthrow` / `Penalty` quick sheet button when enabled so the primary `0/1/2/3/4/6/OUT` keypad stays uncluttered!).
  - On `No Ball`, show independent `Bat runs` and `Running extras (None / Bye / Leg Bye)` controls.
- **Mobile Recent Balls Drawer:**
  - Trigger button `"Balls (N)"` visible in Live Scoring sub-bar / below current-over chips.
  - Bottom sheet (`85dvh`), sticky Innings toggle (`1st` / `2nd`), over-grouped rows with `Edit` / `Delete` actions, `375px`-safe with zero horizontal overflow.
- **Expanded Edit Ball Modal:**
  - Runs/Extras always visible; `Wicket / Retirement` and `Players & Swap` expandable sections; live one-line reconstruction impact summary; explicit confirmation step whenever `issues` contain `'confirm'`.
- **Innings Lifecycle Controls:**
  - On declared Innings Break / Match Complete: show both `"Reopen Innings"` (keeps balls) and `"Undo Last Ball & Reopen"`.
  - On empty 2nd innings (0 balls): `"Return to Innings Break"` button (and Undo redirects to the same confirmation modal).

---

## 10. Detailed Implementation Sequence (Small Checkpoints)

| Checkpoint | Scope | Files Touched | Gate Before Next Checkpoint |
| --- | --- | --- | --- |
| **CP1 — Shared Types, Rule Defaults & Backup Schema** | Add optional `MatchConfig` & `DeliveryEvent` fields, `getEffectiveMatchConfig()`, align `playersPerSide` bounds (`1..30`), update `backup.ts` validators (v3 if approved), update `scoring.ts` `getDeliveryRuns`, `getBadgeLabel`, `getMaxWickets`, `computeInnings` for simultaneous no-ball runs, overthrows, penalty runs, `swapStrikeBefore`, `manualBowler`, `manualIncomingBatter*`, and `allowedDismissals`. | `src/types/cricket.ts`, `src/utils/backup.ts`, `src/engine/scoring.ts`, `src/db/database.ts` (if version constant exported), `tests/phase4cd-rules.test.ts`, `tests/backup.test.ts` | All existing 86 + new unit tests pass, `tsc --noEmit`, `vite build`. |
| **CP2 — Deterministic Reconstruction Engine** | Implement pure `reconstructInningsDeliveries()` in `src/engine/scoring.ts` with intent preservation, baseline legacy inference, Free Hit downstream wicket detection, over-boundary bowler conflict detection, and innings-completion checks. Also apply approved F4-D4 retired-hurt partnership policy & F4-D9 comment cleanup. | `src/engine/scoring.ts`, `tests/phase4cd-reconstruction.test.ts` | Exhaustive unit tests covering edit/delete/swap/bowler/wicket/retired-hurt/Free Hit/legacy innings pass. |
| **CP3 — Phase 4D Lifecycle Fixes** | Implement F4-C1 (Undo/Reopen declared innings), F4-C2 (confirmable rollback of empty 2nd innings), F4-C3/F4-D6/F4-D7/F4-D8 minor polish. | `src/components/LiveScoringView.tsx`, `src/components/ScorecardView.tsx`, `src/utils/scoringUi.ts`, `tests/phase4d.test.ts` | Unit + live browser tests for declare→reopen, empty 2nd-innings rollback, blocked rollback after ball 1, abandoned guards. |
| **CP4 — Match Rules Screen & Live Rule Enforcement** | Convert `MatchSetupView` to 3 steps (`Teams → Rules → Openers`), add `Rules` modal in `LiveScoringView` (editable at 0 balls, locked read-only at ≥1 ball), wire rule toggles into Extras sheet (incl. simultaneous no-ball runs, overthrows, penalty runs), Wicket sheet (intersection with Free Hit), and `ScorecardView` (show `penalties` in Extras breakdown when `> 0`). | `src/components/MatchSetupView.tsx`, `src/components/MatchRulesModal.tsx` (new small focused component), `src/components/LiveScoringView.tsx`, `src/components/ScorecardView.tsx`, `src/utils/scoringUi.ts` | Live browser test creating custom-rule match, locking after ball 1, mid-match JSON export/import handover. |
| **CP5 — Expanded Edit Ball Modal & Reconstruction Wiring** | Persist `swapStrikeBefore`, `manualBowler`, `manualIncomingBatter*` on `recordDelivery()`; expand Edit Ball modal with Wicket, Bowler, Striker/Non-striker, Swap, Simultaneous No-Ball, Overthrows, Penalty Runs; wire `reconstructInningsDeliveries()` + confirmation preview into Edit & Delete transactions. | `src/components/LiveScoringView.tsx`, `src/components/EditBallModal.tsx` (optional extraction to keep `LiveScoringView` maintainable), `src/utils/scoringUi.ts` | Unit + live browser tests verifying reconstruction preview, confirmation prompts, and atomic DB rollback on injected write failure. |
| **CP6 — Mobile Recent Balls Drawer & Final Regression Sweep** | Add responsive bottom-sheet Recent Balls drawer with 1st/2nd innings toggle, over filters, explicit Edit/Delete buttons, zero horizontal overflow at `375×812`. Full end-to-end verification of Phases 1–4D including 1st-innings edit during 2nd innings updating target and result live. | `src/components/LiveScoringView.tsx`, `src/components/RecentBallsDrawer.tsx` (optional extraction) | Full test suite + `tsc --noEmit` + `vite build` + desktop/mobile browser sweep + `phase-4cd-implementation-report.md`. |

---

## 11. Testing Matrix

| # | Test Scenario | Type | Expected Result |
| --- | --- | --- | --- |
| 1 | Edit ball 1 from `0 → 1` | Unit + Browser | Ball 2 striker swaps cleanly; runs/balls credit to new striker. |
| 2 | Edit ball 3 from `wide → 0` (legal) across over boundary | Unit + Browser | Over numbers, labels, maidens, and end-of-over strike recalculate; prompts if bowler crosses into next over. |
| 3 | Delete a mid-over dot ball | Unit + Browser | Downstream strike & ball indices shift cleanly; original `sequence` preserved; no phantom states. |
| 4 | Delete a wicket ball with downstream deliveries | Unit + Browser | Emits `orphaned-incoming-batter` confirmation; after confirm, crease & stats match surviving batter. |
| 5 | Preserve intentional manual `Swap` (`swapStrikeBefore: true`) across earlier edit | Unit + Browser | Earlier `0 → 2` or `0 → 1` edit preserves the manual swap at its exact delivery. |
| 6 | Preserve intentional mid-over bowler change (`manualBowler: true`) across earlier edit | Unit + Browser | Replacement bowler stays on their delivery; emits conflict prompt if legal-ball shift crossed over boundary. |
| 7 | Wicket & incoming batter (`nextBatterId` and deferred Batter sheet pick) | Unit | `manualIncomingBatterId` preserves incoming batter across edits; dismissed batter never reappears. |
| 8 | Retired hurt & returning batter | Unit + Browser | Under approved F4-D4 policy, partnerships split/label cleanly; returning batter clears `isRetiredHurt`. |
| 9 | Free Hit state through edits/deletions | Unit + Browser | Adding/deleting earlier `no-ball` recomputes `wasFreeHit`; warns if downstream wicket becomes disallowed on Free Hit; raw `isFreeHit` never persisted. |
| 10 | Undo after declared innings 1 (`innings-break → live`) | Unit + Browser | Clears `declared` and `endedAt`; both Reopen (keep balls) and Undo Last Ball & Reopen work. |
| 11 | Undo after declared innings 2 (`completed → live`) | Unit + Browser | Clears `declared`, `endedAt`, and `result`; returns to live scoring. |
| 12 | Rollback empty 2nd innings (`0` balls) | Unit + Browser | Confirm modal removes `inningsMeta[2]`, keeps innings 1 & target intact, restores `'innings-break'` and opener draft picks. |
| 13 | Block rollback after 2nd-innings ball exists | Unit + Browser | Transaction checks `count > 0` and blocks rollback with clear notice. |
| 14 | Wide penalty (`0, 1, 2`) & `reballWides` (`true / false`) | Unit | Exact `wideAdd`, `legalBalls`, `bowlerRuns`, and `overBallLabel`. |
| 15 | No-ball penalty (`0, 1, 2`) & `reballNoBalls` (`true / false`) | Unit | Exact `noBallAdd`, Free Hit behavior, `legalBalls`, and `bowlerRuns`. |
| 16 | Simultaneous no-ball `batRuns > 0` + `noBallExtraType: 'bye'/'leg-bye'` + `noBallExtraRuns > 0` | Unit + Browser | Batter gets `batRuns`, extras get `noBallAdd` + `bye`/`leg-bye`, bowler charged `noBallAdd + batRuns`, strike rotates on odd `batRuns + noBallExtraRuns`. |
| 17 | Overthrows on normal, wide, no-ball, bye, and leg-bye deliveries | Unit + Browser | Treated as runs on same delivery (no extra ball), correct attribution, no false 4/6 boundary count. |
| 18 | Penalty runs attached to delivery | Unit + Browser | Added to `extras.penalties`, `totalRuns`, not credited to batter/bowler, visible in Scorecard Extras line. |
| 19 | Configurable `ballsPerOver` (`4, 5, 6, 8`) & `oversPerInnings` | Unit | Correct overs display, CRR/RRR, maidens, and innings completion. |
| 20 | Dismissal restrictions + Free Hit intersection | Unit + Browser | Disabled dismissals hidden/rejected; Free Hit allows only intersection of whitelist & enabled rules. |
| 21 | Maximum wickets (`lastManBatting`, squad size, `maxWicketsOverride`) | Unit | Innings completes at exact configured wicket count; `margin` in wickets result matches! |
| 22 | Rule locking after first delivery (and unlock if ball 1 undone) | Browser | Editable at 0 balls (in-transaction `count === 0` guard); locked read-only at ≥1 ball. |
| 23 | Backup & restore of custom rules + new delivery fields | Unit + Browser | Export → Merge/Replace preserves all rules, `noBallExtra*`, `overthrowRuns`, `penaltyRuns`, intent flags. |
| 24 | Mid-match backup handover to fresh device | Browser | Export live match with custom rules & manual swap → import on clean DB → resume scoring seamlessly with identical state & locked rules. |
| 25 | Legacy v1 & v2 backup compatibility + Phase 1–4B regression | Unit | All 86 existing tests remain green; old backups migrate & replay identically. |
| 26 | Mobile Recent Balls drawer (`375×812`) + 1st-innings edit during 2nd innings | Browser | Zero horizontal overflow; editing 1st-innings ball live updates `Chasing X`, `Need Y`, `inningsMeta[2].target`, and `match.result`! |
| 27 | Write-failure atomicity on reconstruction edit/delete | Browser | Injected `QuotaExceededError` rolls back ALL changed rows, keeps modal open, preserves transient crease state. |
| 28 | Abandoned-match hard block across all new mutations | Unit + Browser | Direct URL, stale-UI race, Drawer Edit/Delete, Rollback, Rules edit all rejected inside Dexie transaction. |

---

## 12. Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Silent corruption if old v2 PWA imports backup with new rule/extra fields** | High (scores wrong on friend's device) | Bump backup schema to **v3** (Option 2 in Section 8.2) so older apps reject cleanly with an update message. |
| **Accidental override of legacy manual swap/bowler switch during reconstruction** | High | Baseline old-stream diff detects unexplained swaps & bowler changes and triggers scorer confirmation rather than silently overwriting. |
| **Simultaneous edit of rules right as ball 1 is recorded** | Medium | Inside the `saveMatchRules` transaction, assert `deliveryCount === 0` and reject if any delivery exists. |
| **1st-innings edit during 2nd innings flips match `completed ↔ live`** | Medium | `refreshMatchSummary` already recalculates `inningsMeta[2].target`, `status`, and `result` atomically; add explicit notice in confirmation dialog when an edit would change match completion/result. |
| **Large `LiveScoringView.tsx` file growth (~1,900 lines already)** | Low–Medium | Extract `MatchRulesModal.tsx`, `RecentBallsDrawer.tsx`, and `EditBallModal.tsx` as focused components in CP4–CP6 without altering existing behavior. |
| **Career stats `ballsPerOver` hardcoded to `6` (`scoring.ts:1082–1083`)** | Low | Document clearly in UI (or decide if mixed-format career overs should be shown in 6-ball equivalents). |
| **Overthrow boundary edge case on strike rotation** | Low | Document rule clearly in UI helper text; scorer can always use manual `Swap` for edge-case boundary overthrows. |
| **Casual 1-player `lastManBatting` backup rejection (`backup.ts:355`)** | Low | Relax `backup.ts` `playersPerSide` minimum from `2` to `1` in CP1. |

---

## 13. Decisions Requiring Your Explicit Approval

Please confirm each item below before any Phase 4C/4D implementation begins:

1. **Retired-Hurt Partnership Policy (F4-D4):**
   - **Option A / C (Recommended):** Split partnership on `retired-hurt` (close stand as unbroken with `ret. hurt` marker, start fresh pairing with survivor + incoming batter, label resumed stands chronologically).
   - **Option B:** Keep current combined stand behavior.
2. **Default `noBallPenalty` for NEW matches (Section 5.2):**
   - **Brief says:** default **`0` runs**.
   - **Current codebase (`MatchSetupView.tsx`, `seed.ts`) uses:** default **`1` run** (standard cricket law).
   - Confirm whether new matches should default to **`0`** or **`1`**. *(Existing saved matches and backups will keep their stored value either way.)*
3. **Backup JSON Schema Version (Section 8.2):**
   - **Option 2 (Recommended):** Bump to **v3** (supporting v1, v2, and v3 with explicit migrations) to protect mid-match device handover against older cached v2 apps silently dropping custom rules/extras.
   - **Option 1:** Keep **v2** with additive optional fields.
4. **Simultaneous No-Ball Runs (`noBallExtraType` + `noBallExtraRuns`):**
   - Confirm approving the additive optional `DeliveryEvent` fields so a no-ball can hold `batRuns` AND running `bye`/`leg-bye` simultaneously (and distinguish `leg-bye` from `bye` off a no-ball).
5. **Default `allowPenaltyRuns` and Standalone Penalty Events (Section 5.3):**
   - Confirm default (`true` vs `false`) and whether attaching penalty runs to a delivery is sufficient for now, or if standalone zero-ball penalty events between deliveries are also required.
6. **Automatic Strike Rotation (Section 5.6):**
   - Confirm keeping odd-run strike rotation and end-of-over strike rotation strictly automatic (recommended), or making them configurable toggles in Match Rules.
7. **Career Stats `oversBowled` / `economy` with Non-6-Ball Overs (`scoring.ts:1082–1083`):**
   - Keep hardcoded 6-ball career equivalent for now (deferring to Phase 5), or address inside Phase 4C/4D?
8. **Optional `maxWicketsOverride` & `caught-and-bowled` sharing `caught` rule toggle:**
   - Confirm adding optional `maxWicketsOverride` and having `caught-and-bowled` follow the `caught` dismissal toggle.
9. **Approval of Checkpoint Sequence (CP1 → CP6):**
   - Confirm starting with **CP1** once decisions 1–8 are approved.

---

## 14. Confirmation of Design-Only Constraints

- **No source files, tests, `package.json`, IndexedDB schema, or backup schema were modified.**
- **No Phase 4C, 4D, 5, or 6 implementation has started.**
- **Only `docs/audit/phase-4cd-design-report.md` was created.**
- **Stopping here pending explicit user approval.**
