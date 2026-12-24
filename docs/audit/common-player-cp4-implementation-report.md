# Common Player — CP-4 Transactional Runtime Integration Implementation Report

**Status:** Implemented and locally verified — **pending owner review** (not declared accepted or closed)  
**Date:** 2026-12-23  
**Verified Starting Baseline (`main`):** `a3e3299a6863a926c1cda0cd3f8dddbf13dc546c` (101/101 remote blobs matched byte-for-byte before editing)  
**Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Database / Backup Versions:** Dexie v2 and Backup Schema v4 **unchanged** (no migrations)

---

## 1. Authorized Files Changed (Exact Blob SHA-1 Hashes)

| File | Action | Blob SHA-1 | Size (bytes) |
| --- | --- | --- | --- |
| `src/db/database.ts` | Modified | `cd53175cc799795389ebd560d3372b7472d7ceee` | 45,969 |
| `src/utils/scoringUi.ts` | Modified | `8ea6e1fc98131e050fbd660491cb88fbbd330e3d` | 30,288 |
| `src/components/LiveScoringView.tsx` | Modified | `86eee2106376e05f89ce9e57018662a4f9683e1c` | 107,044 |
| `src/components/EditDeliveryModal.tsx` | Modified | `b2b334713d8359cc5e1cf1a89752790d8ed7c042` | 37,203 |
| `src/components/MatchSetupView.tsx` | Modified | `7ab0e45f822c309d4ffe7e60292a8a8e2ed98418` | 36,987 |
| `src/components/ScorecardView.tsx` | Modified | `a1da4f26b306c1a3ace510dcd7d60c0f4eb03f6d` | 25,692 |
| `package.json` | Modified (`devDependencies` only: `fake-indexeddb@^6.2.9`) | `b553006445e6d07bb9f2f442b895ea566aac17e6` | 1,031 |
| `tests/common-player-cp4.test.ts` | Created (rewritten on real Dexie + `fake-indexeddb/auto`) | `0363daa28cecac7c0934c44d8cc9d90166f59ffa` | 33,301 |
| `docs/audit/common-player-cp4-implementation-report.md` | Created | *(this report)* | — |

### Verified Unchanged Out-of-Scope Files
- `src/engine/commonPlayer.ts`: `540dced7183f69d6c98535dcdc968d7622c7430f` (40,689 bytes)
- `src/engine/scoring.ts`: `fa71dfa0cfa8bc774c4e67c798d62160ba6f8b20` (150,622 bytes)
- `src/types/cricket.ts`: `1996b8c7929731df0e3e0406b93c181f988367f8` (15,627 bytes)
- `src/utils/backup.ts`: `42e8301b0d1a0e8acb8182d5b15a4d8d29ea45e4` (63,642 bytes)
- `tests/common-player-cp1.test.ts`: `e568ed97a0a626262358640315a290be6cd2ac39` (54,399 bytes)
- `tests/common-player-cp3.test.ts`: `9ebd04852209a8483227a7ea7395b1d8e7cb6df0` (68,724 bytes)
- `tests/common-player-cp3b.test.ts`: `f67eedcbf5848ebd90a8b9a78e4111b5ad7ff9f0` (47,009 bytes)
- `tests/backup.test.ts`: `313516f6e7e50561896c421e6aca028974a789ae` (46,967 bytes)

---

## 2. Implementation Summary

