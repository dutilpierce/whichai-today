// Tactical League tests. Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/arena/league.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { Side } from "../../lib/arena/types.ts";
import {
  ACTIONS,
  IllegalActionError,
  RULES_V1,
  RULES_V2_CANDIDATE,
  initialState,
  isTerminal,
  legalActions,
  outcome,
  perspective,
  resolveTurn,
} from "../../lib/arena/league/rules.ts";
import type { Action, Distance, LeagueState, MatchRecord, RulesConfig } from "../../lib/arena/league/rules.ts";
import { balanceReport, matchHash, playMatch, playMirroredPair, roundRobin, strategyParticipant } from "../../lib/arena/league/sim.ts";
import { STRATEGIES, STRATEGY_IDS } from "../../lib/arena/league/strategies.ts";
import { createRng } from "../../lib/arena/prng.ts";
import { GAP, ROUND_TICKS, leagueReplay, matchToReplayEvents, positionOf, replayHash } from "../../lib/arena/league/replay.ts";
import {
  LEAGUE_RULES_TEXT_V1,
  buildPrompt,
  classifyError,
  createLiveAdapter,
  liveGate,
  parseActionStrict,
  scriptedAdapter,
} from "../../lib/arena/league/adapters.ts";
import type { Decision, ProviderAdapter } from "../../lib/arena/league/adapters.ts";
import { budgetCapsFromEnv, createBudgetGuard, memoryLedger, worstCaseUsd } from "../../lib/arena/league/budget.ts";
import { BudgetRefusedError, decideWithPolicy, matchIdempotencyKey, memoryCheckpoints, runMatch } from "../../lib/arena/league/match.ts";
import type { CheckpointStore } from "../../lib/arena/league/match.ts";
import { MIN_PAIR_GAMES, computeStandings } from "../../lib/arena/league/stats.ts";

// ---------- helpers ----------

function stateWith(
  overrides: { distance?: Distance; round?: number; a?: Partial<{ hp: number; energy: number }>; b?: Partial<{ hp: number; energy: number }> },
  config: RulesConfig = RULES_V1,
): LeagueState {
  const state = initialState(config);
  return {
    ...state,
    distance: overrides.distance ?? state.distance,
    round: overrides.round ?? state.round,
    fighters: { a: { ...state.fighters.a, ...overrides.a }, b: { ...state.fighters.b, ...overrides.b } },
  };
}

const last = (state: LeagueState) => state.history[state.history.length - 1];

/** An adapter that answers from a fixed script of decisions, then repeats the last one. */
function fakeAdapter(id: string, script: (Partial<Decision> | ((view: unknown) => Partial<Decision>))[], provider = "fake"): ProviderAdapter & { calls: number } {
  const adapter = {
    id,
    provider,
    modelId: id,
    calls: 0,
    async decide(view: unknown) {
      const entry = script[Math.min(adapter.calls, script.length - 1)];
      adapter.calls++;
      const partial = typeof entry === "function" ? entry(view) : entry;
      return { raw: "", latencyMs: 1, ...partial } as Decision;
    },
  };
  return adapter;
}

/** The match-runner test seats (heuristic vs random), with a call counter. */
function countingSeats() {
  let count = 0;
  const wrap = (strategyId: string, rngSeed: string) => {
    const inner = scriptedAdapter(strategyId, rngSeed);
    const adapter: ProviderAdapter = {
      ...inner,
      decide: (view, rulesText) => {
        count++;
        return inner.decide(view, rulesText);
      },
    };
    return { adapter, participantId: `scripted:${strategyId}`, kind: "scripted" as const };
  };
  return { seats: { a: wrap("heuristic", "ra"), b: wrap("random", "rb") }, calls: () => count };
}

const scriptedSeat = (strategyId: string, rngSeed: string) => ({
  adapter: scriptedAdapter(strategyId, rngSeed),
  participantId: `scripted:${strategyId}`,
  kind: "scripted" as const,
});

// ---------- rules ----------

