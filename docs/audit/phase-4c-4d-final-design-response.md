# Crease Cricket Scorecard PWA — Final Revised Design (Pre-CP1 Gate)

**Mode:** Design-Only Final Review (no source files, tests, schemas, package files, or audit reports modified).

---

## 1. Overthrow & Boundary-Overthrow Calculations

### 1.1 Optional Fields on `DeliveryEvent`
```ts
overthrowRuns?: number;          // integer 0..20 (validated; never silently clamped)
overthrowIsBoundary?: boolean;   // true when the overthrow crossed the boundary (e.g. 4)
crossedBeforeThrow?: boolean;    // used ONLY when overthrowIsBoundary === true
```
- **Validation invariants (engine, UI, and backup v3):**
  - `overthrowRuns` must be a finite integer `0..20` when defined.
  - `overthrowIsBoundary` is meaningful only when `overthrowRuns > 0`; reject `overthrowIsBoundary: true` when `overthrowRuns === 0` or undefined (or strip in UI builder and reject in backup validator).
  - `crossedBeforeThrow` is meaningful only when `overthrowIsBoundary === true` (if `false`/undefined on a boundary overthrow, treat as **not crossed** at the instant of the throw).
  - Never record an overthrow as a separate delivery.

### 1.2 Run Attribution Matrix (`getDeliveryRuns`)
`overthrowRuns` adds **exclusively** to the run bucket matching the primary ball contact — it **never** increments batter `fours` or `sixes` (only actual bat-hit `4`/`6` count as bat boundaries):

| Primary Delivery | `totalRuns` | `batterRuns` | `bowlerRuns` | Extra Bucket Updated | `4s` / `6s` |
| --- | --- | --- | --- | --- | --- |
| Normal (`extraType: undefined`) | `batRuns + overthrowRuns` | `batRuns + overthrowRuns` | `batRuns + overthrowRuns` | None | Based on `batRuns` only |
| `wide` | `widePenalty + extraRuns + overthrowRuns` | `0` | `widePenalty + extraRuns + overthrowRuns` | `extras.wides += widePenalty + extraRuns + overthrowRuns` | `0` |
| `bye` | `extraRuns + overthrowRuns` | `0` | `0` | `extras.byes += extraRuns + overthrowRuns` | `0` |
| `leg-bye` | `extraRuns + overthrowRuns` | `0` | `0` | `extras.legByes += extraRuns + overthrowRuns` | `0` |
| `no-ball` with `batRuns > 0` (no bye/leg-bye allowed) | `noBallPenalty + batRuns + overthrowRuns` | `batRuns + overthrowRuns` | `noBallPenalty + batRuns + overthrowRuns` | `noBalls += noBallPenalty` | Based on `batRuns` only |
| `no-ball` with `batRuns === 0` (penalty only, bye, or leg-bye) | `noBallPenalty + nbExtra + overthrowRuns` | `0` | `noBallPenalty` | `noBalls += noBallPenalty`; `byes`/`legByes += nbExtra + overthrowRuns` | `0` |

*(Correction applied before CP1: on a `no-ball`, batter-hit runs and byes/leg-byes are **mutually exclusive alternative scoring classifications**. A no-ball with `batRuns > 0` MUST NOT also carry `noBallExtraRuns > 0` or `extraRuns > 0`. Where `nbExtra = noBallExtraRuns ?? extraRuns` when `batRuns === 0`.)*

### 1.3 Exact Strike-Rotation Formula (MCC Law 19.8)
Let `completedRuns` be the physical runs **completed between the wickets** (never including `widePenalty`, `noBallPenalty`, or `penaltyRuns`):
- **Normal:** `baseCompleted = batRuns`
- **Wide:** `baseCompleted = extraRuns`
- **Bye / Leg-bye:** `baseCompleted = extraRuns`
- **No-ball:** `baseCompleted = batRuns > 0 ? batRuns : (noBallExtraRuns ?? extraRuns)` (mutually exclusive: batter-hit runs OR bye/leg-bye runs, never combined).

Then:
- **No overthrow (`!overthrowRuns`):**
  - `effectiveSwaps = baseCompleted % 2 === 1`
