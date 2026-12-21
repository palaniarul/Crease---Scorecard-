import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DeliveryEvent, InningsStateMeta, Match, MatchConfig } from '../src/types/cricket';
import { computeInnings, getMatchSidesForInnings } from '../src/engine/scoring';
import {
  buildWicketDeliveryPayload,
  createDefaultMatchRulesConfig,
  DEFAULT_NEW_MATCH_NO_BALL_PENALTY,
  getDefaultDismissalTypeForConfig,
  getEffectiveAvailableDismissals,
  getMatchRulesLockReason,
  isExtraAllowedByRules,
  validateMatchRulesConfig,
} from '../src/utils/scoringUi';

describe('CP4 — New-match defaults & Match Rules validation', () => {
  it('defaults new matches to 0 no-ball penalty and all rule toggles enabled', () => {
    const cfg = createDefaultMatchRulesConfig('casual');
    assert.equal(DEFAULT_NEW_MATCH_NO_BALL_PENALTY, 0);
    assert.equal(cfg.noBallPenalty, 0);
    assert.equal(cfg.widePenalty, 1);
    assert.equal(cfg.allowByes, true);
    assert.equal(cfg.allowLegByes, true);
    assert.equal(cfg.allowOverthrows, true);
    assert.equal(cfg.allowPenaltyRuns, true);
    assert.equal(cfg.allowRetiredHurt, true);
    assert.equal(cfg.allowRetiredHurtReturn, true);
    assert.equal(cfg.allowRetiredOut, true);
    assert.equal(cfg.allowDeclarations, true);
    assert.equal(cfg.allowAbandonment, true);
    assert.equal(cfg.allowedDismissals?.caught, true);
  });

  it('validates unified bounds including playersPerSide 1..30 and maxWicketsOverride', () => {
    const base = createDefaultMatchRulesConfig('team');

    const valid30 = validateMatchRulesConfig({
      ...base,
      oversPerInnings: 999,
      ballsPerOver: 20,
      playersPerSide: 30,
      widePenalty: 20,
      noBallPenalty: 20,
      maxOversPerBowler: 999,
      maxWicketsOverride: 10,
    });
    assert.equal(valid30.ok, true);
    if (valid30.ok) {
      assert.equal(valid30.config.playersPerSide, 30);
      assert.equal(valid30.config.maxWicketsOverride, 10);
      assert.equal('rulesLockedAt' in valid30.config, false);
    }

    assert.equal(
      validateMatchRulesConfig({ ...base, playersPerSide: 31 }).ok,
      false
    );
    assert.equal(
      validateMatchRulesConfig({ ...base, playersPerSide: 1, lastManBatting: false }).ok,
      false
    );
    assert.equal(
      validateMatchRulesConfig({ ...base, playersPerSide: 1, lastManBatting: true }).ok,
      true
    );
    assert.equal(
      validateMatchRulesConfig({ ...base, oversPerInnings: 10, maxOversPerBowler: 11 }).ok,
      false
    );
    assert.equal(
      validateMatchRulesConfig({ ...base, playersPerSide: 6, maxWicketsOverride: 7 }).ok,
      false
    );
    assert.equal(
      validateMatchRulesConfig({ ...base, noBallPenalty: 21 }).ok,
      false
    );
  });

  it('forces allowRetiredHurtReturn false when allowRetiredHurt is disabled', () => {
    const base = createDefaultMatchRulesConfig('casual');
    const res = validateMatchRulesConfig({
      ...base,
      allowRetiredHurt: false,
      allowRetiredHurtReturn: true,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.config.allowRetiredHurt, false);
      assert.equal(res.config.allowRetiredHurtReturn, false);
    }
  });
});

describe('CP4 — Dismissal rules, Free Hit intersection & extras gating', () => {
  it('hides caught and caught-and-bowled when caught is disabled and picks next default', () => {
    const cfg: MatchConfig = {
      ...createDefaultMatchRulesConfig('casual'),
      allowedDismissals: {
        bowled: true,
        caught: false,
        lbw: false,
        'run-out': true,
        stumped: true,
        'hit-wicket': true,
        'obstructing-field': true,
        'timed-out': true,
      },
    };
    const normal = getEffectiveAvailableDismissals(cfg, false);
    assert.equal(normal.includes('caught'), false);
    assert.equal(normal.includes('caught-and-bowled'), false);
    assert.equal(normal.includes('lbw'), false);
    assert.equal(getDefaultDismissalTypeForConfig(cfg, false), 'bowled');

    const freeHit = getEffectiveAvailableDismissals(cfg, true);
    assert.equal(freeHit.includes('bowled'), false);
    assert.equal(freeHit.includes('run-out'), true);
    assert.equal(getDefaultDismissalTypeForConfig(cfg, true), 'run-out');

    const rejected = buildWicketDeliveryPayload(
      {
        dismissalType: 'caught-and-bowled',
        dismissedId: 'a1',
        fielderId: '',
        wicketRuns: 0,
        wicketExtraType: '',
        wicketCrossed: false,
      },
      { isFreeHit: false, strikerId: 'a1', config: cfg }
    );
    assert.equal(rejected.ok, false);
  });

  it('returns null default when every dismissal and retirement option is disabled', () => {
    const cfg: MatchConfig = {
      ...createDefaultMatchRulesConfig('casual'),
      allowRetiredHurt: false,
      allowRetiredOut: false,
      allowedDismissals: {
        bowled: false,
        caught: false,
        lbw: false,
        'run-out': false,
        stumped: false,
        'hit-wicket': false,
        'obstructing-field': false,
        'timed-out': false,
      },
    };
    assert.deepEqual(getEffectiveAvailableDismissals(cfg, false), []);
    assert.equal(getDefaultDismissalTypeForConfig(cfg, false), null);
  });

  it('respects allowByes and allowLegByes extra gating', () => {
    const cfg: MatchConfig = {
      ...createDefaultMatchRulesConfig('casual'),
      allowByes: false,
      allowLegByes: false,
    };
    assert.equal(isExtraAllowedByRules('wide', cfg), true);
    assert.equal(isExtraAllowedByRules('no-ball', cfg), true);
    assert.equal(isExtraAllowedByRules('bye', cfg), false);
    assert.equal(isExtraAllowedByRules('leg-bye', cfg), false);
  });
});

