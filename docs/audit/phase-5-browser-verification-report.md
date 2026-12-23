# Crease Cricket Scorecard PWA — Phase 5 Browser Verification Report

**Date:** 2026-12-22  
**Scope:** Phase 5 browser verification only (`B5.5`, `B6.5`, innings-2 target calculation, external fielding penalty attribution)  
**Target URL:** `http://localhost:3000/` (running dev server, HTTP `200 OK`)  
**Browser Tool:** Headless Chromium via `playwright-cli` (disposable isolated session `p5verify`, closed after verification)  
**Database:** Fresh disposable `CreaseCricketDB` (native IndexedDB version `20` / Dexie v2; started at `0 matches · 0 teams · 0 players`)  
**Code Changes:** None (strict verification-only pass; Phase 6 not started)

> **Reference-file note:** The file `Crease_Cricket_Phase_5_Browser_Verification_Prompt.md` was not present in the repository workspace (`find` returned no matches). Verification was executed strictly against the complete checklist in the user prompt and the Phase 5 scope documented in `docs/audit/phase-5-implementation-report.md`.

---

## 1. Summary Verdict Table

| # | Check | Status | Key Observed Result |
| --- | --- | --- | --- |
| 1 | Unbeaten batting average and sorting | **PASS** | `Alex One` (`28` runs, `3` inn, `3` not outs, `0` dismissals) displayed `—` in both **History & Stats → Batting** and `PlayerProfileModal`; sorting by **Average** ordered `Ben Two (4.0)` → `Carl Three (2.0)` → `Alex One (—)`. |
| 2 | Zero-legal-ball bowling economy and sorting | **PASS** | `Finn Six` (`2` wides, `0.0` ov, `0-2`) displayed `—` for Economy in both **History & Stats → Bowling** and `PlayerProfileModal`; sorting by **economy** ordered `Dan Four (6.00)` → `Eli Five (18.86)` → `Finn Six (—)`. |
| 3 | Mixed balls-per-over equivalent overs and economy | **PASS** | `Dan Four` (`6` legal balls / `6` runs in 6-ball match + `8` legal balls / `6` runs in 8-ball match) displayed **`2.0 eq.`** overs and **`6.00`** Economy in **History & Stats → Bowling**, and **`Overs (eq.): 2.0`**, **`Economy: 6.00`** in `PlayerProfileModal`. |
| 4 | Abandoned-match (and 0-ball) exclusion | **PASS** | Abandoned match (`m_p5_abandoned` with 1 delivery: `+6` runs, `Alex One` caught by `Gus Seven`) and 0-ball match (`m_p5_empty`) were excluded from career totals: `Alex One` stayed at `3` matches, `28` runs, `3` not outs (`—` avg); `Gus Seven` stayed at `3` matches, `0` wickets, `0.0` overs, `0` catches. |
| 5 | Data & Backup delivery count | **PASS** | **Data & Settings → Local Database** displayed `5 Matches`, **`24 Ball Events`**, `2 Teams`, `7 Players` matching raw IndexedDB `count()`; after recording 1 live delivery, updated to **`25 Ball Events`**. IndexedDB spy recorded `store.count` (`query: null`), not `store.getAll`. |
| 6 | Live-scoring behavior and active-match query scoping | **PASS** | Opening `#/live/m_p5_pen_live` executed `index.getAll` on the `matchId` index (`0` `store.getAll` scans). Recording `1` live run executed 3× `index.getAll` on `matchId` (`0` `store.getAll`), updated score `5/0 → 6/0 (0.1 ov)`, `Need 6 off 12 → Need 5 off 11`, rotated strike (`Eli Five *`), updated bowler `Alex One` to `0-1 (0.1) Ec 6.0`, updated Recent Balls to `1 events saved`, and removed `Return to Innings Break`. |
| 7 | Innings-2 target calculation and external fielding penalty attribution | **PASS** | Innings 1 (`batRuns: 10`, `penaltyRuns: 5`, `penaltyAwardedTo: 'fielding'`) stayed at **`10/0 (0.1)`** (`Extras: 0`). Innings 2 showed **`Team Beta · Chasing 11`**, opened at **`5/0 (0.0)`**, **`Need 6 off 12 balls`**, **`Extras: 5 (wd 0, nb 0, b 0, lb 0, pen 5)`**, and bowler `Alex One` started at **`0-0 (0.0)`**. After `1` run, Live Scoring and Scorecard both agreed (`Team Alpha: 10/0`, `Team Beta: 6/0`, `pen 5`, `Alex One: 0-1 (0.1) Ec 6.0`). |

