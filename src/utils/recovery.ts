export type PersistedView =
  | 'dashboard'
  | 'teams'
  | 'players'
  | 'stats'
  | 'data'
  | 'new-match'
  | 'live'
  | 'scorecard';

export interface RouteState {
  view: PersistedView;
  matchId: string | null;
}

const SIMPLE_VIEWS = new Set<PersistedView>([
  'dashboard',
  'teams',
  'players',
  'stats',
  'data',
  'new-match',
]);

const MATCH_VIEWS = new Set<PersistedView>(['live', 'scorecard']);

export const LAST_ROUTE_STORAGE_KEY = 'crease:last-route';

export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function formatRouteHash(view: PersistedView, matchId: string | null): string {
  if (MATCH_VIEWS.has(view) && matchId) {
    return `#/${view}/${encodeURIComponent(matchId)}`;
  }
  if (view === 'dashboard') {
    return '#/';
  }
  return `#/${view}`;
}

export function parseRouteFromHash(hash: string): RouteState | null {
  const cleaned = hash.trim();
  if (!cleaned || cleaned === '#' || cleaned === '#/') {
    return null;
  }
  const normalized = cleaned.startsWith('#/')
    ? cleaned.slice(2)
    : cleaned.startsWith('#')
    ? cleaned.slice(1)
    : cleaned;

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    return { view: 'dashboard', matchId: null };
  }

  const head = segments[0] as PersistedView;
  if (SIMPLE_VIEWS.has(head)) {
    return { view: head, matchId: null };
  }

  if (MATCH_VIEWS.has(head) && segments[1]) {
    try {
      const decodedId = decodeURIComponent(segments[1]).trim();
      if (decodedId) {
        return { view: head, matchId: decodedId };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function serializeStoredRoute(view: PersistedView, matchId: string | null): string {
  const payload: RouteState = MATCH_VIEWS.has(view) && matchId
    ? { view, matchId }
    : { view: SIMPLE_VIEWS.has(view) ? view : 'dashboard', matchId: null };
  return JSON.stringify(payload);
}

export function parseStoredRoute(raw: string | null): RouteState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RouteState> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.view !== 'string') {
      return null;
    }
    const view = parsed.view as PersistedView;
    if (SIMPLE_VIEWS.has(view)) {
      return { view, matchId: null };
    }
    if (
      MATCH_VIEWS.has(view) &&
      typeof parsed.matchId === 'string' &&
      parsed.matchId.trim().length > 0
    ) {
      return { view, matchId: parsed.matchId.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveInitialRoute(hash: string, storedRaw: string | null): RouteState {
  const fromHash = parseRouteFromHash(hash);
  if (fromHash) return fromHash;
  if (hash === '#/') return { view: 'dashboard', matchId: null };
  const fromStorage = parseStoredRoute(storedRaw);
  if (fromStorage) return fromStorage;
  return { view: 'dashboard', matchId: null };
}
