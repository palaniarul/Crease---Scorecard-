# Phase 3 Implementation Report — Backup Validation & Conflict-Safe Restore

**Project:** Crease Cricket Scorecard PWA  
**Scope:** Phase 3 only (`B2.1`, `B2.2`, `B2.3`, `B2.4`, `B3.1`, `B3.2`, `B3.3`, `I3.1`)  
**IndexedDB Schema Version:** Unchanged (`CreaseCricketDB` v2)  
**Backup Schema Version:** Unchanged (`v2`)

---

## 1. Implementation Summary

Phase 3 replaced permissive backup validation and blind `bulkPut` restores with strict schema/payload validation, explicit `v1 → v2` migration, clean object reconstruction, 20 MB file-size protection, mode-aware referential integrity enforcement, conflict-safe atomic restore (including complete match/delivery stream selection), summary recomputation with `updatedAt` preservation, upgraded restore preview UI, and ID-safe seed initialization.

| Audit Item | Status | Summary of Changes |
| --- | --- | --- |
| **B2.1** — Backup Schema Validation | Implemented | `validateAndNormalizeBackup` validates `schemaVersion` as a finite integer, accepts only `v1` and `v2`, rejects missing/non-integer/zero/negative/future versions, and explicitly migrates `v1 → v2` (backfilling missing `updatedAt` from `createdAt || now`). |
| **B2.2** — Strict Payload Validation | Implemented | Validates `exportedAt` (non-empty parseable date string), `MatchConfig` numeric boundaries, `playerIds` arrays (non-empty strings), `inningsNumber` (`1` or `2`), finite integer checks rejecting `NaN`/`Infinity`, all supported domain enums, duplicate IDs, overlapping payload sequences, and safe handling of missing/null optional values. |
| **B2.3** — Safe File Handling & References | Implemented | Added 20 MB import size limit (`validateBackupFileSize`, checked before `file.text()`), explicit field-by-field object reconstruction (no untrusted property spreading or prototype pollution), and `validateDeliveryReferences` (`replace`: must exist in payload; `merge`: must exist in payload or existing DB). |
| **B2.4** — Restore Integrity | Implemented | Strips incoming untrusted `match.summary`, executes restore inside a single `rw` Dexie transaction across `[players, teams, matches, deliveries]`, recomputes summaries via `refreshMatchSummary(matchId, { preserveUpdatedAt: true })`, and preserves `status: 'abandoned'` and `result`. |
| **B3.1** — Conflict Resolution | Implemented | Supports `skip`, `newest` (default, using `updatedAt`; strict `>` so ties keep local), and `overwrite` policies inside `buildRestorePlan` and `restoreBackupPayload`. Handles deterministic seed IDs safely without duplication or unintended overwrites. |
| **B3.2** — Match & Delivery Stream Conflicts | Implemented | When a `matchId` exists both locally and in the backup during `merge`, the planner selects either the **complete incoming match + complete incoming delivery stream** (deleting the old local stream first inside the same transaction) or keeps the **complete local match + complete local delivery stream** untouched. Divergent streams are never concatenated. For deliveries targeting local-only matches, sequence and cross-match ID collisions are skipped. |
| **B3.3** — Restore UI | Implemented | Resets `restoreMode` to `'merge'` and `conflictPolicy` to `'newest'` on every newly selected file. Displays schema version / migration label (`v1 → v2`), conflict policy selector with clear descriptions, live conflict preview (new vs conflicting counts + incoming/local match stream choices), referential integrity errors, and disables Restore Now during preview loading, errors, or active restore. |
| **I3.1** — Seed Safety | Implemented | Replaced the early `db.players.count()` check in `loadSampleClubData()` with per-table ID-existence checks (`bulkGet` / `get`) and `bulkAdd` / `add` inside the transaction so existing players, teams, matches, and deliveries are never overwritten. |

---

## 2. Files Created and Modified

### Created
- `src/utils/backup.ts` — Pure TypeScript module containing constants (`MAX_BACKUP_FILE_BYTES`, supported schema versions), `validateBackupFileSize`, `validateAndNormalizeBackup`, `validateDeliveryReferences`, and `buildRestorePlan`.
- `tests/backup.test.ts` — 17 targeted unit tests covering `B2.1`, `B2.2`, `B2.3`, `B2.4`, `B3.1`, and `B3.2`.
- `docs/audit/phase-3-implementation-report.md` — This report.

