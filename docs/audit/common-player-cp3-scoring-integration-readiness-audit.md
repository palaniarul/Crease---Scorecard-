# Common Player — CP-3 Scoring Engine Integration Readiness Audit

**Audit Timestamp:** `2026-12-24 09:24 IST` (`2026-12-24 03:54 UTC`)  
**Stage:** CP-3 — **Read-Only Readiness Audit (No Implementation Authorized)**  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Historical Pre-CP-1 Baseline SHA:** `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde` (`2026-12-23T21:02:39Z`)  
**Current GitHub `main` / `HEAD` SHA:** `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` (`2026-12-24T03:39:41Z`)  
**Audit Output Path:** `docs/audit/common-player-cp3-scoring-integration-readiness-audit.md` *(new file; no existing files modified)*

---

## 1. Executive Verdict

**Verdict: `READY WITH BLOCKERS` (Ready to plan & execute CP-3 once owner approves scope and the minor design/sequencing ambiguities below are resolved)**

- The CP-1 pure domain foundation (`src/engine/commonPlayer.ts`, `src/types/cricket.ts`) and CP-2 Backup Schema v4 (`src/utils/backup.ts`) are complete, verified byte-for-byte against GitHub `main` (`9dcc6e5a023bd24ed32a7486b04c2853d35f07ff`), and cleanly acyclic. **`VERIFIED IN SOURCE`**
- However, **zero** CP-1 helpers are currently wired into `src/engine/scoring.ts`, `src/db/database.ts`, `src/utils/scoringUi.ts`, or any UI component. **`VERIFIED IN SOURCE`**
- Several concrete integration blockers must be scoped explicitly before CP-3 coding begins:
  1. `computeInnings`, `computeMatchResult`, `captureBaselineSnapshots`, and `reconstructInningsDeliveries` all lack access to the parent `Match` object (or optional match context) needed for `membershipHistory`, `commonPlayerMode`, `sideA`/`sideB`, and `meta.maxWicketsAtStart`. **`VERIFIED IN SOURCE`**
  2. There are **4** un-wired `getMaxWickets(...)` call sites in `src/engine/scoring.ts` (including `captureBaselineSnapshots` at `:1660`, omitted in the earlier CP-1 spec draft). **`VERIFIED IN SOURCE`**
  3. `reconstructInningsDeliveries` does not detect edits to `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason`, tracks `bowlerLegalBalls` only innings-wide (warning-only), and does not fail closed on partial/invalid explicit side attribution. **`VERIFIED IN SOURCE`**
  4. `computeAllPlayerCareerStats` deduplicates base-roster dual-member players per match, **but** misses players introduced solely via `membershipHistory` (`add-side`) and does not yet produce per-team breakdowns (`PlayerTeamStats`). **`VERIFIED IN SOURCE`**
  5. Helper naming mismatch: the prompt refers to `replayMembershipHistory`, which **does not exist** in source; the actual exported CP-1 helper is `getMembershipStateAtDeliveryCount`. **`VERIFIED IN SOURCE`**

---

## 2. Workspace & GitHub Baseline Status

| Item | Status | Evidence |
| --- | --- | --- |
| Local `.git` directory | Absent in `/app/applet` | Checked directly; no `.git` metadata in workspace **`VERIFIED IN SOURCE`** |
| GitHub remote `HEAD` & `refs/heads/main` | `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` | `git ls-remote` succeeded **`VERIFIED IN SOURCE`** |
| Recent GitHub `main` commit chain | 1. `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` (`2026-12-24T03:39:41Z`) — *"feat(backup): bump backup schema version to v4 for common player support"*<br>2. `3605938f846787385eeca7b35c88003dc782c5c0` (`2026-12-24T02:39:44Z`) — *"docs: add common player CP-2 backup schema v4 audit report"*<br>3. `dbcc6f62a1f9b9190fe6c41b702fbffcda9baf2c` (`2026-12-24T02:28:59Z`) — *"feat(engine): support bowler replacement metadata and side validation"*<br>4. `de62df43a4d085b7ac74b24499d173fe99844627` (`2026-12-24T02:21:53Z`) — *"docs: add common player CP-1 correctness audit report"*<br>5. `d80e3580484305ddda072f550a3b73d6e954ce69` (`2026-12-23T21:14:50Z`) — *"feat(common-player): implement CP-1 common player domain and types"* | GitHub API commit log **`VERIFIED IN SOURCE`** |
| Relation to historical baseline `898c7674...` | `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde` (`2026-12-23T21:02:39Z`) is *"docs: add common player source baseline verification report"* — **5 commits behind** current `main`. Both CP-1 and CP-2 are already committed on GitHub `main`. | GitHub API **`VERIFIED IN SOURCE`** |
| Workspace-to-GitHub byte parity (checked files) | **Exact byte-for-byte match** on all 9 checked CP-1, CP-2, scoring, and UI files (see Section 3). | `git hash-object` vs GitHub blob SHAs **`VERIFIED IN SOURCE`** |
| Full repo-wide tree diff across untouched files | Not executed for every unrelated file outside CP-1/CP-2/scoring/live UI. | **`NOT VERIFIED / BLOCKED`** (scope kept narrow & read-only) |