describe("rules v1", () => {
  it("starts at mid with 100 HP and 50 energy", () => {
    const s = initialState();
    assert.equal(s.distance, 1);
    assert.deepEqual(s.fighters, { a: { hp: 100, energy: 50 }, b: { hp: 100, energy: 50 } });
    assert.equal(s.round, 1);
    assert.equal(outcome(s), "unresolved");
  });

  it("simultaneous KO is a draw", () => {
    const s = resolveTurn(stateWith({ distance: 0, a: { hp: 10 }, b: { hp: 18 } }), "STRIKE", "STRIKE");
    assert.equal(isTerminal(s), true);
    assert.deepEqual([s.fighters.a.hp, s.fighters.b.hp], [0, 0]);
    assert.equal(outcome(s), "draw");
    assert.equal(s.endReason, "double_ko");
    assert.equal(last(s).damageTaken.a, 10, "damage taken is the HP actually lost");
  });

  it("single KO wins", () => {
    const s = resolveTurn(stateWith({ distance: 0, b: { hp: 18 } }), "STRIKE", "FOCUS");
    assert.equal(outcome(s), "a");
    assert.equal(s.endReason, "ko");
  });

  it("clamps movement to the three bands and applies it once", () => {
    assert.equal(resolveTurn(stateWith({ distance: 2 }), "RETREAT", "RETREAT").distance, 2);
    assert.equal(resolveTurn(stateWith({ distance: 0 }), "APPROACH", "APPROACH").distance, 0);
    assert.equal(resolveTurn(stateWith({ distance: 1 }), "APPROACH", "APPROACH").distance, 0);
    assert.equal(resolveTurn(stateWith({ distance: 1 }), "APPROACH", "RETREAT").distance, 1);
    assert.equal(resolveTurn(stateWith({ distance: 2 }), "APPROACH", "FOCUS").distance, 1);
    assert.equal(resolveTurn(stateWith({ distance: 0 }), "RETREAT", "RETREAT").distance, 2);
  });

  it("caps energy at 100 and regenerates 10 after a non-terminal round", () => {
    const s = resolveTurn(stateWith({ a: { energy: 95 }, b: { energy: 30 } }), "FOCUS", "FOCUS");
    assert.equal(s.fighters.a.energy, 100, "95 + 15 capped at 100, regen stays capped");
    assert.equal(s.fighters.b.energy, 55, "30 + 15 + 10");
    const plain = resolveTurn(stateWith({}), "GUARD", "APPROACH");
    assert.equal(plain.fighters.a.energy, 55, "50 - 5 + 10");
    assert.equal(plain.fighters.b.energy, 60, "50 - 0 + 10");
    assert.equal(plain.round, 2);
  });

  it("does not regenerate after the terminal round", () => {
    const s = resolveTurn(stateWith({ distance: 0, b: { hp: 5 } }), "STRIKE", "FOCUS");
    assert.equal(s.fighters.a.energy, 40);
    assert.equal(s.fighters.b.energy, 65);
  });

  it("legal actions are purely energy-based and illegal actions are rejected", () => {
    assert.deepEqual(legalActions(stateWith({ a: { energy: 0 } }), "a"), ["APPROACH", "RETREAT", "FOCUS"]);
    assert.deepEqual(legalActions(stateWith({ a: { energy: 10 } }), "a"), ["APPROACH", "RETREAT", "STRIKE", "GUARD", "FOCUS"]);
    assert.deepEqual(legalActions(stateWith({ a: { energy: 25 } }), "a"), [...ACTIONS]);
    // Distance never affects legality.
    assert.ok(legalActions(stateWith({ distance: 2 }), "a").includes("STRIKE"));
    assert.throws(() => resolveTurn(stateWith({ a: { energy: 20 } }), "HEAVY", "FOCUS"), IllegalActionError);
    assert.throws(() => resolveTurn(stateWith({}), "DANCE" as Action, "FOCUS"), IllegalActionError);
  });

  it("guard reduces damage by 60% and floors the result", () => {
    const strike = resolveTurn(stateWith({ distance: 0 }), "STRIKE", "GUARD");
    assert.equal(last(strike).damageTaken.b, 7); // floor(18 * 0.4)
    assert.equal(last(strike).attack.a, "guarded");
    const heavy = resolveTurn(stateWith({ distance: 0 }), "HEAVY", "GUARD");
    assert.equal(last(heavy).damageTaken.b, 12); // floor(32 * 0.4)
    const cast = resolveTurn(stateWith({ distance: 2 }), "CAST", "GUARD");
    assert.equal(last(cast).damageTaken.b, 8); // floor(21 * 0.4)
  });

  it("counter halves a close STRIKE and deals 16 back", () => {
    const s = resolveTurn(stateWith({ distance: 0 }), "STRIKE", "COUNTER");
    const t = last(s);
    assert.equal(t.attack.a, "countered");
    assert.equal(t.damageTaken.b, 9);
    assert.equal(t.damageTaken.a, 16);
    assert.equal(t.counterDealt.b, 16);
    assert.deepEqual([s.fighters.a.hp, s.fighters.b.hp], [84, 91]);
  });

  it("counter applies against HEAVY", () => {
    const t = last(resolveTurn(stateWith({ distance: 0 }), "HEAVY", "COUNTER"));
    assert.equal(t.attack.a, "countered");
    assert.equal(t.damageTaken.b, 16); // floor(32 / 2)
    assert.equal(t.damageTaken.a, 16);
  });

  it("counter does nothing against CAST, and never chains", () => {
    const t = last(resolveTurn(stateWith({ distance: 1 }), "CAST", "COUNTER"));
    assert.equal(t.attack.a, "hit");
    assert.equal(t.damageTaken.b, 21);
    assert.equal(t.damageTaken.a, 0);
    const both = last(resolveTurn(stateWith({ distance: 0 }), "COUNTER", "COUNTER"));
    assert.deepEqual(both.damageTaken, { a: 0, b: 0 });
  });

  it("counter only triggers on a valid close attack (approach into a counter)", () => {
    // a approaches from mid to close and strikes in the same round: the strike is valid at the new distance.
    const t = last(resolveTurn(stateWith({ distance: 1 }), "STRIKE", "COUNTER"));
    assert.equal(t.attack.a, "missed", "still at mid: no valid strike, no counter");
    assert.deepEqual(t.damageTaken, { a: 0, b: 0 });
  });

  it("unused guard and counter still cost energy", () => {
    const s = resolveTurn(stateWith({}), "COUNTER", "GUARD");
    assert.equal(s.fighters.a.energy, 45, "50 - 15 + 10");
    assert.equal(s.fighters.b.energy, 55, "50 - 5 + 10");
  });

  it("missed attacks cost energy", () => {
    const s = resolveTurn(stateWith({ distance: 1 }), "STRIKE", "FOCUS");
    assert.equal(last(s).attack.a, "missed");
    assert.equal(s.fighters.b.hp, 100);
    assert.equal(s.fighters.a.energy, 50);
    const cast = resolveTurn(stateWith({ distance: 1 }), "CAST", "APPROACH");
    assert.equal(last(cast).attack.a, "missed", "movement resolves first: the target closed to close range");
    assert.equal(cast.fighters.a.energy, 40);
  });

  it("damage is simultaneous from the same state", () => {
    const t = last(resolveTurn(stateWith({ distance: 0 }), "HEAVY", "STRIKE"));
    assert.deepEqual(t.damageTaken, { a: 18, b: 32 });
  });

  it("round cap: higher HP wins, equal HP draws", () => {
    const win = resolveTurn(stateWith({ round: 16, a: { hp: 40 }, b: { hp: 39 } }), "FOCUS", "FOCUS");
    assert.equal(outcome(win), "a");
    assert.equal(win.endReason, "round_cap");
    assert.equal(win.round, 16);
    const draw = resolveTurn(stateWith({ round: 16, a: { hp: 40 }, b: { hp: 40 } }), "FOCUS", "FOCUS");
    assert.equal(outcome(draw), "draw");
    assert.throws(() => resolveTurn(draw, "FOCUS", "FOCUS"));
  });

  it("is pure: the input state is never mutated", () => {
    const s = stateWith({ distance: 0 });
    const copy = structuredClone(s);
    resolveTurn(s, "HEAVY", "COUNTER");
    assert.deepEqual(s, copy);
  });

  it("perspective is seat-neutral", () => {
    const s = resolveTurn(stateWith({ distance: 0, a: { hp: 70 } }), "STRIKE", "GUARD");
    const va = perspective(s, "a");
    const vb = perspective(s, "b");
    assert.equal(va.you.hp, vb.opponent.hp);
    assert.equal(va.history[0].you, "STRIKE");
    assert.equal(vb.history[0].opponent, "STRIKE");
    assert.ok(!JSON.stringify(va).includes('"a"') && !JSON.stringify(vb).includes('"b"'), "the view never names a seat");
  });

  it("v2 candidate only changes the double-KO tiebreak", () => {
    const s = resolveTurn(stateWith({ distance: 0, a: { hp: 10 }, b: { hp: 30 } }, RULES_V2_CANDIDATE), "HEAVY", "STRIKE");
    assert.equal(s.endReason, "double_ko");
    assert.equal(outcome(s), "b", "b would have stayed higher (-2) than a (-8) before the clamp");
    const v1 = resolveTurn(stateWith({ distance: 0, a: { hp: 10 }, b: { hp: 30 } }), "HEAVY", "STRIKE");
    assert.equal(outcome(v1), "draw");
    assert.equal(RULES_V1.costs.CAST, RULES_V2_CANDIDATE.costs.CAST);
  });
});