**Supplementary checks:**
- **Mobile viewport (`375×812`) on `#/stats`:** **PASS** (`scrollWidth: 375`, `innerWidth: 375`, `overflow: false`).
- **Console errors / warnings:** **PASS** (`0` errors, `0` warnings; only Vite/React DevTools `[INFO]` lines).
- **Existing user data safety:** **PASS** (isolated ephemeral `playwright-cli` session started empty at `0/0/0` and was closed cleanly).

---

## 2. Disposable Test Dataset

Seeded directly into the empty `p5verify` IndexedDB (`CreaseCricketDB`, version `20`):

- **Players (`7`):** `Alex One` (`p_a1`), `Ben Two` (`p_a2`), `Carl Three` (`p_a3`), `Dan Four` (`p_b1`), `Eli Five` (`p_b2`), `Finn Six` (`p_b3`), `Gus Seven` (`p_b4`).
- **Teams (`2`):** `Team Alpha` (`ALP`: `p_a1`, `p_a2`, `p_a3`), `Team Beta` (`BET`: `p_b1`, `p_b2`, `p_b3`, `p_b4`).
- **Matches (`5`) & Deliveries (`24` initial, `25` after Check 6):**
  1. `m_p5_6ball` (`completed`, **6 balls/over**, 3 ov, declared Inn 1, `14` deliveries):
     - `p_b1` → `p_a2`: `4`, then `bowled` (`p_a2` = `4` runs, `1` dismissal → Avg `4.0`).
     - `p_b1` → `p_a3`: `2`, `0`, `0`, `bowled` (`p_a3` = `2` runs, `1` dismissal → Avg `2.0`). (`p_b1`: `1.0 ov`, `6` runs, `2` wkts.)
     - `p_b2` → `p_a1`: `6`, `6`, `0`, `0`, `0`, `0`. (`p_b2`: `1.0 ov`, `12` runs, `0` wkts; `p_a1`: `12*`.)
     - `p_b3` → `p_a1`: `wide`, `wide` (`widePenalty: 1`, `extraRuns: 0` each → `0.0 ov`, `0` legal balls, `2` runs conceded).
  2. `m_p5_8ball` (`completed`, **8 balls/over**, 2 ov, declared Inn 1, `8` deliveries):
     - `p_b1` → `p_a1`: `2`, `2`, `2`, `0`, `0`, `0`, `0`, `0`. (`p_b1`: `1.0 ov` [8 legal balls], `6` runs, `0` wkts; `p_a1`: `6*`.)
  3. `m_p5_pen_live` (`live`, 6 balls/over, 2 ov, Inn 1 declared + Inn 2 open, `1` initial delivery):
     - Inn 1 seq 1: `p_b2` → `p_a1`: `batRuns: 10`, `penaltyRuns: 5`, `penaltyAwardedTo: 'fielding'`.
     - Inn 2 (`target: 11`): initially `0` deliveries; `1` run scored live during Check 6 (`p_a1` → `p_b1`).
  4. `m_p5_abandoned` (`abandoned`, `result: { type: 'abandoned', summary: 'Match abandoned due to rain' }`, `1` delivery):
     - `p_b4` → `p_a1`: `batRuns: 6`, `wicket: { dismissalType: 'caught', dismissedPlayerId: 'p_a1', fielderId: 'p_b4' }`.
  5. `m_p5_empty` (`live`, 6 balls/over, 2 ov, `0` deliveries).

Expected raw IndexedDB counts verified after reload:
```json
{ "version": 20, "players": 7, "teams": 2, "matches": 5, "deliveries": 24 }
```

---

## 3. Detailed Observed Results by Check

### Check 1 — Unbeaten Batting Average and Sorting (**PASS**)
- **Default (`Runs` sort) on `#/stats` → Batting:**
  1. `Alex One` — M `3`, Inn `3`, Runs `28`, HS `12*`, Avg **`—`**, SR `186.7`
  2. `Ben Two` — M `3`, Inn `1`, Runs `4`, HS `4`, Avg **`4.0`**, SR `200.0`
  3. `Carl Three` — M `3`, Inn `1`, Runs `2`, HS `2`, Avg **`2.0`**, SR `50.0`
- **Sorted by `Average`:**
  1. `Ben Two` (`4.0`)
  2. `Carl Three` (`2.0`)
  3. `Alex One` (`—`) — unbeaten batter placed below dismissed batters despite highest runs (`28`).
