# Common Player — Final Baseline Verification & CP-1 Contract Refinement

**Verification Timestamp:** `2026-12-24 02:14:13 IST` (`2026-12-23 20:44:13 UTC` / `2026-12-23 12:44:05 -08:00`)  
**Status:** Complete — Read-Only Verification & Design Refinement (**CP-1 coding NOT started**)  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Canonical Report Path:** `docs/audit/common-player-final-baseline-verification.md` *(uncommitted, not pushed)*  
**Preserved Prior Report:** `docs/audit/common-player-final-baseline-verification-report.md` (`11,107` bytes, 132 lines — inspected and preserved untouched)

---

## 1. Corrections to Previous Baseline Report

| Item | Previous Report | Corrected Position | Label |
| --- | --- | --- | --- |
| Verification date | Listed `2026-12-23` only | Actual verified system clock is **`2026-12-24 02:14:13 IST`** (`2026-12-23 20:44:13 UTC`). | **VERIFIED** |
| Report filename | Saved only to `docs/audit/common-player-final-baseline-verification-report.md` | Canonical report now consolidated at originally requested path **`docs/audit/common-player-final-baseline-verification.md`**; prior alternate file preserved unchanged. | **VERIFIED** |
| Approved D1–D6.15 decisions | Included a note flagging missing workspace doc and requesting confirmation of any extra D1–D6.15 clauses | **Corrected:** Absence of a separate D1–D6.15 file in the workspace does **not** mean decisions are missing. All owner-approved D1–D6.15 decisions and the 8 explicit resolutions are **authoritative**. No re-approval requested. | **VERIFIED** |
| GitHub `main` SHA & sync | Reported `BLOCKED` / `UNVERIFIED` | Re-checked at `2026-12-24 02:14:13 IST`: still **BLOCKED** (auth required) and **UNVERIFIED** (no `.git` directory). No SHA invented. | **BLOCKED** |

---

## 2. GitHub Baseline & Workspace Synchronization Status

| Check | Status | Evidence |
| --- | --- | --- |
| Exact latest commit SHA on GitHub `main` | **BLOCKED** | `GIT_TERMINAL_PROMPT=0 git ls-remote https://github.com/palaniarul/Crease---Scorecard-.git HEAD main` failed with `fatal: could not read Username for 'https://github.com': terminal prompts disabled`. **No commit SHA fabricated.** |
| Workspace connection to GitHub repository | **NO (VERIFIED)** | `/app/applet` contains **no `.git` directory** (`NO_GIT_DIR`). `git config --list --show-origin` returned empty. |
| Workspace synchronization with GitHub `main` | **UNVERIFIED** | Cannot be proven without `.git` history and authenticated remote access. |
| Workspace-only / ignored artifacts | **VERIFIED** | `.gitignore` ignores `node_modules/`, `build/`, `dist/`, `coverage/`, `.DS_Store`, `*.log`, `.env*` (except `.env.example`), `dev-dist/`, and `.playwright-cli/`. Locally, `dev-dist/` is empty; `.playwright-cli/` holds 5 `.yml` snapshot files; `docs/audit/` holds previous reports plus this canonical report (all uncommitted). |
| Prior session snapshot delta | **REPORTED** | Earlier metadata noted `.gitignore` modified and `dev-dist/` generated files removed in another session. Not altered in this task. |

### Practical GitHub UI / AI Studio Synchronization Procedure
1. Open `https://github.com/palaniarul/Crease---Scorecard-` on an authenticated machine or in the GitHub UI and record the exact commit SHA of `main`.
2. On a local machine with Git credentials, clone/fetch `origin`, confirm `git status` is clean, and compare the workspace source directories (`src/`, `tests/`, `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`) against `origin/main` before applying CP-1.
3. Re-sync or re-import the AI Studio workspace from verified `main` if any source drift exists.
4. Branch off verified `main` (e.g., `feat/common-player-cp1`) for implementation. Leave `.playwright-cli/`, `dev-dist/`, and audit markdown reports excluded unless intentionally committed separately.

---

## 3. Workspace Technical Baseline Evidence *(Workspace-Only)*