> **Important correction to audit prompt premise:** While the prompt noted CP-1 and CP-2 remained uncommitted/unpushed, GitHub `main` is actually at `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff`, which already contains CP-1, CP-1 hardening, and CP-2 — matching this workspace's Git blob hashes identically. **`VERIFIED IN SOURCE`**

---

## 3. CP-1 & CP-2 Preservation Verification

Every checked CP-1, CP-2, and core scoring file matches GitHub `main` (`9dcc6e5a023bd24ed32a7486b04c2853d35f07ff`) exactly. **`VERIFIED IN SOURCE`**

| File | Local Git Blob SHA-1 | Remote `9dcc6e5a...` Blob SHA-1 | Match? |
| --- | --- | --- | --- |
| `src/types/cricket.ts` | `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` | `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` | **EXACT** |
| `src/engine/commonPlayer.ts` | `540dced7183f69d6c98535dcdc968d7622c7430f` | `540dced7183f69d6c98535dcdc968d7622c7430f` | **EXACT** |
| `tests/common-player-cp1.test.ts` | `e568ed97a0a626262358640315a290be6cd2ac39` | `e568ed97a0a626262358640315a290be6cd2ac39` | **EXACT** |
| `src/utils/backup.ts` | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` | **EXACT** |
| `tests/backup.test.ts` | `313516f6e7e50561896c421e6aca028974a789ae` | `313516f6e7e50561896c421e6aca028974a789ae` | **EXACT** |
| `tests/phase6.test.ts` | `0df59952454c3859523de8c738ee508d743deb46` | `0df59952454c3859523de8c738ee508d743deb46` | **EXACT** |
| `docs/audit/common-player-cp2-backup-v4-implementation-report.md` | `d3b1a345b74b37d48fb9b457e7d2097732163402` | `d3b1a345b74b37d48fb9b457e7d2097732163402` | **EXACT** |
| `src/engine/scoring.ts` | `54bb38b445e0dcb86e9d2e721defb0b630aa5536` | `54bb38b445e0dcb86e9d2e721defb0b630aa5536` | **EXACT** |
| `src/components/LiveScoringView.tsx` | `904a9eb6e4a5ec848df3c494893182c92d402aa0` | `904a9eb6e4a5ec848df3c494893182c92d402aa0` | **EXACT** |

**Prior test/build baseline:** `npx tsc --noEmit` PASS, 13 test files / 55 suites / 196 tests PASS, isolated `vite build` PASS (Dexie untouched at v2, Backup Schema v4). **`REPORTED BY PRIOR AUDIT ONLY`** *(not re-run in this read-only audit turn to avoid touching outputs).*

### Note on Spec vs. Source Alignment (Union Values)
- `docs/audit/common-player-cp1-final-technical-specification.md:50–61` lists an earlier draft of `MatchMembershipReason` (6 values) and `BowlerReplacementReason` (3 values).
- Current source `src/types/cricket.ts:49–64` and `src/utils/backup.ts` (CP-2) define the hardened authoritative unions:
  - `MatchMembershipAction` (5): `'add-side' | 'activate-side' | 'deactivate-side' | 'promote-common' | 'remove'`
  - `MatchMembershipReason` (8): adds `'sole-remaining-batter' | 'unable-to-continue'`
  - `BowlerReplacementReason` (5): adds `'sole-remaining-batter' | 'unable-to-continue'`
  - **`VERIFIED IN SOURCE`**

---

## 4. Existing Scoring Engine Architecture & Call Paths

### Dependency Graph (Acyclic)
- `src/engine/commonPlayer.ts` imports **only** `import type` from `../types/cricket` — **zero runtime dependencies**. **`VERIFIED IN SOURCE`**
- Only **one** module in `src/` currently imports `src/engine/commonPlayer.ts`: `src/utils/backup.ts` (`resolveDeliverySides` at lines `1409` and `1666`). **`VERIFIED IN SOURCE`**
- `src/engine/scoring.ts` has **zero** imports from `commonPlayer.ts`. **`VERIFIED IN SOURCE`**

### Key Exported Helpers in `src/engine/commonPlayer.ts` (Actual Source Signatures)
Note: **`replayMembershipHistory` does not exist**; the actual replay function is `getMembershipStateAtDeliveryCount`. **`VERIFIED IN SOURCE`**

| Prompt Name | Actual Export (`src/engine/commonPlayer.ts`) | Exact Signature & Critical Contract Notes |
| --- | --- | --- |
| `resolveDeliverySides` | `resolveDeliverySides` (`:578–637`) | `(match: Match, delivery: Pick<DeliveryEvent, 'inningsNumber' \| 'battingSideId' \| 'bowlingSideId'>): DeliverySideResolution`<br>Returns `{ valid: true, battingSideId, bowlingSideId, source: 'explicit' \| 'legacy-innings' }` or `{ valid: false, errorCode: 'partial-explicit-sides' \| 'invalid-explicit-sides', message }`. Empty/whitespace strings fail closed. |
| `replayMembershipHistory` *(missing)* | `getMembershipStateAtDeliveryCount` (`:294–500`)<br>+ `sortMembershipEvents` (`:253–265`)<br>+ `countBowledDeliveries` (`:272–283`)<br>+ `getEligibleRosterForSideAtDeliveryCount` (`:506–515`) | `(match: Match, deliveryCountBefore: number): MembershipSnapshot`<br>Legacy mode (`match.commonPlayerMode !== 'explicit'`) returns deduplicated base rosters with `commonPlayerIds: []` and `issues: []`. Explicit mode applies events where `effectiveAfterDeliveryCount <= deliveryCountBefore`, sorted by `(effectiveAfterDeliveryCount, appendIndex)`. Never uses `recordedAt`. |
| `resolveFrozenMaxWickets` | `resolveFrozenMaxWickets` (`:666–682`)<br>+ `computeMaxWicketsFromConfig` (`:643–659`) | `(match: Match, inningsNumber: 1 \| 2, fallbackUniqueBattingCount: number): number`<br>Uses `match.inningsMeta[inningsNumber]?.maxWicketsAtStart` when integer `1..Math.max(1, config.playersPerSide)`; otherwise falls back to `computeMaxWicketsFromConfig`. |
| `getBowlerLegalBallsForSide` | `getBowlerLegalBallsForSide` (`:696–713`) | `(match: Match, deliveries: readonly DeliveryEvent[], bowlerId: string, bowlingSideId: string, isLegalDeliveryFn: (delivery: DeliveryEvent, config: MatchConfig) => boolean): number`<br>**Caveat (`:690–694`):** silently skips malformed deliveries (`!sides.valid`). CP-3 callers **must** separately call `resolveDeliverySides` so invalid/partial records fail closed. |
| `validateCommonPlayerDeliveryEligibility` | `validateCommonPlayerDeliveryEligibility` (`:724–945`) | `(input: DeliveryEligibilityInput): EligibilityValidationResult`<br>Pure check on caller-supplied snapshots (`strikerId`, `nonStrikerId?`, `pendingIncomingBatterId?`, `bowlerId`, `fielderId?`, `isNewOver`, `isMidOverReplacement`, `explicitlySelectedByScorer?`, `lastOverBowlerIdForSide?`, `bowlerLegalBallsForSide`, `currentUnfinishedOverBowlerId?`, `remainingEligibleBatters?`). Never auto-selects a replacement. |
| `validateMembershipChangeAgainstActiveRoles` | `validateMembershipChangeAgainstActiveRoles` (`:968–1175`) | `(input: MembershipChangeValidationInput): MembershipChangeValidationResult`<br>Evaluates proposed `remove`/`deactivate-side` against caller-supplied `activeRoles` and optional `forcedException`. Enforces unconditional replacement roster eligibility and finite non-negative integer `replacementBowlerLegalBallsForSide` when `maxOversPerBowler >= 0`. |
| *(display helpers)* | `isCommonPlayerEnabled` (`:243`), `isCommonPlayerInMatch` (`:528`), `formatPlayerDisplayName` (`:561`) | `isCommonPlayerInMatch(match, playerId, atDeliveryCount?)` prevents retrospective `"(CP)"` when exact `atDeliveryCount` is passed. |

### Production Call Sites of Core Scoring Functions (`VERIFIED IN SOURCE`)
- `computeInnings`:
  - `src/components/LiveScoringView.tsx`: `:98`, `:113`, `:1012`, `:1121`
  - `src/components/ScorecardView.tsx`: `:50`, `:65`
  - `src/db/database.ts`: `refreshMatchSummary` (`:177`, `:201`)
  - `src/engine/scoring.ts`: internal calls inside `computeAllPlayerCareerStats` (`:1438`, `:1451`) and `reconstructInningsDeliveries` (`:1877`, `:2371`)
- `reconstructInningsDeliveries`:
  - `src/components/LiveScoringView.tsx`: `:432` (delete preview check), `:1023` (save edit), `:1132` (delete confirm)
  - `src/components/EditDeliveryModal.tsx`: `:113` (live replay preview)
- `computeAllPlayerCareerStats`:
  - `src/App.tsx`: `:186` (single production caller)
- `getMaxWickets`:
  - `src/engine/scoring.ts`: `:724` (`computeInnings`), `:1331` (`computeMatchResult`), `:1660` (`captureBaselineSnapshots`), `:1860` (`reconstructInningsDeliveries`)
- `inningsMeta` creation:
  - `src/components/MatchSetupView.tsx`: `:313–323` (`inningsMeta[1]`)
  - `src/components/LiveScoringView.tsx`: `:852–864` (`inningsMeta[2]`)

---

## 5. Detailed Audit Findings (Sections A–J)

### A. Delivery Recording & Persistence (`LiveScoringView.tsx`, `scoringUi.ts`, `database.ts`)
- **`buildRecordedDeliveryEvent` (`src/utils/scoringUi.ts:541–590`)** does **not** accept or emit `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason`. **`VERIFIED IN SOURCE`**
- **`LiveScoringView.tsx:325–386` (`recordDelivery`)** runs inside `db.transaction('rw', [db.matches, db.deliveries], ...)` and checks only `isMatchWritable`, `isExtraAllowedByRules`, and `isDismissalAllowedByRules`. It does **not** validate CP-1 delivery eligibility, simultaneous active roles, unfinished-over commitments, per-team bowling quotas, or `bowlerReplacementReason`. **`VERIFIED IN SOURCE`**
- **`stripDerivedDeliveryFields` (`src/utils/scoringUi.ts:343–365`)** uses rest spread (`const { isFreeHit: _derivedFreeHit, ...raw } = event;`), so existing `battingSideId`, `bowlingSideId`, and `bowlerReplacementReason` fields are preserved without stripping — **but** it does not normalize/reject malformed empty/partial side IDs, and its doc comment (`:341`) still references "backup v3". **`VERIFIED IN SOURCE`**
- **`MatchSetupView.tsx:313–323`** and **`LiveScoringView.tsx:852–864`** initialize `inningsMeta[1]` and `inningsMeta[2]` without `maxWicketsAtStart`. **`VERIFIED IN SOURCE`**

### B. Innings Computation & Attribution (`computeInnings`, `src/engine/scoring.ts:647–1302`)
- Signature accepts `(meta, rawEvents, battingSide, config, playerNameMap, target, externalPenaltyRuns)` — **no `match` parameter**. **`VERIFIED IN SOURCE`**
- Returns fixed `battingSideId: meta.battingSideId` and `bowlingSideId: meta.bowlingSideId`. It never inspects `event.battingSideId`, `event.bowlingSideId`, or `event.bowlerReplacementReason`, nor validates attribution via `resolveDeliverySides`. **`VERIFIED IN SOURCE`**
- `availableBatters` derives from live `uniqueBattingPlayerIds` (`battingSide.playerIds`), not from delivery-count-replayed eligible rosters. **`VERIFIED IN SOURCE`**
- **Positive alignment:** `isNonDeliveryMatchEvent(event)` is already used cleanly to distinguish retirement/timed-out events from bowled deliveries — directly compatible with CP-1 `countBowledDeliveries`. Shared overs already track multiple distinct bowlers via `over.bowlerIds` (and suppress maiden credit when an over is shared). **`VERIFIED IN SOURCE`**
- `refreshMatchSummary` (`src/db/database.ts:163–263`) calls `computeInnings` twice using `getMatchSidesForInnings(match, 1|2).battingSide` and must stay consistent with `resolveFrozenMaxWickets` once CP-3 updates `computeInnings`. **`VERIFIED IN SOURCE`**

### C. Delivery Reconstruction & Editing (`reconstructInningsDeliveries`, `EditDeliveryModal.tsx`)
- **`reconstructInningsDeliveries` (`src/engine/scoring.ts:1850–2405`)** has no `match` parameter and cannot run CP-1 side-attribution, membership-history, or eligibility checks. **`VERIFIED IN SOURCE`**
- **`hasStreamChange` (`:1897–1921`)** does **not** compare `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason` — an edit touching only those fields could be treated as unchanged. **`VERIFIED IN SOURCE`**
- **`changedDeliveryIds` (`:2281–2287`)** checks only `strikerId`, `nonStrikerId`, and `bowlerId` changes. **`VERIFIED IN SOURCE`**
- **`stripDerivedFreeHit` (`:1645–1648`)** preserves CP-1 fields on `nextEv` via rest spread, **but** lines `:2127–2202` do not validate `resolveDeliverySides`, CP eligibility, or active-role conflicts on edited/downstream deliveries. **`VERIFIED IN SOURCE`**
- **`bowlerLegalBalls` (`:1940`, `:2205–2222`)** tracks legal balls **only innings-wide** keyed by `currentBowlerId` (not per `bowlingSideId` across match innings) and emits only `'warning'` severity (`'bowler-max-overs-exceeded'`), never blocking. **`VERIFIED IN SOURCE`**
- **`ReconstructionIssueCode` (`:1591–1603`)** has no CP-specific issue codes (e.g., invalid/partial side attribution, ineligible batter/bowler/fielder, simultaneous role conflict, team quota exceeded, unfinished-over conflict). **`VERIFIED IN SOURCE`**
- **`EditDeliveryModal.tsx`** (`:572`, `:598`, `:616`, `:725`, `:746`) populates bowler, striker, non-striker, fielder, and incoming-batter dropdowns from static `sides.battingSide.playerIds` / `sides.bowlingSide.playerIds` and provides no UI for `bowlerReplacementReason` or displaying CP-specific errors (UI edits belong primarily to CP-5, though engine blocking errors returned by `reconstructInningsDeliveries` will already surface via `errorIssues` at `:786–798`!). **`VERIFIED IN SOURCE`**
- **Positive preservation:** Hard block `innings-1-incomplete-with-innings-2` (`:2382–2395`) remains intact and clean. **`VERIFIED IN SOURCE`**

### D. Membership-History Replay & Sequence
- `getMembershipStateAtDeliveryCount` (`src/engine/commonPlayer.ts:294–500`) and `countBowledDeliveries` (`:272–283`) are ready and tested for CP-3 integration. **`VERIFIED IN SOURCE`**
- **No scoring code calls either helper yet.** **`VERIFIED IN SOURCE`**
- On replay in `computeInnings` and `reconstructInningsDeliveries`, CP-3 must maintain a running bowled-delivery ordinal prefix counter `deliveryCountBefore` incremented by `1` whenever `!isNonDeliveryMatchEvent(event)` (so wides & no-balls increment `deliveryCountBefore`, while `'retired-hurt'`, `'retired-out'`, and `'timed-out'` do not). **`VERIFIED IN SOURCE`**
- Note: `DeliveryEvent.sequence` remains the DB ordering key; it must **not** be conflated with `effectiveAfterDeliveryCount`. **`VERIFIED IN SOURCE`**
- Membership replay must also respect cross-innings continuity: Innings 2 starts at `deliveryCountBefore = countBowledDeliveries(innings1Events, isNonDeliveryMatchEvent)` — not `0`. **`VERIFIED IN SOURCE`**

### E. Frozen Maximum Wickets
- All **4** `getMaxWickets(...)` sites in `src/engine/scoring.ts` ignore `meta.maxWicketsAtStart` and recompute from live `battingSide.playerIds`:
  1. `computeInnings` (`src/engine/scoring.ts:724`)
  2. `computeMatchResult` (`src/engine/scoring.ts:1331`)
  3. `captureBaselineSnapshots` (`src/engine/scoring.ts:1660`) *(note: previously omitted from CP-1 spec line 224!)*
  4. `reconstructInningsDeliveries` (`src/engine/scoring.ts:1860`)
  - **`VERIFIED IN SOURCE`**
- Note on persistence sequencing: CP-3 wires `resolveFrozenMaxWickets(...)` in all 4 engine sites (with fallback to deduplicated base `battingSide.playerIds` when `maxWicketsAtStart` is absent, keeping legacy matches 100% identical). Actually **writing** `maxWicketsAtStart` at innings start belongs to CP-4 (`MatchSetupView.tsx` & `LiveScoringView.tsx:handleStartSecondInnings`) — unless owner explicitly includes those 2 write lines in CP-3. **`VERIFIED IN SOURCE`**

### F. Bowling Quotas & Mid-Over Replacement
- **`LiveScoringView.tsx:2298–2333`** (`bowlerSheetOpen`):
  - Renders `activeSides.bowlingSide.playerIds` (static base roster, not eligible roster at current `deliveryCountBefore`).
  - Computes `hitCap` from `activeInnings.bowlingStats` (current innings only, not `getBowlerLegalBallsForSide` across both innings).
  - Applies `opacity-50` styling only — does **not** block selection or require explicit `bowlerReplacementReason` when changing bowler mid-over. **`VERIFIED IN SOURCE`**
- **`reconstructInningsDeliveries` (`:2205–2222`)**: single innings-wide `bowlerLegalBalls` map, warning-only. **`VERIFIED IN SOURCE`**
- **`getBowlerLegalBallsForSide` (`src/engine/commonPlayer.ts:696–713`)** accepts an injected `isLegalDeliveryFn`, so `scoring.ts` can pass `isLegalDelivery` directly with zero circularity. **Must pair with explicit `resolveDeliverySides` validation** so malformed deliveries cannot silently hide from quota counts. **`VERIFIED IN SOURCE`**

### G. Common Player Eligibility & Active Roles
- CP-1 exports both `validateCommonPlayerDeliveryEligibility` (`:724–945`) and `validateMembershipChangeAgainstActiveRoles` (`:968–1175`), neither of which is invoked anywhere in `src/`. **`VERIFIED IN SOURCE`**
- CP-3 engine replay should validate per-delivery eligibility (using `resolveDeliverySides` + `getMembershipStateAtDeliveryCount` + `getBowlerLegalBallsForSide` + `validateCommonPlayerDeliveryEligibility`) **only** when `isCommonPlayerEnabled(match)` is `true` — except `resolveDeliverySides` fail-closed validation, which applies whenever explicit `battingSideId`/`bowlingSideId` properties are present on any delivery (matching CP-2's decision). **`VERIFIED IN SOURCE`**
- Active-role protection during membership changes (`remove` / `deactivate-side`) and atomic Dexie `rw` commits belong to **CP-4**, as defined in `docs/audit/common-player-cp1-final-technical-specification.md:254–263`. **`VERIFIED IN SOURCE`**

### H. Career Statistics & Team-Wise Attribution (`computeAllPlayerCareerStats`, `src/engine/scoring.ts:1359–1557`)
- **Dual-member match deduplication works for base rosters:** `const seenPlayers = new Set<string>([...match.sideA.playerIds, ...match.sideB.playerIds])` (`:1431`) counts each player **once** per match overall even when present on both sides. **`VERIFIED IN SOURCE`**
- **Gap 1 — mid-match `add-side` players omitted from `matches` count:** A player added solely via `membershipHistory` (`action: 'add-side'`) who was not in initial `sideA`/`sideB.playerIds` is **never added to `seenPlayers`**, so their `matches` count would be `0` despite batting/bowling stats! (Wait: check whether a player who was only added mid-match but actually participated should increment `matches` once — yes, collecting participating/eligible player IDs across replay or `membershipHistory` fixes this cleanly.) **`VERIFIED IN SOURCE`**
- **Gap 2 — unified batting/bowling appearances:** Iterates `inn1Computed` and `inn2Computed`; a CP who bats for Side A in Innings 1 and Side B in Innings 2 gets two separate `inningsBatted` entries (`+1` each), and bowling in both innings increments `inningsBowled` separately — consistent with unified individual stats. Qualification rules (`b.balls > 0 || b.isOut` at `:1471`; `legalBalls === 0 && wides === 0 && noBalls === 0` skipped at `:1490`; abandoned & 0-delivery matches skipped at `:1422–1424`) are already solid. **`VERIFIED IN SOURCE`**
- **Gap 3 — no per-team breakdown (`PlayerTeamStats`) exists yet:** `src/types/cricket.ts` defines only `PlayerCareerStats` (`:409–447`). Neither `PlayerTeamStats` nor team-scoped attribution exists in `scoring.ts` or `App.tsx:186`. Note: if CP-3 implements team-wise attribution, it must use `resolveDeliverySides(match, event)` per delivery (never just `meta.battingSideId`/`meta.bowlingSideId`) and handle `add-side` players cleanly. **`VERIFIED IN SOURCE`**
- **All career stats are derived on the fly** (no stored manual totals), so edits/deletions recalculate cleanly. **`VERIFIED IN SOURCE`**

### I. Legacy Compatibility & Regression Risks
- **Casual & team modes without CP:** When `commonPlayerMode` is absent or `'none'`, `isCommonPlayerEnabled(match)` is `false` — zero CP replay, zero auto-promotion of overlapping legacy rosters, zero `"(CP)"` labels, and `resolveDeliverySides` falls back cleanly to `'legacy-innings'` when both side IDs are `undefined`. **`VERIFIED IN SOURCE`**
- **Mixed legacy-to-CP ongoing matches:** Deliveries recorded before explicit CP introduction lack `battingSideId`/`bowlingSideId`; CP-3 must ensure `getBowlerLegalBallsForSide` counts those legacy deliveries toward the correct team via `'legacy-innings'` fallback alongside newer explicitly attributed deliveries. **`VERIFIED IN SOURCE`**
- **Overlapping legacy rosters:** Must remain strictly legacy (no auto-CP inference) even if the same `playerId` appears in both `sideA.playerIds` and `sideB.playerIds`. **`VERIFIED IN SOURCE`**
- **Empty Innings 2 rollback (`LiveScoringView.tsx:573–619`) & declaration reopen (`:542–571`):** Remain unaffected as long as `computeInnings` / `reconstructInningsDeliveries` keep optional `match` parameter backward compatible and don't mutate `inningsMeta` on read. **`VERIFIED IN SOURCE`**

### J. CP-2 Backup Compatibility (`src/utils/backup.ts`)
- CP-2 already validates and round-trips all CP-1 fields on `Match`, `MatchMembershipEvent`, `InningsStateMeta.maxWicketsAtStart`, and `DeliveryEvent` (`battingSideId`, `bowlingSideId`, `bowlerReplacementReason`) in Backup Schema v4, including strict rejection of null/empty/whitespace/partial/identical explicit delivery side IDs even in v1–v3 payloads and local-only `merge` restores. **`VERIFIED IN SOURCE`**
- `backup.ts` strips derived `isFreeHit` and `Match.summary` on export/import; `refreshMatchSummary` recomputes `Match.summary` on restore. **`VERIFIED IN SOURCE`**
- Therefore, **no changes to `src/utils/backup.ts` are required for CP-3** as long as CP-3 does not introduce new persisted fields on `Match`, `InningsStateMeta`, `DeliveryEvent`, or `MatchMembershipEvent`. **`VERIFIED IN SOURCE`**

---

## 6. Gap Matrix

| ID | Area | Current State | Required CP-3 / Later Behavior | Severity | Target Phase |
| --- | --- | --- | --- | --- | --- |
| G1 | `computeInnings` signature & attribution | Fixed `battingSide` param; ignores `match`, `event.battingSideId`/`bowlingSideId`, `membershipHistory` | Accept optional `match` context; validate explicit sides via `resolveDeliverySides`; track bowled-delivery ordinal prefix `deliveryCountBefore` across innings | **Blocker** | **CP-3** |
| G2 | Frozen max wickets (4 sites) | `getMaxWickets` called at `scoring.ts:724`, `:1331`, `:1660`, `:1860` | Wire all 4 sites to `resolveFrozenMaxWickets(match, inningsNumber, fallbackCount)` | **Blocker** | **CP-3** |
| G3 | `reconstructInningsDeliveries` CP gaps | `hasStreamChange` ignores CP fields; no `resolveDeliverySides`/eligibility checks; innings-wide warning-only quota map; no CP issue codes | Accept optional `match` + prior innings deliveries (for cross-innings `deliveryCountBefore` & per-side quota); compare CP fields in `hasStreamChange`/`changedDeliveryIds`; emit blocking error codes for invalid/partial explicit sides & eligibility violations in CP mode | **Blocker** | **CP-3** |
| G4 | `computeAllPlayerCareerStats` `add-side` omission | `seenPlayers` (`:1431`) scans only base `sideA`/`sideB.playerIds` | Include players added via `membershipHistory` `add-side` (deduped once per match) | **High** | **CP-3** |
| G5 | Team-wise career stats (`PlayerTeamStats`) | Not defined in `src/types/cricket.ts` or computed in `scoring.ts` | Decide whether team-wise stats belong in CP-3 (`scoring.ts` + `types/cricket.ts`) or deferred CP-3b/CP-5 alongside UI | **Decision** | **Owner Decision** |
| G6 | Malformed explicit side attribution in `getBowlerLegalBallsForSide` | Silently skips `!sides.valid` deliveries (`commonPlayer.ts:690–694`) | CP-3 callers must validate every delivery via `resolveDeliverySides` before calling quota helper | **High** | **CP-3** |
| G7 | `buildRecordedDeliveryEvent` & `LiveScoringView.recordDelivery` | Does not write `battingSideId`/`bowlingSideId`/`bowlerReplacementReason` or run CP-1 validation | Persist explicit side IDs & optional replacement reason; validate inside Dexie `rw` tx | **High** | **CP-4** |
| G8 | `maxWicketsAtStart` persistence at innings start | Never written in `MatchSetupView.tsx:313` or `LiveScoringView.tsx:852` | Compute using `getEligibleRosterForSideAtDeliveryCount` + `computeMaxWicketsFromConfig` and persist at innings start | **High** | **CP-4** |
| G9 | `LiveScoringView` bowler/batter/fielder sheets | Static `side.playerIds`; innings-local quota dimming only; no replacement reason capture | Filter/show delivery-count-replayed eligible rosters; per-side quota via `getBowlerLegalBallsForSide`; explicit replacement-bowler flow | **High** | **CP-4** |
| G10 | `EditDeliveryModal` & `ScorecardView` UI | Static roster dropdowns; no `"(CP)"` display formatter (`formatPlayerDisplayName` unused); no team-wise stats UI | Use `formatPlayerDisplayName(..., atDeliveryCount)` & replayed rosters; surface replacement reason editing | **Medium** | **CP-5** |

---

## 7. Dependencies & Sequencing

1. **Before CP-3 starts (pre-check only):** Confirm workspace sync remains on `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` (already verified for CP-1/CP-2/scoring/live UI files).
2. **CP-3 (pure engine integration):**
   - Wire `src/engine/scoring.ts` (`computeInnings`, `computeMatchResult`, `captureBaselineSnapshots`, `reconstructInningsDeliveries`, `computeAllPlayerCareerStats`) to `src/engine/commonPlayer.ts` using **optional** backward-compatible parameters/options so existing tests and callers keep compiling unchanged until callers pass `match`.
   - Pass `match` (and prior-innings deliveries where needed) from `src/db/database.ts` (`refreshMatchSummary`) and `src/components/LiveScoringView.tsx` / `src/components/ScorecardView.tsx` / `src/components/EditDeliveryModal.tsx` *only if* owner wants live preview & summary synced immediately in CP-3 (otherwise strictly defer UI caller updates to CP-4/CP-5 — note: without `refreshMatchSummary` passing `match`, `Match.summary` and `result` won't use `resolveFrozenMaxWickets` until CP-4).
3. **CP-4 (write path & atomic membership transactions):**
   - Persist `maxWicketsAtStart` on innings start, write `battingSideId`/`bowlingSideId`/`bowlerReplacementReason` on new deliveries, enforce `validateCommonPlayerDeliveryEligibility` and `validateMembershipChangeAgainstActiveRoles` inside Dexie `rw` transactions, and implement atomic mid-over forced bowler replacement.
4. **CP-5 (UI presentation & editing polish):**
   - `formatPlayerDisplayName(..., atDeliveryCount)` across Scorecard / Ball-by-Ball / Edit views, `EditDeliveryModal` CP selectors, and `PlayerTeamStats` UI (if scoped).

---

## 8. Recommended Minimal CP-3 File Scope

### Essential (Core Pure Engine Scope)
1. **`src/engine/scoring.ts`** — Wire `resolveFrozenMaxWickets` (all 4 sites), `resolveDeliverySides`, `countBowledDeliveries`, `getMembershipStateAtDeliveryCount`, `getBowlerLegalBallsForSide`, `validateCommonPlayerDeliveryEligibility`; fix `hasStreamChange` & `changedDeliveryIds`; fix `add-side` in `computeAllPlayerCareerStats`; add CP-specific `ReconstructionIssueCode` values.
2. **`tests/common-player-cp3.test.ts`** *(new)* — Comprehensive unit/integration suite for CP-3 scoring integration and legacy regression parity.

### Recommended Minimal Caller Sync (Optional — Confirm with Owner)
3. **`src/db/database.ts`** (`refreshMatchSummary` lines `:177`, `:201`, `:225` only — pass `match` context so persisted `Match.summary` and `Match.result` use `resolveFrozenMaxWickets` immediately; Dexie schema stays **v2**).
4. **`src/types/cricket.ts`** — **Only** if owner directs `PlayerTeamStats` to be added in CP-3 rather than CP-3b/CP-5 (avoid unnecessary type churn otherwise).

### Strictly Deferred (Out of CP-3)
- `src/utils/backup.ts` (CP-2 complete; no new persisted fields).
- `src/utils/scoringUi.ts`, `src/components/MatchSetupView.tsx`, `src/components/LiveScoringView.tsx` (delivery write path, `maxWicketsAtStart` write, bowler sheet, atomic membership transactions → **CP-4**).
- `src/components/EditDeliveryModal.tsx`, `src/components/ScorecardView.tsx`, player profile/stats UI (**CP-5**).
- Dexie schema/migrations (remains **v2**).

---

## 9. Required Regression & New Tests for CP-3

### Regression Suite (Must Remain 100% Green)
- All **196 existing tests** across 13 files (including `tests/common-player-cp1.test.ts`, `tests/backup.test.ts`, `tests/phase6.test.ts`, `tests/scoring.test.ts`, and edit/reconstruction suites).
- Legacy casual & team matches with absent `commonPlayerMode` and absent `maxWicketsAtStart` produce byte-identical `ComputedInnings`, `MatchResult`, `ReconstructionResult`, and `PlayerCareerStats`.
- Overlapping legacy rosters (same player ID on both teams, `commonPlayerMode` absent/`'none'`) remain strictly non-CP.
- Non-delivery events (`retired-hurt`, `retired-out`, `timed-out`) do not increment `deliveryCountBefore`; wides and no-balls do.

### New CP-3 Tests (`tests/common-player-cp3.test.ts`)
1. **Frozen max wickets across all 4 sites:** `computeInnings`, `computeMatchResult` (wickets remaining margin), `captureBaselineSnapshots`, and `reconstructInningsDeliveries` respect `meta.maxWicketsAtStart` even after post-start `add-side`/`remove`, and fall back cleanly when invalid/absent.
2. **Explicit delivery-side attribution & fail-closed validation:** Valid distinct explicit pairs resolve `'explicit'`; absent pairs resolve `'legacy-innings'`; partial, empty, whitespace, unknown, or equal side IDs fail closed in `computeInnings`, `reconstructInningsDeliveries`, and quota checks (never silently skipped).
3. **Mixed legacy-to-CP quota continuity:** Unattributed early deliveries in Innings 1 + explicit later deliveries in Innings 1/2 aggregate accurately per `bowlingSideId` using `getBowlerLegalBallsForSide`, keeping Side A and Side B quotas independent.
4. **Cross-innings membership-history replay:** Innings 2 starts at `deliveryCountBefore = countBowledDeliveries(inn1Events, isNonDeliveryMatchEvent)`; same-`k` events preserve append order regardless of `recordedAt`; future events (`> k`) never leak early.
5. **Mid-over bowler replacement replay:** Original deliveries retain original `bowlerId`; unfinished over continues without restart; shared over sets `over.bowlerIds` and suppresses maiden; consecutive-over rule checks previous completed over bowler.
6. **Reconstruction edit detection & blocking:** Editing only `battingSideId`, `bowlingSideId`, or `bowlerReplacementReason` triggers `hasStreamChange`; editing/deleting downstream balls surfaces CP eligibility errors and cross-innings quota violations; Innings 1 incomplete with Innings 2 deliveries stays hard-blocked.
7. **Career statistics for dual-member & `add-side` players:** Dual-member CP counts `matches` **once** per match overall, separates batting/bowling innings appearances across Innings 1 and Innings 2, and counts players added solely via `membershipHistory` (`add-side`) who participate.
8. **Backup v4 round-trip compatibility:** CP-3-computed innings over a CP-2 v4 fixture remain identical before/after export/import validation.

---

## 10. Risks, Unresolved Ambiguities & Owner Decisions Required

1. **`computeInnings` & `reconstructInningsDeliveries` API shape:** Confirm adding an **optional** trailing `match` / `options` parameter (preserving existing positional signatures for all callers & tests) vs. creating wrapper helpers. *(Recommendation: optional trailing parameter/options.)*
2. **Quota violation severity on `reconstructInningsDeliveries`:** Existing legacy behavior emits `'warning'` (`bowler-max-overs-exceeded`) at `src/engine/scoring.ts:2217`. Should exceeding per-team quota in **explicit CP mode** be promoted to `'error'` (blocking) while keeping `'warning'` in legacy mode, or stay `'warning'` everywhere?
3. **Timing of `PlayerTeamStats` (per-team career breakdown):** Confirm whether team-wise career stats (D6.x) are required inside CP-3 (`src/types/cricket.ts` + `src/engine/scoring.ts`) or deferred to CP-3b / CP-5 alongside UI rendering.
4. **`refreshMatchSummary` (`src/db/database.ts`) in CP-3 vs CP-4:** Confirm whether CP-3 may make the minimal 3-line pass-through in `src/db/database.ts` so `Match.summary` and `Match.result` immediately honor `resolveFrozenMaxWickets`, or stay strictly inside `src/engine/scoring.ts` + tests.
5. **Non-blocking `maxWicketsAtStart` gap in CP-1 spec:** Earlier CP-1 spec (`:224`) listed 3 `getMaxWickets` sites; source actually has **4** (`captureBaselineSnapshots` at `:1660`). CP-3 must update all 4.
6. **GitHub `main` already ahead of prompt's historical baseline:** Current `main` is `9dcc6e5a023bd24ed32a7486b04c2853d35f07ff` (includes CP-1 and CP-2). Confirm CP-3 branches/proceeds from `9dcc6e5a...`, not `898c7674...`.
7. **Mid-match `add-side` player who never participates:** If a player is added via `add-side` in `membershipHistory` but never bats, bowls, or fields, confirm whether `matches` count should increment or count only participating/eligible players.
8. **Backward compatibility of `computeInnings` error handling on malformed delivery sides:** Decide whether `computeInnings` should throw a typed error or expose an explicit validation/error field on `ComputedInnings` when encountering invalid/partial explicit `battingSideId`/`bowlingSideId` (note: CP-2 backup already prevents malformed data from entering via restore, and UI guards should prevent entry via live scoring).

---

## 11. Explicit Read-Only Confirmation

- **No source files, test files, config files, database schemas, migrations, backup handlers, PWA files, or existing audit reports were modified, deleted, renamed, or reformatted.**
- **No dependencies, scripts, or Git state were altered.** No commits, pushes, branches, deployments, or builds were executed.
- **CP-3 implementation has NOT started. CP-4 has NOT started.**
- The **only** file created during this audit is **`docs/audit/common-player-cp3-scoring-integration-readiness-audit.md`**.