- **`Alex One` `PlayerProfileModal`:** `Runs: 28`, `Matches: 3`, `Highest: 12*`, `Average: —`, `Strike Rate: 186.7`, `4s / 6s: 0/2`, `Not Outs: 3`.

### Check 2 — Zero-Legal-Ball Bowling Economy and Sorting (**PASS**)
- **Default (`wickets` sort) on `#/stats` → Bowling:**
  1. `Dan Four` — Inn `2`, O `2.0 eq.`, W `2`, Best `2-6`, Econ `6.00`, Avg `6.0`
  2. `Finn Six` — Inn `1`, O `0.0`, W `0`, Best `0-2`, Econ **`—`**, Avg `—`
  3. `Eli Five` — Inn `2`, O `1.1`, W `0`, Best `0-10`, Econ `18.86`, Avg `—`
- **Sorted by `economy`:**
  1. `Dan Four` (`6.00`)
  2. `Eli Five` (`18.86`)
  3. `Finn Six` (`—`) — 0-legal-ball bowler pushed to bottom rather than ranked #1 as `0.00`.
- **`Finn Six` `PlayerProfileModal`:** `Wickets: 0`, `Overs: 0.0`, `Best: 0-2`, `Economy: —`, `Bowl Avg: —`.

### Check 3 — Mixed Balls-Per-Over Equivalent Overs and Economy (**PASS**)
- `Dan Four` bowled `6/6 = 1.0` over (`6` runs) in `m_p5_6ball` and `8/8 = 1.0` over (`6` runs) in `m_p5_8ball` (total `14` legal balls, `12` runs conceded).
- **Exact formula check:** `equivalentOvers = 2.0`, `economy = 12 / 2.0 = 6.00` (distinct from naive 6-ball `12 / (14/6) = 5.14`).
- **Observed in `History & Stats → Bowling`:** `O: 2.0 eq.`, `Econ: 6.00`, `W: 2`, `Best: 2-6`, `Avg: 6.0`.
- **Observed in `Dan Four` `PlayerProfileModal`:** `Overs (eq.): 2.0`, `Economy: 6.00`, `Matches: 3`.
- Also verified single-format `Eli Five` (`6` + `1` = `7` legal balls in 6-ball matches, `12 + 10 = 22` runs): `O: 1.1` (no `eq.` label), `Econ: 18.86` (`22 / (7/6) = 18.857...`), `Best: 0-10` (improved over `0-12` in match 1).

### Check 4 — Abandoned-Match (and 0-Ball) Exclusion (**PASS**)
- **Match History (`#/stats`):** All 5 matches visible in history with `P5 Abandoned With Ball` displaying `Match abandoned due to rain`.
- **Career stats exclusion:**
  - `Alex One` showed `3` matches (not `4` or `5`), `28` runs (not `34` from abandoned match), `3` not outs / `—` average (caught dismissal in abandoned match excluded).
  - `Gus Seven` (only active in abandoned match: took the caught dismissal and bowled the delivery) showed `0 runs · 0 wkts` on **Players**, and `PlayerProfileModal` showed `Matches: 3`, `Wickets: 0`, `Overs: 0.0`, `Best: —`, `Economy: —`, `Bowl Avg: —`, `Catches: 0`.
  - `Ben Two`, `Carl Three`, `Dan Four`, and `Finn Six` all showed `Matches: 3` (excluding both `m_p5_abandoned` and `m_p5_empty`).

### Check 5 — Data & Backup Delivery Count (**PASS**)
- Before live ball (`#/data`): `Local Database` showed `5 Matches`, **`24 Ball Events`**, `2 Teams`, `7 Players`.
- IndexedDB spy recorded `{ op: "store.count", query: null }` on `deliveries` (no `store.getAll`).
- After recording 1 live delivery in Check 6 (`#/data`): `Local Database` updated to **`25 Ball Events`**.

### Check 6 — Live-Scoring Behavior and Active-Match Query Scoping (**PASS**)
Read-only spies were attached to `IDBObjectStore.prototype.{getAll,count,openCursor}` and `IDBIndex.prototype.{getAll,openCursor}` filtered to `deliveries`:
- **Entering `#/live/m_p5_pen_live`:**
  ```json
  [{ "op": "index.getAll", "index": "matchId", "key": {} }]
  ```
  (Zero `store.getAll` full-table scans.)
- **Recording `1` run via live keypad (`click` on `1`):**
  ```json
  [
    { "op": "index.getAll", "index": "matchId", "key": {} },
    { "op": "index.getAll", "index": "matchId", "key": {} },
    { "op": "index.getAll", "index": "matchId", "key": {} }
  ]
  ```
  (Zero `store.getAll` full-table scans.)