No source, test, config, or dependency file has changed since the baseline checks in the previous verification report; all results remain applicable to the current workspace:

| Check | Status | Evidence |
| --- | --- | --- |
| TypeScript (`npx tsc --noEmit`) | **VERIFIED (PASS)** | Exit code `0`, 0 errors. |
| All existing test suites (`npx tsx --test tests/*.test.ts`) | **VERIFIED (PASS)** | **46 suites, 163 tests, 0 failures, 0 skipped, 0 cancelled** (`4.84s`). |
| Production build (`npx vite build --outDir /tmp/crease-verify-dist --emptyOutDir`, temp dir deleted) | **VERIFIED (PASS)** | `vite v8.4.4`, `812ms`, `PWA v2.0.0` (`generateSW`, 15 precache entries / `955.67 KiB`, generated `sw.js` & `workbox-0791036e.js`). Non-blocking warnings: `__dirname` in `vite.config.ts:101:40` and `index` chunk size `903.57 kB`. |
| `package.json` scripts (`package.json:6-13`) | **VERIFIED** | `dev`, `build`, `preview`, `clean`, `lint` (`tsc --noEmit`), `test` (`tsx --test tests/scoring.test.ts` — runs only 1 of 12 test files). |
| Dexie schema version (`src/db/database.ts:94`) | **VERIFIED** | **Dexie v2** (native IndexedDB version `20`). Retain v2 initially (approved). |
| Backup schema version (`src/utils/backup.ts:30-31`) | **VERIFIED** | `LATEST_BACKUP_SCHEMA_VERSION = 3`, supported `[1, 2, 3]`. Backup **v4** deferred to CP-2. |

### Verified Existing Engine Primitives (`src/engine/scoring.ts`)
- `isNonDeliveryMatchEvent(event)` — line `342` (skips zero-ball retirement/match events)
- `getMaxWickets(config, battingSideCount)` — lines `379–392` (clamps `activeCount = Math.max(1, Math.min(config.playersPerSide, battingSideCount))`, honors `config.maxWicketsOverride`, then `config.lastManBatting ? activeCount : Math.max(1, activeCount - 1)`)
- `isLegalDelivery(event, config)` — lines `394–401` (excludes non-delivery events, wides when `reballWides`, no-balls when `reballNoBalls`)
- `getMatchSidesForInnings(match, inningsNumber)` — lines `1304–1317` (innings-level side mapping)
- All 4 existing `getMaxWickets` call sites: `computeInnings` (`:724`), `computeMatchResult` (`:1331`), unused `void maxWickets` (`:1660`), `reconstructInningsDeliveries` (`:1860`).

---

## 4. Authoritative Common Player Baseline (D1–D6.15 + 8 Resolutions)

All owner-approved decisions are treated as authoritative for CP-1 design:
- Single player identity and unified career; team-specific attribution for every appearance and delivery; separate batting appearances when representing both teams.
- One unified match-played credit; team-wise match credits attributed separately to represented teams.
- Common Player may bat in both innings; no simultaneous batting and bowling (or fielding) participation on the same delivery.
- Dynamic eligibility based on match state and active membership; membership changes take effect strictly before the next delivery using the monotonic delivery-event `sequence` (**includes wides and no-balls**).
- Append-only membership history; explicit represented-team attribution (`battingSideId`, `bowlingSideId`) on new deliveries.
- Forced mid-over bowler replacement completes the unfinished over without restarting it; completed deliveries retain original bowler attribution; only legal deliveries count toward the over; explicit scorer selection + normal bowling eligibility validation required.
- Maximum wickets frozen at innings start (`maxWicketsAtStart`).
- Bowling quota applies **separately to each represented team**.
- Casual and Team modes support Common Player consistently.
- Retain Dexie v2 initially; use Backup schema v4 (CP-2).
- Historical matches/deliveries remain unchanged; existing overlapping rosters remain untouched until explicit opt-in; no automatic identity merging.
- Display-only `"(CP)"` marker (never stored in `Player.name`).

---

## 5. Refined CP-1 Technical Specification *(Status: **RECOMMENDED** — Not Yet Implemented)*

