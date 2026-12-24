# Common Player CP-3A — Final Post-Hardening Audit (Read-Only)

**Audit Timestamp:** `2026-12-23T21:14-08:00` (local workspace)  
**Scope:** Strictly read-only post-hardening verification of CP-3A  
**References Checked:**
- `docs/audit/common-player-cp3a-targeted-correctness-audit.md`
- `docs/audit/common-player-cp3a-hardening-implementation-report.md`
- Actual workspace source and tests (`src/engine/scoring.ts`, `src/db/database.ts`, `tests/common-player-cp3.test.ts`, `src/App.tsx`)

**Overall Verdict:** **CP-3A IS SAFE TO ACCEPT** *(subject to owner sign-off on the acknowledged limitations documented in Section 4 — no new `BLOCKER` or `HIGH` defects found).*

---

## 1. Six-Finding Verification Summary

| Finding | Verdict | Key Source References | Summary |
| --- | :---: | --- | --- |
| **H1** — Innings 2 reconstruction prior-innings context & `canAutoApply` | **PASS** | `src/engine/scoring.ts:2271, :2520–2548, :3035–3071` | Prior-innings deliveries derived before filtering; passed to both internal `computeInnings` calls; Innings 1 always empty; zero omission or double-counting; `canAutoApply` false whenever `computed.hasBlockingValidationErrors` is true; `ReconstructionResult.computed` widened to `ComputedInningsResult`. |
| **H2** — Final legal ball clears unfinished-over bowler state | **PASS** | `src/engine/scoring.ts:1224–1234` | `forcedReplacementCommitted \|\| isOverEndingOnThisBall` returns `null` immediately without fallthrough to `enteringBowlerId`; genuine `simultaneous-bat-and-bowl` remains blocked. Verified including `bpo = 1` legal wide (`EDGE6`). |
| **H3** — Both career-stat innings receive `{ match }` | **PASS** | `src/engine/scoring.ts:2070–2096` | Both Innings 1 (`:2080`) and Innings 2 (`:2094`) `computeInnings` calls forward `{ match }`, honoring `maxWicketsAtStart` and explicit CP attribution/eligibility validation without altering positional arguments. |
| **M3** — Invalid `membershipHistory` fails closed without throwing | **PASS** | `src/engine/scoring.ts:108–178, :927–936, :1113–1114, :1801–1802` | `validateMembershipHistoryShape` runs before the delivery loop and guards **both** CP-1 replay call sites (`getMembershipStateAtDeliveryCount` and `getEligibleRosterForSideAtDeliveryCount`). Non-array values (including `null`, string, number, plain object, `false`), sparse arrays, non-object entries, blank/whitespace `id`/`playerId`, invalid `action`, and invalid `effectiveAfterDeliveryCount`/`sideId` all fail closed with structured `'membership-history-error'` issues and zero throws. |
| **M1** — `refreshMatchSummary` blocks partial/full persistence on error | **PASS** | `src/db/database.ts:163–265` (guard at `:221–225`) | Checks `inn1.hasBlockingValidationErrors \|\| inn2?.hasBlockingValidationErrors` before touching `status`, `result`, `inningsMeta.target`, `summary`, `updatedAt`, or calling `db.matches.put`; returns unmodified stored `match` without throwing. *(Caveat noted in Section 4: silent unmodified return & stubbed unit test does not emulate real Dexie transaction rollback.)* |
| **M2** — Provisional totals preserve blocking errors; callers don't treat as validated | **PASS** *(with acknowledged career-stat caveat)* | `src/engine/scoring.ts:1929–1932, :2098–2175, :3062–3064`; `src/db/database.ts:223` | `computeInnings` retains provisional diagnostic totals alongside `validationIssues` and `hasBlockingValidationErrors: true`. Both `refreshMatchSummary` and `reconstructInningsDeliveries` block persistence/auto-apply on blocking errors. **Caveat:** `computeAllPlayerCareerStats` (`src/App.tsx:186`) does not inspect `hasBlockingValidationErrors` yet (acknowledged limitation). |

---

## 2. Independent Verification Details

### A. File Hashes & Scope Integrity (No Accidental Changes)
Computed directly from the workspace (Git blob SHA-1):

- **Modified by CP-3A hardening (exact 3 authorized files):**
  - `src/engine/scoring.ts`: `9348255cad2d3cf494257c2aa561b64a5db277b5` (112,094 bytes)
  - `src/db/database.ts`: `a8373119135462bc08b5957a036cafc98da03c49` (11,524 bytes)
  - `tests/common-player-cp3.test.ts`: `6f3d999c659f70c7c4913ef1d4ee90dc6998974c` (68,593 bytes)
- **Hardening report present:**
  - `docs/audit/common-player-cp3a-hardening-implementation-report.md`: `819bae51bbb66ac5128e4ee4a98213f4372a152c` (16,468 bytes)
