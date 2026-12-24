import { formatRouteHash, type PersistedView, type RouteState } from './recovery';

export interface HistoryRouteMarker {
  creaseRoute: true;
  view: PersistedView;
  matchId: string | null;
  hasDashboardBase: boolean;
}

export type NavigationIntent = 'forward' | 'replace' | 'back-to-dashboard';

export type HistoryPlan =
  | { type: 'none' }
  | { type: 'replace'; hash: string; state: HistoryRouteMarker }
  | { type: 'push'; hash: string; state: HistoryRouteMarker }
  | {
      type: 'seed-and-push';
      baseHash: string;
      baseState: HistoryRouteMarker;
      hash: string;
      state: HistoryRouteMarker;
    }
  | { type: 'back' };

export function createHistoryMarker(
  view: PersistedView,
  matchId: string | null,
  hasDashboardBase: boolean
): HistoryRouteMarker {
  return {
    creaseRoute: true,
    view,
    matchId: view === 'live' || view === 'scorecard' ? matchId : null,
    hasDashboardBase,
  };
}

export function readHistoryMarker(raw: unknown): HistoryRouteMarker | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<HistoryRouteMarker>;
  if (candidate.creaseRoute !== true || typeof candidate.view !== 'string') {
    return null;
  }
  return {
    creaseRoute: true,
    view: candidate.view as PersistedView,
    matchId: typeof candidate.matchId === 'string' ? candidate.matchId : null,
    hasDashboardBase: candidate.hasDashboardBase === true,
  };
}

export function isSameRoute(a: RouteState, b: RouteState): boolean {
  return a.view === b.view && (a.matchId ?? null) === (b.matchId ?? null);
}

/**
 * Computes the history mutation required on initial mount so that cold starts
 * into a recovered match or deep-linked route still have a `#/` Dashboard entry
 * underneath for Android system Back navigation, without duplicating entries on
 * ordinary page reloads.
 */
export function planInitialHistory(
  initialRoute: RouteState,
  currentHash: string,
  existingState: unknown
): HistoryPlan {
  const targetHash = formatRouteHash(initialRoute.view, initialRoute.matchId);
  const existing = readHistoryMarker(existingState);

  if (existing && isSameRoute(existing, initialRoute) && currentHash === targetHash) {
    return { type: 'none' };
  }

  if (initialRoute.view === 'dashboard') {
    if (currentHash === '#/' && existing && existing.view === 'dashboard' && !existing.hasDashboardBase) {
      return { type: 'none' };
    }
    return {
      type: 'replace',
      hash: '#/',
      state: createHistoryMarker('dashboard', null, false),
    };
  }

  // Already on a valid seeded entry created by this app (e.g., after reload).
  if (existing?.hasDashboardBase && isSameRoute(existing, initialRoute)) {
    return {
      type: 'replace',
      hash: targetHash,
      state: createHistoryMarker(initialRoute.view, initialRoute.matchId, true),
    };
  }

  return {
    type: 'seed-and-push',
    baseHash: '#/',
    baseState: createHistoryMarker('dashboard', null, false),
    hash: targetHash,
    state: createHistoryMarker(initialRoute.view, initialRoute.matchId, true),
  };
}

/**
 * Computes the history mutation for an in-app route transition.
 * Keeps the browser history stack at most 2 entries deep (`['#/', activeRoute]`)
 * so Android Back from Live Scoring (or any sub-view) returns to Dashboard,
 * and Android Back from Dashboard exits cleanly instead of reopening a match.
 */
export function planRouteHistory(
  from: RouteState,
  to: RouteState,
  intent: NavigationIntent,
  existingState: unknown
): HistoryPlan {
  if (isSameRoute(from, to)) {
    return { type: 'none' };
  }

  const targetHash = formatRouteHash(to.view, to.matchId);
  const existing = readHistoryMarker(existingState);
  const hasDashboardBase = existing?.hasDashboardBase === true || from.view !== 'dashboard';

  if (to.view === 'dashboard') {
    if (intent === 'back-to-dashboard' && existing?.hasDashboardBase === true) {
      return { type: 'back' };
    }
    return {
      type: 'replace',
      hash: '#/',
      state: createHistoryMarker('dashboard', null, false),
    };
  }

  if (from.view === 'dashboard') {
    return {
      type: 'push',
      hash: targetHash,
      state: createHistoryMarker(to.view, to.matchId, true),
    };
  }

  if (intent === 'replace' || hasDashboardBase) {
    return {
      type: 'replace',
      hash: targetHash,
      state: createHistoryMarker(to.view, to.matchId, hasDashboardBase),
    };
  }

  return {
    type: 'push',
    hash: targetHash,
    state: createHistoryMarker(to.view, to.matchId, true),
  };
}
