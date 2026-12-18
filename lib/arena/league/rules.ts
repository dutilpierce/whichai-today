// Tactical League rules engine. Pure, integer-only and deterministic: no randomness, no clock, no I/O.
// Run directly by Node's type stripping and imported by Next.js, so: relative imports with .ts extensions,
// no enums, no namespaces, `import type` for types.

import type { Outcome, Side } from "../types.ts";

export const RULES_V1_VERSION = "league-rules-v1";
export const RULES_V2_CANDIDATE_VERSION = "league-rules-v2-candidate";

export const ACTIONS = ["APPROACH", "RETREAT", "STRIKE", "HEAVY", "CAST", "GUARD", "COUNTER", "FOCUS"] as const;
export type Action = (typeof ACTIONS)[number];

/** 0 = close, 1 = mid, 2 = far. */
export type Distance = 0 | 1 | 2;
export const DISTANCE_NAMES = ["close", "mid", "far"] as const;
export type DistanceName = (typeof DISTANCE_NAMES)[number];

export const SIDES: readonly Side[] = ["a", "b"];
export const other = (side: Side): Side => (side === "a" ? "b" : "a");

export interface RulesConfig {
  version: string;
  startHp: number;
  startEnergy: number;
  energyCap: number;
  maxRounds: number;
  startDistance: Distance;
  /** Energy each side regains at the end of a non-terminal round. */
  regen: number;
  costs: Readonly<Record<Action, number>>;
  /** Damage of each attack when it lands unmitigated. */
  damage: Readonly<{ STRIKE: number; HEAVY: number; CAST: number }>;
  /** Distances at which each attack is valid. */
  reach: Readonly<{ STRIKE: readonly Distance[]; HEAVY: readonly Distance[]; CAST: readonly Distance[] }>;
  /** GUARD reduces incoming damage by this percentage; the result is floored. */
  guardReductionPct: number;
  /** Damage COUNTER deals back to a valid close STRIKE/HEAVY. */
  counterDamage: number;
  /** Extra energy FOCUS grants (on top of the 0 cost). */
  focusGain: number;
  /**
   * How a round that drops both sides to 0 HP ends. "draw" (v1): always a draw. "overkill" (v2 candidate): the side
   * whose HP would have stayed higher before the HP >= 0 clamp wins; equal is still a draw.
   */
  doubleKo: "draw" | "overkill";
}

export const RULES_V1: RulesConfig = Object.freeze({
  version: RULES_V1_VERSION,
  startHp: 100,
  startEnergy: 50,
  energyCap: 100,
  maxRounds: 16,
  startDistance: 1,
  regen: 10,
  costs: Object.freeze({ APPROACH: 0, RETREAT: 0, STRIKE: 10, HEAVY: 25, CAST: 20, GUARD: 5, COUNTER: 15, FOCUS: 0 }),
  damage: Object.freeze({ STRIKE: 18, HEAVY: 32, CAST: 21 }),
  reach: Object.freeze({ STRIKE: [0] as const, HEAVY: [0] as const, CAST: [1, 2] as const }),
  guardReductionPct: 60,
  counterDamage: 16,
  focusGain: 15,
  doubleKo: "draw",
}) as RulesConfig;

// The v2 candidate is defined in its own module-level constant and is never used unless a caller asks for it by
// version. It is documented, with its own simulation results, in docs/arena/LEAGUE.md.
export const RULES_V2_CANDIDATE: RulesConfig = Object.freeze({
  ...RULES_V1,
  version: RULES_V2_CANDIDATE_VERSION,
  doubleKo: "overkill",
}) as RulesConfig;

const REGISTRY: Record<string, RulesConfig> = {
  [RULES_V1_VERSION]: RULES_V1,
  [RULES_V2_CANDIDATE_VERSION]: RULES_V2_CANDIDATE,
};

export function rulesFor(version: string): RulesConfig {
  const config = REGISTRY[version];
  if (!config) throw new Error(`Unknown league rules version: ${version}`);
  return config;
}