- **Verified untouched (exact identical blob SHA-1 vs pre-hardening audit):**
  - `src/engine/commonPlayer.ts`: `540dced7183f69d6c98535dcdc968d7622c7430f` *(CP-1 untouched)*
  - `src/types/cricket.ts`: `51b28cdd45f2e3b2c469cc7e1aff10dd6afe3617` *(CP-1 types untouched)*
  - `src/utils/backup.ts`: `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` *(CP-2 backup schema v4 untouched)*
  - `tests/common-player-cp1.test.ts`: `e568ed97a0a626262358640315a290be6cd2ac39`
  - `tests/backup.test.ts`: `313516f6e7e50561896c421e6aca028974a789ae`
  - `tests/phase6.test.ts`: `0df59952454c3859523de8c738ee508d743deb46` *(Phase 6 untouched)*
  - `src/components/LiveScoringView.tsx`: `904a9eb6e4a5ec848df3c494893182c92d402aa0` *(UI untouched)*
  - `src/components/ScorecardView.tsx`: `385297c952cb727eb43a8e405ff518092703cdbc` *(UI untouched)*
  - `src/components/EditDeliveryModal.tsx`: `7d41a72ee8a0f9761817d25f7886c16f8dd53d47` *(UI untouched)*
  - `docs/audit/common-player-cp3a-implementation-report.md`: `d094d42631f48f96c72d8473a5d2c1cd41cf2535`
  - `docs/audit/common-player-cp3a-targeted-correctness-audit.md`: `0c49570d6ca63158b771b97db1417b8c70adba5c`
  - Dexie schema remains **v2** (`src/db/database.ts:94`).

*(Note: workspace has no `.git` directory, so remote GitHub `main` SHA could not be queried from shell; parity was checked against the exact blob SHAs recorded in the prior audits.)*

### B. Regression Test Quality Check (Tests #26–#36 & Legacy Tests #1–#25)
- **Original 221 tests:** Tests #1–#25 in `tests/common-player-cp3.test.ts` (lines `125–1125`) retain their original titles and structure; all other test files (`tests/common-player-cp1.test.ts`, `tests/backup.test.ts`, `tests/phase6.test.ts`, etc.) are byte-for-byte unchanged. Reported hardening run: 14 files, 66 suites, 232/232 pass.
- **Assessment of the 11 new tests (`tests/common-player-cp3.test.ts:1127–1700`):**
  - **#26–#29 (H1):** Exercise the real `reconstructInningsDeliveries` behavior across unfiltered `oldRawEvents`, explicit `priorDeliveries`, explicit `allMatchDeliveries`, quota carryover, Innings 1 isolation, and `canAutoApply: false` with empty `issues`. **Substantive runtime tests.**
  - **#30–#32 (H2):** Exercise real `computeInnings` on final legal ball, sole-remaining-batter final ball, mid-over wicket, ball-1 wide run-out, and retired-hurt after ball-1 no-ball. **Substantive runtime tests.**
  - **#33 (H3):** Mixes runtime verification (comparing `computeInnings` with vs without `{ match }` for `maxWicketsAtStart: 1`, confirming CP eligibility validation with `{ match }`, and calling `computeAllPlayerCareerStats`) with a source-text check asserting 2x `{ match }` inside `computeAllPlayerCareerStats`. Appropriate given `PlayerCareerStats` does not expose `isComplete` or `validationIssues`.
  - **#34 (M3):** Exercises real `computeInnings` on `undefined`, `[]`, string, `null` (including zero deliveries), `[null]`, blank `id` + invalid `action`, and negative `effectiveAfterDeliveryCount`. **Substantive runtime tests.**
  - **#35 (M2):** Exercises real `computeInnings` on partial explicit side attribution confirming provisional `totalRuns`/`legalBalls` remain available alongside `hasBlockingValidationErrors: true`. **Substantive runtime test.**
  - **#36 (M1):** Exercises the real `refreshMatchSummary` function with temporary `db.matches.get`/`put` and `db.deliveries.where` stubs verifying valid refresh, Innings 1 block, Innings 2 block (no partial Innings 1 write), and subsequent valid recovery. **Substantive runtime guard test** *(does not simulate a real IndexedDB/Dexie transaction rollback, which is an expected Node limitation without `fake-indexeddb`).*

### C. Legacy Positional API Compatibility
- `computeInnings`, `computeMatchResult`, `computeAllPlayerCareerStats`, `captureBaselineSnapshots`, `reconstructInningsDeliveries`, and `refreshMatchSummary` all retain their original positional parameters and return shapes; new fields (`priorDeliveries`, `allMatchDeliveries`, `match`, `validationIssues`, `hasBlockingValidationErrors`) remain strictly optional.

### D. Additional Adversarial In-Memory Probes (`npx tsx -e`)
No files were created or modified for these probes:

