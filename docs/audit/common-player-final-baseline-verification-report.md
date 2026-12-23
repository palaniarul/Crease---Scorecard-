# Common Player — Final Baseline Verification Report

**Date:** 2026-12-23  
**Status:** Verification Complete (Strictly Read-Only — **CP-1 not implemented**)  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`

---

## 1. GitHub Source of Truth & Workspace Sync

| Check | Status | Evidence |
| --- | --- | --- |
| Exact latest commit SHA on GitHub `main` | **BLOCKED** | `GIT_TERMINAL_PROMPT=0 git ls-remote https://github.com/palaniarul/Crease---Scorecard-.git HEAD main` failed with `fatal: could not read Username for 'https://github.com': terminal prompts disabled`. **No SHA fabricated.** |
| AI Studio workspace connected to GitHub repo | **NO (VERIFIED)** | No `.git` directory exists in `/app/applet` (`NO_GIT_DIR`), and `git config --list --show-origin` returned empty. |
| Workspace synchronized with GitHub `main` | **UNVERIFIED** | Cannot be verified without `.git` history and authenticated remote access. |
| Workspace-only / untracked artifacts present | **VERIFIED** | `.gitignore` ignores `dist/`, `build/`, `dev-dist/`, and `.playwright-cli/`. Locally, `dev-dist/` is empty; `.playwright-cli/` has 5 `.yml` snapshot files; `docs/audit/` contains 23 audit/investigation `.md` files (including `common-player-implementation-readiness-audit.md` and the two standalone PWA freeze reports). |

### Safest GitHub / AI Studio Synchronization Procedure
1. On an authenticated local machine or GitHub UI, record the exact `main` commit SHA (`git ls-remote origin main` or GitHub commits page).
2. Create a clean local verification clone of `https://github.com/palaniarul/Crease---Scorecard-` at `main`, check `git status` is clean, and create a feature branch (e.g. `feat/common-player-cp1`).
3. If developing from this AI Studio workspace, **re-import or sync the workspace explicitly from GitHub `main`** before editing, or diff exported source files (`src/`, `tests/`, `package.json`, `vite.config.ts`) against your verified `main` checkout before committing CP-1 changes.
4. Keep `.playwright-cli/`, `dev-dist/`, and any unapproved local audit docs excluded from the CP-1 branch unless intentionally committed separately.

---

## 2. Revalidated Workspace Baseline *(Workspace-Only Evidence)*

Remote GitHub checks remain **BLOCKED**; all results below are **VERIFIED against the local workspace only**:

| Check | Result | Details |
| --- | --- | --- |
| TypeScript check (`npx tsc --noEmit`) | **PASS** | Exit code `0`, 0 errors. |
| Full test suite (`npx tsx --test tests/*.test.ts`) | **PASS** | **46 suites, 163 tests, 0 failures, 0 skipped, 0 cancelled** (`4.84s`). |
| Production build (`npx vite build --outDir /tmp/crease-verify-dist --emptyOutDir`, temp dir deleted immediately) | **PASS** | `vite v8.4.4`, built in `812ms`, `PWA v2.0.0` (`generateSW`, 15 precache entries / `955.67 KiB`, generated `sw.js` & `workbox-0791036e.js`). No workspace files modified. |
| Package scripts (`package.json:6-13`) | **VERIFIED** | `dev`, `build`, `preview`, `clean`, `lint` (`tsc --noEmit`), `test` (`tsx --test tests/scoring.test.ts`). **Gap:** `npm test` runs only 1 of 12 test files. |
| Dexie schema version (`src/db/database.ts:94`) | **VERIFIED** | **Dexie v2** (native IndexedDB version `20`). |
| Backup schema version (`src/utils/backup.ts:30-31`) | **VERIFIED** | `LATEST_BACKUP_SCHEMA_VERSION = 3`, supported `[1, 2, 3]`. |

