import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInnings,
  reconstructInningsDeliveries,
} from '../src/engine/scoring.ts';
import type {
  DeliveryEvent,
  InningsStateMeta,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'team',
    oversPerInnings: 2,
    ballsPerOver: 6,
    playersPerSide: 6,
    lastManBatting: false,
    widePenalty: 1,
    noBallPenalty: 0,
    reballWides: true,
    reballNoBalls: true,
    freeHitOnNoBall: true,
    ...overrides,
  };
}

const sideA: MatchSide = {
  id: 't1',
  name: 'Team A',
  shortCode: 'TMA',
  accentColor: '#0E6B47',
  playerIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
};

const inn1Meta: InningsStateMeta = {
  inningsNumber: 1,
  battingSideId: 't1',
  bowlingSideId: 't2',
  openerStrikerId: 'a1',
  openerNonStrikerId: 'a2',
  openingBowlerId: 'b1',
  startedAt: 1000,
};

function makeBall(seq: number, overrides: Partial<DeliveryEvent> = {}): DeliveryEvent {
  return {
    id: `d${seq}`,
    matchId: 'm1',
    inningsNumber: 1,
    sequence: seq,
    timestamp: 1000 + seq,
    strikerId: 'a1',
    nonStrikerId: 'a2',
    bowlerId: 'b1',
    batRuns: 0,
    extraRuns: 0,
    ...overrides,
  };
}

describe('CP2 — Retired-hurt partnership policy (Option A/C, F4-D4)', () => {
  it('closes the active stand as unbroken on retired-hurt, starts a fresh stand, and tags resumed batter return', () => {
    const cfg = makeConfig();
    const events: DeliveryEvent[] = [
      makeBall(1, { batRuns: 4 }),
      makeBall(2, { batRuns: 2 }),
      makeBall(3, {
        wicket: {
          dismissalType: 'retired-hurt',
          dismissedPlayerId: 'a1',
          nextBatterId: 'a3',
        },
      }),
      makeBall(4, { strikerId: 'a3', nonStrikerId: 'a2', batRuns: 4 }),
      makeBall(5, {
        strikerId: 'a3',
        nonStrikerId: 'a2',
        wicket: {
          dismissalType: 'bowled',
          dismissedPlayerId: 'a3',
          nextBatterId: 'a1', // a1 returns from retired hurt!
        },
      }),
      makeBall(6, { strikerId: 'a1', nonStrikerId: 'a2', batRuns: 6 }),
    ];

    const inn = computeInnings(inn1Meta, events, sideA, cfg);
    assert.equal(inn.wickets, 1);
    assert.equal(inn.fallOfWickets.length, 1);
    assert.equal(inn.totalRuns, 16);

    assert.equal(inn.partnerships.length, 3);
    // Stand 1: a1 & a2 — 6 runs, unbroken, retired hurt
    assert.equal(inn.partnerships[0].batter1Id, 'a1');
    assert.equal(inn.partnerships[0].batter2Id, 'a2');
    assert.equal(inn.partnerships[0].runs, 6);
    assert.equal(inn.partnerships[0].endedReason, 'retired-hurt');
    assert.equal(inn.partnerships[0].retiredHurtPlayerId, 'a1');
    assert.equal(inn.partnerships[0].isUnbroken, true);
    // Stand 2: a2 & a3 — 4 runs, ended by wicket
    assert.equal(inn.partnerships[1].batter1Id, 'a2');
    assert.equal(inn.partnerships[1].batter2Id, 'a3');
    assert.equal(inn.partnerships[1].runs, 4);
    assert.equal(inn.partnerships[1].endedReason, 'wicket');
    assert.equal(inn.partnerships[1].isUnbroken, false);
    // Stand 3: a2 & a1 (resumed) — 6 runs, unbroken
    assert.equal(inn.partnerships[2].batter1Id, 'a2');
    assert.equal(inn.partnerships[2].batter2Id, 'a1');
    assert.equal(inn.partnerships[2].runs, 6);
    assert.equal(inn.partnerships[2].resumed, true);
    assert.equal(inn.partnerships[2].isUnbroken, true);

    const a1 = inn.battingStats.find((b) => b.playerId === 'a1')!;
    assert.equal(a1.isRetiredHurt, false);
    assert.equal(a1.isOut, false);
    assert.equal(a1.runs, 12);

    // Sum invariant: sum(partnerships) + penalties === totalRuns
    const sumPartnerships = inn.partnerships.reduce((acc, p) => acc + p.runs, 0);
    assert.equal(sumPartnerships + inn.extras.penalties, inn.totalRuns);
  });
});

