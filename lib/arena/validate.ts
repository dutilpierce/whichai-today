// Replay invariants. A replay that fails any check is never published or played; the page falls back to the
// text result.
import { hashOf } from "./hash.ts";
import type { Outcome, Replay, ReplayEvent, Side } from "./types.ts";

export function validateReplay(replay: Replay, expected: Outcome): string[] {
  const problems: string[] = [];
  const events = replay.events;
  const seen = new Set<number>();
  const hp: Record<Side, number> = { a: 100, b: 100 };
  let resultTick: number | null = null;
  let results = 0;

  events.forEach((event: ReplayEvent, i) => {
    if (!Number.isInteger(event.tick) || event.tick < 0) problems.push(`event ${i}: bad tick ${event.tick}`);
    if (seen.has(event.sequence)) problems.push(`event ${i}: duplicate sequence ${event.sequence}`);
    seen.add(event.sequence);
    if (i > 0) {
      const prev = events[i - 1];
      if (prev.tick > event.tick || (prev.tick === event.tick && prev.sequence > event.sequence)) problems.push(`event ${i}: out of order`);
    }
    if ("duration" in event && (!Number.isInteger(event.duration) || event.duration < 0)) problems.push(`event ${i}: bad duration`);
    if ("actor" in event && event.actor !== "a" && event.actor !== "b") problems.push(`event ${i}: bad actor`);
    if (resultTick !== null && (event.kind === "attack" || event.kind === "damage" || event.kind === "move")) {
      problems.push(`event ${i}: ${event.kind} after the result`);
    }
    if (event.kind === "attack") {
      if (event.target === event.actor) problems.push(`event ${i}: attacks itself`);
      if (event.contactAt <= 0 || event.contactAt >= event.duration) problems.push(`event ${i}: contact outside the swing`);
    }
    if (event.kind === "damage") {
      if (event.amount <= 0) problems.push(`event ${i}: non-positive damage`);
      if (hp[event.target] <= 0) problems.push(`event ${i}: damage after a knockout`);
      hp[event.target] = Math.max(0, hp[event.target] - event.amount);
      if (event.hp !== hp[event.target]) problems.push(`event ${i}: hp ${event.hp} does not match running total ${hp[event.target]}`);
    }
    if (event.kind === "result") {
      results++;
      resultTick = event.tick;
      if (event.outcome !== expected) problems.push(`result ${event.outcome} does not match the official outcome ${expected}`);
    }
    if (event.kind === "move" && Math.abs(event.to) > 3.3) problems.push(`event ${i}: moves outside the ring`);
  });

  if (results !== 1) problems.push(`expected one result event, found ${results}`);
  if (expected === "a" && !(hp.b === 0 && hp.a > 0)) problems.push(`a should win: hp a=${hp.a} b=${hp.b}`);
  if (expected === "b" && !(hp.a === 0 && hp.b > 0)) problems.push(`b should win: hp a=${hp.a} b=${hp.b}`);
  if (expected === "draw" && !(hp.a === 0 && hp.b === 0)) problems.push(`draw should end level: hp a=${hp.a} b=${hp.b}`);
  const last = events[events.length - 1];
  if (last && last.tick > replay.durationTicks) problems.push("events run past the replay's end");
  if (hashOf(events) !== replay.hash) problems.push("replay hash does not match its events");
  return problems;
}
