# Common Player — Implementation Readiness Audit

**Date:** 2026-12-23  
**Status:** Complete (Read-Only Audit — **No implementation started**)  
**Target Repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Audit Scope:** GitHub `main` baseline check + full AI Studio workspace inspection for Common Player readiness.

---

## 1. Verified Baseline and Evidence

Findings are explicitly separated between **remote GitHub evidence** and **workspace-only evidence**, labeled as **VERIFIED**, **REPORTED**, **UNVERIFIED**, or **BLOCKED**.

| Item | Status | Evidence Source | Notes |
| --- | --- | --- | --- |
| Remote repository branch & latest commit (`main`) | **BLOCKED** | Remote GitHub | `git ls-remote https://github.com/palaniarul/Crease---Scorecard-.git HEAD main` failed with `fatal: could not read Username for 'https://github.com': No such device or address`. No authenticated GitHub access is available in this environment. |
| Workspace synchronization with GitHub `main` | **UNVERIFIED** | Workspace / Remote | No `.git` directory exists in `/app/applet` (`NO_GIT_DIR`). Workspace code **cannot** be assumed identical to GitHub `main`. |
| Prior external snapshot delta | **REPORTED** | Session snapshot metadata | Earlier session metadata reported `.gitignore` modified and `dev-dist/sw.js`, `dev-dist/workbox-0791036e.js`, `dev-dist/workbox-afac4cd2.js` deleted in another session; root listing still shows a `dev-dist/` directory (not modified or inspected further during this audit). |
| Workspace TypeScript typecheck (`npx tsc --noEmit`) | **VERIFIED (PASS)** | Workspace-only | Exited with **0 errors**. |
| Workspace test suite (`npx tsx --test tests/*.test.ts`) | **VERIFIED (PASS)** | Workspace-only | **46 suites, 163 tests, 0 failures, 0 skipped, 0 cancelled** across all 12 test files (`backup`, `phase4a`, `phase4b`, `phase4cd-edit-intent`, `phase4cd-match-rules-ui`, `phase4cd-reconstruction`, `phase4cd-rules`, `phase4d`, `phase5`, `phase6`, `recovery`, `scoring`). |
| `package.json` `"test"` script coverage | **VERIFIED (GAP)** | Workspace-only | `"test"` runs only `tests/scoring.test.ts` rather than all 12 test files (`tests/*.test.ts`). |
| Production build (`vite build`) | **UNVERIFIED** | Workspace-only | Intentionally **not** executed during this read-only audit because it writes build artifacts to `dist/`. |
| Database schema & version | **VERIFIED** | Workspace-only | `CreaseCricketDB` via Dexie `4.4.7` at **Schema v2** (native IndexedDB version `20`). |
| Backup JSON schema | **VERIFIED** | Workspace-only | `LATEST_BACKUP_SCHEMA_VERSION = 3`, `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3]` (`src/utils/backup.ts:30-31`). |

> **Gate before coding:** Confirm the exact commit SHA on GitHub `main` and synchronize/branch from verified `main` before starting Common Player implementation.

---

## 2. Current Architecture (Workspace-Only Evidence)

### Storage & Backup
- **Dexie `CreaseCricketDB` (`src/db/database.ts:75-133`):**
  - **v1 stores:** `players`, `teams`, `matches`, `deliveries`.
  - **v2 stores (current):** adds `updatedAt` indexes on `players`/`teams`; adds `createdAt` on `matches`; adds `[matchId+inningsNumber+sequence]`, `strikerId`, `bowlerId` on `deliveries`; adds `settings: 'key'`. Upgrade hook backfills missing `updatedAt` on `players` and `teams` (`src/db/database.ts:102-116`).
  - **Tab/version safety:** Already registers `blocked` and `versionchange` handlers (`src/db/database.ts:118-131`) emitting `StorageIssue` notices to the UI.