### A. Atomic DB Transaction Helpers (`src/db/database.ts`)
- Left `CreaseDatabase` v2 and `refreshMatchSummary` completely untouched (preserving M1 safety and CP-3A static assertions).
- **`recordDeliveryAtomically`**: runs inside one `db.transaction('rw', [db.matches, db.deliveries], ...)`, reads latest `match` and all `deliveries`, recomputes authoritative innings state with `{ match: latest }`, rejects stale `expectedInningsNumber`, abandoned matches, disabled rules, blocking existing state, completed innings, and invalid/partial/empty explicit side attribution in both CP and legacy modes. In explicit CP mode, validates eligibility, roles, pending incoming batter, fielder, mid-over explicit selection, required `bowlerReplacementReason` on forced mid-over replacement, previous-over restriction, and per-side bowling quota via `validateCommonPlayerDeliveryEligibility`, then performs a pre-write `computeInnings` check before persisting (never relying on `refreshMatchSummary` to reject after saving). Explicitly persists `battingSideId`/`bowlingSideId` in CP mode (and `bowlerReplacementReason` only when applicable and valid), allocates sequence monotonically, sets `rulesLockedAt` on delivery #1, and refreshes summary atomically. Returns structured `{ status: 'saved' | 'abandoned' | 'rule-blocked' | 'validation-blocked', ... }`.
- **`applyMembershipChangeAtomically`**: runs inside the same `rw` boundary, rejects legacy/non-CP matches without writing unsolicited CP metadata, derives `effectiveAfterDeliveryCount` via `countBowledDeliveries` (wides/no-balls included; non-delivery retirement/timed-out events excluded), derives `currentUnfinishedOverBowlerId` strictly when `!inn.awaitingNewBowler && inn.currentOverBalls.length > 0` (and `activeBowlerId` as `null` when `awaitingNewBowler === true`), computes `replacementBowlerLegalBallsForSide` via `getBowlerLegalBallsForSide` (failing closed if missing/invalid when `maxOversPerBowler >= 0`), validates via `validateMembershipChangeAgainstActiveRoles` across sequential/atomic event pairs (e.g. `promote-common` + `add-side`), preserves independent `activeFielderId` protection, never mutates `match.commonPlayerIds` or rewrites prior `membershipHistory`, leaves completed deliveries and unfinished over state untouched, and rolls back completely on any validation or persistence error.
- **`startSecondInningsAtomically`**: recomputes authoritative Innings 1 totals with `{ match: latest }` inside the `rw` transaction, validates Innings 2 opener eligibility in explicit CP mode, and freezes `inningsMeta[2].maxWicketsAtStart` using `computeMaxWicketsFromConfig`.
- **`getMembershipEventsBeyondDeliveryCount`**: pure helper identifying append-only `membershipHistory` entries whose `effectiveAfterDeliveryCount` exceeds the current bowled delivery count after undo.

### B. Delivery Builder & Sanitizer (`src/utils/scoringUi.ts`)
- Extended `buildRecordedDeliveryEvent` with optional `battingSideId`, `bowlingSideId`, and `bowlerReplacementReason` (omitting blank/whitespace side IDs and invalid reason strings).
- Updated `stripDerivedDeliveryFields` so empty/whitespace `battingSideId`/`bowlingSideId` and invalid `bowlerReplacementReason` values are never persisted, leaving unrelated serialization unchanged.

### C. Callers & Match-Context Parity
- **`src/components/MatchSetupView.tsx`**: freezes `inningsMeta[1].maxWicketsAtStart` via `computeMaxWicketsFromConfig` at match creation without adding CP metadata to legacy matches.
- **`src/components/LiveScoringView.tsx`**: routes `recordDelivery` through `recordDeliveryAtomically` (surfacing blocking errors via `flashNotice` and keeping sheets open via `shouldCloseSheetAfterSave`), routes `handleStartSecondInnings` through `startSecondInningsAtomically`, passes `{ match }` / `{ match: latest }` and `priorDeliveries` (for Innings 2 reconstruction) to all `computeInnings` and `reconstructInningsDeliveries` calls, removes now-unused `isDismissalAllowedByRules` import, and displays a clear non-destructive notice when undo crosses a membership-event boundary (leaving `membershipHistory` intact).
- **`src/components/EditDeliveryModal.tsx`**: passes `match` and `priorDeliveries` (for Innings 2) to `reconstructInningsDeliveries` so live edit preview matches transactional save validation.
- **`src/components/ScorecardView.tsx`**: passes `{ match }` to both `computeInnings` calls for read-only parity.

---

## 3. Verification Results

