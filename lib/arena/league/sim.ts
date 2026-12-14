// Offline simulation for the Tactical League: scripted matches, mirrored seat pairs, a round-robin runner and a
// balance report. Deterministic from the seed; no network, no clock.

import { createRng } from "../prng.ts";
import type { Rng } from "../prng.ts";
import { hashOf } from "../hash.ts";
import type { Outcome, Side } from "../types.ts";
import {
  ACTIONS,
  RULES_V1,
  SIDES,
  initialState,
  isLegal,
  perspective,
  resolveTurn,
} from "./rules.ts";
import type { Action, FailureRecord, LeagueState, MatchRecord, PlayerView, RulesConfig, SeatAssignment } from "./rules.ts";
import { STRATEGIES, STRATEGY_IDS } from "./strategies.ts";

export interface Policy {
  id: string;
  decide(view: PlayerView, rng: Rng): Action;
}

/** A policy plus the seed of its private rng. The seed follows the participant, not the seat. */
export interface Participant {
  id: string;
  policy: Policy;
  rngSeed: string;
}

export interface PlayOptions {
  seed: string;
  config?: RulesConfig;
  matchId?: string;
  fixture?: boolean;
}

export function scriptedSeat(participantId: string, policyId: string): SeatAssignment {
  return { participantId, kind: "scripted", provider: "scripted", modelId: `scripted:${policyId}`, adapterId: `scripted:${policyId}` };
}

/** Build the immutable match record for a finished (or failed) state. */
export function recordFromState(
  state: LeagueState,
  base: { id: string; seed: string; config: RulesConfig; seats: Record<Side, SeatAssignment>; fixture?: boolean },
  failures: FailureRecord[] = [],
): MatchRecord {
  let status: MatchRecord["status"] = state.terminal ? "completed" : "in_progress";
  let outcome: Outcome = state.terminal && state.outcome ? state.outcome : "unresolved";
  let endReason = state.endReason;
  if (failures.length) {
    // Infrastructure beats everything (we cannot know what the model would have done), then unclassified.
    const classes = failures.map((f) => f.class);
    if (classes.includes("infrastructure_invalid")) {
      status = "infrastructure_invalid";
      outcome = "unresolved";
      endReason = "invalid";
    } else if (classes.includes("unclassified_invalid")) {
      status = "unclassified_invalid";
      outcome = "unresolved";
      endReason = "invalid";
    } else {
      status = "model_forfeit";
      endReason = "forfeit";
      // Both sides forfeiting the same round leaves no winner.
      outcome = failures.length === 1 ? (failures[0].side === "a" ? "b" : "a") : "unresolved";
    }
  }
  return {
    id: base.id,
    rulesVersion: base.config.version,
    config: base.config,
    seed: base.seed,
    seats: base.seats,
    status,
    failures,
    turns: state.history,
    final: {
      round: state.round,
      distance: state.distance,
      fighters: { a: { ...state.fighters.a }, b: { ...state.fighters.b } },
    },
    outcome,
    endReason,
    telemetry: [],
    ...(base.fixture ? { fixture: true } : {}),
  };
}

/** Play one scripted match. A policy that returns an illegal action forfeits (scripted policies never retry). */
export function playMatch(a: Participant, b: Participant, options: PlayOptions): MatchRecord {
  const config = options.config ?? RULES_V1;
  const participants: Record<Side, Participant> = { a, b };
  const rngs: Record<Side, Rng> = { a: createRng(a.rngSeed), b: createRng(b.rngSeed) };
  const seats: Record<Side, SeatAssignment> = { a: scriptedSeat(a.id, a.policy.id), b: scriptedSeat(b.id, b.policy.id) };
  const id = options.matchId ?? `sim:${hashOf({ seed: options.seed, a: a.id, b: b.id, ra: a.rngSeed, rb: b.rngSeed, v: config.version }).slice(0, 16)}`;
  let state = initialState(config);
  while (!state.terminal) {
    const chosen = {} as Record<Side, Action>;
    const failures: FailureRecord[] = [];
    for (const side of SIDES) {
      const action = participants[side].policy.decide(perspective(state, side), rngs[side]);
      if (!isLegal(state, side, action)) {
        failures.push({ side, class: "model_forfeit", round: state.round, attempts: 1, message: `illegal action ${String(action)}` });
      }
      chosen[side] = action;
    }
    if (failures.length) return recordFromState(state, { id, seed: options.seed, config, seats, fixture: options.fixture }, failures);
    state = resolveTurn(state, chosen.a, chosen.b);
  }
  return recordFromState(state, { id, seed: options.seed, config, seats, fixture: options.fixture });
}