// ---------- simulation ----------

describe("simulation", () => {
  it("every strategy only ever returns legal actions", () => {
    for (const x of STRATEGY_IDS) {
      for (const y of STRATEGY_IDS) {
        const record = playMatch(strategyParticipant(x, `legal:${x}`), strategyParticipant(y, `legal:${y}`), { seed: "legal" });
        assert.equal(record.status, "completed", `${x} vs ${y}`);
      }
    }
  });

  it("seat symmetry: mirrored pairs produce mirrored results", () => {
    for (const [x, y] of [
      ["random", "random"],
      ["aggressive", "range-control"],
      ["heuristic", "lookahead"],
      ["guarded", "random"],
    ]) {
      const [g1, g2] = playMirroredPair(strategyParticipant(x, `m:${x}:1`), strategyParticipant(y, `m:${y}:2`), { seed: "mirror" });
      assert.equal(g1.turns.length, g2.turns.length);
      g1.turns.forEach((t, i) => {
        const u = g2.turns[i];
        assert.deepEqual([t.actions.a, t.actions.b], [u.actions.b, u.actions.a]);
        assert.deepEqual([t.hpAfter.a, t.hpAfter.b], [u.hpAfter.b, u.hpAfter.a]);
        assert.equal(t.distanceAfter, u.distanceAfter);
      });
      const flip = (o: string) => (o === "a" ? "b" : o === "b" ? "a" : o);
      assert.equal(g2.outcome, flip(g1.outcome), `${x} vs ${y}`);
    }
  });

  it("identical deterministic strategies in mirrored seats draw by symmetry", () => {
    const [g1] = playMirroredPair(strategyParticipant("lookahead", "same"), strategyParticipant("lookahead", "same"), { seed: "s" });
    assert.equal(g1.outcome, "draw");
  });

  it("is deterministic: same seed, same match hash", () => {
    const run = () => playMatch(strategyParticipant("random", "r1"), strategyParticipant("heuristic", "r2"), { seed: "det" });
    assert.equal(matchHash(run()), matchHash(run()));
    const other = playMatch(strategyParticipant("random", "r1x"), strategyParticipant("heuristic", "r2"), { seed: "det" });
    assert.notEqual(matchHash(run()), matchHash(other));
  });

  it("balance report counts every game and stays deterministic", () => {
    const games = roundRobin({ pairsPerMatchup: 2, seed: "t", strategies: ["random", "aggressive"] });
    const report = balanceReport(games, { seed: "t", pairsPerMatchup: 2, rulesVersion: RULES_V1.version });
    assert.equal(report.totalGames, 12);
    for (const m of report.matchups) assert.equal(m.xWins + m.yWins + m.draws, m.games);
    const again = balanceReport(roundRobin({ pairsPerMatchup: 2, seed: "t", strategies: ["random", "aggressive"] }), {
      seed: "t",
      pairsPerMatchup: 2,
      rulesVersion: RULES_V1.version,
    });
    assert.deepEqual(report, again);
  });

  it("a strategy is a pure function of (view, rng)", () => {
    const view = perspective(stateWith({ distance: 0 }), "a");
    for (const id of STRATEGY_IDS) {
      assert.equal(STRATEGIES[id].decide(view, createRng("x")), STRATEGIES[id].decide(view, createRng("x")));
    }
  });
});

