# Common Player — CP-2 Backup Schema v4 Readiness Audit

**Audit Timestamp:** `2026-12-24 08:07:40 IST` (`2026-12-24 02:37:40 UTC`)  
**Stage:** CP-2 — **Read-Only Inspection & Implementation Planning (No Coding Yet)**  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Verified Pre-CP-1 Baseline:** `898c7674c3b05c0e24e542bd4e5c5e6cf9cddfde`  
**Prior Phase State:** CP-1 formally accepted & closed (uncommitted/unpushed CP-1 changes preserved untouched)  
**Canonical Report Path:** `docs/audit/common-player-cp2-backup-v4-readiness-audit.md` *(did not previously exist; all prior reports preserved untouched)*

---

## Executive Summary

- **Dexie / IndexedDB migration required?** **NO.** IndexedDB remains on **Dexie v2** (`src/db/database.ts:94–116`). None of the new CP-1 fields are indexed keys; CP-2 is strictly a JSON backup schema (`v3 → v4`) and validator/test update.
- **Why bumping `LATEST_BACKUP_SCHEMA_VERSION` alone fails:** Every record validator in `src/utils/backup.ts` performs **strict allowlist reconstruction** — creating a clean object with only explicitly copied keys. Consequently, **all 7 top-level/nested CP-1 optional fields (plus all 8 `MatchMembershipEvent` sub-fields) are silently stripped on import/validation today.**
- **Data integrity / rollback safety:** Existing import/restore logic already runs inside a single atomic Dexie `rw` transaction (`src/db/database.ts:332–379`) with full pre-flight referential validation and match-level atomic delivery-stream selection — partial writes on failure cannot occur.
- **Minimal proposed CP-2 code scope:**
  1. `src/utils/backup.ts` *(edit)*
  2. `tests/backup.test.ts` *(edit)*
  3. `tests/phase6.test.ts` *(edit — 1 assertion updating `LATEST_BACKUP_SCHEMA_VERSION = 3` → `4` while preserving Dexie v2 check)*
  - *(No edits required to `src/db/database.ts`, `src/components/DataSettingsView.tsx`, `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `src/engine/scoring.ts`, or Dexie schema.)*

---

## 1. Existing Backup Architecture & Current Version Behavior

### Exact Files & Functions Involved

| File | Symbol / Lines | Current Role |
| --- | --- | --- |
| `src/utils/backup.ts` | `BACKUP_APP_ID`, `SUPPORTED_BACKUP_SCHEMA_VERSIONS`, `LATEST_BACKUP_SCHEMA_VERSION`, `MAX_BACKUP_FILE_BYTES` (`:29–32`) | Defines `'crease-cricket-scorecard'`, `[1, 2, 3]`, `3`, and 20 MB cap |
| `src/utils/backup.ts` | `validateMatchConfig` (`:366–505`) | Strict allowlist reconstruction for `MatchConfig` (incl. Phase 4C/4D rules) |
| `src/utils/backup.ts` | `validateInningsMeta` (`:533–604`) | Strict allowlist reconstruction for `InningsStateMeta` *(strips `maxWicketsAtStart`)* |
| `src/utils/backup.ts` | `validateMatch` (`:643–751`) | Strict allowlist reconstruction for `Match` *(strips `commonPlayerMode`, `commonPlayerIds`, `membershipHistory`, and intentionally `summary`)* |
| `src/utils/backup.ts` | `validateDelivery` (`:785–963`) | Strict allowlist reconstruction for `DeliveryEvent` *(strips `battingSideId`, `bowlingSideId`, `bowlerReplacementReason`, and intentionally derived `isFreeHit`)* |
| `src/utils/backup.ts` | `validateAndNormalizeBackup` (`:965–1083`) | Checks `app`, integer `schemaVersion`, `exportedAt`, 4 collections, uniqueness (IDs + `(matchId, sequence)`), migrates output to `LATEST_BACKUP_SCHEMA_VERSION` |
| `src/utils/backup.ts` | `validateDeliveryReferences` (`:1085–1105`) | Ensures every `delivery.matchId` exists in payload (`replace`) or payload ∪ local DB (`merge`) |
| `src/utils/backup.ts` | `buildRestorePlan` (`:1117–1419`) | Plans atomic `merge` (`skip`/`newest`/`overwrite`) or `replace`, enforces match-level delivery-stream atomicity, prevents cross-match ID stealing and local-only backfills |
| `src/db/database.ts` | `CURRENT_BACKUP_SCHEMA_VERSION` (`:19`) | Re-exports `LATEST_BACKUP_SCHEMA_VERSION` (auto-tracks v4) |
| `src/db/database.ts` | `exportBackupPayload` (`:265–285`) | Exports raw Dexie arrays (strips only `isFreeHit` from deliveries) with `schemaVersion: CURRENT_BACKUP_SCHEMA_VERSION` |
| `src/db/database.ts` | `validateBackupPayload` (`:287–289`) | Thin wrapper over `validateAndNormalizeBackup` |
| `src/db/database.ts` | `previewBackupRestore` (`:291–319`) | Re-validates payload + runs `buildRestorePlan` in read-only Dexie `'r'` transaction |
| `src/db/database.ts` | `restoreBackupPayload` (`:321–380`) | Re-validates payload + executes `clear`/`delete`/`bulkPut`/`refreshMatchSummary(..., { preserveUpdatedAt: true })` inside atomic Dexie `'rw'` transaction |
| `src/components/DataSettingsView.tsx` | `handleExport` (`:111–128`), `handleFileChange` (`:130–164`), `handleConfirmRestore` (`:166–195`), restore modal (`:383–384`) | Dynamically renders `sourceSchemaVersion` and `migratedFrom → schemaVersion`; zero hardcoded `v3` strings |
| `src/types/cricket.ts` | `BackupPayload` (`:443–451`) | `schemaVersion: number` (already compatible with `4`) |
| `tests/backup.test.ts` | Lines `1–791` | Tests v1/v2→v3 migration, strict validation, prototype hygiene, conflict policies, atomic delivery streams, and summary recomputation |
| `tests/phase6.test.ts` | Lines `262–267` | Source-text regression test asserting **both** Dexie `this.version(2).stores(` **and** `LATEST_BACKUP_SCHEMA_VERSION = 3;` |

*(Minor comment-only references to `backup v3` exist in `src/engine/scoring.ts:22` and `src/utils/scoringUi.ts:43, 341`; no runtime code depends on `3` there.)*

### Current Behavior by Schema Version (`v1`, `v2`, `v3`, Future)

| Version | Status Today | Normalization & Validation Behavior |
| --- | --- | --- |
| **v1** | Accepted (`migratedFrom: 1 → 3`) | Backfills missing `createdAt`/`updatedAt` (`Player`/`Team.createdAt → now`, `Match.createdAt → inn1.startedAt \|\| now`, `updatedAt → createdAt \|\| now`); preserves legacy `noBallPenalty` without injecting defaults for omitted optional rules. |
| **v2** | Accepted (`migratedFrom: 2 → 3`) | Requires valid finite `createdAt`/`updatedAt`; preserves legacy values without injecting defaults for omitted Phase 4 rules or optional fields. |
| **v3** | Accepted (`migratedFrom: undefined`) | Same as v2, plus validates Phase 4C/4D optional `MatchConfig` rules, `InningsStateMeta.declared`, and v3 `DeliveryEvent` fields + `validateDeliveryExtras(clean)`. Strips incoming `isFreeHit` and `Match.summary`. |
| **v4+** | **Rejected** | Fails line 986: `"Backup schema version v4 is newer than this app supports (v3)."` |

### Import, Replacement, Merging & Atomicity Assessment

- **Replace vs. Merge:** Supports **both** `'merge'` (default UI mode, with `'skip' | 'newest' | 'overwrite'` policies; `'newest'` ties keep local) and `'replace'` (clears all 4 tables and writes full payload).
- **Nested validation completeness:** Thorough for all v1–v3 fields; **zero validation or retention** for CP-1 fields.
- **Historical preservation:** `refreshMatchSummary(matchId, { preserveUpdatedAt: true })` (`src/db/database.ts:252–261, 375`) preserves all existing fields on `Match` (`...match`) and keeps `updatedAt` intact. It recomputes only `summary`, `status`, `result`, and `inningsMeta[2].target` from deliveries.
- **Partial-write risk:** **None.** Validation runs *before* opening the DB transaction, and all clears, deletes, `bulkPut` writes, and summary refreshes occur inside one Dexie `'rw'` transaction (`[db.players, db.teams, db.matches, db.deliveries]`). Any error rolls back cleanly.
- **Double-validation note:** `DataSettingsView` validates the JSON on file selection (`handleFileChange`), then `previewBackupRestore` and `restoreBackupPayload` each call `validateAndNormalizeBackup` again on the normalized payload. Therefore, **v4 validation and normalization MUST be strictly idempotent.**
- **Silent-discard risk (CRITICAL):** Unknown-field allowlisting in `validateMatch`, `validateInningsMeta`, and `validateDelivery` currently drops **every** CP-1 field with zero warning or error (`tests/backup.test.ts:395–426` verifies unknown-property stripping as a security invariant).

---

## 2. CP-1 Fields Requiring Backup Schema v4 Support

| Entity | Field | Type / Union (from `src/types/cricket.ts`) | Currently Preserved? |
| --- | --- | --- | --- |
| `Match` | `commonPlayerMode?` | `'none' \| 'explicit'` | **NO — stripped** |
| `Match` | `commonPlayerIds?` | `string[]` *(initial pre-match set only; effective from `k = 0`)* | **NO — stripped** |
| `Match` | `membershipHistory?` | `MatchMembershipEvent[]` *(append-only; order-sensitive)* | **NO — stripped** |
| `MatchMembershipEvent` | `id` | `string` (non-empty) | **NO — stripped** |
| `MatchMembershipEvent` | `playerId` | `string` (non-empty) | **NO — stripped** |
| `MatchMembershipEvent` | `sideId?` | `string` *(required for side-scoped actions; optional for `'promote-common'`)* | **NO — stripped** |
| `MatchMembershipEvent` | `action` | `'add-side' \| 'activate-side' \| 'deactivate-side' \| 'promote-common' \| 'remove'` | **NO — stripped** |
| `MatchMembershipEvent` | `effectiveAfterDeliveryCount` | integer `>= 0` | **NO — stripped** |
| `MatchMembershipEvent` | `reason?` | `'common-player-setup' \| 'mid-match-common-player' \| 'forced-bowler-replacement' \| 'sole-remaining-batter' \| 'injury' \| 'unable-to-continue' \| 'unavailable' \| 'manual'` | **NO — stripped** |
| `MatchMembershipEvent` | `bowlerReplacementReason?` | `'common-player-switch' \| 'sole-remaining-batter' \| 'injury' \| 'unable-to-continue' \| 'manual'` | **NO — stripped** |
| `MatchMembershipEvent` | `recordedAt` | finite timestamp `>= 0` *(audit only; never used for ordering)* | **NO — stripped** |
| `InningsStateMeta` | `maxWicketsAtStart?` | integer `1..Math.max(1, config.playersPerSide)` | **NO — stripped** |
| `DeliveryEvent` | `battingSideId?` | `string` *(paired with `bowlingSideId`)* | **NO — stripped** |
| `DeliveryEvent` | `bowlingSideId?` | `string` *(paired with `battingSideId`)* | **NO — stripped** |
| `DeliveryEvent` | `bowlerReplacementReason?` | `'common-player-switch' \| 'sole-remaining-batter' \| 'injury' \| 'unable-to-continue' \| 'manual'` | **NO — stripped** |

*Intentionally excluded (unchanged):* `DeliveryEvent.isFreeHit` (derived on replay) and `Match.summary` (recomputed on restore).

---

## 3. Proposed v4 Validation & Normalization Rules

Add constants aligned directly with `src/types/cricket.ts`:
- `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4] as const`
- `LATEST_BACKUP_SCHEMA_VERSION = 4`
- Explicit `Set` constants for `COMMON_PLAYER_MODES`, `MATCH_MEMBERSHIP_ACTIONS`, `MATCH_MEMBERSHIP_REASONS`, `BOWLER_REPLACEMENT_REASONS`, and `SIDE_SCOPED_MEMBERSHIP_ACTIONS = new Set(['add-side', 'activate-side', 'deactivate-side', 'remove'])`.

### 3.1 `Match` CP-1 Fields (`validateMatch`)
1. **`commonPlayerMode?`**:
   - If `undefined` or `null` → omit property on clean output *(never inject `'none'` or `'explicit'`)*.
   - Otherwise must be string in `COMMON_PLAYER_MODES` (`'none' | 'explicit'`); else **reject**.
2. **`commonPlayerIds?`**:
   - If `undefined` or `null` → omit property *(never inject `[]` on legacy matches)*.
   - Otherwise must be an array of non-empty trimmed strings (reject non-arrays, non-strings, empty/whitespace entries). Reject duplicate IDs? *(See Unresolved Question Q2 below.)*
   - Never infer or append from `sideA.playerIds ∩ sideB.playerIds`.
3. **`membershipHistory?`**:
   - If `undefined` or `null` → omit property *(never inject `[]` on legacy matches)*.
   - Otherwise must be an array of plain objects; **strictly preserve array append order** (never sort by `effectiveAfterDeliveryCount` or `recordedAt`).
   - Track a `Set<string>` of event `id`s per match and reject duplicate event IDs.
   - Validate each `MatchMembershipEvent`:
     - `id`: required non-empty trimmed string.
     - `playerId`: required non-empty trimmed string.
     - `action`: required string in `MATCH_MEMBERSHIP_ACTIONS`.
     - `effectiveAfterDeliveryCount`: required finite integer `>= 0` (reject `NaN`, `Infinity`, negative, fractional).
     - `recordedAt`: required finite timestamp `>= 0`.
     - `sideId`:
       - For side-scoped actions (`'add-side'`, `'activate-side'`, `'deactivate-side'`, `'remove'`): required non-empty trimmed string matching `sideA.id` or `sideB.id`.
       - For `'promote-common'`: optional (`undefined`/`null` → omit); if supplied, must be non-empty trimmed string matching `sideA.id` or `sideB.id` *(reject `''`, whitespace, or unknown side IDs)*.
     - `reason?`: optional (`undefined`/`null` → omit); if supplied, must be string in `MATCH_MEMBERSHIP_REASONS`.
     - `bowlerReplacementReason?`: optional (`undefined`/`null` → omit); if supplied, must be string in `BOWLER_REPLACEMENT_REASONS`.
     - Reconstruct a clean plain object containing only validated keys (preserving prototype hygiene).

### 3.2 `InningsStateMeta.maxWicketsAtStart` (`validateInningsMeta`)
- Pass `config.playersPerSide` from `validateMatch` into `validateInningsMeta`.
- If `undefined` or `null` → omit property.
- Otherwise must satisfy `isFiniteIntInRange(raw, 1, Math.max(1, playersPerSide))` *(exact parity with `resolveFrozenMaxWickets` in `src/engine/commonPlayer.ts:652–668`)*; else **reject**.

### 3.3 `DeliveryEvent` CP-1 Fields (`validateDelivery` + Cross-Record Side Check)
1. **`bowlerReplacementReason?`**:
   - If `undefined` or `null` → omit property.
   - Otherwise must be string in `BOWLER_REPLACEMENT_REASONS`; else **reject**.
2. **`battingSideId?` & `bowlingSideId?`** *(strict parity with hardened CP-1 `resolveDeliverySides`)*:
   - Check property presence with `hasOwn` and `!== undefined` **before** null handling:
     - **Both genuinely absent (`undefined`)**: omit both *(legacy unattributed delivery preserved untouched — no side injection)*.
     - **Either field is `null` (when not both `undefined`), empty string `''`, whitespace-only, or non-string**: **reject** *(never silently coerce `''` or `null` to legacy absence!)*.
     - **Only one supplied**: **reject** (`partial-explicit-sides`).
     - **Both supplied as non-empty strings**: reject if identical (`battingSideId === bowlingSideId`); preserve exact trimmed values? *(Note: reject leading/trailing mismatch or trim consistently — prefer rejecting `value.trim() === ''` and exact-matching match side IDs to match `resolveDeliverySides`.)*
3. **Cross-record validation against parent `Match`:**
   - **Inside `validateAndNormalizeBackup`:** For every delivery whose `matchId` is present in `payload.matches` and has explicit `battingSideId`/`bowlingSideId`, validate with `resolveDeliverySides(parentMatch, delivery)` (zero duplicated logic — pure, acyclic import from `../engine/commonPlayer`). Reject on `{ valid: false }`.
   - **Inside `buildRestorePlan`:** For incoming pure-append deliveries targeting a **local-only** match in `merge` mode (where the parent `Match` lives in `existing.matches`, not the backup payload), run the same `resolveDeliverySides(localMatch, delivery)` check and fail the restore plan if invalid. *(If `policy === 'skip'`? Treat corrupted attribution as a hard validation failure — never silently skip corrupted delivery side IDs!)*

### 3.4 Absent vs. Malformed Handling Summary
- **Genuinely absent (`undefined`) optional CP-1 fields:** Omitted cleanly on output; never backfilled with defaults; never trigger false CP classification.
- **Malformed present values (wrong type, unknown enum, empty/whitespace string, partial side pair, `NaN`/`Infinity`/negative/float, out-of-range `maxWicketsAtStart`, unknown `sideId`, duplicate event ID):** **Hard rejection** with descriptive error message — never silently stripped.
- **Note on `null` in `battingSideId`/`bowlingSideId`:** Unlike older v1–v3 helpers that treat `null` as absent (`readOptionalString`), explicit side attribution should reject `null` (or at minimum reject asymmetric `null` + string) to stay aligned with CP-1's fail-closed attribution contract.

---

## 4. Backward-Compatibility Strategy (`v1`, `v2`, `v3` → `v4`)

- **Exports:** `LATEST_BACKUP_SCHEMA_VERSION = 4` causes `exportBackupPayload()` (via `CURRENT_BACKUP_SCHEMA_VERSION`) to emit `schemaVersion: 4` automatically.
- **Imports:** `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4]` accepts all four versions and migrates `v1`, `v2`, and `v3` to `payload.schemaVersion = 4` with `migratedFrom` set to the source version (`1`, `2`, or `3`).
- **v1 normalization preserved:** Missing `createdAt`/`updatedAt` backfill remains strictly gated to `isV1 = rawSchemaVersion === 1`.
- **v2/v3 preservation:** Existing `noBallPenalty`, omitted Phase 4 rules, and omitted CP-1 fields remain unchanged (no defaults injected).
- **No silent legacy CP classification:** Matches with overlapping `sideA.playerIds` and `sideB.playerIds` and absent `commonPlayerMode` retain `commonPlayerMode: undefined`, `commonPlayerIds: undefined`, and `membershipHistory: undefined` — zero auto-promotion and zero retrospective `(CP)`.
- **Uniform CP-1 field validation on older versions:** If a `v1`/`v2`/`v3` payload happens to contain CP-1 fields, validate them under the exact same strict rules rather than silently stripping them. *(See Unresolved Question Q1 below.)*
- **Future versions (`>= 5`):** Rejected cleanly (`"Backup schema version v5 is newer than this app supports (v4)."`).
- **Zero Dexie migration:** `src/db/database.ts` remains on `this.version(2).stores(...)`.

---

## 5. Round-Trip Test Matrix (`tests/backup.test.ts` + `tests/phase6.test.ts`)

| # | Test Scenario | Key Assertions |
| --- | --- | --- |
| 1 | **v4 export → import → restored match** | `sourceSchemaVersion === 4`, `migratedFrom === undefined`, all CP-1 fields on `Match`, `InningsStateMeta`, `MatchMembershipEvent`, and `DeliveryEvent` match deep-equal |
| 2 | **v4 import → export → import (idempotency)** | Second normalized payload is `deepEqual` to the first (including `buildRestorePlan` output and `refreshMatchSummary` preserving CP-1 fields) |
| 3 | **Same-`effectiveAfterDeliveryCount` append order** | Multiple events with identical `effectiveAfterDeliveryCount` (e.g., `[promote-common, add-side, deactivate-side]` at `k = 4`) retain **exact original array order** even with out-of-order `recordedAt` timestamps |
| 4 | **All valid membership & replacement reason values** | Every member of `MatchMembershipAction`, `MatchMembershipReason` (all 8), and `BowlerReplacementReason` (all 5) on both `MatchMembershipEvent` and `DeliveryEvent` round-trips cleanly |
| 5 | **Explicit delivery-side attribution** | Valid distinct `battingSideId`/`bowlingSideId` survive round-trip and pass `resolveDeliverySides` with `source: 'explicit'`; local-only merge pure-append validates against `localMatch` sides |
| 6 | **Frozen maximum wickets** | Valid `maxWicketsAtStart` (`1..playersPerSide`) survives round-trip on both `inningsMeta[1]` and `inningsMeta[2]`; absent stays `undefined` |
| 7 | **Legacy v1 / v2 / v3 backups remain importable** | All migrate cleanly to `schemaVersion: 4` with accurate `migratedFrom` (`1`, `2`, `3`), preserving v1 timestamp backfill and v2/v3 legacy `noBallPenalty` |
| 8 | **Existing non-CP v4 backups unchanged** | Matches without CP-1 fields omit `commonPlayerMode`, `commonPlayerIds`, `membershipHistory`, `maxWicketsAtStart`, `battingSideId`, `bowlingSideId`, and `bowlerReplacementReason` |
| 9 | **Malformed CP fields fail safely (never stripped)** | Reject: invalid `commonPlayerMode`; non-array/empty `commonPlayerIds`; duplicate `membershipHistory` IDs; invalid `action`/`reason`/`bowlerReplacementReason`; negative/fractional/`NaN`/`Infinity` `effectiveAfterDeliveryCount`; missing/unknown `sideId` on side-scoped actions; unknown `sideId` on `promote-common`; `maxWicketsAtStart` `0`, negative, fractional, or `> playersPerSide`; partial side pair (`battingSideId` only); empty/whitespace/`null` side ID; identical side IDs; unknown side ID on delivery (both in-payload and local-only merge); invalid `DeliveryEvent.bowlerReplacementReason` |
| 10 | **Legacy overlapping rosters remain unclassified** | Match with `p1` in both `sideA.playerIds` and `sideB.playerIds` and no `commonPlayerMode` passes import cleanly with `commonPlayerMode === undefined`, `commonPlayerIds === undefined`, `membershipHistory === undefined`, and `isCommonPlayerInMatch(match, 'p1', 0) === false` |
| 11 | **Future & invalid version rejection** | `undefined`, `null`, `'4'`, `3.5`, `NaN`, `Infinity`, `0`, `-1`, `5`, `99` all rejected |
| 12 | **Phase 6 schema safeguard update** | `tests/phase6.test.ts` continues asserting `this.version(2).stores(` (Dexie v2) and updates backup constant check to `LATEST_BACKUP_SCHEMA_VERSION = 4;` |

---

## 6. Risks & Edge Cases

1. **Duplicate `commonPlayerIds` or `membershipHistory` referencing non-existent players:** Rejecting malformed entries is mandatory; verifying player existence against `payload.players` would break partial/casual backups where a match references a player omitted from `players` (note existing `validateMatch` does **not** require `sideA.playerIds` to appear in `payload.players`). Do **not** add an overly strict `players`-table foreign-key check for CP fields.
2. **Inert CP fields on `'none'`/absent `commonPlayerMode`:** CP-1's own test (`tests/common-player-cp1.test.ts:268–280`) constructs a legacy match with `commonPlayerMode: undefined | 'none'` and populated `commonPlayerIds`/`membershipHistory` to prove they remain inert. Therefore, backup v4 should validate those fields' *structure* whenever present, without rejecting them solely because `commonPlayerMode` is absent/`'none'`.
3. **Allowlist drift when CP-3/CP-4 add fields later:** Keeping CP-1 validation co-located in clean helper functions (`validateMembershipEvent`, `validateDeliverySideFields`) inside `src/utils/backup.ts` makes future audits trivial.
4. **Local-only merge delivery validation:** Because `buildRestorePlan` can receive pure-append deliveries whose parent `Match` is only in `existing.matches`, cross-record `resolveDeliverySides` validation must cover **both** `validateAndNormalizeBackup` (in-payload matches) and `buildRestorePlan` (local-only matches).
5. **Re-validation idempotency:** `restoreBackupPayload` re-runs `validateAndNormalizeBackup` on the already-normalized payload; omitting `undefined` keys ensures v4 → v4 normalization produces byte-identical JSON structures.

---

## 7. Exact Proposed CP-2 Implementation Scope

**Files to modify (3 files total; zero new files):**
1. `src/utils/backup.ts`
   - Bump `SUPPORTED_BACKUP_SCHEMA_VERSIONS` to `[1, 2, 3, 4]` and `LATEST_BACKUP_SCHEMA_VERSION` to `4`.
   - Import CP-1 types from `../types/cricket` and `resolveDeliverySides` from `../engine/commonPlayer`.
   - Add `validateMembershipEvent` + CP-1 field validation in `validateMatch`, `validateInningsMeta` (pass `playersPerSide`), `validateDelivery`, `validateAndNormalizeBackup` (in-payload delivery side check), and `buildRestorePlan` (local-only merge delivery side check).
2. `tests/backup.test.ts`
   - Update existing v3-expectation assertions (`126–182`) to v4 (keeping v1, v2, and adding v3 → v4 migration tests).
   - Add full CP-2 round-trip test matrix (scenarios 1–11 above).
3. `tests/phase6.test.ts`
   - Update only line `262–266` assertion from `LATEST_BACKUP_SCHEMA_VERSION = 3` to `LATEST_BACKUP_SCHEMA_VERSION = 4` (leaving `this.version(2).stores(` untouched).

**Explicitly excluded from CP-2:** `src/db/database.ts`, `src/components/DataSettingsView.tsx`, `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, `src/engine/scoring.ts`, `package.json`, dependencies, Dexie migrations, UI, and CP-3/CP-4 work.

---

## 8. Acceptance Criteria for CP-2

- [ ] New exports emit `schemaVersion: 4`; `v1`, `v2`, and `v3` imports migrate cleanly to `v4` with accurate `migratedFrom`; `v5+` rejected.
- [ ] All 7 CP-1 fields and all 8 `MatchMembershipEvent` sub-fields survive v4 export → import and import → export → import round-trips losslessly.
- [ ] `membershipHistory` array order is preserved verbatim without resorting.
- [ ] Malformed CP-1 fields are rejected with descriptive errors rather than silently stripped.
- [ ] Legacy overlapping matches stay unclassified (`commonPlayerMode: undefined`, zero auto-promotion).
- [ ] Dexie remains on `v2`; zero DB migrations or partial-write risk introduced.
- [ ] `tests/backup.test.ts` covers the full 12-item matrix above; `tests/phase6.test.ts` passes with Dexie v2 + Backup v4.
- [ ] `npx tsc --noEmit`, `npx tsx --test tests/*.test.ts`, and isolated `vite build` all pass with zero regressions.

---

## 9. Unresolved Questions for Owner Confirmation

1. **CP-1 fields inside v1/v2/v3 payloads:** Proposed rule validates CP-1 fields strictly whenever present even inside v1/v2/v3 backups (so malformed data cannot bypass validation by downgrading `schemaVersion`), while omitting them cleanly when absent. *Confirm acceptable (vs. rejecting CP-1 fields outright on `schemaVersion < 4`)?*
2. **Duplicate IDs inside `Match.commonPlayerIds`:** Should duplicate entries (e.g. `['p1', 'p1']`) be **hard-rejected** as malformed in v4, or accepted? *(Recommendation: hard-reject in backups, matching duplicate-ID hygiene for `players`/`teams`/`matches`/`deliveries`/`membershipHistory`.)*
3. **`null` on `DeliveryEvent.battingSideId` / `bowlingSideId`:** Proposed rule **rejects** `null` on explicit side fields (matching CP-1's strict fail-closed attribution where only `undefined` represents legacy absence), while existing v1–v3 optional strings continue accepting `null`. *Confirm strict rejection of `null` on `battingSideId`/`bowlingSideId`?*
4. **CP-1 fields alongside `commonPlayerMode: 'none'` or `undefined`:** Proposed rule validates their structure without rejecting them, matching CP-1's test coverage for inert legacy fields (`tests/common-player-cp1.test.ts:268–280`). *Confirm acceptable?*

---

## 10. Explicit Read-Only Confirmation

- **No source, test, configuration, dependency, database, or Git files were modified.**
- **CP-2 has NOT been implemented; existing uncommitted CP-1 changes remain preserved untouched.**
- **Dexie schema remains v2; no migrations, commits, pushes, or deployments were performed.**
- **Report saved solely to:** `docs/audit/common-player-cp2-backup-v4-readiness-audit.md` *(previously did not exist; all prior reports untouched)*.