### Permitted CP-1 Files Only
1. `src/types/cricket.ts` *(edit — additive optional types/fields only)*
2. `src/engine/commonPlayer.ts` *(new — pure functions only; zero React/Dexie/UI imports)*
3. `tests/common-player-cp1.test.ts` *(new — comprehensive unit tests)*

No changes permitted in CP-1 to `src/db/database.ts`, `src/utils/backup.ts`, `src/engine/scoring.ts`, `package.json`, or any UI component.

---

### 5.1 Final Proposed Domain Types (`src/types/cricket.ts`)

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
  | 'manual';

export type BowlerReplacementReason =
  | 'common-player-switch'
  | 'injury'
  | 'manual';

/**
 * Append-only match-time membership event anchored to the monotonic
 * delivery-event sequence (includes wides and no-balls).
 */
export interface MatchMembershipEvent {
  id: string;
  playerId: string;
  /** Target side ID (must match sideA.id or sideB.id). Ignored/optional only for match-level 'promote-common' if omitted, else must match a valid side. */
  sideId: string;
  action: MatchMembershipAction;
  /** Effective for deliveries where delivery.sequence >= effectiveFromSequence (integer >= 1). */
  effectiveFromSequence: number;
  /** Optional explicit tie-breaker when multiple events share the same effectiveFromSequence (monotonic non-negative integer; array append order used when equal/absent). */
  order?: number;
  reason?: MatchMembershipReason;
  /** Informational audit timestamp only; never used for ordering or replay. */
  recordedAt: number;
}
```

Optional additive fields on existing interfaces:
- On `InningsStateMeta` (`src/types/cricket.ts:164`):
  - `maxWicketsAtStart?: number;` — frozen integer `>= 1` captured when the innings begins.
- On `DeliveryEvent` (`src/types/cricket.ts:116`):
  - `battingSideId?: string;` — immutable batting side attribution written on new deliveries.
  - `bowlingSideId?: string;` — immutable bowling side attribution written on new deliveries.
  - `bowlerReplacementReason?: BowlerReplacementReason;` — optional metadata when `manualBowler === true` replaces an unfinished-over bowler.
- On `Match` (`src/types/cricket.ts:186`):
  - `commonPlayerMode?: CommonPlayerMode;` — absent or `'none'` = strict legacy mode.
  - `commonPlayerIds?: string[];` — explicit list of player IDs classified as Common Players in this match.
  - `membershipHistory?: MatchMembershipEvent[];` — append-only membership timeline.

*(Design note: Do **not** add any field to `Player`, `Team`, or `MatchSide` in CP-1. `"(CP)"` is strictly derived display text.)*

---

### 5.2 Membership-History Semantics & Transition Table (Section A)

Every action operates on two distinct per-`(playerId, sideId)` boolean states:
- **`isMember`**: player belongs to `sideId`'s match-time roster (base `MatchSide.playerIds` + `add-side` / `remove`).
- **`isActive`**: player is currently eligible to bat/bowl/field for `sideId` at `sequence`.

**Core invariant:** At any `sequence`, a player may be **`isActive = true` on at most ONE side** (either `sideA` or `sideB`, or neither). Simultaneous active membership on both sides is invalid.

| Action | State Transition | Scope | Precondition (Valid When…) | Duplicate / Contradictory Handling |
| --- | --- | --- | --- | --- |
| `add-side` | Sets `isMember = true` on `sideId`. Sets `isActive = true` **only if** player is **not** currently active on the opposing side; otherwise leaves `isActive = false` (must deactivate opposite side before activating here). | Match-time membership (does **not** mutate base `MatchSide.playerIds` or `Team.playerIds`). | Player is **not** already `isMember = true` on `sideId`; `sideId` is `sideA.id` or `sideB.id`. | Record validation issue (`duplicate-add-side`); idempotent replay skips second add without crashing. |
| `activate-side` | Sets `isActive = true` on `sideId`. | Effective match-time active eligibility. | Player is already `isMember = true` on `sideId` **and** is `isActive = false` on the opposing side. | If not a member → invalid (`activate-non-member`). If already active on `sideId` → redundant (`duplicate-activate-side`, no-op). If active on opposing side → **contradictory** (`dual-active-conflict`, rejected by validation). |
| `deactivate-side` | Sets `isActive = false` on `sideId` (keeps `isMember = true`). | Effective match-time active eligibility. | Player is currently `isMember = true` and `isActive = true` on `sideId`. | If not active / not member → redundant or invalid (`deactivate-inactive-player`, no-op on replay). |
| `promote-common` | Adds `playerId` to explicit match-level Common Player classification (`explicitCPSet`). Does **not** alter `isMember` or `isActive` on either side, and never creates a second player identity. | Match-level CP classification only. | Player exists on at least one side (or will be added at same/later sequence). | Duplicate `promote-common` is harmlessly idempotent (`duplicate-promote-common` warning). |
| `remove` | Sets `isMember = false` and `isActive = false` on `sideId`. Earlier deliveries remain untouched because replay evaluates `effectiveFromSequence <= sequence`. | Match-time membership (effective going forward only). | Player is currently `isMember = true` on `sideId`. | Removing an absent player → invalid (`remove-non-member`, no-op on replay). |

**Same-Sequence Tie-Breaking & Ordering Rules:**
1. Events are sorted deterministically by:
   - `(a.effectiveFromSequence - b.effectiveFromSequence)` ascending;
   - then `(a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY)` ascending;
   - then original array append index ascending (preserving append-only history order).
2. `recordedAt` is **never** used for ordering.
3. Because switching a Common Player from Side A to Side B at sequence `S` requires `[deactivate-side(A, S), activate-side(B, S)]` in append order, the dual-active invariant holds strictly at every step.
4. Historical reconstruction at any delivery `d` evaluates base `MatchSide.playerIds` + all events with `effectiveFromSequence <= d.sequence` — earlier deliveries (`sequence < S`) are **never** altered or re-attributed.
5. `effectiveFromSequence` uses the match's monotonic `DeliveryEvent.sequence` (which **includes wides, no-balls, and non-delivery match events**). For pre-first-ball setup events, `effectiveFromSequence = 1` (applies to ball `#1` onward).

