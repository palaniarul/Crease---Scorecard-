# Common Player CP-3A — Surgical Correctness Hardening Implementation Report

**Timestamp:** `2026-12-23T21:08-08:00` (local workspace)  
**Stage:** CP-3A Surgical Correctness Hardening (Complete — Uncommitted / Unpushed; Pending Owner Review)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Audit Reference:** `docs/audit/common-player-cp3a-targeted-correctness-audit.md`  
**Report Path:** `docs/audit/common-player-cp3a-hardening-implementation-report.md`

> **Governance note:** This report documents the completed surgical hardening implementation and verification results only. Whether CP-3A is accepted and whether CP-3B may begin remain strictly owner decisions.

---

## 1. Starting GitHub SHA & Workspace Parity

- **Expected implementation commit from audit:** `ae7c7fd37b2d2b3d63d7ca1bb63208f7ca429658`
- **Local `.git` metadata:** **Not present** (`fs.existsSync('.git') === false`). Remote GitHub `main`/`HEAD` could **not** be independently queried from the workspace shell during this turn; local parity is verified directly against the exact file hashes recorded in `docs/audit/common-player-cp3a-targeted-correctness-audit.md`.
- **Pre-edit local blob parity (verified exact match to audited state):**
  - `src/engine/scoring.ts`: `f136fbe9fed9f656686acfd18659ff5f2edbcd6e` (107,174 bytes)
  - `src/db/database.ts`: `8b5b14d24cd150dd8bf3567a1c5e066a4ebed773` (11,262 bytes)
  - `tests/common-player-cp3.test.ts`: `87c957fec3208fbf21fed78014cc377d019ed434` (40,879 bytes)
  - `src/engine/commonPlayer.ts`: `540dced7183f69d6c98535dcdc968d7622c7430f` (40,689 bytes)
  - `src/types/cricket.ts`: `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` (14,236 bytes)
  - `src/utils/backup.ts`: `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` (63,642 bytes)
  - `docs/audit/common-player-cp3a-implementation-report.md`: `d094d42631f48f96c72d8473a5d2c1cd41cf2535` (12,696 bytes)
  - `docs/audit/common-player-cp3a-targeted-correctness-audit.md`: `0c49570d6ca63158b771b97db1417b8c70adba5c` (28,419 bytes)
- **Documents read before editing:** `docs/audit/common-player-cp1-final-technical-specification.md`, `docs/audit/common-player-cp3a-implementation-report.md`, `docs/audit/common-player-cp3a-targeted-correctness-audit.md`, `src/db/database.ts`, `src/engine/commonPlayer.ts` (replay/membership validation), and `src/engine/scoring.ts` / `tests/common-player-cp3.test.ts` (inspected earlier in session).

---

## 2. Exact Files Modified, Created & Untouched

### Modified (3 authorized files)
| File | Pre-Edit Bytes | Post-Edit Bytes | Post-Edit Git Blob SHA-1 | SHA-256 (prefix) |
| --- | ---: | ---: | --- | --- |
| `src/engine/scoring.ts` | 107,174 | 112,094 | `9348255cad2d3cf494257c2aa561b64a5db277b5` | `fbe5bc76b2553fc6...` |
| `src/db/database.ts` | 11,262 | 11,524 | `a8373119135462bc08b5957a036cafc98da03c49` | `d782a698d1a8339c...` |
| `tests/common-player-cp3.test.ts` | 40,879 | 68,593 | `6f3d999c659f70c7c4913ef1d4ee90dc6998974c` | `6b067848e5dba3cb...` |

### Created (1 authorized file)
- `docs/audit/common-player-cp3a-hardening-implementation-report.md`

### Verified Untouched (exact identical Git blob SHA-1)
- `src/engine/commonPlayer.ts`: `540dced7183f69d6c98535dcdc968d7622c7430f`
- `src/types/cricket.ts`: `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617`
- `src/utils/backup.ts`: `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4`
- `tests/common-player-cp1.test.ts`: `e568ed97a0a626262358640315a290be6cd2ac39`
- `tests/backup.test.ts`: `313516f6e7e50561896c421e6aca028974a789ae`
- `tests/phase6.test.ts`: `0df59952454c3859523de8c738ee508d743deb46`
- `docs/audit/common-player-cp3a-implementation-report.md`: `d094d42631f48f96c72d8473a5d2c1cd41cf2535` *(preserved untouched; no rewrite of historical trail)*
- `docs/audit/common-player-cp3a-targeted-correctness-audit.md`: `0c49570d6ca63158b771b97db1417b8c70adba5c`
- All UI components, `package.json`, `vite.config.ts`, Dexie schema (remains **v2**), and backup schema (remains **v4**).

