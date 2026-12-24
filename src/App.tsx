import { Component, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  clearStorageIssue,
  db,
  getDatabaseErrorMessage,
  subscribeStorageIssue,
  type StorageIssue,
} from './db/database';
import { computeAllPlayerCareerStatsWithDiagnostics } from './engine/scoring';
import { useTheme } from './hooks/useTheme';
import type {
  CareerStatsWithDiagnosticsResult,
  DeliveryEvent,
  Match,
  Player,
  Team,
} from './types/cricket';
import {
  LAST_ROUTE_STORAGE_KEY,
  parseRouteFromHash,
  resolveInitialRoute,
  serializeStoredRoute,
  type RouteState,
} from './utils/recovery';
import {
  isSameRoute,
  planInitialHistory,
  planRouteHistory,
  type HistoryPlan,
  type NavigationIntent,
} from './utils/navigation';
import { LayoutShell, type AppView } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { PlayersView } from './components/PlayersView';
import { TeamsView } from './components/TeamsView';
import { MatchSetupView } from './components/MatchSetupView';
import { LiveScoringView } from './components/LiveScoringView';
import { ScorecardView } from './components/ScorecardView';
import { HistoryStatsView } from './components/HistoryStatsView';
import { DataSettingsView } from './components/DataSettingsView';
import { PlayerProfileModal } from './components/PlayerProfileModal';
import { PWAUpdateBanner } from './components/PWAUpdateBanner';
import { hasActiveMatches, requestPersistentStorageOnce } from './utils/pwa';

const EMPTY_PLAYERS: Player[] = [];
const EMPTY_TEAMS: Team[] = [];
const EMPTY_MATCHES: Match[] = [];
const EMPTY_DELIVERIES: DeliveryEvent[] = [];
const EMPTY_CAREER_DIAGNOSTICS: CareerStatsWithDiagnosticsResult = {
  stats: new Map(),
  teamStats: new Map(),
  excludedMatches: [],
};