export function isAction(value: unknown): value is Action {
  return typeof value === "string" && (ACTIONS as readonly string[]).includes(value);
}

export const ATTACKS = ["STRIKE", "HEAVY", "CAST"] as const;
export type AttackAction = (typeof ATTACKS)[number];
export const isAttack = (action: Action): action is AttackAction =>
  action === "STRIKE" || action === "HEAVY" || action === "CAST";

// ---------- state ----------

export interface FighterState {
  hp: number;
  energy: number;
}

export type EndReason = "ko" | "double_ko" | "round_cap" | "forfeit" | "invalid";

/** What one side's attack did this round. */
export type AttackResult = "none" | "hit" | "guarded" | "countered" | "missed";

export interface TurnRecord {
  round: number;
  distanceBefore: Distance;
  distanceAfter: Distance;
  /** Both actions, committed simultaneously before resolution. */
  actions: Record<Side, Action>;
  /** Result of each side's own attack (none if it did not attack). */
  attack: Record<Side, AttackResult>;
  /** HP each side actually lost this round (after the HP >= 0 clamp). Each side has at most one damage source. */
  damageTaken: Record<Side, number>;
  /** HP the opponent lost to this side's COUNTER (already included in the opponent's damageTaken). */
  counterDealt: Record<Side, number>;
  hpAfter: Record<Side, number>;
  /** Energy after the round: after regen when the match continues, before regen when the round ended it. */
  energyAfter: Record<Side, number>;
}

export interface LeagueState {
  rulesVersion: string;
  /** The round about to be played (1-based). Once terminal, the last round played. */
  round: number;
  distance: Distance;
  fighters: Record<Side, FighterState>;
  history: TurnRecord[];
  terminal: boolean;
  outcome: Outcome | null;
  endReason: EndReason | null;
}

// ---------- match records ----------

export type FailureClass = "model_forfeit" | "infrastructure_invalid" | "unclassified_invalid";
export type MatchStatus = "in_progress" | "completed" | FailureClass;

export interface FailureRecord {
  side: Side;
  class: FailureClass;
  round: number;
  attempts: number;
  message: string;
}

export interface SeatAssignment {
  /** Stable identity used for standings (the pinned model id for live entrants, `scripted:<strategy>` otherwise). */
  participantId: string;
  kind: "scripted" | "model";
  provider: string;
  modelId: string;
  adapterId: string;
}

export interface AttemptTelemetry {
  round: number;
  side: Side;
  attempt: number;
  provider: string;
  modelId: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** The action parsed from this attempt, if valid. */
  action: Action | null;
  /** Adapter-level error class for this attempt, if any. */
  errorClass: string | null;
  failureClass: FailureClass | null;
  costUsd: number | null;
}

export interface MatchRecord {
  /** Idempotency key: the same key never produces two matches. */
  id: string;
  rulesVersion: string;
  config: RulesConfig;
  seed: string;
  seats: Record<Side, SeatAssignment>;
  status: MatchStatus;
  failures: FailureRecord[];
  turns: TurnRecord[];
  final: { round: number; distance: Distance; fighters: Record<Side, FighterState> };
  outcome: Outcome;
  endReason: EndReason | null;
  telemetry: AttemptTelemetry[];
  /** True for scripted demo matches. Never present a fixture as a real model game. */
  fixture?: boolean;
}

// ---------- engine ----------

export function initialState(config: RulesConfig = RULES_V1): LeagueState {
  return {
    rulesVersion: config.version,
    round: 1,
    distance: config.startDistance,
    fighters: {
      a: { hp: config.startHp, energy: config.startEnergy },
      b: { hp: config.startHp, energy: config.startEnergy },
    },
    history: [],
    terminal: false,
    outcome: null,
    endReason: null,
  };
}

