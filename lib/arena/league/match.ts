// Run one Tactical League match between two adapters: both decisions are requested in parallel and committed to a
// durable checkpoint before the round is resolved; invalid answers get one identical retry and then forfeit;
// infrastructure failures void the match (excluded from ratings); every attempt is recorded as telemetry; an
// interrupted match resumes from its checkpoint, and a finished match is never played twice (idempotency key).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashOf } from "../hash.ts";
import type { Side } from "../types.ts";
import { RULES_V1, SIDES, initialState, isLegal, perspective, resolveTurn, rulesFor } from "./rules.ts";
import type {
  Action,
  AttemptTelemetry,
  FailureClass,
  FailureRecord,
  LeagueState,
  MatchRecord,
  RulesConfig,
  SeatAssignment,
  TurnRecord,
} from "./rules.ts";
import { recordFromState } from "./sim.ts";
import { LEAGUE_RULES_TEXT_V1, buildPrompt, promptTokenBound } from "./adapters.ts";
import type { AdapterErrorClass, Decision, ProviderAdapter } from "./adapters.ts";
import { costUsd, priceIsKnown } from "./budget.ts";
import type { BudgetGuard, PriceTable } from "./budget.ts";

/** Attempts per decision: the first answer plus one identical retry. */
export const MAX_ATTEMPTS = 2;

// ---------- idempotency ----------

export interface MatchKeyInput {
  league: string;
  rulesVersion: string;
  seed: string;
  /** Model (or scripted) ids in seat order. */
  seats: Record<Side, string>;
  /** Which game of the schedule this is (e.g. pair index and leg). */
  slot: string;
}

/** The same scheduled game always gets the same key, so re-running a schedule never plays a match twice. */
export const matchIdempotencyKey = (input: MatchKeyInput) => `league-${hashOf(input).slice(0, 24)}`;

// ---------- checkpoints ----------

export interface Checkpoint {
  version: 1;
  record: MatchRecord;
  /** Both actions for the current round, committed before resolution. Cleared once the round is resolved. */
  pending: { round: number; actions: Record<Side, Action> } | null;
}

export interface CheckpointStore {
  load(key: string): Checkpoint | null;
  save(key: string, checkpoint: Checkpoint): void;
}

export function memoryCheckpoints(): CheckpointStore & { data: Map<string, Checkpoint> } {
  const data = new Map<string, Checkpoint>();
  return {
    data,
    load: (key) => (data.has(key) ? structuredClone(data.get(key)!) : null),
    save: (key, checkpoint) => {
      data.set(key, structuredClone(checkpoint));
    },
  };
}

