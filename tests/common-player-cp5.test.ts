import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DeliveryEvent, Match, MatchConfig, MatchSide, Player } from '../src/types/cricket';
import {
  computeAllPlayerCareerStats,
  computeAllPlayerCareerStatsWithDiagnostics,
} from '../src/engine/scoring';
import { HistoryStatsView } from '../src/components/HistoryStatsView';
import { PlayerProfileModal } from '../src/components/PlayerProfileModal';
import { ScorecardView } from '../src/components/ScorecardView';
import { LiveScoringView } from '../src/components/LiveScoringView';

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
