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

export type CommonPlayerMode = 'none' | 'explicit';

export type MatchMembershipAction =
  | 'add-side'
  | 'activate-side'
  | 'deactivate-side'
  | 'promote-common'
  | 'remove';

export type MatchMembershipReason =
  | 'common-player-setup'
  | 'mid-match-common-player'
  | 'forced-bowler-replacement'
  | 'sole-remaining-batter'
  | 'injury'
  | 'unable-to-continue'
  | 'unavailable'
  | 'manual';

export type BowlerReplacementReason =
  | 'common-player-switch'
  | 'sole-remaining-batter'
  | 'injury'
  | 'unable-to-continue'
  | 'manual';

/**
 * Append-only match-time membership/eligibility/classification event.
 * Ordered strictly by `effectiveAfterDeliveryCount` ascending, then
 * array append index ascending. `recordedAt` is never used for ordering.
 */
export interface MatchMembershipEvent {
  id: string;
  playerId: string;
  /** Target side ID (sideA.id or sideB.id). Required for side-scoped actions; optional/omitted for match-level 'promote-common'. */
  sideId?: string;
  action: MatchMembershipAction;
  /**
   * Number of bowled delivery events (including wides and no-balls,
   * excluding non-delivery match events) completed BEFORE this event
   * takes effect.
   * - 0 = effective before the 1st bowled delivery of the match.
   * - k = effective after k bowled deliveries (before delivery k + 1).
   */
  effectiveAfterDeliveryCount: number;
  reason?: MatchMembershipReason;
  /** Optional specific forced-replacement cause preserved when reason is 'forced-bowler-replacement'. */
  bowlerReplacementReason?: BowlerReplacementReason;
  /** Audit timestamp only; never used for ordering or replay. */
  recordedAt: number;
}

export interface DismissalRuleSet {
  bowled: boolean;
  /** Applies to both 'caught' and 'caught-and-bowled'. */
  caught: boolean;
  lbw: boolean;
  'run-out': boolean;
  stumped: boolean;
  'hit-wicket': boolean;
  'obstructing-field': boolean;
  'timed-out': boolean;
}

export interface MatchConfig {
  mode: MatchMode;
  oversPerInnings: number;
  ballsPerOver: number;
  playersPerSide: number;
  lastManBatting: boolean; // casual cricket rule: 1 batter can finish innings alone
  widePenalty: number; // standard = 1
  noBallPenalty: number; // default for new matches = 0 (existing matches retain stored value)
  reballWides: boolean; // standard = true
  reballNoBalls: boolean; // standard = true
  freeHitOnNoBall: boolean; // standard = true
  maxOversPerBowler?: number; // optional limit
  // Optional Phase 4C/4D Match Rules fields (resolved via getEffectiveMatchConfig)
  allowByes?: boolean; // default = true
  allowLegByes?: boolean; // default = true
  allowOverthrows?: boolean; // default = true
  allowPenaltyRuns?: boolean; // default = true
  allowRetiredHurt?: boolean; // default = true
  allowRetiredHurtReturn?: boolean; // default = true
  allowRetiredOut?: boolean; // default = true
  allowDeclarations?: boolean; // default = true
  allowAbandonment?: boolean; // default = true
  maxWicketsOverride?: number; // optional 1..playersPerSide override
  allowedDismissals?: Partial<DismissalRuleSet>; // missing keys default true
  rulesLockedAt?: number; // informational timestamp; effective lock = isMatchRulesLocked()
}

export interface MatchSide {
  id: string; // team ID or generated casual side ID
  name: string;
  shortCode: string;
  accentColor: string;
  playerIds: string[];
}