describe('CP2 — Zero-difference guarantee for untouched legacy innings', () => {
  it('reconstructs untouched valid innings with zero diffs and zero issues', () => {
    const cfg = makeConfig({ noBallPenalty: 1 });
    const legacy: DeliveryEvent[] = [
      makeBall(1, { batRuns: 1 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', extraType: 'wide', extraRuns: 0 }),
      makeBall(3, { strikerId: 'a1', nonStrikerId: 'a2', batRuns: 4 }), // legacy manual swap (no flag)
      makeBall(4, { strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b2', batRuns: 0 }), // legacy mid-over bowler switch
      makeBall(5, { strikerId: 'a1', nonStrikerId: 'a2', bowlerId: 'b2', wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(6, { strikerId: 'a3', nonStrikerId: 'a2', bowlerId: 'b2', batRuns: 2 }),
      makeBall(7, { strikerId: 'a3', nonStrikerId: 'a2', bowlerId: 'b2', batRuns: 0 }),
      // End of over 1 swaps strike to a2; over 2 starts with b1
      makeBall(8, { strikerId: 'a2', nonStrikerId: 'a3', bowlerId: 'b1', batRuns: 6 }),
    ];

    const res = reconstructInningsDeliveries(inn1Meta, legacy, legacy, sideA, cfg);
    assert.deepEqual(res.changedDeliveryIds, []);
    assert.deepEqual(res.issues, []);
    assert.equal(res.canAutoApply, true);
    assert.equal(res.computed.totalRuns, 14);
  });
});

describe('CP2 — Deterministic reconstruction & ambiguity detection (F4-B1)', () => {
  it('updates downstream striker/non-striker cleanly when editing ball 1 from 0 to 1', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 0 }),
      makeBall(2, { batRuns: 4 }),
      makeBall(3, { batRuns: 2 }),
    ];
    const candidate = oldStream.map((d) => (d.id === 'd1' ? { ...d, batRuns: 1 } : d));

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.canAutoApply, true);
    assert.deepEqual(res.changedDeliveryIds, ['d2', 'd3']);
    assert.equal(res.events[1].strikerId, 'a2');
    assert.equal(res.events[1].nonStrikerId, 'a1');
    assert.equal(res.events[2].strikerId, 'a2');
    assert.equal(res.computed.totalRuns, 7);
    assert.equal(res.computed.battingStats.find((b) => b.playerId === 'a1')!.runs, 1);
    assert.equal(res.computed.battingStats.find((b) => b.playerId === 'a2')!.runs, 6);
  });

  it('deletes a mid-over dot ball while preserving remaining sequence numbers', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 1 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(3, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 4 }),
    ];
    const candidate = oldStream.filter((d) => d.id !== 'd2');

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 2,
    });
    assert.equal(res.canAutoApply, true);
    assert.deepEqual(res.events.map((d) => d.sequence), [1, 3]);
    assert.equal(res.computed.legalBalls, 2);
    assert.equal(res.computed.totalRuns, 5);
  });

  it('preserves explicit swapStrikeBefore and manualBowler across earlier edits without double-swapping', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 0 }),
      // Intentional Swap before ball 2 (pre-swap ends are a1/a2 -> a2 faces ball 2)
      makeBall(2, { strikerId: 'a1', nonStrikerId: 'a2', swapStrikeBefore: true, batRuns: 4 }),
      makeBall(3, { strikerId: 'a2', nonStrikerId: 'a1', bowlerId: 'b2', manualBowler: true, batRuns: 1 }),
    ];
    const candidate = oldStream.map((d) => (d.id === 'd1' ? { ...d, batRuns: 1 } : d));

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.canAutoApply, true);
    // Pre-swap ends on ball 2 are now a2/a1; swapStrikeBefore flips it so a1 faces ball 2!
    assert.equal(res.events[1].swapStrikeBefore, true);
    assert.equal(res.events[1].strikerId, 'a2');
    assert.equal(res.events[1].nonStrikerId, 'a1');
    assert.equal(res.events[2].manualBowler, true);
    assert.equal(res.events[2].bowlerId, 'b2');
    // Ball 1: a1 hits 1 (swap to a2). Ball 2: pre-swap a2/a1 + swapStrikeBefore => a1 hits 4 (stays on strike).
    // Ball 3: a1 hits 1 => a1 has 6, a2 has 0.
    assert.equal(res.computed.battingStats.find((b) => b.playerId === 'a1')!.runs, 6);
    assert.equal(res.computed.battingStats.find((b) => b.playerId === 'a2')?.runs ?? 0, 0);
  });

  it('flags legacy unflagged manual swap and mid-over bowler change for confirmation (never silent guess)', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 0 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }), // unflagged legacy swap
      makeBall(3, { strikerId: 'a2', nonStrikerId: 'a1', bowlerId: 'b2', batRuns: 1 }), // unflagged mid-over switch
    ];
    const candidate = oldStream.map((d) => (d.id === 'd1' ? { ...d, batRuns: 1 } : d));

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.canAutoApply, false);
    assert.ok(res.issues.some((i) => i.code === 'ambiguous-legacy-swap' && i.severity === 'confirm'));
    assert.ok(res.issues.some((i) => i.code === 'ambiguous-legacy-bowler-change' && i.severity === 'confirm'));
  });

  it('flags over-boundary bowler conflict when editing wide to legal dot ball shifts ball 7 into new over', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { extraType: 'wide', extraRuns: 0 }),
      makeBall(2, { batRuns: 0 }),
      makeBall(3, { batRuns: 0 }),
      makeBall(4, { batRuns: 0 }),
      makeBall(5, { batRuns: 0 }),
      makeBall(6, { batRuns: 0 }),
      makeBall(7, { batRuns: 0, bowlerId: 'b1' }), // was 6th legal ball of over 1; becomes 1st legal ball of over 2!
    ];
    const candidate = oldStream.map((d) =>
      d.id === 'd1' ? { ...d, extraType: undefined, batRuns: 0 } : d
    );

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'over-boundary-bowler-conflict' && i.severity === 'confirm')
    );
  });

  it('flags orphaned incoming batter when deleting an earlier wicket ball', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, {
        wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' },
      }),
      makeBall(2, {
        strikerId: 'a3',
        nonStrikerId: 'a2',
        manualIncomingBatterId: 'a3',
        manualIncomingBatterEnd: 'striker',
        batRuns: 4,
      }),
    ];
    const candidate = oldStream.filter((d) => d.id !== 'd1');

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
    });
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'orphaned-incoming-batter' && i.severity === 'confirm')
    );
  });

  it('flags Free Hit downstream wicket invalidation and strips derived isFreeHit', () => {
    const cfg = makeConfig({ noBallPenalty: 0, freeHitOnNoBall: true });
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 0 }),
      makeBall(2, {
        isFreeHit: true, // derived flag must be stripped!
        wicket: { dismissalType: 'caught', dismissedPlayerId: 'a1', nextBatterId: 'a3' },
      }),
    ];
    const candidate = oldStream.map((d) =>
      d.id === 'd1' ? { ...d, extraType: 'no-ball' as const, batRuns: 0 } : d
    );

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some(
        (i) => i.code === 'free-hit-invalidates-downstream-wicket' && i.severity === 'confirm'
      )
    );
    assert.equal('isFreeHit' in (res.events[1] as unknown as Record<string, unknown>), false);
  });

  it('flags trailing deliveries when an earlier edit completes the innings early without dropping them', () => {
    const cfg = makeConfig();
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 1 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 2 }),
    ];
    const candidate = oldStream.map((d) => (d.id === 'd1' ? { ...d, batRuns: 6 } : d));

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      target: 5,
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(res.events.length, 2); // never silently dropped
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some((i) => i.code === 'delivery-after-innings-complete' && i.severity === 'confirm')
    );
  });

  it('hard-blocks edits making Innings 1 incomplete while Innings 2 already contains deliveries', () => {
    const cfg = makeConfig({ oversPerInnings: 1, ballsPerOver: 6 });
    const oldStream: DeliveryEvent[] = [
      makeBall(1, { batRuns: 1 }),
      makeBall(2, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(3, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(4, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(5, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
      makeBall(6, { strikerId: 'a2', nonStrikerId: 'a1', batRuns: 0 }),
    ];
    const candidate = oldStream.filter((d) => d.id !== 'd6');

    const res = reconstructInningsDeliveries(inn1Meta, oldStream, candidate, sideA, cfg, {
      editedSequence: 6,
      innings2DeliveryCount: 2,
    });
    assert.equal(res.canAutoApply, false);
    assert.ok(
      res.issues.some(
        (i) => i.code === 'innings-1-incomplete-with-innings-2' && i.severity === 'error'
      )
    );
  });

  it('hard-blocks invalid combined no-ball runs and dismissed batter reappearance', () => {
    const cfg = makeConfig();
    const badNb = [
      makeBall(1, {
        extraType: 'no-ball',
        batRuns: 1,
        noBallExtraType: 'bye',
        noBallExtraRuns: 1,
      }),
    ];
    const nbRes = reconstructInningsDeliveries(inn1Meta, [], badNb, sideA, cfg, {
      editedSequence: 1,
      explicitlyEditedIds: new Set(['d1']),
    });
    assert.equal(nbRes.canAutoApply, false);
    assert.ok(nbRes.issues.some((i) => i.code === 'disallowed-rule-violation' && i.severity === 'error'));

    const oldStream: DeliveryEvent[] = [
      makeBall(1, { wicket: { dismissalType: 'bowled', dismissedPlayerId: 'a1', nextBatterId: 'a3' } }),
      makeBall(2, {
        strikerId: 'a3',
        nonStrikerId: 'a2',
        wicket: { dismissalType: 'caught', dismissedPlayerId: 'a3', nextBatterId: 'a4' },
      }),
    ];
    // Deleting ball 1's wicket is fine, but editing ball 2 to dismiss a1 when a1 is already out on ball 1 must error
    const badWicket = oldStream.map((d) =>
      d.id === 'd2'
        ? { ...d, wicket: { dismissalType: 'caught' as const, dismissedPlayerId: 'a1', nextBatterId: 'a4' } }
        : d
    );
    const wRes = reconstructInningsDeliveries(inn1Meta, oldStream, badWicket, sideA, cfg, {
      editedSequence: 2,
      explicitlyEditedIds: new Set(['d2']),
    });
    assert.equal(wRes.canAutoApply, false);
    assert.ok(wRes.issues.some((i) => i.code === 'dismissed-batter-reappears' && i.severity === 'error'));
  });
});