**Non-blocking build warnings observed:**
- `vite.config.ts:101:40` uses `__dirname` (future Vite native configLoader deprecation; recommends `import.meta.dirname`).
- Main JS bundle `index-Bq2pL_DR.js` is `903.57 kB` (`232.79 kB` gzip) — exceeds Vite's default 500 kB chunk warning threshold.

---

## 3. Approved Common Player Design Baseline

All 8 owner resolutions map cleanly to the proposed additive design:

1. **Max wickets frozen at innings start** → add optional `maxWicketsAtStart?: number` on `InningsStateMeta` (`src/types/cricket.ts:164`).
2. **Common Player may bat in both innings** → batting eligibility checks scope strictly to `(inningsNumber, battingSideId)`.
3. **Bowling quota applies per team** → quota counts legal balls per `(bowlerId, bowlingSideId)`, not match-wide.
4. **One unified match credit + separate team-wise credits** → keep `PlayerCareerStats.matches` deduplicated once per match; add team-wise breakdown keyed by `(playerId, teamSideId)` in CP-3.
5. **Casual and Team mode parity** → both modes share the same `MatchSide.id` + `commonPlayerIds` + `membershipHistory` model.
6. **Forced mid-over replacement requires explicit scorer selection & normal eligibility checks** → pure validation enforces active bowling-side membership, consecutive-over check, and per-team over cap (no silent auto-pick).
7. **Retain Dexie v2 initially; Backup schema v4** → optional fields inside existing `matches` and `deliveries` documents only; no IndexedDB upgrade risk.
8. **Existing overlapping matches untouched until explicit opt-in** → when `commonPlayerMode` is absent/`'none'` and `membershipHistory` is absent, strictly follow legacy `getMatchSidesForInnings()` without inferring CP status.

> **Transparency note:** No separate `D1–D6.15` specification document was found inside the workspace. If any detailed clause in D1–D6.15 adds constraints beyond the 8 resolutions above, please provide or confirm those specific constraints before CP-1 coding begins.

---

## 4. Remaining Blockers

1. **GitHub `main` commit SHA & workspace parity unverified** (remote auth blocked, no `.git` in workspace).
2. **Confirmation of any extra D1–D6.15 clauses** not summarized in items 1–8 above (if applicable).
3. *(Non-blocking)* `package.json` `"test"` script only executes `tests/scoring.test.ts` — keep running `npx tsx --test tests/*.test.ts` for full verification until updated.

---

## 5. Precise CP-1 Implementation Plan & Checklist *(Not Yet Started)*

### Scope (Pure Types + Pure Helpers + Unit Tests Only)
Zero UI changes, zero DB writes, zero Backup v4 changes yet (Backup v4 is CP-2).

### Files to Create / Change
- **Edit:** `src/types/cricket.ts`
  - Add `CommonPlayerMode = 'none' | 'explicit'`.
  - Add `MatchMembershipAction = 'add-side' | 'activate-side' | 'deactivate-side' | 'promote-common' | 'remove'`.
  - Add `MatchMembershipReason = 'common-player-setup' | 'mid-match-common-player' | 'forced-bowler-replacement' | 'injury' | 'manual'`.
  - Add `MatchMembershipEvent` (`id`, `playerId`, `sideId`, `action`, `effectiveFromSequence`, `reason?`, `recordedAt`).
  - Add optional `BowlerReplacementReason = 'common-player-switch' | 'injury' | 'manual'`.
  - Add optional fields on `Match` (`commonPlayerMode?`, `commonPlayerIds?`, `membershipHistory?`).
  - Add optional field on `InningsStateMeta` (`maxWicketsAtStart?`).
  - Add optional fields on `DeliveryEvent` (`battingSideId?`, `bowlingSideId?`, `bowlerReplacementReason?`).