---

## 3. Exact Modifications & Rationale by Finding

### H1 — Prior-innings context & unsafe `canAutoApply` in `reconstructInningsDeliveries` (`src/engine/scoring.ts`)
- **Changes:**
  - Extended `ReconstructInningsOptions` with optional `priorDeliveries?: readonly DeliveryEvent[]` and `allMatchDeliveries?: readonly DeliveryEvent[]`.
  - Typed `ReconstructionResult.computed` as `ComputedInningsResult` (backward-compatible extension of `ComputedInnings` adding optional `validationIssues` and `hasBlockingValidationErrors`).
  - Inside `reconstructInningsDeliveries`, derived `priorInningsDeliveries` **before** filtering `oldSorted` and `candidateSorted` to `meta.inningsNumber`:
    - For Innings 1 (`meta.inningsNumber <= 1`): strictly `[]` (and `priorDeliveries` omitted from options).
    - For Innings 2 (`meta.inningsNumber > 1`): delegates to existing `collectPriorInningsDeliveries(meta.inningsNumber, oldRawEvents, options)`, which respects `options.priorDeliveries ?? options.allMatchDeliveries ?? oldRawEvents`, filters strictly `ev.inningsNumber < meta.inningsNumber`, deduplicates by `id`, and sorts deterministically by `(sequence, timestamp)`.
  - Passed `reconComputeOptions` (containing `match` and, for Innings 2, `priorDeliveries: priorInningsDeliveries`) to **both** internal `computeInnings` calls (`oldComputed` and `computed`).
  - Updated `canAutoApply` at the single return path of `reconstructInningsDeliveries`:
    ```ts
    const canAutoApply =
      !issues.some((i) => i.severity === 'error' || i.severity === 'confirm') &&
      !computed.hasBlockingValidationErrors;
    ```
- **Rationale:** Preserves cross-innings bowled-delivery count (wides/no-balls counted; non-delivery retirement/timed-out events excluded), preserves same-count append order, carries prior-innings per-side bowling quota usage into Innings 2, prevents double-counting current-innings events, and guarantees `canAutoApply` is `false` whenever `computed.hasBlockingValidationErrors` is `true` even if `issues` is empty. All existing positional arguments and callers are preserved.

### H2 — Final legal ball unfinished-over fallthrough (`src/engine/scoring.ts`)
- **Changes:** Reordered the `currentUnfinishedOverBowlerId` ternary in `computeInnings` so `forcedReplacementCommitted || isOverEndingOnThisBall` returns `null` immediately instead of falling through to `!wasAwaitingNewBowler && currentOverInProgress && enteringBowlerId`.
- **Rationale:** Eliminates false `bowler-committed-to-unfinished-over` and `sole-remaining-batter-requires-bowler-replacement` errors on the exact legal ball completing an over, while preserving genuine `simultaneous-bat-and-bowl` errors, ball-1 wides/no-balls, ball-1 wickets, ordinary mid-over wickets, completed overs, explicit forced replacements, sole-remaining-batter exceptions before the final legal ball, and retirement-only events.

### H3 — Career statistics missing `Match` context (`src/engine/scoring.ts`)
- **Changes:** Passed `{ match }` as the optional 8th argument to both `computeInnings` calls inside `computeAllPlayerCareerStats` (Innings 1 and Innings 2).
- **Rationale:** Ensures `resolveFrozenMaxWickets`, explicit delivery-side attribution validation, and CP eligibility/quota validation run on both career-stat innings computations while preserving all positional arguments and without implementing CP-3B team-wise career statistics.

