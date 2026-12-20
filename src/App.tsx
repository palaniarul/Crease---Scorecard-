import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/database';
import { computeAllPlayerCareerStats } from './engine/scoring';
import { useTheme } from './hooks/useTheme';
import type { Player } from './types/cricket';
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

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);

  const players = useLiveQuery(() => db.players.toArray(), [], []);
  const teams = useLiveQuery(() => db.teams.toArray(), [], []);
  const matches = useLiveQuery(() => db.matches.toArray(), [], []);
  const allDeliveries = useLiveQuery(() => db.deliveries.toArray(), [], []);

  const playerNameMap = useMemo(() => {
    const rec: Record<string, string> = {};
    for (const p of players) rec[p.id] = p.shortName || p.name;
    return rec;
  }, [players]);

  const careerStats = useMemo(
    () => computeAllPlayerCareerStats(matches, allDeliveries, playerNameMap),
    [matches, allDeliveries, playerNameMap]
  );

  const activeMatch = useMemo(
    () => (activeMatchId ? matches.find((m) => m.id === activeMatchId) : undefined),
    [matches, activeMatchId]
  );

  const activeMatchDeliveries = useMemo(
    () => (activeMatchId ? allDeliveries.filter((d) => d.matchId === activeMatchId) : []),
    [allDeliveries, activeMatchId]
  );

  const openLiveMatch = (matchId: string) => {
    setActiveMatchId(matchId);
    setActiveView('live');
  };

  const openScorecard = (matchId: string) => {
    setActiveMatchId(matchId);
    setActiveView('scorecard');
  };

  const handleNavigate = (view: AppView) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <LayoutShell
      activeView={activeView}
      onNavigate={handleNavigate}
      onNewMatch={() => handleNavigate('new-match')}
      hideBottomNav={activeView === 'live' || activeView === 'new-match'}
    >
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
          careerStats={careerStats}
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
          onMatchCreated={openLiveMatch}
        />
      )}

      {activeView === 'live' && activeMatch && (
        <LiveScoringView
          match={activeMatch}
          deliveries={activeMatchDeliveries}
          players={players}
          onBack={() => handleNavigate('dashboard')}
          onOpenScorecard={() => setActiveView('scorecard')}
        />
      )}

      {activeView === 'scorecard' && activeMatch && (
        <ScorecardView
          match={activeMatch}
          deliveries={activeMatchDeliveries}
          players={players}
          onBack={() => handleNavigate('dashboard')}
          onResumeScoring={() => setActiveView('live')}
        />
      )}

      {activeView === 'stats' && (
        <HistoryStatsView
          matches={matches}
          players={players}
          careerStats={careerStats}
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
            deliveries: allDeliveries.length,
          }}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      )}

      <PlayerProfileModal
        player={selectedPlayer}
        stats={selectedPlayer ? careerStats.get(selectedPlayer.id) : undefined}
        onClose={() => setSelectedPlayer(null)}
      />
    </LayoutShell>
  );
}