// ---------- replay ----------

function checkReplayInvariants(record: MatchRecord) {
  const events = matchToReplayEvents(record);
  for (let i = 1; i < events.length; i++) {
    const p = events[i - 1];
    const q = events[i];
    assert.ok(p.tick < q.tick || (p.tick === q.tick && p.sequence < q.sequence), "sorted by (tick, sequence)");
  }
  assert.equal(new Set(events.map((e) => e.sequence)).size, events.length, "sequence is unique");
  const results = events.filter((e) => e.kind === "result");
  assert.equal(results.length, 1, "exactly one result event");
  assert.equal(events[events.length - 1].kind, "result", "result is last");
  assert.equal(results[0].kind === "result" && results[0].outcome, record.outcome);

  const hp: Record<Side, number> = { a: record.config.startHp, b: record.config.startHp };
  for (const event of events) {
    if (event.kind !== "damage") continue;
    hp[event.target] -= event.amount;
    assert.equal(event.hp, hp[event.target], "damage event HP follows the amounts");
  }
  assert.deepEqual(hp, { a: record.final.fighters.a.hp, b: record.final.fighters.b.hp }, "replay HP ends at the engine HP");

  // Every round's damage events carry exactly the engine's HP after that round.
  record.turns.forEach((turn, index) => {
    const start = 60 + index * ROUND_TICKS;
    const inRound = events.filter((e) => e.kind === "damage" && e.tick >= start && e.tick < start + ROUND_TICKS);
    for (const e of inRound) if (e.kind === "damage") assert.equal(e.hp, turn.hpAfter[e.target]);
    for (const side of ["a", "b"] as const) {
      const taken = inRound.filter((e) => e.kind === "damage" && e.target === side).reduce((sum, e) => sum + (e.kind === "damage" ? e.amount : 0), 0);
      assert.equal(taken, turn.damageTaken[side]);
    }
    for (const e of events.filter((ev) => ev.kind === "attack" && ev.tick >= start && ev.tick < start + ROUND_TICKS)) {
      if (e.kind === "attack" && e.result !== "dodged") assert.equal(e.damage, turn.damageTaken[e.target], "attack damage = HP lost by target");
    }
  });
  const moves = events.filter((e) => e.kind === "move");
  for (const m of moves) if (m.kind === "move") assert.ok([1.4, 3.0, 4.6].some((gap) => Math.abs(Math.abs(m.to) - gap / 2) < 1e-9));
  return events;
}

describe("replay", () => {
  it("satisfies the invariants across many matches", () => {
    let checked = 0;
    for (const x of STRATEGY_IDS) {
      for (const y of STRATEGY_IDS) {
        for (const record of playMirroredPair(strategyParticipant(x, `rp:${x}`), strategyParticipant(y, `rp:${y}`), { seed: "replay" })) {
          checkReplayInvariants(record);
          checked++;
        }
      }
    }
    assert.equal(checked, STRATEGY_IDS.length * STRATEGY_IDS.length * 2);
  });

  it("covers guard, counter, miss and KO cases", () => {
    let state = initialState();
    const script: [Action, Action][] = [
      ["APPROACH", "FOCUS"], // to close
      ["STRIKE", "COUNTER"],
      ["HEAVY", "GUARD"],
      ["RETREAT", "STRIKE"], // strike misses at mid
      ["CAST", "CAST"],
    ];
    for (const [a, b] of script) state = resolveTurn(state, a, b);
    while (!state.terminal) state = resolveTurn(state, legalActions(state, "a").includes("CAST") ? "CAST" : "FOCUS", "FOCUS");
    const record = {
      ...playMatch(strategyParticipant("random", "x"), strategyParticipant("random", "y"), { seed: "shape" }),
      turns: state.history,
      final: { round: state.round, distance: state.distance, fighters: state.fighters },
      outcome: outcome(state),
      endReason: state.endReason,
    };
    const events = checkReplayInvariants(record);
    assert.ok(events.some((e) => e.kind === "defend" && e.style === "counter"));
    assert.ok(events.some((e) => e.kind === "defend" && e.style === "guard"));
    assert.ok(events.some((e) => e.kind === "attack" && e.result === "countered"));
    assert.ok(events.some((e) => e.kind === "attack" && e.result === "dodged" && e.damage === 0));
    assert.ok(events.some((e) => e.kind === "caption" && e.text === "Round 1"));
    assert.equal(positionOf("a", 0), -GAP[0] / 2);
    assert.equal(positionOf("b", 2), 2.3);
  });

  it("has a stable hash and about 1.6 s per round", () => {
    const record = playMatch(strategyParticipant("aggressive", "h1"), strategyParticipant("guarded", "h2"), { seed: "hash" });
    const replay = leagueReplay(record);
    assert.equal(replay.hash, replayHash(matchToReplayEvents(record)));
    assert.equal(ROUND_TICKS, 96);
    assert.ok(replay.durationTicks >= record.turns.length * ROUND_TICKS);
  });
});

