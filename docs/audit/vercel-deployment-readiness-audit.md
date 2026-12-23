# Crease Cricket Scorecard PWA — Vercel Deployment Readiness Audit

**Date (UTC):** `2026-12-23T07:45:07Z`  
**Date (IST, UTC+05:30):** `2026-12-23 13:15:07 IST (+0530)`  
**Date (PST, UTC-08:00):** `2026-12-22 23:45:07 PST (-0800)`  
**Task Type:** Strict read-only repository audit  
**Target Platform:** Vercel  
**Intended Production Branch:** `main`

---

## 1. Repository & Git Audit Findings

| # | Check | Finding |
|---|---|---|
| 1 | **Repository root** | `/app/applet` |
| 2 | **Current Git branch** | **Cannot verify in this container** — no `.git` directory exists (`git branch -vv` returned `fatal: not a git repository (or any of the parent directories): .git`). Confirm `main` in your GitHub/local clone before connecting Vercel. |
| 3 | **Working tree cleanliness** | **Cannot verify via Git in this container** (`.git` absent). Verify clean working tree locally before deploying. |
| 4 | **GitHub remote & `origin/main` sync** | **Cannot verify in this container** (`git remote -v` returned `fatal: not a git repository`). Confirm `origin/main` synchronization in your local clone / GitHub UI. |
| 5 | **`bun.lock` committed?** | `bun.lock` **is present on disk** (`160,370` bytes) and is the sole lockfile (no `package-lock.json`, `pnpm-lock.yaml`, or `yarn.lock`). Git tracking status cannot be verified here because `.git` is absent (`git ls-files bun.lock` returned `fatal: not a git repository`). |
| 6 | **`package.json` scripts** | `dev`: `vite --port=3000 --host=0.0.0.0` · `build`: `vite build` · `preview`: `vite preview` · `clean`: `rm -rf dist server.js` · `lint`: `tsc --noEmit` · `test`: `tsx --test tests/scoring.test.ts` *(no `deploy` script)* |
| 7 | **Package manager & runtimes** | `bun 1.4.5`, `npm 10.9.9`, and `node v22.24.0` installed in container. `bun.lock` indicates Bun. **No `engines` field** is specified in `package.json`. |
| 8 | **Vite config & build output dir** | `vite 8.4.4` (`^8.3.0`). No custom `build.outDir` configured, so build output directory is the default **`dist`**. The `copy-unbundled-src-assets` plugin in `vite.config.ts` also targets `dist/`. |
| 9 | **PWA & service-worker configuration** | `vite-plugin-pwa 2.0.0`, `registerType: 'prompt'`, `display: 'standalone'`, `orientation: 'any'`, `start_url: '/'`, `scope: '/'`, `navigateFallback: '/index.html'`, `navigateFallbackDenylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/]`, Google Fonts `StaleWhileRevalidate` CSS (`maxEntries: 20`) + `CacheFirst` font files (`maxEntries: 60`), `devOptions.enabled` gated on `VITE_PWA_DEV === 'true'`. Registration lives exclusively in `src/hooks/usePWAUpdate.ts` (`immediate: false`, gated by `shouldRegisterServiceWorker(import.meta.env.DEV, import.meta.env.VITE_PWA_DEV)`). `src/main.tsx` contains no `registerSW` call. |
| 10 | **Routing strategy** | **Hash-based routing** (`#/`, `#/teams`, `#/players`, `#/stats`, `#/data`, `#/new-match`, `#/live/<id>`, `#/scorecard/<id>`). Uses `hashchange` listener and `window.history.replaceState(null, '', nextHash)` in `src/App.tsx`, with `formatRouteHash` / `parseRouteFromHash` in `src/utils/recovery.ts` and last-route persistence in `localStorage` (`crease:last-route`). |
| 11 | **Architecture (static PWA vs backend)** | **100% static client-side PWA using IndexedDB** (Dexie v2 / native IndexedDB version `20`). No backend, no `server.ts`, and zero `fetch(` or `/api/` calls in `src/`. (`@google/genai`, `express`, `dotenv`, and `@types/express` remain in `package.json` as unused template dependencies.) |
| 12 | **Production build env vars (names only)** | **Required:** None. **Referenced in app/config:** `VITE_PWA_DEV` (leave unset or `false` in production), `DISABLE_HMR` (dev server only, unused at build time), `NODE_ENV` (see Phase 6 finding below). **Present in `.env.example` but unused by app:** `GEMINI_API_KEY`, `APP_URL`. *(Zero secret values inspected or revealed.)* |
| 13 | **Existing deployment config** | **None.** No `vercel.json`, `.vercel/`, `.github/`, `netlify.toml`, `firebase.json`, `Dockerfile`, `app.yaml`, or `cloudbuild.yaml` found in the repository root. |

---

## 2. Phase 6 Build Finding & Safe Vercel Strategy