export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye';
export type NoBallExtraType = 'bye' | 'leg-bye';
export type PenaltyRecipient = 'batting' | 'fielding';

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
  /**
   * Runs scored directly off the bat (0..20).
   * For wide/bye/leg-bye this must be 0.
   * For no-ball, batRuns > 0 and bye/leg-bye extras are mutually exclusive classifications.
   */
  batRuns: number;
  /** Additional runs taken via running or overthrows as extras (e.g., wide + 1 run = extraType 'wide', extraRuns 1). For bye/leg-bye, put total bye/leg-bye runs here. */
  extraType?: ExtraType;
  extraRuns: number;
  /** Whether the ball is a wicket / retirement event. */
  wicket?: WicketInfo;
  /** Optional explicit flag for manual strike swap event (zero-ball state adjustment) or note. */
  note?: string;
  /** Optional explicit marker indicating the scorer pressed Swap before this delivery. */
  swapStrikeBefore?: boolean;
  /** Derived free-hit delivery indicator (computed on replay; never persisted). */
  isFreeHit?: boolean;
  /** Optional explicit marker indicating the scorer manually selected the bowler for this delivery. */
  manualBowler?: boolean;
  /** Optional incoming batter chosen via Batter sheet after a vacancy. */
  manualIncomingBatterId?: string;
  /** End occupied by manualIncomingBatterId. */
  manualIncomingBatterEnd?: 'striker' | 'non-striker';
  /** Optional extra classification on a no-ball (requires batRuns === 0). */
  noBallExtraType?: NoBallExtraType;
  /** Optional bye/leg-bye runs on a no-ball (0..20; mutually exclusive with batRuns > 0 and extraRuns > 0). */
  noBallExtraRuns?: number;
  /** Optional overthrow runs attached to this delivery (0..20; never a separate delivery). */
  overthrowRuns?: number;
  /** True when the overthrow reached/crossed the boundary (e.g. 4-run boundary allowance). */
  overthrowIsBoundary?: boolean;
  /** For boundary overthrows only: whether batters had already crossed at the instant of the throw. */
  crossedBeforeThrow?: boolean;
  /** Optional delivery-attached penalty runs (0..20; MCC Laws 41/42). */
  penaltyRuns?: number;
  /** Recipient of penaltyRuns: required when penaltyRuns > 0. */
  penaltyAwardedTo?: PenaltyRecipient;
  /** Optional explicit batting-side attribution written on new deliveries (CP-1). */
  battingSideId?: string;
  /** Optional explicit bowling-side attribution written on new deliveries (CP-1). */
  bowlingSideId?: string;
  /** Optional structured reason when manualBowler replaces an unfinished-over bowler. */
  bowlerReplacementReason?: BowlerReplacementReason;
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
  /** Optional frozen maximum-wickets limit captured at innings start (CP-1). */
  maxWicketsAtStart?: number;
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
  /** Optional explicit Common Player mode; absent or 'none' preserves strict legacy behavior (CP-1). */
  commonPlayerMode?: CommonPlayerMode;
  /** Initial pre-match Common Player IDs only (effective from delivery count 0); never append mid-match promotions here. */
  commonPlayerIds?: string[];
  /** Append-only match-time membership, availability, and mid-match promotion history. */
  membershipHistory?: MatchMembershipEvent[];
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
  /** Computed-only end reason (never persisted in IndexedDB). */
  endedReason?: 'wicket' | 'retired-hurt' | 'retired-out' | 'timed-out' | 'innings-end';
  /** Player who retired hurt when endedReason === 'retired-hurt'. */
  retiredHurtPlayerId?: string;
  /** True when a retired-hurt batter returned during this stand. */
  resumed?: boolean;
  /** True when the partnership did not end with a counted dismissal. */
  isUnbroken?: boolean;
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
  dismissals?: number;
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
  equivalentOvers?: number;
  hasMixedOversFormat?: boolean;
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

export interface PlayerTeamStats extends PlayerCareerStats {
  /** Represented side ID (`MatchSide.id`), including generated side IDs for casual matches. */
  sideId: string;
  /** Latest known side name from valid contributing match records (informational). */
  sideName?: string;
  /** Latest known side short code from valid contributing match records (informational). */
  sideShortCode?: string;
}

export interface ExcludedCareerMatch {
  matchId: string;
  title: string;
  date: string;
  /** Innings numbers containing blocking validation errors (e.g., [1], [2], or [1, 2]). */
  inningsNumbers: (1 | 2)[];
  /** Human-readable reason(s) explaining why the match was excluded. */
  reasons: string[];
  /** Distinct blocking validation issue codes detected across the match. */
  issueCodes: string[];
  /** Total count of blocking validation error entries detected. */
  errorCount: number;
}

export interface CareerStatsWithDiagnosticsResult {
  /** Authoritative unified per-player career totals (invalid matches excluded). */
  stats: Map<string, PlayerCareerStats>;
  /** Authoritative per-player, per-represented-side (`MatchSide.id`) stats (invalid matches excluded). */
  teamStats: Map<string, Map<string, PlayerTeamStats>>;
  /** Diagnostics for matches excluded from career aggregation due to blocking validation errors. */
  excludedMatches: ExcludedCareerMatch[];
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