- **Backup & Restore (`src/utils/backup.ts`, `src/db/database.ts:265-391`):**
  - `exportBackupPayload()` exports raw records at `schemaVersion: 3` and strips derived `isFreeHit` (`src/db/database.ts:273-284`).
  - `previewBackupRestore()` / `restoreBackupPayload()` run inside Dexie `r` / `rw` transactions across `[players, teams, matches, deliveries]`, enforcing referential integrity, pure-append conflict checks for local-only matches (`src/utils/backup.ts:1306-1384`), and refreshing match summaries via `refreshMatchSummary` (`src/db/database.ts:374-376`).
  - **Important caveat:** Validators strip unrecognized fields rather than rejecting them—so any new Common Player fields **must** be accompanied by a Backup schema bump (`v4`) or older/current parsers will silently drop them on import/restore.

### Domain Model (`src/types/cricket.ts`)
- **No Common Player concept exists anywhere in types, DB, engine, or UI.**
- `Team.playerIds: string[]` (`src/types/cricket.ts:31`) is a mutable current roster. Assigning the same `playerId` to multiple teams is already allowed in `TeamsView.tsx` with no indicator or warning.
- `MatchSide.playerIds: string[]` (`src/types/cricket.ts:84`) snapshots roster IDs at match creation, with **no effective-sequence membership history**, **no Common Player flag/metadata**, and **no mid-match roster change API**.
- `DeliveryEvent` (`src/types/cricket.ts:116-162`) stores `sequence` (monotonic per match, 1, 2, 3…), `strikerId`, `nonStrikerId`, `bowlerId`, optional `manualBowler`, and `wicket` (`dismissedPlayerId`, `fielderId`, `nextBatterId`). It has **no explicit `battingSideId` or `bowlingSideId` attribution**.

### Scoring, Stats & Reconstruction Engine (`src/engine/scoring.ts`)
- All innings calculations, bowling/batting attribution, and UI selectors derive batting and bowling sides implicitly from the innings level via `getMatchSidesForInnings(match, inningsNumber)` (`src/engine/scoring.ts:1304-1317`).
- `computeInnings()` (`src/engine/scoring.ts:723-724`) deduplicates `battingSide.playerIds` per side, but does **not** check cross-side overlap or sequence-scoped active eligibility.
- `OverSummary.bowlerIds?: string[]` (`src/types/cricket.ts:283`) and `computeInnings()` (`src/engine/scoring.ts:1138-1150`) already support multiple bowlers sharing an over (withholding maidens) and `DeliveryEvent.manualBowler` marks explicit bowler selection.
- `reconstructInningsDeliveries()` (`src/engine/scoring.ts:1850-2405`) replays deliveries respecting `manualBowler` and legacy mid-over changes, **but has zero awareness** of changing squad membership, team attribution, or Common Player eligibility across delivery sequences.
- `computeAllPlayerCareerStats()` (`src/engine/scoring.ts:1431-1434`) deduplicates `seenPlayers = new Set([...sideA, ...sideB])` so a shared player's `matches` count increments once—**good for unified totals**, **but zero team-wise breakdown exists** (`PlayerTeamStats` does not exist).

### Existing Behavior When a Player Appears on Both Sides Today
- **Casual mode (`src/components/MatchSetupView.tsx:154-162`, `614-625`):** Explicitly prevents a player from being on both sides (auto-removes from the other side and dims `inOther ? 'opacity-40'`).
- **Team mode (`src/components/MatchSetupView.tsx:74-98`):** If two saved teams already share a `playerId`, match creation **silently copies the same `playerId` into both `sideA.playerIds` and `sideB.playerIds`** with no warning, no CP metadata, and no eligibility guardrails.

---

## 3. Files & Components Affected (Workflow Map)

