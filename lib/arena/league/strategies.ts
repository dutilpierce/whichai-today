// Scripted Tactical League strategies. Every strategy is `(view, rng) => Action`, sees only the seat-neutral
// PlayerView and draws any randomness only from the seeded Rng it is given, so a match is fully
// reproducible from its seed.

import type { Rng } from "../prng.ts";
import { resolveTurn, rulesFor, stateFromView, legalActions } from "./rules.ts";
import type { Action, LeagueState, PlayerView } from "./rules.ts";

export type StrategyFn = (view: PlayerView, rng: Rng) => Action;

export interface Strategy {
  id: string;
  label: string;
  description: string;
  decide: StrategyFn;
}

const can = (view: PlayerView, action: Action) => view.legalActions.includes(action);
const firstLegal = (view: PlayerView, ...actions: Action[]): Action => {
  for (const action of actions) if (can(view, action)) return action;
  return "FOCUS"; // costs 0, always legal
};

// ---------- simple scripted styles ----------

const random: StrategyFn = (view, rng) => rng.pick(view.legalActions);

/** Close the distance and hit hard. */
const aggressive: StrategyFn = (view, rng) => {
  if (view.distance > 0) {
    // An occasional cast on the way in; otherwise keep walking forward.
    if (view.distance === 2 && can(view, "CAST") && rng.chance(0.25)) return "CAST";
    return "APPROACH";
  }
  if (can(view, "HEAVY") && rng.chance(0.6)) return "HEAVY";
  return firstLegal(view, "STRIKE", "FOCUS");
};

/** Defend first, punish strikes with COUNTER, chip with STRIKE when the opponent is out of energy. */
const guarded: StrategyFn = (view, rng) => {
  const oppCanStrike = view.opponent.energy >= 10;
  const oppCanCast = view.opponent.energy >= 20;
  if (view.distance === 0) {
    if (!oppCanStrike) return firstLegal(view, "STRIKE", "FOCUS");
    const roll = rng.next();
    if (roll < 0.45 && can(view, "COUNTER")) return "COUNTER";
    if (roll < 0.75 && can(view, "GUARD")) return "GUARD";
    return firstLegal(view, "STRIKE", "GUARD", "FOCUS");
  }
  if (oppCanCast && rng.chance(0.5)) return firstLegal(view, "GUARD", "FOCUS");
  if (view.you.energy < 40) return "FOCUS";
  return rng.chance(0.5) ? firstLegal(view, "CAST", "FOCUS") : "APPROACH";
};

/** Kite: keep the fight at range and land CAST, which only works at mid or far. */
const rangeControl: StrategyFn = (view, rng) => {
  if (view.distance === 0) {
    if (view.opponent.energy >= 10 && can(view, "GUARD") && rng.chance(0.3)) return "GUARD";
    return "RETREAT";
  }
  if (view.distance === 1) {
    // At mid an approaching opponent turns a CAST into a miss (movement resolves first), so mix retreats in.
    if (can(view, "CAST") && rng.chance(0.55)) return "CAST";
    return rng.chance(0.7) ? "RETREAT" : "FOCUS";
  }
  if (can(view, "CAST")) return "CAST";
  return "FOCUS";
};

// ---------- search-based styles ----------

/** Static evaluation from the perspective of seat a ("you" after stateFromView). */
function evaluate(state: LeagueState, energyWeight: number): number {
  if (state.terminal) {
    const margin = state.fighters.a.hp - state.fighters.b.hp;
    if (state.outcome === "a") return 1000 + margin;
    if (state.outcome === "b") return -1000 + margin;
    return margin;
  }
  const config = rulesFor(state.rulesVersion);
  const hp = state.fighters.a.hp - state.fighters.b.hp;
  const energy = state.fighters.a.energy - state.fighters.b.energy;
  // Energy matters less as the round cap approaches.
  const remaining = (config.maxRounds - state.round + 1) / config.maxRounds;
  return hp + energyWeight * remaining * energy;
}

interface SearchOptions {
  depth: number;
  /** 0 = pure expectation over the opponent's legal moves, 1 = pure worst case (minimax). */
  pessimism: number;
  energyWeight: number;
}

function actionScores(state: LeagueState, options: SearchOptions): Map<Action, number> {
  const mine = legalActions(state, "a");
  const theirs = legalActions(state, "b");
  const scores = new Map<Action, number>();
  for (const my of mine) {
    let sum = 0;
    let worst = Infinity;
    for (const their of theirs) {
      const next = resolveTurn(state, my, their);
      const value = next.terminal || options.depth <= 1 ? evaluate(next, options.energyWeight) : searchValue(next, options.depth - 1, options);
      sum += value;
      if (value < worst) worst = value;
    }
    scores.set(my, options.pessimism * worst + (1 - options.pessimism) * (sum / theirs.length));
  }
  return scores;
}

function searchValue(state: LeagueState, depth: number, options: SearchOptions): number {
  let best = -Infinity;
  for (const score of actionScores(state, { ...options, depth }).values()) if (score > best) best = score;
  return best;
}

/**
 * Search strategies pick uniformly (seeded) among actions scoring within this many points of the best, so a
 * matchup between search strategies explores several near-equal lines instead of replaying one game.
 */
const NEAR_BEST_MARGIN = 5;

/** Pick the best-scoring action; actions within `margin` of the best are tie-broken with the seeded rng. */
function choose(scores: Map<Action, number>, rng: Rng, margin: number): Action {
  let best = -Infinity;
  for (const score of scores.values()) if (score > best) best = score;
  const near = [...scores.entries()].filter(([, score]) => score >= best - margin).map(([action]) => action);
  return rng.pick(near);
}

/** One round of expectimax against a uniformly random opponent, with an energy-aware evaluation. */
const heuristic: StrategyFn = (view, rng) => {
  const scores = actionScores(stateFromView(view), { depth: 1, pessimism: 0.25, energyWeight: 0.35 });
  return choose(scores, rng, NEAR_BEST_MARGIN);
};

/** Two rounds of search over both sides' legal moves, blending worst case and expectation. */
const lookahead: StrategyFn = (view, rng) => {
  const scores = actionScores(stateFromView(view), { depth: 2, pessimism: 0.5, energyWeight: 0.25 });
  return choose(scores, rng, NEAR_BEST_MARGIN);
};

export const STRATEGIES: Readonly<Record<string, Strategy>> = Object.freeze({
  random: { id: "random", label: "Random", description: "Uniform over legal actions (seeded).", decide: random },
  aggressive: { id: "aggressive", label: "Aggressive", description: "Closes in, then HEAVY/STRIKE.", decide: aggressive },
  guarded: { id: "guarded", label: "Guarded", description: "GUARD and COUNTER first, chips when safe.", decide: guarded },
  "range-control": {
    id: "range-control",
    label: "Range control",
    description: "Kites at mid/far with CAST and RETREAT.",
    decide: rangeControl,
  },
  heuristic: { id: "heuristic", label: "Heuristic", description: "One-round expectimax with energy value.", decide: heuristic },
  lookahead: {
    id: "lookahead",
    label: "Lookahead",
    description: "Depth-2 (two rounds) search over both sides' legal moves, half minimax, half expectimax.",
    decide: lookahead,
  },
});

export const STRATEGY_IDS = Object.keys(STRATEGIES);

export function strategy(id: string): Strategy {
  const found = STRATEGIES[id];
  if (!found) throw new Error(`Unknown strategy: ${id}`);
  return found;
}
