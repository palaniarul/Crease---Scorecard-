# Common Player — CP-1 Final Technical Specification (Membership Model Correction)

**Specification Timestamp:** `2026-12-24 02:28:29 IST` (`2026-12-23 20:58:29 UTC`)  
**Status:** Active-Role Protection Clarified — **Read-Only Design Spec (CP-1 Coding NOT Started)**  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Canonical Spec Path:** `docs/audit/common-player-cp1-final-technical-specification.md` *(uncommitted, not pushed)*  
**Prior Reports Preserved Untouched:**
- `docs/audit/common-player-implementation-readiness-audit.md`
- `docs/audit/common-player-final-baseline-verification-report.md`
- `docs/audit/common-player-final-baseline-verification.md`

> **Supersedes:** Membership invariant (`at most ONE active side`), optional `order` field, `DeliveryEvent.sequence` inclusion of non-delivery events, and `./scoring` import recommendation in `docs/audit/common-player-final-baseline-verification.md`. All other verified baseline findings and owner-approved **D1–D6.15** decisions remain intact and authoritative.

---

## 1. Critical Correction: Dual Team Membership & Role Separation

The previous draft incorrectly stated: *"At any sequence, a player may be `isActive = true` on at most ONE side."* **That invariant is withdrawn.**

A Common Player is **one player identity** who may legitimately belong to and be eligible for **both teams simultaneously** without being removed from Team A's roster merely to represent Team B.

The CP-1 model strictly separates **five independent concepts**:

| Layer | Meaning | Dual-Side Allowed? | Where Tracked |
| --- | --- | --- | --- |
| **1. Team membership** | Whether `playerId` belongs to a side's match-time roster (`memberIds`). | **YES** — a CP may be a member of both `sideA` and `sideB`. | `MatchSide.playerIds` + `membershipHistory` (`add-side` / `remove`) |
| **2. Match-time availability / eligibility** | Whether a member is currently available/eligible to be selected for that side (`eligibleIds`). | **YES** — a CP may be eligible on **both** `sideA` and `sideB` simultaneously. | `membershipHistory` (`activate-side` / `deactivate-side`) |
| **3. Active batting participation** | Currently occupying the crease (`strikerId`, `nonStrikerId`) on a delivery for `battingSideId`. | **NO** — exclusive per-delivery role. | Scoring engine state / CP-1 validation input |
| **3b. Pending incoming-batter selection** | Candidate batter chosen to fill a crease vacancy (`pendingIncomingBatterId`) **before** entering play. Not yet an active batting appearance. | **NO** active appearance yet — validated before promotion to active crease role. | UI / scoring transition state / CP-1 validation input |
| **4. Active bowling participation** | Currently bowling the delivery (`bowlerId`) or committed to an unfinished over (`currentUnfinishedOverBowlerId`) for `bowlingSideId`. | **NO** — incompatible with active batting or entering play on the same state/delivery. | Scoring engine state / CP-1 validation input |
| **5. Active fielding participation** | Credited fielder/keeper on a delivery (`fielderId`) for `bowlingSideId`. | **NO** — incompatible with active batting on the same delivery. | Scoring engine state / CP-1 validation input |

**Corrected Core Invariant:**
> **Prohibition applies strictly to incompatible simultaneous participation** (e.g., batting and bowling, or batting and fielding on the same delivery / unfinished-over conflict) — **never** to dual team roster membership or dual team eligibility.

---

## 2. Revised Domain Model (`src/types/cricket.ts`) *(RECOMMENDED — Not Yet Implemented)*

```ts
export type CommonPlayerMode = 'none' | 'explicit';

export type MatchMembershipAction =
  | 'add-side'
  | 'activate-side'
  | 'deactivate-side'
  | 'promote-common'
  | 'remove';

export type MatchMembershipReason =
  | 'common-player-setup'
  | 'mid-match-common-player'
  | 'forced-bowler-replacement'
  | 'injury'
  | 'unavailable'
  | 'manual';

export type BowlerReplacementReason =
  | 'common-player-switch'
  | 'injury'
  | 'manual';

/**
 * Append-only match-time membership/eligibility/classification event.
 * Ordered strictly by `effectiveAfterDeliveryCount` ascending, then
 * array append index ascending. `recordedAt` is never used for ordering.
 */
export interface MatchMembershipEvent {
  id: string;
  playerId: string;
  /** Target side ID (sideA.id or sideB.id). Required for side-scoped actions; optional/omitted for match-level 'promote-common'. */
  sideId?: string;
  action: MatchMembershipAction;
  /**
   * Number of bowled delivery events (including wides and no-balls,
   * excluding non-delivery match events) completed BEFORE this event
   * takes effect.
   * - 0 = effective before the 1st bowled delivery of the match.
   * - k = effective after k bowled deliveries (before delivery k + 1).
   */
  effectiveAfterDeliveryCount: number;
  reason?: MatchMembershipReason;
  /** Audit timestamp only; never used for ordering or replay. */
  recordedAt: number;
}
```

