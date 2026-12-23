# Crease Cricket Scorecard PWA — Vercel Production Smoke Test Report

**Task type:** Controlled, non-destructive verification-only smoke test  
**Deployed URL:** `https://crease-scorecard.vercel.app/`  
**GitHub repository:** `https://github.com/palaniarul/Crease---Scorecard-`  
**Test timestamp (UTC):** `2026-12-23T18:09:33Z`  
**Test timestamp (IST, UTC+05:30):** `2026-12-23 23:39:33 IST (+0530)`  
**Reference timestamp (PST, UTC-08:00):** `2026-12-23 10:09:33 PST (-0800)`

---

## 1. Browser & Environment
- **Automation browser:** `playwright-cli v0.1.22` (headless Chromium)
- **Profile isolation:** Fresh, empty, disposable browser session (`-s=vsmoke`), closed cleanly on exit. Zero existing browser profiles, real user data, or cached state touched.
- **HTTP verification:** `curl` against `https://crease-scorecard.vercel.app` (from Linux container, Node `v22.24.0`).
- **Build identity served by Vercel:**
  - Entry JS: `/assets/index-DvPYA0t9.js` (`616,943` bytes — minified production build, **`0` `react-devtools` refs**, **`2` `sw.js` refs**)
  - Entry CSS: `/assets/index---eAm-df.css`
  - Service worker: `/sw.js` (`2,410` bytes, `cache-control: public, max-age=0, must-revalidate`, `server: Vercel`)
  - Web manifest: `/manifest.webmanifest` (`609` bytes, `cache-control: public, max-age=0, must-revalidate`)

---

## 2. Executive Summary Matrix

| # | Test Area | Status | Key Evidence |
|---|---|---|---|
| 1 | Production website accessibility (`/`) | **PASS** | HTTP `200`, `h1: "Match Center"`, `bodyLen: 539`, `hasRoot: true`, `0` console errors, `0` failed requests |
| 2 | Production bundle verification (no dev build leak) | **PASS** | `index-DvPYA0t9.js` `616,943 B`, `DEVTOOLS_REFS=0`, `SW_JS_REFS=2` |
| 3 | UI navigation (`Teams`, `Players`, `Stats`, `Data`, `New Match`, `Dashboard`) | **PASS** | All 6 sections navigated via real buttons without crash, blank screen, or error boundary |
| 4 | Direct hash routes (`/#/stats`, `/#/teams`) | **PASS** | Both rendered intended views (`History & Stats`, `Teams`) with zero errors |
| 5 | Disposable teams, match & scoring (`Dot`, `Single`, `Four`, `Wide`) | **PASS** | Created `Smoke Alpha XI` (`SAX`), `Smoke Bravo XI` (`SBX`), 3 players each, match `VERCEL_DEPLOYMENT_SMOKE_TEST` (2 ov); scored `0`, `1`, `4`, `Wide (+0)` → `6/0 (0.3)`, `Extras: 1 (wd 1, nb 0, b 0, lb 0)` |
| 6 | Scorecard consistency | **PASS** | `#/scorecard/m_50c0db18-b81` matched live score (`6/0(0.3)`, `SAX (6/0)`, `RR 12.00`, extras consistent) |
| 7 | Navigate away & return to match | **PASS** | `#/` → `#/stats` → `#/live/m_50c0db18-b81` retained `6/0` and `0.3` |
| 8 | Browser refresh & IndexedDB persistence | **PASS** | `CreaseCricketDB` v`20`: `players: 6, teams: 2, matches: 1, deliveries: 4`, `noDuplicates: true`, exact delivery sequence `1..4` preserved |
| 9 | Production service worker & offline caches | **PASS** | `https://crease-scorecard.vercel.app/sw.js` `activated` (`controller: true`), `isDevSw: false`, precache + `google-fonts-cache` (`1`) + `gstatic-fonts-cache` (`3`), all 3 fonts loaded |
| 10 | No accidental dev SW (`/dev-sw.js?dev-sw`) | **PASS** | HTTP `404` (`text/plain; charset=utf-8`, `79 B`) |
| 11 | Manifest & icons accessibility | **PASS** | Manifest HTTP `200` (`orientation: "any"`, `display: "standalone"`, `3` icons); all 5 icon assets HTTP `200` |
| 12 | PWA installability prompt (`beforeinstallprompt`) | **NOT VERIFIED** | Headless Chromium does not emit interactive install-prompt UX heuristics; manifest & SW meet standard prerequisites |
| 13 | HTTP missing assets & `/api/health` | **PASS** | `/nonexistent.js`, `/nonexistent.css`, `/nonexistent.png`, and `/api/health` all returned real HTTP `404` (`NOT_FOUND`, not SPA HTML) |
| 14 | Responsive UI — **browser emulation** | **PASS (EMULATED ONLY)** | Zero horizontal overflow at `390×844` (portrait live & dash), `844×390` (landscape live), and `1280×800` (desktop dash); header & mobile bottom nav heights matched spec |
| 15 | Responsive UI, notch safe-area, install & rotation — **physical device** | **BLOCKED** | No physical iOS/Android device attached; browser emulation is not a substitute |