function safeReadStoredRoute(): string | null {
  try {
    return window.localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function safeWriteStoredRoute(view: AppView, matchId: string | null): void {
  try {
    window.localStorage.setItem(LAST_ROUTE_STORAGE_KEY, serializeStoredRoute(view, matchId));
  } catch {
    // Ignore storage quota or privacy-mode errors for route cache
  }
}

function applyHistoryPlan(plan: HistoryPlan): boolean {
  try {
    switch (plan.type) {
      case 'none':
        return true;
      case 'replace':
        window.history.replaceState(plan.state, '', plan.hash);
        return true;
      case 'push':
        window.history.pushState(plan.state, '', plan.hash);
        return true;
      case 'seed-and-push':
        window.history.replaceState(plan.baseState, '', plan.baseHash);
        window.history.pushState(plan.state, '', plan.hash);
        return true;
      case 'back':
        window.history.back();
        return true;
    }
  } catch {
    return false;
  }
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class StorageErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: getDatabaseErrorMessage(
        error,
        'An unexpected error occurred while reading local match data. Reload to recover safely.'
      ),
    };
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // Error is already surfaced cleanly through fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-[#f3f5f8] dark:bg-[#0d1117]">
          <div
            role="alert"
            className="w-full max-w-md rounded-2xl border border-[#C02E2E]/30 bg-white dark:bg-[#161b22] p-6 text-center shadow-sm"
          >
            <h1 className="text-lg font-bold text-[#111827] dark:text-white">
              Unable to load Crease
            </h1>
            <p className="mt-2 text-sm text-[#4b5563] dark:text-[#9ca3af]">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const { theme, toggleTheme } = useTheme();
  const [route, setRoute] = useState<RouteState>(() =>
    resolveInitialRoute(window.location.hash, safeReadStoredRoute())
  );
  const routeRef = useRef<RouteState>(route);
  routeRef.current = route;
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [storageIssue, setStorageIssue] = useState<StorageIssue | null>(null);

  const activeView = route.view;
  const activeMatchId = route.matchId;

  useEffect(() => subscribeStorageIssue(setStorageIssue), []);

  useEffect(() => {
    void requestPersistentStorageOnce();
  }, []);

  useEffect(() => {
    const initialRoute = routeRef.current;
    const plan = planInitialHistory(
      initialRoute,
      window.location.hash,
      window.history.state
    );
    applyHistoryPlan(plan);
    safeWriteStoredRoute(initialRoute.view, initialRoute.matchId);
  }, []);

  useEffect(() => {
    const syncFromBrowserHistory = () => {
      const parsed = parseRouteFromHash(window.location.hash) ?? {
        view: 'dashboard' as const,
        matchId: null,
      };
      if (isSameRoute(routeRef.current, parsed)) {
        return;
      }
      routeRef.current = parsed;
      setRoute(parsed);
      safeWriteStoredRoute(parsed.view, parsed.matchId);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('popstate', syncFromBrowserHistory);
    window.addEventListener('hashchange', syncFromBrowserHistory);
    return () => {
      window.removeEventListener('popstate', syncFromBrowserHistory);
      window.removeEventListener('hashchange', syncFromBrowserHistory);
    };
  }, []);

  const isMatchView = activeView === 'live' || activeView === 'scorecard';
  const needsAllDeliveries = activeView === 'players' || activeView === 'stats';
  const needsDeliveryCount = activeView === 'data';
  const needsMatchDeliveries = isMatchView && Boolean(activeMatchId);

  const playersQuery = useLiveQuery(() => db.players.toArray(), []);
  const teamsQuery = useLiveQuery(() => db.teams.toArray(), []);
  const matchesQuery = useLiveQuery(() => db.matches.toArray(), []);
  const allDeliveriesQuery = useLiveQuery(
    () => (needsAllDeliveries ? db.deliveries.toArray() : Promise.resolve(EMPTY_DELIVERIES)),
    [needsAllDeliveries]
  );
  const deliveriesCountQuery = useLiveQuery(
    () => (needsDeliveryCount ? db.deliveries.count() : Promise.resolve(0)),
    [needsDeliveryCount]
  );
  const activeMatchDeliveriesQuery = useLiveQuery(
    () =>
      needsMatchDeliveries && activeMatchId
        ? db.deliveries.where('matchId').equals(activeMatchId).toArray()
        : Promise.resolve(EMPTY_DELIVERIES),
    [needsMatchDeliveries, activeMatchId]
  );

  const isLoadingData =
    playersQuery === undefined ||
    teamsQuery === undefined ||
    matchesQuery === undefined ||
    (needsMatchDeliveries && activeMatchDeliveriesQuery === undefined);

  const players = playersQuery ?? EMPTY_PLAYERS;
  const teams = teamsQuery ?? EMPTY_TEAMS;
  const matches = matchesQuery ?? EMPTY_MATCHES;
  const allDeliveries = allDeliveriesQuery ?? EMPTY_DELIVERIES;
  const deliveriesCount = deliveriesCountQuery ?? 0;

  const playerNameMap = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const p of players) rec[p.id] = p.shortName || p.name;
    return rec;
  }, [players]);

  const careerDiagnostics = useMemo(
    () =>
      needsAllDeliveries
        ? computeAllPlayerCareerStatsWithDiagnostics(matches, allDeliveries, playerNameMap)
        : EMPTY_CAREER_DIAGNOSTICS,
    [needsAllDeliveries, matches, allDeliveries, playerNameMap]
  );

  const activeMatch = useMemo(
    () => (activeMatchId ? matches.find((m) => m.id === activeMatchId) : undefined),
    [matches, activeMatchId]
  );

  const activeMatchDeliveries = activeMatchDeliveriesQuery ?? EMPTY_DELIVERIES;
  const hasActiveMatch = useMemo(() => hasActiveMatches(matches), [matches]);

  const navigateTo = (nextRoute: RouteState, intent: NavigationIntent = 'forward') => {
    const currentRoute = routeRef.current;
    if (isSameRoute(currentRoute, nextRoute)) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }

    let existingState: unknown = null;
    try {
      existingState = window.history.state;
    } catch {
      existingState = null;
    }

    const plan = planRouteHistory(currentRoute, nextRoute, intent, existingState);
    if (plan.type === 'back') {
      const backed = applyHistoryPlan(plan);
      if (backed) {
        return;
      }
    } else {
      applyHistoryPlan(plan);
    }

    routeRef.current = nextRoute;
    setRoute(nextRoute);
    safeWriteStoredRoute(nextRoute.view, nextRoute.matchId);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const openLiveMatch = (matchId: string, intent: NavigationIntent = 'forward') => {
    navigateTo({ view: 'live', matchId }, intent);
  };

  const openScorecard = (matchId: string) => {
    navigateTo({ view: 'scorecard', matchId }, 'forward');
  };

  const handleNavigate = (view: AppView) => {
    const currentRoute = routeRef.current;
    const nextRoute: RouteState = {
      view,
      matchId: view === 'live' || view === 'scorecard' ? currentRoute.matchId : null,
    };
    const intent: NavigationIntent =
      view === 'dashboard' ? 'back-to-dashboard' : 'forward';
    navigateTo(nextRoute, intent);
  };

  return (
    <LayoutShell
      activeView={activeView}
      onNavigate={handleNavigate}
      onNewMatch={() => handleNavigate('new-match')}
      hideBottomNav={activeView === 'live' || activeView === 'new-match'}
    >
      <PWAUpdateBanner hasActiveMatch={hasActiveMatch} />

      {storageIssue && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[#C02E2E]/40 bg-[#C02E2E]/10 px-4 py-3 text-sm text-[#7f1d1d] dark:text-[#fecaca]"
        >
          <p className="font-medium">{storageIssue.message}</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-[#C02E2E] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={clearStorageIssue}
              className="rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {isMatchView && isLoadingData && (
        <div className="mx-auto mt-10 max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#161b22] p-6 text-center">
          <p className="text-sm font-medium text-[#4b5563] dark:text-[#9ca3af]">
            Loading match from local storage...
          </p>
        </div>
      )}

      {isMatchView && !isLoadingData && !activeMatch && (
        <div className="mx-auto mt-10 max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#161b22] p-6 text-center">
          <h2 className="text-base font-bold text-[#111827] dark:text-white">Match not found</h2>
          <p className="mt-2 text-sm text-[#4b5563] dark:text-[#9ca3af]">
            This match may have been deleted or is no longer stored on this device.
          </p>
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="mt-4 inline-flex items-center justify-center rounded-xl bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
          >
            Back to Dashboard
          </button>
        </div>
      )}

      {activeView === 'dashboard' && (
        <DashboardView
          matches={matches}
          teams={teams}
          players={players}
          theme={theme}
          onToggleTheme={toggleTheme}
          onNewMatch={() => handleNavigate('new-match')}
          onResumeMatch={openLiveMatch}
          onViewScorecard={openScorecard}
          onNavigate={handleNavigate}
        />
      )}

      {activeView === 'players' && (
        <PlayersView
          players={players}
          careerStats={careerDiagnostics.stats}
          onSelectPlayer={setSelectedPlayer}
        />
      )}

      {activeView === 'teams' && (
        <TeamsView teams={teams} players={players} matches={matches} />
      )}

      {activeView === 'new-match' && (
        <MatchSetupView
          teams={teams}
          players={players}
          onCancel={() => handleNavigate('dashboard')}
          onMatchCreated={(matchId) => openLiveMatch(matchId, 'replace')}
        />
      )}

      {activeView === 'live' && !isLoadingData && activeMatch && (
        <LiveScoringView
          match={activeMatch}
          deliveries={activeMatchDeliveries}
          players={players}
          onBack={() => handleNavigate('dashboard')}
          onOpenScorecard={() => activeMatchId && openScorecard(activeMatchId)}
        />
      )}

      {activeView === 'scorecard' && !isLoadingData && activeMatch && (
        <ScorecardView
          match={activeMatch}
          deliveries={activeMatchDeliveries}
          players={players}
          onBack={() => handleNavigate('dashboard')}
          onResumeScoring={() => activeMatchId && openLiveMatch(activeMatchId)}
        />
      )}

      {activeView === 'stats' && (
        <HistoryStatsView
          matches={matches}
          players={players}
          careerStats={careerDiagnostics.stats}
          excludedMatches={careerDiagnostics.excludedMatches}
          onViewScorecard={openScorecard}
          onSelectPlayer={setSelectedPlayer}
        />
      )}

      {activeView === 'data' && (
        <DataSettingsView
          counts={{
            players: players.length,
            teams: teams.length,
            matches: matches.length,
            deliveries: deliveriesCount,
          }}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      )}

      <PlayerProfileModal
        player={selectedPlayer}
        stats={selectedPlayer ? careerDiagnostics.stats.get(selectedPlayer.id) : undefined}
        teamStats={selectedPlayer ? careerDiagnostics.teamStats.get(selectedPlayer.id) : undefined}
        matches={matches}
        excludedMatches={careerDiagnostics.excludedMatches}
        onClose={() => setSelectedPlayer(null)}
      />
    </LayoutShell>
  );
}

export default function App() {
  return (
    <StorageErrorBoundary>
      <AppContent />
    </StorageErrorBoundary>
  );
}