Additive optional fields on existing interfaces (Dexie stays on **v2**; Backup v4 deferred to CP-2):
- `InningsStateMeta` (`src/types/cricket.ts:164`): `maxWicketsAtStart?: number;`
- `DeliveryEvent` (`src/types/cricket.ts:116`):
  - `battingSideId?: string;`
  - `bowlingSideId?: string;`
  - `bowlerReplacementReason?: BowlerReplacementReason;`
- `Match` (`src/types/cricket.ts:186`):
  - `commonPlayerMode?: CommonPlayerMode;` (`undefined` or `'none'` = strict legacy mode)
  - `commonPlayerIds?: string[];` (**initial pre-match** Common Player set only, effective from `deliveryCount = 0`; mid-match promotions **must never** be appended here)
  - `membershipHistory?: MatchMembershipEvent[];` (append-only timeline; mid-match Common Player classification uses `'promote-common'`)

No changes to `Player`, `Team`, or `MatchSide`. Zero new player identities ever created.

---

## 3. Revised Membership-History Semantics & State-Transition Table

All 5 actions are **necessary and orthogonal**:
- `add-side` / `remove` → **Team membership** (`isMember`) for the specified side only.
- `activate-side` / `deactivate-side` → **Match-time availability/eligibility** (`isEligible`) for an existing member of the specified side only (e.g., temporarily resting/injured/unavailable without erasing roster membership). **Never** used to track active batting/bowling/fielding roles and **never** required just to switch which team a dual-member CP represents on a ball.
- `promote-common` → **Explicit match-level CP classification** (`isCommonPlayer`) without creating a second identity or altering either side's membership/eligibility.

| Action | `sideId` | State Transition (on `sideId` only) | Valid Precondition | Duplicate / Contradictory Handling | Opposing Side Affected? |
| --- | --- | --- | --- | --- | --- |
| `add-side` | Required | `isMember = true`, `isEligible = true` | `isMember === false` on `sideId`; valid match side | If already `isMember === true`: emit warning `duplicate-add-side`, replay leaves state intact (no error crash) | **NO** — player stays member/eligible on the other side |
| `remove` | Required | `isMember = false`, `isEligible = false` (future only) | `isMember === true` on `sideId`; must **not** interrupt an active batting/bowling/fielding role or unfinished-over commitment (see Section 7.1) | If `isMember === false`: emit warning `remove-non-member`, no-op on replay. If blocked by active role or unfinished over: rejected by CP-4 / CP-1 validation unless paired atomically with approved forced exception. | **NO** — preserves identity, history, and other side's membership |
| `deactivate-side` | Required | `isEligible = false` (keeps `isMember = true`) | `isMember === true` and `isEligible === true` on `sideId`; must **not** interrupt an active batting/bowling/fielding role or unfinished-over commitment (see Section 7.1) | If not a member → error `deactivate-non-member`; if already ineligible → warning `duplicate-deactivate-side` (no-op). If blocked by active role or unfinished over: rejected unless paired atomically with approved forced exception. | **NO** |
| `activate-side` | Required | `isEligible = true` | `isMember === true` and `isEligible === false` on `sideId` | If not a member → error `activate-non-member`; if already eligible → warning `duplicate-activate-side` (no-op) | **NO** — does **not** deactivate the other side |
| `promote-common` | Optional / ignored | Adds `playerId` to `explicitCPSet` | Match has `commonPlayerMode === 'explicit'` | Duplicate `promote-common` → warning `duplicate-promote-common`, idempotent | **NO** — neither side's membership or eligibility changes |

### Concrete Dual-Membership Replay Example
Player `P1` starts on Team A (`sideA.playerIds = ['P1', 'P2', 'P3']`). Team B starts with `['P4', 'P5', 'P6']`.
1. **Before ball 1 (`effectiveAfterDeliveryCount = 0`):** Scorer explicitly adds `P1` as Common Player for Team B using an **atomic pair** appended in order:
   - `[0]` `{ action: 'promote-common', playerId: 'P1', effectiveAfterDeliveryCount: 0 }`
   - `[1]` `{ action: 'add-side', playerId: 'P1', sideId: 'B', effectiveAfterDeliveryCount: 0 }`
   - **Resulting state at `k = 0`:**
     - Side A: `memberIds = [P1, P2, P3]`, `eligibleIds = [P1, P2, P3]`
     - Side B: `memberIds = [P1, P4, P5, P6]`, `eligibleIds = [P1, P4, P5, P6]`
     - `commonPlayerIds = [P1]` → `formatPlayerDisplayName('Ravi', 'P1', match)` = `'Ravi (CP)'`
