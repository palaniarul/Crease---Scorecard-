import type { DeliveryEvent, Match, Player, Team } from '../types/cricket';
import { db, refreshMatchSummary } from './database';

export interface SeedResult {
  playersAdded: number;
  teamsAdded: number;
  matchesAdded: number;
  deliveriesAdded: number;
}

export async function loadSampleClubData(): Promise<SeedResult> {
  const now = Date.now();
  const makePlayer = (
    id: string,
    name: string,
    shortName: string,
    role: Player['role'],
    battingStyle: Player['battingStyle'],
    bowlingStyle: Player['bowlingStyle'],
    jerseyNumber: number
  ): Player => ({
    id,
    name,
    shortName,
    role,
    battingStyle,
    bowlingStyle,
    jerseyNumber,
    createdAt: now,
    updatedAt: now,
  });

  const players: Player[] = [
    makePlayer('p_arjun', 'Arjun Mehta', 'A. Mehta', 'batter', 'right-hand', 'right-arm-off-spin', 7),
    makePlayer('p_rohan', 'Rohan Kulkarni', 'R. Kulkarni', 'wicket-keeper', 'right-hand', 'none', 18),
    makePlayer('p_dev', 'Dev Patel', 'D. Patel', 'all-rounder', 'left-hand', 'left-arm-medium', 24),
    makePlayer('p_sam', 'Samir Verma', 'S. Verma', 'batter', 'right-hand', 'right-arm-medium', 12),
    makePlayer('p_kiran', 'Kiran Nair', 'K. Nair', 'all-rounder', 'right-hand', 'right-arm-leg-spin', 45),
    makePlayer('p_vikram', 'Vikram Rao', 'V. Rao', 'bowler', 'right-hand', 'right-arm-fast', 99),
    makePlayer('p_noah', 'Noah Bennett', 'N. Bennett', 'batter', 'left-hand', 'right-arm-off-spin', 3),
    makePlayer('p_liam', 'Liam Carter', 'L. Carter', 'wicket-keeper', 'right-hand', 'none', 11),
    makePlayer('p_omar', 'Omar Farooq', 'O. Farooq', 'all-rounder', 'right-hand', 'right-arm-fast', 22),
    makePlayer('p_dan', 'Daniel Hughes', 'D. Hughes', 'batter', 'left-hand', 'left-arm-orthodox', 15),
    makePlayer('p_zain', 'Zain Malik', 'Z. Malik', 'bowler', 'right-hand', 'right-arm-leg-spin', 31),
    makePlayer('p_ethan', 'Ethan Brooks', 'E. Brooks', 'bowler', 'left-hand', 'left-arm-fast', 8),
  ];

  const teams: Team[] = [
    {
      id: 't_riverside',
      name: 'Riverside CC',
      shortCode: 'RCC',
      accentColor: '#0E6B47',
      playerIds: ['p_arjun', 'p_rohan', 'p_dev', 'p_sam', 'p_kiran', 'p_vikram'],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 't_oakwood',
      name: 'Oakwood XI',
      shortCode: 'OXI',
      accentColor: '#1D4ED8',
      playerIds: ['p_noah', 'p_liam', 'p_omar', 'p_dan', 'p_zain', 'p_ethan'],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const matchId = 'm_sample_5ov';
  const match: Match = {
    id: matchId,
    title: 'Weekend Turf Cup',
    venue: 'Greenfield Park, Pitch 2',
    date: new Date().toISOString().slice(0, 10),
    mode: 'team',
    status: 'completed',
    config: {
      mode: 'team',
      oversPerInnings: 4,
      ballsPerOver: 6,
      playersPerSide: 6,
      lastManBatting: false,
      widePenalty: 1,
      noBallPenalty: 1,
      reballWides: true,
      reballNoBalls: true,
      freeHitOnNoBall: true,
    },
    sideA: {
      id: 't_riverside',
      name: 'Riverside CC',
      shortCode: 'RCC',
      accentColor: '#0E6B47',
      playerIds: ['p_arjun', 'p_rohan', 'p_dev', 'p_sam', 'p_kiran', 'p_vikram'],
    },
    sideB: {
      id: 't_oakwood',
      name: 'Oakwood XI',
      shortCode: 'OXI',
      accentColor: '#1D4ED8',
      playerIds: ['p_noah', 'p_liam', 'p_omar', 'p_dan', 'p_zain', 'p_ethan'],
    },
    tossWinnerSideId: 't_riverside',
    tossDecision: 'bat',
    battingFirstSideId: 't_riverside',
    currentInningsNumber: 2,
    inningsMeta: {
      1: {
        inningsNumber: 1,
        battingSideId: 't_riverside',
        bowlingSideId: 't_oakwood',
        openerStrikerId: 'p_arjun',
        openerNonStrikerId: 'p_rohan',
        openingBowlerId: 'p_ethan',
        startedAt: now - 3600 * 1000,
        endedAt: now - 1800 * 1000,
      },
      2: {
        inningsNumber: 2,
        battingSideId: 't_oakwood',
        bowlingSideId: 't_riverside',
        openerStrikerId: 'p_noah',
        openerNonStrikerId: 'p_liam',
        openingBowlerId: 'p_vikram',
        startedAt: now - 1500 * 1000,
        endedAt: now - 200 * 1000,
      },
    },
    createdAt: now - 3600 * 1000,
    updatedAt: now - 200 * 1000,
  };

  let seq = 0;
  const ev = (
    inningsNumber: 1 | 2,
    strikerId: string,
    nonStrikerId: string,
    bowlerId: string,
    batRuns: number,
    opts?: Partial<DeliveryEvent>
  ): DeliveryEvent => {
    seq += 1;
    return {
      id: `d_sample_${seq}`,
      matchId,
      inningsNumber,
      sequence: seq,
      timestamp: now - (3600 - seq * 30) * 1000,
      strikerId,
      nonStrikerId,
      bowlerId,
      batRuns,
      extraRuns: 0,
      ...opts,
    };
  };

  const deliveries: DeliveryEvent[] = [
    // Innings 1: Riverside CC (4 overs)
    ev(1, 'p_arjun', 'p_rohan', 'p_ethan', 4),
    ev(1, 'p_arjun', 'p_rohan', 'p_ethan', 1),
    ev(1, 'p_rohan', 'p_arjun', 'p_ethan', 0),
    ev(1, 'p_rohan', 'p_arjun', 'p_ethan', 2),
    ev(1, 'p_rohan', 'p_arjun', 'p_ethan', 0, { extraType: 'wide', extraRuns: 0 }),
    ev(1, 'p_rohan', 'p_arjun', 'p_ethan', 1),
    ev(1, 'p_arjun', 'p_rohan', 'p_ethan', 6),
    // Over 2
    ev(1, 'p_rohan', 'p_arjun', 'p_zain', 1),
    ev(1, 'p_arjun', 'p_rohan', 'p_zain', 4),
    ev(1, 'p_arjun', 'p_rohan', 'p_zain', 0, {
      wicket: { dismissalType: 'caught', dismissedPlayerId: 'p_arjun', fielderId: 'p_omar', nextBatterId: 'p_dev' },
    }),
    ev(1, 'p_dev', 'p_rohan', 'p_zain', 2),
    ev(1, 'p_dev', 'p_rohan', 'p_zain', 1),
    ev(1, 'p_rohan', 'p_dev', 'p_zain', 0),
    // Over 3
    ev(1, 'p_dev', 'p_rohan', 'p_omar', 4),
    ev(1, 'p_dev', 'p_rohan', 'p_omar', 6),
    ev(1, 'p_dev', 'p_rohan', 'p_omar', 1),
    ev(1, 'p_rohan', 'p_dev', 'p_omar', 0, { extraType: 'leg-bye', extraRuns: 1 }),
    ev(1, 'p_dev', 'p_rohan', 'p_omar', 0),
    ev(1, 'p_dev', 'p_rohan', 'p_omar', 2),
    // Over 4
    ev(1, 'p_rohan', 'p_dev', 'p_zain', 4),
    ev(1, 'p_rohan', 'p_dev', 'p_zain', 1),
    ev(1, 'p_dev', 'p_rohan', 'p_zain', 0, {
      wicket: { dismissalType: 'bowled', dismissedPlayerId: 'p_dev', nextBatterId: 'p_sam' },
    }),
    ev(1, 'p_sam', 'p_rohan', 'p_zain', 2),
    ev(1, 'p_sam', 'p_rohan', 'p_zain', 4),
    ev(1, 'p_sam', 'p_rohan', 'p_zain', 1),

    // Innings 2: Oakwood XI chasing 49 (4 overs)
    ev(2, 'p_noah', 'p_liam', 'p_vikram', 0),
    ev(2, 'p_noah', 'p_liam', 'p_vikram', 4),
    ev(2, 'p_noah', 'p_liam', 'p_vikram', 1),
    ev(2, 'p_liam', 'p_noah', 'p_vikram', 0, {
      wicket: { dismissalType: 'lbw', dismissedPlayerId: 'p_liam', nextBatterId: 'p_omar' },
    }),
    ev(2, 'p_omar', 'p_noah', 'p_vikram', 6),
    ev(2, 'p_omar', 'p_noah', 'p_vikram', 1),
    // Over 2
    ev(2, 'p_omar', 'p_noah', 'p_kiran', 2),
    ev(2, 'p_omar', 'p_noah', 'p_kiran', 0),
    ev(2, 'p_omar', 'p_noah', 'p_kiran', 4),
    ev(2, 'p_omar', 'p_noah', 'p_kiran', 1),
    ev(2, 'p_noah', 'p_omar', 'p_kiran', 2),
    ev(2, 'p_noah', 'p_omar', 'p_kiran', 4),
    // Over 3
    ev(2, 'p_omar', 'p_noah', 'p_dev', 1),
    ev(2, 'p_noah', 'p_omar', 'p_dev', 0, {
      wicket: { dismissalType: 'caught', dismissedPlayerId: 'p_noah', fielderId: 'p_rohan', nextBatterId: 'p_dan' },
    }),
    ev(2, 'p_dan', 'p_omar', 'p_dev', 1),
    ev(2, 'p_omar', 'p_dan', 'p_dev', 6),
    ev(2, 'p_omar', 'p_dan', 'p_dev', 0, { extraType: 'no-ball', extraRuns: 0 }),
    ev(2, 'p_omar', 'p_dan', 'p_dev', 4),
    ev(2, 'p_omar', 'p_dan', 'p_dev', 2),
    // Over 4
    ev(2, 'p_dan', 'p_omar', 'p_vikram', 1),
    ev(2, 'p_omar', 'p_dan', 'p_vikram', 2),
    ev(2, 'p_omar', 'p_dan', 'p_vikram', 1),
    ev(2, 'p_dan', 'p_omar', 'p_vikram', 0),
    ev(2, 'p_dan', 'p_omar', 'p_vikram', 1),
    ev(2, 'p_omar', 'p_dan', 'p_vikram', 2),
  ];

  return await db.transaction('rw', [db.players, db.teams, db.matches, db.deliveries], async () => {
    const [existingPlayers, existingTeams, existingMatch] = await Promise.all([
      db.players.bulkGet(players.map((p) => p.id)),
      db.teams.bulkGet(teams.map((t) => t.id)),
      db.matches.get(matchId),
    ]);

    const playersToAdd = players.filter((_, idx) => !existingPlayers[idx]);
    const teamsToAdd = teams.filter((_, idx) => !existingTeams[idx]);

    if (playersToAdd.length > 0) {
      await db.players.bulkAdd(playersToAdd);
    }
    if (teamsToAdd.length > 0) {
      await db.teams.bulkAdd(teamsToAdd);
    }

    let matchesAdded = 0;
    let deliveriesAdded = 0;
    if (!existingMatch) {
      const existingDeliveries = await db.deliveries.bulkGet(deliveries.map((d) => d.id));
      const deliveriesToAdd = deliveries.filter((_, idx) => !existingDeliveries[idx]);
      await db.matches.add(match);
      matchesAdded = 1;
      if (deliveriesToAdd.length > 0) {
        await db.deliveries.bulkAdd(deliveriesToAdd);
        deliveriesAdded = deliveriesToAdd.length;
      }
      await refreshMatchSummary(matchId);
    }

    return {
      playersAdded: playersToAdd.length,
      teamsAdded: teamsToAdd.length,
      matchesAdded,
      deliveriesAdded,
    };
  });
}
