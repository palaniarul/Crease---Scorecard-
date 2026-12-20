# Phase 2 Browser Smoke-Test Verification Report

**Project:** Crease Cricket Scorecard PWA  
**Target URL:** `http://127.0.0.1:3000` (existing dev server)  
**Browser:** Chromium headless shell via `playwright-cli` (`crease-smoke` isolated session)  
**Source Files Modified:** None (read-only verification)  
**Database Schema:** Unchanged (`CreaseCricketDB` v2; native IndexedDB `db.version === 20`)  
**Console Errors / Warnings:** 0 errors, 0 warnings across all tabs and reloads (only standard React DevTools `[INFO]` message)

---

## Summary Table

| # | Scenario | Sub-check | Status | Key Observation |
| --- | --- | --- | --- | --- |
| 1 | Live match reload | Restore match & exact scoring state on reload | **PASS** | `Smoke Test Match` (`m_d267c74c-5af`) restored at `11/0` (`0.3 of 5.0 ov`), striker `Liam Carter*` 6(1), non-striker `Noah Bennett` 5(2), bowler `Arjun Mehta` 0-11 (0.3), 3 saved events. |
| 1 | Live match reload | No redirect/flash to Dashboard during initial IDB load | **PASS** | `MutationObserver` captured `hasLoading: true` → `hasMatch: true` with `hasDashboard: false` and `hasNotFound: false` throughout reload. |
| 1 | Live match reload | Bare root URL (`http://127.0.0.1:3000/`) fallback via `localStorage` | **PASS** | Restored `#/live/m_d267c74c-5af` automatically from `crease:last-route`. |
| 1 | Live match reload | Missing match ID recovery UI (`#/live/does-not-exist`) | **PASS** | Displayed `"Match not found"` card with `"Back to Dashboard"` button. |
| 2 | Rapid scoring interaction | Duplicate-tap protection & button disable lock | **PASS** | 5 synchronous clicks on `2` recorded 1 ball (`seq: 4`); 2 overlapping clicks on `1` (0 ms gap) showed `disabled === true` immediately and recorded 1 ball (`seq: 5`); 2 clicks on `0` (1 ms gap) recorded 1 ball (`seq: 6`). |
| 2 | Rapid scoring interaction | Sequence uniqueness & ordering | **PASS** | Sequences `[1, 2, 3, 4, 5, 6]` were unique (`6/6`) and strictly consecutive. |
| 2 | Rapid scoring interaction | Delivery sum, `match.summary`, and UI agreement | **PASS** | Deliveries summed to `14`, `match.summary.innings1` equaled `{ runs: 14, wickets: 0, overs: "1.0" }`, UI displayed `14/0` and `6 events saved`. |
| 3 | Write failure handling | Failure on `deliveries.put` (`QuotaExceededError`) | **PASS** | Displayed `role="alert"` message (`"Device storage is full. Export a backup or delete old matches."`); DB count stayed `6` and summary stayed `14/0 (1.0)`. |
| 3 | Write failure handling | Atomic rollback when `deliveries.put` succeeds but `matches.put` fails | **PASS** | `deliveryPutCalled === true`, then `matches.put` threw `QuotaExceededError`; alert displayed, `deliveries` rolled back to `6` (no orphaned delivery), summary stayed `14/0 (1.0)`, UI stayed `14/0` (`6 events saved`). |
| 3 | Write failure handling | Recovery after restoring IndexedDB writes | **PASS** | After restoring native `IDBObjectStore.prototype.put`, recording `4` succeeded (`18/0`, `1.1`, `7 events saved`). |
| 4 | Multi-tab database behavior | Concurrent two-tab scoring, reload & sequence integrity | **PASS** | Tab 1 and Tab 2 stayed synchronized (`14/0` → `18/0` → `19/0` → `21/0`); Tab 2 updated live to `21/0 (1.3)` without reload; IndexedDB sequences `[1..8]` remained unique and ordered before ball 9. |
| 4 | Multi-tab database behavior | `versionchange` / `blocked` event handling | **NOT TESTED** | Not triggered because doing so safely would require bumping the IndexedDB schema version, which was prohibited during read-only verification. |

