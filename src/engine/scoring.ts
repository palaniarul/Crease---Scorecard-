import type {
  BatsmanInningsStats,
  BowlerInningsStats,
  ComputedDelivery,
  ComputedInnings,
  DeliveryEvent,
  DismissalType,
  ExtrasBreakdown,
  FallOfWicket,
  InningsStateMeta,
  Match,
  MatchConfig,
  MatchResult,
  MatchSide,
  OverSummary,
  Partnership,
  PlayerCareerStats,
  WicketInfo,
} from '../types/cricket';

export const DISMISSAL_LABELS: Record<DismissalType, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  'caught-and-bowled': 'Caught & Bowled',
  lbw: 'LBW',
  'run-out': 'Run Out',
  stumped: 'Stumped',
  'hit-wicket': 'Hit Wicket',
  'retired-hurt': 'Retired Hurt',
  'retired-out': 'Retired Out',
  'timed-out': 'Timed Out',
  'obstructing-field': 'Obstructing Field',
};

const BOWLER_CREDITED_DISMISSALS = new Set<DismissalType>([
  'bowled',
  'caught',
  'caught-and-bowled',
  'lbw',
  'stumped',
  'hit-wicket',
]);

const NON_WICKET_RETIREMENTS = new Set<DismissalType>(['retired-hurt']);

/** Match events that occur between/outside deliveries rather than off a bowled ball. */
export const NON_DELIVERY_MATCH_EVENTS = new Set<DismissalType>([
  'retired-hurt',
  'retired-out',
  'timed-out',
]);

/** Valid delivery dismissals allowed on a free-hit ball under standard cricket laws. */
export const FREE_HIT_ALLOWED_DISMISSALS = new Set<DismissalType>([
  'run-out',
  'obstructing-field',
]);

export function isNonDeliveryMatchEvent(event: DeliveryEvent): boolean {
  return Boolean(event.wicket && NON_DELIVERY_MATCH_EVENTS.has(event.wicket.dismissalType));
}

export function isDismissalAllowedOnFreeHit(dismissalType: DismissalType): boolean {
  return FREE_HIT_ALLOWED_DISMISSALS.has(dismissalType);
}

export function formatOvers(legalBalls: number, ballsPerOver = 6): string {
  const safeBalls = Math.max(0, legalBalls);
  const bpo = Math.max(1, ballsPerOver);
  const completedOvers = Math.floor(safeBalls / bpo);
  const remainingBalls = safeBalls % bpo;
  return `${completedOvers}.${remainingBalls}`;
}

export function calculateRunRate(runs: number, legalBalls: number, ballsPerOver = 6): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / Math.max(1, ballsPerOver);
  return round2(runs / overs);
}

export function calculateStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return round2((runs / balls) * 100);
}