| Workflow | Primary Files / Lines | Current Gap for Common Player | Change Impact |
| --- | --- | --- | --- |
| **Player creation & editing** | `src/components/PlayersView.tsx` | No awareness of multi-team membership or `"(CP)"` display context. Deleting a player (`:120-135`) removes from `db.players` and `db.teams.playerIds` while leaving historical IDs in matches/deliveries. | Low–Medium |
| **Team creation & roster management** | `src/components/TeamsView.tsx` | Allows same `playerId` across multiple teams (`:82-84`) with no warning or shared-player indicator. Team deletion (`:136-140`) does not check match references. | Low–Medium |
| **New match setup** | `src/components/MatchSetupView.tsx` (`:74-98`, `:154-162`, `:614-625`, `:822-866`) | Casual mode blocks overlap; Team mode silently copies overlap with no CP metadata. Openers dropdowns list raw `battingFirstSide.playerIds` / `bowlingFirstSide.playerIds`. | High |
| **Batter selection (live & 2nd innings)** | `src/components/LiveScoringView.tsx` (`:1696-1732`, incoming batter sheet) | Lists raw `activeSides.battingSide.playerIds`; no active-eligibility check for a CP currently assigned to the opposing side or already batting/bowling. | High |
| **Bowler selection & forced mid-over replacement** | `src/components/LiveScoringView.tsx` (`:2298-2332`), `src/utils/scoringUi.ts` | Lists raw `activeSides.bowlingSide.playerIds`; `bowledPrevOver`/`hitCap` only dim (`opacity-50`) without hard blocking. No structured forced mid-over bowler replacement event or reason when a CP switches sides mid-over. | High |
| **Live scoring & write transaction** | `src/components/LiveScoringView.tsx` (`:326-385`) | `recordDelivery` atomically locks `[db.matches, db.deliveries]`. Needs to write explicit `battingSideId`/`bowlingSideId` on new deliveries and validate active eligibility against `match.membershipHistory`. | High |
| **Mid-match player changes** | *(New workflow)* + `src/components/LiveScoringView.tsx`, `src/db/database.ts` | No UI or DB API exists to introduce a Common Player, move/assign active side, or record an effective-sequence membership transition during a live match. | High |
| **Innings transitions** | `src/components/LiveScoringView.tsx` (`:1696-1732`), `src/engine/scoring.ts` (`:1304-1317`) | 2nd-innings opener pickers assume fixed innings-level sides and do not surface `"(CP)"` or confirm active side assignments. | Medium–High |
| **Scorecards & text summary** | `src/components/ScorecardView.tsx` (`:24-541`), `src/engine/scoring.ts` (`:1559-1589`) | Renders strictly by `activeSides` with no `"(CP)"` display indicator, no explicit per-delivery side check, and raw ID fallback in `Did not bat:` (`:296`). | Medium |
| **Player profiles** | `src/components/PlayerProfileModal.tsx` (`:1-128`) | Unified totals only; no team-wise breakdown and no `"(CP)"` match context indicator. | Medium |
| **History, career & team-wise stats** | `src/components/HistoryStatsView.tsx` (`:1-300`), `src/engine/scoring.ts` (`:1431-1434`) | Deduplicates match count across both sides (good), but has zero team-wise stats aggregation or `"(CP)"` badges. | High |
| **Match correction (Edit / Delete delivery)** | `src/components/EditDeliveryModal.tsx` (`:572, 598, 616, 725, 746`), `src/engine/scoring.ts` (`:1850-2405`) | All 5 player selectors (`Bowler`, `Striker`, `Non-striker`, `Fielder / keeper`, `Incoming batter`) pull raw `sides.battingSide.playerIds` / `sides.bowlingSide.playerIds`. Replay/reconstruction has no awareness of sequence-scoped membership or attribution changes. | High |
| **Match deletion & Dashboard cards** | `src/components/DashboardView.tsx` (`:59-66`, `:101-396`) | Deletes match + deliveries atomically (no `try/catch`). Match summary cards unaffected unless displaying CP badge/summary count. | Low |
| **Backup / Restore & Schema** | `src/db/database.ts` (`:75-133`, `:265-391`), `src/utils/backup.ts` (`:30-31`, `:515`, `:1300-1419`) | Must support Backup v4 serialization/validation while staying read-compatible with v1–v3; `validateMatchSide` currently allows duplicate IDs inside `playerIds` and overlapping IDs across sides without CP metadata. | High |

---

## 4. Recommended Database & Data-Model Design

### Core Design Principle: Additive, Match-Scoped, Sequence-Anchored
Store match-time membership history **inside the match snapshot** (never reading mutable `db.teams` during scoring or stats replay). Anchor every membership event to **match-level delivery `sequence`** (monotonic 1, 2, 3…), **never** wall-clock timestamps (which are vulnerable to clock skew and non-deterministic during edit/delete reconstruction).

### Recommended Schema Additions (All Optional for Zero-Break Compatibility)