### Modified
- `src/db/database.ts` — Delegated `validateBackupPayload` to `validateAndNormalizeBackup`, added `options?: { preserveUpdatedAt?: boolean }` to `refreshMatchSummary`, added read-only `previewBackupRestore`, and updated `restoreBackupPayload` to validate, enforce referential integrity, delete replaced match delivery streams, apply conflict-safe writes, and recompute match summaries atomically.
- `src/db/seed.ts` — Replaced `count()` guard and `bulkPut` with atomic per-ID existence checks and `bulkAdd`/`add`, returning `SeedResult`.
- `src/components/DataSettingsView.tsx` — Added 20 MB size check before reading files, reset `restoreMode`/`conflictPolicy` on every new file, integrated `previewBackupRestore` with conflict counts and policy help text, displayed migration/error notices, guarded `Restore Now` with `isRestoring`, and updated sample-data messaging.

### Explicitly Preserved (Untouched)
- `src/engine/scoring.ts`, `src/types/cricket.ts`, `tests/scoring.test.ts` (Phase 1)
- `src/App.tsx`, `src/utils/recovery.ts`, `src/components/LiveScoringView.tsx`, `src/components/MatchSetupView.tsx`, `tests/recovery.test.ts` (Phase 2)
- `vite.config.ts`, `src/main.tsx`, `src/hooks/usePWAInstall.ts`, `src/components/PWAInstallButton.tsx`, `src/components/LayoutShell.tsx`, `index.html`, `src/index.css`
- `package.json` (no dependencies added or removed; `fake-indexeddb` was **not** installed)

---

## 3. Exact Behavior Implemented

### Schema Validation & `v1 → v2` Migration (`src/utils/backup.ts`)
- Accepts only plain JSON objects where `app === 'crease-cricket-scorecard'`, `schemaVersion` is a finite integer in `[1, 2]`, `exportedAt` is a non-empty string with a finite `Date.parse` result, and `players`, `teams`, `matches`, and `deliveries` are arrays.
- Rejects missing, `null`, float, string, `NaN`, `Infinity`, zero, negative, and future (`> 2`) schema versions.
- For `schemaVersion === 1`: sets `migratedFrom: 1`, normalizes output to `schemaVersion: 2`, and backfills missing `updatedAt` using `createdAt || now` (and `match.createdAt` from `inningsMeta[1].startedAt || now` if omitted).
- Reconstructs every entity explicitly field-by-field; unknown keys, `__proto__`, `constructor`, and `prototype` are never copied.
- Strips incoming `match.summary` so summaries are always recomputed from deliveries on restore.

### Conflict Policies & Atomic Match/Delivery Streams (`src/utils/backup.ts`, `src/db/database.ts`)
- **`newest` (default):** Incoming wins only when `incoming.updatedAt > local.updatedAt`; equal timestamps keep local records.
- **`skip`:** Only new IDs are added; existing local records stay untouched.
- **`overwrite`:** Incoming records replace matching local records.
- **Conflicting `matchId` in both local DB and backup:**
  - Incoming wins → `db.deliveries.where('matchId').anyOf(matchIdsToDeleteDeliveries).delete()` runs before inserting the full incoming delivery stream inside the same transaction.
  - Local wins → Incoming match and its deliveries are skipped completely.
- **Deliveries targeting a local-only match (`merge` mode):**
  - Cross-match `delivery.id` collisions (`localById.matchId !== d.matchId`) are skipped.
  - Same-match sequence collisions with a different `id` are skipped rather than concatenated.
- **Summary recomputation:** `refreshMatchSummary(matchId, { preserveUpdatedAt: true })` recomputes `summary`, `status`, and `result` while preserving `status === 'abandoned'` and the restored match's exact `updatedAt` timestamp (preventing a restored older match from falsely appearing newer than future backups).

### Seed Safety (`src/db/seed.ts`)
- Inside a single `rw` transaction, checks existing IDs for all 12 sample players, 2 sample teams, and the sample match (`m_sample_5ov`), inserting only missing records via `bulkAdd`/`add`. Sample deliveries and `refreshMatchSummary` run only when `m_sample_5ov` did not already exist.

---

## 4. Tests, TypeScript, Build & Browser Verification Results

### Automated Node Test Suites

| Test File | Command | Result | Duration |
| --- | --- | --- | --- |
| `tests/scoring.test.ts` | `npm test` (`tsx --test tests/scoring.test.ts`) | **20 / 20 passed** (6 suites, 0 failed) | ~369 ms |
| `tests/recovery.test.ts` | `npx tsx --test tests/recovery.test.ts` | **17 / 17 passed** (5 suites, 0 failed) | ~1266 ms |
| `tests/backup.test.ts` | `npx tsx --test tests/backup.test.ts` | **17 / 17 passed** (4 suites, 0 failed) | ~479 ms |