- **Running overthrow (`overthrowRuns > 0 && !overthrowIsBoundary`):**
  - Batters physically ran `baseCompleted + overthrowRuns`.
  - `effectiveSwaps = (baseCompleted + overthrowRuns) % 2 === 1`
- **Boundary overthrow (`overthrowRuns > 0 && overthrowIsBoundary === true`):**
  - Under **MCC Law 19.8**, boundary-allowance runs **do not** rotate strike by themselves; only **completed runs** *plus* whether the batters **had already crossed at the instant of the throw** determine ends:
    - `positionRuns = baseCompleted + (crossedBeforeThrow ? 1 : 0)`
    - *Wait — double check Law 19.8 concrete cases:*
      - Hit into deep, batters **completed 0** and **had not crossed** when thrown → overthrow goes for 4 (`1+4`? No: `0` completed + `0` crossed + `4` boundary = `4` total, **striker stays on strike**). With formula: `0 + 0 = 0` (even → **no swap**). Correct!
      - Batters **completed 0** and **had already crossed** (running the 1st run when thrown) → overthrow goes for 4 (`0` completed + `4` boundary = `4` total, **batters are at swapped ends → swap**). With formula: `0 + 1 = 1` (odd → **swap**). Correct!
      - Batters **completed 1** and **had not crossed** for the 2nd when thrown → overthrow goes for 4 (`1 + 4 = 5` total, **batters stay swapped after 1 run → swap**). With formula: `1 + 0 = 1` (odd → **swap**). Correct!
      - Batters **completed 1** and **had crossed** on their way back for the 2nd when thrown → overthrow goes for 4 (`1 + 4 = 5` total, **batters are back at original ends → no swap**). With formula: `1 + 1 = 2` (even → **no swap**). Correct!
  - `effectiveSwaps = positionRuns % 2 === 1`

*(Note: clarify in UI helper text that `batRuns`/`extraRuns` on a boundary overthrow is the **completed runs before the throw**, and `overthrowRuns` is the **boundary allowance**, typically `4`. Under MCC Law 19.8, if batters had crossed while attempting run 1 when the ball was thrown, `completed = 0`, `crossedBeforeThrow = true`, `overthrowRuns = 4` → total `4` runs, ends swapped.)*

### 1.4 Run-Out Interaction & Avoiding Double-Count with Manual `Swap`
1. **Run-out precedence:** When `effectiveWicket` exists, `run-out` `crossed` (or non-run-out dismissal replacement) decides striker/non-striker ends directly — automatic `effectiveSwaps` is **skipped** (matching `src/engine/scoring.ts:621–687`).
2. **End-of-over swap:** Always executes **after** delivery-level rotation / run-out placement on the legal final ball of the over.
3. **Preventing double-count with manual `Swap`:**
   - `swapStrikeBefore` executes **before** the delivery is bowled (it swaps who faces *this* ball).
   - Automatic odd-run / boundary-overthrow rotation executes **after** the delivery is bowled (it swaps who faces the *next* ball).
   - They operate on disjoint points in the ball lifecycle — never combined into one parity check — and the UI explicitly labels `Swap` as *"Swap striker for NEXT ball"*.

### 1.5 Required Test Combinations (CP1/CP2)
Normal (0, 1, running OT, boundary OT crossed vs not crossed), Wide (`widePenalty` 0/1 + running OT + boundary OT), No-ball (`batRuns` only, `bye` only, `leg-bye` only, rejection of combined `batRuns + bye/leg-bye`, + running OT, + boundary OT), Bye/Leg-bye (+ running OT, + boundary OT), Run-out (crossed/uncrossed with OT), End-of-over boundary OT, and manual `swapStrikeBefore` preceding an odd/boundary-OT delivery.

---

## 2. Penalty-Run Recipient & Attribution (MCC Laws 41/42)

