export type PlayerRole = 'batter' | 'bowler' | 'all-rounder' | 'wicket-keeper';
export type BattingStyle = 'right-hand' | 'left-hand';
export type BowlingStyle =
  | 'right-arm-fast'
  | 'right-arm-medium'
  | 'right-arm-off-spin'
  | 'right-arm-leg-spin'
  | 'left-arm-fast'
  | 'left-arm-medium'
  | 'left-arm-orthodox'
  | 'left-arm-chinaman'
  | 'none';

export interface Player {
  id: string;
  name: string;
  shortName: string;
  role: PlayerRole;
  battingStyle: BattingStyle;
  bowlingStyle: BowlingStyle;
  jerseyNumber?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Team {
  id: string;
  name: string;
  shortCode: string; // e.g. "RCC"
  accentColor: string; // hex
  playerIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type MatchMode = 'team' | 'casual';
export type MatchStatus = 'live' | 'innings-break' | 'completed' | 'abandoned';
export type TossDecision = 'bat' | 'bowl';

export interface MatchConfig {
  mode: MatchMode;
  oversPerInnings: number;
  ballsPerOver: number;
  playersPerSide: number;
  lastManBatting: boolean; // casual cricket rule: 1 batter can finish innings alone
  widePenalty: number; // standard = 1
  noBallPenalty: number; // standard = 1
  reballWides: boolean; // standard = true
  reballNoBalls: boolean; // standard = true
  freeHitOnNoBall: boolean; // standard = true
  maxOversPerBowler?: number; // optional limit
}

export interface MatchSide {
  id: string; // team ID or generated casual side ID
  name: string;
  shortCode: string;
  accentColor: string;
  playerIds: string[];
}

export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye';

export type DismissalType =
  | 'bowled'
  | 'caught'
  | 'caught-and-bowled'
  | 'lbw'
  | 'run-out'
  | 'stumped'
  | 'hit-wicket'
  | 'retired-hurt'
  | 'retired-out'
  | 'timed-out'
  | 'obstructing-field';

export interface WicketInfo {
  dismissalType: DismissalType;
  dismissedPlayerId: string;
  fielderId?: string;
  // On run-out / obstructing field where batters might have crossed
  crossed?: boolean;
  // Incoming batter placed manually (optional; usually set via next delivery / selector)
  nextBatterId?: string;
  // End occupied by next batter (defaults to dismissed batter's end)
  isStrikeEnd?: boolean;
}

export interface DeliveryEvent {
  id: string;
  matchId: string;
  inningsNumber: 1 | 2;
  sequence: number; // monotonically increasing 1, 2, 3...
  timestamp: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  /** Runs scored directly off the bat (0-6). For wide/bye/leg-bye this must be 0. */
  batRuns: number;
  /** Additional runs taken via running or overthrows as extras (e.g., wide + 1 run = extraType 'wide', extraRuns 1). For bye/leg-bye, put total bye/leg-bye runs here. */
  extraType?: ExtraType;
  extraRuns: number;
  /** Whether the ball is a wicket / retirement event. */
  wicket?: WicketInfo;
  /** Optional explicit flag for manual strike swap event (zero-ball state adjustment) or note. */
  note?: string;
  /** Optional override for retired-hurt return or manual next batter assignment. */
  swapStrikeBefore?: boolean;
  /** Free-hit delivery indicator (computed automatically, stored optionally for display). */
  isFreeHit?: boolean;
}

export interface InningsStateMeta {
  inningsNumber: 1 | 2;
  battingSideId: string;
  bowlingSideId: string;
  openerStrikerId: string;
  openerNonStrikerId: string;
  openingBowlerId: string;
  /** Optional custom end-of-innings status override (e.g. declared / abandoned). */
  declared?: boolean;
  target?: number;
  startedAt: number;
  endedAt?: number;
}

export interface MatchResult {
  winnerSideId?: string;
  winnerName?: string;
  type: 'runs' | 'wickets' | 'tie' | 'no-result' | 'abandoned';
  margin?: number;
  summary: string;
}

export interface Match {
  id: string;
  title: string;
  venue: string;
  date: string; // YYYY-MM-DD
  mode: MatchMode;
  status: MatchStatus;
  config: MatchConfig;
  sideA: MatchSide;
  sideB: MatchSide;
  tossWinnerSideId: string;
  tossDecision: TossDecision;
  battingFirstSideId: string;
  currentInningsNumber: 1 | 2;
  inningsMeta: {
    1: InningsStateMeta;
    2?: InningsStateMeta;
  };
  result?: MatchResult;
  /** Snapshot summary updated automatically on every scoring save for fast lists */
  summary?: {
    innings1?: { runs: number; wickets: number; overs: string; sideName: string; shortCode: string };
    innings2?: { runs: number; wickets: number; overs: string; sideName: string; shortCode: string };
  };
  createdAt: number;
  updatedAt: number;
}

export interface BatsmanInningsStats {
  playerId: string;
  order: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  strikeRate: number;
  isOut: boolean;
  isRetiredHurt: boolean;
  didBat: boolean;
  dismissalText: string;
  dismissalType?: DismissalType;
  bowlerId?: string;
  fielderId?: string;
}

export interface BowlerInningsStats {
  playerId: string;
  order: number;
  legalBalls: number;
  oversDisplay: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dotBalls: number;
  economy: number;
}

export interface ExtrasBreakdown {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penalties: number;
  total: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  legalBalls: number;
  oversDisplay: string;
  playerId: string;
  dismissalType: DismissalType;
}

export interface Partnership {
  batter1Id: string;
  batter2Id: string;
  runs: number;
  balls: number;
  wicketNumber: number; // 0 = ongoing/unbroken first, etc.
}

export interface OverSummary {
  overNumber: number; // 1-indexed
  bowlerId: string;
  bowlerIds?: string[]; // distinct bowlers who delivered balls in this over
  runs: number; // total runs in this over including extras
  bowlerRuns: number; // runs charged to bowler
  wickets: number;
  legalBalls: number;
  isMaiden: boolean;
  balls: ComputedDelivery[];
}

export interface ComputedDelivery {
  event: DeliveryEvent;
  overNumber: number; // 1-indexed
  ballInOver: number; // 1..ballsPerOver for legal balls, 0 for illegal
  overBallLabel: string; // e.g. "0.3", "0.2+", "2.6"
  badgeLabel: string; // e.g. "4", "6", "W", "1wd", "nb+4", "2lb", "•"
  isLegal: boolean;
  totalRunsThisBall: number;
  bowlerRunsThisBall: number;
  isWicketCreditToBowler: boolean;
  isWicketCounted?: boolean;
  isWicketDisallowedOnFreeHit?: boolean;
  scoreAfter: { runs: number; wickets: number; legalBalls: number; oversDisplay: string };
}

export interface ComputedInnings {
  inningsNumber: 1 | 2;
  battingSideId: string;
  bowlingSideId: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  requiredRuns?: number;
  requiredBalls?: number;
  requiredRunRate?: number;
  target?: number;
  isComplete: boolean;
  completionReason?: 'all-out' | 'overs-completed' | 'target-chased' | 'declared' | 'abandoned';
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBowlerId: string | null;
  nextBallIsFreeHit: boolean;
  awaitingNewBowler: boolean;
  awaitingNewBatter: boolean;
  awaitingBatterEnd?: 'striker' | 'non-striker';
  lastOverBowlerId: string | null;
  battingStats: BatsmanInningsStats[];
  bowlingStats: BowlerInningsStats[];
  extras: ExtrasBreakdown;
  fallOfWickets: FallOfWicket[];
  partnerships: Partnership[];
  overs: OverSummary[];
  currentOverBalls: ComputedDelivery[];
  deliveries: ComputedDelivery[];
  availableBatters: string[];
  retiredHurtBatters: string[];
  battingOrder: string[];
}

export interface PlayerCareerStats {
  playerId: string;
  matches: number;
  inningsBatted: number;
  runs: number;
  ballsFaced: number;
  notOuts: number;
  highestScore: number;
  highestScoreNotOut: boolean;
  average: number;
  strikeRate: number;
  fours: number;
  sixes: number;
  thirties: number;
  fifties: number;
  hundreds: number;
  ducks: number;
  // Bowling
  inningsBowled: number;
  legalBallsBowled: number;
  oversBowled: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  bowlingAverage: number;
  bowlingStrikeRate: number;
  bestWickets: number;
  bestRuns: number;
  threeWicketHauls: number;
  fiveWicketHauls: number;
  // Fielding
  catches: number;
  stumpings: number;
  runOuts: number;
}

export interface BackupPayload {
  schemaVersion: number;
  app: 'crease-cricket-scorecard';
  exportedAt: string;
  players: Player[];
  teams: Team[];
  matches: Match[];
  deliveries: DeliveryEvent[];
}