1. **`Match` (`src/types/cricket.ts`)**
   - `commonPlayerMode?: 'none' | 'explicit'` — Defaults to `'none'` for all existing/legacy matches.
   - `commonPlayerIds?: string[]` — Explicit declaration of players participating as Common Players in this match (UI displays `"(CP)"` derived from this/membership history; **never** mutate `Player.name`).
   - `membershipHistory?: MatchMembershipEvent[]` — Ordered append-only log scoped to this match:
     - `id: string`
     - `playerId: string`
     - `sideId: string`
     - `action: 'add-side' | 'activate-side' | 'deactivate-side' | 'promote-common' | 'remove'`
     - `effectiveFromSequence: number` (applies to deliveries with `sequence >= effectiveFromSequence`)
     - `reason?: 'common-player-setup' | 'mid-match-common-player' | 'forced-bowler-replacement' | 'injury' | 'manual'`
     - `recordedAt: number` (audit metadata only; never used for ordering)

2. **`DeliveryEvent` (`src/types/cricket.ts`)**
   - `battingSideId?: string` — Immutable attribution written at delivery creation time.
   - `bowlingSideId?: string` — Immutable attribution written at delivery creation time.
   - `bowlerReplacementReason?: 'common-player-switch' | 'injury' | 'manual'` — Optional structured metadata when `manualBowler === true` replaces an incomplete-over bowler mid-over.
   - *Legacy fallback:* When `battingSideId` / `bowlingSideId` are absent, all engine functions fall back to `getMatchSidesForInnings(match, inningsNumber)`.

3. **Pure Derived Display Helper (No DB Storage)**
   - `formatPlayerDisplayName(name, playerId, matchOrContext)` appends ` (CP)` strictly for display in scorecards, live scoring, pickers, and text summaries when `playerId` is a Common Player in that match. `Player.name` in `db.players` stays untouched.

4. **Dexie Schema Decision: Keep Dexie v2 vs Bump to v3**
   - **Recommended:** **Stay on Dexie v2** initially if no new tables or indexes are required—all new fields are optional properties inside existing `matches` and `deliveries` documents, eliminating IndexedDB `versionchange` / `blocked` upgrade risk on installed Android standalone PWAs.
   - Only bump to **Dexie v3** (additive only, never renaming/dropping stores) if querying membership events independently across matches ever becomes necessary.
   - **Backup Schema:** Bump `LATEST_BACKUP_SCHEMA_VERSION` from `3` → **`4`**, keeping `SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4]`. Omit new optional properties when absent on legacy matches so legacy exports remain clean.

---

## 5. Recommended Implementation Sequence

1. **Prerequisite — Baseline & Test Harness Alignment**
   - Confirm GitHub `main` SHA, branch cleanly off verified `main`, and consider expanding `package.json` `"test"` (or adding `"test:all"`) to run all 12 test files (`tests/*.test.ts`).
2. **Phase CP-1 — Pure Domain Types & Eligibility Helpers**
   - Add optional CP types on `Match` and `DeliveryEvent`, pure helper functions for:
     - `isCommonPlayerInMatch(match, playerId)`
     - `getActiveRosterForSideAtSequence(match, sideId, sequence)`
     - `resolveDeliverySides(match, delivery)` (explicit field first, legacy fallback second)
     - `validateDeliveryParticipantEligibility(...)` (prevents same player simultaneously batting and bowling/fielding on a ball)
     - `formatPlayerDisplayName(..., isCP)` (display-only `"(CP)"`)
3. **Phase CP-2 — Backup Schema v4 Validation & Round-Trip**
   - Update `src/utils/backup.ts` to validate optional `commonPlayerMode`, `commonPlayerIds`, `membershipHistory`, `battingSideId`, `bowlingSideId`, and `bowlerReplacementReason` (including referential integrity checks and rejecting malformed/duplicate sequence entries). Keep v1/v2/v3 read compatibility intact.
4. **Phase CP-3 — Scoring, Stats & Reconstruction Engine**
   - Update `computeInnings()` to use `resolveDeliverySides()` and CP eligibility checks.
   - Extend `computeAllPlayerCareerStats()` to produce **both** unified career totals (matches counted once) **and** team-wise breakdown (`byTeam` / `bySide`).
   - Update `reconstructInningsDeliveries()` to respect sequence-scoped `membershipHistory` and flag conflicts cleanly when an edit/delete places a CP on an ineligible side or orphans a bowler mid-over.
   - Update `buildMatchTextSummary()` with display-only `"(CP)"`.