*Redundancy check:* All 5 actions are minimal and orthogonal — `add-side`/`remove` manage membership, `activate-side`/`deactivate-side` manage active side exclusivity, and `promote-common` manages explicit CP classification. None are redundant.

---

### 5.3 Explicit Common Player Classification (Section B)

| `commonPlayerMode` | `commonPlayerIds` | `membershipHistory` | Effective Match Behavior | `isCommonPlayerInMatch` | `"(CP)"` Displayed? |
| --- | --- | --- | --- | --- | --- |
| `undefined` or `'none'` | Ignored | Ignored | **Strict Legacy Mode** (`getMatchSidesForInnings`, no roster replay) | Always `false` (even if `sideA` & `sideB` overlap) | Never |
| `'explicit'` | Contains `playerId` | Optional | Explicit CP Mode | `true` for `playerId` | Yes |
| `'explicit'` | Absent/does not contain `playerId` | Contains `promote-common` for `playerId` at `<= sequence` | Explicit CP Mode | `true` from that `effectiveFromSequence` onward (match-level helper checks full history or optional `atSequence`) | Yes (when classified) |
| `'explicit'` | Absent | Player appears on both sides in legacy base snapshot without `promote-common` or `commonPlayerIds` | Validation warning; **not** auto-promoted unless explicitly listed | `false` | No |

**Deterministic source of truth:** `commonPlayerMode === 'explicit'` enables CP logic; within an explicit match, a player is classified as a Common Player **if and only if** listed in `match.commonPlayerIds` OR explicitly promoted by a `promote-common` event in `match.membershipHistory`.

---

### 5.4 Frozen Maximum Wickets Contract (Section C)

Matches existing `src/engine/scoring.ts:379–392` exactly:
1. **Initial eligible player calculation at innings start (`sequence = startSequence`, typically `1` for Innings 1 or next sequence for Innings 2):**
   - Resolve active batting-side roster via `getActiveRosterForSideAtSequence(match, battingSideId, startSequence)`.
   - Deduplicate player IDs (already guaranteed by `Set`).
   - Compute `maxWicketsAtStart = getMaxWickets(match.config, uniqueActiveCount)` — which clamps to `Math.min(config.playersPerSide, uniqueActiveCount)`, honors `config.maxWicketsOverride`, and applies `config.lastManBatting ? activeCount : Math.max(1, activeCount - 1)`.
