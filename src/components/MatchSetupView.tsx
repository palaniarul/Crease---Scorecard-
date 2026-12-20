import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Plus, Settings2 } from 'lucide-react';
import type { Match, MatchConfig, MatchMode, MatchSide, Player, Team, TossDecision } from '../types/cricket';
import { db, getDatabaseErrorMessage, refreshMatchSummary } from '../db/database';
import { generateId } from '../engine/scoring';
import { clampInt } from '../utils/recovery';

interface MatchSetupViewProps {
  teams: Team[];
  players: Player[];
  onCancel: () => void;
  onMatchCreated: (matchId: string) => void;
}

function makeShort(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0][0].toUpperCase()}. ${parts.slice(1).join(' ')}`;
}

export const MatchSetupView: React.FC<MatchSetupViewProps> = ({
  teams,
  players,
  onCancel,
  onMatchCreated,
}) => {
  const [step, setStep] = useState<'setup' | 'openers'>('setup');
  const [mode, setMode] = useState<MatchMode>(teams.length >= 2 ? 'team' : 'casual');
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Team vs Team selections
  const [teamAId, setTeamAId] = useState<string>(teams[0]?.id || '');
  const [teamBId, setTeamBId] = useState<string>(teams[1]?.id || '');

  // Casual mode selections (flexible player count)
  const [casualSideAName, setCasualSideAName] = useState('Side A');
  const [casualSideBName, setCasualSideBName] = useState('Side B');
  const [casualAPlayerIds, setCasualAPlayerIds] = useState<string[]>([]);
  const [casualBPlayerIds, setCasualBPlayerIds] = useState<string[]>([]);
  const [quickAName, setQuickAName] = useState('');
  const [quickBName, setQuickBName] = useState('');

  // Custom match configuration
  const [oversPerInnings, setOversPerInnings] = useState(10);
  const [ballsPerOver, setBallsPerOver] = useState(6);
  const [playersPerSide, setPlayersPerSide] = useState(11);
  const [lastManBatting, setLastManBatting] = useState(false);
  const [widePenalty, setWidePenalty] = useState(1);
  const [noBallPenalty, setNoBallPenalty] = useState(1);
  const [reballWides, setReballWides] = useState(true);
  const [reballNoBalls, setReballNoBalls] = useState(true);
  const [freeHitOnNoBall, setFreeHitOnNoBall] = useState(true);
  const [maxOversPerBowler, setMaxOversPerBowler] = useState<string>('');
  const [showAdvancedRules, setShowAdvancedRules] = useState(false);

  // Toss
  const [tossWinner, setTossWinner] = useState<'A' | 'B'>('A');
  const [tossDecision, setTossDecision] = useState<TossDecision>('bat');

  // Openers
  const [strikerId, setStrikerId] = useState('');
  const [nonStrikerId, setNonStrikerId] = useState('');
  const [bowlerId, setBowlerId] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const resolvedSides = useMemo((): { sideA: MatchSide | null; sideB: MatchSide | null } => {
    if (mode === 'team') {
      const tA = teams.find((t) => t.id === teamAId);
      const tB = teams.find((t) => t.id === teamBId);
      return {
        sideA: tA
          ? {
              id: tA.id,
              name: tA.name,
              shortCode: tA.shortCode,
              accentColor: tA.accentColor,
              playerIds: tA.playerIds.filter((id) => playerMap.has(id)),
            }
          : null,
        sideB: tB
          ? {
              id: tB.id,
              name: tB.name,
              shortCode: tB.shortCode,
              accentColor: tB.accentColor,
              playerIds: tB.playerIds.filter((id) => playerMap.has(id)),
            }
          : null,
      };
    }

    return {
      sideA: {
        id: 'casual_a',
        name: casualSideAName.trim() || 'Side A',
        shortCode: (casualSideAName.trim() || 'SA').slice(0, 3).toUpperCase(),
        accentColor: '#0E6B47',
        playerIds: casualAPlayerIds,
      },
      sideB: {
        id: 'casual_b',
        name: casualSideBName.trim() || 'Side B',
        shortCode: (casualSideBName.trim() || 'SB').slice(0, 3).toUpperCase(),
        accentColor: '#1D4ED8',
        playerIds: casualBPlayerIds,
      },
    };
  }, [mode, teams, teamAId, teamBId, casualSideAName, casualSideBName, casualAPlayerIds, casualBPlayerIds, playerMap]);

  const battingFirstIsA =
    (tossWinner === 'A' && tossDecision === 'bat') ||
    (tossWinner === 'B' && tossDecision === 'bowl');

  const battingFirstSide = battingFirstIsA ? resolvedSides.sideA : resolvedSides.sideB;
  const bowlingFirstSide = battingFirstIsA ? resolvedSides.sideB : resolvedSides.sideA;

  const quickAddCasualPlayer = async (side: 'A' | 'B') => {
    const raw = (side === 'A' ? quickAName : quickBName).trim();
    if (!raw) return;
    setError('');
    const now = Date.now();
    const newP: Player = {
      id: generateId('p'),
      name: raw,
      shortName: makeShort(raw),
      role: 'all-rounder',
      battingStyle: 'right-hand',
      bowlingStyle: 'right-arm-medium',
      createdAt: now,
      updatedAt: now,
    };
    try {
      await db.players.put(newP);
      if (side === 'A') {
        setCasualAPlayerIds((prev) => [...prev, newP.id]);
        setQuickAName('');
      } else {
        setCasualBPlayerIds((prev) => [...prev, newP.id]);
        setQuickBName('');
      }
    } catch (err) {
      setError(getDatabaseErrorMessage(err, 'Failed to add player. Please try again.'));
    }
  };

  const toggleCasualPlayer = (side: 'A' | 'B', id: string) => {
    if (side === 'A') {
      setCasualAPlayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      setCasualBPlayerIds((prev) => prev.filter((x) => x !== id));
    } else {
      setCasualBPlayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      setCasualAPlayerIds((prev) => prev.filter((x) => x !== id));
    }
  };

  const handleProceedToOpeners = () => {
    setError('');
    const { sideA, sideB } = resolvedSides;
    if (!sideA || !sideB) {
      setError('Select two different teams to start.');
      return;
    }
    if (mode === 'team' && sideA.id === sideB.id) {
      setError('Choose two different teams.');
      return;
    }
    const minPlayers = lastManBatting ? 1 : 2;
    if (sideA.playerIds.length < minPlayers || sideB.playerIds.length < 1) {
      setError(
        lastManBatting
          ? 'Add at least 1 player to each side.'
          : 'Add at least 2 players to each side (or enable Last Man Batting).'
      );
      return;
    }
    const safeOvers = clampInt(oversPerInnings, 1, 99, 10);
    const safeBpo = clampInt(ballsPerOver, 1, 12, 6);
    if (!Number.isInteger(oversPerInnings) || oversPerInnings < 1 || oversPerInnings > 99) {
      setError('Overs per innings must be a whole number between 1 and 99.');
      return;
    }
    if (!Number.isInteger(ballsPerOver) || ballsPerOver < 1 || ballsPerOver > 12) {
      setError('Balls per over must be a whole number between 1 and 12.');
      return;
    }
    if (maxOversPerBowler.trim()) {
      const parsedCap = Number(maxOversPerBowler);
      if (!Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > safeOvers) {
        setError(`Max overs per bowler must be a whole number between 1 and ${safeOvers}.`);
        return;
      }
    }
    setOversPerInnings(safeOvers);
    setBallsPerOver(safeBpo);

    const batSide = battingFirstIsA ? sideA : sideB;
    const bowlSide = battingFirstIsA ? sideB : sideA;
    setStrikerId(batSide.playerIds[0] || '');
    setNonStrikerId(batSide.playerIds[1] || '');
    setBowlerId(bowlSide.playerIds[0] || '');
    setStep('openers');
  };

  const handleStartMatch = async () => {
    if (submitting) return;
    setError('');
    if (!resolvedSides.sideA || !resolvedSides.sideB || !battingFirstSide || !bowlingFirstSide) return;
    if (!strikerId) {
      setError('Select the opening striker.');
      return;
    }
    if (!lastManBatting && (!nonStrikerId || nonStrikerId === strikerId)) {
      setError('Select two different opening batters.');
      return;
    }
    if (!bowlerId) {
      setError('Select the opening bowler.');
      return;
    }

    setSubmitting(true);
    try {
      const now = Date.now();
      const matchId = generateId('m');
      const maxPlayersOnPitch = Math.max(
        resolvedSides.sideA.playerIds.length,
        resolvedSides.sideB.playerIds.length
      );
      const safeOvers = clampInt(oversPerInnings, 1, 99, 10);
      const safeBpo = clampInt(ballsPerOver, 1, 12, 6);
      const parsedBowlerCap = maxOversPerBowler.trim() ? Number(maxOversPerBowler) : undefined;
      const safeBowlerCap =
        parsedBowlerCap !== undefined && Number.isFinite(parsedBowlerCap) && parsedBowlerCap > 0
          ? clampInt(parsedBowlerCap, 1, safeOvers, 1)
          : undefined;
      const config: MatchConfig = {
        mode,
        oversPerInnings: safeOvers,
        ballsPerOver: safeBpo,
        playersPerSide:
          mode === 'casual'
            ? maxPlayersOnPitch
            : Math.max(maxPlayersOnPitch, clampInt(playersPerSide, 1, 15, 11)),
        lastManBatting,
        widePenalty: clampInt(widePenalty, 0, 5, 1),
        noBallPenalty: clampInt(noBallPenalty, 0, 5, 1),
        reballWides,
        reballNoBalls,
        freeHitOnNoBall,
        maxOversPerBowler: safeBowlerCap,
      };

      const sideA: MatchSide =
        mode === 'casual' ? { ...resolvedSides.sideA, id: `${matchId}_a` } : resolvedSides.sideA;
      const sideB: MatchSide =
        mode === 'casual' ? { ...resolvedSides.sideB, id: `${matchId}_b` } : resolvedSides.sideB;

      const tossWinnerSideId = tossWinner === 'A' ? sideA.id : sideB.id;
      const battingFirstSideId = battingFirstIsA ? sideA.id : sideB.id;
      const bowlingFirstSideId = battingFirstIsA ? sideB.id : sideA.id;

      const match: Match = {
        id: matchId,
        title: title.trim() || `${sideA.shortCode} vs ${sideB.shortCode}`,
        venue: venue.trim(),
        date,
        mode,
        status: 'live',
        config,
        sideA,
        sideB,
        tossWinnerSideId,
        tossDecision,
        battingFirstSideId,
        currentInningsNumber: 1,
        inningsMeta: {
          1: {
            inningsNumber: 1,
            battingSideId: battingFirstSideId,
            bowlingSideId: bowlingFirstSideId,
            openerStrikerId: strikerId,
            openerNonStrikerId: nonStrikerId && nonStrikerId !== strikerId ? nonStrikerId : '',
            openingBowlerId: bowlerId,
            startedAt: now,
          },
        },
        createdAt: now,
        updatedAt: now,
      };

      await db.transaction('rw', [db.matches, db.deliveries], async () => {
        await db.matches.put(match);
        await refreshMatchSummary(matchId);
      });
      onMatchCreated(matchId);
    } catch (err) {
      setError(getDatabaseErrorMessage(err, 'Could not start the match. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={step === 'openers' ? () => setStep('setup') : onCancel}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-[#111815] dark:text-[#F1F5F3]"
          aria-label="Go back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold leading-none text-[#111815] dark:text-[#F1F5F3]">
            {step === 'setup' ? 'New Match' : 'Select Openers'}
          </h1>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
            {step === 'setup'
              ? 'Step 1 of 2 · Teams, format & toss'
              : `Step 2 of 2 · ${battingFirstSide?.name} batting first`}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-[#C02E2E]/10 border border-[#C02E2E]/25 px-4 py-3 text-sm font-medium text-[#C02E2E] dark:text-[#EF5350]">
          {error}
        </div>
      )}

      {step === 'setup' ? (
        <div className="space-y-6">
          {/* Match Mode Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#E7ECE9] dark:bg-[#18221D]">
            <button
              type="button"
              onClick={() => setMode('team')}
              className={`min-h-[44px] rounded-xl text-sm font-semibold transition-colors ${
                mode === 'team'
                  ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                  : 'text-[#526059] dark:text-[#8FA098]'
              }`}
            >
              Team vs Team
            </button>
            <button
              type="button"
              onClick={() => setMode('casual')}
              className={`min-h-[44px] rounded-xl text-sm font-semibold transition-colors ${
                mode === 'casual'
                  ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                  : 'text-[#526059] dark:text-[#8FA098]'
              }`}
            >
              Casual Match
            </button>
          </div>

          {/* Match Details */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Match Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Match title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Optional (e.g. Sunday League Final)"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                Venue
              </label>
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Optional (e.g. Central Ground)"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
              />
            </div>
          </section>

          {/* Sides Selection */}
          {mode === 'team' ? (
            <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
              <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                Select Teams
              </h2>
              {teams.length < 2 ? (
                <p className="text-sm text-[#526059] dark:text-[#8FA098]">
                  Create at least 2 teams in the Teams tab first, or switch to <button type="button" onClick={() => setMode('casual')} className="text-[#0E6B47] dark:text-[#22A06B] font-semibold underline">Casual Match</button> to pick any players on the spot.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Team A
                    </label>
                    <select
                      value={teamAId}
                      onChange={(e) => setTeamAId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    >
                      <option value="">Choose team...</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.playerIds.length} players)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Team B
                    </label>
                    <select
                      value={teamBId}
                      onChange={(e) => setTeamBId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    >
                      <option value="">Choose team...</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.playerIds.length} players)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-5">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                  Flexible Casual Sides
                </h2>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
                  Any number of players per side — even uneven teams (e.g. 4 vs 5 or street cricket).
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Side A */}
                <div className="space-y-3">
                  <input
                    type="text"
                    value={casualSideAName}
                    onChange={(e) => setCasualSideAName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-semibold"
                    placeholder="Side A name"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={quickAName}
                      onChange={(e) => setQuickAName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          quickAddCasualPlayer('A');
                        }
                      }}
                      placeholder="Add new player..."
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => quickAddCasualPlayer('A')}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white"
                      aria-label="Add player to Side A"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="text-xs text-[#526059] dark:text-[#8FA098]">
                    {casualAPlayerIds.length} selected
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-xl border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                    {players.map((p) => {
                      const active = casualAPlayerIds.includes(p.id);
                      const inOther = casualBPlayerIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleCasualPlayer('A', p.id)}
                          className={`w-full min-h-[40px] px-3 flex items-center justify-between text-sm text-left ${
                            inOther ? 'opacity-40' : ''
                          }`}
                        >
                          <span className="truncate">{p.name}</span>
                          {active && <Check className="w-4 h-4 text-[#0E6B47] dark:text-[#22A06B] shrink-0" />}
                        </button>
                      );
                    })}
                    {players.length === 0 && (
                      <div className="p-3 text-xs text-[#526059] dark:text-[#8FA098] text-center">
                        Add players above
                      </div>
                    )}
                  </div>
                </div>

                {/* Side B */}
                <div className="space-y-3">
                  <input
                    type="text"
                    value={casualSideBName}
                    onChange={(e) => setCasualSideBName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-semibold"
                    placeholder="Side B name"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={quickBName}
                      onChange={(e) => setQuickBName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          quickAddCasualPlayer('B');
                        }
                      }}
                      placeholder="Add new player..."
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => quickAddCasualPlayer('B')}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#1D4ED8] text-white"
                      aria-label="Add player to Side B"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="text-xs text-[#526059] dark:text-[#8FA098]">
                    {casualBPlayerIds.length} selected
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-xl border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                    {players.map((p) => {
                      const active = casualBPlayerIds.includes(p.id);
                      const inOther = casualAPlayerIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleCasualPlayer('B', p.id)}
                          className={`w-full min-h-[40px] px-3 flex items-center justify-between text-sm text-left ${
                            inOther ? 'opacity-40' : ''
                          }`}
                        >
                          <span className="truncate">{p.name}</span>
                          {active && <Check className="w-4 h-4 text-[#1D4ED8] shrink-0" />}
                        </button>
                      );
                    })}
                    {players.length === 0 && (
                      <div className="p-3 text-xs text-[#526059] dark:text-[#8FA098] text-center">
                        Add players above
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Overs & Rules Configuration */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                Format & Rules
              </h2>
              <button
                type="button"
                onClick={() => setShowAdvancedRules((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0E6B47] dark:text-[#22A06B]"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>{showAdvancedRules ? 'Hide custom rules' : 'Custom rules'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[2, 5, 6, 8, 10, 12, 15, 20, 50].map((ov) => (
                <button
                  key={ov}
                  type="button"
                  onClick={() => setOversPerInnings(ov)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-mono-num font-semibold border transition-colors ${
                    oversPerInnings === ov
                      ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                      : 'border-[#DFE4E1] dark:border-[#23302A] text-[#111815] dark:text-[#F1F5F3]'
                  }`}
                >
                  {ov} ov
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Overs / innings
                </label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={oversPerInnings}
                  onChange={(e) => setOversPerInnings(clampInt(Number(e.target.value), 1, 99, 1))}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Balls / over
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  step={1}
                  value={ballsPerOver}
                  onChange={(e) => setBallsPerOver(clampInt(Number(e.target.value), 1, 12, 6))}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Max overs / bowler
                </label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={maxOversPerBowler}
                  onChange={(e) => setMaxOversPerBowler(e.target.value)}
                  placeholder="No limit"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                />
              </div>
            </div>

            {showAdvancedRules && (
              <div className="pt-3 border-t border-[#DFE4E1] dark:border-[#23302A] space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Wide penalty
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5}
                      value={widePenalty}
                      onChange={(e) => setWidePenalty(clampInt(Number(e.target.value), 0, 5, 0))}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      No-ball penalty
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5}
                      step={1}
                      value={noBallPenalty}
                      onChange={(e) => setNoBallPenalty(clampInt(Number(e.target.value), 0, 5, 0))}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                      Players / side
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      step={1}
                      value={playersPerSide}
                      onChange={(e) => setPlayersPerSide(clampInt(Number(e.target.value), 1, 15, 11))}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                  {[
                    { label: 'Last man batting (casual)', checked: lastManBatting, set: setLastManBatting },
                    { label: 'Free hit on no-ball', checked: freeHitOnNoBall, set: setFreeHitOnNoBall },
                    { label: 'Re-bowl wides', checked: reballWides, set: setReballWides },
                    { label: 'Re-bowl no-balls', checked: reballNoBalls, set: setReballNoBalls },
                  ].map((item) => (
                    <label
                      key={item.label}
                      className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer"
                    >
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => item.set(e.target.checked)}
                        className="w-4 h-4 accent-[#0E6B47]"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Toss */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Toss
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1.5">
                  Toss winner
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTossWinner('A')}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border truncate ${
                      tossWinner === 'A'
                        ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                        : 'border-[#DFE4E1] dark:border-[#23302A]'
                    }`}
                  >
                    {resolvedSides.sideA?.name || 'Side A'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTossWinner('B')}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border truncate ${
                      tossWinner === 'B'
                        ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                        : 'border-[#DFE4E1] dark:border-[#23302A]'
                    }`}
                  >
                    {resolvedSides.sideB?.name || 'Side B'}
                  </button>
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1.5">
                  Elected to
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTossDecision('bat')}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border ${
                      tossDecision === 'bat'
                        ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                        : 'border-[#DFE4E1] dark:border-[#23302A]'
                    }`}
                  >
                    Bat First
                  </button>
                  <button
                    type="button"
                    onClick={() => setTossDecision('bowl')}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border ${
                      tossDecision === 'bowl'
                        ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                        : 'border-[#DFE4E1] dark:border-[#23302A]'
                    }`}
                  >
                    Bowl First
                  </button>
                </div>
              </div>
            </div>
          </section>

          <button
            type="button"
            onClick={handleProceedToOpeners}
            className="w-full min-h-[52px] rounded-2xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-base font-semibold transition-colors"
          >
            Next: Select Openers
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Opening Batters — {battingFirstSide?.name}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Striker (faces ball 1)
                </label>
                <select
                  value={strikerId}
                  onChange={(e) => setStrikerId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                >
                  <option value="">Select striker...</option>
                  {battingFirstSide?.playerIds.map((id) => (
                    <option key={id} value={id}>
                      {playerMap.get(id)?.name || id}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Non-striker {lastManBatting ? '(optional)' : ''}
                </label>
                <select
                  value={nonStrikerId}
                  onChange={(e) => setNonStrikerId(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                >
                  <option value="">{lastManBatting ? 'None (solo batting)' : 'Select non-striker...'}</option>
                  {battingFirstSide?.playerIds
                    .filter((id) => id !== strikerId)
                    .map((id) => (
                      <option key={id} value={id}>
                        {playerMap.get(id)?.name || id}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          </section>

          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
              Opening Bowler — {bowlingFirstSide?.name}
            </h2>
            <select
              value={bowlerId}
              onChange={(e) => setBowlerId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
            >
              <option value="">Select opening bowler...</option>
              {bowlingFirstSide?.playerIds.map((id) => (
                <option key={id} value={id}>
                  {playerMap.get(id)?.name || id}
                </option>
              ))}
            </select>
          </section>

          <button
            type="button"
            disabled={submitting}
            onClick={handleStartMatch}
            className="w-full min-h-[54px] rounded-2xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-base font-semibold transition-colors disabled:opacity-50"
          >
            {submitting ? 'Starting Match...' : 'Start Live Scoring'}
          </button>
        </div>
      )}
    </div>
  );
};