---

## 3. HTTP, Asset & Routing Matrix (`curl`)

| Path | HTTP Status | Content-Type | Size (B) | Cache-Control | Classification |
|---|---:|---|---:|---|---|
| `/` | `200` | `text/html; charset=utf-8` | `1,949` | `public, max-age=0, must-revalidate` | `SPA_INDEX_HTML` |
| `/manifest.webmanifest` | `200` | `application/manifest+json; charset=utf-8` | `609` | `public, max-age=0, must-revalidate` | `WEB_MANIFEST_JSON` |
| `/sw.js` | `200` | `application/javascript; charset=utf-8` | `2,410` | `public, max-age=0, must-revalidate` | `SERVICE_WORKER_JS` |
| `/dev-sw.js?dev-sw` | `404` | `text/plain; charset=utf-8` | `79` | `public, max-age=0, must-revalidate` | Vercel `NOT_FOUND` |
| `/nonexistent.js` | `404` | `text/plain; charset=utf-8` | `79` | `public, max-age=0, must-revalidate` | Vercel `NOT_FOUND` |
| `/nonexistent.css` | `404` | `text/plain; charset=utf-8` | `79` | `public, max-age=0, must-revalidate` | Vercel `NOT_FOUND` |
| `/nonexistent.png` | `404` | `text/plain; charset=utf-8` | `79` | `public, max-age=0, must-revalidate` | Vercel `NOT_FOUND` |
| `/api/health` | `404` | `text/plain; charset=utf-8` | `79` | `public, max-age=0, must-revalidate` | Vercel `NOT_FOUND` |
| `/pwa-192x192.png` | `200` | `image/png` | `3,276` | *(default)* | PNG icon |
| `/pwa-512x512.png` | `200` | `image/png` | `9,669` | *(default)* | PNG icon |
| `/pwa-maskable-512x512.png` | `200` | `image/png` | `7,544` | *(default)* | Maskable PNG icon |
| `/apple-touch-icon.png` | `200` | `image/png` | `2,438` | *(default)* | Apple touch icon |
| `/icon.svg` | `200` | `image/svg+xml` | `874` | *(default)* | SVG favicon |

Sample `404` response body (`/api/health`):
```text
The page could not be found

NOT_FOUND

sin1::ns9dg-1798049404645-ba13be7bff92
```

- Hash-based routing (`/#/stats`, `/#/teams`) worked natively with zero server-side rewrite rules required.
- All Vercel `Cache-Control` headers for `/`, `/manifest.webmanifest`, and `/sw.js` are `public, max-age=0, must-revalidate`, which is ideal for prompt-based PWA update discovery.

---

## 4. Navigation Tests

### Via UI Buttons
| Button | Resulting Hash | `h1` Heading | Body Length | Error Boundary? |
|---|---|---|---:|---|
| `Teams` | `#/teams` | `Teams` | `294` | No |
| `Players` | `#/players` | `Players` | `328` | No |
| `Stats` | `#/stats` | `History & Stats` | `305` | No |
| `Data` | `#/data` | `Data & Settings` | `814` | No |
| `New Match` | `#/new-match` | `New Match` | `522` | No |
| `Dashboard` | `#/` | `Match Center` | `539` | No |