*(Total: **54 / 54 passed** across 15 suites.)*

### TypeScript & Production Build

| Check | Result |
| --- | --- |
| `tsc --noEmit` (`lint_applet`) | Passed (0 errors) |
| `vite build` (`compile_applet`) | Succeeded |

### Real Browser Transaction & UI Verification (Headless Chromium via `playwright-cli`)

After restarting the dev server so Vite served the Phase 3 modules (HMR is disabled in this container), an isolated headless Chromium session (`crease-p3` / `crease-p3-chk`) verified the actual `DataSettingsView` UI and IndexedDB transactions without adding `fake-indexeddb`:

- **Seed & upload `v1` backup with conflicting `m_sample_5ov` (tampered `summary: 999 / 9.9`, newer `updatedAt`, 2 divergent deliveries), abandoned match `m_ab_test`, older `p_arjun`, and new `p_new_v1` missing `updatedAt`:**
  - Switching modal to `Replace everything`, cancelling, and re-selecting the file reset the UI back to **`Merge with existing`** (`mergeActive: true`) and **`Newest`** (`newestActive: true`), showing `migrated v1 → v2`, `Merge preview`, and the complete-delivery-stream note.
  - After confirming merge restore:
    - `m_sample_5ov` deliveries were **strictly `["d_new_s1", "d_new_s2"]`** (old 50 deliveries wiped; zero concatenation).
    - `m_sample_5ov.summary.innings1` recomputed to **`runs: 6, overs: "0.2"`** (overriding tampered `999 / 9.9`).
    - `m_sample_5ov.updatedAt` was preserved identically (`updatedAtPreserved: true`).
    - `m_ab_test` kept **`status: "abandoned"`**, **`result: "Called off due to rain"`**, and recomputed `summary.innings1.runs: 6`.
    - `p_arjun` kept **`"Arjun Mehta"`** (older incoming `"STALE ARJUN"` skipped).
    - `p_new_v1.updatedAt` was backfilled from `createdAt` (**`5555`**).
- **Real `replace` transaction rollback:** Injecting `QuotaExceededError` on `matches.put` inside `refreshMatchSummary` during a real `Replace everything` restore rolled back all 4 tables (`countsPreserved: true`) and displayed `"Device storage is full. Export a backup or delete old matches."`.
- **Future schema rejection in UI:** Uploading a `schemaVersion: 3` file was rejected with `"Backup schema version v3 is newer than this app supports (v2)."`.
- **Browser console:** **0 errors, 0 warnings.**
- Temporary browser sessions and `.playwright-cli/` artifacts were closed and removed afterward.

---

## 5. Backward Compatibility

- **IndexedDB schema (`CreaseCricketDB`) stays at v2** with identical tables and indexes.
- **Backup schema stays at v2** (`exportBackupPayload` output format is unchanged).
- **`v1` backups remain restorable** through explicit normalization and `updatedAt` backfill.
- **`loadSampleClubData()`** remains callable with zero arguments and is safe for existing partial databases.

---

## 6. Known Limitations & Deferred Issues

### Known Limitations
- Because `package.json` was left unmodified, `npm test` runs `tests/scoring.test.ts` only; `tests/recovery.test.ts` and `tests/backup.test.ts` were executed directly via `npx tsx --test`. (No `fake-indexeddb` dependency was added; browser-level IndexedDB transaction tests were run directly in headless Chromium instead. If you later want automated IndexedDB rollback tests in CI/Node without a browser, installing `fake-indexeddb` as a devDependency can be approved in a separate step.)
- The browser check tested the real `DataSettingsView` UI for `v1 → v2` migration, mode reset, divergent stream replacement, summary recomputation, abandoned match preservation, `replace` rollback, and `v3` rejection; the `20 MB` file rejection and `skip`/`overwrite` conflict branches are covered by Node unit tests in `tests/backup.test.ts` rather than automated browser file generation.
- `DataSettingsView` still shows the `"Sample Club Data"` card when `counts.players === 0` (existing UI behavior preserved); `loadSampleClubData()` itself is now safe regardless of existing data.

### Deferred to Later Phases (Not Implemented)
- **Phase 4:** Free-hit UI modal dismissal filtering, inline delivery correction state/strike/bowler reconstruction, and remaining scoring UI edge cases.
- **Phase 5+:** Career statistics refinements, PWA service-worker update handling during live matches, and broader UX/accessibility improvements.

---

## 7. Scope Confirmation

- **Phase 3 is complete.**
- **No Phase 4, 5, or 6 work has been started.**
- Implementation stops here pending review and approval before proceeding to Phase 4.