/** One JSON file per match, written to a temp file and renamed into place so a crash never corrupts it. */
export function fileCheckpoints(dir: string): CheckpointStore {
  const pathFor = (key: string) => {
    if (!/^[A-Za-z0-9._:-]+$/.test(key)) throw new Error(`Unsafe checkpoint key: ${key}`);
    return join(dir, `${key.replace(/:/g, "_")}.json`);
  };
  return {
    load(key) {
      const path = pathFor(key);
      if (!existsSync(path)) return null;
      return JSON.parse(readFileSync(path, "utf8")) as Checkpoint;
    },
    save(key, checkpoint) {
      mkdirSync(dir, { recursive: true });
      const path = pathFor(key);
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(checkpoint, null, 2)}\n`);
      renameSync(tmp, path);
    },
  };
}

/** Rebuild the engine state from a record's turns, verifying every stored result against the engine. */
export function stateFromTurns(config: RulesConfig, turns: readonly TurnRecord[]): LeagueState {
  let state = initialState(config);
  for (const turn of turns) {
    state = resolveTurn(state, turn.actions.a, turn.actions.b);
    const replayed = state.history[state.history.length - 1];
    if (hashOf(replayed) !== hashOf(turn)) throw new Error(`Checkpoint turn ${turn.round} does not match the engine`);
  }
  return state;
}

// ---------- failure policy ----------

export interface SideResult {
  action: Action | null;
  failure: FailureClass | null;
  message: string;
  attempts: number;
  telemetry: AttemptTelemetry[];
  usage: { inputTokens: number; outputTokens: number }[] | null;
}

/** Map one attempt to what the policy should do next. */
export function judgeAttempt(decision: Decision, legal: readonly Action[]): "ok" | "retry" | FailureClass {
  if (decision.error) {
    const cls: AdapterErrorClass = decision.error.class;
    if (cls === "infrastructure") return "infrastructure_invalid";
    if (cls === "unclassified") return "unclassified_invalid";
    return "retry"; // invalid_output or refusal
  }
  if (!decision.action || !legal.includes(decision.action)) return "retry";
  return "ok";
}

export interface DecideOptions {
  round: number;
  side: Side;
  rulesText: string;
  prices?: PriceTable;
}

/** Ask one adapter for a move with the league's retry policy: one identical retry for invalid output, then forfeit. */
export async function decideWithPolicy(adapter: ProviderAdapter, state: LeagueState, options: DecideOptions): Promise<SideResult> {
  const view = perspective(state, options.side);
  const legal = view.legalActions;
  const telemetry: AttemptTelemetry[] = [];
  const usage: { inputTokens: number; outputTokens: number }[] = [];
  let usageKnown = true;
  let lastMessage = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let decision: Decision;
    try {
      decision = await adapter.decide(view, options.rulesText);
    } catch (error) {
      // Adapters should not throw; if one does, the cause is unknown.
      decision = { raw: "", latencyMs: 0, error: { class: "unclassified", message: error instanceof Error ? error.message : String(error) } };
    }
    const verdict = judgeAttempt(decision, legal);
    if (decision.usage) usage.push(decision.usage);
    else if (adapter.provider !== "scripted") usageKnown = false;
    const price = options.prices?.[adapter.modelId];
    telemetry.push({
      round: options.round,
      side: options.side,
      attempt,
      provider: adapter.provider,
      modelId: adapter.modelId,
      latencyMs: decision.latencyMs,
      inputTokens: decision.usage?.inputTokens ?? null,
      outputTokens: decision.usage?.outputTokens ?? null,
      action: verdict === "ok" ? decision.action! : null,
      errorClass: decision.error?.class ?? (verdict === "retry" ? "invalid_output" : null),
      failureClass: verdict === "ok" || verdict === "retry" ? (verdict === "retry" && attempt === MAX_ATTEMPTS ? "model_forfeit" : null) : verdict,
      costUsd: decision.usage && priceIsKnown(price) ? costUsd(price, decision.usage.inputTokens, decision.usage.outputTokens) : null,
    });
    const result = (action: Action | null, failure: FailureClass | null, message: string): SideResult => ({
      action,
      failure,
      message,
      attempts: attempt,
      telemetry,
      usage: usageKnown ? usage : null,
    });
    if (verdict === "ok") return result(decision.action!, null, "");
    if (verdict !== "retry") return result(null, verdict, decision.error?.message ?? verdict);
    lastMessage = decision.error?.message ?? (decision.action ? `illegal action ${decision.action}` : "no action");
  }
  return { action: null, failure: "model_forfeit", message: `invalid after ${MAX_ATTEMPTS} attempts: ${lastMessage}`, attempts: MAX_ATTEMPTS, telemetry, usage: usageKnown ? usage : null };
}

// ---------- the match ----------

export class BudgetRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetRefusedError";
  }
}

export interface SeatSetup {
  adapter: ProviderAdapter;
  participantId: string;
  kind: SeatAssignment["kind"];
}

export interface MatchSetup {
  /** Idempotency key (see matchIdempotencyKey). */
  id: string;
  seed: string;
  config?: RulesConfig;
  rulesText?: string;
  seats: Record<Side, SeatSetup>;
  checkpoints: CheckpointStore;
  /** Required for live adapters; scripted-only matches may omit it. */
  budget?: BudgetGuard;
  prices?: PriceTable;
  maxOutputTokens?: number;
  /** Called after each durable checkpoint (progress reporting). */
  onTurn?: (turn: TurnRecord) => void;
  fixture?: boolean;
}

function seatAssignments(setup: MatchSetup): Record<Side, SeatAssignment> {
  const seat = (side: Side): SeatAssignment => ({
    participantId: setup.seats[side].participantId,
    kind: setup.seats[side].kind,
    provider: setup.seats[side].adapter.provider,
    modelId: setup.seats[side].adapter.modelId,
    adapterId: setup.seats[side].adapter.id,
  });
  return { a: seat("a"), b: seat("b") };
}

export async function runMatch(setup: MatchSetup): Promise<MatchRecord> {
  const config = setup.config ?? RULES_V1;
  rulesFor(config.version);
  const rulesText = setup.rulesText ?? LEAGUE_RULES_TEXT_V1;
  const seats = seatAssignments(setup);
  const base = { id: setup.id, seed: setup.seed, config, seats, fixture: setup.fixture };
  const live = SIDES.some((side) => setup.seats[side].adapter.provider !== "scripted");
  if (live && !setup.budget) throw new Error("A match with a live adapter needs a budget guard");

  // Resume or start.
  let checkpoint = setup.checkpoints.load(setup.id);
  if (checkpoint) {
    if (checkpoint.record.status !== "in_progress") return checkpoint.record; // idempotent: already finished
    if (hashOf(checkpoint.record.seats) !== hashOf(seats) || checkpoint.record.rulesVersion !== config.version) {
      throw new Error(`Checkpoint ${setup.id} was created with different seats or rules`);
    }
  } else {
    checkpoint = { version: 1, record: recordFromState(initialState(config), base), pending: null };
    setup.checkpoints.save(setup.id, checkpoint);
  }
  let state = stateFromTurns(config, checkpoint.record.turns);
  const telemetry: AttemptTelemetry[] = [...checkpoint.record.telemetry];

  const save = (record: MatchRecord, pending: Checkpoint["pending"]) => {
    checkpoint = { version: 1, record: { ...record, telemetry: [...telemetry] }, pending };
    setup.checkpoints.save(setup.id, checkpoint);
    return checkpoint.record;
  };

  while (!state.terminal) {
    let actions: Record<Side, Action>;
    if (checkpoint.pending && checkpoint.pending.round === state.round) {
      // Committed before an interruption: resolve exactly what was committed, never ask again.
      actions = checkpoint.pending.actions;
    } else {
      // Reserve worst-case spend for both live decisions before asking either.
      const reservations: Partial<Record<Side, string>> = {};
      for (const side of SIDES) {
        const adapter = setup.seats[side].adapter;
        if (adapter.provider === "scripted" || !setup.budget) continue;
        const prompt = buildPrompt(perspective(state, side), rulesText);
        const reserved = setup.budget.reserve({
          matchId: setup.id,
          modelId: adapter.modelId,
          maxInputTokens: promptTokenBound(prompt),
          maxOutputTokens: setup.maxOutputTokens ?? 0,
          attempts: MAX_ATTEMPTS,
        });
        if (!reserved.ok) {
          for (const id of Object.values(reservations)) if (id) setup.budget.release(id);
          // The match stays in progress and resumable once budget is available.
          throw new BudgetRefusedError(reserved.reason);
        }
        reservations[side] = reserved.reservationId;
      }

      const results = await Promise.all(
        SIDES.map((side) => decideWithPolicy(setup.seats[side].adapter, state, { round: state.round, side, rulesText, prices: setup.prices })),
      );
      for (const [index, side] of SIDES.entries()) {
        telemetry.push(...results[index].telemetry);
        const reservation = reservations[side];
        if (reservation && setup.budget) setup.budget.reconcile(reservation, results[index].usage);
      }

      const failures: FailureRecord[] = [];
      for (const [index, side] of SIDES.entries()) {
        const result = results[index];
        if (result.failure) failures.push({ side, class: result.failure, round: state.round, attempts: result.attempts, message: result.message });
      }
      if (failures.length) return save(recordFromState(state, base, failures), null);

      actions = { a: results[0].action!, b: results[1].action! };
      for (const side of SIDES) {
        if (!isLegal(state, side, actions[side])) throw new Error(`Internal error: illegal committed action for ${side}`);
      }
      // Commit both choices durably before resolving the round.
      save({ ...checkpoint.record }, { round: state.round, actions });
    }

    state = resolveTurn(state, actions.a, actions.b);
    const record = save(recordFromState(state, base), null);
    setup.onTurn?.(record.turns[record.turns.length - 1]);
  }
  return checkpoint.record;
}
