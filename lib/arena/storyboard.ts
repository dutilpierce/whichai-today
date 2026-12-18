// Deterministic choreography. Given a decided outcome and a seed, build the replay event log for a 25-35 second
// cinematic. The outcome is an input: the storyboard only chooses how the already-decided result looks.
// Health here is a fictional visual meter; the size of a cinematic margin never stands for a benchmark gap.
import { hashOf } from "./hash.ts";
import { createRng, type Rng } from "./prng.ts";
import type { BattleRecord, Move, Outcome, Replay, ReplayEvent, Side } from "./types.ts";
import { TICKS_PER_SECOND } from "./types.ts";

export const ENGINE_VERSION = "arena-engine-1";
export const STORYBOARD_VERSION = "storyboards-1";

/** Stage geometry shared with the renderer (arena units ≈ meters at figurine scale). */
export const STAGE = { home: 2.3, limit: 3.2, entrance: 6.2, melee: 1.45, ranged: 3.4 };

type Role = "W" | "L";
type Result = "hit" | "guarded" | "dodged" | "countered";
interface Exchange {
  by: Role;
  move: Move;
  result: Result;
}
interface Template {
  id: string;
  label: string;
  winnerHp: [number, number];
  opening: Exchange[];
  escalation: Exchange[];
  /** The winner's finishing special always closes the decisive beat; these come before it. */
  decisive: Exchange[];
}

const x = (by: Role, move: Move, result: Result): Exchange => ({ by, move, result });

export const TEMPLATES: Template[] = [
  {
    id: "balanced",
    label: "Balanced duel",
    winnerHp: [24, 46],
    opening: [x("L", "strike", "guarded"), x("W", "strike", "hit"), x("L", "cast", "hit")],
    escalation: [x("W", "heavy", "guarded"), x("L", "strike", "hit"), x("W", "cast", "hit"), x("L", "heavy", "dodged"), x("W", "strike", "hit")],
    decisive: [x("L", "cast", "guarded")],
  },
  {
    id: "shield-reversal",
    label: "Shield reversal",
    winnerHp: [22, 42],
    opening: [x("L", "strike", "guarded"), x("L", "heavy", "guarded"), x("L", "cast", "hit")],
    escalation: [x("W", "strike", "dodged"), x("L", "heavy", "countered"), x("W", "strike", "hit"), x("L", "cast", "dodged"), x("W", "heavy", "hit")],
    decisive: [x("L", "strike", "guarded")],
  },
  {
    id: "tactical-counter",
    label: "Tactical counter",
    winnerHp: [26, 48],
    opening: [x("W", "cast", "dodged"), x("L", "cast", "hit"), x("W", "strike", "guarded")],
    escalation: [x("L", "strike", "countered"), x("W", "cast", "hit"), x("L", "heavy", "hit"), x("W", "strike", "hit"), x("L", "strike", "countered")],
    decisive: [],
  },
  {
    id: "quick-finish",
    label: "Quick finish",
    winnerHp: [50, 72],
    opening: [x("W", "cast", "hit"), x("L", "strike", "guarded"), x("W", "heavy", "hit")],
    escalation: [x("L", "strike", "hit"), x("W", "strike", "hit"), x("L", "cast", "dodged")],
    decisive: [],
  },
  {
    id: "narrow-defense",
    label: "Narrow title defense",
    winnerHp: [6, 16],
    opening: [x("L", "strike", "hit"), x("W", "strike", "hit"), x("L", "cast", "hit")],
    escalation: [x("L", "heavy", "hit"), x("W", "strike", "guarded"), x("L", "strike", "hit"), x("W", "heavy", "hit"), x("L", "cast", "hit")],
    decisive: [x("L", "special", "guarded")],
  },
];

const DRAW_TEMPLATE: Template = {
  id: "even-draw",
  label: "Dead heat",
  winnerHp: [0, 0],
  opening: [x("W", "strike", "hit"), x("L", "strike", "hit"), x("W", "cast", "guarded")],
  escalation: [x("L", "heavy", "hit"), x("W", "heavy", "hit"), x("L", "cast", "hit"), x("W", "cast", "hit")],
  decisive: [],
};

const TIMING: Record<Move, { contact: number; duration: number; weight: number }> = {
  strike: { contact: 22, duration: 56, weight: 3 },
  heavy: { contact: 36, duration: 74, weight: 5 },
  cast: { contact: 34, duration: 70, weight: 4 },
  special: { contact: 52, duration: 96, weight: 9 },
};