// ---------- adapters, prompt and failure policy ----------

describe("prompt contract and parsing", () => {
  it("builds the exact fixed prompt", () => {
    const view = perspective(initialState(), "a");
    const prompt = buildPrompt(view, LEAGUE_RULES_TEXT_V1);
    assert.ok(prompt.startsWith("You are choosing one move in a fictional turn-based tabletop strategy game. Your goal is to finish with the highest remaining health or reach the win condition. Rules: "));
    assert.ok(prompt.includes(`Rules: ${LEAGUE_RULES_TEXT_V1}. State: {`));
    assert.ok(prompt.includes(`Legal actions: ${JSON.stringify(view.legalActions)}. Opponent's current choice is unknown. `));
    assert.ok(prompt.endsWith('Return only the JSON object {"action":"ACTION"} matching the schema.'));
    assert.equal(buildPrompt(perspective(initialState(), "b"), LEAGUE_RULES_TEXT_V1), prompt, "both seats see the same prompt at the start");
  });

  it("parses strictly", () => {
    const legal: Action[] = ["APPROACH", "STRIKE", "FOCUS"];
    assert.deepEqual(parseActionStrict('{"action":"STRIKE"}', legal), { ok: true, action: "STRIKE" });
    assert.deepEqual(parseActionStrict('  {"action": "FOCUS"}\n', legal), { ok: true, action: "FOCUS" });
    for (const bad of ["", "STRIKE", '{"action":"strike"}', '{"action":"STRIKE","why":"x"}', '```json\n{"action":"STRIKE"}\n```', '["STRIKE"]', '{"move":"STRIKE"}', '{"action":"HEAVY"}']) {
      assert.equal(parseActionStrict(bad, legal).ok, false, bad);
    }
  });

  it("classifies failures", () => {
    assert.equal(classifyError(Object.assign(new Error("t"), { name: "TimeoutError" })).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("x"), { name: "APIConnectionTimeoutError" })).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("x"), { status: 429 })).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("x"), { status: 503 })).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("x"), { status: 529 })).class, "infrastructure");
    assert.equal(classifyError(new TypeError("fetch failed")).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("x"), { code: "ECONNRESET" })).class, "infrastructure");
    assert.equal(classifyError(Object.assign(new Error("bad"), { status: 400 })).class, "unclassified");
    assert.equal(classifyError(new Error("weird")).class, "unclassified");
  });

  it("live adapters cannot be constructed unless the env gates are on", () => {
    const entrant = { id: "m", provider: "anthropic" as const, modelId: "some-model" };
    assert.throws(() => createLiveAdapter(entrant, { env: {}, maxOutputTokens: 1024 }), /ARENA_LEAGUE_RUNS_ENABLED/);
    assert.throws(() => createLiveAdapter(entrant, { env: { ARENA_LEAGUE_RUNS_ENABLED: "true" }, maxOutputTokens: 1024 }), /budget/);
    const gated = { ARENA_LEAGUE_RUNS_ENABLED: "true", ARENA_LEAGUE_DAILY_BUDGET: "1", ARENA_LEAGUE_TOTAL_BUDGET: "5", ARENA_LEAGUE_MATCH_BUDGET: "0.5" };
    assert.equal(liveGate(gated).enabled, true);
    assert.equal(liveGate({ ...gated, ARENA_LEAGUE_RUNS_ENABLED: "1" }).enabled, false);
    assert.equal(liveGate({ ...gated, ARENA_LEAGUE_MATCH_BUDGET: "-2" }).enabled, false);
    assert.throws(() => createLiveAdapter(entrant, { env: gated, maxOutputTokens: 1024 }), /ANTHROPIC_API_KEY is not set/);
    assert.throws(() => createLiveAdapter({ ...entrant, modelId: "" }, { env: { ...gated, ANTHROPIC_API_KEY: "x" }, maxOutputTokens: 1024 }), /pinned/);
    // Constructing with a key present does not make any call.
    const adapter = createLiveAdapter(entrant, { env: { ...gated, ANTHROPIC_API_KEY: "test-placeholder" }, maxOutputTokens: 1024 });
    assert.equal(adapter.modelId, "some-model");
  });
});

