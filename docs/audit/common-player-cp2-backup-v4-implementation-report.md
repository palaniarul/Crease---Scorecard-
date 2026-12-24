# Common Player — CP-2 Backup Schema v4 Implementation Report

**Implementation Timestamp:** `2026-12-24 08:57:40 IST` (`2026-12-24 03:27:40 UTC`)  
**Stage:** CP-2 — **Backup Schema v4 Implementation (Complete — Uncommitted / Unpushed)**  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Baseline Reference:** `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`  
**Prior Phase State:** Accepted CP-1 uncommitted changes preserved untouched  
**Report Path:** `docs/audit/common-player-cp2-backup-v4-implementation-report.md` *(did not previously exist; all prior audit/spec reports preserved untouched)*

---

## 1. Exact Modified & Created Files

**Modified (3 authorized files only):**
1. `src/utils/backup.ts`
2. `tests/backup.test.ts`
3. `tests/phase6.test.ts`

**Created (1 authorized report only):**
1. `docs/audit/common-player-cp2-backup-v4-implementation-report.md`

**Untouched / Preserved:**
- CP-1 files: `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `tests/common-player-cp1.test.ts`
- Database, UI, scoring, dependencies, scripts, config, PWA: `src/db/database.ts`, `src/components/DataSettingsView.tsx`, `src/engine/scoring.ts`, `package.json`, `vite.config.ts`

---

## 2. Implementation Summary (`src/utils/backup.ts`)

1. **Schema version constants bumped:**
   - `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4] as const`
   - `LATEST_BACKUP_SCHEMA_VERSION = 4`
   - `exportBackupPayload()` (via `CURRENT_BACKUP_SCHEMA_VERSION = LATEST_BACKUP_SCHEMA_VERSION` in `src/db/database.ts`) now emits `schemaVersion: 4` automatically.
2. **Union sets & CP-1 helper imports:**
   - Added type-only imports from `../types/cricket`: `BowlerReplacementReason`, `CommonPlayerMode`, `MatchMembershipAction`, `MatchMembershipEvent`, `MatchMembershipReason`.
   - Reused pure `resolveDeliverySides` from `../engine/commonPlayer` (zero runtime dependencies, zero duplicated side-attribution logic).
   - Added explicit `Set` constants: `COMMON_PLAYER_MODES`, `MATCH_MEMBERSHIP_ACTIONS`, `SIDE_SCOPED_MEMBERSHIP_ACTIONS`, `MATCH_MEMBERSHIP_REASONS`, `BOWLER_REPLACEMENT_REASONS`.
3. **New pure validation helpers:**
   - `validateCommonPlayerIds`: rejects non-arrays, non-strings, empty/whitespace entries, and **duplicate IDs** (after trimming); omits when `undefined`/`null`. No player-table foreign-key check added.
   - `validateMembershipEvent`: validates plain object, non-empty `id` and `playerId`, valid `action`, finite integer `effectiveAfterDeliveryCount >= 0`, finite `recordedAt >= 0`, required valid `sideId` (matching `sideA.id` or `sideB.id`) for side-scoped actions and optional valid non-empty `sideId` for `'promote-common'`, optional valid `reason` (all 8 union values), optional valid `bowlerReplacementReason` (all 5 union values), and reconstructs clean objects (prototype-safe).
4. **`validateInningsMeta`:**
   - Accepts `playersPerSide` from `validateMatch`.
   - Preserves and validates optional `maxWicketsAtStart` as a finite integer in `1..Math.max(1, playersPerSide)` (exact parity with CP-1 `resolveFrozenMaxWickets`).
5. **`validateMatch`:**
   - Validates and preserves `commonPlayerMode?`, `commonPlayerIds?`, and `membershipHistory?` whenever present on **v1, v2, v3, or v4** payloads (including when `commonPlayerMode` is absent or `'none'`).
   - Strictly enforces unique `membershipHistory` event IDs per match.
   - **Never sorts `membershipHistory`** — exact array append order is preserved verbatim.
   - Never infers or activates Common Player status from overlapping team rosters or inert CP-1 fields.
6. **`validateDelivery`:**
   - Validates and preserves optional `bowlerReplacementReason` (all 5 union values).
   - Validates `battingSideId` and `bowlingSideId` strictly fail-closed:
     - Both genuinely absent (`undefined`) → omitted cleanly (legacy fallback preserved).
     - `null`, empty string `''`, whitespace-only, non-string, partial pair, or identical IDs → rejected with descriptive error message.
   - Continues stripping derived `isFreeHit` and `Match.summary` (recomputed on restore).
7. **Cross-record explicit delivery-side validation:**
   - Inside `validateAndNormalizeBackup`: validates every delivery with an in-payload parent match via `resolveDeliverySides(parentMatch, delivery)`.
   - Inside `buildRestorePlan`: validates every incoming pure-append delivery referencing a **local-only** match in `merge` mode via `resolveDeliverySides(localMatch, delivery)` — failing closed even under `'skip'` policy.
8. **Preserved compatibility & restore behavior:**
   - `v1` timestamp backfill (`isV1 = rawSchemaVersion === 1`) preserved identically.
   - `v2` and `v3` preserve legacy `noBallPenalty` and omitted optional fields without injecting defaults; `v1`/`v2`/`v3` migrate to `schemaVersion: 4` with `migratedFrom` set accurately.
   - Repeated validation of normalized `v4` payloads is strictly idempotent.
   - Existing `merge`, `replace`, conflict policies (`skip`, `newest`, `overwrite`), match-level atomic delivery-stream selection, and atomic Dexie `'rw'` transaction restore remain completely unchanged.

---

## 3. Compatibility & CP-1 Preservation Results

| Area | Result |
| --- | --- |
| `v4` export → import → restored match | **PASS** — all CP-1 fields & `membershipHistory` preserved deep-equal; `summary` & `isFreeHit` remain derived/stripped |
| `v4` import → export → import idempotency | **PASS** — second normalized payload deep-equal to first |
| Same-`effectiveAfterDeliveryCount` append order | **PASS** — order preserved despite out-of-order `recordedAt` timestamps |
| All action, membership-reason & replacement-reason unions | **PASS** — all 5 actions, 8 membership reasons, 5 replacement reasons round-trip losslessly |
| Explicit delivery-side attribution (in-payload & local-only merge) | **PASS** — valid distinct pairs preserved & validated; invalid/unknown/empty/null/partial pairs rejected even under `'skip'` |
| Frozen `maxWicketsAtStart` | **PASS** — preserved on `inningsMeta[1]` & `inningsMeta[2]`; invalid bounds rejected |
| `v1` / `v2` / `v3` → `v4` migration | **PASS** — all migrate cleanly with accurate `migratedFrom`; malformed CP-1 fields inside v1–v3 rejected |
| Non-CP `v4` backups & legacy overlapping rosters | **PASS** — CP-1 keys omitted when absent; overlapping rosters remain unclassified (`isCommonPlayerInMatch === false`) |
| Inert CP-1 fields with absent/`'none'` mode | **PASS** — structurally validated & preserved without activating CP status |
| No unnecessary `players`-table FK checks | **PASS** — backup with `players: []` and populated CP-1 IDs validates cleanly |

---

## 4. Test & Build Verification Results

- **`npx tsc --noEmit`**: **PASS** (exit code `0`, 0 errors)
- **`npx tsx --test tests/*.test.ts`**: **PASS** — **13 files, 55 suites, 196 tests, 196 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (`4,367.24ms`)
  - `tests/backup.test.ts`: **5 suites, 32 tests, 32 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (`385.76ms`)
  - `tests/phase6.test.ts`: **4 suites, 14 tests, 14 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (`348.72ms`)
- **`npx vite build --outDir /tmp/crease-cp2-verify --emptyOutDir`**: **PASS** (`vite v8.4.4`, `1694 modules transformed`, built in `884ms`, `PWA v2.0.0`, 15 precache entries / `962.41 KiB`; temp directory removed afterward)
- **Warnings (pre-existing baseline, non-blocking):**
  - Vite config warning for `__dirname` (`vite.config.ts:101:40`)
  - Minified JS chunk > 500 kB advisory (`index-CW4HbNjN.js`: `910.30 kB`)

### 12-Scenario Acceptance Matrix Coverage
1. v4 export → import → restored match (`tests/backup.test.ts`) — **PASS**
2. v4 import → export → import idempotency (`tests/backup.test.ts`) — **PASS**
3. Same-`effectiveAfterDeliveryCount` append order (`tests/backup.test.ts`) — **PASS**
4. All valid membership & replacement reason unions (`tests/backup.test.ts`) — **PASS**
5. Explicit delivery-side attribution (in-payload + local-only merge) (`tests/backup.test.ts`) — **PASS**
6. Frozen `maxWicketsAtStart` (`tests/backup.test.ts`) — **PASS**
7. Legacy v1/v2/v3 migration + strict rejection of malformed CP-1 fields in v1–v3 (`tests/backup.test.ts`) — **PASS**
8. Non-CP v4 compatibility (`tests/backup.test.ts`) — **PASS**
9. Malformed CP-1 field rejection across `Match`, `MatchMembershipEvent`, `InningsStateMeta`, `DeliveryEvent` (`tests/backup.test.ts`) — **PASS**
10. Legacy overlapping rosters remain unclassified + inert CP-1 fields stay inactive (`tests/backup.test.ts`) — **PASS**
11. Future (`5`, `99`) & invalid schema versions rejected (`tests/backup.test.ts`) — **PASS**
12. Phase 6 safeguard asserts Dexie v2 + Backup Schema v4 (`tests/phase6.test.ts`) — **PASS**

---

## 5. Dexie v2 & Scope Confirmation

- Verified `src/db/database.ts` untouched: `this.version(1).stores({` (line 86) and `this.version(2)` (line 94) remain unchanged. **Zero database migrations introduced.**
- Zero changes to dependencies, package scripts, scoring/UI/PWA behavior, or CP-1 files.
- No Git commits, pushes, branches, deployments, or live DB operations performed.

---

## 6. Deviations & Unresolved Issues

- **Deviations:** None.
- **Unresolved issues:** None blocking CP-2 acceptance.
- **Deferred to CP-3/CP-4:** Live scoring integration, `resolveFrozenMaxWickets` / `resolveDeliverySides` runtime wiring, `membershipHistory` replay during scoring, UI controls, and atomic Dexie membership-change transactions.

Stopped after CP-2 implementation and verification. CP-3 has **not** started.
