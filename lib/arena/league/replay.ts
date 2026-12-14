// Convert a Tactical League match record into the shared ReplayEvent timeline for the 3D player. Everything shown
// comes from the engine's turn records: HP in damage events is exactly the engine's HP after that round.

import { hashOf } from "../hash.ts";
import { TICKS_PER_SECOND } from "../types.ts";
import type { Beat, Move, Replay, ReplayEvent, Side } from "../types.ts";
import { SIDES, isAttack, other } from "./rules.ts";
import type { AttackResult, Distance, MatchRecord } from "./rules.ts";

export const LEAGUE_STORYBOARD = "league-tactical";
export const LEAGUE_STORYBOARD_VERSION = "league-replay-v1";

/** Gap between the fighters for each distance band, in scene units. */
export const GAP: Readonly<Record<Distance, number>> = Object.freeze({ 0: 1.4, 1: 3.0, 2: 4.6 });

/** Side a stands at -gap/2, side b at +gap/2. */
export const positionOf = (side: Side, distance: Distance) => (side === "a" ? -GAP[distance] / 2 : GAP[distance] / 2);

/** Ticks per round: 1.6 s. */
export const ROUND_TICKS = Math.round(1.6 * TICKS_PER_SECOND);
export const INTRO_TICKS = TICKS_PER_SECOND;
const OUTRO_TICKS = 2 * TICKS_PER_SECOND;

// Offsets inside a round.
const AT = { caption: 0, defend: 6, move: 10, attack: 36, contact: 18, counter: 66 } as const;

const ATTACK_MOVE: Record<"STRIKE" | "HEAVY" | "CAST", Move> = { STRIKE: "strike", HEAVY: "heavy", CAST: "cast" };

const replayResult = (result: AttackResult): "hit" | "guarded" | "countered" | "dodged" =>
  result === "missed" ? "dodged" : result === "guarded" ? "guarded" : result === "countered" ? "countered" : "hit";

type Draft = ReplayEvent extends infer E ? (E extends ReplayEvent ? Omit<E, "sequence"> : never) : never;

function beatFor(index: number, total: number): Beat {
  if (index === 0) return "opening";
  if (index === total - 1) return "decisive";
  return "escalation";
}

/** Build the event list. Works for completed, forfeited and voided matches; the result event is always last. */
export function matchToReplayEvents(record: MatchRecord): ReplayEvent[] {
  if (record.status === "in_progress") throw new Error("Cannot build a replay of a match that is still in progress");
  const drafts: Draft[] = [];
  const push = (event: Draft) => drafts.push(event);
  const startDistance = record.config.startDistance;

  push({ kind: "beat", tick: 0, beat: "establish", duration: INTRO_TICKS });
  for (const side of SIDES) push({ kind: "enter", tick: 0, actor: side, duration: INTRO_TICKS / 2 });
  for (const side of SIDES) push({ kind: "move", tick: 0, actor: side, to: positionOf(side, startDistance), duration: 0 });

  const total = record.turns.length;
  record.turns.forEach((turn, index) => {
    const t0 = INTRO_TICKS + index * ROUND_TICKS;
    push({ kind: "beat", tick: t0, beat: beatFor(index, total), duration: ROUND_TICKS });
    push({ kind: "caption", tick: t0 + AT.caption, text: `Round ${turn.round}`, duration: ROUND_TICKS / 2 });

    for (const side of SIDES) {
      const action = turn.actions[side];
      if (action === "GUARD") push({ kind: "defend", tick: t0 + AT.defend, actor: side, style: "guard", duration: ROUND_TICKS - AT.defend });
      if (action === "COUNTER") push({ kind: "defend", tick: t0 + AT.defend, actor: side, style: "counter", duration: ROUND_TICKS - AT.defend });
      if (action === "FOCUS") push({ kind: "pose", tick: t0 + AT.defend, actor: side, pose: "charge", duration: 40 });
    }

    if (turn.distanceAfter !== turn.distanceBefore) {
      for (const side of SIDES) {
        push({ kind: "move", tick: t0 + AT.move, actor: side, to: positionOf(side, turn.distanceAfter), duration: 24 });
      }
    }

    for (const attacker of SIDES) {
      const action = turn.actions[attacker];
      if (!isAttack(action)) continue;
      const target = other(attacker);
      const result = turn.attack[attacker];
      const landed = result === "hit" || result === "guarded" || result === "countered";
      const lost = landed ? turn.damageTaken[target] : 0;
      push({
        kind: "attack",
        tick: t0 + AT.attack,
        actor: attacker,
        target,
        move: ATTACK_MOVE[action],
        contactAt: AT.contact,
        duration: 40,
        result: replayResult(result),
        damage: lost,
      });
      if (!landed) continue;
      const contact = t0 + AT.attack + AT.contact;
      if (lost > 0) push({ kind: "damage", tick: contact, target, amount: lost, hp: turn.hpAfter[target], heavy: action === "HEAVY" });
      const react = result === "hit" ? (action === "HEAVY" ? "stagger" : "hit") : "block";
      push({ kind: "react", tick: contact, actor: target, react, duration: 24 });
      if (result === "countered") {
        const back = turn.damageTaken[attacker];
        if (back > 0) push({ kind: "damage", tick: t0 + AT.counter, target: attacker, amount: back, hp: turn.hpAfter[attacker], heavy: false });
        push({ kind: "react", tick: t0 + AT.counter, actor: attacker, react: "stagger", duration: 24 });
      }
    }
  });

  const end = INTRO_TICKS + total * ROUND_TICKS;
  push({ kind: "beat", tick: end, beat: "result", duration: OUTRO_TICKS });
  const failure = record.failures[0];
  if (record.status === "model_forfeit") {
    const sides = record.failures.map((f) => f.side.toUpperCase()).join(" and ");
    push({ kind: "caption", tick: end, text: `Side ${sides} forfeits: no valid move`, duration: OUTRO_TICKS });
  } else if (failure) {
    push({ kind: "caption", tick: end, text: "Match void: not rated", duration: OUTRO_TICKS });
  } else if (record.endReason === "round_cap") {
    push({ kind: "caption", tick: end, text: "Time: most health remaining", duration: OUTRO_TICKS });
  } else if (record.endReason === "double_ko") {
    push({ kind: "caption", tick: end, text: "Double knockout", duration: OUTRO_TICKS });
  }
  for (const side of SIDES) {
    const pose = record.outcome === "draw" || record.outcome === "unresolved" ? "draw" : record.outcome === side ? "victory" : "yield";
    push({ kind: "pose", tick: end + 6, actor: side, pose, duration: OUTRO_TICKS - 6 });
  }
  push({ kind: "result", tick: end + 30, outcome: record.outcome, duration: OUTRO_TICKS - 30 });

  const events = drafts.map((draft, sequence) => ({ ...draft, sequence }) as ReplayEvent);
  events.sort((p, q) => p.tick - q.tick || p.sequence - q.sequence);
  return events;
}

export const replayHash = (events: readonly ReplayEvent[]) => hashOf(events);

/** The full Replay object for the shared player. */
export function leagueReplay(record: MatchRecord): Replay {
  const events = matchToReplayEvents(record);
  const last = events[events.length - 1];
  return {
    battleId: record.id,
    storyboard: LEAGUE_STORYBOARD,
    engineVersion: record.rulesVersion,
    storyboardVersion: LEAGUE_STORYBOARD_VERSION,
    durationTicks: last.tick + ("duration" in last ? last.duration : 0),
    events,
    hash: replayHash(events),
  };
}