2. **Storage & validation:**
   - Stored on `match.inningsMeta[inningsNumber].maxWicketsAtStart` (optional integer `>= 1`).
   - Validated: must be a finite integer `>= 1` and `<= Math.max(1, match.config.playersPerSide)`.
3. **Post-start roster changes:**
   - Once `maxWicketsAtStart` is stored, mid-innings `add-side`, `remove`, `activate-side`, or `deactivate-side` events **never** recalculate or alter the innings wicket limit.
4. **Legacy matches without `maxWicketsAtStart`:**
   - Fall back cleanly to caller-provided legacy `getMaxWickets(match.config, uniqueBattingSideCount)`.
5. **Identified missing input / CP-3 dependency:**
   - Existing `computeMatchResult` (`src/engine/scoring.ts:1330–1331`) independently recomputes `maxWkts = getMaxWickets(match.config, uniqueInn2PlayerCount)`. CP-3 must update all 3 active call sites (`:724`, `:1331`, `:1860`) to consume `resolveFrozenMaxWickets(...)`.

---

### 5.5 Delivery-Side Attribution & Legacy Fallback (Section F)

Exact behavior of `resolveDeliverySides(match, delivery)`:
1. **Both `delivery.battingSideId` and `delivery.bowlingSideId` present:**
   - Validate both are in `{ match.sideA.id, match.sideB.id }` and `battingSideId !== bowlingSideId`.
   - If valid → return `{ battingSideId, bowlingSideId, source: 'explicit' }` (**takes unconditional precedence**; never inferred from current team rosters).
   - If invalid (unknown side ID or equal sides) → return `{ valid: false, errorCode: 'invalid-explicit-sides', ... }` (do **not** silently fall back).
2. **Only one of the two fields is present (partial attribution):**
   - Return `{ valid: false, errorCode: 'partial-explicit-sides', ... }` (flags data corruption explicitly instead of guessing).
3. **Both fields absent (legacy delivery):**
   - Fall back to innings-level side mapping (`match.battingFirstSideId === match.sideA.id` logic matching `getMatchSidesForInnings`).
   - Return `{ battingSideId, bowlingSideId, source: 'legacy-innings' }`.
   - Never mutates or rewrites the delivery record.

**Data-model ambiguity noted:** Current `DeliveryEvent` has no `battingSideId` or `bowlingSideId`, so all existing persisted deliveries hit path (3). Once CP-2/CP-4 write both fields on new deliveries, historical deliveries stay strictly on path (3).

---

### 5.6 Bowling & Batting Eligibility Decision Table (Sections D & E)

#### Bowling Eligibility & Per-Team Quota
| Check | Rule | Result on Failure |
| --- | --- | --- |
| Bowling side for delivery | Obtained from `resolveDeliverySides(match, delivery)` | Reject (`invalid-explicit-sides` / `partial-explicit-sides`) |
| Legal balls per side | Count deliveries in same `match` where `d.bowlerId === bowlerId`, resolved `d.bowlingSideId === bowlingSideId`, and `isLegalDelivery(d, match.config)` is `true` (**wides with `reballWides`, no-balls with `reballNoBalls`, and non-delivery events do NOT increment count**). | — (numeric helper output) |
| Active bowling-side membership | `bowlerId` must have `isActive = true` on `bowlingSideId` at `sequence` (in explicit CP mode). | Reject (`bowler-not-active-on-side`) |
| Fielder active membership | If `fielderId` is provided, must have `isActive = true` on `bowlingSideId` at `sequence` (in explicit CP mode). | Reject (`fielder-not-active-on-side`) |
| Per-team bowling quota | If `config.maxOversPerBowler` is set, `legalBallsForSide >= config.maxOversPerBowler * ballsPerOver` blocks starting/continuing another legal ball for **that team only**. Quotas on Side A and Side B are independent. | Reject (`bowler-team-quota-exceeded`) |
| Previous-over restriction | When starting a **new** over (`awaitingNewBowler === true`), `bowlerId === lastOverBowlerId` is ineligible. | Reject (`bowler-bowled-previous-over`) |
| Mid-over forced replacement | When `isMidOverReplacement === true`: (1) over is **not** restarted (caller preserves existing `overNumber` & `legalBalls` in current over; completed deliveries retain original `bowlerId`); (2) requires `explicitlySelectedByScorer === true` (no silent auto-pick); (3) still validates active bowling-side membership, non-simultaneous batting role, previous-over restriction (cannot re-enter if bowled previous completed over), and per-team quota. | Reject (`replacement-requires-explicit-selection` or standard bowling error) |

