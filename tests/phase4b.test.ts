import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeInnings } from '../src/engine/scoring.ts';
import {
  applyEditExtraTypeChange,
  buildWicketDeliveryPayload,
  clampEditRuns,
  getInitialInningsBreakSelection,
  isMatchWritable,
  MAX_DELIVERY_RUNS,
  MAX_EDIT_RUNS,
  MAX_WICKET_RUNS,
  normalizeEditedDelivery,
  shouldCloseSheetAfterSave,
  stripDerivedDeliveryFields,
  validateDeliveryRunCount,
} from '../src/utils/scoringUi.ts';
import type {
  DeliveryEvent,
  InningsStateMeta,
  MatchConfig,
  MatchSide,
} from '../src/types/cricket.ts';

const baseConfig: MatchConfig = {
  mode: 'team',
  oversPerInnings: 5,
  ballsPerOver: 6,
  playersPerSide: 6,
  widePenalty: 1,
  noBallPenalty: 1,
  reballWides: true,
  reballNoBalls: true,
  freeHitOnNoBall: true,
  lastManBatting: false,
  maxOversPerBowler: 2,
};

const battingSide: MatchSide = {
  id: 'side-bat',
  name: 'Batters XI',
  shortCode: 'BAT',
  accentColor: '#0E6B47',
  playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
};

const innMeta: InningsStateMeta = {
  inningsNumber: 1,
  battingSideId: 'side-bat',
  bowlingSideId: 'side-bowl',
  openerStrikerId: 'p1',
  openerNonStrikerId: 'p2',
  openingBowlerId: 'b1',
  startedAt: 1000,
};

function makeEvent(seq: number, partial: Partial<DeliveryEvent>): DeliveryEvent {
  return {
    id: `d-${seq}`,
    matchId: 'm-1',
    inningsNumber: 1,
    sequence: seq,
    timestamp: 1000 + seq * 1000,
    strikerId: 'p1',
    nonStrikerId: 'p2',
    bowlerId: 'b1',
    batRuns: 0,
    extraRuns: 0,
    ...partial,
  };
}

describe('Phase 4B pre-check — retired-out and timed-out on a Free Hit', () => {
  for (const dismissalType of ['retired-out', 'timed-out'] as const) {
    it(`${dismissalType} on a Free Hit does not advance ball/over, keeps Free Hit, and preserves crease/bowler state`, () => {
      const events: DeliveryEvent[] = [
        makeEvent(1, { batRuns: 2 }),
        makeEvent(2, { extraType: 'no-ball', batRuns: 0, extraRuns: 0 }),
      ];

      const before = computeInnings(innMeta, events, battingSide, baseConfig);
      assert.equal(before.nextBallIsFreeHit, true);
      assert.equal(before.legalBalls, 1);
      assert.equal(before.oversDisplay, '0.1');
      assert.equal(before.bowlingStats[0].legalBalls, 1);
      assert.equal(before.battingStats.find((b) => b.playerId === 'p1')?.balls, 2);

      const after = computeInnings(
        innMeta,
        [
          ...events,
          makeEvent(3, {
            strikerId: 'p1',
            nonStrikerId: 'p2',
            bowlerId: 'b2', // Must be ignored for non-delivery match events
            batRuns: 0,
            extraRuns: 0,
            wicket: {
              dismissalType,
              dismissedPlayerId: 'p2',
              nextBatterId: 'p3',
            },
          }),
        ],
        battingSide,
        baseConfig
      );

      assert.equal(after.nextBallIsFreeHit, true);
      assert.equal(after.legalBalls, before.legalBalls);
      assert.equal(after.oversDisplay, before.oversDisplay);
      assert.equal(after.overs.length, before.overs.length);
      assert.equal(after.wickets, before.wickets + 1);
      assert.equal(after.bowlingStats.length, 1);
      assert.equal(after.bowlingStats[0].playerId, 'b1');
      assert.equal(after.bowlingStats[0].legalBalls, 1);
      assert.equal(after.bowlingStats[0].wickets, 0);
      assert.equal(after.battingStats.find((b) => b.playerId === 'p1')?.balls, 2);
      // Surviving batter stays at striker end; replacement enters at dismissed end without swap
      assert.equal(after.strikerId, 'p1');
      assert.equal(after.nonStrikerId, 'p3');
      assert.equal(after.currentBowlerId, 'b1');
    });

    it(`${dismissalType} between overs does not clear awaitingNewBowler or overwrite currentBowlerId`, () => {
      const overEvents: DeliveryEvent[] = [
        makeEvent(1, {}),
        makeEvent(2, {}),
        makeEvent(3, {}),
        makeEvent(4, {}),
        makeEvent(5, {}),
        makeEvent(6, { extraType: 'no-ball' }),
        makeEvent(7, {}),
      ];
      // Ball 6 is no-ball so ball 7 is the 6th legal ball (completes over 1)
      const endOfOver = computeInnings(innMeta, overEvents, battingSide, baseConfig);
      assert.equal(endOfOver.legalBalls, 6);
      assert.equal(endOfOver.oversDisplay, '1.0');
      assert.equal(endOfOver.awaitingNewBowler, true);

      const afterEvent = computeInnings(
        innMeta,
        [
          ...overEvents,
          makeEvent(8, {
            strikerId: endOfOver.strikerId || 'p1',
            nonStrikerId: endOfOver.nonStrikerId || 'p2',
            bowlerId: 'b2',
            wicket: {
              dismissalType,
              dismissedPlayerId: endOfOver.strikerId || 'p1',
              nextBatterId: 'p3',
            },
          }),
        ],
        battingSide,
        baseConfig
      );

      assert.equal(afterEvent.legalBalls, 6);
      assert.equal(afterEvent.oversDisplay, '1.0');
      assert.equal(afterEvent.awaitingNewBowler, true);
      assert.equal(afterEvent.currentBowlerId, endOfOver.currentBowlerId);
    });
  }
});