---

## Detailed Observations

### 1. Live Match Reload — **PASS**

- **Test setup:** Loaded sample teams in the isolated fresh session (`2 teams`, `12 players`, `1 completed match`), then created a new 5-over Team vs Team match titled **`Smoke Test Match`** (`m_d267c74c-5af`, Oakwood XI batting first).
- **Pre-reload state:**
  - URL: `http://127.0.0.1:3000/#/live/m_d267c74c-5af`
  - `localStorage['crease:last-route']`: `{"view":"live","matchId":"m_d267c74c-5af"}`
  - Deliveries recorded: `0.1: 4` (Noah Bennett), `0.2: 1` (Noah Bennett), `0.3: 6` (Liam Carter)
  - Score: `11/0` (`0.3 of 5.0 ov`), `CRR 22.00`, `Extras: 0`
  - Striker: `Liam Carter*` — `6 (1)`, `0 · 1 · 600.0`
  - Non-striker: `Noah Bennett` — `5 (2)`, `1 · 0 · 250.0`
  - Bowler: `Arjun Mehta` — `0-11 (0.3)`, `Ec 22.0`
- **Reload observation (`MutationObserver` trace across `page.reload`):**
  - `t=548ms`: `hasLoading: true`, `hasDashboard: false`, `hasNotFound: false`, `hasMatch: false`, URL `#/live/m_d267c74c-5af`
  - `t=672ms`: `hasLoading: false`, `hasDashboard: false`, `hasNotFound: false`, `hasMatch: true`, URL `#/live/m_d267c74c-5af`
  - No redirect or flash to Dashboard occurred.
  - All post-reload scoreboard fields (score, overs, CRR, striker/non-striker stats, bowler stats, and 3 saved delivery rows) matched the pre-reload state exactly.
- **Additional route checks:**
  - Navigating to `http://127.0.0.1:3000/` (empty hash) resolved back to `#/live/m_d267c74c-5af` via `localStorage['crease:last-route']`.
  - Navigating to `http://127.0.0.1:3000/#/live/does-not-exist` displayed `"Match not found"` with a `"Back to Dashboard"` button.
  - *Minor note:* Visiting `#/live/does-not-exist` updates `crease:last-route` to that path until the user navigates elsewhere, which is expected route-sync behavior.

### 2. Rapid Scoring Interaction — **PASS**

- **Burst A (5 synchronous DOM clicks on run `2`):** Recorded **1** delivery (`seq: 4`, `batRuns: 2`, `p_liam`, `p_arjun`). Delivery count moved from `3` → `4`.
- **Burst B (overlapping clicks on run `1` and run `0`):**
  - Two clicks on keypad `1` fired 0 ms apart: immediately after the first tick (`setTimeout(..., 0)`), `padBtn1.disabled` was **`true`**. Recorded **1** delivery (`seq: 5`, `batRuns: 1`, `p_liam`, `p_arjun`).
  - Two clicks on keypad `0` fired 1 ms apart: recorded **1** delivery (`seq: 6`, `batRuns: 0`, `p_noah`, `p_arjun`), completing over `1.0`.
- **End-of-over guard (Burst C):** Clicking run `3` after ball `0.6` opened the next-bowler selection sheet (`Rohan Kulkarni`, etc.) instead of recording a delivery without a bowler assigned.
- **Initial Playwright selector note:** An initial attempt using `page.getByRole('button', { name: '1', exact: true })` matched 2 buttons (the recent-ball chip `1` and keypad `1`), so strict mode rejected both clicks before firing; scoping to the keypad button executed the real overlapping click test cleanly.
- **IndexedDB verification after over 1:**
  - Sequences: `[1, 2, 3, 4, 5, 6]` (6 unique, strictly consecutive)
  - Sum of runs across `deliveries`: `14`
  - `match.summary.innings1`: `{ runs: 14, wickets: 0, overs: "1.0", sideName: "Oakwood XI", shortCode: "OXI" }`
  - UI display: `14/0`, `1.0 of 5.0 ov`, `6 events saved`

