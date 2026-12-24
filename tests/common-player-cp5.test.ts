import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DeliveryEvent, Match, MatchConfig, MatchSide, Player } from '../src/types/cricket';
import {
  applyMembershipChangeAtomically,
  db,
  recordDeliveryAtomically,
} from '../src/db/database';
import {
  computeAllPlayerCareerStats,
  computeAllPlayerCareerStatsWithDiagnostics,
  computeInnings,
} from '../src/engine/scoring';
import { getEligibleRosterForSideAtDeliveryCount } from '../src/engine/commonPlayer';
import { HistoryStatsView } from '../src/components/HistoryStatsView';
import { PlayerProfileModal } from '../src/components/PlayerProfileModal';
import { ScorecardView } from '../src/components/ScorecardView';
import {
  FORCED_BOWLER_REPLACEMENT_OPTIONS,
  LiveScoringView,
  getAllowedMidOverBowlerReplacementReasons,
  getUnfinishedOverBowlerIdForUi,
  isForcedMidOverBowlerReplacementRequired,
} from '../src/components/LiveScoringView';
import { RecentBallsDrawer } from '../src/components/RecentBallsDrawer';
import {
  EditDeliveryModal,
  getBowledDeliveryCountBeforeTarget,
  getEditDeliveryEligibleRosters,
} from '../src/components/EditDeliveryModal';
import {
  MatchSetupView,
  applyCommonPlayersToSides,
  buildInitialCommonPlayerFields,
} from '../src/components/MatchSetupView';
import {
  MembershipSheet,
  buildPromoteAndAddEvents,
} from '../src/components/MembershipSheet';

function makePlayer(id: string, name: string, shortName: string): Player {
  return {
    id,
    name,
    shortName,
    role: 'all-rounder',
    battingStyle: 'right-hand',
    bowlingStyle: 'right-arm-medium',
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'team',
    oversPerInnings: 2,
    ballsPerOver: 6,
    playersPerSide: 3,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: 0,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    ...overrides,
  };
}

function makeSide(id: string, name: string, shortCode: string, playerIds: string[]): MatchSide {
  return {
    id,
    name,
    shortCode,
    accentColor: '#0E6B47',
    playerIds,
  };
}

function makeDelivery(
  matchId: string,
  sequence: number,
  overrides: Partial<DeliveryEvent> = {}
): DeliveryEvent {
  return {
    id: `${matchId}_d${sequence}`,
    matchId,
    inningsNumber: 1,
    sequence,
    timestamp: 1000 + sequence,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'p4',
    batRuns: 1,
    extraRuns: 0,
    ...overrides,
  };
}

const PLAYERS: Player[] = [
  makePlayer('p1', 'Aarav Sharma', 'A. Sharma'),
  makePlayer('p2', 'Vikram Rao', 'V. Rao'),
  makePlayer('p3', 'Kabir Nair', 'K. Nair'),
  makePlayer('p4', 'Dev Patel', 'D. Patel'),
  makePlayer('p5', 'Rohan Mehta', 'R. Mehta'),
];

const PLAYER_NAME_MAP: Record<string, string> = Object.fromEntries(
  PLAYERS.map((p) => [p.id, p.shortName])
);

const NOOP = () => {};

describe('CP-5A: Career Diagnostics & HistoryStatsView', () => {
  it('surfaces excluded matches with title, date, innings, reasons and issue codes without hiding or mutating records', () => {
    const validMatch: Match = {
      id: 'm_valid',
      title: 'Valid League Match',
      venue: 'Oval',
      date: '2026-12-01',
      mode: 'team',
      status: 'completed',
      config: makeConfig(),
      sideA: makeSide('tA', 'Tigers', 'TIG', ['p1', 'p2']),
      sideB: makeSide('tB', 'Lions', 'LIO', ['p4', 'p5']),
      tossWinnerSideId: 'tA',
      tossDecision: 'bat',
      battingFirstSideId: 'tA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'tA',
          bowlingSideId: 'tB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const invalidMatch: Match = {
      id: 'm_invalid',
      title: 'Broken Side Match',
      venue: 'Park',
      date: '2026-12-05',
      mode: 'casual',
      status: 'completed',
      config: makeConfig({ mode: 'casual' }),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      sideA: makeSide('m_invalid_a', 'Alpha', 'ALP', ['p1', 'p2']),
      sideB: makeSide('m_invalid_b', 'Beta', 'BET', ['p4', 'p5']),
      tossWinnerSideId: 'm_invalid_a',
      tossDecision: 'bat',
      battingFirstSideId: 'm_invalid_a',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'm_invalid_a',
          bowlingSideId: 'm_invalid_b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 300,
        },
      },
      createdAt: 300,
      updatedAt: 400,
    };

    const deliveries: DeliveryEvent[] = [
      makeDelivery('m_valid', 1, { batRuns: 4, strikerId: 'p1', nonStrikerId: 'p2', bowlerId: 'p4' }),
      makeDelivery('m_invalid', 1, {
        batRuns: 6,
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        battingSideId: 'm_invalid_a',
        // Deliberately omit bowlingSideId to trigger blocking 'partial-explicit-sides'
      }),
    ];

    const matchesSnapshot = structuredClone([validMatch, invalidMatch]);
    const deliveriesSnapshot = structuredClone(deliveries);

    const diagnostics = computeAllPlayerCareerStatsWithDiagnostics(
      [validMatch, invalidMatch],
      deliveries,
      PLAYER_NAME_MAP
    );
    const legacyUnified = computeAllPlayerCareerStats(
      [validMatch, invalidMatch],
      deliveries,
      PLAYER_NAME_MAP
    );

    // Unified stats unchanged and only from validMatch
    assert.equal(diagnostics.stats.get('p1')?.runs, 4);
    assert.equal(legacyUnified.get('p1')?.runs, 4);
    assert.equal(diagnostics.teamStats.get('p1')?.get('tA')?.runs, 4);
    assert.equal(diagnostics.teamStats.get('p1')?.has('m_invalid_a'), false);
    assert.equal(diagnostics.excludedMatches.length, 1);

    const em = diagnostics.excludedMatches[0];
    assert.equal(em.matchId, 'm_invalid');
    assert.ok(em.issueCodes.includes('partial-explicit-sides'));
    assert.deepEqual(em.inningsNumbers, [1]);

    // Input records untouched
    assert.deepEqual([validMatch, invalidMatch], matchesSnapshot);
    assert.deepEqual(deliveries, deliveriesSnapshot);

    const html = renderToStaticMarkup(
      React.createElement(HistoryStatsView, {
        matches: [validMatch, invalidMatch],
        players: PLAYERS,
        careerStats: diagnostics.stats,
        excludedMatches: diagnostics.excludedMatches,
        onViewScorecard: NOOP,
        onSelectPlayer: NOOP,
      })
    );

    assert.match(html, /1 match excluded from career stats/);
    assert.match(html, /Broken Side Match/);
    assert.match(html, /2026-12-05/);
    assert.match(html, /Innings 1/);
    assert.match(html, /partial-explicit-sides/);
    assert.match(html, new RegExp(em.reasons[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    // Both matches stay visible in Match History tab
    assert.match(html, /Valid League Match/);
    assert.match(html, /Excluded from stats/);
  });
});

describe('CP-5A: Team-wise Breakdown in PlayerProfileModal', () => {
  it('keeps identical casual team names as separate MatchSide.id rows with Casual badge and latest date', () => {
    const casual1: Match = {
      id: 'mc1',
      title: 'Casual Game 1',
      venue: 'Ground A',
      date: '2026-11-10',
      mode: 'casual',
      status: 'completed',
      config: makeConfig({ mode: 'casual' }),
      sideA: makeSide('mc1_a', 'Sunday XI', 'SUN', ['p1', 'p2']),
      sideB: makeSide('mc1_b', 'Weekend XI', 'WKD', ['p4', 'p5']),
      tossWinnerSideId: 'mc1_a',
      tossDecision: 'bat',
      battingFirstSideId: 'mc1_a',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'mc1_a',
          bowlingSideId: 'mc1_b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 110,
    };

    const casual2: Match = {
      id: 'mc2',
      title: 'Casual Game 2',
      venue: 'Ground B',
      date: '2026-12-12',
      mode: 'casual',
      status: 'completed',
      config: makeConfig({ mode: 'casual' }),
      sideA: makeSide('mc2_a', 'Sunday XI', 'SUN', ['p1', 'p3']),
      sideB: makeSide('mc2_b', 'Friends XI', 'FRD', ['p4', 'p5']),
      tossWinnerSideId: 'mc2_a',
      tossDecision: 'bat',
      battingFirstSideId: 'mc2_a',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'mc2_a',
          bowlingSideId: 'mc2_b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p3',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 200,
        },
      },
      createdAt: 200,
      updatedAt: 210,
    };

    const deliveries: DeliveryEvent[] = [
      makeDelivery('mc1', 1, { batRuns: 2, strikerId: 'p1', nonStrikerId: 'p2', bowlerId: 'p4' }),
      makeDelivery('mc2', 1, { batRuns: 6, strikerId: 'p1', nonStrikerId: 'p3', bowlerId: 'p4' }),
    ];

    const diagnostics = computeAllPlayerCareerStatsWithDiagnostics(
      [casual1, casual2],
      deliveries,
      PLAYER_NAME_MAP
    );
    const p1Stats = diagnostics.stats.get('p1')!;
    const p1Teams = diagnostics.teamStats.get('p1')!;

    assert.equal(p1Stats.runs, 8);
    assert.equal(p1Stats.matches, 2);
    assert.equal(p1Teams.size, 2);

    const html = renderToStaticMarkup(
      React.createElement(PlayerProfileModal, {
        player: PLAYERS[0],
        stats: p1Stats,
        teamStats: p1Teams,
        matches: [casual1, casual2],
        excludedMatches: diagnostics.excludedMatches,
        onClose: NOOP,
      })
    );

    assert.match(html, /By Team \/ Side/);
    assert.match(html, /data-side-id="mc1_a"/);
    assert.match(html, /data-side-id="mc2_a"/);
    assert.equal((html.match(/Sunday XI/g) || []).length, 2);
    assert.equal((html.match(/>Casual</g) || []).length, 2);
    assert.match(html, /Latest: 2026-11-10/);
    assert.match(html, /Latest: 2026-12-12/);
    // Each row keeps its own batting runs intact
    assert.match(html, /2 \(1\)/);
    assert.match(html, /6 \(1\)/);
  });
});