5. **Phase CP-4 — Match Setup & Live Scoring Workflows**
   - Support explicit CP selection in **both** Casual mode and Team mode in `MatchSetupView.tsx` (removing silent Team-mode overlap copying; requiring explicit CP opt-in).
   - Add mid-match "Add / Switch Common Player" workflow in `LiveScoringView.tsx` writing `membershipHistory` anchored to `nextSequence` inside the same Dexie `rw` transaction on `[db.matches, db.deliveries]`.
   - Write explicit `battingSideId`/`bowlingSideId` on every new delivery in `recordDelivery`.
   - Add structured **forced mid-over bowler replacement** flow when the current bowler switches active side mid-over (or leaves eligibility), preserving partial-over maiden withholding (`OverSummary.bowlerIds`).
   - Update 2nd-innings opener selectors and batter/bowler sheets to filter by active eligibility and display `"(CP)"`.
6. **Phase CP-5 — Edit Delivery, Scorecard, Profiles & UI Indicators**
   - Update `EditDeliveryModal.tsx` selectors (`:572, 598, 616, 725, 746`) to resolve eligible players at `targetBall.sequence`.
   - Add display-only `"(CP)"` indicators in `ScorecardView.tsx`, `LiveScoringView.tsx`, `PlayerProfileModal.tsx`, and `HistoryStatsView.tsx`.
   - Render team-wise career stats in `PlayerProfileModal.tsx` and `HistoryStatsView.tsx`.
   - Add subtle multi-team indicator in `TeamsView.tsx` and reference guardrails for deleting teams/players in `TeamsView.tsx` / `PlayersView.tsx`.
7. **Phase CP-6 — Comprehensive Regression Verification**
   - Execute full TypeScript check, all test suites (existing 163 + new CP suite), production `vite build`, and targeted manual smoke checks before merging.

---

## 6. Regression Test Strategy

- **Unit & Engine Tests (new `tests/common-player.test.ts`):**
  - Sequence-scoped membership resolution across pre-change, transition boundary, and post-change deliveries (including edits/deletes changing delivery count).
  - Explicit `battingSideId`/`bowlingSideId` attribution vs legacy fallback on matches without those fields.
  - Hard prevention of a CP simultaneously acting as striker/non-striker and bowler/fielder on the same delivery.
  - Forced mid-over bowler replacement triggered by CP switch: confirms partial over attribution, `OverSummary.bowlerIds`, maiden withholding, and consecutive-over rules.
  - Reconstruction (`reconstructInningsDeliveries`) across CP transition boundaries: editing or deleting deliveries before/after `effectiveFromSequence`.
  - Unified vs team-wise career stats: shared player's `matches` count increments once globally; batting/bowling/fielding stats accurately split by team/side.
  - Display helper appends `"(CP)"` without mutating stored `Player.name`.
- **Backup & Compatibility Tests (extend `tests/backup.test.ts`):**
  - Import existing v1, v2, and v3 fixtures unchanged and verify identical scorecard output.
  - Round-trip export/import of v4 backups containing `membershipHistory`, `commonPlayerIds`, and explicit delivery attribution.
  - Merge/replace conflict handling when local match has CP events and incoming backup omits or conflicts on sequence.
  - Reject invalid `membershipHistory` entries (unknown `playerId`/`sideId`, non-positive `effectiveFromSequence`, duplicate/contradictory events).
- **Backward Compatibility Suite:**
  - All existing **46 suites / 163 tests** must remain green with zero fixture edits.

---

## 7. Migration and Rollback Strategy

- **Zero Destructive Migration:** No table drops, no column renames, no rewriting of historical `matches` or `deliveries`, and **no auto-merging** of existing duplicate player records.
- **Historical Matches Preserved As-Is:** Completed matches without `commonPlayerMode` / `membershipHistory` / `battingSideId` / `bowlingSideId` continue reading through the exact existing `getMatchSidesForInnings()` path.
- **Explicit Opt-In for Ongoing Matches:** Introducing a CP into an existing live match appends a `membershipHistory` record starting at `nextSequence`; prior balls remain untouched.
- **Pre-Release Safety:** Recommend users export a JSON backup before using CP features in production.
- **Rollback Plan:**
  - If an issue is discovered before CP matches are created: simple code revert restores exact prior behavior with **zero DB rollback** (especially if Dexie remains on v2).
  - If CP matches already exist when rolling back code: legacy code would ignore optional fields and fall back to innings-level sides, **mis-attributing CP deliveries**—therefore flag/tag the release cleanly and keep Backup v4 exports available. Never run destructive IndexedDB downgrades.