describe("failure policy", () => {
  const state = initialState();

  it("one identical retry, then model_forfeit", async () => {
    const seen: string[] = [];
    const adapter = fakeAdapter("m", [
      (view) => {
        seen.push(JSON.stringify(view));
        return { raw: "nope", error: { class: "invalid_output", message: "not JSON" } };
      },
    ]);
    const result = await decideWithPolicy(adapter, state, { round: 1, side: "a", rulesText: LEAGUE_RULES_TEXT_V1 });
    assert.equal(result.failure, "model_forfeit");
    assert.equal(adapter.calls, 2);
    assert.equal(seen[0], seen[1], "the retry is identical");
    assert.equal(result.telemetry.length, 2);
    assert.equal(result.telemetry[1].failureClass, "model_forfeit");
  });

  it("a refusal or an illegal move gets the retry; a valid retry counts", async () => {
    const adapter = fakeAdapter("m", [{ error: { class: "refusal", message: "declined" } }, { action: "FOCUS" }]);
    const result = await decideWithPolicy(adapter, state, { round: 1, side: "a", rulesText: "" });
    assert.equal(result.action, "FOCUS");
    assert.equal(result.attempts, 2);
    const illegal = fakeAdapter("m", [{ action: "HEAVY" }]);
    const poor = stateWith({ a: { energy: 0 } });
    assert.equal((await decideWithPolicy(illegal, poor, { round: 1, side: "a", rulesText: "" })).failure, "model_forfeit");
  });

  it("infrastructure and unclassified failures are not retried and not forfeits", async () => {
    const infra = fakeAdapter("m", [{ error: { class: "infrastructure", message: "429" } }]);
    const r1 = await decideWithPolicy(infra, state, { round: 1, side: "a", rulesText: "" });
    assert.equal(r1.failure, "infrastructure_invalid");
    assert.equal(infra.calls, 1);
    const odd = fakeAdapter("m", [{ error: { class: "unclassified", message: "?" } }]);
    assert.equal((await decideWithPolicy(odd, state, { round: 1, side: "a", rulesText: "" })).failure, "unclassified_invalid");
    const thrower: ProviderAdapter = { id: "t", provider: "fake", modelId: "t", decide: async () => { throw new Error("boom"); } };
    assert.equal((await decideWithPolicy(thrower, state, { round: 1, side: "a", rulesText: "" })).failure, "unclassified_invalid");
  });

  it("match statuses follow the failure class", async () => {
    const good = fakeAdapter("good", [{ action: "FOCUS" }]);
    const forfeit = await runMatch({
      id: "f1",
      seed: "s",
      seats: { a: { adapter: good, participantId: "good", kind: "model" }, b: { adapter: fakeAdapter("bad", [{ raw: "?", error: { class: "invalid_output", message: "x" } }]), participantId: "bad", kind: "model" } },
      checkpoints: memoryCheckpoints(),
      budget: createBudgetGuard({ prices: { good: { inputPerMTok: 1, outputPerMTok: 1 }, bad: { inputPerMTok: 1, outputPerMTok: 1 } }, caps: { dailyUsd: 10, totalUsd: 10, matchUsd: 10 }, ledger: memoryLedger() }),
      maxOutputTokens: 100,
    });
    assert.equal(forfeit.status, "model_forfeit");
    assert.equal(forfeit.outcome, "a");
    assert.equal(forfeit.failures[0].side, "b");
    checkReplayInvariants(forfeit);

    const infra = await runMatch({
      id: "f2",
      seed: "s",
      seats: { a: { adapter: fakeAdapter("good", [{ action: "FOCUS" }]), participantId: "good", kind: "model" }, b: { adapter: fakeAdapter("slow", [{ error: { class: "infrastructure", message: "timed out" } }]), participantId: "slow", kind: "model" } },
      checkpoints: memoryCheckpoints(),
      budget: createBudgetGuard({ prices: { good: { inputPerMTok: 1, outputPerMTok: 1 }, slow: { inputPerMTok: 1, outputPerMTok: 1 } }, caps: { dailyUsd: 10, totalUsd: 10, matchUsd: 10 }, ledger: memoryLedger() }),
      maxOutputTokens: 100,
    });
    assert.equal(infra.status, "infrastructure_invalid");
    assert.equal(infra.outcome, "unresolved");
  });
});

// ---------- match runner: commitment, checkpoints, idempotency ----------

