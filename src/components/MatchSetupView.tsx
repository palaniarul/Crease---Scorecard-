import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Plus } from 'lucide-react';
import type { CommonPlayerMode, Match, MatchConfig, MatchMode, MatchSide, Player, Team, TossDecision } from '../types/cricket';
import { db, getDatabaseErrorMessage, refreshMatchSummary } from '../db/database';
import { computeMaxWicketsFromConfig } from '../engine/commonPlayer';
import { generateId } from '../engine/scoring';
import {
  createDefaultMatchRulesConfig,
  MAX_BALLS_PER_OVER,
  MAX_OVERS_PER_INNINGS,
  validateDeliveryRunCount,
  validateMatchRulesConfig,
} from '../utils/scoringUi';
import { MatchRulesEditor } from './MatchRulesEditor';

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

export function buildInitialCommonPlayerFields(
  mode: CommonPlayerMode,
  selectedCommonPlayerIds: readonly string[],
  sideAPlayerIds: readonly string[],
  sideBPlayerIds: readonly string[]
): Pick<Match, 'commonPlayerMode' | 'commonPlayerIds'> {
  if (mode !== 'explicit') {
    return { commonPlayerMode: 'none' };
  }
  const squadSet = new Set([...sideAPlayerIds, ...sideBPlayerIds]);
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const id of selectedCommonPlayerIds) {
    if (squadSet.has(id) && !seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }
  return {
    commonPlayerMode: 'explicit',
    commonPlayerIds: normalized,
  };
}

export function applyCommonPlayersToSides(
  sideA: MatchSide,
  sideB: MatchSide,
  mode: CommonPlayerMode,
  selectedCommonPlayerIds: readonly string[]
): { sideA: MatchSide; sideB: MatchSide } {
  const dedupe = (ids: readonly string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  };

  const baseA = dedupe(sideA.playerIds);
  const baseB = dedupe(sideB.playerIds);
  if (mode !== 'explicit') {
    return {
      sideA: { ...sideA, playerIds: baseA },
      sideB: { ...sideB, playerIds: baseB },
    };
  }

  const { commonPlayerIds = [] } = buildInitialCommonPlayerFields(
    mode,
    selectedCommonPlayerIds,
    baseA,
    baseB
  );
  if (commonPlayerIds.length === 0) {
    return {
      sideA: { ...sideA, playerIds: baseA },
      sideB: { ...sideB, playerIds: baseB },
    };
  }

  const nextA = dedupe([...baseA, ...commonPlayerIds]);
  const nextB = dedupe([...baseB, ...commonPlayerIds]);
  return {
    sideA: { ...sideA, playerIds: nextA },
    sideB: { ...sideB, playerIds: nextB },
  };
}