#### Batting Eligibility & Sole-Remaining-Batter Transition
| Check | Rule | Result on Failure |
| --- | --- | --- |
| Scope | Scoped strictly to `(inningsNumber, battingSideId)`. | — |
| CP batting in both innings | **Explicitly permitted** — a player who batted in Innings 1 for Side A may bat in Innings 2 for Side B if active on Side B at that sequence. | Allowed (never blocked by Innings 1 participation) |
| Striker / non-striker active | Must be `isActive = true` on `battingSideId` at `sequence`, and `strikerId !== nonStrikerId` (when `nonStrikerId` present). | Reject (`batter-not-active-on-side` / `duplicate-crease-batter`) |
| Incoming batter active | Must be `isActive = true` on `battingSideId` at `sequence`, and not already on crease / dismissed / non-returnable retired hurt. | Reject (`incoming-batter-ineligible`) |
| No simultaneous batting & bowling | `bowlerId` must not equal `strikerId`, `nonStrikerId`, or `incomingBatterId` on the same delivery. | Reject (`simultaneous-bat-and-bowl`) |
| No simultaneous batting & fielding | `fielderId` (when provided) must not equal `strikerId`, `nonStrikerId`, or `incomingBatterId` on the same delivery. | Reject (`simultaneous-bat-and-field`) |
| **Exceptional transition: CP is sole remaining eligible batter** | When a Common Player currently active on `bowlingSideId` (or currently bowling an unfinished over) is the **only** remaining eligible batter for `battingSideId` (e.g., detected via `isSoleRemainingBatterBowlerConflict`), the pure helper returns `{ blocked: true, code: 'sole-remaining-batter-requires-bowler-replacement', requiresExplicitBowlerReplacement: true }`. It **never** silently selects a replacement bowler. | Requires explicit UI/scorer transition (CP-4) |

---

### 5.7 Exact CP-1 Helper Signatures (`src/engine/commonPlayer.ts`)

All functions are pure, deterministic, side-effect free, and take plain data objects:

1. `isCommonPlayerEnabled(match: Match): boolean`
2. `isCommonPlayerInMatch(match: Match, playerId: string, atSequence?: number): boolean`
   - Never infers from legacy overlapping `sideA.playerIds`/`sideB.playerIds`.
3. `formatPlayerDisplayName(name: string, playerId: string, match: Match, atSequence?: number): string`
   - Returns `` `${name} (CP)` `` only when `isCommonPlayerInMatch` is `true`; otherwise returns `name`. Never mutates inputs.
4. `resolveDeliverySides(match: Match, delivery: Pick<DeliveryEvent, 'inningsNumber' | 'battingSideId' | 'bowlingSideId'>): DeliverySideResolution`
   - Discriminated union: `{ valid: true; battingSideId: string; bowlingSideId: string; source: 'explicit' | 'legacy-innings' } | { valid: false; errorCode: 'partial-explicit-sides' | 'invalid-explicit-sides'; message: string }`.
5. `sortMembershipEvents(events: readonly MatchMembershipEvent[]): MatchMembershipEvent[]`
   - Deterministic comparator: `effectiveFromSequence` → `order` → original index.
6. `getMembershipStateAtSequence(match: Match, sequence: number): MembershipSnapshot`
   - Returns per-side `{ memberIds: string[]; activeIds: string[] }`, `commonPlayerIds: string[]`, and `issues: MembershipValidationIssue[]`.
   - When `!isCommonPlayerEnabled(match)`, returns deduplicated base `sideA.playerIds` / `sideB.playerIds` as both `memberIds` and `activeIds`, empty `commonPlayerIds`, and empty `issues`.
