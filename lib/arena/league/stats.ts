// League standings: win/draw/loss per participant with forfeits and voided matches shown separately, sample sizes,
// and a "provisional" label until a pairing has enough mirrored games. No Elo in v1.

import type { Side } from "../types.ts";
import { SIDES, other } from "./rules.ts";
import type { MatchRecord } from "./rules.ts";

/** A pairing stays provisional until it has at least this many rated games... */
export const MIN_PAIR_GAMES = 20;
/** ...including at least this many mirrored seat pairs (each side has played each seat this often). */
export const MIN_MIRRORED_PAIRS = 10;

/** Games that count for standings: finished normally, or ended by a model forfeit (counted and visible). */
export const isRated = (record: MatchRecord) => record.status === "completed" || record.status === "model_forfeit";

export interface ParticipantRow {
  participantId: string;
  modelIds: string[];
  /** Rated games (completed + model forfeits). */
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** Of the losses: matches this participant forfeited (invalid output after the retry). */
  forfeitLosses: number;
  /** Of the wins: matches the opponent forfeited. */
  forfeitWins: number;
  /** Not rated: network, timeout, rate limit or provider outage. */
  infrastructureInvalid: number;
  /** Not rated: failures that could not be attributed. */
  unclassifiedInvalid: number;
  /** (wins + draws / 2) / games, or null with no rated games. */
  score: number | null;
  provisional: boolean;
}

export interface PairRow {
  participants: [string, string];
  games: number;
  /** Wins for participants[0], participants[1], and draws. */
  wins: [number, number];
  draws: number;
  /** min(games with participants[0] in seat a, games with it in seat b). */
  mirroredPairs: number;
  excluded: number;
  provisional: boolean;
}

export interface Standings {
  participants: ParticipantRow[];
  pairs: PairRow[];
  totals: { matches: number; rated: number; forfeits: number; infrastructureInvalid: number; unclassifiedInvalid: number };
}

const pairKey = (x: string, y: string) => (x < y ? `${x}\u0000${y}` : `${y}\u0000${x}`);

export function computeStandings(records: readonly MatchRecord[]): Standings {
  const rows = new Map<string, ParticipantRow & { modelSet: Set<string> }>();
  const pairs = new Map<string, PairRow & { seatA: [number, number] }>();
  const totals = { matches: 0, rated: 0, forfeits: 0, infrastructureInvalid: 0, unclassifiedInvalid: 0 };

  const row = (id: string) => {
    let entry = rows.get(id);
    if (!entry) {
      entry = {
        participantId: id,
        modelIds: [],
        modelSet: new Set(),
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        forfeitLosses: 0,
        forfeitWins: 0,
        infrastructureInvalid: 0,
        unclassifiedInvalid: 0,
        score: null,
        provisional: true,
      };
      rows.set(id, entry);
    }
    return entry;
  };

  for (const record of records) {
    if (record.status === "in_progress") continue;
    totals.matches++;
    const ids: Record<Side, string> = { a: record.seats.a.participantId, b: record.seats.b.participantId };
    const key = pairKey(ids.a, ids.b);
    const sorted = [ids.a, ids.b].sort() as [string, string];
    let pair = pairs.get(key);
    if (!pair) {
      pair = { participants: sorted, games: 0, wins: [0, 0], draws: 0, mirroredPairs: 0, excluded: 0, provisional: true, seatA: [0, 0] };
      pairs.set(key, pair);
    }
    for (const side of SIDES) row(ids[side]).modelSet.add(record.seats[side].modelId);

    if (!isRated(record)) {
      pair.excluded++;
      for (const side of SIDES) {
        if (record.status === "infrastructure_invalid") row(ids[side]).infrastructureInvalid++;
        else row(ids[side]).unclassifiedInvalid++;
      }
      if (record.status === "infrastructure_invalid") totals.infrastructureInvalid++;
      else totals.unclassifiedInvalid++;
      continue;
    }

    totals.rated++;
    if (record.status === "model_forfeit") totals.forfeits++;
    pair.games++;
    pair.seatA[sorted.indexOf(ids.a)]++;
    const forfeited = new Set(record.failures.filter((f) => f.class === "model_forfeit").map((f) => f.side));
    for (const side of SIDES) {
      const entry = row(ids[side]);
      entry.games++;
      if (record.outcome === side) {
        entry.wins++;
        if (forfeited.has(other(side))) entry.forfeitWins++;
      } else if (record.outcome === "draw") {
        entry.draws++;
      } else {
        // A loss, or a double forfeit (outcome "unresolved"), which counts as a loss for both.
        entry.losses++;
        if (forfeited.has(side)) entry.forfeitLosses++;
      }
    }
    if (record.outcome === "draw") pair.draws++;
    else if (record.outcome === "a" || record.outcome === "b") pair.wins[sorted.indexOf(ids[record.outcome])]++;
  }

  const pairRows: PairRow[] = [...pairs.values()].map(({ seatA, ...pair }) => {
    // In self-play both "participants" are the same id, so every game is trivially mirrored.
    const mirroredPairs = pair.participants[0] === pair.participants[1] ? Math.floor(pair.games / 2) : Math.min(seatA[0], seatA[1]);
    return { ...pair, mirroredPairs, provisional: pair.games < MIN_PAIR_GAMES || mirroredPairs < MIN_MIRRORED_PAIRS };
  });

  const participantRows: ParticipantRow[] = [...rows.values()].map(({ modelSet, ...entry }) => {
    const mine = pairRows.filter((p) => p.participants.includes(entry.participantId) && p.participants[0] !== p.participants[1]);
    return {
      ...entry,
      modelIds: [...modelSet].sort(),
      score: entry.games ? (entry.wins + entry.draws / 2) / entry.games : null,
      // Provisional while any of its pairings is provisional (or it has none yet).
      provisional: mine.length === 0 || mine.some((p) => p.provisional),
    };
  });
  participantRows.sort((p, q) => (q.score ?? -1) - (p.score ?? -1) || q.games - p.games || (p.participantId < q.participantId ? -1 : 1));
  pairRows.sort((p, q) => (pairKey(...p.participants) < pairKey(...q.participants) ? -1 : 1));
  return { participants: participantRows, pairs: pairRows, totals };
}

export function formatStandings(standings: Standings): string {
  const lines = ["Participant                          rated   W   D   L  forfeit L/W  infra  unclass  score  status"];
  for (const r of standings.participants) {
    lines.push(
      `${r.participantId.padEnd(36)} ${String(r.games).padStart(5)} ${String(r.wins).padStart(3)} ${String(r.draws).padStart(3)} ${String(r.losses).padStart(3)}` +
        `  ${`${r.forfeitLosses}/${r.forfeitWins}`.padStart(11)}  ${String(r.infrastructureInvalid).padStart(5)}  ${String(r.unclassifiedInvalid).padStart(7)}` +
        `  ${r.score === null ? "   -  " : `${(r.score * 100).toFixed(1)}%`.padStart(6)}  ${r.provisional ? "provisional" : "established"}`,
    );
  }
  const t = standings.totals;
  lines.push(`${t.matches} matches: ${t.rated} rated (${t.forfeits} by forfeit), ${t.infrastructureInvalid} infrastructure-invalid and ${t.unclassifiedInvalid} unclassified (not rated).`);
  return lines.join("\n");
}