2. **Innings 1 (Team A batting, Team B bowling):** `P1` opens batting for Team A. Because `P1` occupies **active batting role** on Side A, CP-1 validation blocks `P1` from bowling or fielding for Team B on the same delivery — **even though `P1` remains a member & eligible on Team B**.
3. **Innings 2 (Team B batting, Team A bowling):** `P1` bats for Team B (allowed: separate innings & batting appearance for Team B!). While `P1` is batting for Team B, CP-1 blocks `P1` from bowling/fielding for Team A on the same delivery.
4. **Mid-match removal from Team A (`effectiveAfterDeliveryCount = 24`):**
   - `{ action: 'remove', playerId: 'P1', sideId: 'A', effectiveAfterDeliveryCount: 24 }`
   - **At `k = 0..23` (historical replay):** `P1` is **still** a member & eligible on both A and B; all completed deliveries keep original attribution.
   - **At `k >= 24`:** `P1` is removed from Team A's future `memberIds`/`eligibleIds`, while remaining a full member & eligible on Team B with unified identity and history intact.

### Explicit Common Player Classification Rules (No Retrospective `"(CP)"` — D6.15)
- `commonPlayerMode` absent or `'none'` → **strict legacy mode**: `isCommonPlayerInMatch` is **always `false`**, no `"(CP)"` shown, no roster replay performed, overlapping legacy rosters are **never** auto-promoted.
- **`match.commonPlayerIds`** represents **ONLY the initial pre-match Common Player set**, effective from `deliveryCount = 0` onward.
- **Mid-match introductions** (after `deliveryCount > 0`) **MUST** be recorded solely through a `promote-common` event in `match.membershipHistory` with `effectiveAfterDeliveryCount = k` — CP-4 must **never** mutate `match.commonPlayerIds` during an ongoing match.
- **`isCommonPlayerInMatch(match, playerId, atDeliveryCount)`** resolves classification strictly as of the requested historical delivery count:
  - Returns `true` **if and only if** `match.commonPlayerMode === 'explicit'` **AND** (`initialCommonPlayerIds.has(playerId)` **OR** a `promote-common` event exists for `playerId` with `effectiveAfterDeliveryCount <= atDeliveryCount`).
  - A mid-match promotion at `k = 12` returns **`false`** for `atDeliveryCount = 0..11` and **`true`** for `atDeliveryCount >= 12` — **zero retrospective `"(CP)"` display** on earlier deliveries or historical views.
  - When `atDeliveryCount` is omitted (final/latest match summary views only), returns `true` iff in `initialCommonPlayerIds` OR promoted anywhere in `membershipHistory`. Historical/per-delivery callers **must** always pass exact `atDeliveryCount`.
- **Dual-presence determinism:** If the same `playerId` appears in **both** `match.commonPlayerIds` and a later `promote-common` event, the initial `commonPlayerIds` entry governs from `deliveryCount = 0` onward; the later `promote-common` event is idempotent (emits warning `duplicate-promote-common` in replay `issues`, never delays or resets classification).

### Where Active & Pending Role-State Tracking Lives
- **CP-1 (`commonPlayer.ts`):** Pure validation accepts **explicit role inputs**: active crease roles (`strikerId`, `nonStrikerId`), optional pending selection (`pendingIncomingBatterId`), bowling/fielding roles (`bowlerId`, `fielderId`), and explicit unfinished-over commitment (`currentUnfinishedOverBowlerId`). Never invents or simulates runtime state it cannot observe.
- **CP-3 / CP-4 (`scoring.ts`, `LiveScoringView.tsx`):** Tracks live active roles ball-by-ball and passes those snapshots (and `pendingIncomingBatterId` only during vacancy selection) into CP-1 validation helpers.

---

## 4. Corrected Delivery Sequence & Same-Sequence Ordering Rules

### Delivery Sequence Definition (Excludes Non-Delivery Events)
Verified in `src/engine/scoring.ts:330–344`: the existing `DeliveryEvent` table stores **both**:
- **Bowled delivery events** (legal balls, wides, no-balls, byes, leg-byes)
- **Non-delivery match events** (`NON_DELIVERY_MATCH_EVENTS`: `'retired-hurt'`, `'retired-out'`, `'timed-out'`).