7. `getActiveRosterForSideAtSequence(match: Match, sideId: string, sequence: number): string[]`
   - Convenience wrapper returning deduplicated active IDs for `sideId` at `sequence`.
8. `resolveFrozenMaxWickets(match: Match, inningsNumber: 1 | 2, fallbackActiveCount: number): number`
   - Returns validated `inningsMeta[inningsNumber]?.maxWicketsAtStart` when present & valid (`1..playersPerSide`); otherwise delegates to `getMaxWickets(match.config, fallbackActiveCount)`.
9. `getBowlerLegalBallsForSide(match: Match, deliveries: readonly DeliveryEvent[], bowlerId: string, bowlingSideId: string): number`
   - Sums deliveries where `d.bowlerId === bowlerId`, resolved `bowlingSideId === bowlingSideId`, and `isLegalDelivery(d, match.config)` is `true`.
10. `validateCommonPlayerDeliveryEligibility(input: DeliveryEligibilityInput): EligibilityValidationResult`
    - Checks batting eligibility, bowling eligibility, simultaneous bat/bowl & bat/field conflicts, per-team quota, previous-over restriction, mid-over explicit replacement requirement, and sole-remaining-batter exception.
    - Returns `{ valid: boolean; issues: EligibilityIssue[] }`.

*Scope discipline check:* Every function above is pure and self-contained. Importing `getMaxWickets`, `isLegalDelivery`, and `getMatchSidesForInnings` from `./scoring` is acyclic in CP-1 because `scoring.ts` is untouched. **Circular-import safeguard for CP-3:** when `scoring.ts` begins consuming `commonPlayer.ts`, extract those 3 micro-helpers into a tiny shared leaf module (e.g. `src/engine/rulesCore.ts`) or keep them in `scoring.ts` and move CP callers cleanly.

---

### 5.8 Unit-Test Matrix (`tests/common-player-cp1.test.ts`)

| Category | Positive Cases | Negative Cases | Boundary Cases |
| --- | --- | --- | --- |
| Classification & Display | Explicit `commonPlayerIds`; `promote-common` event; `formatPlayerDisplayName` adds `' (CP)'` | Legacy overlapping `sideA`/`sideB` with `commonPlayerMode` absent or `'none'` returns `false` and no `' (CP)'` | `promote-common` at sequence 5: `false` at seq 4, `true` at seq 5; source `name` never mutated |
| Membership Replay | `add-side`, `activate-side`, `deactivate-side`, `remove`, `promote-common` across sequences; mid-match CP switch via deactivate→activate | `activate-side` while active on opposing side rejected; `activate-side` non-member rejected; duplicate `add-side` flagged; `remove` non-member flagged | `sequence <`, `===`, `>` `effectiveFromSequence`; same-sequence tie-break via `order` then append index; wide/no-ball sequences advance timeline accurately; `recordedAt` reversed has zero effect |
| Delivery-Side Attribution | Both `battingSideId` & `bowlingSideId` valid → `'explicit'` takes precedence; both absent → `'legacy-innings'` | Only one field present → `partial-explicit-sides`; unknown side ID or `battingSideId === bowlingSideId` → `invalid-explicit-sides` | Innings 1 vs Innings 2 legacy swap matches `getMatchSidesForInnings` |
| Frozen Max Wickets | `maxWicketsAtStart` returned unchanged after mid-innings `add-side` / `remove` | Invalid `maxWicketsAtStart` (`0`, negative, float, `> playersPerSide`) safely falls back | Duplicate IDs deduped; `lastManBatting: true` vs `false`; `maxWicketsOverride` honored |
| Bowling Eligibility & Per-Team Quota | Legal balls counted per `(bowlerId, bowlingSideId)`; Side A reaching cap does **not** block Side B; valid mid-over replacement with `explicitlySelectedByScorer: true` | Wides (`reballWides: true`), no-balls (`reballNoBalls: true`), non-delivery events do **not** count toward quota; previous-over bowler rejected; team quota exceeded rejected; mid-over replacement without explicit selection rejected | Quota `cap * ballsPerOver - 1` allowed vs `cap * ballsPerOver` blocked; `reballWides: false` counts wide as legal ball |
| Batting Eligibility & Sole-Batter Exception | CP bats in Innings 1 for Side A and Innings 2 for Side B; valid striker/non-striker/incoming batter | `strikerId === nonStrikerId`; batter inactive on side; `bowlerId === strikerId/nonStrikerId`; `fielderId === strikerId/nonStrikerId` | CP is sole remaining batter while active bowler → returns `sole-remaining-batter-requires-bowler-replacement` without auto-picking bowler |

