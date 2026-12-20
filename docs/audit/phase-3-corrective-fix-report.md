# Phase 3 Corrective Fix Report — Scenarios A & B

**Project:** Crease Cricket Scorecard PWA  
**Scope:** Scenario A (cross-match delivery ID collision) and Scenario B (local-only match delivery stream conflicts) only  
**IndexedDB Schema Version:** Unchanged (`CreaseCricketDB` v2)  
**Backup Schema Version:** Unchanged (`v2`)  
**Dependencies Added:** None (`package.json` untouched)

---

## 1. Summary of Fixes

| Bug | File | Fix Summary |
| --- | --- | --- |
| **A. Cross-match delivery ID collision** | `src/utils/backup.ts` (`buildRestorePlan`) | Added an atomic pre-flight ownership check across every delivery in `deliveriesToPut` after both match and local-only loops complete. If an incoming delivery `id` already belongs to a different local `matchId` that is **not** scheduled for deletion in `matchIdsToDeleteDeliveries`, the entire plan returns `valid: false` with empty write/delete/refresh arrays and a clear error identifying the delivery ID and both match IDs. The safe handoff exception (where the old owning match's complete stream is also being replaced) is preserved. |
| **B. Local-only match delivery stream conflicts** | `src/utils/backup.ts` (`buildRestorePlan`) | Replaced individual-delivery merging with strict **per-match batch validation**. For deliveries targeting a match absent from `payload.matches`, only a pure append (`d.sequence > maxLocalSequence`, zero ID collisions, zero sequence collisions) is allowed. Any conflict (cross-match ID collision, same-ID historical update, sequence collision, or historical backfill) rejects the entire restore atomically under `newest`/`overwrite`, or skips the **entire** batch for that match under `skip` without partial insertion. |

No changes were needed in `src/db/database.ts` or `src/components/DataSettingsView.tsx` because both already enforce `plan.valid === false` (disabling **Restore Now** and throwing inside the atomic `rw` transaction before any clears, deletes, or `bulkPut` calls).

---

## 2. Files Modified & Created

### Modified
- `src/utils/backup.ts` — Replaced the local-only-match loop and added the Scenario A pre-flight ownership check inside `buildRestorePlan`.
- `tests/backup.test.ts` — Replaced the obsolete partial-skip test with the 8 targeted regression tests (`A1`–`A4`, `B5`–`B8`).

### Created
- `docs/audit/phase-3-corrective-fix-report.md` — This report.

### Unchanged (Constraint Check)
- `src/db/database.ts`, `src/db/seed.ts`, `src/components/DataSettingsView.tsx`
- `src/engine/scoring.ts`, `src/types/cricket.ts`, `tests/scoring.test.ts` (Phase 1)
- `src/App.tsx`, `src/utils/recovery.ts`, `src/components/LiveScoringView.tsx`, `src/components/MatchSetupView.tsx`, `tests/recovery.test.ts` (Phase 2)
- `package.json` (no dependencies added)

---

## 3. Exact `skip` Policy Behavior & Preview Counts

For any local-only match (`matchId` present in local IndexedDB, absent from `payload.matches`):

| Incoming Delivery Batch | `newest` / `overwrite` | `skip` | Preview Counts (`skip`) |
| --- | --- | --- | --- |
| **Pure append** (every `id` is new, no sequence collision, every `sequence > maxLocalSequence`) | Accepted (entire batch written, match summary refreshed) | Accepted (entire batch written, match summary refreshed) | `newDeliveries += batch.length`, `deliveriesToWrite += batch.length`, `conflictingDeliveries += 0`, `deliveriesSkipped += 0` |
| **Any conflict in batch** (cross-match ID collision, same-ID historical update, sequence collision, or `sequence <= maxLocalSequence`) | **Rejected atomically** (`valid: false`, empty write/delete/refresh arrays, `Restore Now` disabled) | **Entire batch skipped** (`valid: true`, zero deliveries inserted for that match, `matchId` not added to `matchIdsToRefresh`) | `newDeliveries += 0`, `deliveriesToWrite += 0`, `conflictingDeliveries += batch.length`, `deliveriesSkipped += batch.length` |

Example: if local match `local_m1` has sequences `1, 2` and an incoming batch for `local_m1` contains `[seq 1 (conflicting), seq 3 (new), seq 4 (new)]`:
- Under `newest` or `overwrite`: entire restore is rejected with a clear error identifying `local_m1` and `sequence 1`.
- Under `skip`: all **3** deliveries are skipped as one unit — `seq 3` and `seq 4` are **not** inserted, `newDeliveries` stays `0`, `conflictingDeliveries` is `3`, `deliveriesSkipped` is `3`, and `deliveriesToWrite` is `0`.

*(Note: For Scenario A involving a match present in `payload.matches` — e.g., a new incoming match colliding with an existing local delivery ID — the pre-flight check rejects the restore atomically under **all** policies including `skip`, because inserting a new match without one of its deliveries would leave an incomplete match stream.)*

---

## 4. Automated Test Results

### New & Updated Tests in `tests/backup.test.ts`
1. **A1:** Incoming winning match (`newest`) collides with unrelated local delivery ID → rejected (`valid: false`), error identifies `d_shared`, `m_target`, and `m_other`, all write/delete/refresh arrays empty.
2. **A2:** New incoming match collides with unrelated local delivery ID → rejected (`valid: false`), error identifies `d_shared`, `m_brand_new`, and `m_other`, all arrays empty.
3. **A3:** Incoming match wins under `overwrite`, another local match retains conflicting delivery → rejected (`valid: false`), error identifies `d_shared`, `m_target`, and `m_retained`, all arrays empty.
4. **A4:** Safe handoff where both old and new owning match streams are replaced → allowed (`valid: true`), both match IDs in `matchIdsToDeleteDeliveries`, both deliveries written cleanly.
5. **B5:** Divergent local-only stream with overlapping sequence (`seq 1` + `seq 3, 4`) under `newest` → rejected (`valid: false`), no partial writes.
6. **B6:** Same-ID historical delivery update on local-only match changing `sequence` to collide with another delivery → rejected (`valid: false`), no duplicate sequence.
7. **B7:** Pure append (`seq 3, 4` after local `seq 1, 2`) to local-only match → allowed (`valid: true`), `newDeliveries: 2`, `conflictingDeliveries: 0`, `deliveriesSkipped: 0`, `matchIdsToRefresh: ['local_m1']`.
8. **B8:** Conflicting local-only batch (`seq 1` conflict + `seq 3, 4`) under `skip` → skips all 3 deliveries (`deliveriesToPut: []`, `matchIdsToRefresh: []`, `newDeliveries: 0`, `conflictingDeliveries: 3`, `deliveriesSkipped: 3`, `deliveriesToWrite: 0`).

### Full Verification Summary

| Check | Command | Result |
| --- | --- | --- |
| Scoring tests | `npx tsx --test tests/scoring.test.ts` | **20 / 20 passed** (6 suites, 0 failed) |
| Recovery tests | `npx tsx --test tests/recovery.test.ts` | **17 / 17 passed** (5 suites, 0 failed) |
| Backup tests | `npx tsx --test tests/backup.test.ts` | **24 / 24 passed** (4 suites, 0 failed) |
| TypeScript check | `tsc --noEmit` (`lint_applet`) | **Passed** (0 errors) |
| Production build | `vite build` (`compile_applet`) | **Succeeded** |

*(Total automated tests: **61 / 61 passed** across 15 suites.)*

---

## 5. Browser-Level Verification (Isolated Disposable Session)

After restarting the dev server (HMR disabled), an isolated headless Chromium session (`playwright-cli`, session `crease-p3-fix`) loaded disposable sample club data (`m_sample_5ov` with `50` deliveries `d_sample_1..d_sample_50`) and verified both fixes directly through `DataSettingsView` and IndexedDB:

- **Scenario A (new incoming match `m_collider` reusing `d_sample_1` owned by `m_sample_5ov`):**
  - Alert displayed: `Delivery "d_sample_1" in match "m_collider" conflicts with an existing delivery belonging to match "m_sample_5ov". Restore aborted to protect both matches.`
  - **Restore Now** button: **`disabled: true`**.
- **Scenario B (`newest` — local-only `m_sample_5ov` with overlapping `seq 1` (`d_diff_s1`) + non-overlapping `seq 51` (`d_new_s51`)):**
  - Alert displayed: `Delivery "d_diff_s1" (sequence 1) overlaps an existing delivery "d_sample_1" in local-only match "m_sample_5ov". Include the full match record to resolve the conflict safely.`
  - **Restore Now** button: **`disabled: true`**.
- **Scenario B (switched to `skip` policy on the same file):**
  - Error alert cleared (`hasAlert: false`), **Restore Now** enabled (`restoreDisabled: false`).
  - Preview displayed **`0 new · 2 conflicts`**.
  - After confirming restore: IndexedDB delivery count remained **`50`** (`hasD51AfterSkip: false`, `hasMatchCollider: false`) — confirming zero partial insertion.
- **Browser console:** **0 errors, 0 warnings.**
- Temporary browser session and `.playwright-cli/` artifacts were closed and removed afterward.

---

## 6. Scope Confirmation

- Only Scenario A and Scenario B fixes and their tests were implemented.
- IndexedDB schema v2, backup schema v2, scoring logic, Phase 1/2 behavior, and `package.json` were preserved.
- **Stopped after saving `docs/audit/phase-3-corrective-fix-report.md`. Phase 4 has not been started.**