---

## 8. Risks, Dependencies & Unresolved Decisions

### Key Technical Risks
1. **Attribution drift on silent Team-mode overlap:** Existing matches created in Team mode where two teams shared a `playerId` already silently contain overlapping IDs in `sideA.playerIds` and `sideB.playerIds`. Do **not** auto-classify these retroactively without explicit user action or migration rule.
2. **Reconstruction complexity:** `reconstructInningsDeliveries()` (`src/engine/scoring.ts:1850-2405`) is already the most complex module in the codebase; layering sequence-scoped roster rules requires careful boundary tests so editing/deleting ball `N` never silently invalidates a bowler switch at ball `N+1`.
3. **Standalone PWA first-delivery freeze (separate issue):** Previously investigated intermittent Android standalone PWA scoring freeze remains **separate from Common Player scope**, but adding extra reads/writes on the first-delivery hot path (`src/components/LiveScoringView.tsx:326-385`) must keep transactions minimal (`[db.matches, db.deliveries]` only, zero extra Dexie table locks).
4. **Backup silent-strip behavior:** Older/unupdated backup validators silently strip unknown properties. Backup v4 validation must ship **before** UI writes any CP fields.
5. **Unverified GitHub `main` sync:** Implementation cannot safely begin until remote `main` commit hash and workspace parity are confirmed.
6. **Hard-blocking vs dimming bowlers:** `src/components/LiveScoringView.tsx:2298-2332` currently only dims `bowledPrevOver`/`hitCap` (`opacity-50`). Deciding whether CP eligibility is a hard block vs warning needs consistency.

### Unresolved Product / Domain Decisions (Required Before Coding)
1. **Max wickets / all-out calculation:** When a CP is added to both teams (or switches active side mid-innings), how is `maxWickets` calculated—distinct players ever active for the batting side, active roster size at that moment, or `side.playerIds.length - 1`?
2. **Can a CP bat in both innings of the same match?** (Allowed explicitly as part of Common Player, or prohibited in one innings if already batted in the other?)
3. **Bowling over cap (`maxOversPerBowler`):** Does a CP's bowling quota apply **per team** (separate cap for Team A and Team B) or **unified** across the entire match?
4. **Unified `Matches` count:** Confirm a CP playing for both sides in one match counts as **1 match** in overall career stats (current behavior via `seenPlayers` Set) and **1 match per team** in team-wise stats (or attributed differently).
5. **Mid-match Team-mode vs Casual-mode parity:** Should CP creation/switching be allowed identically in both Team mode and Casual mode, and should Team-mode setup prompt to mark overlapping saved-team players as `(CP)` or force removing from one side first?
6. **Forced mid-over bowler replacement UX:** When a CP currently bowling an incomplete over switches to the batting side, should replacement be enforced immediately inside a single atomic flow before scoring continues, and must the replacement bowler satisfy consecutive-over / over-cap restrictions?
7. **Dexie schema version:** Confirm preference for **keeping Dexie v2** (optional fields inside existing stores + Backup v4) vs bumping to Dexie v3.
8. **Retroactive handling of existing overlapping Team-mode matches:** Confirm they remain strictly untouched (`commonPlayerMode: undefined`) until explicitly opted in.

---

## 9. Explicit Read-Only Confirmation

During the audit itself:
- **No source files, test files, or configuration files were created, edited, or deleted.**
- **No database schemas or migrations were modified or executed.**
- **No dependencies were installed, upgraded, or removed.**
- **No Git branches, commits, or GitHub repository settings were modified.**
- **No Vercel settings or deployments were touched.**
- **No real user match data or browser IndexedDB storage was accessed or modified.**

This Markdown report file (`docs/audit/common-player-implementation-readiness-audit.md`) was subsequently written solely in response to the user's explicit request to save the audit as a report.