---

### 5.9 CP-1 Acceptance Criteria
- [ ] Only `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, and `tests/common-player-cp1.test.ts` are modified/created.
- [ ] Zero edits to `src/db/database.ts`, `src/utils/backup.ts`, `src/engine/scoring.ts`, `package.json`, or any UI component.
- [ ] Legacy overlapping matches remain strictly untouched with zero auto-promotion or inference.
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npx tsx --test tests/*.test.ts` passes all **163 existing tests** plus all new CP-1 tests.
- [ ] `npx vite build` succeeds with zero new errors.

---

### 5.10 Deferred Dependencies & Risks (CP-2 and Later)

| Phase | Deferred Work & Key Risk |
| --- | --- |
| **CP-2 (Backup v4)** | Validate & serialize `commonPlayerMode`, `commonPlayerIds`, `membershipHistory`, `maxWicketsAtStart`, `battingSideId`, `bowlingSideId`, `bowlerReplacementReason` in `src/utils/backup.ts`. Keep v1–v3 read compatibility. *Risk:* current validators silently strip unrecognized fields until CP-2 lands. |
| **CP-3 (Scoring, Reconstruction & Stats)** | Integrate `commonPlayer.ts` into `computeInnings`, `computeMatchResult` (`:1330–1331`), `reconstructInningsDeliveries` (`:1850–2405`), and `buildMatchTextSummary`. Add `PlayerTeamStats` breakdown alongside unified `PlayerCareerStats.matches`. Resolve potential circular import with `scoring.ts`. |
| **CP-4 (Match Setup & Live Scoring UI)** | Casual + Team mode explicit CP opt-in; mid-match CP addition/switch modal writing `membershipHistory` at `nextSequence` inside existing `[db.matches, db.deliveries]` transaction; explicit `battingSideId`/`bowlingSideId` writes; forced mid-over bowler replacement UX (keeping transaction minimal to avoid aggravating the separate standalone PWA first-delivery freeze). |
| **CP-5 (Edit Delivery, Scorecard & Profile UI)** | Sequence-scoped selectors in `EditDeliveryModal.tsx` (`:572, 598, 616, 725, 746`); display-only `"(CP)"` across UI; team-wise career views; safe player/team delete guardrails. |
| **Separate Track** | Standalone Android PWA first-delivery freeze remains isolated from CP-1. Non-blocking `vite.config.ts` `__dirname` deprecation warning and `package.json` `"test"` script gap can be addressed in a separate chore. |

---

## 6. Remaining Blockers

1. **GitHub `main` SHA & workspace parity (`BLOCKED` / `UNVERIFIED`):** Remote authentication unavailable and `/app/applet` has no `.git` directory. Verify `main` SHA and sync workspace before committing CP-1 code.
2. *(Non-blocking)* `npm test` runs only `tests/scoring.test.ts` — always run `npx tsx --test tests/*.test.ts` to cover all 12 test suites.

---

## 7. Explicit Read-Only Confirmation

During this task:
- **No source files, test files, or configuration files were modified.**
- **No database was accessed or modified; no schema migrations or backup-format changes were made.**
- **No dependencies were installed, upgraded, or removed.**
- **No Git commits, pushes, or branch changes were performed.**
- **No deployments or Vercel configuration changes were made.**
- **CP-1 implementation has NOT started.**
- The prior report `docs/audit/common-player-final-baseline-verification-report.md` was preserved untouched.
- This consolidated report was saved solely to the requested canonical path **`docs/audit/common-player-final-baseline-verification.md`** (uncommitted, not pushed).