export function strategyParticipant(strategyId: string, rngSeed: string, id = `scripted:${strategyId}`): Participant {
  const found = STRATEGIES[strategyId];
  if (!found) throw new Error(`Unknown strategy: ${strategyId}`);
  return { id, policy: { id: found.id, decide: found.decide }, rngSeed };
}

/**
 * Two games with the seats swapped. Each participant keeps its own rng seed in both games, so two copies of the
 * same deterministic policy produce exactly mirrored games.
 */
export function playMirroredPair(x: Participant, y: Participant, options: PlayOptions): [MatchRecord, MatchRecord] {
  return [
    playMatch(x, y, { ...options, matchId: options.matchId ? `${options.matchId}:1` : undefined }),
    playMatch(y, x, { ...options, matchId: options.matchId ? `${options.matchId}:2` : undefined }),
  ];
}

export interface TournamentOptions {
  strategies?: string[];
  /** Mirrored pairs per matchup (each pair is two games). */
  pairsPerMatchup: number;
  seed: string;
  config?: RulesConfig;
  includeSelfPlay?: boolean;
}

export interface MatchupGames {
  x: string;
  y: string;
  games: MatchRecord[];
}

export function roundRobin(options: TournamentOptions): MatchupGames[] {
  const ids = options.strategies ?? STRATEGY_IDS;
  const includeSelf = options.includeSelfPlay ?? true;
  const matchups: MatchupGames[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = includeSelf ? i : i + 1; j < ids.length; j++) {
      const x = ids[i];
      const y = ids[j];
      const games: MatchRecord[] = [];
      for (let p = 0; p < options.pairsPerMatchup; p++) {
        const pairSeed = `${options.seed}:${x}:${y}:${p}`;
        // Distinct participant ids even in self-play so standings can tell the two copies apart.
        const px = strategyParticipant(x, `${pairSeed}:x`, `scripted:${x}#x`);
        const py = strategyParticipant(y, `${pairSeed}:y`, `scripted:${y}#y`);
        games.push(...playMirroredPair(px, py, { seed: pairSeed, config: options.config }));
      }
      matchups.push({ x, y, games });
    }
  }
  return matchups;
}

// ---------- balance report ----------

export interface MatchupSummary {
  x: string;
  y: string;
  games: number;
  xWins: number;
  yWins: number;
  draws: number;
  forfeits: number;
  /** x's score: (wins + draws / 2) / games. */
  xScore: number;
  averageRounds: number;
  koRate: number;
  doubleKoRate: number;
  seatAWins: number;
  /** Distinct game transcripts in this matchup (deterministic strategies repeat lines; this shows how many differ). */
  distinctGames: number;
}

export interface StrategySummary {
  id: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
  actionFrequency: Record<Action, number>;
}

export interface BalanceReport {
  rulesVersion: string;
  seed: string;
  pairsPerMatchup: number;
  totalGames: number;
  drawRate: number;
  /** Draw rate over matchups between different strategies (self-play of a symmetric policy draws by construction). */
  crossDrawRate: number;
  averageRounds: number;
  seatAWinRate: number;
  matchups: MatchupSummary[];
  strategies: StrategySummary[];
  flags: string[];
}

