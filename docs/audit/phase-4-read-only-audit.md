# Crease Cricket Scorecard PWA — Phase 4 Read-Only Audit & Implementation Plan

**Phase:** 4 — Live Scoring UI, Delivery Correction & Undo Consistency  
**Mode:** Read-only audit & planning (no source files, tests, `package.json`, or schemas modified)  
**Baseline:** Phases 1, 2, and 3 completed and accepted (IndexedDB schema v2, backup schema v2)

---

## 1. Executive Summary

Phase 1 hardened the scoring engine's free-hit rules, mid-over bowler tracking, and edge-case calculations; Phase 2 added atomic Dexie transactions, write locking, and live-match recovery; Phase 3 hardened backup validation and conflict-safe restore. This read-only audit inspects whether the **live scoring UI, delivery correction flow, undo flow, and scorecard ball-by-ball views** uphold those guarantees.

**Headline takeaway:** The scoring engine is largely ahead of the UI. While Phase 1 rules prevent disallowed free-hit dismissals from corrupting totals or career stats, **the live scoring UI still exposes every dismissal option on a free hit, defaults to `'caught'`, persists phantom `wicket` objects, and displays them as real wickets in ball logs.** In addition, the **inline delivery correction flow is dangerously incomplete** — it only edits `batRuns`, `extraType`, and `extraRuns` (with no mutual exclusion, no upper/integer clamping, no delete confirmation, no mobile access beyond the current over, and no stale-state clearing), persists derived `isFreeHit` booleans into IndexedDB, and **cannot safely recalculate downstream batter/bowler identities when an earlier edit changes strike rotation, wickets, or legal-ball count**. Finally, **undo has a dead end across innings transitions and declared innings**, `inningsMeta[2].target` can go stale after 1st-innings edits, `LiveScoringView` renders the scoring keypad on an `abandoned` match if opened directly via URL, and `initInningsBreakDefaults()` triggers `setState` synchronously during render.

**Totals identified:**
- **Confirmed bugs:** 14 (0 Critical, 6 High, 6 Medium, 2 Low)
- **Conditional bugs:** 3 (2 Medium, 1 Low)
- **Improvements / tech debt:** 5 (2 Medium, 3 Low)

**Schema impact for Phase 4:** **None.** All recommended fixes preserve React + TypeScript + Vite + Dexie.js, IndexedDB schema v2, backup schema v2, and all Phase 1/2/3 guarantees.

---

## 2. Files and Workflows Inspected

| File | Coverage | Workflows Audited |
|---|---|---|
| `src/components/LiveScoringView.tsx` (lines 1–1523) | Full file | Live scoring keypad, transient crease overrides (`manualSwapForSeq`, `pendingBatterId`, `pendingBowlerId`), free-hit display & Wicket sheet, Extra sheet, Bowler/Batter sheets, Edit/Delete delivery modal, Undo, Innings break & start 2nd innings, Declare/Abandon, Match complete screen |
| `src/components/ScorecardView.tsx` (lines 1–502) | Full file | Innings toggle, over-by-over breakdown, ball-by-ball log, Resume action visibility, `didNotBat` |
| `src/engine/scoring.ts` (key sections: lines 1–105, 155–270, 395–865, 1050–1085) | All Phase 4–relevant logic | `FREE_HIT_ALLOWED_DISMISSALS`, `NON_DELIVERY_MATCH_EVENTS`, `isDismissalAllowedOnFreeHit`, `getDeliveryRuns`, `getBadgeLabel`, `computeInnings` replay/lineup overrides/free-hit/retirement/partnership/over/completion logic, `computeAllPlayerCareerStats` fielding guard |
| `src/db/database.ts` (lines 155–240) | `refreshMatchSummary` & surrounding helpers | Match status transitions (`live`, `innings-break`, `completed`, `abandoned`), summary recomputation, `declared` persistence interaction with Undo |
| `src/App.tsx` (lines 200–320) | Route mounting | Direct `#/live/<matchId>` mounting of `LiveScoringView` vs `ScorecardView` |
| `src/utils/backup.ts` (grep verification) | `isFreeHit` field handling | Confirmed optional `isFreeHit` preservation on import (`lines 748, 769`) |

---

## 3. Findings

Findings are grouped by audit area and classified as **Confirmed bug**, **Conditional bug**, or **Improvement / tech debt**.

---

### Area A: Free-Hit Dismissal UI

#### F4-A1 — Wicket sheet defaults to `'caught'` and allows selecting disallowed dismissals on a free hit
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/components/LiveScoringView.tsx` — `DISMISSAL_OPTIONS` (lines 41–53), `openWicketSheet` (lines 316–325), Wicket sheet `<select>` (lines 1152–1174)
- **Current behavior:**
  - When `activeInnings.nextBallIsFreeHit === true`, `openWicketSheet()` still initializes `dismissalType` to `'caught'` (line 317).
  - The `<select>` renders all 11 entries of `DISMISSAL_OPTIONS` including `bowled`, `caught`, `caught-and-bowled`, `lbw`, `stumped`, and `hit-wicket` with none disabled or hidden. Only a passive amber text banner is shown (lines 1152–1156).
  - Confirming submits the delivery with `wicket: { dismissalType: 'caught', ... }`. The engine (`scoring.ts:536–542`) ignores the disallowed delivery dismissal for totals/stats, leaving a phantom `wicket` object persisted in IndexedDB while the scorer sees a dot ball (or runs) and no wicket added.
- **Expected behavior:**
  - Derive allowed choices on a free hit strictly from the Phase 1 engine exports: `FREE_HIT_ALLOWED_DISMISSALS` (`run-out`, `obstructing-field`) plus `NON_DELIVERY_MATCH_EVENTS` (`retired-hurt`, `retired-out`, `timed-out`, clearly labeled as match events that preserve the free hit rather than consuming it).
  - Default `dismissalType` to `'run-out'` when `activeInnings.nextBallIsFreeHit === true`.
  - Either filter disallowed options out or mark them `disabled` with an explicit `(Not allowed on Free Hit)` label, **and** add a defensive guard in `handleConfirmWicket` rejecting disallowed free-hit delivery dismissals with a visible error notice.
- **Reproduction scenario:**
  1. Start a match and record a `No Ball` (with `freeHitOnNoBall: true`).
  2. Confirm scoreboard displays `FREE HIT ·`.
  3. Tap `OUT` and immediately tap `Confirm Wicket` (or pick `Bowled` / `LBW` / `Stumped`).
  4. A delivery with `wicket.dismissalType = 'caught'` is written to IndexedDB even though wickets remain `0`.
- **Minimal fix:** Import `FREE_HIT_ALLOWED_DISMISSALS` and `NON_DELIVERY_MATCH_EVENTS` from `../engine/scoring`; filter/disable disallowed types in the `<select>`; default `openWicketSheet()` to `'run-out'` on a free hit; validate inside `handleConfirmWicket` before calling `recordDelivery`.
- **Required regression tests:**
  - Unit/component test: opening Wicket sheet on a free hit defaults to `'run-out'` and prevents submitting `bowled`/`caught`/`caught-and-bowled`/`lbw`/`stumped`/`hit-wicket`.
  - Unit/component test: `run-out`, `obstructing-field`, `retired-hurt`, `retired-out`, and `timed-out` remain selectable and recordable on a free hit (with `retired-*`/`timed-out` preserving `nextBallIsFreeHit`).
  - Engine guard regression: wide followed by another ball on a free hit keeps free-hit UI restrictions active until a valid delivery completes.

#### F4-A2 — Ball-by-ball logs render disallowed free-hit `event.wicket` labels as real dismissals
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (lines 730–733) and `src/components/ScorecardView.tsx` (lines 479–483)
- **Current behavior:**
  - Both ball-by-ball lists check `d.event.wicket` directly rather than checking `!d.isWicketDisallowedOnFreeHit && d.event.wicket`.
  - Because `computeInnings` (`scoring.ts:699`) computes `badgeLabel` using `effectiveWicket ?? null`, the badge correctly shows `•` or runs, **while the text right beside it prints `— Caught` (LiveScoringView) or red `Caught` (ScorecardView)**.
  - Note: Career fielding stats in `scoring.ts:1064` already check `if (d.isWicketDisallowedOnFreeHit) continue;`, so career stats are not affected.
- **Expected behavior:**
  - Only render dismissal labels as active wickets when `d.event.wicket && !d.isWicketDisallowedOnFreeHit`. For any historical record imported/saved before Phase 4 that contains a disallowed free-hit dismissal, either omit the dismissal text or show a muted note such as `(Caught — not out, Free Hit)`.
- **Reproduction scenario:** Record or import a delivery on a free hit containing `wicket.dismissalType = 'caught'`. View the Recent Balls log on desktop or the Balls tab in `ScorecardView`. Badge reads `•` while label reads `Caught`.
- **Minimal fix:** Gate both JSX blocks on `d.isWicketDisallowedOnFreeHit`.
- **Required regression tests:** Verify both views suppress active red wicket styling for deliveries with `isWicketDisallowedOnFreeHit === true` while keeping normal styling for `run-out` / `obstructing-field` / `retired-*` / `timed-out`.

#### F4-A3 — Wicket sheet leaks stale `run-out` runs/extra fields into other dismissal types
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` — `handleConfirmWicket` (lines 327–352), Wicket sheet inputs (lines 1201–1262)
- **Current behavior:**
  - The "Runs completed" and "Extra on ball" controls are rendered only when `dismissalType === 'run-out'` (line 1219).
  - However, `handleConfirmWicket` (lines 331–339) only gates `crossed` on `isRunOut`; it does **not** gate `batRuns`, `extraType`, or `extraRuns` on `isRunOut`.
  - If a user picks `run-out`, enters `wicketRuns = 2` and `wicketExtraType = 'wide'`, and switches back to `caught` (or `obstructing-field`), the hidden stale values are still persisted on the `caught` dismissal.
  - Additionally, `wicketRuns` `onChange` (line 1231) uses `Number(e.target.value) || 0` with no integer truncation or `0..6` clamping, allowing negative or decimal values.
  - Also, when `dismissalType === 'run-out'` and `wicketExtraType === 'no-ball'`, `handleConfirmWicket` puts `wicketRuns` into `batRuns` with no way to record running byes off a no-ball during a run-out.