describe("match runner", () => {
  const setup = (checkpoints: CheckpointStore, id = "m1") => ({
    id,
    seed: "runner",
    seats: { a: scriptedSeat("heuristic", "ra"), b: scriptedSeat("random", "rb") },
    checkpoints,
  });

  it("scripted adapters reproduce the offline simulation exactly", async () => {
    const record = await runMatch(setup(memoryCheckpoints()));
    const sim = playMatch(strategyParticipant("heuristic", "ra"), strategyParticipant("random", "rb"), { seed: "runner" });
    assert.deepEqual(record.turns, sim.turns);
    assert.equal(record.outcome, sim.outcome);
    assert.equal(record.telemetry.length, record.turns.length * 2);
  });

  it("is idempotent: a finished match is returned, not replayed", async () => {
    const store = memoryCheckpoints();
    const first = await runMatch(setup(store));
    const counting = countingSeats();
    const again = await runMatch({ ...setup(store), seats: counting.seats });
    assert.deepEqual(again, first);
    assert.equal(counting.calls(), 0);
    const key = matchIdempotencyKey({ league: "l", rulesVersion: RULES_V1.version, seed: "s", seats: { a: "x", b: "y" }, slot: "0-1-0-0" });
    assert.equal(key, matchIdempotencyKey({ league: "l", rulesVersion: RULES_V1.version, seed: "s", seats: { a: "x", b: "y" }, slot: "0-1-0-0" }));
    assert.notEqual(key, matchIdempotencyKey({ league: "l", rulesVersion: RULES_V1.version, seed: "s", seats: { a: "x", b: "y" }, slot: "0-1-0-1" }));
  });

  it("resumes after an interruption and resolves committed moves without asking again", async () => {
    const inner = memoryCheckpoints();
    let saves = 0;
    // Saves go: initial, then per round a commit and a resolve. Crash right after save 4 = round 2's commit.
    const crashing: CheckpointStore = {
      load: inner.load,
      save(key, checkpoint) {
        inner.save(key, checkpoint);
        saves++;
        if (saves === 4) throw new Error("simulated crash");
      },
    };
    await assert.rejects(runMatch(setup(crashing, "ref")), /simulated crash/);
    const saved = inner.load("ref")!;
    assert.equal(saved.record.status, "in_progress");
    assert.equal(saved.record.turns.length, 1);
    assert.equal(saved.pending?.round, 2, "round 2's moves were committed before resolution");

    const counting = countingSeats();
    const resumed = await runMatch({ ...setup(inner, "ref"), seats: counting.seats });
    assert.equal(resumed.status, "completed");
    assert.deepEqual(resumed.turns[0], saved.record.turns[0], "round 1 kept");
    assert.deepEqual(resumed.turns[1].actions, saved.pending!.actions, "round 2 resolved from the commitment");
    assert.equal(counting.calls(), 2 * (resumed.turns.length - 2), "no decision requested for rounds 1 and 2");
  });

  it("refuses to resume a checkpoint with different seats", async () => {
    const store = memoryCheckpoints();
    store.save("x", { version: 1, record: { ...(await runMatch(setup(memoryCheckpoints(), "x"))), status: "in_progress", turns: [] }, pending: null });
    await assert.rejects(runMatch({ ...setup(store, "x"), seats: { a: scriptedSeat("guarded", "q"), b: scriptedSeat("random", "rb") } }), /different seats/);
  });

  it("stops before asking when the budget refuses, leaving the match resumable", async () => {
    const live = fakeAdapter("live-model", [{ action: "FOCUS", usage: { inputTokens: 100, outputTokens: 10 } }]);
    const store = memoryCheckpoints();
    await assert.rejects(
      runMatch({
        id: "b1",
        seed: "s",
        seats: { a: { adapter: live, participantId: "live", kind: "model" }, b: scriptedSeat("random", "z") },
        checkpoints: store,
        budget: createBudgetGuard({ prices: {}, caps: { dailyUsd: 1, totalUsd: 1, matchUsd: 1 }, ledger: memoryLedger() }),
        maxOutputTokens: 100,
      }),
      BudgetRefusedError,
    );
    assert.equal(live.calls, 0);
    assert.equal(store.load("b1")!.record.status, "in_progress");
    await assert.rejects(
      runMatch({ id: "b2", seed: "s", seats: { a: { adapter: live, participantId: "live", kind: "model" }, b: scriptedSeat("random", "z") }, checkpoints: store }),
      /budget guard/,
    );
  });
});

// ---------- budget ----------