describe('CP4 — Lock reasons & allowRetiredHurtReturn enforcement', () => {
  const inn1: InningsStateMeta = {
    inningsNumber: 1,
    battingSideId: 'sideA',
    bowlingSideId: 'sideB',
    openerStrikerId: 'a1',
    openerNonStrikerId: 'a2',
    openingBowlerId: 'b1',
    startedAt: 1000,
  };

  const baseMatch: Match = {
    id: 'm-rules',
    title: 'Rules Match',
    mode: 'casual',
    status: 'live',
    venue: 'Park',
    date: '2026-12-20',
    createdAt: 1000,
    updatedAt: 1000,
    config: createDefaultMatchRulesConfig('casual'),
    sideA: {
      id: 'sideA',
      name: 'Alpha',
      shortCode: 'ALP',
      accentColor: '#0E6B47',
      playerIds: ['a1', 'a2', 'a3', 'a4'],
    },
    sideB: {
      id: 'sideB',
      name: 'Bravo',
      shortCode: 'BRV',
      accentColor: '#1D4ED8',
      playerIds: ['b1', 'b2', 'b3', 'b4'],
    },
    tossWinnerSideId: 'sideA',
    tossDecision: 'bat',
    battingFirstSideId: 'sideA',
    currentInningsNumber: 1,
    inningsMeta: { 1: inn1 },
  };

  it('reports null when unlocked and explicit reasons when locked', () => {
    assert.equal(getMatchRulesLockReason(baseMatch, 0), null);
    assert.match(getMatchRulesLockReason(baseMatch, 1) || '', /first recorded delivery/i);
    assert.match(
      getMatchRulesLockReason({ ...baseMatch, status: 'innings-break' }, 0) || '',
      /ended or been declared/i
    );
    assert.match(
      getMatchRulesLockReason(
        { ...baseMatch, inningsMeta: { 1: { ...inn1, declared: true } } },
        0
      ) || '',
      /ended or been declared/i
    );
    assert.match(
      getMatchRulesLockReason(
        {
          ...baseMatch,
          inningsMeta: {
            1: inn1,
            2: { ...inn1, inningsNumber: 2, battingSideId: 'sideB', bowlingSideId: 'sideA' },
          },
        },
        0
      ) || '',
      /2nd innings/i
    );
    assert.match(
      getMatchRulesLockReason({ ...baseMatch, status: 'completed' }, 0) || '',
      /completed/i
    );
    assert.match(
      getMatchRulesLockReason({ ...baseMatch, status: 'abandoned' }, 0) || '',
      /abandoned/i
    );
  });

  it('excludes retired-hurt batters from availableBatters when allowRetiredHurtReturn is false', () => {
    const events: DeliveryEvent[] = [
      {
        id: 'd1',
        matchId: baseMatch.id,
        inningsNumber: 1,
        sequence: 1,
        timestamp: 1100,
        strikerId: 'a1',
        nonStrikerId: 'a2',
        bowlerId: 'b1',
        batRuns: 0,
        extraRuns: 0,
        wicket: {
          dismissalType: 'retired-hurt',
          dismissedPlayerId: 'a1',
        },
      },
    ];
    const side = getMatchSidesForInnings(baseMatch, 1).battingSide;

    const withReturn = computeInnings(baseMatch.inningsMeta[1], events, side, {
      ...baseMatch.config,
      allowRetiredHurtReturn: true,
    }, {});
    assert.equal(withReturn.availableBatters.includes('a1'), true);
    assert.deepEqual(withReturn.retiredHurtBatters, ['a1']);

    const withoutReturn = computeInnings(baseMatch.inningsMeta[1], events, side, {
      ...baseMatch.config,
      allowRetiredHurtReturn: false,
    }, {});
    assert.equal(withoutReturn.availableBatters.includes('a1'), false);
    assert.deepEqual(withoutReturn.retiredHurtBatters, ['a1']);
  });
});