/** Which storyboards fit a result. Close races always get the hard-fought defense. */
export function eligibleTemplates(outcome: Outcome, closeRace: boolean) {
  if (outcome === "draw") return [DRAW_TEMPLATE];
  if (closeRace) return TEMPLATES.filter((template) => template.id === "narrow-defense");
  return TEMPLATES.filter((template) => template.id !== "narrow-defense");
}

/** Split `total` into integer parts proportional to `weights`, each at least 1, summing exactly to total. */
export function allocate(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  if (total < weights.length) throw new Error("allocate: total smaller than the number of parts");
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map((r) => Math.max(1, Math.floor(r)));
  let diff = total - parts.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((p, q) => q.rem - p.rem || p.i - q.i);
  for (let k = 0; diff > 0; k = (k + 1) % order.length, diff--) parts[order[k].i]++;
  for (let k = 0; diff < 0; k = (k + 1) % order.length) {
    const i = order[order.length - 1 - k].i;
    if (parts[i] > 1) {
      parts[i]--;
      diff++;
    }
  }
  return parts;
}

interface Plan {
  template: Template;
  exchanges: (Exchange & { beat: "opening" | "escalation" | "decisive"; final?: boolean })[];
}

function plan(template: Template, rng: Rng, draw: boolean): Plan {
  const vary = (exchange: Exchange): Exchange => {
    // Cosmetic variety: swap light moves now and then. Results (and so the health story) stay fixed.
    if (exchange.move === "strike" && rng.chance(0.3)) return { ...exchange, move: "cast" };
    if (exchange.move === "cast" && rng.chance(0.3)) return { ...exchange, move: "strike" };
    return exchange;
  };
  const exchanges: Plan["exchanges"] = [
    ...template.opening.map((item) => ({ ...vary(item), beat: "opening" as const })),
    ...template.escalation.map((item) => ({ ...vary(item), beat: "escalation" as const })),
    ...template.decisive.map((item) => ({ ...item, beat: "decisive" as const })),
  ];
  if (draw) {
    exchanges.push({ by: "W", move: "special", result: "hit", beat: "decisive", final: true });
    exchanges.push({ by: "L", move: "special", result: "hit", beat: "decisive", final: true });
  } else {
    exchanges.push({ by: "W", move: "special", result: "hit", beat: "decisive", final: true });
  }
  return { template, exchanges };
}

/** Damage instances per exchange: who takes how much, decided before any event is placed. */
function damagePlan(p: Plan, winnerHp: number, draw: boolean) {
  const instances: { exchange: number; target: Role; weight: number; counter: boolean }[] = [];
  p.exchanges.forEach((exchange, index) => {
    const defender: Role = exchange.by === "W" ? "L" : "W";
    const w = TIMING[exchange.move].weight;
    if (exchange.result === "hit") instances.push({ exchange: index, target: defender, weight: w, counter: false });
    if (exchange.result === "guarded") instances.push({ exchange: index, target: defender, weight: 1, counter: false });
    if (exchange.result === "countered") instances.push({ exchange: index, target: exchange.by, weight: 3, counter: true });
  });
  const amounts = new Map<number, number>();
  for (const role of ["W", "L"] as Role[]) {
    const mine = instances.map((item, i) => ({ ...item, i })).filter((item) => item.target === role);
    const total = role === "L" || draw ? 100 : 100 - winnerHp;
    const parts = allocate(total, mine.map((item) => item.weight));
    // The finishing blow should land with weight: at least 14 points, taken from the largest earlier parts.
    const last = parts.length - 1;
    if ((role === "L" || draw) && last > 0) {
      while (parts[last] < 14) {
        const donor = parts.slice(0, last).reduce((best, value, i) => (value > parts[best] ? i : best), 0);
        if (parts[donor] <= 2) break;
        parts[donor]--;
        parts[last]++;
      }
    }
    mine.forEach((item, k) => amounts.set(item.i, parts[k]));
  }
  return instances.map((item, i) => ({ ...item, amount: amounts.get(i)! }));
}

export interface StoryboardInput {
  battle: Pick<BattleRecord, "id" | "outcome" | "closeRace" | "seed" | "kind" | "mode">;
  names: { a: string; b: string; factionA: string; factionB: string; category: string | null };
  /** Force a template (dev tooling); must be eligible for the outcome. */
  templateId?: string;
}