- **Control spy check (`#/stats`):**
  ```json
  [{ "op": "store.getAll", "key": { "query": null, "direction": "next" } }]
  ```
  Confirms the spy accurately detects full-table scans when a view (`#/stats`) intentionally loads all deliveries for career stats.
- **Note on spy key serialization:** Because Dexie passes a wrapped query object around the `IDBKeyRange` to `IDBIndex.getAll`, the spy logged `{ "op": "index.getAll", "index": "matchId", "key": { "query": {}, "direction": "next" } }` rather than printing the inner `IDBKeyRange` string value. Combined with `src/App.tsx`'s `db.deliveries.where('matchId').equals(activeMatchId).toArray()` and the observed UI state showing strictly `m_p5_pen_live` deliveries (`0` before ball 1, `1 events saved` after ball 1), active-match `matchId` index scoping is confirmed.
- **Live scoring UI update after tapping `1`:**
  - `5/0 (0.0)` → **`6/0 (0.1 of 2.0 ov)`**, `CRR 36.00`, `This ov: 1`.
  - `Need 6 off 12 balls` / `RRR 3.00` → **`Need 5 off 11 balls`** / `RRR 2.73`.
  - `Eli Five *` rotated onto strike (`0 (0)`); `Dan Four` moved to non-striker (`1 (1) · 100.0`).
  - `Alex One` updated from `0-0 (0.0) Ec 0.0` → **`0-1 (0.1) Ec 6.0`**.
  - Recent Balls updated from `0 events saved` → **`1 events saved`** (`0.1 1 A1 to B1 6/0`).
  - `Return to Innings Break` button disappeared immediately once delivery #1 was saved.

### Check 7 — Innings-2 Target Calculation and External Fielding Penalty Attribution (**PASS**)
- **1st innings (`Team Alpha`, via `#/scorecard/m_p5_pen_live` → `ALP (10/0)`):**
  - `Alex One* not out`: `10 (1)`, `SR 1000.0`
  - `Extras`: **`0 (wd 0, nb 0, b 0, lb 0)`** (5 fielding penalty runs NOT added to Team Alpha's total)
  - Total: **`10/0 (0.1)`** → Target `10 + 1 = 11`.
- **2nd innings before ball 1 (`#/live/m_p5_pen_live`):**
  - Header: **`Team Beta · Chasing 11`**
  - Scoreboard: **`5/0 (0.0 of 2.0 ov)`**
  - Chase line: **`Need 6 off 12 balls`**, `RRR 3.00`
  - Extras: **`Extras: 5 (wd 0, nb 0, b 0, lb 0, pen 5)`**
  - Bowler `Alex One`: **`0-0 (0.0) Ec 0.0`** (external penalty runs NOT charged to bowler)
- **2nd innings after ball 1 (`1` run, `#/scorecard/m_p5_pen_live` → `BET (6/0)`):**
  - Batting: `Dan Four* 1 (1)`, `Eli Five* 0 (0)`
  - Extras: **`5 (wd 0, nb 0, b 0, lb 0, pen 5)`**
  - Total: **`6/0 (0.1 ov)`**
  - Bowling (`Team Alpha`): `Alex One` — `0.1 ov`, `0 M`, **`1 R`**, `0 W`, **`Econ 6.00`**
  - Partnership (`B1 & B2`): `1 (1)` (excludes the 5 external penalty runs)
  - Career bowling check for `Eli Five` (who bowled the Inn 1 delivery carrying the fielding penalty): `12 + 10 = 22` runs conceded (`Econ 18.86`, `Best 0-10`), confirming the 5 fielding penalty runs did NOT inflate `Eli Five`'s `runsConceded`.

---

## 4. Defects Discovered & Code Observations

- **Functional defects found:** None (`0` failures across all 7 checks).
- **Non-blocking minor observation:** In `History & Stats → Match History`, completed matches display `result.summary` (`P5 6-Ball Completed` here only because our synthetic seed used that string); live UI matches display their natural generated summaries.
- **Console health:** `0` errors, `0` warnings throughout the entire browser run (only React DevTools info messages).

---

## 5. Boundary & Cleanup Confirmation

- Disposable browser session `p5verify` was closed cleanly; no user databases or existing data were modified.
- No application source files, test files, schemas, or dependencies were modified.
- **Phase 6 has not been started.** Verification is complete and stopped after saving this report.