Per the approved Common Player design:
- **The effective sequence counts bowled delivery events, INCLUDING wides and no-balls.**
- **Non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`) do NOT increment the delivery count automatically.**
- **Explicit boundary semantics:**
  - `effectiveAfterDeliveryCount = 0` applies **before the 1st bowled delivery** (`deliveryCountBefore = 0`).
  - `effectiveAfterDeliveryCount = k` applies **after `k` completed bowled delivery events** and **before bowled delivery `k + 1`**.
  - Replay at `deliveryCountBefore` applies **all** membership events with `effectiveAfterDeliveryCount <= deliveryCountBefore` and ignores all events with `effectiveAfterDeliveryCount > deliveryCountBefore`.
- **`countBowledDeliveries(deliveriesPrefix, isNonDeliveryEvent)` prefix contract:**
  - Counts **ONLY** the chronological delivery prefix supplied by its caller (e.g., `deliveries.slice(0, index)` when computing the boundary before delivery at `index`).
  - Takes no hidden end-index/filter parameter and **must never** inspect or count future deliveries beyond the supplied prefix.
  - Wides and no-balls **do** increment the count (`!isNonDeliveryEvent(d)` is `true`).
  - Non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`) do **not** increment the count.
  - **Before ball 1 of Innings 1:** `countBowledDeliveries([], fn) === 0` → events with `effectiveAfterDeliveryCount = 0` apply.
  - **After a wide or no-ball:** `k` increments by `1` → membership change before the re-ball takes effect immediately before that next delivery.
  - **Between Innings 1 and Innings 2:** `k = countBowledDeliveries(innings1Events, fn)` → applies immediately before the 1st bowled delivery of Innings 2.