describe('CP-5A: Non-Retrospective (CP) Display', () => {
  it('shows no (CP) on deliveries 1..k, shows (CP) after k and in latest summary, counting wides and ignoring non-delivery events', () => {
    const match: Match = {
      id: 'm_cp',
      title: 'CP Promotion Match',
      venue: 'Main',
      date: '2026-12-20',
      mode: 'team',
      status: 'live',
      config: makeConfig({ allowRetiredHurt: true }),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        {
          id: 'mh_1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 2,
          reason: 'mid-match-common-player',
          recordedAt: 5000,
        },
        {
          id: 'mh_2',
          playerId: 'p1',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 2,
          reason: 'mid-match-common-player',
          recordedAt: 5001,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    // seq 1: wide (bowled #1, prior=0)
    // seq 2: retired-hurt on p2 (non-delivery event -> does NOT increment bowled count!)
    // seq 3: legal dot (bowled #2, prior=1) -> still NO (CP)
    // seq 4: legal 4 runs (bowled #3, prior=2) -> promoted at 2, SO SHOWS (CP)!
    const deliveries: DeliveryEvent[] = [
      makeDelivery('m_cp', 1, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        extraType: 'wide',
        extraRuns: 1,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      makeDelivery('m_cp', 2, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        extraRuns: 0,
        wicket: {
          dismissalType: 'retired-hurt',
          dismissedPlayerId: 'p2',
          nextBatterId: 'p3',
        },
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      makeDelivery('m_cp', 3, {
        strikerId: 'p1',
        nonStrikerId: 'p3',
        bowlerId: 'p4',
        batRuns: 0,
        extraRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      makeDelivery('m_cp', 4, {
        strikerId: 'p1',
        nonStrikerId: 'p3',
        bowlerId: 'p4',
        batRuns: 4,
        extraRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
    ];

    // LiveScoringView renders inline Recent Balls (newest first) + active crease players
    const liveHtml = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match,
        deliveries,
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );

    // Active striker (currentBowledCount === 3 >= 2) displays (CP)
    assert.match(liveHtml, /Aarav Sharma \(CP\)/);

    // Recent Balls log renders 4 rows (newest first):
    // seq 4 (prior=2): "D. Patel to A. Sharma (CP)"
    // seq 3 (prior=1): "D. Patel to A. Sharma" (no CP)
    // seq 2 (prior=1, retired-hurt): "D. Patel to A. Sharma" (no CP)
    // seq 1 (prior=0, wide): "D. Patel to A. Sharma" (no CP)
    const cpRecentMatches = liveHtml.match(/D\. Patel to A\. Sharma \(CP\)/g) || [];
    const plainRecentMatches = liveHtml.match(/D\. Patel to A\. Sharma(?! \(CP\))/g) || [];
    assert.equal(cpRecentMatches.length, 1);
    assert.equal(plainRecentMatches.length, 3);

    // ScorecardView summary tab displays latest effective state with (CP)
    const scorecardHtml = renderToStaticMarkup(
      React.createElement(ScorecardView, {
        match,
        deliveries,
        players: PLAYERS,
        onBack: NOOP,
        onResumeScoring: NOOP,
      })
    );
    assert.match(scorecardHtml, /Aarav Sharma \(CP\)/);
  });

  it('shows NO (CP) on Fall of Wickets for wickets before promotion, and shows (CP) for wickets after promotion', () => {
    const match: Match = {
      id: 'm_fow',
      title: 'FoW Promotion Match',
      venue: 'Main',
      date: '2026-12-21',
      mode: 'team',
      status: 'live',
      config: makeConfig(),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        {
          id: 'mh_p2',
          playerId: 'p2',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 6000,
        },
        {
          id: 'mh_p2_b',
          playerId: 'p2',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 6001,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    // Wicket on delivery 1 (prior=0 < 1) -> FoW must NOT show (CP)
    const beforeDeliveries: DeliveryEvent[] = [
      makeDelivery('m_fow', 1, {
        strikerId: 'p2',
        nonStrikerId: 'p1',
        bowlerId: 'p4',
        batRuns: 0,
        wicket: {
          dismissalType: 'bowled',
          dismissedPlayerId: 'p2',
          nextBatterId: 'p3',
        },
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
    ];

    const beforeHtml = renderToStaticMarkup(
      React.createElement(ScorecardView, {
        match,
        deliveries: beforeDeliveries,
        players: PLAYERS,
        onBack: NOOP,
        onResumeScoring: NOOP,
      })
    );
    // Latest summary batting table shows (CP)
    assert.match(beforeHtml, /Vikram Rao \(CP\)/);
    // Fall of Wickets (at delivery 1, prior=0) uses shortName and must NOT show (CP)
    const fowBefore = beforeHtml.split('Fall of Wickets')[1]?.split('Partnerships')[0] || '';
    assert.match(fowBefore, /V\. Rao/);
    assert.doesNotMatch(fowBefore, /V\. Rao \(CP\)/);

    // Same wicket moved to delivery 2 (prior=1 >= 1) -> FoW MUST show (CP)
    const afterDeliveries: DeliveryEvent[] = [
      makeDelivery('m_fow', 1, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 1,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      makeDelivery('m_fow', 2, {
        strikerId: 'p2',
        nonStrikerId: 'p1',
        bowlerId: 'p4',
        batRuns: 0,
        wicket: {
          dismissalType: 'bowled',
          dismissedPlayerId: 'p2',
          nextBatterId: 'p3',
        },
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
    ];

    const afterHtml = renderToStaticMarkup(
      React.createElement(ScorecardView, {
        match,
        deliveries: afterDeliveries,
        players: PLAYERS,
        onBack: NOOP,
        onResumeScoring: NOOP,
      })
    );
    const fowAfter = afterHtml.split('Fall of Wickets')[1]?.split('Partnerships')[0] || '';
    assert.match(fowAfter, /V\. Rao \(CP\)/);
  });

  it('never displays (CP) for legacy non-CP matches with overlapping player IDs', () => {
    const legacyMatch: Match = {
      id: 'm_legacy',
      title: 'Legacy Overlap Match',
      venue: 'Club',
      date: '2026-10-01',
      mode: 'casual',
      status: 'live',
      config: makeConfig({ mode: 'casual' }), // commonPlayerMode omitted (legacy non-CP)
      sideA: makeSide('m_legacy_a', 'A XI', 'AX', ['p1', 'p2']),
      sideB: makeSide('m_legacy_b', 'B XI', 'BX', ['p1', 'p4']), // Overlapping p1
      tossWinnerSideId: 'm_legacy_a',
      tossDecision: 'bat',
      battingFirstSideId: 'm_legacy_a',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'm_legacy_a',
          bowlingSideId: 'm_legacy_b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const deliveries = [
      makeDelivery('m_legacy', 1, { strikerId: 'p1', nonStrikerId: 'p2', bowlerId: 'p4', batRuns: 2 }),
    ];

    const liveHtml = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match: legacyMatch,
        deliveries,
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );
    const scorecardHtml = renderToStaticMarkup(
      React.createElement(ScorecardView, {
        match: legacyMatch,
        deliveries,
        players: PLAYERS,
        onBack: NOOP,
        onResumeScoring: NOOP,
      })
    );

    assert.doesNotMatch(liveHtml, /\(CP\)/);
    assert.doesNotMatch(scorecardHtml, /\(CP\)/);
    assert.match(scorecardHtml, /Aarav Sharma/);
  });
});

describe('CP-5B: RecentBallsDrawer Historical (CP) Labels', () => {
  it('labels only deliveries after promotion (counting wides and no-balls, ignoring non-delivery events)', () => {
    const match: Match = {
      id: 'm_drawer',
      title: 'Drawer Promotion Match',
      venue: 'Main',
      date: '2026-12-22',
      mode: 'team',
      status: 'live',
      config: makeConfig({ allowRetiredHurt: true }),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        {
          id: 'mh_1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 2,
          reason: 'mid-match-common-player',
          recordedAt: 7000,
        },
        {
          id: 'mh_2',
          playerId: 'p1',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 2,
          reason: 'mid-match-common-player',
          recordedAt: 7001,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const deliveries: DeliveryEvent[] = [
      // seq 1: wide (bowled #1, prior=0) -> NO (CP)
      makeDelivery('m_drawer', 1, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        extraType: 'wide',
        extraRuns: 1,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      // seq 2: retired-hurt (non-delivery, prior=1) -> NO (CP), does NOT increment bowled count
      makeDelivery('m_drawer', 2, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        extraRuns: 0,
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p2', nextBatterId: 'p3' },
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      // seq 3: no-ball (bowled #2, prior=1) -> NO (CP)
      makeDelivery('m_drawer', 3, {
        strikerId: 'p1',
        nonStrikerId: 'p3',
        bowlerId: 'p4',
        batRuns: 1,
        extraType: 'no-ball',
        extraRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
      // seq 4: legal ball (bowled #3, prior=2) -> SHOWS (CP)
      makeDelivery('m_drawer', 4, {
        strikerId: 'p1',
        nonStrikerId: 'p3',
        bowlerId: 'p4',
        batRuns: 4,
        extraRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      }),
    ];

    const inn1 = computeInnings(
      match.inningsMeta[1],
      deliveries,
      match.sideA,
      match.config,
      PLAYER_NAME_MAP,
      undefined,
      0,
      { match }
    );

    // Without passing priorBowledCountById, drawer computes exact counts itself
    const html = renderToStaticMarkup(
      React.createElement(RecentBallsDrawer, {
        open: true,
        defaultInnings: 1,
        inn1,
        inn1Label: 'SDA',
        match,
        playerNameMap: PLAYER_NAME_MAP,
        isReadOnly: false,
        isBusy: false,
        badgeClass: () => '',
        onClose: NOOP,
        onEditBall: NOOP,
        onDeleteBall: NOOP,
      })
    );

    const cpMatches = html.match(/D\. Patel to A\. Sharma \(CP\)/g) || [];
    const plainMatches = html.match(/D\. Patel to A\. Sharma(?! \(CP\))/g) || [];
    assert.equal(cpMatches.length, 1);
    assert.equal(plainMatches.length, 3);
  });

  it('never renders (CP) for legacy non-CP overlapping matches in RecentBallsDrawer', () => {
    const legacyMatch: Match = {
      id: 'm_drawer_legacy',
      title: 'Legacy Drawer Match',
      venue: 'Club',
      date: '2026-10-01',
      mode: 'casual',
      status: 'live',
      config: makeConfig({ mode: 'casual' }),
      sideA: makeSide('m_drawer_legacy_a', 'A XI', 'AX', ['p1', 'p2']),
      sideB: makeSide('m_drawer_legacy_b', 'B XI', 'BX', ['p1', 'p4']),
      tossWinnerSideId: 'm_drawer_legacy_a',
      tossDecision: 'bat',
      battingFirstSideId: 'm_drawer_legacy_a',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'm_drawer_legacy_a',
          bowlingSideId: 'm_drawer_legacy_b',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };
    const deliveries = [makeDelivery('m_drawer_legacy', 1)];
    const inn1 = computeInnings(
      legacyMatch.inningsMeta[1],
      deliveries,
      legacyMatch.sideA,
      legacyMatch.config,
      PLAYER_NAME_MAP,
      undefined,
      0,
      { match: legacyMatch }
    );
    const html = renderToStaticMarkup(
      React.createElement(RecentBallsDrawer, {
        open: true,
        defaultInnings: 1,
        inn1,
        inn1Label: 'AX',
        match: legacyMatch,
        playerNameMap: PLAYER_NAME_MAP,
        isReadOnly: false,
        isBusy: false,
        badgeClass: () => '',
        onClose: NOOP,
        onEditBall: NOOP,
        onDeleteBall: NOOP,
      })
    );
    assert.doesNotMatch(html, /\(CP\)/);
  });
});

describe('CP-5B: EditDeliveryModal Timeline-Filtered Eligibility', () => {
  it('reconstructs prior bowled count across wides, no-balls, non-delivery events, and innings', () => {
    const allDeliveries: DeliveryEvent[] = [
      makeDelivery('m_cnt', 1, { inningsNumber: 1, extraType: 'wide', extraRuns: 1, batRuns: 0 }), // bowled #1
      makeDelivery('m_cnt', 2, {
        inningsNumber: 1,
        batRuns: 0,
        wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p2' },
      }), // non-delivery
      makeDelivery('m_cnt', 3, { inningsNumber: 1, extraType: 'no-ball', batRuns: 1 }), // bowled #2
      makeDelivery('m_cnt', 4, {
        inningsNumber: 1,
        batRuns: 0,
        wicket: { dismissalType: 'timed-out', dismissedPlayerId: 'p3' },
      }), // non-delivery
      makeDelivery('m_cnt', 1, { inningsNumber: 2, batRuns: 2, id: 'm_cnt_i2_d1' }), // bowled #3 (prior = 2)
      makeDelivery('m_cnt', 2, { inningsNumber: 2, batRuns: 1, id: 'm_cnt_i2_d2' }), // bowled #4 (prior = 3)
    ];

    assert.equal(getBowledDeliveryCountBeforeTarget(allDeliveries, allDeliveries[0]), 0);
    assert.equal(getBowledDeliveryCountBeforeTarget(allDeliveries, allDeliveries[2]), 1);
    assert.equal(getBowledDeliveryCountBeforeTarget(allDeliveries, allDeliveries[4]), 2);
    assert.equal(getBowledDeliveryCountBeforeTarget(allDeliveries, allDeliveries[5]), 3);
  });

  it('tracks add-side, promote-common, deactivate-side, activate-side, remove, and fielder exclusions before targetBall', () => {
    const match: Match = {
      id: 'm_edit',
      title: 'Membership Timeline Match',
      venue: 'Oval',
      date: '2026-12-23',
      mode: 'team',
      status: 'live',
      config: makeConfig(),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        // After bowled #1: promote p1 and add p1 to sB
        {
          id: 'mh_1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 1001,
        },
        {
          id: 'mh_2',
          playerId: 'p1',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 1002,
        },
        // After bowled #2: deactivate p5 on sB and remove p3 from sA
        {
          id: 'mh_3',
          playerId: 'p5',
          sideId: 'sB',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 2,
          reason: 'unavailable',
          recordedAt: 1003,
        },
        {
          id: 'mh_4',
          playerId: 'p3',
          sideId: 'sA',
          action: 'remove',
          effectiveAfterDeliveryCount: 2,
          reason: 'manual',
          recordedAt: 1004,
        },
        // After bowled #3: reactivate p5 on sB
        {
          id: 'mh_5',
          playerId: 'p5',
          sideId: 'sB',
          action: 'activate-side',
          effectiveAfterDeliveryCount: 3,
          reason: 'manual',
          recordedAt: 1005,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const deliveries = [
      makeDelivery('m_edit', 1, { battingSideId: 'sA', bowlingSideId: 'sB' }), // prior=0
      makeDelivery('m_edit', 2, { battingSideId: 'sA', bowlingSideId: 'sB' }), // prior=1
      makeDelivery('m_edit', 3, { battingSideId: 'sA', bowlingSideId: 'sB' }), // prior=2
      makeDelivery('m_edit', 4, { battingSideId: 'sA', bowlingSideId: 'sB' }), // prior=3
    ];

    // Before delivery 1 (prior=0): p1 NOT on sB; p3 on sA; p5 on sB
    const r0 = getEditDeliveryEligibleRosters(match, 1, deliveries, deliveries[0], 'p1', 'p2');
    assert.equal(r0.priorBowledCount, 0);
    assert.deepEqual(r0.battingPlayerIds, ['p1', 'p2', 'p3']);
    assert.deepEqual(r0.bowlingPlayerIds, ['p4', 'p5']);
    assert.deepEqual(r0.fielderPlayerIds, ['p4', 'p5']);

    // Before delivery 2 (prior=1): p1 IS on sB (bowler), BUT excluded from fielderPlayerIds while batting!
    const r1 = getEditDeliveryEligibleRosters(match, 1, deliveries, deliveries[1], 'p1', 'p2');
    assert.equal(r1.priorBowledCount, 1);
    assert.deepEqual(r1.bowlingPlayerIds, ['p4', 'p5', 'p1']);
    assert.deepEqual(r1.fielderPlayerIds, ['p4', 'p5']);

    // Before delivery 3 (prior=2): p5 deactivated on sB, p3 removed from sA
    const r2 = getEditDeliveryEligibleRosters(match, 1, deliveries, deliveries[2], 'p1', 'p2');
    assert.equal(r2.priorBowledCount, 2);
    assert.deepEqual(r2.battingPlayerIds, ['p1', 'p2']);
    assert.deepEqual(r2.bowlingPlayerIds, ['p4', 'p1']);
    assert.deepEqual(r2.fielderPlayerIds, ['p4']);

    // Before delivery 4 (prior=3): p5 reactivated on sB
    const r3 = getEditDeliveryEligibleRosters(match, 1, deliveries, deliveries[3], 'p1', 'p2');
    assert.equal(r3.priorBowledCount, 3);
    assert.deepEqual(r3.bowlingPlayerIds, ['p4', 'p1', 'p5']);
    assert.deepEqual(r3.fielderPlayerIds, ['p4', 'p5']);
  });
});

describe('CP-5B: LiveScoringView Innings 2 Openers & Forced Replacement UX', () => {
  it('filters Innings 2 opener selectors by current bowled delivery count and preserves non-CP static rosters', () => {
    const cpMatch: Match = {
      id: 'm_inn2_cp',
      title: 'Innings 2 CP Match',
      venue: 'Oval',
      date: '2026-12-23',
      mode: 'team',
      status: 'innings-break',
      config: makeConfig(),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        {
          id: 'mh_add',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 9001,
        },
        {
          id: 'mh_add_b',
          playerId: 'p1',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 9002,
        },
        {
          id: 'mh_deact',
          playerId: 'p5',
          sideId: 'sB',
          action: 'deactivate-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'unavailable',
          recordedAt: 9003,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };

    const deliveries = [makeDelivery('m_inn2_cp', 1, { battingSideId: 'sA', bowlingSideId: 'sB' })];

    const html = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match: cpMatch,
        deliveries,
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );

    const s2Section = html.split('Innings Break')[1] || '';
    const strikerSelect = s2Section.split('Opening striker')[1]?.split('</select>')[0] || '';
    assert.match(strikerSelect, /Aarav Sharma \(CP\)/);
    assert.doesNotMatch(strikerSelect, /Rohan Mehta/);
    assert.match(strikerSelect, /Dev Patel/);
  });

  it('enforces context-specific mid-over replacement reasons and skips ordinary end-of-over selection', () => {
    assert.deepEqual(
      FORCED_BOWLER_REPLACEMENT_OPTIONS.map((o) => o.value),
      ['sole-remaining-batter', 'injury', 'unable-to-continue']
    );

    // End-of-over: awaitingNewBowler=true leaves currentBowlerId populated, must NOT require a reason
    assert.equal(
      getUnfinishedOverBowlerIdForUi({
        awaitingNewBowler: true,
        currentOverBalls: [{ id: 'x' }],
        currentBowlerId: 'p4',
      }),
      null
    );
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: true,
        awaitingNewBowler: true,
        currentOverBalls: [{ id: 'x' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      []
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: true,
        awaitingNewBowler: true,
        currentOverBalls: [{ id: 'x' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      false
    );

    // Fresh empty over: must NOT require a reason
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      []
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      false
    );

    // Unfinished over + CP enabled + bowler NOT batting: MUST require injury or unable-to-continue
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p1',
        nonStrikerId: 'p2',
      }).map((o) => o.value),
      ['injury', 'unable-to-continue']
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p1',
        nonStrikerId: 'p2',
      }),
      true
    );

    // Unfinished over + CP enabled + bowler entered batting (striker or non-striker): MUST require ONLY sole-remaining-batter
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
        nonStrikerId: 'p2',
      }).map((o) => o.value),
      ['sole-remaining-batter']
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
        nonStrikerId: 'p2',
      }),
      true
    );
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p1',
        nonStrikerId: 'p4',
      }).map((o) => o.value),
      ['sole-remaining-batter']
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: true,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p1',
        nonStrikerId: 'p4',
      }),
      true
    );

    // Non-CP match: never requires CP forced replacement reason
    assert.deepEqual(
      getAllowedMidOverBowlerReplacementReasons({
        cpEnabled: false,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      []
    );
    assert.equal(
      isForcedMidOverBowlerReplacementRequired({
        cpEnabled: false,
        awaitingNewBowler: false,
        currentOverBalls: [{ id: 'b1' }],
        currentBowlerId: 'p4',
        strikerId: 'p4',
      }),
      false
    );
  });

  it('wires reason gating, atomic forwarding, and transient-state reset on Cancel/close/save in LiveScoringView', () => {
    const liveSrc = fs.readFileSync('src/components/LiveScoringView.tsx', 'utf8');
    const clearFn = liveSrc.split('const clearTransientCreaseState = () => {')[1]?.split('};')[0] || '';
    assert.match(clearFn, /setPendingBowlerId\(''\)/);
    assert.match(clearFn, /setPendingBowlerReplacementReason\(''\)/);
    assert.match(clearFn, /setDraftReplacementReason\(''\)/);
    assert.match(clearFn, /setBowlerSheetError\(''\)/);

    const closeFn = liveSrc.split('const closeBowlerSheet = (resetPendingSelection = false) => {')[1]?.split('};')[0] || '';
    assert.match(closeFn, /setDraftReplacementReason\(''\)/);
    assert.match(closeFn, /setBowlerSheetError\(''\)/);
    assert.match(closeFn, /setPendingBowlerId\(''\)/);
    assert.match(closeFn, /setPendingBowlerReplacementReason\(''\)/);

    // Verify backdrop, X close button, and Cancel button clear pending state when a reason is required
    assert.match(liveSrc, /if \(!isSaving\) closeBowlerSheet\(requiresForcedReplacementReason\);/);
    assert.match(liveSrc, /onClick=\{\(\) => closeBowlerSheet\(true\)\}/);

    // Verify recordDelivery gates against allowedReplacementReasons, forwards reason, and resets state on save
    assert.match(
      liveSrc,
      /const isSelectedReasonAllowed = allowedReplacementReasons\.some\(\s*\(opt\) => opt\.value === pendingBowlerReplacementReason/
    );
    assert.match(
      liveSrc,
      /bowlerReplacementReason:\s*isMidOverReplacementSubmission && pendingBowlerReplacementReason\s*\?\s*pendingBowlerReplacementReason\s*:\s*undefined/
    );
    assert.match(liveSrc, /clearTransientCreaseState\(\);\s*return 'saved';/);
  });

  it('EditDeliveryModal export remains valid and renders cleanly without mutating stored delivery', () => {
    const match: Match = {
      id: 'm_em',
      title: 'Edit Modal Match',
      venue: 'Oval',
      date: '2026-12-23',
      mode: 'team',
      status: 'live',
      config: makeConfig(),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [
        {
          id: 'mh_1',
          playerId: 'p1',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 5000,
        },
        {
          id: 'mh_2',
          playerId: 'p1',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 5001,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 1,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 200,
    };
    const deliveries = [
      makeDelivery('m_em', 1, { battingSideId: 'sA', bowlingSideId: 'sB' }),
      makeDelivery('m_em', 2, { battingSideId: 'sA', bowlingSideId: 'sB' }),
    ];
    const playerMap = new Map(PLAYERS.map((p) => [p.id, p]));
    // EditDeliveryModal uses useEffect to copy targetBall into draft, so verify non-crash render when closed
    const closedHtml = renderToStaticMarkup(
      React.createElement(EditDeliveryModal, {
        open: false,
        match,
        allDeliveries: deliveries,
        targetBall: deliveries[0],
        playerMap,
        playerNameMap: PLAYER_NAME_MAP,
        inn1TotalRuns: 0,
        isSaving: false,
        onClose: NOOP,
        onSave: async () => {},
        onRequestDelete: NOOP,
      })
    );
    assert.equal(closedHtml, '');
  });
});

describe('CP-5B: Bowler Replacement Reason Persistence via recordDeliveryAtomically', () => {
  async function resetRealDb(
    seedMatches: Match[] = [],
    seedDeliveries: DeliveryEvent[] = []
  ): Promise<void> {
    if (!db.isOpen()) {
      await db.open();
    }
    await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
      await Promise.all([
        db.players.clear(),
        db.teams.clear(),
        db.matches.clear(),
        db.deliveries.clear(),
      ]);
      if (seedMatches.length > 0) {
        await db.matches.bulkPut(seedMatches);
      }
      if (seedDeliveries.length > 0) {
        await db.deliveries.bulkPut(seedDeliveries);
      }
    });
  }

  function makeCpLiveMatch(id: string, overrides: Partial<Match> = {}): Match {
    return {
      id,
      title: 'CP-5B Replacement Match',
      venue: 'Oval',
      date: '2026-12-24',
      mode: 'team',
      status: 'live',
      config: makeConfig({ oversPerInnings: 2, ballsPerOver: 6, playersPerSide: 4 }),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 3,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 100,
      ...overrides,
    };
  }

  after(() => {
    db.close();
  });

  it('persists injury and unable-to-continue reasons on DeliveryEvent during unfinished overs when bowler is not batting', async () => {
    for (const reason of ['injury', 'unable-to-continue'] as const) {
      const matchId = `m_cp5b_${reason}`;
      const match = makeCpLiveMatch(matchId);
      const firstBall = makeDelivery(matchId, 1, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      });
      await resetRealDb([match], [firstBall]);

      const res = await recordDeliveryAtomically({
        matchId,
        expectedInningsNumber: 1,
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p5',
        manualBowler: true,
        bowlerReplacementReason: reason,
        batRuns: 1,
        extraRuns: 0,
        playerNameMap: PLAYER_NAME_MAP,
      });

      assert.equal(res.status, 'saved');
      const stored = await db.deliveries.get(res.delivery.id);
      assert.equal(stored?.bowlerId, 'p5');
      assert.equal(stored?.bowlerReplacementReason, reason);

      // Clarifies actual persistence contract: DeliveryEvent stores the reason; membershipHistory is untouched.
      const storedMatch = await db.matches.get(matchId);
      assert.deepEqual(storedMatch?.membershipHistory ?? [], []);
    }
  });

  it('blocks missing reason and persists sole-remaining-batter when departing bowler enters batting via explicit replacement', async () => {
    const matchId = 'm_cp5b_sole';
    const match = makeCpLiveMatch(matchId, {
      commonPlayerIds: ['p4'],
      membershipHistory: [
        {
          id: 'mh_promote_p4',
          playerId: 'p4',
          action: 'promote-common',
          effectiveAfterDeliveryCount: 0,
          reason: 'mid-match-common-player',
          recordedAt: 90,
        },
        {
          id: 'mh_add_p4_a',
          playerId: 'p4',
          sideId: 'sA',
          action: 'add-side',
          effectiveAfterDeliveryCount: 0,
          reason: 'mid-match-common-player',
          recordedAt: 91,
        },
      ],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 2,
          startedAt: 100,
        },
      },
    });
    const firstBall = makeDelivery(matchId, 1, {
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p4',
      batRuns: 0,
      battingSideId: 'sA',
      bowlingSideId: 'sB',
      wicket: {
        dismissalType: 'bowled',
        dismissedPlayerId: 'p1',
      },
    });
    await resetRealDb([match], [firstBall]);

    // Missing reason MUST be blocked specifically for forced mid-over replacement reason
    const blocked = await recordDeliveryAtomically({
      matchId,
      expectedInningsNumber: 1,
      strikerId: 'p4',
      nonStrikerId: 'p2',
      bowlerId: 'p5',
      manualBowler: true,
      manualIncomingBatterId: 'p4',
      manualIncomingBatterEnd: 'striker',
      batRuns: 0,
      extraRuns: 0,
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(blocked.status, 'validation-blocked');
    assert.match(blocked.error, /bowlerReplacementReason/i);

    // Valid explicit sole-remaining-batter handover now succeeds end-to-end and persists on DeliveryEvent
    const saved = await recordDeliveryAtomically({
      matchId,
      expectedInningsNumber: 1,
      strikerId: 'p4',
      nonStrikerId: 'p2',
      bowlerId: 'p5',
      manualBowler: true,
      bowlerReplacementReason: 'sole-remaining-batter',
      manualIncomingBatterId: 'p4',
      manualIncomingBatterEnd: 'striker',
      batRuns: 1,
      extraRuns: 0,
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(
      saved.status,
      'saved',
      saved.status !== 'saved' ? `Unexpected ${saved.status}: ${'error' in saved ? saved.error : ''}` : undefined
    );
    const stored = await db.deliveries.get(saved.delivery.id);
    assert.equal(stored?.bowlerId, 'p5');
    assert.equal(stored?.bowlerReplacementReason, 'sole-remaining-batter');

    // Original completed delivery retains original bowler attribution; membershipHistory stays untouched
    assert.equal((await db.deliveries.get(firstBall.id))?.bowlerId, 'p4');
    const storedMatch = await db.matches.get(matchId);
    assert.equal(storedMatch?.membershipHistory?.length, 2);
  });

  it('allows ordinary end-of-over bowler selection without any replacement reason', async () => {
    const matchId = 'm_cp5b_eoo';
    const match = makeCpLiveMatch(matchId);
    const over1 = Array.from({ length: 6 }, (_, idx) =>
      makeDelivery(matchId, idx + 1, {
        strikerId: 'p1',
        nonStrikerId: 'p2',
        bowlerId: 'p4',
        batRuns: 0,
        battingSideId: 'sA',
        bowlingSideId: 'sB',
      })
    );
    await resetRealDb([match], over1);

    const res = await recordDeliveryAtomically({
      matchId,
      expectedInningsNumber: 1,
      strikerId: 'p2',
      nonStrikerId: 'p1',
      bowlerId: 'p5',
      manualBowler: true,
      batRuns: 1,
      extraRuns: 0,
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(res.status, 'saved');
    const stored = await db.deliveries.get(res.delivery.id);
    assert.equal(stored?.bowlerId, 'p5');
    assert.equal(stored?.bowlerReplacementReason, undefined);
  });
});

describe('CP-5C: Pre-Match Common Player Opt-In & In-Match Membership Controls', () => {
  async function resetRealDb(
    seedMatches: Match[] = [],
    seedDeliveries: DeliveryEvent[] = []
  ): Promise<void> {
    if (!db.isOpen()) {
      await db.open();
    }
    await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
      await Promise.all([
        db.players.clear(),
        db.teams.clear(),
        db.matches.clear(),
        db.deliveries.clear(),
      ]);
      if (seedMatches.length > 0) {
        await db.matches.bulkPut(seedMatches);
      }
      if (seedDeliveries.length > 0) {
        await db.deliveries.bulkPut(seedDeliveries);
      }
    });
  }

  function makeCpLiveMatchFor5C(id: string, overrides: Partial<Match> = {}): Match {
    return {
      id,
      title: 'CP-5C Live Match',
      venue: 'Oval',
      date: '2026-12-24',
      mode: 'team',
      status: 'live',
      config: makeConfig({ oversPerInnings: 2, ballsPerOver: 6, playersPerSide: 4 }),
      commonPlayerMode: 'explicit',
      commonPlayerIds: [],
      membershipHistory: [],
      sideA: makeSide('sA', 'Side A', 'SDA', ['p1', 'p2', 'p3']),
      sideB: makeSide('sB', 'Side B', 'SDB', ['p4', 'p5']),
      tossWinnerSideId: 'sA',
      tossDecision: 'bat',
      battingFirstSideId: 'sA',
      currentInningsNumber: 1,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: 'sA',
          bowlingSideId: 'sB',
          openerStrikerId: 'p1',
          openerNonStrikerId: 'p2',
          openingBowlerId: 'p4',
          maxWicketsAtStart: 3,
          startedAt: 100,
        },
      },
      createdAt: 100,
      updatedAt: 100,
      ...overrides,
    };
  }

  after(() => {
    db.close();
  });

  it('defaults pre-match Common Player mode to none and never auto-classifies overlapping players', () => {
    // Standard / default mode returns strictly { commonPlayerMode: 'none' } with no commonPlayerIds
    const offFields = buildInitialCommonPlayerFields('none', ['p1', 'p2'], ['p1', 'p2'], ['p2', 'p4']);
    assert.deepEqual(offFields, { commonPlayerMode: 'none' });
    assert.equal('commonPlayerIds' in offFields, false);

    // Explicit mode persists only explicitly selected squad players (deduped, order-preserving)
    const onFields = buildInitialCommonPlayerFields(
      'explicit',
      ['p3', 'p3', 'outside_id', 'p1'],
      ['p1', 'p2'],
      ['p2', 'p3', 'p4']
    );
    assert.deepEqual(onFields, {
      commonPlayerMode: 'explicit',
      commonPlayerIds: ['p3', 'p1'],
    });

    // MatchSetupView renders Common Player Mode toggle defaulting to Standard (Off)
    const setupHtml = renderToStaticMarkup(
      React.createElement(MatchSetupView, {
        teams: [],
        players: PLAYERS,
        onCancel: NOOP,
        onMatchCreated: NOOP,
      })
    );
    assert.match(setupHtml, /Common Player Mode/);
    assert.match(setupHtml, /Standard \(Off\)/);
    assert.match(setupHtml, /Explicit CP/);
    assert.doesNotMatch(setupHtml, /Select any initial Common Players/);
  });

  it('shows Squad / CP trigger only for writable explicit Common Player matches', () => {
    const baseMatch = makeCpLiveMatchFor5C('m_cp5c_hdr');
    const cpHtml = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match: baseMatch,
        deliveries: [],
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );
    assert.match(cpHtml, /Squad \/ CP/);

    const noneHtml = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match: { ...baseMatch, commonPlayerMode: 'none' },
        deliveries: [],
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );
    assert.doesNotMatch(noneHtml, /Squad \/ CP/);

    const abandonedHtml = renderToStaticMarkup(
      React.createElement(LiveScoringView, {
        match: { ...baseMatch, status: 'abandoned' },
        deliveries: [],
        players: PLAYERS,
        onBack: NOOP,
        onOpenScorecard: NOOP,
      })
    );
    assert.doesNotMatch(abandonedHtml, /Squad \/ CP/);
  });

  it('builds atomic promote-common + add-side pair and renders MembershipSheet safely', () => {
    assert.deepEqual(buildPromoteAndAddEvents('p3', 'sB', false), [
      { playerId: 'p3', action: 'promote-common', reason: 'mid-match-common-player' },
      { playerId: 'p3', sideId: 'sB', action: 'add-side', reason: 'mid-match-common-player' },
    ]);
    assert.deepEqual(buildPromoteAndAddEvents('p3', 'sB', true), [
      { playerId: 'p3', sideId: 'sB', action: 'add-side', reason: 'mid-match-common-player' },
    ]);

    const match = makeCpLiveMatchFor5C('m_cp5c_sheet', {
      commonPlayerIds: ['p3'],
      membershipHistory: [
        {
          id: 'mh_1',
          playerId: 'p3',
          sideId: 'sB',
          action: 'add-side',
          effectiveAfterDeliveryCount: 1,
          reason: 'mid-match-common-player',
          recordedAt: 1001,
        },
      ],
    });

    const closed = renderToStaticMarkup(
      React.createElement(MembershipSheet, {
        open: false,
        match,
        deliveries: [],
        players: PLAYERS,
        activeBowlingSideId: 'sB',
        activeBatterIds: ['p1', 'p2'],
        awaitingNewBowler: false,
        playerNameMap: PLAYER_NAME_MAP,
        isSaving: false,
        onClose: NOOP,
        onRunWrite: async (fn) => ({ ok: true as const, value: await fn() }),
        onApplied: NOOP,
      })
    );
    assert.equal(closed, '');

    const nonCpOpen = renderToStaticMarkup(
      React.createElement(MembershipSheet, {
        open: true,
        match: { ...match, commonPlayerMode: 'none' },
        deliveries: [],
        players: PLAYERS,
        activeBowlingSideId: 'sB',
        activeBatterIds: ['p1', 'p2'],
        awaitingNewBowler: false,
        playerNameMap: PLAYER_NAME_MAP,
        isSaving: false,
        onClose: NOOP,
        onRunWrite: async (fn) => ({ ok: true as const, value: await fn() }),
        onApplied: NOOP,
      })
    );
    assert.equal(nonCpOpen, '');

    const openHtml = renderToStaticMarkup(
      React.createElement(MembershipSheet, {
        open: true,
        match,
        deliveries: [makeDelivery(match.id, 1, { battingSideId: 'sA', bowlingSideId: 'sB' })],
        players: PLAYERS,
        activeBowlingSideId: 'sB',
        activeBatterIds: ['p1', 'p2'],
        awaitingNewBowler: false,
        playerNameMap: PLAYER_NAME_MAP,
        isSaving: false,
        onClose: NOOP,
        onRunWrite: async (fn) => ({ ok: true as const, value: await fn() }),
        onApplied: NOOP,
      })
    );
    assert.match(openHtml, /Squad &amp; Common Players/);
    assert.match(openHtml, /Kabir Nair \(CP\)/);
    assert.match(openHtml, /Membership History \(1 event\)/);
  });

  it('commits atomic promote+add, enforces activeFielderId protection, and requires explicit forced replacement bowler in real Dexie v2', async () => {
    const match = makeCpLiveMatchFor5C('m_cp5c_tx');
    const ball1 = makeDelivery(match.id, 1, {
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p4',
      batRuns: 0,
      battingSideId: 'sA',
      bowlingSideId: 'sB',
    });
    const wide2 = makeDelivery(match.id, 2, {
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p4',
      extraType: 'wide',
      extraRuns: 0,
      batRuns: 0,
      battingSideId: 'sA',
      bowlingSideId: 'sB',
    });
    const nonDelivery = makeDelivery(match.id, 3, {
      strikerId: 'p1',
      nonStrikerId: 'p2',
      bowlerId: 'p4',
      batRuns: 0,
      extraRuns: 0,
      battingSideId: 'sA',
      bowlingSideId: 'sB',
      wicket: { dismissalType: 'retired-hurt', dismissedPlayerId: 'p1' },
    });
    await resetRealDb([match], [ball1, wide2, nonDelivery]);

    // 1. Atomic promote-common + add-side counts wide2 (2) and excludes non-delivery retired-hurt
    const promoteRes = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: buildPromoteAndAddEvents('p3', 'sB', false),
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(promoteRes.status, 'saved');
    if (promoteRes.status !== 'saved') return;
    assert.equal(promoteRes.effectiveAfterDeliveryCount, 2);
    assert.equal(promoteRes.appendedEvents.length, 2);
    assert.deepEqual(
      promoteRes.appendedEvents.map((e) => e.action),
      ['promote-common', 'add-side']
    );
    // Baseline match.commonPlayerIds stays immutable
    const afterPromote = (await db.matches.get(match.id))!;
    assert.deepEqual(afterPromote.commonPlayerIds, []);
    assert.equal(afterPromote.membershipHistory?.length, 2);

    // 2. Independent activeFielderId protection blocks deactivating selected fielder without mutating history
    const fielderBlocked = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'p5', sideId: 'sB', action: 'deactivate-side', reason: 'unavailable' }],
      activeFielderId: 'p5',
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(fielderBlocked.status, 'validation-blocked');
    if (fielderBlocked.status === 'validation-blocked') {
      assert.ok(fielderBlocked.issues.some((i) => i.code === 'active-role-protected-fielder'));
    }
    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length, 2);

    // 3. Deactivating unfinished-over bowler p4 requires explicit replacement bowler
    const bowlerBlocked = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [{ playerId: 'p4', sideId: 'sB', action: 'deactivate-side', reason: 'unavailable' }],
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(bowlerBlocked.status, 'validation-blocked');
    if (bowlerBlocked.status === 'validation-blocked') {
      assert.equal(bowlerBlocked.requiresExplicitBowlerReplacement, true);
    }
    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length, 2);

    // 4. Re-submitting with explicit forcedException (injury + p5) commits atomically without modifying deliveries
    const replaced = await applyMembershipChangeAtomically({
      matchId: match.id,
      events: [
        {
          playerId: 'p4',
          sideId: 'sB',
          action: 'deactivate-side',
          reason: 'forced-bowler-replacement',
          bowlerReplacementReason: 'injury',
        },
      ],
      forcedException: {
        reason: 'injury',
        replacementBowlerId: 'p5',
        explicitlySelectedByScorer: true,
      },
      playerNameMap: PLAYER_NAME_MAP,
    });
    assert.equal(replaced.status, 'saved');
    if (replaced.status !== 'saved') return;
    assert.equal(replaced.replacementBowlerId, 'p5');
    assert.equal(await db.deliveries.where('matchId').equals(match.id).count(), 3);
    assert.equal((await db.deliveries.get(ball1.id))?.bowlerId, 'p4');
    assert.equal((await db.matches.get(match.id))!.membershipHistory?.length, 3);
  });

  it('adds explicitly selected pre-match Common Players to both match-only sides without mutating source rosters (Team vs Team & Casual parity)', () => {
    const raviSource = makeSide('team_ravi', 'Ravi', 'RVI', [
      'tamizh',
      'r2',
      'r3',
      'r4',
      'r5',
      'r6',
    ]);
    const avengersSource = makeSide('team_avengers', 'Avengers', 'AVE', [
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);

    // Default 'none' leaves both sides untouched even if a player ID is passed in selection
    const offResult = applyCommonPlayersToSides(raviSource, avengersSource, 'none', ['tamizh']);
    assert.deepEqual(offResult.sideA.playerIds, ['tamizh', 'r2', 'r3', 'r4', 'r5', 'r6']);
    assert.deepEqual(offResult.sideB.playerIds, ['a1', 'a2', 'a3', 'a4', 'a5']);

    // Explicit CP shares Tamizh onto Avengers' match-only squad and ignores foreign IDs / duplicates
    const shared = applyCommonPlayersToSides(raviSource, avengersSource, 'explicit', [
      'tamizh',
      'tamizh',
      'outsider',
    ]);
    assert.deepEqual(shared.sideA.playerIds, ['tamizh', 'r2', 'r3', 'r4', 'r5', 'r6']);
    assert.deepEqual(shared.sideB.playerIds, ['a1', 'a2', 'a3', 'a4', 'a5', 'tamizh']);

    // Source saved-team side arrays are never mutated
    assert.equal(raviSource.playerIds.length, 6);
    assert.equal(avengersSource.playerIds.length, 5);
    assert.equal(avengersSource.playerIds.includes('tamizh'), false);

    // Unchecking Tamizh reverts cleanly to 6 vs 5
    const unchecked = applyCommonPlayersToSides(raviSource, avengersSource, 'explicit', []);
    assert.equal(unchecked.sideB.playerIds.length, 5);

    // Resulting match has Tamizh eligible in Avengers' bowling roster at delivery count 0
    const cpFields = buildInitialCommonPlayerFields(
      'explicit',
      ['tamizh'],
      shared.sideA.playerIds,
      shared.sideB.playerIds
    );
    const match: Match = {
      ...makeCpLiveMatchFor5C('m_cp5c_shared_sides'),
      ...cpFields,
      sideA: shared.sideA,
      sideB: shared.sideB,
      tossWinnerSideId: shared.sideA.id,
      tossDecision: 'bat',
      battingFirstSideId: shared.sideA.id,
      inningsMeta: {
        1: {
          inningsNumber: 1,
          battingSideId: shared.sideA.id,
          bowlingSideId: shared.sideB.id,
          openerStrikerId: 'tamizh',
          openerNonStrikerId: 'r2',
          openingBowlerId: 'a1',
          maxWicketsAtStart: 5,
          startedAt: 100,
        },
      },
    };
    const avengersEligible = getEligibleRosterForSideAtDeliveryCount(match, shared.sideB.id, 0);
    assert.ok(avengersEligible.includes('tamizh'));
    assert.equal(avengersEligible.length, 6);
  });
});