export function calculateEconomy(runsConceded: number, legalBalls: number, ballsPerOver = 6): number {
  if (legalBalls <= 0) return 0;
  const overs = legalBalls / Math.max(1, ballsPerOver);
  return round2(runsConceded / overs);
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getMaxWickets(config: MatchConfig, battingSideCount: number): number {
  const activeCount = Math.max(1, Math.min(config.playersPerSide, battingSideCount));
  if (config.lastManBatting) {
    return activeCount;
  }
  return Math.max(1, activeCount - 1);
}

export function isLegalDelivery(event: DeliveryEvent, config: MatchConfig): boolean {
  if (isNonDeliveryMatchEvent(event)) {
    return false;
  }
  if (event.extraType === 'wide' && config.reballWides) return false;
  if (event.extraType === 'no-ball' && config.reballNoBalls) return false;
  return true;
}

export function isBatterBallFaced(event: DeliveryEvent): boolean {
  if (isNonDeliveryMatchEvent(event)) {
    return false;
  }
  // Standard cricket laws: wides do NOT count as balls faced; no-balls, byes, leg-byes DO count.
  return event.extraType !== 'wide';
}

export function isWicketCounted(event: DeliveryEvent, isFreeHit = false): boolean {
  if (!event.wicket) return false;
  if (NON_WICKET_RETIREMENTS.has(event.wicket.dismissalType)) return false;
  if (
    isFreeHit &&
    !isNonDeliveryMatchEvent(event) &&
    !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
  ) {
    return false;
  }
  return true;
}

export function isWicketCreditedToBowler(event: DeliveryEvent, isFreeHit = false): boolean {
  if (!event.wicket) return false;
  if (
    isFreeHit &&
    !isNonDeliveryMatchEvent(event) &&
    !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
  ) {
    return false;
  }
  return BOWLER_CREDITED_DISMISSALS.has(event.wicket.dismissalType);
}

export function getDeliveryRuns(
  event: DeliveryEvent,
  config: MatchConfig
): {
  totalRuns: number;
  bowlerRuns: number;
  wideAdd: number;
  noBallAdd: number;
  byeAdd: number;
  legByeAdd: number;
} {
  if (isNonDeliveryMatchEvent(event)) {
    return { totalRuns: 0, bowlerRuns: 0, wideAdd: 0, noBallAdd: 0, byeAdd: 0, legByeAdd: 0 };
  }

  let wideAdd = 0;
  let noBallAdd = 0;
  let byeAdd = 0;
  let legByeAdd = 0;
  let bowlerRuns = 0;
  const rawBatRuns = Math.max(0, event.batRuns || 0);
  const batRuns =
    event.extraType === 'wide' ||
    event.extraType === 'bye' ||
    event.extraType === 'leg-bye'
      ? 0
      : rawBatRuns;
  const extraRuns = Math.max(0, event.extraRuns || 0);

  switch (event.extraType) {
    case 'wide': {
      wideAdd = config.widePenalty + extraRuns;
      bowlerRuns = wideAdd;
      break;
    }
    case 'no-ball': {
      noBallAdd = config.noBallPenalty;
      if (batRuns > 0) {
        bowlerRuns = noBallAdd + batRuns;
      } else if (extraRuns > 0) {
        // Running byes/leg-byes off a no-ball: extra runs are byes, only no-ball penalty is charged to bowler
        byeAdd = extraRuns;
        bowlerRuns = noBallAdd;
      } else {
        bowlerRuns = noBallAdd;
      }
      break;
    }
    case 'bye': {
      byeAdd = extraRuns;
      bowlerRuns = 0;
      break;
    }
    case 'leg-bye': {
      legByeAdd = extraRuns;
      bowlerRuns = 0;
      break;
    }
    default: {
      bowlerRuns = batRuns;
      break;
    }
  }

  const totalRuns = batRuns + wideAdd + noBallAdd + byeAdd + legByeAdd;
  return { totalRuns, bowlerRuns, wideAdd, noBallAdd, byeAdd, legByeAdd };
}

export function getBadgeLabel(
  event: DeliveryEvent,
  config: MatchConfig,
  effectiveWicketOverride?: WicketInfo | null
): string {
  const { totalRuns, wideAdd, noBallAdd, byeAdd, legByeAdd } = getDeliveryRuns(event, config);
  const activeWicket =
    effectiveWicketOverride === undefined ? event.wicket : effectiveWicketOverride || undefined;
  const effectiveBatRuns =
    event.extraType === 'wide' ||
    event.extraType === 'bye' ||
    event.extraType === 'leg-bye'
      ? 0
      : Math.max(0, event.batRuns || 0);

  if (activeWicket) {
    if (activeWicket.dismissalType === 'retired-hurt') return 'RH';
    if (activeWicket.dismissalType === 'retired-out') return 'RO';
    if (event.extraType === 'wide') return `W+${wideAdd}wd`;
    if (event.extraType === 'no-ball') {
      const nbOtherRuns = totalRuns - noBallAdd;
      return nbOtherRuns > 0 ? `W+${nbOtherRuns}nb` : 'W+nb';
    }
    if (event.extraType === 'bye') return byeAdd > 0 ? `W+${byeAdd}b` : 'W';
    if (event.extraType === 'leg-bye') return legByeAdd > 0 ? `W+${legByeAdd}lb` : 'W';
    if (totalRuns > 0) return `W+${totalRuns}`;
    return 'W';
  }
  switch (event.extraType) {
    case 'wide':
      return event.extraRuns > 0 ? `${wideAdd}wd` : 'wd';
    case 'no-ball':
      if (effectiveBatRuns > 0) return `${effectiveBatRuns}nb`;
      if (byeAdd > 0) return `${byeAdd}b+nb`;
      return 'nb';
    case 'bye':
      return `${byeAdd}b`;
    case 'leg-bye':
      return `${legByeAdd}lb`;
    default:
      return effectiveBatRuns === 0 ? '•' : String(effectiveBatRuns);
  }
}

export function formatDismissalText(
  dismissalType: DismissalType,
  bowlerName: string,
  fielderName?: string
): string {
  switch (dismissalType) {
    case 'bowled':
      return `b ${bowlerName}`;
    case 'caught':
      return fielderName ? `c ${fielderName} b ${bowlerName}` : `c sub b ${bowlerName}`;
    case 'caught-and-bowled':
      return `c & b ${bowlerName}`;
    case 'lbw':
      return `lbw b ${bowlerName}`;
    case 'stumped':
      return fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
    case 'hit-wicket':
      return `hit wkt b ${bowlerName}`;
    case 'run-out':
      return fielderName ? `run out (${fielderName})` : 'run out';
    case 'retired-hurt':
      return 'retired hurt';
    case 'retired-out':
      return 'retired out';
    case 'timed-out':
      return 'timed out';
    case 'obstructing-field':
      return 'obstructing field';
  }
}

/**
 * Pure deterministic replay of an innings from its metadata and ordered DeliveryEvents.
 * Guarantees 100% consistency across live scoring, undo, edit/correction, and reload recovery.
 */
export function computeInnings(
  meta: InningsStateMeta,
  rawEvents: DeliveryEvent[],
  battingSide: MatchSide,
  config: MatchConfig,
  playerNameMap: Record<string, string> = {},
  target?: number
): ComputedInnings {
  const bpo = Math.max(1, config.ballsPerOver);
  const events = [...rawEvents]
    .filter((e) => e.inningsNumber === meta.inningsNumber)
    .sort((a, b) => a.sequence - b.sequence || a.timestamp - b.timestamp);

  const battingOrder: string[] = [];
  const batterMap = new Map<string, BatsmanInningsStats>();
  const bowlerOrder: string[] = [];
  const bowlerMap = new Map<string, BowlerInningsStats>();

  const ensureBatter = (id: string | null | undefined): BatsmanInningsStats | null => {
    if (!id) return null;
    let stat = batterMap.get(id);
    if (!stat) {
      battingOrder.push(id);
      stat = {
        playerId: id,
        order: battingOrder.length,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        dotBalls: 0,
        strikeRate: 0,
        isOut: false,
        isRetiredHurt: false,
        didBat: true,
        dismissalText: 'not out',
      };
      batterMap.set(id, stat);
    }
    return stat;
  };

  const ensureBowler = (id: string | null | undefined): BowlerInningsStats | null => {
    if (!id) return null;
    let stat = bowlerMap.get(id);
    if (!stat) {
      bowlerOrder.push(id);
      stat = {
        playerId: id,
        order: bowlerOrder.length,
        legalBalls: 0,
        oversDisplay: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        dotBalls: 0,
        economy: 0,
      };
      bowlerMap.set(id, stat);
    }
    return stat;
  };

  const extras: ExtrasBreakdown = {
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: 0,
    total: 0,
  };

  const uniqueBattingPlayerIds = Array.from(new Set(battingSide.playerIds));
  const maxWickets = getMaxWickets(config, uniqueBattingPlayerIds.length);
  const maxLegalBalls = Math.max(1, config.oversPerInnings * bpo);

  let strikerId: string | null = meta.openerStrikerId || null;
  let nonStrikerId: string | null = meta.openerNonStrikerId || null;
  let currentBowlerId: string | null = meta.openingBowlerId || null;
  let lastOverBowlerId: string | null = null;
  let awaitingNewBowler = false;
  let awaitingNewBatter = false;
  let awaitingBatterEnd: 'striker' | 'non-striker' | undefined = undefined;
  let nextBallIsFreeHit = false;

  const outPlayers = new Set<string>();
  const retiredHurtPlayers = new Set<string>();

  if (strikerId) ensureBatter(strikerId);
  if (nonStrikerId) ensureBatter(nonStrikerId);

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];
  let activePartnership: Partnership = {
    batter1Id: strikerId || '',
    batter2Id: nonStrikerId || '',
    runs: 0,
    balls: 0,
    wicketNumber: 1,
  };

  const computedDeliveries: ComputedDelivery[] = [];
  const overMap = new Map<number, OverSummary>();
  let overCompletedFlag = false;

  for (const event of events) {
    // Allow explicit lineup sync from event when user swapped strike or picked next batter/bowler
    // Guard against already-dismissed batters re-entering via lineup override (B5.4).
    if (event.strikerId && !outPlayers.has(event.strikerId)) {
      strikerId = event.strikerId;
      ensureBatter(strikerId);
      // If a retired-hurt player returns, clear their retiredHurt status
      if (retiredHurtPlayers.has(strikerId)) {
        retiredHurtPlayers.delete(strikerId);
        const s = batterMap.get(strikerId);
        if (s && !s.isOut) {
          s.isRetiredHurt = false;
          s.dismissalText = 'not out';
        }
      }
    }
    if (
      event.nonStrikerId &&
      event.nonStrikerId !== strikerId &&
      !outPlayers.has(event.nonStrikerId)
    ) {
      nonStrikerId = event.nonStrikerId;
      ensureBatter(nonStrikerId);
      if (retiredHurtPlayers.has(nonStrikerId)) {
        retiredHurtPlayers.delete(nonStrikerId);
        const ns = batterMap.get(nonStrikerId);
        if (ns && !ns.isOut) {
          ns.isRetiredHurt = false;
          ns.dismissalText = 'not out';
        }
      }
    } else if (config.lastManBatting && !event.nonStrikerId) {
      nonStrikerId = null;
    }

    // Backfill empty partnership slot when an incoming batter enters on a later delivery (B5.1).
    if (activePartnership.batter1Id === '' && strikerId && strikerId !== activePartnership.batter2Id) {
      activePartnership.batter1Id = strikerId;
    } else if (activePartnership.batter2Id === '' && strikerId && strikerId !== activePartnership.batter1Id) {
      activePartnership.batter2Id = strikerId;
    }
    if (activePartnership.batter1Id === '' && nonStrikerId && nonStrikerId !== activePartnership.batter2Id) {
      activePartnership.batter1Id = nonStrikerId;
    } else if (activePartnership.batter2Id === '' && nonStrikerId && nonStrikerId !== activePartnership.batter1Id) {
      activePartnership.batter2Id = nonStrikerId;
    }

    const isRetirementOnly = isNonDeliveryMatchEvent(event);
    if (!isRetirementOnly && event.bowlerId) {
      currentBowlerId = event.bowlerId;
      awaitingNewBowler = false;
    }
    awaitingNewBatter = false;
    awaitingBatterEnd = undefined;
    overCompletedFlag = false;

    const strikerStats = ensureBatter(strikerId);
    const bowlerStats = !isRetirementOnly ? ensureBowler(currentBowlerId) : null;

    const legal = isLegalDelivery(event, config);
    const { totalRuns: ballTotal, bowlerRuns: ballBowler, wideAdd, noBallAdd, byeAdd, legByeAdd } =
      getDeliveryRuns(event, config);

    const prevLegalBalls = legalBalls;
    const overNumber = Math.floor(prevLegalBalls / bpo) + 1;
    const ballInOver = legal ? (prevLegalBalls % bpo) + 1 : 0;

    // Update totals
    totalRuns += ballTotal;
    extras.wides += wideAdd;
    extras.noBalls += noBallAdd;
    extras.byes += byeAdd;
    extras.legByes += legByeAdd;
    extras.total = extras.wides + extras.noBalls + extras.byes + extras.legByes + extras.penalties;

    if (legal) {
      legalBalls += 1;
    }

    // Batter stats
    if (strikerStats && !isRetirementOnly) {
      if (isBatterBallFaced(event)) {
        strikerStats.balls += 1;
      }
      if (event.batRuns > 0 && event.extraType !== 'wide' && event.extraType !== 'bye' && event.extraType !== 'leg-bye') {
        strikerStats.runs += event.batRuns;
        if (event.batRuns === 4) strikerStats.fours += 1;
        if (event.batRuns === 6) strikerStats.sixes += 1;
      } else if (legal && event.batRuns === 0 && !event.extraType) {
        strikerStats.dotBalls += 1;
      }
    }

    // Bowler stats
    if (bowlerStats) {
      if (legal) bowlerStats.legalBalls += 1;
      bowlerStats.runsConceded += ballBowler;
      if (wideAdd > 0) bowlerStats.wides += 1;
      if (noBallAdd > 0) bowlerStats.noBalls += 1;
      if (legal && ballBowler === 0) {
        bowlerStats.dotBalls += 1;
      }
    }

    // Partnership update
    if (!isRetirementOnly) {
      activePartnership.runs += ballTotal;
      if (isBatterBallFaced(event)) {
        activePartnership.balls += 1;
      }
    }

    // Free-hit tracking: preserve across illegal deliveries (including wides & no-balls)
    // and non-delivery match events until a valid delivery is completed, independent of reballWides/reballNoBalls.
    const wasFreeHit = nextBallIsFreeHit;
    const isIllegalOrMatchEvent =
      isRetirementOnly ||
      event.extraType === 'wide' ||
      event.extraType === 'no-ball';
    if (config.freeHitOnNoBall) {
      if (event.extraType === 'no-ball') {
        nextBallIsFreeHit = true;
      } else if (!isIllegalOrMatchEvent) {
        nextBallIsFreeHit = false;
      }
    } else {
      nextBallIsFreeHit = false;
    }

    // Free-hit dismissal enforcement (B1.2):
    // Non-delivery match events (retired-hurt, retired-out, timed-out) are processed separately
    // and do not belong to the free-hit delivery dismissal whitelist.
    const isWicketDisallowedOnFreeHit = Boolean(
      event.wicket &&
        wasFreeHit &&
        !isRetirementOnly &&
        !isDismissalAllowedOnFreeHit(event.wicket.dismissalType)
    );
    const effectiveWicket = isWicketDisallowedOnFreeHit ? undefined : event.wicket;
    const effectiveWicketCounted = Boolean(
      effectiveWicket && !NON_WICKET_RETIREMENTS.has(effectiveWicket.dismissalType)
    );

    // Wicket handling
    const bowlerCredit = isWicketCreditedToBowler(event, wasFreeHit);
    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      const dismissedStats = ensureBatter(dismissedId);
      const bowlerName = playerNameMap[currentBowlerId || ''] || 'Bowler';
      const fielderName = effectiveWicket.fielderId ? playerNameMap[effectiveWicket.fielderId] || 'Fielder' : undefined;

      if (effectiveWicket.dismissalType === 'retired-hurt') {
        retiredHurtPlayers.add(dismissedId);
        if (dismissedStats) {
          dismissedStats.isRetiredHurt = true;
          dismissedStats.dismissalText = 'retired hurt';
          dismissedStats.dismissalType = 'retired-hurt';
        }
      } else {
        wickets += 1;
        outPlayers.add(dismissedId);
        retiredHurtPlayers.delete(dismissedId);
        if (dismissedStats) {
          dismissedStats.isOut = true;
          dismissedStats.isRetiredHurt = false;
          dismissedStats.dismissalType = effectiveWicket.dismissalType;
          dismissedStats.bowlerId = bowlerCredit ? (currentBowlerId || undefined) : undefined;
          dismissedStats.fielderId = effectiveWicket.fielderId;
          dismissedStats.dismissalText = formatDismissalText(
            effectiveWicket.dismissalType,
            bowlerName,
            fielderName
          );
        }
        if (bowlerStats && bowlerCredit) {
          bowlerStats.wickets += 1;
        }
        fallOfWickets.push({
          wicketNumber: wickets,
          runs: totalRuns,
          legalBalls,
          oversDisplay: formatOvers(legalBalls, bpo),
          playerId: dismissedId,
          dismissalType: effectiveWicket.dismissalType,
        });
        partnerships.push({ ...activePartnership, wicketNumber: wickets });
        const rawNextBatter = effectiveWicket.nextBatterId || '';
        activePartnership = {
          batter1Id: dismissedId === strikerId ? (nonStrikerId || '') : (strikerId || ''),
          batter2Id: rawNextBatter && !outPlayers.has(rawNextBatter) ? rawNextBatter : '',
          runs: 0,
          balls: 0,
          wicketNumber: wickets + 1,
        };
      }
    }

    // Strike rotation based on runs completed on this ball
    // - Regular runs: odd batRuns rotate strike
    // - Bye / leg-bye: odd extraRuns rotate strike
    // - Wide: odd additional extraRuns (beyond widePenalty) rotate strike
    // - No-ball: odd batRuns OR odd extraRuns (running byes off no-ball) rotate strike
    let runningRuns = 0;
    const safeBatRuns = Math.max(0, event.batRuns || 0);
    const safeExtraRuns = Math.max(0, event.extraRuns || 0);
    if (!isRetirementOnly) {
      if (event.extraType === 'wide') {
        runningRuns = safeExtraRuns;
      } else if (event.extraType === 'no-ball') {
        runningRuns = safeBatRuns > 0 ? safeBatRuns : safeExtraRuns;
      } else if (event.extraType === 'bye' || event.extraType === 'leg-bye') {
        runningRuns = safeExtraRuns;
      } else {
        runningRuns = safeBatRuns;
      }
    }

    if (effectiveWicket) {
      const dismissedId = effectiveWicket.dismissedPlayerId || strikerId || '';
      const isStrikerOut = dismissedId === strikerId;
      const isNonStrikerOut = dismissedId === nonStrikerId;
      const isRunOutCrossed = effectiveWicket.dismissalType === 'run-out' && Boolean(effectiveWicket.crossed);

      const rawIncomingId = effectiveWicket.nextBatterId || null;
      const incomingId = rawIncomingId && !outPlayers.has(rawIncomingId) ? rawIncomingId : null;
      if (isRunOutCrossed) {
        const survivor = isStrikerOut ? nonStrikerId : strikerId;
        if (incomingId) {
          ensureBatter(incomingId);
          retiredHurtPlayers.delete(incomingId);
          if (isStrikerOut) {
            // Batters crossed before striker was run out -> survivor reaches striker end? No, striker ran to non-striker end so survivor reached striker end
            strikerId = survivor;
            nonStrikerId = incomingId;
          } else {
            // Non-striker ran to striker end and was run out -> survivor is at non-striker end
            nonStrikerId = survivor;
            strikerId = incomingId;
          }
          if (activePartnership.batter2Id === '') {
            activePartnership.batter2Id = incomingId;
          }
        } else {
          if (isStrikerOut) {
            strikerId = survivor;
            nonStrikerId = null;
            awaitingNewBatter = true;
            awaitingBatterEnd = 'non-striker';
          } else {
            nonStrikerId = survivor;
            strikerId = null;
            awaitingNewBatter = true;
            awaitingBatterEnd = 'striker';
          }
        }
      } else if (incomingId) {
        ensureBatter(incomingId);
        retiredHurtPlayers.delete(incomingId);
        if (isStrikerOut) {
          strikerId = incomingId;
        } else if (isNonStrikerOut) {
          nonStrikerId = incomingId;
        }
        if (activePartnership.batter2Id === '') {
          activePartnership.batter2Id = incomingId;
        }
      } else {
        if (isStrikerOut) {
          strikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'striker';
        } else if (isNonStrikerOut) {
          nonStrikerId = null;
          awaitingNewBatter = true;
          awaitingBatterEnd = 'non-striker';
        }
      }
    } else if (runningRuns % 2 === 1) {
      if (strikerId && nonStrikerId) {
        const tmp = strikerId;
        strikerId = nonStrikerId;
        nonStrikerId = tmp;
      }
    }

    // Record computed delivery for ball-by-ball and over summaries
    // Illegal deliveries use the completed ball index with a '+' suffix so labels never collide (B5.7).
    const overBallLabel = legal
      ? `${Math.floor(prevLegalBalls / bpo)}.${ballInOver}`
      : `${Math.floor(prevLegalBalls / bpo)}.${prevLegalBalls % bpo}+`;
    const computed: ComputedDelivery = {
      event: { ...event, isFreeHit: wasFreeHit },
      overNumber,
      ballInOver,
      overBallLabel,
      badgeLabel: getBadgeLabel(event, config, effectiveWicket ?? null),
      isLegal: legal,
      totalRunsThisBall: ballTotal,
      bowlerRunsThisBall: ballBowler,
      isWicketCreditToBowler: bowlerCredit,
      isWicketCounted: effectiveWicketCounted,
      isWicketDisallowedOnFreeHit,
      scoreAfter: {
        runs: totalRuns,
        wickets,
        legalBalls,
        oversDisplay: formatOvers(legalBalls, bpo),
      },
    };
    computedDeliveries.push(computed);

    // Update over summary (skip pure retirement zero-ball events)
    if (!isRetirementOnly) {
      let over = overMap.get(overNumber);
      if (!over) {
        over = {
          overNumber,
          bowlerId: currentBowlerId || '',
          bowlerIds: currentBowlerId ? [currentBowlerId] : [],
          runs: 0,
          bowlerRuns: 0,
          wickets: 0,
          legalBalls: 0,
          isMaiden: false,
          balls: [],
        };
        overMap.set(overNumber, over);
      }
      if (!over.bowlerIds) over.bowlerIds = over.bowlerId ? [over.bowlerId] : [];
      if (currentBowlerId && !over.bowlerIds.includes(currentBowlerId)) {
        over.bowlerIds.push(currentBowlerId);
      }
      over.runs += ballTotal;
      over.bowlerRuns += ballBowler;
      if (effectiveWicketCounted) over.wickets += 1;
      if (legal) over.legalBalls += 1;
      over.balls.push(computed);
      // Neither bowler receives a maiden when multiple bowlers share an over (B5.2).
      over.isMaiden =
        over.legalBalls === bpo &&
        over.bowlerRuns === 0 &&
        over.bowlerIds.length === 1;
    }

    // End of over handling
    if (legal && legalBalls % bpo === 0) {
      overCompletedFlag = true;
      lastOverBowlerId = currentBowlerId;
      awaitingNewBowler = true;
      // Rotate strike at end of over
      if (strikerId || nonStrikerId) {
        if (strikerId && nonStrikerId) {
          const tmp = strikerId;
          strikerId = nonStrikerId;
          nonStrikerId = tmp;
        }
        if (awaitingBatterEnd === 'striker') awaitingBatterEnd = 'non-striker';
        else if (awaitingBatterEnd === 'non-striker') awaitingBatterEnd = 'striker';
      }
    }
  }

  // Handle last-man batting: if only 1 batter remains on crease and no one left to bat, clear awaitingNewBatter
  const battedOrOutOrRetired = new Set<string>([...outPlayers, ...retiredHurtPlayers]);
  if (strikerId) battedOrOutOrRetired.add(strikerId);
  if (nonStrikerId) battedOrOutOrRetired.add(nonStrikerId);
  const availableFreshBatters = uniqueBattingPlayerIds.filter((id) => !battedOrOutOrRetired.has(id));
  const availableBatters = [...availableFreshBatters, ...Array.from(retiredHurtPlayers)];

  if (config.lastManBatting && awaitingNewBatter && availableBatters.length === 0) {
    // Only one batter left standing: slide them to striker and keep going
    awaitingNewBatter = false;
    awaitingBatterEnd = undefined;
    if (!strikerId && nonStrikerId) {
      strikerId = nonStrikerId;
      nonStrikerId = null;
    }
  }

  // Compute finalized batting stats
  const battingStats: BatsmanInningsStats[] = battingOrder.map((id) => {
    const s = batterMap.get(id)!;
    return {
      ...s,
      strikeRate: calculateStrikeRate(s.runs, s.balls),
    };
  });

  // Compute maidens & finalized bowling stats
  const overs = Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber);
  const maidensByBowler = new Map<string, number>();
  for (const ov of overs) {
    if (ov.isMaiden && ov.bowlerId && (!ov.bowlerIds || ov.bowlerIds.length === 1)) {
      maidensByBowler.set(ov.bowlerId, (maidensByBowler.get(ov.bowlerId) || 0) + 1);
    }
  }

  const bowlingStats: BowlerInningsStats[] = bowlerOrder.map((id) => {
    const b = bowlerMap.get(id)!;
    return {
      ...b,
      oversDisplay: formatOvers(b.legalBalls, bpo),
      maidens: maidensByBowler.get(id) || 0,
      economy: calculateEconomy(b.runsConceded, b.legalBalls, bpo),
    };
  });

  // Current active partnership appended if has runs/balls or batters still batting
  const allPartnerships = [...partnerships];
  if (activePartnership.runs > 0 || activePartnership.balls > 0 || (strikerId && nonStrikerId)) {
    allPartnerships.push({
      ...activePartnership,
      batter1Id: activePartnership.batter1Id || strikerId || '',
      batter2Id: activePartnership.batter2Id || nonStrikerId || '',
    });
  }

  // Completion checks
  let isComplete = false;
  let completionReason: ComputedInnings['completionReason'];
  if (meta.declared) {
    isComplete = true;
    completionReason = 'declared';
  } else if (target !== undefined && totalRuns >= target) {
    isComplete = true;
    completionReason = 'target-chased';
  } else if (wickets >= maxWickets) {
    isComplete = true;
    completionReason = 'all-out';
  } else if (legalBalls >= maxLegalBalls) {
    isComplete = true;
    completionReason = 'overs-completed';
  }

  if (isComplete) {
    awaitingNewBowler = false;
    awaitingNewBatter = false;
  }

  const currentOverNumber = Math.floor(legalBalls / bpo) + 1;
  const currentOver = overCompletedFlag
    ? overMap.get(Math.floor(Math.max(0, legalBalls - 1) / bpo) + 1)
    : overMap.get(currentOverNumber);
  const currentOverBalls = currentOver ? currentOver.balls : [];

  const requiredRuns = target !== undefined ? Math.max(0, target - totalRuns) : undefined;
  const requiredBalls = target !== undefined ? Math.max(0, maxLegalBalls - legalBalls) : undefined;
  const requiredRunRate =
    requiredRuns !== undefined && requiredBalls !== undefined && requiredBalls > 0
      ? calculateRunRate(requiredRuns, requiredBalls, bpo)
      : 0;

  return {
    inningsNumber: meta.inningsNumber,
    battingSideId: meta.battingSideId,
    bowlingSideId: meta.bowlingSideId,
    totalRuns,
    wickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls, bpo),
    runRate: calculateRunRate(totalRuns, legalBalls, bpo),
    requiredRuns,
    requiredBalls,
    requiredRunRate,
    target,
    isComplete,
    completionReason,
    strikerId,
    nonStrikerId,
    currentBowlerId,
    nextBallIsFreeHit,
    awaitingNewBowler,
    awaitingNewBatter,
    awaitingBatterEnd,
    lastOverBowlerId,
    battingStats,
    bowlingStats,
    extras,
    fallOfWickets,
    partnerships: allPartnerships,
    overs,
    currentOverBalls,
    deliveries: computedDeliveries,
    availableBatters,
    retiredHurtBatters: Array.from(retiredHurtPlayers),
    battingOrder,
  };
}