### 2.1 Optional Fields on `DeliveryEvent`
```ts
penaltyRuns?: number;                       // integer 0..20 (typically 5; never silently clamped)
penaltyAwardedTo?: 'batting' | 'fielding';  // required when penaltyRuns > 0; default 'batting' in UI
```
- **Validation invariants (engine, UI, backup v3):**
  - `penaltyRuns` must be finite integer `0..20`.
  - If `penaltyRuns > 0`, `penaltyAwardedTo` must be `'batting'` or `'fielding'` (reject missing/invalid value in backup v3 and UI; if a legacy/malformed record has `penaltyRuns === 0` or undefined, `penaltyAwardedTo` must be omitted).
  - Non-delivery match events cannot carry `penaltyRuns > 0` in this phase (standalone zero-ball penalty events are deferred).

### 2.2 Exact Attribution & Cross-Innings Effect

| Recipient | Innings Receiving Runs | Stat Buckets Updated | NOT Updated | Target / Result Impact |
| --- | --- | --- | --- | --- |
| **`'batting'`** | Current delivery's innings (`event.inningsNumber`) | `totalRuns`, `extras.penalties`, `extras.total`, `scoreAfter.runs` | Batter `runs`/`balls`/`4s`/`6s`, Bowler `runsConceded`/`maidens`/`bowlerRuns`, `activePartnership.runs`, strike rotation, `over.bowlerRuns` | If awarded in Innings 1: increases `target = inn1.totalRuns + 1` immediately. If awarded in Innings 2: counts immediately toward chasing `target`. |
| **`'fielding'`** | **Opposite innings** (the side currently fielding!) | That **opposite innings'** `totalRuns`, `extras.penalties`, `extras.total` | Current innings total, batter stats, bowler stats, partnerships, strike rotation, `over.runs`, `over.bowlerRuns` | **Awarded in Innings 1:** Innings 2 begins at `X/0` (`extras.penalties = X`).<br>**Awarded in Innings 2:** Innings 1's `totalRuns` increases by `X` immediately, raising Innings 2's `target = inn1.totalRuns + 1` by `X`! |