*(Integration note for CP-3: existing `DeliveryEvent.sequence` remains untouched for DB ordering; CP-3 computes each delivery's ordinal prefix count `0, 1, 2, ...` on replay via `!isNonDeliveryMatchEvent(d)`.)*

### Same-Sequence Ordering (No Optional `order` Field)
**The optional `order` field is removed.** Ordering is strictly two-key and deterministic:
1. `effectiveAfterDeliveryCount` ascending (`0, 1, 2, ...`).
2. **Array append index** ascending (`0, 1, 2, ...`) — preserves exact chronological append order with **zero risk** of an unordered event jumping past explicitly ordered events.
3. `recordedAt` is **never** used for ordering.

**Atomic Multi-Event Transitions:**  
When one user action emits multiple events at the same `effectiveAfterDeliveryCount` (e.g., `[promote-common, add-side]`), CP-4 must append the entire array slice inside a single Dexie `rw` transaction so partial half-applied states are never persisted. Replay evaluates events sequentially in append order and snapshots state strictly **between** deliveries (after applying all events with `effectiveAfterDeliveryCount <= deliveryCountBefore`).

---

## 5. Eligibility & Active-Role Decision Table

| Check | Rule | Result on Failure |
| --- | --- | --- |
| Batting side & bowling side | `resolveDeliverySides(match, delivery)` — both explicit valid & distinct → `'explicit'`; both absent → `'legacy-innings'`; only one or invalid → error | Reject (`partial-explicit-sides` / `invalid-explicit-sides`) |
| Dual membership check | `P1` being in both `eligibleIds[A]` and `eligibleIds[B]` is **valid** | **Allowed** |
| Active batting role eligibility | `strikerId` and `nonStrikerId` (if set) must be in `eligibleIds[battingSideId]` at `deliveryCountBefore` (explicit CP mode); `strikerId !== nonStrikerId` | Reject (`batter-not-eligible-on-side` / `duplicate-crease-batter`) |
| Pending incoming-batter selection | `pendingIncomingBatterId` (when provided) must be in `eligibleIds[battingSideId]` at `deliveryCountBefore` and distinct from remaining active batter(s). **Does NOT record an active batting appearance** until promoted to `strikerId`/`nonStrikerId` on an actual delivery. | Reject (`pending-batter-not-eligible-on-side` / `duplicate-crease-batter`) |
| Bowling & fielding eligibility | `bowlerId` and `fielderId` (if set) must be in `eligibleIds[bowlingSideId]` at `deliveryCountBefore` (explicit CP mode) | Reject (`bowler-not-eligible-on-side` / `fielder-not-eligible-on-side`) |
| Simultaneous bat & bowl | Active `bowlerId` must not equal active `strikerId` or `nonStrikerId` on the same delivery; `pendingIncomingBatterId` cannot enter batting while equal to `bowlerId` on the same delivery | Reject (`simultaneous-bat-and-bowl`) |
| Simultaneous bat & field | `fielderId` (when set) must not equal active `strikerId` or `nonStrikerId` on the same delivery | Reject (`simultaneous-bat-and-field`) |
| Unfinished-over bowler entering batting | If `pendingIncomingBatterId` (or an active batter) equals `currentUnfinishedOverBowlerId` while **other** eligible batters exist, block entry until an explicit replacement bowler is selected | Reject (`bowler-committed-to-unfinished-over`, `requiresExplicitBowlerReplacement: true`) |
| CP batting in both innings | Permitted — eligibility is scoped to `(inningsNumber, battingSideId)`; prior innings batting never blocks opposing side batting | **Allowed** |
| Sole remaining batter exception | When `remainingEligibleBatters` contains **only** the CP who is currently committed to `currentUnfinishedOverBowlerId`, emit explicit replacement-required result. Scorer must explicitly select a valid replacement bowler **before** the CP enters batting. Completed deliveries keep original bowler attribution; unfinished over is **never** restarted or auto-replaced. | `{ valid: false, requiresExplicitBowlerReplacement: true, issues: [{ code: 'sole-remaining-batter-requires-bowler-replacement', ... }] }` |

---

## 6. Frozen Maximum Wickets Contract

Reconciles dual membership, deduplication, `maxWicketsOverride`, and `lastManBatting` with existing `src/engine/scoring.ts:379–392`:

```ts
// Exact parity with getMaxWickets(config, battingSideCount) — src/engine/scoring.ts:379–392
const activeCount = Math.max(1, Math.min(config.playersPerSide, uniqueEligibleBattingCountAtStart));
const maxWickets =
  Number.isInteger(config.maxWicketsOverride) && (config.maxWicketsOverride as number) >= 1
    ? Math.min(config.maxWicketsOverride as number, activeCount)
    : config.lastManBatting
      ? activeCount
      : Math.max(1, activeCount - 1);
```

- **Dual team membership:** A CP eligible on both Side A and Side B at innings start counts as **1 unique identity** in Side A's innings-start count (via `Set`) and **1 unique identity** in Side B's innings-start count.
- **Validation:** `maxWicketsAtStart` must be a finite integer with `1 <= maxWicketsAtStart <= Math.max(1, config.playersPerSide)`.
- **Frozen invariant:** Once recorded on `match.inningsMeta[inningsNumber].maxWicketsAtStart`, post-start `add-side`, `remove`, `activate-side`, or `deactivate-side` events **never** alter the wicket limit for that innings.
- **Legacy fallback:** Matches without valid `maxWicketsAtStart` fall back to computing from deduplicated `battingSide.playerIds.length`.
- **Unresolved dependencies (deferred to CP-3/CP-4):**
  - Existing `InningsStateMeta` does not store `maxWicketsAtStart` yet — CP-4 must compute and persist it at innings start.
  - Existing `computeInnings` (`:724`), `computeMatchResult` (`:1331`), and `reconstructInningsDeliveries` (`:1860`) recompute from live `side.playerIds` today — CP-3 must wire all 3 active sites to `resolveFrozenMaxWickets(...)`.

---

## 7. Bowling Replacement & Per-Team Quota Contract

- **Per-team quota:** Counts **only legal deliveries** bowled by `bowlerId` where resolved `bowlingSideId === targetBowlingSideId`.
  - Legal delivery determination passed via `isLegalDeliveryFn(delivery, config)` (or exact parity rule: excludes non-delivery events, excludes `'wide'` when `config.reballWides`, excludes `'no-ball'` when `config.reballNoBalls`).
  - Quotas on Side A and Side B are **strictly independent**.
  - Quota check: `maxOversPerBowler !== undefined && legalBallsForSide >= maxOversPerBowler * ballsPerOver` → ineligible.
- **Previous-over restriction:** When starting a new over (`isNewOver === true`), if `lastOverBowlerIdForSide` matches `bowlerId` → rejected (`bowler-bowled-previous-over`). Caller passes `lastOverBowlerIdForSide` explicitly from completed-over history of the relevant innings/bowling side.
- **Mid-over forced replacement (`isMidOverReplacement === true`):**
  1. Unfinished over is **not** restarted (existing `overNumber` and legal-ball count preserved by scoring engine).
  2. Completed deliveries retain their **original `bowlerId` attribution** unconditionally.
  3. Replacement **requires explicit scorer selection** (`explicitlySelectedByScorer === true`) — otherwise rejected (`replacement-requires-explicit-selection`).
  4. Replacement bowler must pass active `bowlingSideId` eligibility, non-simultaneous batting check, previous-over restriction, and per-team quota.

### 7.1 Protecting Active Roles During Membership Changes (D2 & D4)

Rules governing `remove` and `deactivate-side` events during an ongoing match:

1. **Active participation protection:** An ordinary `remove` or `deactivate-side` event **must not** interrupt a player's active batting appearance (`strikerId`, `nonStrikerId`) or active bowling/fielding participation.
2. **Unfinished-over protection:** A player committed to bowling an unfinished over (`currentUnfinishedOverBowlerId`) **cannot** simply be removed or made ineligible (`deactivate-side`) for that bowling side.
3. **Approved forced-exception path:** Only when an approved forced exception applies — (a) the Common Player is required as the **only remaining eligible batter**, or (b) the current bowler is **injured / unable to continue** — may the change proceed, and the scorer **must explicitly select an eligible replacement bowler** (passing active bowling-side eligibility, previous-over restriction, per-team quota, and non-simultaneous role checks).
4. **Atomic validation & commit:** The membership-change event(s) and the required replacement-bowler arrangement **must be validated and committed atomically** inside a single transaction.
5. **Over continuation:** The replacement bowler **completes the unfinished over**; the over is **never** restarted.
6. **Immutable completed attribution:** All completed deliveries retain their **original bowler attribution** unconditionally.
7. **Fail-closed rollback:** If validation or commit fails for any reason, the original membership, eligibility, and active-over state **must remain completely unchanged**.
8. **Effective boundary:** Membership changes take effect strictly **before the next bowled delivery**, using the established `effectiveAfterDeliveryCount` semantics (including wides and no-balls; excluding non-delivery match events).

#### Responsibility Split: CP-1 Pure Validation vs. CP-4 Dexie Transaction

| Responsibility | Owned By | Notes |
| --- | --- | --- |
| Validate proposed eligibility transition against **explicitly supplied** active-role snapshot (`strikerId`, `nonStrikerId`, `currentUnfinishedOverBowlerId`, `remainingEligibleBatters`, etc.) | **CP-1** *(pure helper, if invoked with caller-supplied snapshot)* | Pure check only; CP-1 **cannot** observe live Dexie state, active UI overlays, or uncommitted concurrent writes and must never pretend to do so. |
| Validate replacement bowler eligibility (`explicitlySelectedByScorer`, active on `bowlingSideId`, per-team quota, previous-over restriction, non-simultaneous batting) | **CP-1** (`validateCommonPlayerDeliveryEligibility`) | Pure check on explicit inputs passed by caller. |
| Read authoritative current match state, active batting/bowling/fielding roles, unfinished-over state, and current bowled-delivery prefix count `k` inside `db.transaction('rw', [db.matches, db.deliveries], ...)` | **CP-4** | Single atomic read-validate-write boundary. |
| Reject ordinary `remove`/`deactivate-side` on an active batter/bowler/fielder when no approved forced exception + explicit replacement is provided | **CP-4** | Prevents partial or mid-role interruption in live scoring. |
| Atomically append the membership event(s) at `effectiveAfterDeliveryCount = k` together with the replacement-bowler transition (with rollback leaving original state untouched on any failure/throw) | **CP-4** | IndexedDB/Dexie transaction guarantees all-or-nothing durability. |
| Preserve original `bowlerId` on completed deliveries and continue unfinished `overNumber` without restart | **CP-3 / CP-4** | Scoring engine + live scoring write path. |

---

## 8. Revised CP-1 Helper Signatures (`src/engine/commonPlayer.ts`)

**Zero runtime dependencies:** `src/engine/commonPlayer.ts` imports **ONLY `import type { ... } from '../types/cricket';`** — **zero** imports from `scoring.ts`, React, Dexie, DB, backup, or UI. Guaranteed 100% acyclic now and in CP-3!

1. `isCommonPlayerEnabled(match: Match): boolean`
2. `sortMembershipEvents(events: readonly MatchMembershipEvent[]): MatchMembershipEvent[]`
   - Sorts by `effectiveAfterDeliveryCount` asc, then original array index asc.
3. `countBowledDeliveries(deliveriesPrefix: readonly DeliveryEvent[], isNonDeliveryEvent: (d: DeliveryEvent) => boolean): number`
   - Counts **only** the chronological prefix supplied by the caller (includes wides & no-balls; excludes non-delivery match events; never inspects future deliveries).
4. `getMembershipStateAtDeliveryCount(match: Match, deliveryCountBefore: number): MembershipSnapshot`
   - Applies all events with `effectiveAfterDeliveryCount <= deliveryCountBefore` in `(effectiveAfterDeliveryCount, appendIndex)` order.
   - Returns `{ sideA: { memberIds, eligibleIds }, sideB: { memberIds, eligibleIds }, commonPlayerIds, issues }`.
   - `commonPlayerIds` in the snapshot contains only initial `match.commonPlayerIds` plus `promote-common` events with `effectiveAfterDeliveryCount <= deliveryCountBefore` (zero retrospective leakage).
   - Legacy mode (`!isCommonPlayerEnabled(match)`) returns deduplicated base `sideA.playerIds` / `sideB.playerIds` with empty `commonPlayerIds` and empty `issues`.
5. `getEligibleRosterForSideAtDeliveryCount(match: Match, sideId: string, deliveryCountBefore: number): string[]`
6. `isCommonPlayerInMatch(match: Match, playerId: string, atDeliveryCount?: number): boolean`
   - With `atDeliveryCount`: returns `true` iff `match.commonPlayerMode === 'explicit'` AND (`initialCommonPlayerIds.has(playerId)` OR `promote-common` exists with `effectiveAfterDeliveryCount <= atDeliveryCount`).
   - Without `atDeliveryCount`: match-final summary view only (never used for historical delivery rendering).
   - Never infers from legacy overlapping rosters.
7. `formatPlayerDisplayName(name: string, playerId: string, match: Match, atDeliveryCount?: number): string`
   - Appends `' (CP)'` only when `isCommonPlayerInMatch(match, playerId, atDeliveryCount)` is `true`; never mutates `name`.
8. `resolveDeliverySides(match: Match, delivery: Pick<DeliveryEvent, 'inningsNumber' | 'battingSideId' | 'bowlingSideId'>): DeliverySideResolution`
   - Explicit both valid & distinct → `'explicit'`; both absent → `'legacy-innings'`; partial/invalid → explicit error result (no silent fallback).
9. `computeMaxWicketsFromConfig(config: Pick<MatchConfig, 'playersPerSide' | 'lastManBatting' | 'maxWicketsOverride'>, uniqueEligibleBattingCount: number): number`
   - Pure formula matching `src/engine/scoring.ts:379–392` (verified by unit tests against `getMaxWickets`).
10. `resolveFrozenMaxWickets(match: Match, inningsNumber: 1 | 2, fallbackUniqueBattingCount: number): number`
    - Returns validated `inningsMeta[inningsNumber]?.maxWicketsAtStart` when valid; else `computeMaxWicketsFromConfig`.
11. `getBowlerLegalBallsForSide(match: Match, deliveries: readonly DeliveryEvent[], bowlerId: string, bowlingSideId: string, isLegalDeliveryFn: (d: DeliveryEvent, config: MatchConfig) => boolean): number`
    - Explicitly injected `isLegalDeliveryFn` avoids any import from `scoring.ts`.
12. `validateCommonPlayerDeliveryEligibility(input: DeliveryEligibilityInput): EligibilityValidationResult`
    - Accepts explicit snapshots: `match`, `inningsNumber`, `deliveryCountBefore`, `battingSideId`, `bowlingSideId`, `strikerId`, `nonStrikerId?`, `pendingIncomingBatterId?` *(never treated as active batting appearance)*, `bowlerId`, `fielderId?`, `isNewOver`, `isMidOverReplacement`, `explicitlySelectedByScorer?`, `lastOverBowlerIdForSide?`, `bowlerLegalBallsForSide`, `currentUnfinishedOverBowlerId?`, `remainingEligibleBatters?`.
    - Returns `{ valid: boolean; requiresExplicitBowlerReplacement: boolean; issues: EligibilityIssue[] }`.
    - Result codes include: `partial-explicit-sides`, `invalid-explicit-sides`, `batter-not-eligible-on-side`, `pending-batter-not-eligible-on-side`, `duplicate-crease-batter`, `bowler-not-eligible-on-side`, `fielder-not-eligible-on-side`, `simultaneous-bat-and-bowl`, `simultaneous-bat-and-field`, `bowler-committed-to-unfinished-over`, `sole-remaining-batter-requires-bowler-replacement`, `bowler-bowled-previous-over`, `bowler-team-quota-exceeded`, `replacement-requires-explicit-selection`.
    - Never pretends to compute unavailable runtime state.

*Note on active-role protection during membership changes:* CP-1 pure validation only evaluates **explicitly supplied** state snapshots; enforcing active-role protection, reading authoritative unfinished-over state, and atomically committing membership changes with any required forced bowler replacement (with full rollback on failure) belong strictly to the **CP-4 Dexie `rw` transaction** (Section 7.1).

*Deferred out of CP-1:* Backup v4 schema validation (`CP-2`), `scoring.ts` wiring / `computeMatchResult` / `reconstructInningsDeliveries` / `PlayerTeamStats` (`CP-3`), setup & live scoring UI + Dexie atomic membership-change transactions (`CP-4`), edit/scorecard/profile UI (`CP-5`).

---

## 9. Updated CP-1 Unit-Test Matrix (`tests/common-player-cp1.test.ts`)

| Area | Positive | Negative | Boundary |
| --- | --- | --- | --- |
| Dual membership & eligibility | Player in both `sideA` & `sideB` simultaneously (`memberIds` & `eligibleIds` on both); `add-side` does not deactivate opposite side; `remove` affects only specified side | `activate-side`/`deactivate-side` on non-member; `duplicate-add-side` warning | Same player added to B at `k=0`, removed from A at `k=10`: still on both at `k=9`, only B at `k=10` |
| Explicit CP classification & display (no retrospective `"(CP)"`) | Initial `commonPlayerIds` effective from `k=0`; mid-match `promote-common` at `k=12` returns `true` for `k >= 12` and appends `' (CP)'` without mutating `name` | Mid-match `promote-common` at `k=12` returns **`false`** and **no `' (CP)'`** at `k=0..11`; legacy overlapping match returns `false` | Player in **both** initial `commonPlayerIds` AND `promote-common` at `k=8`: `true` from `k=0` onward + `duplicate-promote-common` warning (no delayed reset) |
| Delivery sequence, prefix & append ordering | `effectiveAfterDeliveryCount = 0` applies before ball 1; `= k` applies after `k` bowled balls (incl. wides & no-balls) and before ball `k+1`; same-`k` events retain array append order | Non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`) do **not** increment `k`; future events (`> deliveryCountBefore`) are **never** applied early | `countBowledDeliveries(prefix, fn)` counts only the passed chronological prefix (never future deliveries); `recordedAt` out of order has zero effect |
| Delivery-side attribution | Explicit both valid & distinct → `'explicit'`; both absent → `'legacy-innings'` | Only one field → `partial-explicit-sides`; unknown or equal side IDs → `invalid-explicit-sides` | Innings 1 vs Innings 2 legacy swap parity |
| Frozen max wickets | Valid `maxWicketsAtStart` unchanged after post-start `add-side`/`remove`; parity test vs `getMaxWickets` | Invalid `0`, negative, float, `> playersPerSide` fall back cleanly | Dual-member CP counts once per team; `lastManBatting` & `maxWicketsOverride` |
| Bowling quota & replacement | Per-team legal balls independent for A vs B; mid-over replacement passes with `explicitlySelectedByScorer: true` | Wides (`reballWides:true`), no-balls (`reballNoBalls:true`), non-delivery events excluded; `bowled-previous-over`; `bowler-team-quota-exceeded`; `replacement-requires-explicit-selection` | `cap * bpo - 1` allowed vs `cap * bpo` blocked; `reballWides:false` counts wide as legal |
| Pending vs active batting & sole-batter transition | Valid `pendingIncomingBatterId` passes eligibility without recording active batting appearance; CP bats in Innings 1 (A) & Innings 2 (B) | `pendingIncomingBatterId` committed to `currentUnfinishedOverBowlerId` blocked (`bowler-committed-to-unfinished-over`, `requiresExplicitBowlerReplacement: true`); `bowlerId === strikerId/nonStrikerId`; `fielderId === strikerId/nonStrikerId`; `strikerId === nonStrikerId` | Sole remaining eligible batter who is currently bowling returns `valid: false`, `requiresExplicitBowlerReplacement: true`, `sole-remaining-batter-requires-bowler-replacement` — after explicit replacement bowler takes over, CP may enter batting |

---

## 10. Exact CP-1 Files & Acceptance Criteria

**Exact permitted files:**
1. `src/types/cricket.ts` *(edit)*
2. `src/engine/commonPlayer.ts` *(create — imports `import type` from `../types/cricket` only)*
3. `tests/common-player-cp1.test.ts` *(create)*

**Acceptance criteria:**
- [ ] Only those 3 files are modified/created.
- [ ] Zero runtime imports from `scoring.ts`, React, Dexie, DB, backup, or UI inside `commonPlayer.ts`.
- [ ] Dual team membership & dual eligibility supported without removing a player from the other side.
- [ ] No `order` field on `MatchMembershipEvent`; strict `effectiveAfterDeliveryCount` + append-order sorting.
- [ ] Non-delivery match events excluded from `countBowledDeliveries`; wides and no-balls included.
- [ ] Legacy overlapping matches untouched with zero auto-promotion.
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npx tsx --test tests/*.test.ts` passes all **163 existing tests** plus all new CP-1 tests.
- [ ] Production `vite build` succeeds with zero new errors.

---

## 11. Outstanding Risks & Dependencies

1. **GitHub `main` SHA & workspace sync (`BLOCKED` / `UNVERIFIED`):** Remote authentication unavailable and `/app/applet` lacks `.git`. Sync/branch from verified `main` before committing CP-1.
2. **Backup v4 gap (CP-2):** Current validators in `src/utils/backup.ts` silently strip unknown fields until CP-2 adds v4 support.
3. **Engine integration sites (CP-3):** `computeInnings` (`:724`), `computeMatchResult` (`:1331`), and `reconstructInningsDeliveries` (`:1860`) must all adopt `resolveFrozenMaxWickets` and `effectiveAfterDeliveryCount` replay; `DeliveryEvent` ordinal bowled-delivery indexing must map cleanly past `NON_DELIVERY_MATCH_EVENTS`.
4. **Live scoring freeze isolation (CP-4):** Keep the separate Android standalone PWA first-delivery freeze isolated and preserve minimal `[db.matches, db.deliveries]` transactions.
5. **Non-blocking hygiene:** `package.json` `"test"` runs only `tests/scoring.test.ts`; `vite.config.ts:101:40` emits future `__dirname` deprecation warning.

---

## 12. Explicit Read-Only Confirmation

- **No source files, test files, or configuration files were modified.**
- **No database operations, schema migrations, or backup-format changes were made.**
- **No dependencies were changed.**
- **No Git commits, pushes, branches, deployments, or Vercel changes were performed.**
- **CP-1 coding remains unstarted.**
- All previous reports in `docs/audit/` were preserved untouched; this specification was saved solely to **`docs/audit/common-player-cp1-final-technical-specification.md`** (uncommitted, not pushed).