Prior verification (`docs/audit/phase-6-verification-follow-up-investigation.md`) proved that **Vite `8.4.4`** produces a development bundle (`903,576 B` JS, `955.40 KiB` precache, React DevTools strings present, **service-worker registration omitted**) when `NODE_ENV=development` is inherited — **even when `--mode production` is passed explicitly**.

Without modifying `package.json` or adding a build wrapper script, the safest configuration is to set `NODE_ENV=production` directly in **Vercel's Build Command override** (Vercel builders run Linux).

---

## 3. Proposed Vercel Settings (Not Implemented)

| Setting | Recommended Value | Rationale |
|---|---|---|
| **Framework Preset** | `Vite` | Matches repository tooling (`vite 8.4.4`) |
| **Root Directory** | `./` *(repository root)* | `package.json`, `index.html`, and `vite.config.ts` live at root |
| **Install Command** | `bun install --frozen-lockfile` | Matches sole committed lockfile (`bun.lock`) and guarantees reproducible installs |
| **Build Command** | `NODE_ENV=production bun run build` | Prevents inherited `NODE_ENV=development` from silently stripping SW registration, without changing `package.json` or adding a wrapper *(alternative if npm is preferred: `NODE_ENV=production npm run build`)* |
| **Output Directory** | `dist` | Matches Vite default and `copy-unbundled-src-assets` plugin target |
| **Node.js Version** | `22.x` | Matches verified runtime `v22.24.0` (`package.json` has no `engines` field) |
| **Environment Variables** | Leave `VITE_PWA_DEV` unset (or `false`); ensure `NODE_ENV` is **not** set to `development` | Do not add unused `GEMINI_API_KEY` or `APP_URL` unless required by a future feature |
| **SPA Rewrites** | **None required** | Hash-based routing (`#/...`) does not need a catch-all rewrite to `index.html`; keeping default static handling preserves real HTTP `404` responses for missing `.js`/`.css`/`.png` and `/api/*` paths (matching Test E) |

---

## 4. Deployment Risks & Missing Information

1. **Git state unverified in this container:** Because `.git` is absent here, confirm in GitHub / your local clone that you are on `main`, the working tree is clean, `main` is synced with `origin/main`, and `bun.lock` is committed.
2. **Generated folders not listed in `.gitignore`:** `.gitignore` ignores `node_modules/`, `build/`, `dist/`, `coverage/`, `.DS_Store`, `*.log`, and `.env*` (keeping `.env.example`), but does **not** list `dev-dist/` or `.playwright-cli/`. Confirm neither folder is committed to `main`.
3. **Do not upload the container's current `dist/`:** Let Vercel build fresh from GitHub `main` with `NODE_ENV=production bun run build` (earlier `npm run build` in this container ran under inherited `NODE_ENV=development`).
4. **Verify live cache headers after first deploy:** Confirm on the deployed Vercel URL that `sw.js`, `index.html`, and `manifest.webmanifest` are served with revalidation headers (Vercel serves static HTML/files with `max-age=0, must-revalidate` by default). Only consider adding `vercel.json` if live inspection reveals an issue.
5. **Test script scope note (no change made):** `package.json` `"test"` runs `tsx --test tests/scoring.test.ts` rather than all `tests/*.test.ts`.
6. **Non-blocking Vite 8 notice:** `vite.config.ts:101` uses `__dirname`, which prints a future-compatibility notice recommending `import.meta.dirname`.
7. **Unused template dependencies:** `@google/genai`, `express`, `dotenv`, and `@types/express` remain in `package.json` but are not imported anywhere in `src/`. They add install weight but do not require a backend on Vercel.
8. **Post-deploy verification still pending:**
   - **Test E (actual production host):** Request `/`, `/dashboard`, `/nonexistent.js`, `/nonexistent.css`, `/nonexistent.png`, and `/api/health` on the deployed Vercel URL and verify HTTP status and `Content-Type`.
   - **Test C (physical device):** Verify notched/Dynamic Island safe-area clearance, home-screen installation + standalone hiding, and portrait/landscape rotation (`orientation: "any"`).

---

## 5. Exact Files Inspected (Read-Only)
- `package.json`
- `vite.config.ts`
- `tsconfig.json`
- `.gitignore`
- `index.html`
- `metadata.json`
- `src/main.tsx`
- `src/hooks/usePWAUpdate.ts`
- `src/utils/pwa.ts`
- `src/utils/recovery.ts`
- Read-only root directory listing and grep across `src/`, `vite.config.ts`, `index.html`, and `package.json` for env-var names and backend/routing patterns (zero `.env` values read or displayed).

---

## 6. Confirmation
- **No application source files, configuration files, `package.json`, `bun.lock`, dependencies, or Git state were modified**, and no deployment or Vercel connection was performed during the audit.
- **Report path:** `docs/audit/vercel-deployment-readiness-audit.md`