```text
EDGE1_EXPLICIT_EMPTY_PRIOR:  {"hasBlocking":true,"canAutoApply":false,"codes":["batter-not-eligible-on-side"]}
  -> Explicit priorDeliveries: [] overrides fallback via `??` and fails closed cleanly.

EDGE2_EDIT_INN2_UNFILTERED:  {"eventsLen":1,"runs":4,"canAutoApply":true}
  -> Editing Innings 2 with unfiltered allBalls does NOT leak Innings 1 events or double-count.

EDGE3_PRIOR_BAD_SIDE:        {"hasBlocking":true,"canAutoApply":false,"codes":["partial-explicit-sides"]}
  -> Bad Innings 1 attribution passed via priorDeliveries surfaces and blocks canAutoApply.

EDGE4_* (12 malformed membershipHistory shapes):
  sparse-array, number (42), plain-object ({a:1}), boolean (false), [new Date()], [{}],
  whitespace-id, string-count ('0'), nan-count (NaN), float-count (1.5),
  non-string-sideId (123), null-sideId (null)
  -> ALL 12 returned hasBlocking: true with 'membership-history-error' and ZERO throws.

EDGE5_MIXED_BAD_ENTRIES:     {"hasBlocking":true,"msgs":["...missing a valid non-empty string id.","Membership action \"add-side\" requires a sideId."]}
  -> Shape validation and CP-1 validation both surface without masking each other.

EDGE6_BPO1_LEGAL_WIDE:       {"hasBlocking":true,"codes":["simultaneous-bat-and-bowl"]}
  -> On bpo=1 with reballWides=false, final legal wide clears unfinished-over state cleanly.

EDGE7_LEGACY_NULL_ENTRY_ARRAY: {}
  -> Minor non-blocking note: on legacy mode ('none'), membershipHistory: [null] does not throw
     and emits no issue because validateMembershipHistoryShape only validates array elements when cpEnabled.

EDGE8_M2_MULTI:              {"totalRuns":6,"legalBalls":2,"hasBlocking":true,"codes":["partial-explicit-sides"]}
  -> Provisional totals remain visible alongside blocking error across multi-ball innings.
```

---

## 3. Caller Check & Acknowledged Limitations Confirmed

Grep across `src/` confirms **exact** consumers of `hasBlockingValidationErrors` / `validationIssues` / `computeAllPlayerCareerStats`:
- `src/db/database.ts:223` (`refreshMatchSummary`) — consumes `hasBlockingValidationErrors` and aborts persistence.
- `src/engine/scoring.ts:3064` (`reconstructInningsDeliveries`) — consumes `computed.hasBlockingValidationErrors` and blocks `canAutoApply`.
- `src/App.tsx:186` — sole production caller of `computeAllPlayerCareerStats`.

### Confirmed Acknowledged Limitations (Not Regressions)
1. **UI callers omit `{ match }`:** `LiveScoringView.tsx`, `ScorecardView.tsx`, and `EditDeliveryModal.tsx` remain untouched and do not pass `{ match }` or display `validationIssues`.
2. **Career stats cannot expose validation issues:** `computeAllPlayerCareerStats` passes `{ match }` to both `computeInnings` calls, but `PlayerCareerStats` has no error/warning surface and still aggregates provisional stats if a stored match has blocking validation errors.
3. **Malformed in-memory `commonPlayerMode` / `commonPlayerIds`:** Still not validated inside `computeInnings` (rejected by CP-2 backup validation on import).
4. **Silent skip in `refreshMatchSummary`:** Because the API stays `Promise<Match | undefined>`, callers cannot distinguish a skipped refresh due to blocking errors from a normal unchanged match return.
5. **CP-4 write-path validation outstanding:** Calculation-time guards in `refreshMatchSummary` and `computeInnings` do not replace authoritative atomic Dexie write-path validation in CP-4.
6. **Legacy array-entry check (`EDGE7`):** In legacy `'none'` mode, non-array `membershipHistory` fails closed, while an array containing `[null]` is ignored without crashing (safe because replay never runs in legacy mode).
7. **Minimal proposed follow-up (do NOT implement in CP-3A):** In CP-3B/CP-4, define an owner-approved contract for `computeAllPlayerCareerStats` when a match has `hasBlockingValidationErrors === true` (e.g., exclude the invalid innings/match from totals and return an excluded-match diagnostics list).

---

## 4. Acceptance Recommendation

- **Is CP-3A safe to accept?** **YES** — all 6 targeted audit findings (H1, H2, H3, M3, M1, M2) are resolved cleanly within authorized scope, no new `BLOCKER` or `HIGH` defects were found, legacy compatibility and unrelated files (CP-1, CP-2, backup v4, Dexie v2, UI, Phase 6) remain untouched, and all 11 new tests substantively verify the original defects.
- Final CP-3A acceptance and authorization to begin CP-3B remain owner decisions.

---

## 5. Read-Only Confirmation

- No source files, test files, configuration files, or existing documentation files were modified, deleted, reformatted, or rewritten.
- No Git commits, pushes, branches, resets, checkouts, deployments, database operations, or schema migrations were performed.
- CP-3B was **not** started.
- The **only** file created by this audit is `docs/audit/common-player-cp3a-final-post-hardening-audit.md`.