### Direct Hash Route Loads
- `https://crease-scorecard.vercel.app/#/stats` → `h1: "History & Stats"`, `bodyLen: 305`.
- `https://crease-scorecard.vercel.app/#/teams` → `h1: "Teams"`, `bodyLen: 294`.

---

## 5. Disposable Match, Scoring & IndexedDB Persistence Findings

Executed strictly inside the isolated `vsmoke` browser profile:
- **Synthetic teams created via UI:**
  - `Smoke Alpha XI` (`SAX`) with `Alpha One`, `Alpha Two`, `Alpha Three`
  - `Smoke Bravo XI` (`SBX`) with `Bravo One`, `Bravo Two`, `Bravo Three`
- **Synthetic match created & started:** `VERCEL_DEPLOYMENT_SMOKE_TEST` (`m_50c0db18-b81`, 2 overs, Team mode; striker `Alpha One`, non-striker `Alpha Three`, bowler `Bravo One`)
- **Deliveries scored via UI:** `0` (dot), `1` (single), `4` (four), `Wide` → `+0` → `Record Extra`
- **Live Scoring UI:** `6/0`, `0.3` of `2.0 ov`, `CRR 12.00`, `Extras: 1 (wd 1, nb 0, b 0, lb 0)`, `This ov: 6`
- **Scorecard UI (`#/scorecard/m_50c0db18-b81`):** `6/0(0.3)`, `SAX (6/0)`, `RR 12.00`, `Smoke Bravo XI Yet to bat`, extras consistent
- **Navigate away & return:** `#/` → `#/stats` → `#/live/m_50c0db18-b81` preserved `6/0` and `0.3`
- **After full browser refresh (`reload`) — Read-only IndexedDB check (`CreaseCricketDB`):**
  - Native DB version: **`20`** (Dexie v2 intact)
  - Counts: `players: 6`, `teams: 2`, `matches: 1`, `deliveries: 4`
  - Unique IDs/sequences: `players: 6`, `teams: 2`, `matches: 1`, `deliveries: 4`, `seqs: 4` (**`noDuplicates: true`**)
  - Match record: `id: "m_50c0db18-b81"`, `title: "VERCEL_DEPLOYMENT_SMOKE_TEST"`, `status: "live"`, `summary.innings1: { runs: 6, wickets: 0, overs: "0.3", sideName: "Smoke Alpha XI", shortCode: "SAX" }`
  - Deliveries:
    1. `seq: 1`, `id: "d_026591e8-3dc"`, `batRuns: 0`, `extraType: null`, `extraRuns: 0`
    2. `seq: 2`, `id: "d_1998a2b6-6b8"`, `batRuns: 1`, `extraType: null`, `extraRuns: 0`
    3. `seq: 3`, `id: "d_6c46486f-d92"`, `batRuns: 4`, `extraType: null`, `extraRuns: 0`
    4. `seq: 4`, `id: "d_1ce02fdc-4db"`, `batRuns: 0`, `extraType: "wide"`, `extraRuns: 0`

---

## 6. Service Worker & PWA Findings
- Registered SW URL: `https://crease-scorecard.vercel.app/sw.js` (`scope: "https://crease-scorecard.vercel.app/"`, `state: "activated"`, `controller: true` after reload, **`isDevSw: false`**).
- Update strategy confirmed directly in served `/sw.js`:
  - Message-only `SKIP_WAITING` listener (no automatic `skipWaiting()` / `clientsClaim()`).
  - `NavigationRoute` bound to `/index.html` with `denylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/]`.
  - `StaleWhileRevalidate` on `google-fonts-cache` (`maxEntries: 20`, `maxAgeSeconds: 31536000`).
  - `CacheFirst` on `gstatic-fonts-cache` (`maxEntries: 60`, `maxAgeSeconds: 31536000`).