describe('Phase 4B — Edit Ball normalization & derived field stripping (F4-B2, F4-B3)', () => {
  it('strips derived isFreeHit without mutating the source object', () => {
    const raw: DeliveryEvent = { ...makeEvent(1, { batRuns: 4 }), isFreeHit: true };
    const stripped = stripDerivedDeliveryFields(raw);
    assert.equal('isFreeHit' in stripped, false);
    assert.equal(raw.isFreeHit, true);
    assert.equal(stripped.batRuns, 4);
  });

  it('uses a consistent backup-aligned 0..20 safety ceiling with no arbitrary 6-run cap', () => {
    assert.equal(MAX_DELIVERY_RUNS, 20);
    assert.equal(MAX_EDIT_RUNS, 20);
    assert.equal(MAX_WICKET_RUNS, 20);

    assert.equal(clampEditRuns(-2), 0);
    assert.equal(clampEditRuns('3.9'), 3);
    assert.equal(clampEditRuns(7), 7);
    assert.equal(clampEditRuns(12), 12);
    assert.equal(clampEditRuns(99), MAX_EDIT_RUNS);
    assert.equal(clampEditRuns('abc'), 0);
    assert.equal(clampEditRuns(Number.NaN), 0);
  });

  it('accepts valid multi-run deliveries above 6 (7, 8, 12, 20) across batRuns, extraRuns, and run-out runs', () => {
    for (const runs of [7, 8, 12, 20]) {
      assert.deepEqual(validateDeliveryRunCount(runs, 'Bat runs'), { ok: true, value: runs });

      const batEdit = normalizeEditedDelivery(makeEvent(1, { batRuns: runs, extraRuns: 0 }));
      assert.equal(batEdit.ok, true);
      if (batEdit.ok) assert.equal(batEdit.event.batRuns, runs);

      const byeEdit = normalizeEditedDelivery(
        makeEvent(1, { extraType: 'bye', batRuns: 0, extraRuns: runs })
      );
      assert.equal(byeEdit.ok, true);
      if (byeEdit.ok) assert.equal(byeEdit.event.extraRuns, runs);

      const wideEdit = normalizeEditedDelivery(
        makeEvent(1, { extraType: 'wide', batRuns: 0, extraRuns: runs })
      );
      assert.equal(wideEdit.ok, true);
      if (wideEdit.ok) assert.equal(wideEdit.event.extraRuns, runs);

      const nbBatEdit = normalizeEditedDelivery(
        makeEvent(1, { extraType: 'no-ball', batRuns: runs, extraRuns: 0 })
      );
      assert.equal(nbBatEdit.ok, true);
      if (nbBatEdit.ok) assert.equal(nbBatEdit.event.batRuns, runs);

      const nbExtraEdit = normalizeEditedDelivery(
        makeEvent(1, { extraType: 'no-ball', batRuns: 0, extraRuns: runs })
      );
      assert.equal(nbExtraEdit.ok, true);
      if (nbExtraEdit.ok) assert.equal(nbExtraEdit.event.extraRuns, runs);

      const runOut = buildWicketDeliveryPayload(
        {
          dismissalType: 'run-out',
          dismissedId: 'p2',
          fielderId: 'b2',
          wicketRuns: runs,
          wicketExtraType: '',
          wicketCrossed: false,
        },
        { isFreeHit: true, strikerId: 'p1', nextBatterId: 'p3' }
      );
      assert.equal(runOut.ok, true);
      if (runOut.ok) assert.equal(runOut.payload.batRuns, runs);
    }

    // Confirm engine computes multi-run deliveries (> 6) without truncation
    const computed = computeInnings(
      innMeta,
      [makeEvent(1, { batRuns: 8 }), makeEvent(2, { extraType: 'bye', extraRuns: 7 })],
      battingSide,
      baseConfig
    );
    assert.equal(computed.totalRuns, 15);
    assert.equal(computed.battingStats.find((b) => b.playerId === 'p1')?.runs, 8);
    assert.equal(computed.extras.byes, 7);
  });

  it('rejects non-integer, negative, NaN, infinite, out-of-range (>20), and contradictory values consistently', () => {
    const invalidNumericValues = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 21];

    for (const val of invalidNumericValues) {
      assert.equal(validateDeliveryRunCount(val, 'Bat runs').ok, false, `Expected failure for ${val}`);
      assert.equal(normalizeEditedDelivery(makeEvent(1, { batRuns: val })).ok, false);
      assert.equal(
        normalizeEditedDelivery(makeEvent(1, { extraType: 'wide', extraRuns: val })).ok,
        false
      );
      assert.equal(
        buildWicketDeliveryPayload(
          {
            dismissalType: 'run-out',
            dismissedId: 'p1',
            fielderId: 'b2',
            wicketRuns: val,
            wicketExtraType: '',
            wicketCrossed: false,
          },
          { isFreeHit: false, strikerId: 'p1' }
        ).ok,
        false
      );
    }

    const cases: Array<[string, Partial<DeliveryEvent>]> = [
      ['extraRuns on None', { extraType: undefined, extraRuns: 1 }],
      ['batRuns on wide', { extraType: 'wide', batRuns: 2, extraRuns: 0 }],
      ['batRuns on bye', { extraType: 'bye', batRuns: 1, extraRuns: 1 }],
      ['zero-run bye', { extraType: 'bye', batRuns: 0, extraRuns: 0 }],
      ['batRuns on leg-bye', { extraType: 'leg-bye', batRuns: 1, extraRuns: 1 }],
      ['zero-run leg-bye', { extraType: 'leg-bye', batRuns: 0, extraRuns: 0 }],
      ['no-ball with both batRuns and extraRuns', { extraType: 'no-ball', batRuns: 7, extraRuns: 1 }],
    ];

    for (const [label, patch] of cases) {
      const res = normalizeEditedDelivery(makeEvent(1, { ...patch, isFreeHit: true }));
      assert.equal(res.ok, false, `Expected failure for: ${label}`);
    }
  });

  it('accepts valid normal, wide, bye, leg-bye, and no-ball combinations and strips isFreeHit', () => {
    const validCases: Array<Partial<DeliveryEvent>> = [
      { extraType: undefined, batRuns: 4, extraRuns: 0 },
      { extraType: undefined, batRuns: 8, extraRuns: 0 },
      { extraType: 'wide', batRuns: 0, extraRuns: 0 },
      { extraType: 'wide', batRuns: 0, extraRuns: 2 },
      { extraType: 'bye', batRuns: 0, extraRuns: 1 },
      { extraType: 'leg-bye', batRuns: 0, extraRuns: 7 },
      { extraType: 'no-ball', batRuns: 0, extraRuns: 0 },
      { extraType: 'no-ball', batRuns: 4, extraRuns: 0 },
      { extraType: 'no-ball', batRuns: 8, extraRuns: 0 },
      { extraType: 'no-ball', batRuns: 0, extraRuns: 2 },
    ];

    for (const patch of validCases) {
      const res = normalizeEditedDelivery(makeEvent(1, { ...patch, isFreeHit: true }));
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal('isFreeHit' in res.event, false);
        assert.equal(res.event.batRuns, patch.batRuns);
        assert.equal(res.event.extraRuns, patch.extraRuns);
        assert.equal(res.event.extraType, patch.extraType);
      }
    }
  });

  it('adjusts fields cleanly on extraType changes without discarding valid no-ball runs', () => {
    const fromBatFour = applyEditExtraTypeChange(
      makeEvent(1, { extraType: undefined, batRuns: 4, extraRuns: 0, isFreeHit: true }),
      'no-ball'
    );
    assert.equal(fromBatFour.extraType, 'no-ball');
    assert.equal(fromBatFour.batRuns, 4);
    assert.equal(fromBatFour.extraRuns, 0);
    assert.equal('isFreeHit' in fromBatFour, false);

    const toWide = applyEditExtraTypeChange(fromBatFour, 'wide');
    assert.equal(toWide.extraType, 'wide');
    assert.equal(toWide.batRuns, 0);

    const toBye = applyEditExtraTypeChange(
      makeEvent(1, { extraType: undefined, batRuns: 2, extraRuns: 0 }),
      'bye'
    );
    assert.equal(toBye.extraType, 'bye');
    assert.equal(toBye.batRuns, 0);
    assert.equal(toBye.extraRuns, 1);

    const toNone = applyEditExtraTypeChange(toBye, undefined);
    assert.equal(toNone.extraType, undefined);
    assert.equal(toNone.extraRuns, 0);
  });
});