- **Create:** `src/engine/commonPlayer.ts` *(pure functions, zero Dexie/React imports)*
  - `isCommonPlayerEnabled(match)`: `true` only when `match.commonPlayerMode === 'explicit'`.
  - `isCommonPlayerInMatch(match, playerId)`: checks explicit `commonPlayerIds` or `promote-common` / multi-side `membershipHistory` — **never** infers from legacy overlapping `sideA.playerIds`/`sideB.playerIds`.
  - `resolveDeliverySides(match, delivery)`: returns explicit `(battingSideId, bowlingSideId)` when present; falls back to legacy innings-level side mapping (`battingFirstSideId` / `sideA` / `sideB`) when absent.
  - `getActiveRosterForSideAtSequence(match, sideId, sequence)`: replays ordered `membershipHistory` entries with `effectiveFromSequence <= sequence` on top of base `MatchSide.playerIds`; returns deduplicated active player IDs (legacy fallback returns deduplicated `side.playerIds`).
  - `getFrozenMaxWickets(match, inningsNumber, fallbackMaxWickets)`: returns `inningsMeta[inningsNumber]?.maxWicketsAtStart` when valid, else falls back cleanly to caller's computed legacy max wickets.
  - `getBowlerLegalBallsForSide(deliveries, bowlerId, bowlingSideId, ...)`: counts legal balls bowled specifically for `bowlingSideId` (per-team quota support).
  - `validateCommonPlayerDeliveryEligibility(input)`: enforces that at `sequence`:
    - `strikerId`, `nonStrikerId` (when set), and incoming batter belong to active `battingSideId` roster and are distinct;
    - `bowlerId` and `fielderId` (when set) belong to active `bowlingSideId` roster;
    - no player simultaneously bats and bowls/fields on the same delivery;
    - batting participation check is scoped to `(inningsNumber, battingSideId)` so batting in both innings is permitted;
    - bowling replacement validation enforces explicit bowler selection plus `bowledPreviousOver` and per-team `maxOversPerBowler`.
  - `formatPlayerDisplayName(name, playerId, match)`: appends `' (CP)'` only for display when `isCommonPlayerInMatch(match, playerId)` is `true` (never mutates `Player.name`).
- **Create:** `tests/common-player-cp1.test.ts`
  - Legacy fallback tests (overlapping Team-mode match with no `commonPlayerMode` stays strictly legacy; `isCommonPlayerInMatch` returns `false`).
  - Sequence-boundary replay tests (`sequence <`, `===`, `>` `effectiveFromSequence`, multiple transitions, deduplication).
  - `resolveDeliverySides` explicit vs legacy fallback.
  - `getFrozenMaxWickets` honors `maxWicketsAtStart` even after mid-innings roster growth/shrink.
  - Eligibility rejection when same player acts as batter + bowler/fielder on the same ball.
  - Batting allowed in both innings for an explicit CP.
  - Per-team bowling quota counted independently for Side A vs Side B.
  - Forced mid-over replacement validation (requires explicit bowler, rejects previous-over bowler, rejects bowler at team quota).
  - `formatPlayerDisplayName` appends `' (CP)'` without mutating source name.

### CP-1 Acceptance Criteria
- [ ] Only `src/types/cricket.ts`, `src/engine/commonPlayer.ts`, and `tests/common-player-cp1.test.ts` are touched/created.
- [ ] Zero changes to Dexie schema, `src/utils/backup.ts`, `src/engine/scoring.ts`, or UI components.
- [ ] Zero inference/auto-migration of legacy overlapping matches.
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npx tsx --test tests/*.test.ts` passes all existing **163** tests plus all new CP-1 tests.
- [ ] Production build (`vite build`) succeeds with no new errors.

---

## 6. Explicit Read-Only Confirmation

During the verification turn itself:
- **No source files, test files, or configuration files were created, edited, or deleted.**
- **No database schemas or migrations were modified or executed.**
- **No dependencies were installed, upgraded, or removed.**
- **No Git branches, commits, or GitHub settings were modified.**
- **No Vercel settings or deployments were touched.**
- **No real user data or IndexedDB storage was accessed or modified.**
- **CP-1 implementation has not started.**

This Markdown report file (`docs/audit/common-player-final-baseline-verification-report.md`) was subsequently written solely in response to the user's explicit request to save the verification as a report.