const strategyOf = (participantId: string) => participantId.replace(/^scripted:/, "").replace(/#[xy]$/, "");

export function balanceReport(matchups: MatchupGames[], meta: { seed: string; pairsPerMatchup: number; rulesVersion: string }): BalanceReport {
  const perStrategy = new Map<string, StrategySummary>();
  const summaryFor = (id: string) => {
    let entry = perStrategy.get(id);
    if (!entry) {
      entry = { id, games: 0, wins: 0, draws: 0, losses: 0, score: 0, actionFrequency: Object.fromEntries(ACTIONS.map((a) => [a, 0])) as Record<Action, number> };
      perStrategy.set(id, entry);
    }
    return entry;
  };
  let totalGames = 0;
  let totalDraws = 0;
  let totalRounds = 0;
  let seatAWins = 0;
  let decided = 0;
  let crossGames = 0;
  let crossDraws = 0;
  const summaries: MatchupSummary[] = [];

  for (const { x, y, games } of matchups) {
    const s: MatchupSummary = {
      x,
      y,
      games: games.length,
      xWins: 0,
      yWins: 0,
      draws: 0,
      forfeits: 0,
      xScore: 0,
      averageRounds: 0,
      koRate: 0,
      doubleKoRate: 0,
      seatAWins: 0,
      distinctGames: 0,
    };
    let kos = 0;
    let doubleKos = 0;
    const transcripts = new Set<string>();
    for (const game of games) {
      totalGames++;
      totalRounds += game.turns.length;
      s.averageRounds += game.turns.length;
      if (game.status === "model_forfeit") s.forfeits++;
      if (game.endReason === "ko" || game.endReason === "double_ko") kos++;
      if (game.endReason === "double_ko") doubleKos++;
      transcripts.add(game.turns.map((t) => `${t.actions.a}/${t.actions.b}`).join(","));
      const xSide: Side = game.seats.a.participantId.endsWith("#x") ? "a" : "b";
      if (game.outcome === "draw" || game.outcome === "unresolved") {
        s.draws++;
        totalDraws++;
      } else {
        decided++;
        if (game.outcome === "a") {
          seatAWins++;
          s.seatAWins++;
        }
        if (game.outcome === xSide) s.xWins++;
        else s.yWins++;
      }
      if (x !== y) {
        crossGames++;
        if (game.outcome === "draw" || game.outcome === "unresolved") crossDraws++;
      }
      // Per-strategy tallies (self-play counts both sides).
      for (const side of SIDES) {
        const entry = summaryFor(strategyOf(game.seats[side].participantId));
        entry.games++;
        if (game.outcome === side) entry.wins++;
        else if (game.outcome === "draw" || game.outcome === "unresolved") entry.draws++;
        else entry.losses++;
        for (const turn of game.turns) entry.actionFrequency[turn.actions[side]]++;
      }
    }
    s.xScore = games.length ? (s.xWins + s.draws / 2) / games.length : 0;
    s.averageRounds = games.length ? s.averageRounds / games.length : 0;
    s.koRate = games.length ? kos / games.length : 0;
    s.doubleKoRate = games.length ? doubleKos / games.length : 0;
    s.distinctGames = transcripts.size;
    summaries.push(s);
  }

  const strategies = [...perStrategy.values()].map((entry) => ({
    ...entry,
    score: entry.games ? (entry.wins + entry.draws / 2) / entry.games : 0,
  }));
  strategies.sort((p, q) => q.score - p.score);

  const flags: string[] = [];
  const drawRate = totalGames ? totalDraws / totalGames : 0;
  const crossDrawRate = crossGames ? crossDraws / crossGames : 0;
  if (drawRate > 0.2) flags.push(`EXCESSIVE_DRAWS: overall draw rate ${(drawRate * 100).toFixed(1)}% is above 20%`);
  if (crossDrawRate > 0.2) {
    flags.push(`EXCESSIVE_CROSS_DRAWS: draw rate between different strategies ${(crossDrawRate * 100).toFixed(1)}% is above 20%`);
  }
  for (const entry of strategies) {
    const versus = summaries.filter((m) => m.x !== m.y && (m.x === entry.id || m.y === entry.id));
    const scores = versus.map((m) => (m.x === entry.id ? m.xScore : 1 - m.xScore));
    if (scores.length && scores.every((score) => score > 0.5)) {
      const minScore = Math.min(...scores);
      flags.push(
        minScore >= 0.6
          ? `DOMINANT: ${entry.id} scores >= ${(minScore * 100).toFixed(0)}% against every other strategy`
          : `UNBEATEN: ${entry.id} scores above 50% against every other strategy (weakest ${(minScore * 100).toFixed(0)}%)`,
      );
    }
    const totalActions = ACTIONS.reduce((sum, action) => sum + entry.actionFrequency[action], 0);
    for (const action of ACTIONS) {
      if (entry.score >= 0.6 && totalActions && entry.actionFrequency[action] / totalActions > 0.6) {
        flags.push(`ONE_MOVE: ${entry.id} wins while using ${action} for ${((entry.actionFrequency[action] / totalActions) * 100).toFixed(0)}% of its actions`);
      }
    }
  }
  for (const m of summaries) {
    const decidedGames = m.games - m.draws;
    if (m.x === m.y && decidedGames >= 20 && Math.abs(m.seatAWins / decidedGames - 0.5) > 0.1) {
      flags.push(`SEAT_BIAS: ${m.x} self-play seat a wins ${m.seatAWins} of ${m.games - m.draws} decided games`);
    }
  }

  return {
    rulesVersion: meta.rulesVersion,
    seed: meta.seed,
    pairsPerMatchup: meta.pairsPerMatchup,
    totalGames,
    drawRate,
    crossDrawRate,
    averageRounds: totalGames ? totalRounds / totalGames : 0,
    seatAWinRate: decided ? seatAWins / decided : 0,
    matchups: summaries,
    strategies,
    flags,
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`.padStart(6);

export function formatBalanceReport(report: BalanceReport): string {
  const lines: string[] = [];
  lines.push(`Tactical League balance report (${report.rulesVersion}, seed "${report.seed}")`);
  lines.push(
    `${report.totalGames} games, ${report.pairsPerMatchup} mirrored pairs (${report.pairsPerMatchup * 2} games) per matchup; ` +
      `draw rate ${pct(report.drawRate).trim()} (${pct(report.crossDrawRate).trim()} between different strategies), average ${report.averageRounds.toFixed(2)} rounds, seat a wins ${pct(report.seatAWinRate).trim()} of decided games`,
  );
  lines.push("");
  lines.push("Matchup (x vs y)                 games  x win  y win   draw  x score  avg rds  KO rate  2xKO  distinct");
  for (const m of report.matchups) {
    const name = `${m.x} vs ${m.y}`.padEnd(32);
    lines.push(
      `${name} ${String(m.games).padStart(5)} ${pct(m.xWins / m.games)} ${pct(m.yWins / m.games)} ${pct(m.draws / m.games)}  ${pct(m.xScore)}  ${m.averageRounds.toFixed(2).padStart(7)}  ${pct(m.koRate)} ${pct(m.doubleKoRate)} ${String(m.distinctGames).padStart(8)}`,
    );
  }
  lines.push("");
  lines.push("Strategy        games   win  draw  loss  score | action share");
  for (const s of report.strategies) {
    const total = ACTIONS.reduce((sum, action) => sum + s.actionFrequency[action], 0) || 1;
    const shares = ACTIONS.filter((action) => s.actionFrequency[action] > 0)
      .map((action) => `${action} ${((s.actionFrequency[action] / total) * 100).toFixed(0)}%`)
      .join(", ");
    lines.push(
      `${s.id.padEnd(14)} ${String(s.games).padStart(6)} ${pct(s.wins / s.games)} ${pct(s.draws / s.games)} ${pct(s.losses / s.games)} ${pct(s.score)} | ${shares}`,
    );
  }
  lines.push("");
  lines.push(report.flags.length ? `Flags:\n${report.flags.map((f) => `  - ${f}`).join("\n")}` : "Flags: none");
  return lines.join("\n");
}

/** A hash of a match's deterministic content (excludes telemetry such as latency). */
export function matchHash(record: MatchRecord): string {
  return hashOf({
    id: record.id,
    rulesVersion: record.rulesVersion,
    seed: record.seed,
    seats: record.seats,
    status: record.status,
    failures: record.failures,
    turns: record.turns,
    final: record.final,
    outcome: record.outcome,
    endReason: record.endReason,
  });
}
