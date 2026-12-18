// A plain-text account of a replay, for screen readers, no-JavaScript visitors and devices without WebGL.
import type { Replay, Side } from "./types.ts";
import { TICKS_PER_SECOND } from "./types.ts";

const VERB = { strike: "strikes", heavy: "swings a heavy blow", cast: "casts a bolt", special: "unleashes a finishing technique" } as const;
const RESULT = { hit: "and it lands", guarded: "but it is guarded", dodged: "but it is dodged", countered: "and is countered" } as const;

export function clock(tick: number) {
  const s = Math.floor(tick / TICKS_PER_SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function describeReplay(replay: Replay, names: Record<Side, string>) {
  const lines: { tick: number; text: string }[] = [];
  for (const event of replay.events) {
    if (event.kind === "enter") lines.push({ tick: event.tick, text: `${names[event.actor]} enters the ring.` });
    if (event.kind === "attack") lines.push({ tick: event.tick, text: `${names[event.actor]} ${VERB[event.move]}, ${RESULT[event.result]}.` });
    if (event.kind === "pose" && event.pose === "yield") lines.push({ tick: event.tick, text: `${names[event.actor]} yields.` });
    if (event.kind === "result") {
      lines.push({
        tick: event.tick,
        text: event.outcome === "draw" ? "The bout ends level." : `${names[event.outcome as Side]} wins.`,
      });
    }
  }
  return lines.map((line) => ({ ...line, at: clock(line.tick) }));
}