/** Legal actions are purely energy-based: every action whose cost is at most the side's pre-turn energy. */
export function legalActions(state: LeagueState, side: Side): Action[] {
  if (state.terminal) return [];
  const config = rulesFor(state.rulesVersion);
  const energy = state.fighters[side].energy;
  return ACTIONS.filter((action) => config.costs[action] <= energy);
}

export function isLegal(state: LeagueState, side: Side, action: unknown): action is Action {
  return isAction(action) && legalActions(state, side).includes(action);
}

export class IllegalActionError extends Error {
  side: Side;
  action: unknown;
  constructor(side: Side, action: unknown) {
    super(`Illegal action for side ${side}: ${String(action)}`);
    this.name = "IllegalActionError";
    this.side = side;
    this.action = action;
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const moveDelta = (action: Action) => (action === "APPROACH" ? -1 : action === "RETREAT" ? 1 : 0);

function attackValid(config: RulesConfig, action: Action, distance: Distance): boolean {
  return isAttack(action) && config.reach[action].includes(distance);
}

/**
 * Resolve one simultaneous round. Pure: returns a new state and never mutates its input.
 * Throws IllegalActionError for an action the side cannot afford (the caller applies the failure policy).
 */
export function resolveTurn(state: LeagueState, actionA: Action, actionB: Action): LeagueState {
  if (state.terminal) throw new Error("resolveTurn: the match is already over");
  const config = rulesFor(state.rulesVersion);
  const actions: Record<Side, Action> = { a: actionA, b: actionB };

  // (1) legality against pre-turn energy
  for (const side of SIDES) {
    if (!isLegal(state, side, actions[side])) throw new IllegalActionError(side, actions[side]);
  }

  // (2) deduct energy (FOCUS adds its gain here; clamped in step 6)
  const energy: Record<Side, number> = { a: 0, b: 0 };
  for (const side of SIDES) {
    const action = actions[side];
    energy[side] = state.fighters[side].energy - config.costs[action] + (action === "FOCUS" ? config.focusGain : 0);
  }

  // (3) movement, applied once
  const distanceAfter = clamp(state.distance + moveDelta(actionA) + moveDelta(actionB), 0, 2) as Distance;

  // (4) + (5) eligibility at the resulting distance, mitigation and simultaneous damage from the same state
  const attack: Record<Side, AttackResult> = { a: "none", b: "none" };
  const incoming: Record<Side, number> = { a: 0, b: 0 };
  const counterDealt: Record<Side, number> = { a: 0, b: 0 };
  for (const attacker of SIDES) {
    const action = actions[attacker];
    if (!isAttack(action)) continue;
    const defender = other(attacker);
    if (!attackValid(config, action, distanceAfter)) {
      attack[attacker] = "missed";
      continue;
    }
    const base = config.damage[action];
    const defense = actions[defender];
    if (defense === "COUNTER" && (action === "STRIKE" || action === "HEAVY")) {
      attack[attacker] = "countered";
      incoming[defender] += Math.floor(base / 2);
      incoming[attacker] += config.counterDamage;
      counterDealt[defender] = config.counterDamage;
    } else if (defense === "GUARD") {
      attack[attacker] = "guarded";
      incoming[defender] += Math.floor((base * (100 - config.guardReductionPct)) / 100);
    } else {
      attack[attacker] = "hit";
      incoming[defender] += base;
    }
  }

  // (6) clamp HP and energy, terminal check
  const hpAfter: Record<Side, number> = { a: 0, b: 0 };
  const damageTaken: Record<Side, number> = { a: 0, b: 0 };
  for (const side of SIDES) {
    const before = state.fighters[side].hp;
    hpAfter[side] = Math.max(0, before - incoming[side]);
    damageTaken[side] = before - hpAfter[side];
    energy[side] = clamp(energy[side], 0, config.energyCap);
    // Counter damage reported as HP actually lost.
  }
  for (const side of SIDES) {
    if (counterDealt[side] > 0) counterDealt[side] = damageTaken[other(side)];
  }

  let terminal = false;
  let outcome: Outcome | null = null;
  let endReason: EndReason | null = null;
  if (hpAfter.a === 0 && hpAfter.b === 0) {
    terminal = true;
    endReason = "double_ko";
    outcome = "draw";
    if (config.doubleKo === "overkill") {
      const rawA = state.fighters.a.hp - incoming.a;
      const rawB = state.fighters.b.hp - incoming.b;
      if (rawA !== rawB) outcome = rawA > rawB ? "a" : "b";
    }
  } else if (hpAfter.a === 0 || hpAfter.b === 0) {
    terminal = true;
    outcome = hpAfter.a === 0 ? "b" : "a";
    endReason = "ko";
  } else if (state.round >= config.maxRounds) {
    terminal = true;
    outcome = hpAfter.a === hpAfter.b ? "draw" : hpAfter.a > hpAfter.b ? "a" : "b";
    endReason = "round_cap";
  }

  // (7) regen and advance when the match continues
  if (!terminal) {
    for (const side of SIDES) energy[side] = Math.min(config.energyCap, energy[side] + config.regen);
  }

  const record: TurnRecord = {
    round: state.round,
    distanceBefore: state.distance,
    distanceAfter,
    actions,
    attack,
    damageTaken,
    counterDealt,
    hpAfter,
    energyAfter: { ...energy },
  };

  return {
    rulesVersion: state.rulesVersion,
    round: terminal ? state.round : state.round + 1,
    distance: distanceAfter,
    fighters: {
      a: { hp: hpAfter.a, energy: energy.a },
      b: { hp: hpAfter.b, energy: energy.b },
    },
    history: [...state.history, record],
    terminal,
    outcome,
    endReason,
  };
}

export const isTerminal = (state: LeagueState) => state.terminal;

/** The result of a finished match, or "unresolved" while it is still running. */
export const outcome = (state: LeagueState): Outcome => (state.terminal && state.outcome ? state.outcome : "unresolved");

// ---------- perspective ----------

export interface ViewTurn {
  round: number;
  you: Action;
  opponent: Action;
  distanceAfter: DistanceName;
  yourAttack: AttackResult;
  opponentAttack: AttackResult;
  yourHpAfter: number;
  opponentHpAfter: number;
  yourEnergyAfter: number;
  opponentEnergyAfter: number;
}

/** The public state from one side's view. Seat-neutral: it never says which seat the player holds. */
export interface PlayerView {
  rulesVersion: string;
  round: number;
  maxRounds: number;
  distance: Distance;
  distanceName: DistanceName;
  you: FighterState;
  opponent: FighterState;
  legalActions: Action[];
  history: ViewTurn[];
}

export function perspective(state: LeagueState, side: Side): PlayerView {
  const config = rulesFor(state.rulesVersion);
  const opp = other(side);
  return {
    rulesVersion: state.rulesVersion,
    round: state.round,
    maxRounds: config.maxRounds,
    distance: state.distance,
    distanceName: DISTANCE_NAMES[state.distance],
    you: { ...state.fighters[side] },
    opponent: { ...state.fighters[opp] },
    legalActions: legalActions(state, side),
    history: state.history.map((turn) => ({
      round: turn.round,
      you: turn.actions[side],
      opponent: turn.actions[opp],
      distanceAfter: DISTANCE_NAMES[turn.distanceAfter],
      yourAttack: turn.attack[side],
      opponentAttack: turn.attack[opp],
      yourHpAfter: turn.hpAfter[side],
      opponentHpAfter: turn.hpAfter[opp],
      yourEnergyAfter: turn.energyAfter[side],
      opponentEnergyAfter: turn.energyAfter[opp],
    })),
  };
}

/** A state with "you" in seat a, for search. History is dropped (the rules never read it). */
export function stateFromView(view: PlayerView): LeagueState {
  return {
    rulesVersion: view.rulesVersion,
    round: view.round,
    distance: view.distance,
    fighters: { a: { ...view.you }, b: { ...view.opponent } },
    history: [],
    terminal: false,
    outcome: null,
    endReason: null,
  };
}
