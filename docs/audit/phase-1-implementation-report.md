# Crease Cricket Scorecard — Phase 1 Implementation Report

**Date:** 2026-12-20  
**Scope:** Phase 1 — Scoring Engine & Free-Hit Laws (`B1.2`, `B5.1`, `B5.2`, `B5.3` engine only, `B5.4`, `B5.7`, `I1.1`, `I5.1`)  
**Status:** Complete & Verified (All tests, TypeScript check, and production build passed)

---

## 1. Implementation Summary

Phase 1 implemented all approved scoring-engine correctness and cricket-law integrity fixes while incorporating the three required pre-implementation clarifications:

1. **Free-hit dismissal whitelist (Clarification 1):** `FREE_HIT_ALLOWED_DISMISSALS` contains only actual delivery dismissals (`'run-out'` and `'obstructing-field'`). Separate match events (`'retired-hurt'`, `'retired-out'`, `'timed-out'`) are explicitly modeled via `NON_DELIVERY_MATCH_EVENTS` and are **not** included in the free-hit delivery dismissal whitelist. `hit-the-ball-twice` was not added because it is not currently part of `DismissalType`.
2. **Free-hit persistence (Clarification 2):** Free hits persist across illegal deliveries (`'wide'`, `'no-ball'`) and non-delivery match events (`'retired-hurt'`, `'retired-out'`, `'timed-out'`) until a valid delivery (`0–6`, `'bye'`, or `'leg-bye'`) is completed. This rule is enforced directly and is no longer an accidental consequence of `config.reballWides` or `config.reballNoBalls`.
3. **Mid-over bowler replacement & maiden policy (Clarification 3):** Every over tracks all distinct bowlers who delivered balls in that over (`OverSummary.bowlerIds`). When multiple bowlers share an over (including an illegal delivery by one bowler followed by legal dots from another), **neither** bowler receives a maiden. Per-delivery attribution of runs conceded, extras, wickets, and legal balls remains assigned to the bowler who actually delivered each ball.

| Item ID | Category | Status | Summary of Change |
|---|---|---|---|
| **B1.2** | Conditional Bug (High) | Implemented | Enforced `FREE_HIT_ALLOWED_DISMISSALS` on a single `effectiveWicket` routed through wicket tally, batter dismissal, strike rotation / `awaitingNewBatter`, `badgeLabel`, `over.wickets`, and career fielding credits. |
| **I1.1** | Conditional Bug (Low) | Implemented | Free hit persists across `'wide'`, `'no-ball'`, and non-delivery match events independent of `reballWides`/`reballNoBalls`. |
| **B5.1** | Confirmed Bug (High) | Implemented | Backfills empty `activePartnership.batter1Id` / `batter2Id` when the incoming batter arrives on a subsequent delivery (no `nextBatterId` on the wicket event). |
| **B5.2** | Conditional Bug (High) | Implemented | Tracks `over.bowlerIds` across the over and awards a maiden only when `over.bowlerIds.length === 1`, `over.legalBalls === bpo`, and `over.bowlerRuns === 0`. |
| **B5.3** | Conditional Bug (High) | Implemented (engine only) | `getDeliveryRuns` ignores `batRuns` for `'wide'`, `'bye'`, and `'leg-bye'`. `getBadgeLabel` derives run totals from `getDeliveryRuns` and accepts an optional `effectiveWicketOverride`, keeping wicket and non-wicket badges consistent. |
| **B5.4** | Conditional Bug (Medium) | Implemented | Guards lineup overrides (`event.strikerId`, `event.nonStrikerId`) and `nextBatterId` against already-dismissed batters (`outPlayers`) while continuing to allow `retired-hurt` returns. |
| **B5.7** | Confirmed Bug (Low) | Implemented | Formats illegal delivery `overBallLabel` values as `${over}.${completedLegalInOver}+` (e.g., `0.0+`, `0.2+`, `1.0+`) so they never collide with the next legal ball. |
| **I5.1** | Conditional Bug (Low) | Implemented | Deduplicates `battingSide.playerIds` in `computeInnings` (`maxWickets`, `availableBatters`) and `inn1Bowl.playerIds` in `computeMatchResult`. |

---

## 2. Exact Files Modified

Only the three approved files were modified:

| File Path | Type of Change |
|---|---|
| `src/types/cricket.ts` | Minimal additive optional fields on `OverSummary` and `ComputedDelivery`. |
| `src/engine/scoring.ts` | Pure scoring engine fixes and exported free-hit / match-event helpers. |
| `tests/scoring.test.ts` | Added 12 targeted regression tests across 2 new test suites. |

No UI components, database modules, seed scripts, build configs, or schema definitions were modified.

---

## 3. Important Code Changes & Reasoning

### 3.1 `src/types/cricket.ts`
Added optional, non-breaking fields:
- `OverSummary.bowlerIds?: string[]` — Records all distinct bowlers who delivered balls in an over without altering the existing `bowlerId: string` field.
- `ComputedDelivery.isWicketCounted?: boolean` — Indicates whether the event resulted in an actual counted wicket (excludes `retired-hurt` and dismissals disallowed on a free hit).
- `ComputedDelivery.isWicketDisallowedOnFreeHit?: boolean` — Signals that `event.wicket` was ignored due to free-hit rules so downstream consumers (such as `computeAllPlayerCareerStats` fielding credits) skip it while keeping the raw `event` unmutated.

### 3.2 `src/engine/scoring.ts`

1. **Free-hit & non-delivery event helpers (`NON_DELIVERY_MATCH_EVENTS`, `FREE_HIT_ALLOWED_DISMISSALS`, `isNonDeliveryMatchEvent`, `isDismissalAllowedOnFreeHit`)**
   - Strictly separates non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`) from valid free-hit delivery dismissals (`run-out`, `obstructing-field`).
   - Exported so Phase 4 UI (`LiveScoringView.tsx`) can reuse the exact same source of truth.
   - `isLegalDelivery` and `isBatterBallFaced` reuse `isNonDeliveryMatchEvent(event)`.
   - `isWicketCounted(event, isFreeHit = false)` and `isWicketCreditedToBowler(event, isFreeHit = false)` accept an optional `isFreeHit` parameter defaulting to `false` to preserve compatibility with existing callers.

2. **Consistent `effectiveWicket` enforcement in `computeInnings` (`B1.2`)**
   - Computed once per delivery:
     ```ts
     const isWicketDisallowedOnFreeHit = Boolean(
       event.wicket &&
         wasFreeHit &&
         !isRetirementOnly &&
         !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
     );
     const effectiveWicket = isWicketDisallowedOnFreeHit ? undefined : event.wicket;
     const effectiveWicketCounted = Boolean(
       effectiveWicket && !NON_WICKET_RETIREMENTS.has(effectiveWicket.dismissalType)
     );
     ```
   - All five downstream consumers route through `effectiveWicket` / `effectiveWicketCounted` / `isWicketDisallowedOnFreeHit`:
     1. Wicket counter, batter dismissal state, bowler wickets, `fallOfWickets`, and `partnerships`.
     2. Strike rotation and `awaitingNewBatter` logic (so odd runs on a disallowed free-hit catch still rotate strike properly).
     3. `badgeLabel` via `getBadgeLabel(event, config, effectiveWicket ?? null)` (so disallowed free-hit dismissals do not show `'W'`).
     4. `over.wickets` tally.
     5. `computeAllPlayerCareerStats` fielding credits (`if (d.isWicketDisallowedOnFreeHit) continue;`), preventing catches/stumpings from being credited for disallowed free-hit dismissals.
   - `computed.event` retains the original unmutated `event.wicket` for audit/history inspection.
   - `dismissedId` in strike rotation aligns with `effectiveWicket.dismissedPlayerId || strikerId || ''` to handle missing `dismissedPlayerId` consistently.

3. **Explicit free-hit persistence (`I1.1` / Clarification 2)**
   - Replaced `else if (legal)` with an explicit check independent of `reballWides` / `reballNoBalls`:
     ```ts
     const isIllegalOrMatchEvent =
       isRetirementOnly ||
       event.extraType === 'wide' ||
       event.extraType === 'no-ball';
     if (config.freeHitOnNoBall) {
       if (event.extraType === 'no-ball') {
         nextBallIsFreeHit = true;
       } else if (!isIllegalOrMatchEvent) {
         nextBallIsFreeHit = false;
       }
     } else {
       nextBallIsFreeHit = false;
     }
     ```
   - Preserves free hits across wides, consecutive no-balls, and non-delivery match events (`retired-hurt`, `retired-out`, `timed-out`), and consumes the free hit on valid deliveries (`0–6`, `'bye'`, `'leg-bye'`).
   - Leaves `isLegalDelivery(event, config)` unchanged so custom no-reball over-length rules still behave as configured.

4. **Partnership slot backfill (`B5.1`)**
   - After lineup sync on each delivery, if either `activePartnership.batter1Id` or `activePartnership.batter2Id` is `''`, it is populated with the active `strikerId`/`nonStrikerId` that is not already occupying the other slot.
   - Handles both striker-out and non-striker-out scenarios where `wicket.nextBatterId` was omitted (`"Choose later"` flow).

5. **Mid-over bowler tracking & shared-over maiden rule (`B5.2` / Clarification 3)**
   - Initializes `over.bowlerIds` when an over starts and appends `currentBowlerId` for each non-retirement delivery bowled in that over.
   - Evaluates:
     ```ts
     over.isMaiden =
       over.legalBalls === bpo &&
       over.bowlerRuns === 0 &&
       over.bowlerIds.length === 1;
     ```
   - Verifies `(!ov.bowlerIds || ov.bowlerIds.length === 1)` when accumulating `maidensByBowler`.
   - Per-delivery `bowlerStats` continue attributing legal balls, runs conceded, wides, no-balls, dot balls, and wickets to each individual bowler.

6. **Delivery runs & badge consistency (`B5.3` engine only)**
   - `getDeliveryRuns` computes effective `batRuns = 0` when `extraType` is `'wide'`, `'bye'`, or `'leg-bye'`, keeping `sum(batter runs) + extras.total === totalRuns` even on malformed/edited events.
   - `getBadgeLabel` derives run counts from `getDeliveryRuns` (eliminating the wicket-ball `batRuns + extraRuns` divergence when a `no-ball` event carries both `batRuns > 0` and `extraRuns > 0`) and supports an optional `effectiveWicketOverride`.
   - `runningRuns` in `computeInnings` clamps `batRuns` and `extraRuns` with `Math.max(0, ...)` for parity with `getDeliveryRuns`.

7. **Dismissed batter guard (`B5.4`)**
   - Lineup sync checks `!outPlayers.has(event.strikerId)` and `!outPlayers.has(event.nonStrikerId)` so already-dismissed batters cannot re-enter the crease via edited/imported events.
   - Incoming `nextBatterId` references on wicket events are likewise checked against `!outPlayers.has(...)`.
   - `retired-hurt` players remain in `retiredHurtPlayers` (not `outPlayers`), so their valid return continues to work unchanged.

8. **Distinct illegal delivery labels (`B5.7`)**
   - Changed label formatting to:
     ```ts
     const overBallLabel = legal
       ? `${Math.floor(prevLegalBalls / bpo)}.${ballInOver}`
       : `${Math.floor(prevLegalBalls / bpo)}.${prevLegalBalls % bpo}+`;
     ```
   - Guarantees unique labels such as `0.0+`, `0.1`, `0.2`, `0.2+`, `0.3`, `1.0+`, `1.1`.

9. **Unique side player deduplication (`I5.1`)**
   - Deduplicates `battingSide.playerIds` in `computeInnings` before calling `getMaxWickets` and building `availableFreshBatters`.
   - Deduplicates `inn1Bowl.playerIds` in `computeMatchResult` before calling `getMaxWickets` for win-by-wickets margin calculation.

---

## 4. All Tests Executed & Results

**Command:** `npm test` (`tsx --test tests/scoring.test.ts`)  
**Summary:** **20 tests**, **6 suites**, **20 passed**, **0 failed**, **0 cancelled**, **0 skipped**, **0 todo** (`duration_ms: 1788.14`)

| Suite | Test | Result |
|---|---|---|
| formatting & basic rate helpers | formats overs accurately for 6-ball and custom overs | PASS |
| formatting & basic rate helpers | computes run rate, strike rate, and economy with zero guards | PASS |
| ball-by-ball scoring & strike rotation | tracks runs 0-6, boundaries, and rotates strike on odd runs and end of over | PASS |
| ball-by-ball scoring & strike rotation | handles wides, no-balls (with bat runs & free hit), byes, and leg-byes accurately | PASS |
| ball-by-ball scoring & strike rotation | credits maiden overs when bowler concedes 0 runs despite byes/leg-byes | PASS |
| wickets, dismissals, and casual last-man rules | credits bowled/caught/lbw/stumped to bowler but NOT run-out or retired hurt | PASS |
| wickets, dismissals, and casual last-man rules | supports casual last-man-batting with 2 players per side | PASS |
| chase results, ties, and career statistics | computes win by wickets, win by runs, and tie correctly | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | whitelist contains only run-out and obstructing-field (no retirement/timeout events) | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | ignores disallowed delivery dismissals on free hits across engine, over summary, badge, and career fielding stats | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | rotates strike on odd runs scored off a disallowed free-hit dismissal | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | allows run-out (including off wide) and obstructing-field on free hit without bowler credit | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | preserves free hit across wides and consecutive no-balls even when reballWides/reballNoBalls are false | PASS |
| Phase 1 regressions: free-hit laws & persistence (B1.2, I1.1) | treats retired-hurt, retired-out, and timed-out as separate match events that preserve free hit | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | backfills empty partnership batter slot when incoming batter arrives on next delivery (B5.1) | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | tracks multiple bowlers in a shared over and awards no maiden to either bowler (B5.2) | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | ignores batRuns on wide/bye/leg-bye and keeps no-ball wicket badges consistent with getDeliveryRuns (B5.3) | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | prevents dismissed batters from re-entering via lineup overrides while allowing retired-hurt return (B5.4) | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | generates distinct non-colliding overBallLabel values for illegal deliveries (B5.7) | PASS |
| Phase 1 regressions: partnerships, bowlers, extras, guards, labels, dedupe (B5.1–B5.7, I5.1) | deduplicates playerIds for maxWickets, availableBatters, and match result margin (I5.1) | PASS |

---

## 5. TypeScript Validation & Production Build Results

| Check | Command / Tool | Result |
|---|---|---|
| TypeScript validation | `tsc --noEmit` (`lint_applet`) | **Passed** — 0 errors |
| Production build | `vite build` (`compile_applet`) | **Succeeded** — applet compiled cleanly |

---

## 6. Backward-Compatibility Assessment

- **IndexedDB & Backup Schema:** Unchanged (`CreaseCricketDB` stays `v2`; `CURRENT_BACKUP_SCHEMA_VERSION` stays `2`).
- **`DeliveryEvent` Semantics:** No existing field meaning was changed. Existing saved matches and seeded matches replay deterministically without migration.
- **Lineup Override Behavior:** Preserved intact for `event.strikerId`, `event.nonStrikerId`, and `event.bowlerId`, ensuring historical manual strike swaps, `"Choose later"` incoming batters, retired-hurt returns, and mid-over bowler replacements continue to work identically. The only new restriction blocks already-dismissed batters (`outPlayers`) from illegally re-entering the crease.
- **Raw Event Preservation:** `computed.event.wicket` is preserved unmutated on disallowed free-hit dismissals; `isWicketDisallowedOnFreeHit` and `isWicketCounted` are additive optional properties.
- **API Compatibility:** `OverSummary.bowlerId` remains intact alongside optional `bowlerIds`. `isWicketCounted` and `isWicketCreditedToBowler` default `isFreeHit` to `false`. `getBadgeLabel` keeps `effectiveWicketOverride` optional.
- **Subtle Historical Effect:** Existing saved matches that contain a previously illegal free-hit wicket, shared-over maiden, malformed `wide`/`bye`/`leg-bye` with `batRuns > 0`, or empty post-wicket `batter2Id` will automatically reflect the corrected calculation on next replay. Match summaries stored on `db.matches.summary` will update when touched (full summary refresh on restore is scheduled in Phase 3).

---

## 7. Known Limitations & Unresolved Issues

### Deliberate Phase 1 Boundaries
- **`hit-the-ball-twice` dismissal:** Not currently present in `DismissalType` (`src/types/cricket.ts`); excluded from Phase 1 scope.
- **No-ball + leg-bye vs bye distinction:** `DeliveryEvent` has a single `extraType` field, so non-bat running extras off a no-ball continue to accumulate in `byeAdd` (team total, bowler runs, and strike rotation remain accurate under MCC Laws 21.15/21.16).
- **UI enforcement pending Phase 4:** `LiveScoringView.tsx` still displays all 11 dismissal options on a free hit and allows invalid `batRuns`/`extraType` edits until Phase 4 connects the UI to the Phase 1 engine helpers.
- **Shared-over display pending UI phase:** `ScorecardView.tsx` currently renders `ov.bowlerId` (first bowler) rather than all `ov.bowlerIds` in the Overs tab.

### Unresolved Issues Scheduled for Later Phases
- **Phase 2 — Atomic DB Transactions, Write Locks & Recovery (`B6.1`–`B6.4`, `B5.8` setup inputs):**
  - Wrap mutation + `refreshMatchSummary` pairs in `db.transaction('rw', [db.matches, db.deliveries], ...)` in `LiveScoringView.tsx`, `MatchSetupView.tsx`, and `seed.ts`.
  - Add `catch` handling and integer `Math.floor` clamping in `MatchSetupView.tsx`.
  - Persist `activeView`/`activeMatchId` across reloads with async `useLiveQuery` hydration guard (`App.tsx`).
  - Add double-tap write lock, transactional `sequence` derivation, and `try/catch` error feedback (`LiveScoringView.tsx`).
  - Attach `db.on('versionchange')` and `db.on('blocked')` handlers (`src/db/database.ts`).
- **Phase 3 — Backup Validation & Conflict-Safe Merge (`B2.1`–`B2.4`, `B3.1`–`B3.3`, `I3.1`):**
  - Validate `schemaVersion` (reject missing/future/non-integer; migrate v1 → v2), validate `exportedAt` and all entity fields/enums/ranges, enforce file size cap and mode-aware `matchId` referential checks, recompute summaries after restore.
  - Add conflict policy (`'skip' | 'newest' | 'overwrite'`), atomic per-match delivery stream handling, restore preview conflict counts, `restoreMode` reset to `'merge'`, and stronger `seed.ts` empty check.
- **Phase 4 — Free-Hit UI, Undo & Delivery Reconstruction (`B1.1`, `B4.1`–`B4.6`, `B5.3` UI, `B5.6`, `B5.8`, `B5.9`, `I1.2`):**
  - Enforce `FREE_HIT_ALLOWED_DISMISSALS` in `LiveScoringView.tsx` wicket sheet.
  - Normalize/clamp edit modal inputs and block 0-run byes/leg-byes.
  - Persist `swapStrikeBefore: true` on manual swaps and add `reconstructFollowingDeliveries` on mid-innings edit/delete.
  - Reset transient crease state after edit/delete, add `Reopen Innings` for declared innings and revert for empty 2nd innings, expose prior-over edit access on mobile (and beyond 12 deliveries).
  - Support running byes on `run-out` off `no-ball` (`B5.3` UI), `"Last ov:"` label (`B5.6`), `useEffect` for innings-break defaults + `wicketRuns` clamp (`B5.8`), bowler cap/consecutive-over controls (`B5.9`), and `obstructing-field` / `stumped` extras (`I1.2`).
- **Phase 5 — Career Statistics & Query Scaling (`B5.5`, `B6.5`):**
  - Exclude abandoned / 0-ball matches from career `matches`, pass `target` for innings 2, handle unbeaten batting averages (`dismissals === 0`), accumulate `equivalentOvers` per match for mixed `ballsPerOver` economy, and fix 0-legal-ball economy sorting in `HistoryStatsView.tsx`.
  - Optionally scope live-scoring `deliveries` queries to active `matchId`.
- **Phase 6 — PWA Update Safety, Offline Fonts & Safe Area (`B7.1`–`B7.4`, `I6.1`, `I7.1`, `I7.2`):**
  - Gate `devOptions.enabled`, switch `registerType: 'autoUpdate'` → `'prompt'` with non-blocking update banner, raise `gstatic-fonts-cache` `maxEntries` to `60` + `StaleWhileRevalidate` for `google-fonts-cache`, subscribe to `display-mode: standalone` changes, apply `.pt-safe` on `LayoutShell.tsx` `<header>` (moving `h-12 md:h-14` to inner flex `div`), and optional `storage.persist()` / `orientation: 'any'` / `navigateFallbackDenylist`.

---

## 8. Confirmation of Scope Compliance

**Confirmed:** No Phase 2 work was started. No database transactions, route-persistence changes, UI edits, backup validation changes, or PWA configuration changes were made. Only `src/types/cricket.ts`, `src/engine/scoring.ts`, and `tests/scoring.test.ts` were modified during Phase 1 implementation, plus this report file (`docs/audit/phase-1-implementation-report.md`).