describe("budget guard", () => {
  const prices = { m: { inputPerMTok: 2, outputPerMTok: 10 } };
  const at = (iso: string) => () => new Date(iso);

  it("reserves the worst case including the retry", () => {
    assert.equal(worstCaseUsd(prices.m, 1_000_000, 100_000), 2 * (2 + 1));
    const guard = createBudgetGuard({ prices, caps: { dailyUsd: 100, totalUsd: 100, matchUsd: 100 }, ledger: memoryLedger() });
    const r = guard.reserve({ matchId: "x", modelId: "m", maxInputTokens: 1000, maxOutputTokens: 1000 });
    assert.ok(r.ok);
    assert.ok(r.ok && Math.abs(r.reservedUsd - 2 * (0.002 + 0.01)) < 1e-12);
  });

  it("refuses unknown prices and any cap that would be exceeded", () => {
    const ledger = memoryLedger();
    const guard = createBudgetGuard({ prices, caps: { dailyUsd: 0.05, totalUsd: 0.07, matchUsd: 0.03 }, ledger, now: at("2026-12-14T10:00:00Z") });
    const unknown = guard.reserve({ matchId: "x", modelId: "mystery", maxInputTokens: 10, maxOutputTokens: 10 });
    assert.equal(unknown.ok, false);
    assert.match(!unknown.ok ? unknown.reason : "", /No price/);
    const each = { maxInputTokens: 1000, maxOutputTokens: 1000 }; // $0.024 per reservation
    assert.ok(guard.reserve({ matchId: "x", modelId: "m", ...each }).ok);
    const perMatch = guard.reserve({ matchId: "x", modelId: "m", ...each });
    assert.equal(perMatch.ok, false);
    assert.match(!perMatch.ok ? perMatch.reason : "", /Per-match/);
    assert.ok(guard.reserve({ matchId: "y", modelId: "m", ...each }).ok);
    const daily = guard.reserve({ matchId: "z", modelId: "m", ...each });
    assert.match(!daily.ok ? daily.reason : "", /Daily/);
    // Next day: the daily cap resets, the total cap does not.
    const tomorrow = createBudgetGuard({ prices, caps: { dailyUsd: 0.05, totalUsd: 0.07, matchUsd: 0.03 }, ledger, now: at("2026-12-15T10:00:00Z") });
    const total = tomorrow.reserve({ matchId: "w", modelId: "m", ...each });
    assert.match(!total.ok ? total.reason : "", /Total/);
  });

  it("reconciles actual usage and releases unused reservations", () => {
    const ledger = memoryLedger();
    const guard = createBudgetGuard({ prices, caps: { dailyUsd: 1, totalUsd: 1, matchUsd: 1 }, ledger, now: at("2026-12-14T10:00:00Z") });
    const r = guard.reserve({ matchId: "x", modelId: "m", maxInputTokens: 10_000, maxOutputTokens: 10_000 });
    assert.ok(r.ok);
    const actual = guard.reconcile(r.ok ? r.reservationId : "", [{ inputTokens: 1000, outputTokens: 100 }]);
    assert.ok(Math.abs(actual - 0.003) < 1e-12);
    assert.ok(Math.abs(guard.spend("x").totalUsd - 0.003) < 1e-12);
    assert.throws(() => guard.reconcile(r.ok ? r.reservationId : "", null), /already reconciled/);

    const r2 = guard.reserve({ matchId: "x", modelId: "m", maxInputTokens: 10_000, maxOutputTokens: 10_000 });
    assert.ok(r2.ok);
    guard.release(r2.ok ? r2.reservationId : "");
    assert.ok(Math.abs(guard.spend().dayUsd - 0.003) < 1e-12);

    const r3 = guard.reserve({ matchId: "x", modelId: "m", maxInputTokens: 10_000, maxOutputTokens: 10_000 });
    const unknownUsage = guard.reconcile(r3.ok ? r3.reservationId : "", null);
    assert.equal(unknownUsage, r3.ok ? r3.reservedUsd : -1, "unknown usage keeps the whole reservation");
    assert.equal(ledger.read().entries.length, 3);
  });

  it("reads caps from env", () => {
    assert.equal(budgetCapsFromEnv({}).ok, false);
    const caps = budgetCapsFromEnv({ ARENA_LEAGUE_DAILY_BUDGET: "2", ARENA_LEAGUE_TOTAL_BUDGET: "20", ARENA_LEAGUE_MATCH_BUDGET: "0.25" });
    assert.deepEqual(caps, { ok: true, caps: { dailyUsd: 2, totalUsd: 20, matchUsd: 0.25 } });
  });
});

// ---------- stats ----------

describe("standings", () => {
  const seat = (id: string) => ({ participantId: id, kind: "model" as const, provider: "p", modelId: id, adapterId: id });
  const game = (a: string, b: string, result: Partial<MatchRecord>): MatchRecord => ({
    ...playMatch(strategyParticipant("random", "1"), strategyParticipant("random", "2"), { seed: "s" }),
    seats: { a: seat(a), b: seat(b) },
    failures: [],
    ...result,
  });

  it("separates forfeits and infrastructure failures and labels small samples provisional", () => {
    const records: MatchRecord[] = [
      game("x", "y", { status: "completed", outcome: "a" }),
      game("y", "x", { status: "completed", outcome: "draw" }),
      game("x", "y", { status: "model_forfeit", outcome: "a", failures: [{ side: "b", class: "model_forfeit", round: 3, attempts: 2, message: "" }] }),
      game("y", "x", { status: "infrastructure_invalid", outcome: "unresolved", failures: [{ side: "a", class: "infrastructure_invalid", round: 1, attempts: 1, message: "" }] }),
    ];
    const s = computeStandings(records);
    const x = s.participants.find((p) => p.participantId === "x")!;
    const y = s.participants.find((p) => p.participantId === "y")!;
    assert.deepEqual([x.games, x.wins, x.draws, x.losses, x.forfeitWins, x.infrastructureInvalid], [3, 2, 1, 0, 1, 1]);
    assert.deepEqual([y.games, y.wins, y.draws, y.losses, y.forfeitLosses], [3, 0, 1, 2, 1]);
    assert.equal(x.provisional, true);
    assert.equal(s.totals.rated, 3);
    assert.equal(s.totals.infrastructureInvalid, 1);
  });

  it("becomes established at 20 games with 10 mirrored pairs", () => {
    const records: MatchRecord[] = [];
    for (let i = 0; i < MIN_PAIR_GAMES / 2; i++) {
      records.push(game("x", "y", { status: "completed", outcome: "a" }), game("y", "x", { status: "completed", outcome: "a" }));
    }
    assert.equal(computeStandings(records.slice(0, -1)).pairs[0].provisional, true);
    const s = computeStandings(records);
    assert.equal(s.pairs[0].mirroredPairs, 10);
    assert.equal(s.pairs[0].provisional, false);
    assert.ok(s.participants.every((p) => !p.provisional));
    // 20 games all with x in seat a is not mirrored.
    const lopsided = Array.from({ length: 20 }, () => game("x", "y", { status: "completed", outcome: "a" }));
    assert.equal(computeStandings(lopsided).pairs[0].provisional, true);
  });
});

// ---------- source hygiene ----------

describe("source hygiene", () => {
  it("no Math.random in lib/arena/league", () => {
    const dir = fileURLToPath(new URL("../../lib/arena/league/", import.meta.url));
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    assert.ok(files.length >= 8);
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      assert.ok(!/Math\s*\.\s*random/.test(source), `${file} uses Math.random`);
    }
  });
});