export const MatchSetupView: React.FC<MatchSetupViewProps> = ({
  teams,
  players,
  onCancel,
  onMatchCreated,
}) => {
  const [step, setStep] = useState<'setup' | 'rules' | 'openers'>('setup');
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

  // Match Rules configuration (shared with Live Scoring Rules modal; noBallPenalty defaults to 0)
  const [rulesConfig, setRulesConfig] = useState<MatchConfig>(() =>
    createDefaultMatchRulesConfig(teams.length >= 2 ? 'team' : 'casual')
  );

  // Common Player opt-in (strictly defaults to 'none'; never auto-classifies overlapping players)
  const [commonPlayerMode, setCommonPlayerMode] = useState<CommonPlayerMode>('none');
  const [commonPlayerIds, setCommonPlayerIds] = useState<string[]>([]);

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

  const baseSides = useMemo((): { sideA: MatchSide | null; sideB: MatchSide | null } => {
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

  const resolvedSides = useMemo((): { sideA: MatchSide | null; sideB: MatchSide | null } => {
    if (!baseSides.sideA || !baseSides.sideB) {
      return baseSides;
    }
    return applyCommonPlayersToSides(
      baseSides.sideA,
      baseSides.sideB,
      commonPlayerMode,
      commonPlayerIds
    );
  }, [baseSides, commonPlayerMode, commonPlayerIds]);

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
    const allowShared = commonPlayerMode === 'explicit';
    if (side === 'A') {
      setCasualAPlayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      if (!allowShared) {
        setCasualBPlayerIds((prev) => prev.filter((x) => x !== id));
      }
    } else {
      setCasualBPlayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      if (!allowShared) {
        setCasualAPlayerIds((prev) => prev.filter((x) => x !== id));
      }
    }
  };

  const handleCommonPlayerModeChange = (nextMode: CommonPlayerMode) => {
    setCommonPlayerMode(nextMode);
    if (nextMode === 'none') {
      setCommonPlayerIds([]);
      // Restore single-side casual exclusivity when turning explicit CP mode off.
      const sideASet = new Set(casualAPlayerIds);
      setCasualBPlayerIds((prev) => prev.filter((id) => !sideASet.has(id)));
    }
  };

  const toggleInitialCommonPlayer = (id: string) => {
    setCommonPlayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const maxPlayersOnPitch = Math.max(
    resolvedSides.sideA?.playerIds.length || 0,
    resolvedSides.sideB?.playerIds.length || 0
  );

  const handleProceedToRules = () => {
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
    const minPlayers = rulesConfig.lastManBatting ? 1 : 2;
    if (sideA.playerIds.length < minPlayers || sideB.playerIds.length < 1) {
      setError(
        rulesConfig.lastManBatting
          ? 'Add at least 1 player to each side.'
          : 'Add at least 2 players to each side (or enable Last Man Batting in Match Rules).'
      );
      return;
    }

    const oversCheck = validateDeliveryRunCount(rulesConfig.oversPerInnings, 'Overs per innings', {
      min: 1,
      max: MAX_OVERS_PER_INNINGS,
    });
    if (!oversCheck.ok) {
      setError(oversCheck.error);
      return;
    }
    const bpoCheck = validateDeliveryRunCount(rulesConfig.ballsPerOver, 'Balls per over', {
      min: 1,
      max: MAX_BALLS_PER_OVER,
    });
    if (!bpoCheck.ok) {
      setError(bpoCheck.error);
      return;
    }

    setRulesConfig((prev) => ({
      ...prev,
      mode,
      playersPerSide:
        mode === 'casual'
          ? Math.max(maxPlayersOnPitch, 1)
          : Math.max(prev.playersPerSide, maxPlayersOnPitch, 1),
    }));
    setStep('rules');
  };

  const handleProceedToOpeners = () => {
    setError('');
    const { sideA, sideB } = resolvedSides;
    if (!sideA || !sideB) {
      setError('Select two different teams to start.');
      return;
    }
    const validated = validateMatchRulesConfig({ ...rulesConfig, mode });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }
    const minPlayers = validated.config.lastManBatting ? 1 : 2;
    if (sideA.playerIds.length < minPlayers || sideB.playerIds.length < 1) {
      setError(
        validated.config.lastManBatting
          ? 'Add at least 1 player to each side.'
          : 'Add at least 2 players to each side (or enable Last Man Batting).'
      );
      return;
    }
    if (validated.config.playersPerSide < maxPlayersOnPitch) {
      setError(
        `Players per side (${validated.config.playersPerSide}) cannot be less than the selected squad size (${maxPlayersOnPitch}).`
      );
      return;
    }
    setRulesConfig(validated.config);

    const batSide = battingFirstIsA ? sideA : sideB;
    const bowlSide = battingFirstIsA ? sideB : sideA;
    const defaultStriker = batSide.playerIds[0] || '';
    const defaultNonStriker = batSide.playerIds[1] || '';
    const defaultBowler =
      commonPlayerMode === 'explicit'
        ? bowlSide.playerIds.find((id) => id !== defaultStriker && id !== defaultNonStriker) || ''
        : bowlSide.playerIds[0] || '';
    setStrikerId(defaultStriker);
    setNonStrikerId(defaultNonStriker);
    setBowlerId(defaultBowler);
    setStep('openers');
  };

  const handleOpeningStrikerChange = (nextStrikerId: string) => {
    setError('');
    setStrikerId(nextStrikerId);
    if (nextStrikerId && nonStrikerId === nextStrikerId) {
      setNonStrikerId('');
    }
    if (commonPlayerMode === 'explicit' && nextStrikerId && bowlerId === nextStrikerId) {
      setBowlerId('');
    }
  };

  const handleOpeningNonStrikerChange = (nextNonStrikerId: string) => {
    setError('');
    setNonStrikerId(nextNonStrikerId);
    if (commonPlayerMode === 'explicit' && nextNonStrikerId && bowlerId === nextNonStrikerId) {
      setBowlerId('');
    }
  };

  const handleStartMatch = async () => {
    if (submitting) return;
    setError('');
    if (!resolvedSides.sideA || !resolvedSides.sideB || !battingFirstSide || !bowlingFirstSide) return;

    const validated = validateMatchRulesConfig({ ...rulesConfig, mode });
    if (!validated.ok) {
      setError(validated.error);
      return;
    }
    if (validated.config.playersPerSide < maxPlayersOnPitch) {
      setError(
        `Players per side (${validated.config.playersPerSide}) cannot be less than the selected squad size (${maxPlayersOnPitch}).`
      );
      return;
    }
    if (!strikerId) {
      setError('Select the opening striker.');
      return;
    }
    if (!validated.config.lastManBatting && (!nonStrikerId || nonStrikerId === strikerId)) {
      setError('Select two different opening batters.');
      return;
    }
    if (!bowlerId) {
      setError('Select the opening bowler.');
      return;
    }
    if (
      commonPlayerMode === 'explicit' &&
      (bowlerId === strikerId || (Boolean(nonStrikerId) && bowlerId === nonStrikerId))
    ) {
      setError('Opening bowler cannot also open batting on the first ball.');
      return;
    }

    setSubmitting(true);
    try {
      const now = Date.now();
      const matchId = generateId('m');
      const config: MatchConfig = validated.config;

      const sideA: MatchSide =
        mode === 'casual' ? { ...resolvedSides.sideA, id: `${matchId}_a` } : resolvedSides.sideA;
      const sideB: MatchSide =
        mode === 'casual' ? { ...resolvedSides.sideB, id: `${matchId}_b` } : resolvedSides.sideB;

      const tossWinnerSideId = tossWinner === 'A' ? sideA.id : sideB.id;
      const battingFirstSideId = battingFirstIsA ? sideA.id : sideB.id;
      const bowlingFirstSideId = battingFirstIsA ? sideB.id : sideA.id;

      const uniqueBattingCount = new Set(battingFirstSide.playerIds).size;
      const maxWicketsAtStart = computeMaxWicketsFromConfig(config, uniqueBattingCount);

      const cpFields = buildInitialCommonPlayerFields(
        commonPlayerMode,
        commonPlayerIds,
        sideA.playerIds,
        sideB.playerIds
      );

      const match: Match = {
        id: matchId,
        title: title.trim() || `${sideA.shortCode} vs ${sideB.shortCode}`,
        venue: venue.trim(),
        date,
        mode,
        status: 'live',
        config,
        ...cpFields,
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
            maxWicketsAtStart,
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
          onClick={
            step === 'openers'
              ? () => setStep('rules')
              : step === 'rules'
                ? () => setStep('setup')
                : onCancel
          }
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#DFE4E1] dark:border-[#23302A] bg-white dark:bg-[#131B17] text-[#111815] dark:text-[#F1F5F3]"
          aria-label="Go back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold leading-none text-[#111815] dark:text-[#F1F5F3]">
            {step === 'setup'
              ? 'New Match'
              : step === 'rules'
                ? 'Match Rules'
                : 'Select Openers'}
          </h1>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
            {step === 'setup'
              ? 'Step 1 of 3 · Teams, format & toss'
              : step === 'rules'
                ? 'Step 2 of 3 · Configure extras, dismissals & limits'
                : `Step 3 of 3 · ${battingFirstSide?.name} batting first`}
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
                            inOther && commonPlayerMode !== 'explicit' ? 'opacity-40' : ''
                          }`}
                        >
                          <span className="truncate">
                            {p.name}
                            {inOther && commonPlayerMode === 'explicit' ? ' · on B' : ''}
                          </span>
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
                            inOther && commonPlayerMode !== 'explicit' ? 'opacity-40' : ''
                          }`}
                        >
                          <span className="truncate">
                            {p.name}
                            {inOther && commonPlayerMode === 'explicit' ? ' · on A' : ''}
                          </span>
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

          {/* Optional Explicit Common Player Opt-In (defaults strictly to 'none') */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                  Common Player Mode
                </h2>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
                  Off by default. Enable explicitly to allow designated players on both sides with full tracking.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D] shrink-0">
                <button
                  type="button"
                  onClick={() => handleCommonPlayerModeChange('none')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                    commonPlayerMode === 'none'
                      ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                      : 'text-[#526059] dark:text-[#8FA098]'
                  }`}
                >
                  Standard (Off)
                </button>
                <button
                  type="button"
                  onClick={() => handleCommonPlayerModeChange('explicit')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                    commonPlayerMode === 'explicit'
                      ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white shadow-xs'
                      : 'text-[#526059] dark:text-[#8FA098]'
                  }`}
                >
                  Explicit CP
                </button>
              </div>
            </div>

            {commonPlayerMode === 'explicit' && (() => {
              const baseSideASet = new Set(baseSides.sideA?.playerIds || []);
              const baseSideBSet = new Set(baseSides.sideB?.playerIds || []);
              const candidateIds = Array.from(new Set([...baseSideASet, ...baseSideBSet]));
              const activeCpCount = candidateIds.filter((id) => commonPlayerIds.includes(id)).length;
              return (
                <div className="space-y-2.5 pt-1">
                  <p className="text-[11px] text-[#526059] dark:text-[#8FA098]">
                    Select any initial Common Players below (players are never auto-classified). Selected players are included on both sides&apos; match squads for this match only — saved teams are not changed.
                  </p>
                  {candidateIds.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#DFE4E1] dark:border-[#23302A] p-3 text-xs text-[#526059] dark:text-[#8FA098]">
                      Select teams or add players to both sides first to designate initial Common Players.
                    </div>
                  ) : (
                    <>
                      <div className="max-h-44 overflow-y-auto rounded-xl border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
                        {candidateIds.map((id) => {
                          const selected = commonPlayerIds.includes(id);
                          const onA = baseSideASet.has(id);
                          const onB = baseSideBSet.has(id);
                          const sideLabel =
                            onA && onB
                              ? 'Both sides'
                              : selected
                                ? 'Added to both'
                                : onA
                                  ? baseSides.sideA?.shortCode || 'A'
                                  : baseSides.sideB?.shortCode || 'B';
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => toggleInitialCommonPlayer(id)}
                              className="w-full min-h-[40px] px-3 flex items-center justify-between gap-2 text-sm text-left"
                            >
                              <span className="truncate">
                                {playerMap.get(id)?.name || id}
                                {selected ? ' (CP)' : ''}
                              </span>
                              <span className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-medium text-[#526059] dark:text-[#8FA098]">
                                  {sideLabel}
                                </span>
                                {selected && (
                                  <Check className="w-4 h-4 text-[#0E6B47] dark:text-[#22A06B]" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {activeCpCount > 0 && resolvedSides.sideA && resolvedSides.sideB && (
                        <p className="text-[11px] font-medium text-[#0E6B47] dark:text-[#22A06B]">
                          Match squads: {resolvedSides.sideA.shortCode} {resolvedSides.sideA.playerIds.length} · {resolvedSides.sideB.shortCode} {resolvedSides.sideB.playerIds.length}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })()}
          </section>

          {/* Format Quick Settings (Full rules configured in Step 2) */}
          <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                Format
              </h2>
              <span className="text-xs text-[#526059] dark:text-[#8FA098]">
                Detailed rules in next step
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[2, 5, 6, 8, 10, 12, 15, 20, 50].map((ov) => (
                <button
                  key={ov}
                  type="button"
                  onClick={() => setRulesConfig((prev) => ({ ...prev, oversPerInnings: ov }))}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-mono-num font-semibold border transition-colors ${
                    rulesConfig.oversPerInnings === ov
                      ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47] dark:border-[#22A06B]'
                      : 'border-[#DFE4E1] dark:border-[#23302A] text-[#111815] dark:text-[#F1F5F3]'
                  }`}
                >
                  {ov} ov
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Overs / innings
                </label>
                <input
                  type="number"
                  min={1}
                  max={MAX_OVERS_PER_INNINGS}
                  step={1}
                  value={Number.isFinite(rulesConfig.oversPerInnings) ? rulesConfig.oversPerInnings : ''}
                  onChange={(e) =>
                    setRulesConfig((prev) => ({
                      ...prev,
                      oversPerInnings: e.target.value === '' ? Number.NaN : Number(e.target.value),
                    }))
                  }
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
                  max={MAX_BALLS_PER_OVER}
                  step={1}
                  value={Number.isFinite(rulesConfig.ballsPerOver) ? rulesConfig.ballsPerOver : ''}
                  onChange={(e) =>
                    setRulesConfig((prev) => ({
                      ...prev,
                      ballsPerOver: e.target.value === '' ? Number.NaN : Number(e.target.value),
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num"
                />
              </div>
            </div>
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
            onClick={handleProceedToRules}
            className="w-full min-h-[52px] rounded-2xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-base font-semibold transition-colors"
          >
            Next: Match Rules
          </button>
        </div>
      ) : step === 'rules' ? (
        <div className="space-y-6">
          <MatchRulesEditor
            value={rulesConfig}
            onChange={(next) => {
              setError('');
              setRulesConfig(next);
            }}
            minPlayersPerSide={Math.max(1, maxPlayersOnPitch)}
          />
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
                  onChange={(e) => handleOpeningStrikerChange(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                >
                  <option value="">Select striker...</option>
                  {battingFirstSide?.playerIds.map((id) => {
                    const isCp = commonPlayerMode === 'explicit' && commonPlayerIds.includes(id);
                    return (
                      <option key={id} value={id}>
                        {playerMap.get(id)?.name || id}
                        {isCp ? ' (CP)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Non-striker {rulesConfig.lastManBatting ? '(optional)' : ''}
                </label>
                <select
                  value={nonStrikerId}
                  onChange={(e) => handleOpeningNonStrikerChange(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
                >
                  <option value="">{rulesConfig.lastManBatting ? 'None (solo batting)' : 'Select non-striker...'}</option>
                  {battingFirstSide?.playerIds
                    .filter((id) => id !== strikerId)
                    .map((id) => {
                      const isCp = commonPlayerMode === 'explicit' && commonPlayerIds.includes(id);
                      return (
                        <option key={id} value={id}>
                          {playerMap.get(id)?.name || id}
                          {isCp ? ' (CP)' : ''}
                        </option>
                      );
                    })}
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
              onChange={(e) => {
                setError('');
                setBowlerId(e.target.value);
              }}
              className="w-full min-h-[48px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm"
            >
              <option value="">Select opening bowler...</option>
              {bowlingFirstSide?.playerIds.map((id) => {
                const isCp = commonPlayerMode === 'explicit' && commonPlayerIds.includes(id);
                const isOpeningBatter =
                  commonPlayerMode === 'explicit' &&
                  (id === strikerId || (Boolean(nonStrikerId) && id === nonStrikerId));
                return (
                  <option key={id} value={id} disabled={isOpeningBatter}>
                    {playerMap.get(id)?.name || id}
                    {isCp ? ' (CP)' : ''}
                    {isOpeningBatter ? ' — currently batting' : ''}
                  </option>
                );
              })}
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