export function getMatchSidesForInnings(
  match: Match,
  inningsNumber: 1 | 2
): { battingSide: MatchSide; bowlingSide: MatchSide } {
  const firstIsA = match.battingFirstSideId === match.sideA.id;
  if (inningsNumber === 1) {
    return firstIsA
      ? { battingSide: match.sideA, bowlingSide: match.sideB }
      : { battingSide: match.sideB, bowlingSide: match.sideA };
  }
  return firstIsA
    ? { battingSide: match.sideB, bowlingSide: match.sideA }
    : { battingSide: match.sideA, bowlingSide: match.sideB };
}

export function computeMatchResult(
  match: Match,
  inn1: ComputedInnings,
  inn2?: ComputedInnings
): MatchResult | undefined {
  if (!inn2) return undefined;
  if (!inn2.isComplete) return undefined;

  const { battingSide: inn1Bat, bowlingSide: inn1Bowl } = getMatchSidesForInnings(match, 1);

  if (inn2.totalRuns >= inn1.totalRuns + 1) {
    const uniqueInn2PlayerCount = new Set(inn1Bowl.playerIds).size;
    const maxWkts = getMaxWickets(match.config, uniqueInn2PlayerCount);
    const wicketsLeft = Math.max(0, maxWkts - inn2.wickets);
    return {
      winnerSideId: inn1Bowl.id,
      winnerName: inn1Bowl.name,
      type: 'wickets',
      margin: wicketsLeft,
      summary: `${inn1Bowl.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`,
    };
  }

  if (inn2.totalRuns === inn1.totalRuns) {
    return {
      type: 'tie',
      summary: 'Match tied',
    };
  }

  const runMargin = inn1.totalRuns - inn2.totalRuns;
  return {
    winnerSideId: inn1Bat.id,
    winnerName: inn1Bat.name,
    type: 'runs',
    margin: runMargin,
    summary: `${inn1Bat.name} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
  };
}

export function computeAllPlayerCareerStats(
  matches: Match[],
  deliveries: DeliveryEvent[],
  playerNameMap: Record<string, string> = {}
): Map<string, PlayerCareerStats> {
  const deliveriesByMatch = new Map<string, DeliveryEvent[]>();
  for (const d of deliveries) {
    let arr = deliveriesByMatch.get(d.matchId);
    if (!arr) {
      arr = [];
      deliveriesByMatch.set(d.matchId, arr);
    }
    arr.push(d);
  }

  const statsMap = new Map<string, PlayerCareerStats>();
  const ensure = (playerId: string): PlayerCareerStats => {
    let st = statsMap.get(playerId);
    if (!st) {
      st = {
        playerId,
        matches: 0,
        inningsBatted: 0,
        runs: 0,
        ballsFaced: 0,
        notOuts: 0,
        highestScore: 0,
        highestScoreNotOut: false,
        average: 0,
        strikeRate: 0,
        fours: 0,
        sixes: 0,
        thirties: 0,
        fifties: 0,
        hundreds: 0,
        ducks: 0,
        inningsBowled: 0,
        legalBallsBowled: 0,
        oversBowled: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        bowlingAverage: 0,
        bowlingStrikeRate: 0,
        bestWickets: 0,
        bestRuns: 0,
        threeWicketHauls: 0,
        fiveWicketHauls: 0,
        catches: 0,
        stumpings: 0,
        runOuts: 0,
      };
      statsMap.set(playerId, st);
    }
    return st;
  };

  for (const match of matches) {
    const matchDeliveries = deliveriesByMatch.get(match.id) || [];
    const seenPlayers = new Set<string>([...match.sideA.playerIds, ...match.sideB.playerIds]);
    for (const pid of seenPlayers) {
      ensure(pid).matches += 1;
    }

    const inningsNumbers: (1 | 2)[] = match.inningsMeta[2] ? [1, 2] : [1];
    for (const innNo of inningsNumbers) {
      const meta = match.inningsMeta[innNo];
      if (!meta) continue;
      const { battingSide } = getMatchSidesForInnings(match, innNo);
      const inn = computeInnings(meta, matchDeliveries, battingSide, match.config, playerNameMap);

      for (const b of inn.battingStats) {
        if (!b.didBat) continue;
        const st = ensure(b.playerId);
        // Only count innings batted if player faced a ball or got out
        if (b.balls > 0 || b.isOut) {
          st.inningsBatted += 1;
          st.runs += b.runs;
          st.ballsFaced += b.balls;
          st.fours += b.fours;
          st.sixes += b.sixes;
          if (!b.isOut) st.notOuts += 1;
          if (b.runs > st.highestScore || (b.runs === st.highestScore && !b.isOut)) {
            st.highestScore = b.runs;
            st.highestScoreNotOut = !b.isOut;
          }
          if (b.runs >= 100) st.hundreds += 1;
          else if (b.runs >= 50) st.fifties += 1;
          else if (b.runs >= 30) st.thirties += 1;
          if (b.runs === 0 && b.isOut) st.ducks += 1;
        }
      }

      for (const bw of inn.bowlingStats) {
        if (bw.legalBalls === 0 && bw.wides === 0 && bw.noBalls === 0) continue;
        const st = ensure(bw.playerId);
        st.inningsBowled += 1;
        st.legalBallsBowled += bw.legalBalls;
        st.maidens += bw.maidens;
        st.runsConceded += bw.runsConceded;
        st.wickets += bw.wickets;
        if (bw.wickets >= 5) st.fiveWicketHauls += 1;
        else if (bw.wickets >= 3) st.threeWicketHauls += 1;

        if (
          bw.wickets > st.bestWickets ||
          (bw.wickets === st.bestWickets && (st.bestWickets === 0 ? bw.runsConceded < st.bestRuns || st.inningsBowled === 1 : bw.runsConceded < st.bestRuns))
        ) {
          st.bestWickets = bw.wickets;
          st.bestRuns = bw.runsConceded;
        }
      }

      // Fielding events (skip dismissals disallowed on free hits)
      for (const d of inn.deliveries) {
        if (d.isWicketDisallowedOnFreeHit) continue;
        const w = d.event.wicket;
        if (!w) continue;
        if (w.dismissalType === 'caught-and-bowled' && d.event.bowlerId) {
          ensure(d.event.bowlerId).catches += 1;
        } else if (w.fielderId) {
          if (w.dismissalType === 'caught') ensure(w.fielderId).catches += 1;
          if (w.dismissalType === 'stumped') ensure(w.fielderId).stumpings += 1;
          if (w.dismissalType === 'run-out') ensure(w.fielderId).runOuts += 1;
        }
      }
    }
  }

  for (const st of statsMap.values()) {
    const dismissals = st.inningsBatted - st.notOuts;
    st.average = dismissals > 0 ? round2(st.runs / dismissals) : st.runs;
    st.strikeRate = calculateStrikeRate(st.runs, st.ballsFaced);
    st.oversBowled = formatOvers(st.legalBallsBowled, 6);
    st.economy = calculateEconomy(st.runsConceded, st.legalBallsBowled, 6);
    st.bowlingAverage = st.wickets > 0 ? round2(st.runsConceded / st.wickets) : 0;
    st.bowlingStrikeRate = st.wickets > 0 ? round2(st.legalBallsBowled / st.wickets) : 0;
  }

  return statsMap;
}

export function buildMatchTextSummary(
  match: Match,
  inn1: ComputedInnings,
  inn2: ComputedInnings | undefined,
  playerNameMap: Record<string, string>
): string {
  const { battingSide: b1 } = getMatchSidesForInnings(match, 1);
  const { battingSide: b2 } = getMatchSidesForInnings(match, 2);
  const lines: string[] = [];
  lines.push(`${match.title} (${match.config.oversPerInnings} ov)`);
  lines.push(`${match.date}${match.venue ? ` · ${match.venue}` : ''}`);
  lines.push('');
  lines.push(`${b1.name}: ${inn1.totalRuns}/${inn1.wickets} (${inn1.oversDisplay} ov, RR ${inn1.runRate.toFixed(2)})`);
  const topBat1 = [...inn1.battingStats].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
  for (const bt of topBat1) {
    lines.push(`  ${playerNameMap[bt.playerId] || 'Player'} ${bt.runs}${bt.isOut ? '' : '*'} (${bt.balls})`);
  }
  if (inn2) {
    lines.push('');
    lines.push(`${b2.name}: ${inn2.totalRuns}/${inn2.wickets} (${inn2.oversDisplay} ov, RR ${inn2.runRate.toFixed(2)})`);
    const topBat2 = [...inn2.battingStats].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
    for (const bt of topBat2) {
      lines.push(`  ${playerNameMap[bt.playerId] || 'Player'} ${bt.runs}${bt.isOut ? '' : '*'} (${bt.balls})`);
    }
  }
  if (match.result) {
    lines.push('');
    lines.push(`Result: ${match.result.summary}`);
  }
  return lines.join('\n');
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