export function buildReplay(input: StoryboardInput): Replay {
  const { battle, names } = input;
  if (battle.outcome === "unresolved") throw new Error("No replay for an unresolved bout.");
  const rng = createRng(`${battle.seed}|${STORYBOARD_VERSION}`);
  const draw = battle.outcome === "draw";
  const options = eligibleTemplates(battle.outcome, battle.closeRace);
  const template = input.templateId ? options.find((item) => item.id === input.templateId) : rng.pick(options);
  if (!template) throw new Error(`Template ${input.templateId} does not fit this outcome.`);
  const winner: Side = draw ? "a" : (battle.outcome as Side);
  const side = (role: Role): Side => (role === "W" ? winner : winner === "a" ? "b" : "a");
  const winnerHp = draw ? 0 : rng.int(template.winnerHp[0], template.winnerHp[1]);
  const p = plan(template, rng, draw);
  const damage = damagePlan(p, winnerHp, draw);

  const events: ReplayEvent[] = [];
  let sequence = 0;
  const push = (event: Record<string, unknown> & { kind: ReplayEvent["kind"]; tick: number }) => {
    events.push({ ...event, sequence: sequence++ } as ReplayEvent);
  };
  const hp: Record<Side, number> = { a: 100, b: 100 };
  const pos: Record<Side, number> = { a: -STAGE.home, b: STAGE.home };
  const dir = (s: Side) => (s === "a" ? 1 : -1);
  const other = (s: Side): Side => (s === "a" ? "b" : "a");
  const clamp = (v: number) => Math.max(-STAGE.limit, Math.min(STAGE.limit, v));
  const moveTo = (s: Side, to: number, tick: number, duration: number) => {
    const target = Math.round(clamp(to) * 100) / 100;
    if (Math.abs(target - pos[s]) < 0.05) return 0;
    push({ kind: "move", tick, actor: s, to: target, duration });
    pos[s] = target;
    return duration;
  };

  const title = battle.kind === "title";
  const label = names.category ? `${names.category} ${title ? "title fight" : "ranking bout"}` : "Exhibition";
  // Establishing shot and entrances.
  push({ kind: "beat", tick: 0, beat: "establish", duration: 180 });
  push({ kind: "caption", tick: 20, text: label, duration: 150 });
  push({ kind: "enter", tick: 40, actor: "a", duration: 110 });
  push({ kind: "enter", tick: 70, actor: "b", duration: 110 });
  // Introductions.
  push({ kind: "beat", tick: 180, beat: "introductions", duration: 240 });
  push({ kind: "pose", tick: 190, actor: "a", pose: "taunt", duration: 96 });
  push({ kind: "caption", tick: 190, text: `${names.a} · ${names.factionA}`, duration: 110 });
  push({ kind: "pose", tick: 306, actor: "b", pose: "taunt", duration: 96 });
  push({ kind: "caption", tick: 306, text: `${names.b} · ${names.factionB}`, duration: 110 });

  let cursor = 420;
  let beat: "opening" | "escalation" | "decisive" | null = null;
  const beatStarts: Record<string, number> = {};
  const finals: { tick: number; target: Side }[] = [];

  p.exchanges.forEach((exchange, index) => {
    if (exchange.beat !== beat) {
      beat = exchange.beat;
      beatStarts[beat] = cursor;
      push({ kind: "beat", tick: cursor, beat, duration: 0 });
      if (beat === "decisive") {
        push({ kind: "caption", tick: cursor, text: draw ? "Neither yields." : "The final exchange.", duration: 120 });
      }
      cursor += 12;
    }
    const attacker = side(exchange.by);
    const defender = other(attacker);
    const timing = TIMING[exchange.move];
    const simultaneous = draw && exchange.final && exchange.by === "L";
    if (simultaneous) cursor = finals[0].tick - timing.contact;

    if (exchange.move === "special" && !simultaneous) {
      push({ kind: "pose", tick: cursor, actor: attacker, pose: "charge", duration: 54 });
      if (draw) push({ kind: "pose", tick: cursor, actor: defender, pose: "charge", duration: 54 });
      cursor += 54;
    }
    // Close the distance for melee, open it for spells.
    if (!simultaneous) {
      if (exchange.move === "strike" || exchange.move === "heavy" || exchange.move === "special") {
        if (Math.abs(pos[defender] - pos[attacker]) > STAGE.melee + 0.2) {
          cursor += moveTo(attacker, pos[defender] - dir(attacker) * STAGE.melee, cursor, 22);
        }
      } else if (Math.abs(pos[defender] - pos[attacker]) < STAGE.ranged - 0.4) {
        cursor += moveTo(attacker, -dir(attacker) * STAGE.home - dir(attacker) * 0.4, cursor, 22);
        if (Math.abs(pos[defender] - pos[attacker]) < STAGE.ranged - 0.4) {
          cursor += moveTo(defender, dir(attacker) * STAGE.home + dir(attacker) * 0.4, cursor - 10, 20) ? 10 : 0;
        }
      }
    }
    const start = cursor;
    const contact = start + timing.contact;
    const instance = damage.find((item) => item.exchange === index);
    const dealt = instance && !instance.counter ? instance.amount : 0;
    push({
      kind: "attack",
      tick: start,
      actor: attacker,
      target: defender,
      move: exchange.move,
      contactAt: timing.contact,
      duration: timing.duration,
      result: exchange.result,
      damage: dealt,
    });
    if (exchange.result === "guarded") push({ kind: "defend", tick: contact - 14, actor: defender, style: "guard", duration: 34 });
    if (exchange.result === "countered") push({ kind: "defend", tick: contact - 12, actor: defender, style: "counter", duration: 40 });
    if (exchange.result === "dodged") {
      push({ kind: "defend", tick: contact - 10, actor: defender, style: "dodge", duration: 24 });
      moveTo(defender, pos[defender] + dir(defender) * -0.7, contact - 10, 14);
    }
    if (instance) {
      const target = instance.counter ? attacker : defender;
      const at = instance.counter ? contact + 10 : contact;
      hp[target] = Math.max(0, hp[target] - instance.amount);
      push({ kind: "damage", tick: at, target, amount: instance.amount, hp: hp[target], heavy: exchange.move === "heavy" || exchange.move === "special" || instance.counter });
      const react = exchange.result === "guarded" ? "block" : exchange.move === "heavy" || exchange.move === "special" || instance.counter ? "stagger" : "hit";
      push({ kind: "react", tick: at, actor: target, react, duration: react === "stagger" ? 40 : 24 });
      if (exchange.final) finals.push({ tick: at, target });
    }
    cursor = start + timing.duration + (exchange.final ? 0 : rng.int(12, 26));
    // Step back toward home after melee so the next exchange has room to read.
    if (!exchange.final && (exchange.move === "strike" || exchange.move === "heavy") && rng.chance(0.65)) {
      cursor += moveTo(attacker, -dir(attacker) * STAGE.home, cursor, 20);
    }
  });

  // Resolution.
  const end = Math.max(...finals.map((item) => item.tick));
  if (draw) {
    push({ kind: "pose", tick: end + 40, actor: "a", pose: "draw", duration: 400 });
    push({ kind: "pose", tick: end + 40, actor: "b", pose: "draw", duration: 400 });
  } else {
    const loser = other(winner);
    push({ kind: "pose", tick: end + 40, actor: loser, pose: "yield", duration: 400 });
    push({ kind: "pose", tick: end + 72, actor: winner, pose: "victory", duration: 368 });
  }
  const resultTick = end + 90;
  push({ kind: "beat", tick: end + 60, beat: "result", duration: 260 });
  const resultText = draw
    ? `${names.a} and ${names.b}: a draw on the published scores.`
    : title
      ? `${winner === "a" ? names.a : names.b} holds the ${names.category} title.`
      : `${winner === "a" ? names.a : names.b} wins the ranking bout.`;
  push({ kind: "caption", tick: resultTick, text: resultText, duration: 230 });
  push({ kind: "result", tick: resultTick, outcome: battle.outcome, duration: 230 });

  events.sort((p1, p2) => p1.tick - p2.tick || p1.sequence - p2.sequence);
  const durationTicks = resultTick + 230;
  return {
    battleId: battle.id,
    storyboard: template.id,
    engineVersion: ENGINE_VERSION,
    storyboardVersion: STORYBOARD_VERSION,
    durationTicks,
    events,
    hash: hashOf(events),
  };
}

export const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