describe('Phase 4B — Sheet gating, abandoned guards, and innings-break defaults (F4-D1, F4-D2, F4-D3)', () => {
  it('closes Extra/Wicket sheets only when recordDelivery returns saved', () => {
    assert.equal(shouldCloseSheetAfterSave('saved'), true);
    assert.equal(shouldCloseSheetAfterSave('blocked'), false);
    assert.equal(shouldCloseSheetAfterSave('failed'), false);
  });

  it('blocks writes only for abandoned matches', () => {
    assert.equal(isMatchWritable('abandoned'), false);
    assert.equal(isMatchWritable('live'), true);
    assert.equal(isMatchWritable('innings-break'), true);
    assert.equal(isMatchWritable('completed'), true);
  });

  it('selects distinct opening batters and bowler safely for innings break defaults', () => {
    assert.deepEqual(getInitialInningsBreakSelection(['a1', 'a2', 'a3'], ['b1', 'b2']), {
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
    });
    assert.deepEqual(getInitialInningsBreakSelection(['a1', 'a1', 'a2'], ['b1']), {
      strikerId: 'a1',
      nonStrikerId: 'a2',
      bowlerId: 'b1',
    });
    assert.deepEqual(getInitialInningsBreakSelection(['a1'], []), {
      strikerId: 'a1',
      nonStrikerId: '',
      bowlerId: '',
    });
    assert.deepEqual(getInitialInningsBreakSelection([], []), {
      strikerId: '',
      nonStrikerId: '',
      bowlerId: '',
    });
  });
});