- **Pure, reversible implementation (zero mutation of other innings' deliveries, zero DB schema bump):**
  - Add optional parameter `externalPenaltyRuns = 0` to `computeInnings(...)`.
  - In `refreshMatchSummary` and `ScorecardView`/`LiveScoringView`:
    - `inn1ExternalPenalties = sum(d.penaltyRuns where d.inningsNumber === 2 && d.penaltyAwardedTo === 'fielding')`
    - `inn2ExternalPenalties = sum(d.penaltyRuns where d.inningsNumber === 1 && d.penaltyAwardedTo === 'fielding')`
  - Inside `computeInnings`, initialize `extras.penalties = externalPenaltyRuns`, `extras.total = externalPenaltyRuns`, and `totalRuns = externalPenaltyRuns`.
  - **Team total invariant:** `totalRuns === sum(batterRuns) + extras.total === sum(partnershipRuns) + extras.penalties`.
  - **Scorecard & Badge display:** Show `P` / `+5p(bat)` / `+5p(fld)` badge on the delivery; show `penalties` in Extras breakdown whenever `extras.penalties > 0` (and add a subtle `"incl. X pen. awarded during fielding"` caption when `externalPenaltyRuns > 0`).
  - **Note on `over.runs`:** Because `penaltyRuns` (batting or fielding) are never credited to a bowler or batter, exclude `penaltyRuns` from `over.runs` and `over.bowlerRuns` (and include batting-side penalties in `totalRuns`/`extras.penalties` only).
  - **Edge case (Innings 1 edit rule + fielding penalty in Innings 2):** Undoing/editing the Innings 2 delivery that awarded a fielding penalty updates `inn1ExternalPenalties` and `target` cleanly without reopening Innings 1's completion state (its overs/wickets are unchanged).

---

## 3. No-Ball Alternative-Classification & Strike-Rotation Calculations

### 3.1 Fields on `DeliveryEvent`
```ts
batRuns: number;                       // Runs off the bat (0..20); MUST be 0 when bye/leg-bye recorded
extraType?: ExtraType;                 // 'no-ball'
extraRuns: number;                     // Legacy field: 0 when using noBallExtraType/noBallExtraRuns
noBallExtraType?: 'bye' | 'leg-bye';   // Optional extra classification off a no-ball (when batRuns === 0)
noBallExtraRuns?: number;              // Optional bye/leg-bye runs off a no-ball (0..20; requires batRuns === 0)
```
- **Mutual-exclusion / normalization rule (CP1 correction):**
  - On a `no-ball`, batter-hit runs (`batRuns > 0`) and bye/leg-bye runs (`noBallExtraRuns > 0` or `extraRuns > 0`) are **mutually exclusive alternative scoring classifications**. A no-ball MUST NOT combine them.
  - When creating/editing a `no-ball` in Phase 4C+ UI: always set `extraRuns: 0`; if `batRuns > 0`, omit `noBallExtraType` and `noBallExtraRuns`; if recording byes/leg-byes off a no-ball, set `batRuns: 0` with `noBallExtraType` + `noBallExtraRuns`.
  - When reading a **legacy** `no-ball` (`noBallExtraRuns === undefined`): execute the exact existing `scoring.ts:183–191` branch (`if (batRuns > 0) bowlerRuns = noBallAdd + batRuns; else if (extraRuns > 0) { byeAdd = extraRuns; bowlerRuns = noBallAdd; }`).
  - **Validation:** In engine, UI, and backup v3, reject `noBallExtraType` / `noBallExtraRuns` on non-`no-ball` deliveries, reject `batRuns > 0 && (noBallExtraRuns > 0 || extraRuns > 0)` on a `no-ball`, and reject `noBallExtraRuns > 0 && extraRuns > 0` on a `no-ball`.

### 3.2 Exact Calculation (Combined with Overthrows & Penalties)
When `extraType === 'no-ball'`:
1. `noBallAdd = config.noBallPenalty` (`0` default for new matches; preserved value on existing matches).
2. `runningExtra = batRuns > 0 ? 0 : (noBallExtraRuns !== undefined ? noBallExtraRuns : extraRuns)`
3. `runningExtraKind = noBallExtraType ?? 'bye'`
4. `batOverthrow = batRuns > 0 ? overthrowRuns : 0`
5. `extraOverthrow = batRuns === 0 ? overthrowRuns : 0`
6. Buckets:
   - `batterRuns = batRuns + batOverthrow` (`4s`/`6s` based strictly on `batRuns`)
   - `bowlerRuns = noBallAdd + batRuns + batOverthrow`
   - `byeAdd = runningExtraKind === 'bye' ? runningExtra + extraOverthrow : 0`
   - `legByeAdd = runningExtraKind === 'leg-bye' ? runningExtra + extraOverthrow : 0`
   - `extras.noBalls += noBallAdd`
   - `totalRuns = noBallAdd + batRuns + runningExtra + overthrowRuns + (penaltyAwardedTo === 'batting' ? penaltyRuns : 0)`
7. **Strike rotation (`baseCompleted`):**
   - `baseCompleted = batRuns > 0 ? batRuns : runningExtra`
   - Then apply Section 1.3 (`overthrowRuns` + `overthrowIsBoundary` + `crossedBeforeThrow`).
8. **Concrete worked examples:**
   - `noBallPenalty = 0`, `batRuns = 1`, `noBallExtraRuns = 0`: `totalRuns = 1`, `batterRuns = 1`, `bowlerRuns = 1`, `extras.noBalls = 0`, `extras.byes = 0`, `baseCompleted = 1` (odd → **swap**).
   - `noBallPenalty = 0`, `batRuns = 0`, `noBallExtraType = 'leg-bye'`, `noBallExtraRuns = 2`: `totalRuns = 2`, `batterRuns = 0`, `bowlerRuns = 0`, `extras.noBalls = 0`, `extras.legByes = 2`, `baseCompleted = 2` (even → **no swap**).
   - `noBallPenalty = 0`, `batRuns = 1`, `noBallExtraType = 'bye'`, `noBallExtraRuns = 1`: **REJECTED** (invalid combined classification).
9. **Free Hit & reballing:** Unchanged Phase 1/4A invariants (`reballNoBalls`, `freeHitOnNoBall`, Free Hit persists across wides/no-balls/non-delivery match events).

---

## 4. Legacy Reconstruction Ambiguity & Zero-Difference Guarantees

### 4.1 Zero-Difference Guarantee (Untouched Valid Legacy Innings)
- **Theorem / contract:** For any existing valid innings where `candidateEvents` equals `oldEvents` (no edit/delete performed):
  - Baseline replay `oldSimSnapshot[j]` records entering `(striker, nonStriker, bowler, awaitingNewBowler, awaitingNewBatter, outPlayers)`.
  - Every delivery's stored IDs match either natural simulation or its own baseline record; **zero** events are marked changed (`changedDeliveryIds.length === 0`), `issues.length === 0`, and `canAutoApply === true`.
  - Mandatory unit test in CP2 runs `reconstructInningsDeliveries` across every seeded/fixture legacy innings and asserts deep equality of `events`, `changedDeliveryIds === []`, and `issues === []`.

### 4.2 Strict No-Silent-Guessing Ambiguity Rules
During an edit or delete targeting `targetSeq`, replay never silently guesses an ambiguous decision on any downstream delivery `j`:

| Situation Detected on Downstream Delivery `j` | Exact Condition | Severity | Behavior |
| --- | --- | --- | --- |
| **Explicit `swapStrikeBefore`** | `ev.swapStrikeBefore === true / false` | None | Applied deterministically (no prompt). |
| **Legacy manual swap shifted by edit** | Unflagged `oldEvent` had `(strikerId, nonStrikerId) === (oldSimNonStriker, oldSimStriker)` AND entering crease pair changed relative to `oldSim` | `'confirm'` (`ambiguous-legacy-swap`) | Never guesses; prompts scorer to keep swap on ball `j` or follow natural rotation. |
| **Legacy mid-over bowler switch** | Unflagged `oldEvent` had `bowlerId !== oldSimBowler` while `!oldAwaitingNewBowler` AND either over-boundary shifted or downstream bowler context changed | `'confirm'` (`ambiguous-legacy-bowler-change` / `over-boundary-bowler-conflict`) | Prompts scorer to confirm replacement bowler. |
| **Over-boundary bowler conflict** | Legal↔illegal edit causes ball `j` to cross an over boundary with `ev.bowlerId === lastOverBowlerId` (or shifts `manualBowler` across boundary) | `'confirm'` (`over-boundary-bowler-conflict`) | Prompts scorer with bowler picker. |
| **Orphaned incoming batter** | Deleted wicket removes vacancy (`!newSim.awaitingNewBatter`), yet ball `j` has `manualIncomingBatterId` or legacy newly-introduced batter | `'confirm'` (`orphaned-incoming-batter`) | Prompts scorer: keep surviving batter (suggested) or assign manually. |
| **Missing incoming batter** | `newSim.awaitingNewBatter === true` and neither `manualIncomingBatterId` nor valid legacy incoming batter exists | `'confirm'` (`missing-batter-or-bowler`) | Prompts scorer with inline batter picker. |
| **Free Hit invalidates downstream wicket** | `wasFreeHit && ev.wicket && !isNonDeliveryMatchEvent(ev) && !isDismissalAllowedOnFreeHit(ev.wicket.dismissalType)` | `'confirm'` (`free-hit-invalidates-downstream-wicket`) | Warns scorer before committing. |
| **Dismissed batter / invalid crease state** | `ev.wicket.dismissedPlayerId` not on crease or already in `outPlayers` | `'error'` (`dismissed-batter-reappears`) | **Hard-blocks save** until corrected; never substitutes wrong batter. |
| **Innings-complete trailing deliveries** | `newSim.isComplete === true` before ball `j` | `'confirm'` (`delivery-after-innings-complete`) | Never silently deletes trailing balls; requires explicit choice or cancel. |
| **Innings 1 incomplete while Innings 2 has balls** | `editedInningsNumber === 1 && inn2Deliveries.length > 0 && wasInn1Complete && !nextInn1.isComplete` | `'error'` (`innings-1-incomplete-with-innings-2`) | **HARD-BLOCKED** (updated per Section 2 decision!). Message explains: *"Roll back Innings 2 first (no Innings 2 balls can be present) before making Innings 1 incomplete."* Never silently removes Innings 2 data. |

### 4.3 Transaction Atomicity & Rollback Safeguard
Inside `db.transaction('rw', [db.matches, db.deliveries], ...)`:
1. Re-read `latestMatch` and assert `isMatchWritable(latestMatch.status)`.
2. Re-read **all** persisted deliveries for the match (both innings, needed for fielding-side penalty sync and the Innings 1/2 completeness hard-block!).
3. Rerun `reconstructInningsDeliveries()` + Innings 1/2 completeness check on the **fresh DB snapshot**.
4. Abort with zero writes if any `'error'` exists OR any new unconfirmed `'confirm'` issue appeared relative to the preview the user confirmed.
5. Apply `delete` (if delete) + `bulkPut(changedEvents)` with derived `isFreeHit` stripped.
6. Call `refreshMatchSummary(matchId)`.
7. On **any** failure, IndexedDB rolls back the entire transaction; React leaves the original event stream, open modal, and transient crease state (`manualSwapForSeq`, `pendingBatterId`, `pendingBowlerId`) untouched.

---

## 5. Match Rules Lock / Unlock Predicate

### 5.1 Exact Predicate (Pure Helper in `src/utils/scoringUi.ts` / `src/engine/scoring.ts`)
```ts
export function isMatchRulesLocked(
  match: Pick<Match, 'status' | 'inningsMeta'>,
  deliveryCount: number
): boolean {
  if (match.status !== 'live') return true;          // blocks 'innings-break', 'completed', 'abandoned'
  if (match.inningsMeta[1]?.declared) return true;   // declared innings 1 (even at 0 deliveries)
  if (match.inningsMeta[2] !== undefined) return true; // 2nd innings initialized (even at 0 deliveries)
  return deliveryCount > 0;
}
```
- **Locked** when ANY of these hold:
  - `deliveryCount > 0`
  - `status === 'innings-break'` (even if `deliveryCount === 0`, e.g., declared at `0/0`)
  - `status === 'completed'` or `'abandoned'`
  - `inningsMeta[1].declared === true`
  - `inningsMeta[2]` exists (2nd-innings setup started)
- **Unlocked** *only* when the match is genuinely back in its pre-scoring `'live'` setup state:
  - `status === 'live'` AND `deliveryCount === 0` AND `!inningsMeta[1]?.declared` AND `!inningsMeta[2]`.
- **Enforced inside the Dexie transaction** (`handleSaveMatchRules`):
  1. Re-read `latest = await db.matches.get(match.id)` and `deliveryCount = await db.deliveries.where('matchId').equals(match.id).count()`.
  2. Assert `!isMatchRulesLocked(latest, deliveryCount)`. If locked → **abort without writing** and surface a clear notice.
  3. Re-validate `config` (`playersPerSide` `1..30`, `ballsPerOver` `1..20`, `oversPerInnings` `1..999`, `widePenalty`/`noBallPenalty` `0..20`, optional `maxWicketsOverride` `1..playersPerSide`, `maxOversPerBowler` `1..oversPerInnings`).
  4. Write updated `config` (clearing `rulesLockedAt: undefined`) and `updatedAt: Date.now()`.
- **Info stamp & undo unlock:** `recordDelivery()` stamps `config.rulesLockedAt` on ball 1; Undo/Delete returning `deliveryCount === 0` (while `status === 'live'`, `!declared`, `!inningsMeta[2]`) clears `rulesLockedAt`, naturally unlocking rules again.

---

## 6. Backup v3 Migration & Validation

### 6.1 Constants & Version Negotiation (`src/utils/backup.ts`)
- `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3] as const`
- `LATEST_BACKUP_SCHEMA_VERSION = 3`
- Existing **v2 app** importing a **v3** backup hits `rawSchemaVersion > LATEST_BACKUP_SCHEMA_VERSION` (lines 790–798) and **clearly rejects**: *"Backup schema version v3 is newer than this app supports (v2)."*
- New **v3 app** accepts `1`, `2`, and `3`; rejects missing, non-integer, `< 1`, or `> 3`.

### 6.2 Migration Table
| Source Version | Migration Action | `sourceSchemaVersion` / `migratedFrom` | Legacy Scoring Preservation |
| --- | --- | --- | --- |
| **`v1`** | Backfill missing `createdAt` (`now`) and `updatedAt` (`createdAt \|\| now`) on Player/Team/Match. Leave all new v3 optional fields `undefined` (do **not** inject defaults). | `1` / `1` | Stored `noBallPenalty` preserved verbatim; `noBallExtraRuns === undefined` keeps legacy branch; missing rule toggles resolve via `getEffectiveMatchConfig()`. |
| **`v2`** | Validate existing timestamps (no backfill). Leave all new v3 optional fields `undefined`. | `2` / `2` | Exact same preservation as v1. |
| **`v3`** | Validate all v3 optional fields strictly (type + range + cross-field rules below). | `3` / `undefined` | Exact full-fidelity round-trip. |

### 6.3 Strict Validation Bounds (Unified Across Engine, UI, and Backup v3)
- **`MatchConfig`:**
  - `playersPerSide`: finite integer **`1..30`** (aligned in both `MatchSetupView.tsx` and `backup.ts` — fixes existing `1..15` vs `2..30` mismatch; also require `playersPerSide >= 2` when `!lastManBatting`? Allow `1` with `lastManBatting: true` and validate consistency).
  - `oversPerInnings`: finite integer `1..999` (setup UI rejects out-of-range inputs instead of silently clamping).
  - `ballsPerOver`: finite integer `1..20`.
  - `widePenalty`, `noBallPenalty`: finite integer **`0..20`** (new-match UI default: `widePenalty = 1`, `noBallPenalty = 0`).
  - `maxOversPerBowler` (optional): finite integer `1..oversPerInnings`.
  - `maxWicketsOverride` (optional): finite integer `1..playersPerSide`.
  - Optional booleans (`allowByes`, `allowLegByes`, `allowOverthrows`, `allowPenaltyRuns`, `allowRetiredHurt`, `allowRetiredHurtReturn`, `allowRetiredOut`, `allowDeclarations`, `allowAbandonment`): must be strict `boolean` if present.
  - `allowedDismissals` (optional): plain object whose own keys are a subset of the 8 `DismissalRuleSet` keys with strict `boolean` values.
  - `rulesLockedAt` (optional): finite timestamp if present.
- **`DeliveryEvent`:**
  - `batRuns`, `extraRuns`, `noBallExtraRuns`, `overthrowRuns`, `penaltyRuns`: finite integers **`0..20`** (reject negative, fractional, NaN, `Infinity`, or `> 20` — **never silently clamp**).
  - `noBallExtraType`: `'bye' | 'leg-bye'`, allowed only when `extraType === 'no-ball'` and `batRuns === 0`.
  - Reject `batRuns > 0 && (noBallExtraRuns > 0 || extraRuns > 0)` on a `no-ball` (mutually exclusive scoring classifications), and reject `noBallExtraRuns > 0 && extraRuns > 0` on a `no-ball` (ambiguous dual field).
  - Reject `overthrowIsBoundary === true` when `!overthrowRuns`; reject `crossedBeforeThrow` when `!overthrowIsBoundary`.
  - `penaltyAwardedTo`: `'batting' | 'fielding'`; required when `penaltyRuns > 0`, rejected when `!penaltyRuns`.
  - `manualBowler`, `swapStrikeBefore`: strict `boolean` if present.
  - `manualIncomingBatterId`: non-empty string if present; `manualIncomingBatterEnd`: `'striker' | 'non-striker'` if present.
  - **`isFreeHit`:** Accept optional boolean on incoming v1/v2 backup files (backward compatibility), **do NOT persist/re-emit `isFreeHit`** on normalized output or exports (fixes existing `backup.ts:769`!).
- **Phase 3 safeguards preserved untouched:** Scenario A (cross-match delivery ID collision), Scenario B (local-only match sequence batch validation), duplicate ID/sequence checks, atomic replace/merge transaction rollback.

---

### Ready for Approval
No source files have been modified. Please confirm approval of this final revised design so I can begin **CP1 (Shared Types, Rule Defaults, Backup v3 & Engine Extras)** and stop for review immediately after CP1 completes.