- **Expected behavior:**
  - Gate `batRuns`, `extraType`, and `extraRuns` explicitly by dismissal type (resetting hidden fields when changing `dismissalType`, and enforcing safe bounds inside `handleConfirmWicket`).
  - Clamp `wicketRuns` to non-negative integers (e.g., `Math.min(6, Math.max(0, Math.trunc(Number(e.target.value) || 0)))`).
- **Reproduction scenario:** Open Wicket sheet → choose `Run Out` → enter `2` runs and `Wide` → switch dismissal type to `Caught` → confirm. Saved event has `dismissalType: 'caught'`, `extraType: 'wide'`, `extraRuns: 2`.
- **Minimal fix:** Clear `wicketRuns`, `wicketExtraType`, and `wicketCrossed` when switching away from `run-out` (and clear `fielderId` when dismissal type doesn't accept a fielder), clamp `wicketRuns`, and enforce the same gating inside `handleConfirmWicket`.
- **Required regression tests:** Switch from `run-out` (with runs + wide) to `caught` and verify saved delivery has `batRuns: 0, extraType: undefined, extraRuns: 0`. Test negative/decimal `wicketRuns` input clamping.

#### F4-A4 — Wicket sheet allows selecting the non-striker for striker-only dismissals
- **Classification:** Confirmed bug
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` (lines 1176–1199)
- **Current behavior:** The "Batter dismissed" toggle allows picking either `effStrikerId` or `effNonStrikerId` for every dismissal type, including `bowled`, `caught`, `caught-and-bowled`, `lbw`, `stumped`, and `hit-wicket`.
- **Expected behavior:** Restrict `non-striker` dismissal selection to dismissal types where the non-striker can actually be dismissed or retire (`run-out`, `obstructing-field`, `retired-hurt`, `retired-out`, `timed-out`). Reset `dismissedId` back to `effStrikerId` when switching to a striker-only dismissal.
- **Minimal fix:** Disable or hide the non-striker button when the chosen `dismissalType` is striker-only; auto-select `effStrikerId`.
- **Required regression tests:** Switching from `run-out` (non-striker selected) to `caught` resets `dismissedId` to striker.

#### F4-A5 — Free-hit banner has low mobile prominence
- **Classification:** Improvement / tech debt
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` (lines 553–556)
- **Current behavior:** Free-hit state is shown only as inline plain text (`FREE HIT · `) inside the small right-aligned `CRR` label.
- **Expected behavior:** Display a clear, unmistakable Free Hit visual indicator on the scoreboard card (and keep it visible across subsequent wides and no-balls until a legal delivery completes).
- **Minimal fix:** Dedicated high-contrast amber badge/strip in the scoreboard card header when `activeInnings.nextBallIsFreeHit` is true.
- **Required regression tests:** Browser smoke verification confirming visibility across No Ball → Wide → valid ball.

---

### Area B: Inline Delivery Correction & Reconstruction

#### F4-B1 — Editing or deleting an earlier delivery leaves downstream stored `strikerId`, `nonStrikerId`, and `bowlerId` overrides frozen (silent score/stat corruption)
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/components/LiveScoringView.tsx` (`handleSaveEditedBall` lines 441–454, `handleDeleteEditedBall` lines 456–469) + `src/engine/scoring.ts` (`computeInnings` lineup overrides lines 407–454)
- **Current behavior:**
  - `computeInnings` replays events in sequence order, **applying `event.strikerId`, `event.nonStrikerId`, and `event.bowlerId` as explicit overrides at the start of every delivery** (`scoring.ts:407–437, 451–454`).
  - `handleSaveEditedBall` updates only the single edited row (`db.deliveries.put(ballToSave)`), and `handleDeleteEditedBall` deletes only the single row (`db.deliveries.delete(ballId)`). Neither reconciles subsequent deliveries in that innings.
  - Consequences:
    1. **Runs edit breaks strike rotation:** Ball 1 is edited from `0` to `1` run. `computeInnings` correctly swaps strike at the end of ball 1 — **then immediately reads ball 2's stored `event.strikerId` and forces the old batter back on strike.** Ball 2's runs and balls faced are credited to the wrong batter for the rest of the over.
    2. **Extra-to-legal edit breaks over boundaries:** Ball 3 is edited from `wide` to `0` (legal). `legalBalls` shifts by +1, moving ball 6 into over 2 — yet ball 7's stored `event.bowlerId` (and end-of-over strike) remains frozen at the original sequence position.
    3. **Deleting a wicket ball orphans incoming batter:** If ball 2 (wicket, incoming batter C) is deleted, ball 3's stored `event.strikerId = C` still inserts batter C without any wicket having fallen.
- **Expected behavior:**
  - Distinguish **intentional manual lineup overrides** (explicit strike swap via Swap button, mid-over bowler replacement, incoming batter pick, returning retired-hurt player) from **auto-computed strike/bowler continuity**.
  - When a delivery is edited or deleted mid-stream, deterministically reconstruct the affected innings' downstream deliveries (or recompute un-overridden `strikerId`/`nonStrikerId` while preserving intentional manual overrides — see Section 5 & Section 7 for exact design and backward-compatibility trade-offs).
  - If a safe automatic reconstruction cannot disambiguate an edit (e.g., deleting a wicket whose incoming batter already batted in later balls, or changing an extra into a legal ball across a bowler change), either warn the user clearly or apply a well-defined reconstruction policy with preview before saving.
- **Reproduction scenario:**
  1. Bowl ball 1 as `0` (A faces, B non-striker).
  2. Bowl ball 2 as `4` (A faces again). Score is `4/0`, A has `4 (2)`.
  3. Edit ball 1 from `0` to `1`.
  4. Expected: A has `1 (1)`, B has `4 (1)`. Actual: A has `5 (2)`, B has `0 (0)` because ball 2's stored `strikerId` overrides strike back to A.
- **Minimal fix:** Introduce a dedicated reconstruction helper (e.g., `reconstructInningsAfterEdit` in `src/engine/scoring.ts`) invoked inside the same Dexie transaction as `handleSaveEditedBall` / `handleDeleteEditedBall`. Phase 4C details the exact algorithm and backward-compatibility handling (no schema version bump required if using careful delta/replay inference; optional metadata field only if ever approved later).
- **Required regression tests:**
  - Edit ball 1 `0 → 1`: verify ball 2 striker swaps and runs/balls credit to B.
  - Edit ball 3 `wide → 0`: verify over length, ball labels, over summaries, maidens, and end-of-over strike rotation recalculate cleanly.
  - Edit ball 1 `1 → 0` while preserving an intentional mid-over bowler change on ball 4: verify bowler change stays intact while striker order updates.
  - Delete a mid-over dot ball vs deleting a wicket ball (with/without subsequent deliveries).

#### F4-B2 — Edit Ball modal lacks mutual exclusion, upper/integer clamping, delete confirmation, and wicket/player fields
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/components/LiveScoringView.tsx` (lines 1403–1500)
- **Current behavior:**
  1. **Missing fields:** The modal only allows editing `batRuns`, `extraType`, and `extraRuns`. It provides **no controls** for `bowlerId`, `strikerId`, `nonStrikerId`, or `wicket` (cannot add, remove, or change a dismissal, dismissed batter, fielder, `crossed`, or `nextBatterId`).
  2. **No mutual exclusion between `extraType`, `batRuns`, and `extraRuns`:**
     - Changing `extraType` to `'wide'`, `'bye'`, or `'leg-bye'` retains the previous `batRuns` value (e.g., `4`). `scoring.ts` ignores `batRuns` for those types, but the stale value stays persisted in IndexedDB and reappears if the user later switches back to `None` or `'no-ball'`.
     - Changing `extraType` to `'bye'` or `'leg-bye'` when `extraRuns === 0` allows saving a `0`-run bye/leg-bye (`scoring.ts` renders `0b` / `0lb`).
     - Changing `extraType` to `'no-ball'` allows **both** `batRuns > 0` AND `extraRuns > 0` simultaneously, even though the engine (`scoring.ts:183–191, 612–613`) treats them as mutually exclusive (`if (batRuns > 0)` ignores `extraRuns`).
  3. **Weak numeric clamping:** Both inputs declare HTML `max={6}` but `onChange` only executes `Math.max(0, Number(e.target.value) || 0)` (lines 1435, 1473), permitting values like `99` or `2.5` to be typed and saved.
  4. **No delete confirmation:** Clicking `Delete` (lines 1480–1488) permanently removes the delivery immediately with zero confirmation dialog.
  5. **Backdrop/close not disabled while saving:** Lines 1407 and 1417 let users dismiss the modal while `isSaving` is true.
- **Expected behavior:**
  - Normalize fields on `extraType` change and on save (mirroring `handleConfirmExtra` / `getDeliveryRuns`: zero `batRuns` on `wide`/`bye`/`leg-bye`; enforce `extraRuns >= 1` on `bye`/`leg-bye`; clear `extraRuns` when `no-ball` has `batRuns > 0` and clear `batRuns` when `extraType` is cleared to `undefined`? — actually keep `batRuns` when switching to `None`, zero `extraRuns` when `None`).
  - Clamp both numeric inputs to integers `0..6` (or a sensible upper bound like `0..7` / `0..10` for overthrows; align with live sheet rules).
  - Add a confirmation step (or `ConfirmModal`) before deleting a delivery.
  - Disable modal dismissal while `isSaving`.
  - Expand the modal in Phase 4B to support editing `bowlerId` (and optional wicket correction/removal once reconstruction from 4C is in place).
- **Reproduction scenario:** Edit a `4`-run ball → switch Extra Type to `Bye` with `extraRuns: 0` → click Save. Persists `{ batRuns: 4, extraType: 'bye', extraRuns: 0 }`, rendering badge `0b`.
- **Minimal fix:** Extract a pure `normalizeEditedDelivery(event)` helper used by both the modal's `onChange` handlers and `handleSaveEditedBall`; clamp integers; guard close handlers with `if (!isSaving)`; add delete confirmation modal; add `bowlerId` & wicket editing controls coordinated with 4C.
- **Required regression tests:** Verify normalization across every `extraType` transition, integer/bounds clamping, zero-bye prevention, and `no-ball` mutual exclusion.

#### F4-B3 — Saving an edited ball persists the derived `isFreeHit` flag into IndexedDB
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (lines 611, 720, 443–446) and `src/engine/scoring.ts` (line 695)
- **Current behavior:**
  - `computeInnings` emits `event: { ...event, isFreeHit: wasFreeHit }` (line 695) — a derived copy with the computed free-hit flag attached.
  - Both click handlers (`currentOverBalls` chip at line 611, Recent Balls list at line 720) pass `b.event` / `d.event` directly into `setEditingBall(...)`.
  - `handleSaveEditedBall` writes `ballToSave` straight to `db.deliveries.put(ballToSave)` (line 446), persisting the derived `isFreeHit` boolean onto the stored `DeliveryEvent` (and into subsequent JSON backups via `backup.ts:748, 769`).
  - If an earlier no-ball is later edited or deleted, that persisted `isFreeHit` flag on downstream records becomes permanently stale in IndexedDB/exports.
- **Expected behavior:**
  - Strip derived `isFreeHit` (or read the raw stored record from `deliveries` prop / DB by `id`) before saving edited deliveries. `isFreeHit` should remain a computed property during replay rather than a stale snapshot written by edits.
- **Reproduction scenario:** Record a No Ball, then a legal dot ball. Tap the dot ball chip and click Save Correction without changing anything. Inspect IndexedDB `deliveries` row: `isFreeHit: true` is now persisted on the raw event.
- **Minimal fix:** Destructure `{ isFreeHit: _derived, ...rawToSave } = editingBall` inside `handleSaveEditedBall` (or open the editor using the original un-augmented `DeliveryEvent`).
- **Required regression tests:** Editing a delivery on a free hit must not persist a stale `isFreeHit` flag onto the raw IndexedDB row.

#### F4-B4 — `handleSaveEditedBall` and `handleDeleteEditedBall` do not clear stale transient crease overrides
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/components/LiveScoringView.tsx` (lines 441–469)
- **Current behavior:**
  - Unlike `handleUndo` (lines 279–281) and `recordDelivery` (lines 251–253), neither `handleSaveEditedBall` nor `handleDeleteEditedBall` clears `manualSwapForSeq`, `pendingBatterId`, or `pendingBowlerId`.
  - Example: User completes an over, picks `pendingBowlerId = BowlerB`, then deletes ball 6 of the previous over. `activeInnings.awaitingNewBowler` becomes `false`, **yet `pendingBowlerId` remains `BowlerB`**, silently switching the bowler mid-over when the user taps the next run!
  - Example: User taps `Swap`, then edits ball 6 from `0` to `1` (which already swapped strike). `lastSeq` hasn't changed, so `manualSwapForSeq === lastSeq` stays `true` — **double-swapping strike back to the wrong batter!**
- **Expected behavior:** Clear `manualSwapForSeq`, `pendingBatterId`, and `pendingBowlerId` after any delivery edit or deletion succeeds (matching `handleUndo`).
- **Minimal fix:** Add the three `set...` resets after `if (!res.ok) return;` in both `handleSaveEditedBall` and `handleDeleteEditedBall`.
- **Required regression tests:** Pick `pendingBowlerId` / toggle `Swap`, edit/delete a ball, confirm transient overrides are cleared and effective striker/bowler match computed innings state.

#### F4-B5 — Editing 1st-innings deliveries leaves persisted `match.inningsMeta[2].target` stale
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (lines 385, 441–469), `src/db/database.ts` (`refreshMatchSummary` lines 184–201)
- **Current behavior:**
  - `handleStartSecondInnings` persists `inningsMeta[2].target = inn1.totalRuns + 1` in IndexedDB (line 385).
  - Live UI (`LiveScoringView.tsx:89`, `ScorecardView.tsx:57`) and `refreshMatchSummary` (`database.ts:192`) dynamically pass `inn1.totalRuns + 1` into `computeInnings`, so live chase calculations stay accurate.
  - However, `refreshMatchSummary` never updates the stored `match.inningsMeta[2].target` field, so raw IndexedDB records and JSON backups retain an outdated target if a 1st-innings ball is ever edited or deleted.
- **Expected behavior:** Keep `match.inningsMeta[2].target` synced to `inn1.totalRuns + 1` inside `refreshMatchSummary` whenever `match.inningsMeta[2]` exists (or treat `target` as dynamically derived with synced persistence).
- **Minimal fix:** Update `inningsMeta[2].target` in `refreshMatchSummary` when `inn1.totalRuns + 1 !== match.inningsMeta[2].target`.
- **Required regression tests:** Start 2nd innings (target 11), edit a 1st-innings ball from `0` to `4`, verify persisted `match.inningsMeta[2].target === 15` and `match.result` updates cleanly if completed.

#### F4-B6 — Mobile users cannot edit deliveries from earlier overs
- **Classification:** Improvement / tech debt
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (lines 705–742) and `src/components/ScorecardView.tsx` (read-only)
- **Current behavior:** The Recent Balls edit log has `hidden lg:block` (line 706). On phones and narrow tablets, users can only tap ball chips in `currentOverBalls` (lines 607–616). Once an over completes (or the 2nd innings starts), earlier deliveries cannot be corrected on mobile without undoing back to them.
- **Expected behavior:** Provide a compact mobile-accessible collapsible "Recent Balls / Edit" drawer or button in `LiveScoringView` (and optionally access previous innings deliveries from the active match view) without cluttering the one-handed keypad.
- **Minimal fix:** Add a mobile toggle button/sheet rendering the same Recent Balls list already built for desktop.
- **Required regression tests:** Manual mobile viewport (`375px`) check verifying a ball from an earlier over can be opened and corrected.

---

### Area C: Undo Consistency

#### F4-C1 — Undo on a declared innings deletes the last ball but leaves the innings permanently `declared` / `innings-break` / `completed`
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/components/LiveScoringView.tsx` (`handleUndo` lines 257–283, `handleDeclareInnings` lines 402–423) + `src/db/database.ts` (`refreshMatchSummary` lines 206–220) + `src/engine/scoring.ts` (lines 824–826)
- **Current behavior:**
  - Ending an innings via "End innings" sets `inningsMeta[n].declared = true` and `endedAt` (line 412).
  - `refreshMatchSummary` calls `computeInnings`, which checks `if (meta.declared) { isComplete = true; }` (`scoring.ts:824–826`).
  - If the user taps `"Undo last ball of 1st innings"` (line 851) on the Innings Break screen or `"Undo Last Ball"` (line 769) on the Match Complete screen after declaring, `handleUndo` deletes the delivery **without clearing `declared`/`endedAt`**, so `match.status` remains `'innings-break'` or `'completed'` with a stale final state and fewer balls than when declared.
- **Expected behavior:** Either:
  - Clear `declared` and `endedAt` on the active innings when undoing on a declared innings (returning the match to `'live'`), **or**
  - Provide an explicit `"Reopen innings"` action alongside Undo and prevent silent ball deletion while `declared: true`.
  - Best UX for casual/club scoring: clear `declared`/`endedAt` inside the same atomic Undo transaction when `meta.declared === true` (and confirm with the user via notice: `"Last ball undone and innings reopened."`).
- **Reproduction scenario:** Score 1 over (not all out, overs remaining) → tap `End innings` → confirm → on Innings Break screen, tap `Undo last ball of 1st innings`. Ball 6 is deleted (score drops), **but screen stays stuck on Innings Break** instead of returning to live scoring.
- **Minimal fix:** Inside `handleUndo`'s transaction, if `latest.inningsMeta[targetInnings].declared` is true, unset `declared` and `endedAt` before calling `refreshMatchSummary(match.id)`.
- **Required regression tests:** Declare innings 1 → Undo → verify `declared` is cleared, `match.status === 'live'`, and last ball removed. Same test for declared innings 2 (`completed → live`).

#### F4-C2 — Undo hits a dead end immediately after starting 2nd innings (0 balls bowled in innings 2)
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (`activeInningsNumber` line 93, `handleUndo` lines 257–283)
- **Current behavior:**
  - Once `handleStartSecondInnings` persists `match.inningsMeta[2]`, `activeInningsNumber` flips to `2`.
  - If the scorer realizes they started the 2nd innings by mistake (or need to undo the final ball of the 1st innings), tapping `Undo` queries `[match.id, 2]`, finds 0 deliveries, and displays `'No deliveries to undo.'`. There is no way to roll back to the innings break.
- **Expected behavior:** When `activeInningsNumber === 2` and innings 2 has 0 deliveries, offer a controlled action (or confirmation inside Undo) to roll back starting the 2nd innings (remove `inningsMeta[2]`, set `currentInningsNumber: 1`, call `refreshMatchSummary`), returning safely to `'innings-break'` so the user can adjust openers or undo the last ball of innings 1.
- **Reproduction scenario:** Finish innings 1 → tap `Start 2nd Innings` → immediately tap `Undo` before bowling a ball. Alert reads `'No deliveries to undo.'`.
- **Minimal fix:** When `innDeliveries.length === 0 && activeInningsNumber === 2`, expose a confirmable "Undo 2nd innings start" flow (avoid silently deleting `inningsMeta[2]` on a stray single tap without confirmation).
- **Required regression tests:** Start 2nd innings → roll back start → verify `match.inningsMeta[2]` is undefined, `match.status === 'innings-break'`, and innings 1 deliveries remain untouched.

#### F4-C3 — Missing `disabled={isSaving}` guards on transition, undo, and utility buttons
- **Classification:** Confirmed bug
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` — lines 767–773 (`Undo Last Ball` on complete screen), 842–855 (`Start 2nd Innings` & `Undo last ball of 1st innings` on break screen), 932–988 (`Extras`, `Swap`, `Bowler`, `End innings`, `Abandon match`), 1133/1145/1302/1312/1363/1373 (sheet close/backdrop handlers)
- **Current behavior:** `runExclusiveWrite`'s `writingRef` safely blocks concurrent database writes, so there is no data corruption risk, **but** these buttons remain visually clickable during an active write.
- **Expected behavior:** Bind `disabled={isSaving}` and `disabled:opacity-60` consistently across all mutating buttons, and avoid clearing/closing active modals mid-write.
- **Minimal fix:** Add `disabled={isSaving}` props to the unlisted buttons.
- **Required regression tests:** Visual inspection + rapid-click verification.

#### F4-C4 — `handleDeclareInnings` and `handleAbandonMatch` do not clear transient crease state
- **Classification:** Conditional bug
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` (lines 402–439)
- **Current behavior:** Neither handler clears `manualSwapForSeq`, `pendingBatterId`, or `pendingBowlerId`. In normal flow `handleAbandonMatch` navigates away to Scorecard, and `handleDeclareInnings` transitions to Break/Complete — but if innings 1 is later reopened via Undo (F4-C1) or another state change keeps the component mounted, stale transient overrides could resurface.
- **Expected behavior:** Clear all three transient states after `handleDeclareInnings` / `handleAbandonMatch` succeed.
- **Minimal fix:** Add the three state resets after `if (!res.ok) return;`.
- **Required regression tests:** Set `pendingBowlerId`, declare innings, reopen via Undo, confirm no stale `pendingBowlerId` remains.

---

### Area D: Remaining Live-Scoring Edge Cases

#### F4-D1 — `LiveScoringView` renders the full live scoring keypad for an `abandoned` match opened via URL
- **Classification:** Confirmed bug
- **Severity:** High
- **Location:** `src/App.tsx` (lines 283–291) and `src/components/LiveScoringView.tsx` (lines 747, 776, 857)
- **Current behavior:**
  - `ScorecardView.tsx:108` hides the `Resume` button when `match.status === 'abandoned'`, **but `src/App.tsx:283–291` mounts `LiveScoringView` unconditionally for `#/live/<matchId>`.**
  - `LiveScoringView` branches on `match.status === 'completed'` (line 747) and `match.status === 'innings-break' && !match.inningsMeta[2]` (line 776), and falls through to the **active scoring keypad** (line 857) for `abandoned` matches.
  - Because `refreshMatchSummary` (`database.ts:206`) preserves `status === 'abandoned'`, scoring new balls on an abandoned match **silently writes deliveries, updates scores, and leaves status `'abandoned'`**.
- **Expected behavior:** Render a read-only "Match Abandoned" panel (with `View Full Scorecard` / `Back to Dashboard` buttons) when `match.status === 'abandoned'`, and add an early guard in `recordDelivery`, `handleUndo`, `handleSaveEditedBall`, `handleDeleteEditedBall`, and `handleDeclareInnings` refusing mutations on abandoned matches.
- **Reproduction scenario:** Abandon a match, navigate browser directly to `#/live/<matchId>`, tap `4`. Delivery is saved into IndexedDB and match score increases while status remains `abandoned`.
- **Minimal fix:** Add `match.status === 'abandoned'` branch in `LiveScoringView.tsx` and guard mutating handlers.
- **Required regression tests:** Mount/load an abandoned match in live view → verify keypad is hidden and write attempts are rejected.

#### F4-D2 — `initInningsBreakDefaults()` calls `setState` synchronously during render
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (lines 490–502)
- **Current behavior:**
  - Lines 500–502 call `initInningsBreakDefaults()` directly inside the component render body, which invokes `setS2Striker`, `setS2NonStriker`, and `setS2Bowler`.
  - This triggers React's "Cannot update a component while rendering / extra re-render" anti-pattern.
  - Furthermore, if the user manually selects the blank `"Select striker..."` option (`""`), `!s2Striker` becomes `true` and immediately overwrites it back to `batPlayers[0]` on the next render — making it impossible to clear the dropdown.
- **Expected behavior:** Move 2nd-innings opener defaulting into a `useEffect` keyed on `[match.id, match.status, Boolean(match.inningsMeta[2])]` (using a ref or initial-once guard so clearing a dropdown is respected).
- **Minimal fix:** Replace lines 490–502 with a clean `useEffect`.
- **Required regression tests:** Enter innings break → verify openers default once, clearing striker stays empty, and no React render-phase `setState` warnings appear in console.

#### F4-D3 — `handleConfirmExtra` and `handleConfirmWicket` close sheets even when no delivery was recorded
- **Classification:** Confirmed bug
- **Severity:** Medium
- **Location:** `src/components/LiveScoringView.tsx` (`recordDelivery` lines 211–225, `handleConfirmExtra` lines 291–314, `handleConfirmWicket` lines 327–352)
- **Current behavior:**
  - `recordDelivery` returns `true` (meaning "handled / close sheet") when `needsBatterSelection`, `needsBowlerSelection`, or `!effStrikerId || !effBowlerId` (lines 212–225), and also when `activeInnings.isComplete` (line 211).
  - As a result, tapping "Record Extra" or "Confirm Wicket" before picking the next bowler/batter **closes the Extra/Wicket sheet and discards the user's carefully entered runs/dismissal/fielder** while opening the Batter/Bowler sheet.
- **Expected behavior:** Distinguish `{ saved: true }` from `{ blocked: true }` — or keep the Extra/Wicket sheet closed only when a delivery was actually written (or when intentionally handing off, warn before opening the sheet in the first place when `needsBatterSelection` / `needsBowlerSelection`). Best UX: check `needsBatterSelection` / `needsBowlerSelection` when tapping `OUT` or `Wide`/`No Ball`/`Bye`/`Leg Bye` so the user never fills out an entire form only to have it discarded!
- **Minimal fix:** Intercept `openExtraSheet` and `openWicketSheet` when `needsBatterSelection` or `needsBowlerSelection`, and have `recordDelivery` return `false` when blocked without writing.
- **Required regression tests:** Complete an over (awaiting new bowler) → tap `OUT` → verify Bowler sheet opens directly instead of letting user fill out Wicket sheet and discarding it.

#### F4-D4 — `retired-hurt` does not reset/close `activePartnership`, misattributing subsequent batter's runs to the retired batter's partnership
- **Classification:** Conditional bug
- **Severity:** Medium
- **Location:** `src/engine/scoring.ts` (lines 555–561, 667–669, 811–819)
- **Current behavior:**
  - When a batter retires hurt (`dismissalType === 'retired-hurt'`), `scoring.ts:555–561` adds them to `retiredHurtPlayers` and does **not** increment `wickets` or rotate `activePartnership`.
  - Lines 667–669 only write `incomingId` into `activePartnership.batter2Id` if `activePartnership.batter2Id === ''`. Because the retired batter is still sitting in `activePartnership.batter1Id` or `batter2Id`, **all runs scored by the incoming batter are attributed to the old partnership with the retired batter.**
- **Expected behavior:** Confirm desired cricket-stats policy before changing engine behavior:
  - Option 1 (standard scorecard convention): record the current stand as a closed unbroken partnership (or segment with `retiredHurt: true`) and start a fresh partnership object pairing the survivor + incoming batter (without incrementing `wicketNumber`).
  - Option 2 (simple unbroken tally): explicitly label it as a combined stand if not splitting partnerships.
- **Note:** Because this touches `src/engine/scoring.ts` partnership output (outside pure UI), confirm policy explicitly before implementing in Phase 4.
- **Required regression tests:** Batter A & B put on 20 → A retires hurt → C comes in and hits 4 → verify partnership table accurately reflects C's pairing rather than crediting A+B with 24.

#### F4-D5 — `ScorecardView` Over-by-over breakdown shows only the first bowler when an over is shared
- **Classification:** Confirmed bug
- **Severity:** Low
- **Location:** `src/components/ScorecardView.tsx` (line 418)
- **Current behavior:** Line 418 displays `playerMap.get(ov.bowlerId)?.name || 'Bowler'`, ignoring `ov.bowlerIds` introduced in Phase 1 (`scoring.ts:722–735`). When a bowler is replaced mid-over, the replacement bowler is invisible in the Over summary.
- **Expected behavior:** Render all unique bowlers from `ov.bowlerIds` (falling back to `[ov.bowlerId]`), e.g., `Bowler A / Bowler B`, and optionally add a short `(shared)` note clarifying why no maiden is awarded.
- **Minimal fix:** Map `ov.bowlerIds ?? [ov.bowlerId]` to names joined by `' / '`.
- **Required regression tests:** Shared over with 2 bowlers displays both names in Scorecard Overs tab.

#### F4-D6 — Second-innings scoreboard hides Extras total and `"This ov"` run count
- **Classification:** Improvement / tech debt
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` (lines 574–600)
- **Current behavior:** In innings 2, the chase target/RRR line completely replaces the Extras breakdown and `This ov:` counter shown in innings 1.
- **Expected behavior:** Keep chase target/RRR primary and add a compact secondary line (or inline summary) for `Extras` and `This ov` during innings 2.
- **Minimal fix:** Render a lightweight muted row below the chase line when `activeInningsNumber === 2`.

#### F4-D7 — `ScorecardView` `selectedInnings` stays pinned on initial mount value if innings 2 starts later; `didNotBat` does not deduplicate IDs
- **Classification:** Conditional bug
- **Severity:** Low
- **Location:** `src/components/ScorecardView.tsx` (lines 27, 64–66)
- **Current behavior:** `selectedInnings` is initialized once (`useState(match.inningsMeta[2] ? 2 : 1)`), and `didNotBat` iterates `activeSides.battingSide.playerIds` without deduplication. (Low impact because navigating back to Scorecard remounts it, and `MatchSetupView` prevents duplicate IDs.)
- **Expected behavior:** Guard `selectedInnings` if `selectedInnings === 2 && !inn2` (e.g., after Phase 4C2 rollback of 2nd-innings start!) and deduplicate `didNotBat` via `Set`.
- **Minimal fix:** Add safe fallback `const effectiveSelectedInnings = selectedInnings === 2 && inn2 ? 2 : 1;` and deduplicate `playerIds`.

#### F4-D8 — `Swap` button during `awaitingNewBatter` appears clickable with no effect
- **Classification:** Improvement / tech debt
- **Severity:** Low
- **Location:** `src/components/LiveScoringView.tsx` (lines 153–157, 945–952)
- **Current behavior:** When only one batter is at the crease (`!effNonStrikerId`), clicking `Swap` toggles `manualSwapForSeq` silently with zero visible change (`if (isSwapped && effStrikerId && effNonStrikerId)`).
- **Expected behavior:** Disable `Swap` when `!effStrikerId || !effNonStrikerId || isSaving`.

#### F4-D9 — `run-out` comment clarity in `scoring.ts`
- **Classification:** Improvement / tech debt
- **Severity:** Low
- **Location:** `src/engine/scoring.ts` (line 635)
- **Current behavior:** The inline comment reads `// Batters crossed before striker was run out -> survivor reaches striker end? No, striker ran to non-striker end so survivor reached striker end`. The code itself (`strikerId = survivor; nonStrikerId = incomingId;`) is correct under cricket laws (survivor crossed into the striker's end; incoming batter replaces the dismissed striker at the non-striker's end, before end-of-over rotation if applicable).
- **Minimal fix:** Replace the tentative comment with a clear statement (optional, only if touching `scoring.ts`).

---

## 4. Existing Behavior vs Expected Behavior Summary

| Area | Existing Behavior | Expected Behavior |
|---|---|---|
| Free-hit Wicket sheet | Defaults to `'caught'`; lists all 11 dismissals enabled; passive amber banner only | Defaults to `'run-out'`; restricts/disables disallowed delivery dismissals using engine exports; allows `run-out`, `obstructing-field`, and non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`); validates on confirm |
| Disallowed free-hit wicket display | Badge is clean (`•`/runs), but `LiveScoringView` & `ScorecardView` print `Caught`/`Bowled` text in active/red styling | Gate on `!d.isWicketDisallowedOnFreeHit` in both views |
| Wicket sheet hidden fields | Switching `run-out` → `caught` leaks `wicketRuns`/`wicketExtraType` into saved event; non-striker selectable on all dismissals | Reset hidden fields on type change; clamp `wicketRuns`; restrict non-striker button to valid dismissal types |
| Edit Ball modal fields | Only `batRuns`, `extraType`, `extraRuns`; no mutual exclusion; weak clamping; no delete confirmation; no `bowlerId`/`wicket` editing | Mutual exclusion & integer clamping matching engine; delete confirmation; disable dismiss while saving; `bowlerId` & controlled wicket correction |
| Derived `isFreeHit` persistence | Passes `computeInnings`'s augmented `event` into DB write, persisting stale `isFreeHit` | Strip derived `isFreeHit` (or edit raw event) before saving |
| Downstream delivery reconstruction | Editing/deleting earlier ball leaves later balls' `strikerId`/`nonStrikerId`/`bowlerId` frozen, corrupting strike rotation & overs | Deterministic reconstruction inside atomic transaction preserving intentional manual overrides |
| Transient UI state on edit/delete | `manualSwapForSeq`, `pendingBatterId`, `pendingBowlerId` left stale | Cleared on save/delete (matching `handleUndo`) |
| Persisted `inningsMeta[2].target` | Frozen at time 2nd innings started | Synced in `refreshMatchSummary` whenever `inningsMeta[2]` exists |
| Mobile ball correction | Recent Balls log hidden below `lg` (`hidden lg:block`) | Accessible via compact mobile sheet/drawer for earlier overs |
| Undo after declaration | Deletes last ball, leaves `declared: true` and match stuck on `innings-break` / `completed` | Clear `declared`/`endedAt` inside Undo transaction so innings reopens cleanly |
| Undo right after starting 2nd innings | Dead end (`"No deliveries to undo."`) | Confirmable rollback of `inningsMeta[2]` back to `innings-break` |
| Abandoned match opened via `#/live/<id>` | Renders active scoring keypad and allows mutating abandoned match | Read-only Abandoned panel + mutation guards in handlers |
| Innings-break default state | `setState` called synchronously during render; cannot clear striker dropdown | `useEffect` with run-once guard |
| Sheet gating when awaiting batter/bowler | Lets user fill Extra/Wicket sheet then silently closes and discards inputs | Redirect to Batter/Bowler sheet on tap before filling form |
| Shared over display in Scorecard | Shows only `ov.bowlerId` (first bowler) | Shows all bowlers from `ov.bowlerIds` |

---

## 5. Proposed Dependency-Aware Implementation Sequence

To keep risk low and reviews straightforward, implement Phase 4 in **four small sequential sub-phases** (zero DB or backup schema changes required for any sub-phase):

### Sub-Phase 4A — Free-Hit Dismissal UI & Disallowed-Dismissal Display
- **Scope:** F4-A1, F4-A2, F4-A3, F4-A4, F4-A5, F4-D5
- **Files expected to change:**
  - `src/components/LiveScoringView.tsx`
  - `src/components/ScorecardView.tsx`
- **DB / backup schema impact:** None.
- **Dependencies:** Relies directly on Phase 1 exports (`FREE_HIT_ALLOWED_DISMISSALS`, `NON_DELIVERY_MATCH_EVENTS`, `isDismissalAllowedOnFreeHit`, `isWicketDisallowedOnFreeHit`, `ov.bowlerIds`).
- **Tests:** Component/helper tests for free-hit option filtering, default selection, `handleConfirmWicket` validation, stale `run-out` field reset, non-striker restriction, disallowed-dismissal display suppression, and multi-bowler over rendering.
- **Browser verification:** Trigger No Ball → Wide → open Wicket sheet (confirm `'run-out'` default & blocked delivery dismissals) → verify `retired-hurt` preserves Free Hit → verify valid `run-out` clears Free Hit → check Scorecard multi-bowler over label.

### Sub-Phase 4B — Live-Scoring Safety Guards, Render Fix & Basic Edit Hardening
- **Scope:** F4-B2 (normalization, clamping, delete confirm, `isSaving` close guard), F4-B3 (strip derived `isFreeHit`), F4-B4 (clear transient crease state on edit/delete), F4-B5 (sync `inningsMeta[2].target`), F4-C3 (`disabled={isSaving}`), F4-C4 (clear transient state on declare/abandon), F4-D1 (abandoned match read-only panel + guards), F4-D2 (`useEffect` for innings-break defaults), F4-D3 (gate Extra/Wicket sheet open when awaiting batter/bowler), F4-D6/D7/D8 (optional compact polish).
- **Files expected to change:**
  - `src/components/LiveScoringView.tsx`
  - `src/db/database.ts` (`refreshMatchSummary` target sync only)
  - `src/components/ScorecardView.tsx` (F4-D7 safe `effectiveSelectedInnings` & `didNotBat` dedupe)
- **DB / backup schema impact:** None (DB v2, backup v2 unchanged).
- **Dependencies:** Independent of 4C; establishes safe editing baseline before adding downstream reconstruction.
- **Tests:** Unit tests for `normalizeEditedDelivery`, stripping `isFreeHit`, `inningsMeta[2].target` sync in `refreshMatchSummary`, abandoned-match guards.
- **Browser verification:** Direct URL `#/live/<abandoned-id>` read-only panel; innings-break dropdown clearing with no React console warnings; Edit Ball normalization & delete confirmation; verify `isFreeHit` is absent on saved raw IndexedDB row.

### Sub-Phase 4C — Deterministic Downstream Delivery Reconstruction & Expanded Correction Modal
- **Scope:** F4-B1 (reconstruction helper + atomic transaction update), F4-B2 (expanded modal controls for `bowlerId` and wicket correction/removal once reconstruction is verified), F4-B6 (mobile Recent Balls sheet/drawer).
- **Files expected to change:**
  - `src/engine/scoring.ts` (new pure helper `reconstructInningsDeliveries` + optional comment cleanup F4-D9; optionally F4-D4 partnership split if explicitly approved)
  - `src/components/LiveScoringView.tsx` (wire reconstruction inside `handleSaveEditedBall` / `handleDeleteEditedBall` transaction; expand modal fields; add mobile Recent Balls drawer)
- **DB / backup schema impact:** None required (works cleanly on existing v2 `DeliveryEvent` rows — see Section 7 for trade-off note on intentional overrides).
- **Dependencies:** Depends on 4B (`normalizeEditedDelivery`, `isFreeHit` stripping, transient state resets).
- **Key reconstruction design note (preserving intentional manual overrides without schema change):**
  - Before applying the edit/delete, run a pre-pass comparing each existing event `i` against the engine-predicted `(strikerId, nonStrikerId, bowlerId)` coming out of event `i - 1`:
    - If event `i`'s stored `(strikerId, nonStrikerId)` equals the predicted pair → mark as **auto-continuous** (recompute from new upstream state after edit/delete).
    - If event `i`'s stored `(strikerId, nonStrikerId)` is the exact reverse of predicted → mark as **manual swap** (preserve swap on top of new upstream pair!).
    - If event `i`'s stored `bowlerId` differs from predicted (excluding expected new-over changes) → mark as **manual bowler replacement** (preserve `bowlerId`).
    - If a batter entered on event `i` to fill an empty crease slot after a wicket/retirement (or returned from `retired-hurt`) → preserve that chosen incoming player unless that wicket itself was removed/deleted (in which case reject with a clear conflict message instructing the user to undo/delete dependent balls first, preventing orphaned player states!).
- **Tests:** Comprehensive engine tests covering:
  1. Edit ball 1 `0 → 1` (swaps striker on balls 2–6; preserves manual swap if user tapped Swap).
  2. Edit ball 3 `wide → 0` (shifts over boundary; recalculates `overs`, `bowlerIds`, `maidens`, end-of-over swap).
  3. Edit ball 2 `0 → 1` with a mid-over bowler change on ball 4 (preserves bowler change AND rotates strike correctly).
  4. Edit ball 1 wicket → non-wicket when incoming batter already scored later (rejected cleanly with user-facing error rather than corrupting innings, OR safely replayed if no later balls depend on them).
  5. Edit bowler on ball 4 (recomputes bowling figures, shared-over maiden suppression, and `lastOverBowlerId`).
  6. Edit 1st-innings ball after 2nd innings started (recalculates `target` and `result` atomically).
- **Browser verification:** Mobile viewport (`375px`) opening an earlier-over ball from the new drawer, changing `0 → 1`, confirming batter stats flip accurately across subsequent balls of that over.

### Sub-Phase 4D — Undo Consistency Across Declared Innings & Innings Transitions
- **Scope:** F4-C1 (reopen declared innings on Undo), F4-C2 (confirmable rollback of `inningsMeta[2]` when 0 balls bowled in innings 2).
- **Files expected to change:**
  - `src/components/LiveScoringView.tsx`
- **DB / backup schema impact:** None.
- **Dependencies:** Complements 4B (`refreshMatchSummary` target sync, `isSaving` guards, transient resets).
- **Tests:**
  - Declare innings 1 → Undo → verify `declared` cleared, `status === 'live'`, last ball removed.
  - Declare innings 2 → Undo → verify `declared` cleared, `status === 'live'`, `result === undefined`.
  - Complete innings 1 → start innings 2 → Undo/Rollback 2nd innings start → verify `inningsMeta[2]` removed, `status === 'innings-break'`, innings 1 untouched.
  - Consecutive undos across over completion, wicket, free hit, and bowler change.
- **Browser verification:** Full lifecycle smoke test on desktop and mobile widths: No Ball → Wicket → End Over → Declare → Undo (reopens) → Finish Innings 1 → Start Innings 2 → Roll back 2nd innings start → Undo final ball of Innings 1 → Refresh browser (confirm Phase 2 recovery still restores exact state).

---

## 6. Test and Browser-Verification Plan

### Automated Tests (Vitest / Node test suite)
Existing baseline: **61/61 passing** (`tests/scoring.test.ts`: 20, `tests/recovery.test.ts`: 17, `tests/backup.test.ts`: 24).

Proposed additions for Phase 4 (keep in `tests/scoring.test.ts` and new focused `tests/correction-undo.test.ts`):
1. **Free-hit helper & UI validation logic:** whitelist matching `FREE_HIT_ALLOWED_DISMISSALS ∪ NON_DELIVERY_MATCH_EVENTS`, disallowed dismissals blocked, default `'run-out'`, stale `run-out` field stripping, non-striker restriction.
2. **Delivery normalization:** all `extraType` transitions (`none`, `wide`, `no-ball`, `bye`, `leg-bye`), `bye`/`leg-bye` ≥ 1, `no-ball` bat/bye mutual exclusion, integer bounds clamping, derived `isFreeHit` stripped.
3. **Downstream reconstruction:** all 6 scenarios listed in Sub-Phase 4C plus deleting the final ball, deleting the first ball, deleting a ball in a shared over, and rejecting/warning on orphaned-batter wicket deletions.
4. **Undo & match summary sync:** declared innings reopen (1 & 2), `inningsMeta[2]` rollback (0 deliveries), `inningsMeta[2].target` resync after 1st-innings edit, abandoned match mutation guard.
5. **Backward compatibility:** replay existing v1-migrated and v2 saved matches containing legacy events (including pre-Phase-1 disallowed free-hit dismissals or missing `bowlerIds`) and confirm zero regressions.

### Browser Verification Matrix (Post-Implementation)
| # | Scenario | Viewport | Pass Criteria |
|---|---|---|---|
| 1 | No Ball → Wide → open `OUT` | Mobile (375px) & Desktop | Free Hit clearly visible after both illegal balls; Wicket sheet defaults to `Run Out`; `Bowled`/`Caught`/`LBW`/`Stumped`/`Hit Wicket` cannot be selected |
| 2 | `Retired Hurt` on a Free Hit | Mobile | Free Hit remains active on next ball; `availableBatters` allows return later |
| 3 | Edit ball 1 from `0` to `1` after ball 2 scored `4` | Mobile (drawer) & Desktop | Runs/balls swap from ball 2 onward; batting totals match cricket laws; no stale `isFreeHit` stored |
| 4 | Edit `wide` → `0` mid-over | Desktop | Over length, ball labels (`0.1`..`0.6`), over summary, and maidens update atomically |
| 5 | Edit `4` → `Bye` (0) | Mobile | Clamped to ≥ 1 bye, `batRuns` cleared to `0` |
| 6 | Delete ball with confirmation | Mobile | Prompts confirmation; cancelling leaves DB untouched; confirming deletes & reconstructs |
| 7 | Declare innings 1 → Undo | Desktop | Reopens innings (`status: 'live'`), removes last ball, clears `declared` |
| 8 | Start 2nd innings → immediately roll back | Mobile | Returns to `innings-break` with target intact; can then undo final ball of 1st innings |
| 9 | Edit 1st-innings ball after 2nd innings started | Desktop | Live chase UI and persisted `match.inningsMeta[2].target` match `inn1.totalRuns + 1` |
| 10 | Open `#/live/<abandoned-id>` directly | Desktop | Read-only Abandoned panel renders; no scoring keypad; zero mutations possible |
| 11 | Enter innings break & clear opening striker dropdown | Desktop | Defaults once on entry; stays empty when cleared; zero React render-phase `setState` console warnings |
| 12 | Reload during active match after edit/undo | Mobile | Phase 2 recovery restores exact post-edit / post-undo state |

---

## 7. Risks, Dependencies & Backward-Compatibility Assessment

1. **Reconstruction heuristic vs explicit override flags (Key Design Risk):**
   - Because `DeliveryEvent` (backup schema v2 / IndexedDB v2) does not currently store boolean flags like `isManualSwap` or `isManualBowlerChange`, the diff-against-predicted pre-pass in Sub-Phase 4C infers intent from existing stored IDs.
   - **Risk:** One rare ambiguous edge case exists when a user manually swapped strike on ball `N`, *then* later changed ball `N-1` from `0` to `1` (the stored pair now looks identical to the *new* continuous pair, though wait — comparing against the *old* pre-edit predicted pair preserves it correctly!). Ambiguity only remains if a user manually placed batter X back on strike right after an over ended where they shouldn't have been, *and* the exact same change occurs upstream.
   - **Mitigation:** Compute all override markers against the **pre-edit** event stream before mutating, keep the schema at v2 (zero migration risk, 100% backup compatibility), and consider adding explicit optional override booleans only if future real-world edge cases warrant it.
2. **Orphaned batters after removing/deleting a wicket:**
   - Silently deleting a wicket ball when the incoming batter already played subsequent balls creates impossible cricket states. Failing loudly inside the transaction with an actionable message ("Undo or delete later balls involving `<Player>` before removing this wicket") is far safer than guessing.
3. **Phase 1/2/3 guarantees preserved:**
   - All writes remain wrapped in `runExclusiveWrite` + atomic Dexie `rw` transactions over `[db.matches, db.deliveries]`.
   - `getNextMatchDeliverySequence` continues to allocate unique ordered sequences even if deletions leave sequence gaps (`computeInnings` sorts by `sequence`).
   - `backup.ts` validation/restore v1→v2 compatibility is completely untouched; stripping derived `isFreeHit` on future edits actually improves backup cleanliness.
4. **Open product decision before Phase 4 implementation:**
   - Confirm whether **F4-D4** (`retired-hurt` partnership splitting in `src/engine/scoring.ts`) should be included in Phase 4 or deferred, and confirm whether **F4-B2**'s expanded Edit Ball modal should include wicket add/remove or start with `bowlerId` + dismissal-field edits on existing wickets.
5. **Explicit scope boundary:**
   - **Phase 5** (career stats scaling / `allDeliveries` query optimization / `computeAllPlayerCareerStats` improvements such as custom `ballsPerOver` at `scoring.ts:1082–1083`) and **Phase 6** (PWA service-worker update handling, offline polish, install prompts) were intentionally left out of this Phase 4 plan.

---

## 8. Explicit Confirmation of Read-Only Execution

- **No application source files were modified, created, deleted, or rewritten.**
- **No test files, `package.json`, IndexedDB schemas (v2), or backup schemas (v2) were modified.**
- The only file created during this turn is this audit report: `docs/audit/phase-4-read-only-audit.md`.
- **Phase 4 implementation has not started** and awaits explicit user approval.