### Actual Dexie / IndexedDB Transaction Verification Method
- Inspected Node.js runtime (`globalThis.indexedDB === undefined`) and installed packages (only `dexie`, `dexie-react-hooks`, and `idb` were present — no IndexedDB implementation existed).
- Added **`fake-indexeddb` (`^6.2.9`)** strictly under `devDependencies` in `package.json` (production `dependencies` untouched).
- `tests/common-player-cp4.test.ts` imports `'fake-indexeddb/auto'` first and executes `recordDeliveryAtomically`, `applyMembershipChangeAtomically`, and `startSecondInningsAtomically` directly against the real `CreaseDatabase` (Dexie v2) instance and genuine IndexedDB `IDBTransaction` objects — **zero mocked `db.transaction`, zero snapshot-rollback simulation**.
- Mid-transaction abort tests inject a single-shot rejection on the N-th `db.matches.put` **after** earlier writes (`db.deliveries.put` or `db.matches.put`) already succeeded inside the open `rw` transaction, letting Dexie abort the real `IDBTransaction` and verifying IndexedDB rolled back all prior writes:
  - Test #5 verifies real IDB abort rolls back already-written delivery (and `rulesLockedAt` when failing on `refreshMatchSummary`).
  - Test #11 verifies combined forced-replacement/membership batches (`promote-common` + `deactivate-side`) cannot leave one half committed either on validation failure **or** on real IDB abort after the first `db.matches.put`.
- Zero transaction defects were exposed in the CP-4 production implementation; no production source edits were needed.

| Check | Result |
| --- | --- |
| **Initial `tsc --noEmit` (prior run)** | Failed (4 `TS2353` errors: `priorInningsEvents` → `priorDeliveries`) — fixed cleanly |
| **CP-4 suite (`npx tsx --test tests/common-player-cp4.test.ts`)** | **PASS — 15/15 tests (4 suites, 0 failed)** on real Dexie v2 + `fake-indexeddb` |
| **Complete test suite (`npx tsx --test tests/*.test.ts`)** | **PASS — 271/271 tests (74 suites, 0 failed)** |
| **TypeScript check (`npm run lint` / `tsc --noEmit`)** | **PASS — 0 errors** |
| **Production Vite build (`compile_applet` / `vite build`)** | **PASS — succeeded** |

---

## 4. Remaining Limitations & Scope Boundaries

- **CP-5 deferred items:** Scorer-facing membership-management UI controls, dynamic timeline-filtered roster pickers, `bowlerReplacementReason` UI picker, and career-statistics diagnostic displays remain intentionally out of scope for CP-4.
- **`fake-indexeddb` vs. browser engines:** While `fake-indexeddb` implements the IndexedDB specification including genuine `IDBTransaction` commit/abort semantics, it runs in Node.js rather than Chromium/Safari/Firefox native IndexedDB (browser quota pressure and multi-tab `versionchange` remain outside Node unit tests).
- **No migration, deployment, commit, or push performed:** CP-4 remains pending owner acceptance; this workspace also has no `.git` metadata, `gh` CLI, or push credentials. Remote `main` remains at `a3e3299a6863a926c1cda0cd3f8dddbf13dc546c`.

---

## 5. GitHub Synchronization Instructions (Manual — After Owner Acceptance)

Do **not** commit or push until owner accepts CP-4. Once accepted, stage **only** these 9 files in the AI Studio GitHub panel for `https://github.com/palaniarul/Crease---Scorecard-` (`main`, currently at `a3e3299a6863a926c1cda0cd3f8dddbf13dc546c`):
- `src/db/database.ts`
- `src/utils/scoringUi.ts`
- `src/components/LiveScoringView.tsx`
- `src/components/EditDeliveryModal.tsx`
- `src/components/MatchSetupView.tsx`
- `src/components/ScorecardView.tsx`
- `package.json` (`devDependencies` only: `fake-indexeddb@^6.2.9`)
- `tests/common-player-cp4.test.ts`
- `docs/audit/common-player-cp4-implementation-report.md`

Commit with message: `feat(cp4): transactional runtime integration for common player scoring` and push to `main`.