- Live caches populated after reload under SW control:
  - `workbox-precache-v2-https://crease-scorecard.vercel.app/`
  - `google-fonts-cache` (`1` entry)
  - `gstatic-fonts-cache` (`3` entries)
- Loaded fonts: `Barlow Condensed`, `DM Sans`, `JetBrains Mono`.
- Manifest: `display: "standalone"`, `orientation: "any"`, `start_url: "/"`, `scope: "/"`, `3` icon entries.
- No SW update was triggered and no caches were cleared during testing.

---

## 7. Console Errors & Network Failures
- **Console messages (Part 1 — load & navigation):** `Total messages: 0 (Errors: 0, Warnings: 0)`
- **Console messages (Part 2 — teams, match, scoring, reload, responsive):** `Total messages: 0 (Errors: 0, Warnings: 0)`
- **Failed network requests (`4xx`/`5xx`/network failure during app usage):** `NONE`

---

## 8. Responsive UI Results (Explicit Emulation vs Physical Device)

### Browser-Emulated Viewports (`playwright-cli`)
| View | Viewport | Horizontal Overflow? | Header Outer H | Header Inner H | Bottom Nav |
|---|---|---|---:|---:|---|
| Mobile portrait — Live Scoring | `390×844` | `false` | `49 px` (`48 + 1px border`) | `48 px` | hidden (expected on live) |
| Mobile landscape — Live Scoring | `844×390` | `false` | `57 px` (`56 + 1px border`) | `56 px` | hidden (expected on live) |
| Desktop — Dashboard | `1280×800` | `false` | `57 px` (`56 + 1px border`) | `56 px` | hidden (desktop) |
| Mobile portrait — Dashboard | `390×844` | `false` | `49 px` (`48 + 1px border`) | `48 px` | visible (`56 px`) |

### Screenshots / Evidence Note
- Screenshots were captured during the browser session to `/tmp/vsmoke-mobile-portrait-live.png` (`41,790 B`), `/tmp/vsmoke-mobile-landscape-live.png` (`27,653 B`), and `/tmp/vsmoke-desktop-dash.png` (`60,996 B`).
- **Honest limitation:** Those images were not visually inspected via `view_file` (which is scoped to the repository root), and were **not** committed into the repository to avoid adding unrequested binary assets. Visual layout assessments above rely on exact DOM geometry (`scrollWidth`, `innerWidth`, header/nav bounding boxes), not pixel inspection.

### Physical-Device Results
- **Status:** **`BLOCKED`** — No physical iOS or Android device was used. Safe-area notch/Dynamic Island clearance, real home-screen installation, standalone UI hiding on hardware, and physical portrait ↔ landscape rotation remain unverified on real devices.

---

## 9. Production Risks & Remaining Manual Checks
1. **Physical-device checks pending (`BLOCKED`):** Test on a real notched iPhone/Android device for `pt-safe` header clearance, `Add to Home Screen` flow, standalone install-button hiding, and rotation (`orientation: "any"`).
2. **Real `beforeinstallprompt` install UX (`NOT VERIFIED`):** Verify on Chrome Android / desktop Chrome that the native `Install App` prompt appears and installs cleanly.
3. **Live two-deployment update on Vercel (not tested here):** Safe update prompts and SHA-256 data integrity were already verified locally in Phase 6 (`docs/audit/phase-6-verification-follow-up-investigation.md`); the first real code change pushed to `main` will confirm the same prompt end-to-end on Vercel.
4. **Unused template dependencies:** Previously noted (`@google/genai`, `express`, `dotenv`, `@types/express`) do not affect Vercel runtime.

---

## 10. Safety & Non-Modification Confirmation
- **No application source code, configuration, GitHub files, branches, commits, Vercel settings, or real user data were modified.**
- **No deployment or redeployment was triggered.**
- **Only synthetic test data inside an isolated disposable headless browser profile (`vsmoke`) was used, and the session was closed cleanly.**
- **Only file created in repository:** `docs/audit/vercel-production-smoke-test-report.md`

*Stopped pending owner review.*