### M3 — Malformed `membershipHistory` runtime shape guard (`src/engine/scoring.ts`)
- **Changes:**
  - Added internal helper `validateMembershipHistoryShape(rawHistory)` checking `VALID_MEMBERSHIP_ACTIONS` without modifying `src/engine/commonPlayer.ts`.
  - Runs once before the delivery loop when `match && (cpEnabled || (match.membershipHistory !== undefined && !Array.isArray(match.membershipHistory)))`, so corrupt non-array history fails closed even with zero deliveries or non-explicit mode.
  - `undefined` (absent) and valid arrays replay normally; non-array values (including strings and `null`, which CP-1's `if (!history)` would otherwise treat as empty!) and arrays containing non-object entries emit structured blocking `'membership-history-error'` issues and skip CP-1 replay at **both** call sites inside `computeInnings`: `getMembershipStateAtDeliveryCount` and `getEligibleRosterForSideAtDeliveryCount` (the second site was caught directly by test #34 during verification!).
  - Object entries with missing/blank `id`, missing/blank `playerId`, or unknown `action` emit structured blocking `'membership-history-error'` issues while still letting CP-1 replay and preserve existing `invalid-effective-delivery-count` and other CP-1 checks.
- **Rationale:** Prevents unhandled `TypeError`s and prevents silently converting corrupt non-array data into a valid empty history.

### M1 & M2 — Safe handling of blocking errors (`src/db/database.ts`, `src/engine/scoring.ts`)
- **M2 (`computeInnings`):** Continues calculating provisional diagnostic totals while preserving structured blocking `validationIssues` and `hasBlockingValidationErrors: true` without clearing or downgrading issues.
- **M1 (`refreshMatchSummary` in `src/db/database.ts`):** After computing both `inn1` and `inn2` (when `inningsMeta[2]` exists), checks:
  ```ts
  if (inn1.hasBlockingValidationErrors || inn2?.hasBlockingValidationErrors) {
    return match;
  }
  ```
  Returns the unmodified stored `match` without throwing, without calling `db.matches.put`, and without writing a partially refreshed `summary`, `status`, `result`, or `inningsMeta.target`. Existing API signature, transaction behavior, and Dexie v2 schema are unchanged.
- **Important scope note:** This calculation-time protection does **not** replace the authoritative transaction-level write-path validation deferred to CP-4.

---

## 4. Regression Tests Added (`tests/common-player-cp3.test.ts`)

11 new regression tests (#26–#36 across 5 new suites):
- **H1 (tests #26–#29):**
  - `#26`: Innings 2 reconstruction recognizes a player added after Innings 1 (accounting for wide counted + retired-hurt excluded) via unfiltered `oldRawEvents`, explicit `priorDeliveries`, and explicit `allMatchDeliveries`, without double-counting current-innings events.
  - `#27`: Prior-innings bowling quota usage carries into Innings 2 (blocks `canAutoApply` when exceeded on same side; stays independent and auto-applicable on opposite side).
  - `#28`: Innings 1 reconstruction keeps prior-innings context empty even when extra deliveries are passed.
  - `#29`: `canAutoApply` is `false` whenever `computed.hasBlockingValidationErrors` is `true`, even when `recon.issues` is empty.
- **H2 (tests #30–#32):**
  - `#30`: Final legal ball wicket with `pendingIncomingBatterId === bowlerId` preserves `simultaneous-bat-and-bowl` and does **not** emit false `bowler-committed-to-unfinished-over`.
  - `#31`: Final legal ball with sole remaining eligible batter does **not** emit false `sole-remaining-batter-requires-bowler-replacement`.
  - `#32`: Mid-over wicket, ball-1 wide run-out, and retired-hurt after ball-1 no-ball still recognize the unfinished-over bowler.
- **H3 (test #33):**
  - `#33`: Confirms both `computeInnings` calls inside `computeAllPlayerCareerStats` pass `{ match }`, verifies `maxWicketsAtStart` changes `isComplete`/`completionReason` with vs without `{ match }`, confirms explicit CP eligibility validation is not bypassed with `{ match }`, and verifies `computeAllPlayerCareerStats` outputs expected stats without silently dropping trailing deliveries.
- **M3 (test #34):**
  - `#34`: Covers `undefined`, empty array `[]`, non-array string, `null` (including zero-delivery match), `[null]` malformed array entry, object entry with blank `id` and invalid `action`, and negative `effectiveAfterDeliveryCount`.
- **M1 & M2 (tests #35–#36):**
  - `#35`: Verifies `computeInnings` preserves provisional diagnostic totals (`totalRuns: 4`, `legalBalls: 1`) alongside blocking `partial-explicit-sides` error (`M2`).
  - `#36`: Runtime test of the real exported `refreshMatchSummary` using temporarily stubbed `db.matches.get`/`put` and `db.deliveries.where` (restored in `finally`), verifying: (1) valid refresh persists summary/status, (2) Innings 1 blocking error leaves stored match unchanged (`putCount` unchanged), (3) Innings 2 blocking error leaves stored match unchanged (no partial Innings 1 update), and (4) later valid refresh updates summary/status/result cleanly.

---

## 5. Complete Verification Results

### TypeScript
- `npx tsc --noEmit`: **PASS** (exit code `0`)

### Full Test Suite
- `npx tsx --test --test-reporter=spec tests/*.test.ts`: **PASS** (exit code `0`)
  - **Test files:** 14
  - **Suites:** 66 *(61 prior + 5 new CP-3A hardening suites)*
  - **Tests:** 232 *(221 prior + 11 new CP-3A hardening tests)*
  - **Pass:** 232 | **Fail:** 0 | **Cancelled:** 0 | **Skipped:** 0 | **Todo:** 0
  - **Duration:** `7,151.09ms`
  - All 221 pre-existing tests preserved and passing without modification.

### Catches Resolved During Verification
1. Initial closing-brace imbalance in `computeInnings` after nesting `membershipShape.canReplaySafely` — fixed cleanly.
2. `ReconstructionResult.computed` was typed as `ComputedInnings` instead of `ComputedInningsResult`, causing TS2339 on callers reading `recon.computed.hasBlockingValidationErrors` / `validationIssues` — widened backward-compatibly to `ComputedInningsResult`.
3. Test #34 caught an **unguarded second call site** (`getEligibleRosterForSideAtDeliveryCount` at `src/engine/scoring.ts:1802`) that still threw `TypeError: events.map is not a function` on non-array `membershipHistory` — guarded with `membershipShape.canReplaySafely`.
4. Test #33 initially assumed `computeInnings` drops trailing deliveries after `maxWicketsAtStart` (it intentionally retains them in stats while marking `isComplete: true`, `completionReason: 'all-out'`) — aligned assertions to actual engine contract without weakening validation checks.

### Isolated Production Build
- `npx vite build --outDir /tmp/crease-cp3a-hardening-verify --emptyOutDir && rm -rf /tmp/crease-cp3a-hardening-verify`: **PASS** (exit code `0`, temp directory removed)
  - `vite v8.4.4`, `1694 modules transformed`, built in `1.26s`
  - `PWA v2.0.0`, `mode: generateSW`, **15 precache entries (`979.22 KiB`)**
  - **Pre-existing non-blocking warnings:**
    1. `__dirname` at `vite.config.ts:101:40` (native `configLoader` deprecation notice).
    2. Chunk size warning: `index-CrR9AkOe.js` (`927.51 kB`, > 500 kB after minification).

---

## 6. Unresolved Risks & Remaining Edge Cases (Out of Scope for This Pass)

1. **No remote Git access in workspace:** `.git` is absent, so live GitHub `main` SHA parity could not be re-queried from shell; parity relied on audited Git blob SHA-1s.
2. **Audit M4 (UI callers omitting `{ match }`):** `LiveScoringView.tsx`, `ScorecardView.tsx`, and `EditDeliveryModal.tsx` remain untouched as required; they still do not pass `{ match }` or surface `validationIssues`. Deferred to CP-3B/CP-4/CP-5.
3. **Career stats error surfacing:** `computeAllPlayerCareerStats` now passes `{ match }` to both `computeInnings` calls, but `PlayerCareerStats` has no field to expose `validationIssues` or skip invalid matches/trailing post-all-out deliveries.
4. **Audit L1–L5 (low-severity items not expanded here):** CP-1 membership issue codes are still mapped to generic `'membership-history-error'`; invalid `commonPlayerMode` strings or duplicate/non-array `commonPlayerIds` in unvalidated in-memory `Match` objects are not flagged by `computeInnings` (rejected by CP-2 backup validation on import); `legacyBowlerLegalBallsBySide` tracks current innings only.
5. **CP-4 write-path validation still required:** Calculation-time protection in `refreshMatchSummary` and `computeInnings` does **not** replace authoritative atomic Dexie write-path validation in CP-4.

---

## 7. Explicit Restrictions Confirmation

- **No Git commits, pushes, branches, resets, or checkouts were performed.**
- **No deployment was performed.**
- **No live database or user data changes were performed.**
- **No Dexie schema migration** (remains **v2**).
- **No backup schema change** (remains **v4**; `src/utils/backup.ts` untouched).
- **No dependency or package script changes.**
- **CP-3B has NOT been started.**
- Stopped after implementation, verification, and report creation. Acceptance of CP-3A and authorization of CP-3B remain with the owner.