### 3. Write Failure Handling — **PASS**

Performed safely inside the isolated `crease-smoke` browser session by temporarily wrapping `IDBObjectStore.prototype.put` at runtime (no source files modified, no user data affected) and restoring the native method immediately afterward.

- **Case 3A — Failure on `deliveries.put` (`QuotaExceededError`):**
  - User-visible alert (`role="alert"`): `"Device storage is full. Export a backup or delete old matches."`
  - IndexedDB `deliveries` count: `6` (unchanged)
  - IndexedDB `match.summary.innings1`: `{ runs: 14, wickets: 0, overs: "1.0" }` (unchanged)
- **Case 3B — Partial-write rollback (`deliveries.put` executes, `matches.put` throws `QuotaExceededError` inside `refreshMatchSummary`):**
  - `deliveryPutCalled`: `true`
  - User-visible alert (`role="alert"`): `"Device storage is full. Export a backup or delete old matches."`
  - IndexedDB `deliveries` count: `6` (transaction rolled back; no orphaned 7th delivery remained)
  - IndexedDB `match.summary.innings1`: `{ runs: 14, wickets: 0, overs: "1.0" }` (unchanged)
  - UI still displayed `14/0` and `6 events saved`.
- **Post-recovery write:** After restoring native `IDBObjectStore.prototype.put`, tapping `4` (bowled by `Rohan Kulkarni`) succeeded cleanly (`18/0`, `1.1`, `7 events saved`).

### 4. Multi-Tab Database Behavior — **PASS** *(with `versionchange`/`blocked` **NOT TESTED**)*

- **Two-tab open:** Opened Tab 2 (`index 1`) at `http://127.0.0.1:3000/#/live/m_d267c74c-5af`. Both tabs displayed `14/0 (1.0)` and `6 events saved`.
- **Cross-tab scoring & reload:**
  - Tab 1 scored `4` (over 2.1, `Rohan Kulkarni`) → `18/0 (1.1)`, `7 events saved`.
  - Tab 2 reloaded → displayed `18/0 (1.1)`, `7 events saved`.
  - Tab 2 scored `1` (over 2.2, `Rohan Kulkarni`) → `19/0 (1.2)`, `8 events saved`.
  - Tab 1 reloaded → showed `Loading match from local storage...` transiently during reload, then displayed `19/0 (1.2)`, `8 events saved`.
- **Direct IndexedDB inspection after Tab 1 + Tab 2 scoring:**
  - Sequences: `[1, 2, 3, 4, 5, 6, 7, 8]` (all unique, ordered, zero gaps or duplicates)
  - `match.summary.innings1`: `{ runs: 19, wickets: 0, overs: "1.2", sideName: "Oakwood XI", shortCode: "OXI" }`
  - Deliveries 7 and 8 attributed to `p_rohan` (`batRuns: 4` and `batRuns: 1`).
- **Live cross-tab update without reload:**
  - Tab 1 scored `2` (over 2.3) → `21/0 (1.3)`.
  - Checking Tab 2 immediately (no reload) showed `CRR 14.00`, `21/0`, `1.3 of 5.0 ov`.
- **`versionchange` / `blocked` event handling:** **NOT TESTED.** Safely triggering real `blocked`/`versionchange` events requires opening `CreaseCricketDB` at a higher schema version, which was intentionally avoided so the database schema remained untouched.

---

## Cleanup & Confirmation

- Isolated browser session `crease-smoke` was closed and temporary `.playwright-cli/` artifacts were removed.
- **No application source files or database schema versions were modified.**
- **Verification stops here. Phase 3 has not been started.**
