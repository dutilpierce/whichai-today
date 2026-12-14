// Pure playback state: everything visible at a given tick is a function of the replay and that tick, so seeking,
// skipping and dropped frames can never change what happened. Shared by the 3D renderer, the DOM HUD and tests.
import { STAGE } from "./storyboard.ts";
import type { Beat, Outcome, Pose, Replay, ReplayEvent, Side } from "./types.ts";

type AttackEvent = Extract<ReplayEvent, { kind: "attack" }>;
type DefendEvent = Extract<ReplayEvent, { kind: "defend" }>;
type ReactEvent = Extract<ReplayEvent, { kind: "react" }>;
type PoseEvent = Extract<ReplayEvent, { kind: "pose" }>;
type MoveEvent = Extract<ReplayEvent, { kind: "move" }>;
type EnterEvent = Extract<ReplayEvent, { kind: "enter" }>;
type DamageEvent = Extract<ReplayEvent, { kind: "damage" }>;

export interface ActorState {
  /** Position along the fight line; z is the walk-in offset from the side entrance. */
  x: number;
  z: number;
  /** 0..1 while walking (enter or move), else null. */
  walking: number | null;
  hp: number;
  attack: { event: AttackEvent; local: number } | null;
  defend: { event: DefendEvent; local: number } | null;
  react: { event: ReactEvent; local: number } | null;
  pose: { pose: Pose; local: number; duration: number } | null;
  /** Ticks since this actor last took damage (for flashes), or null. */
  sinceHit: number | null;
}

export interface PlaybackState {
  tick: number;
  beat: Beat;
  beatTick: number;
  a: ActorState;
  b: ActorState;
  captions: { text: string; local: number; duration: number }[];
  result: { outcome: Outcome; local: number } | null;
  ended: boolean;
}

export const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export interface IndexedReplay {
  replay: Replay;
  byActor: Record<Side, { moves: (MoveEvent | EnterEvent)[]; attacks: AttackEvent[]; defends: DefendEvent[]; reacts: ReactEvent[]; poses: PoseEvent[]; damage: DamageEvent[] }>;
  beats: Extract<ReplayEvent, { kind: "beat" }>[];
  captions: Extract<ReplayEvent, { kind: "caption" }>[];
  result: Extract<ReplayEvent, { kind: "result" }> | null;
}

export function indexReplay(replay: Replay): IndexedReplay {
  const empty = () => ({ moves: [], attacks: [], defends: [], reacts: [], poses: [], damage: [] });
  const byActor: IndexedReplay["byActor"] = { a: empty(), b: empty() };
  const beats: IndexedReplay["beats"] = [];
  const captions: IndexedReplay["captions"] = [];
  let result: IndexedReplay["result"] = null;
  for (const event of replay.events) {
    switch (event.kind) {
      case "enter":
      case "move":
        byActor[event.actor].moves.push(event);
        break;
      case "attack":
        byActor[event.actor].attacks.push(event);
        break;
      case "defend":
        byActor[event.actor].defends.push(event);
        break;
      case "react":
        byActor[event.actor].reacts.push(event);
        break;
      case "pose":
        byActor[event.actor].poses.push(event);
        break;
      case "damage":
        byActor[event.target].damage.push(event);
        break;
      case "beat":
        beats.push(event);
        break;
      case "caption":
        captions.push(event);
        break;
      case "result":
        result = event;
        break;
    }
  }
  return { replay, byActor, beats, captions, result };
}

/** The latest event of a list that is active at `tick` (start <= tick < start + duration). */
function active<T extends { tick: number; duration: number }>(list: T[], tick: number): T | null {
  let found: T | null = null;
  for (const item of list) {
    if (item.tick > tick) break;
    if (tick < item.tick + item.duration) found = item;
  }
  return found;
}

function actorState(index: IndexedReplay, side: Side, tick: number): ActorState {
  const own = index.byActor[side];
  const home = side === "a" ? -STAGE.home : STAGE.home;
  const entrance = side === "a" ? -STAGE.entrance : STAGE.entrance;
  let x = entrance;
  let z = -1.6;
  let walking: number | null = null;
  const enter = own.moves.find((m) => m.kind === "enter");
  if (!enter || tick >= enter.tick) {
    x = home;
    z = 0;
  }
  for (const move of own.moves) {
    if (move.tick > tick) break;
    const t = Math.min(1, (tick - move.tick) / Math.max(1, move.duration));
    if (move.kind === "enter") {
      const e = ease(t);
      x = entrance + (home - entrance) * e;
      z = -1.6 * (1 - e);
      if (t < 1) walking = t;
    } else {
      const from = x;
      x = from + (move.to - from) * ease(t);
      if (t < 1) walking = t;
    }
  }
  let hp = 100;
  let sinceHit: number | null = null;
  for (const hit of own.damage) {
    if (hit.tick > tick) break;
    hp = hit.hp;
    sinceHit = tick - hit.tick;
  }
  const attack = active(own.attacks, tick);
  const defend = active(own.defends, tick);
  const react = active(own.reacts, tick);
  // Terminal poses (yield, victory, draw) hold to the end; others are timed.
  let pose: ActorState["pose"] = null;
  for (const item of own.poses) {
    if (item.tick > tick) break;
    const terminal = item.pose === "yield" || item.pose === "victory" || item.pose === "draw";
    if (terminal || tick < item.tick + item.duration) pose = { pose: item.pose, local: tick - item.tick, duration: item.duration };
  }
  return {
    x,
    z,
    walking,
    hp,
    attack: attack ? { event: attack, local: tick - attack.tick } : null,
    defend: defend ? { event: defend, local: tick - defend.tick } : null,
    react: react ? { event: react, local: tick - react.tick } : null,
    pose,
    sinceHit,
  };
}

export function stateAt(index: IndexedReplay, rawTick: number): PlaybackState {
  const tick = Math.max(0, Math.min(index.replay.durationTicks, Math.floor(rawTick)));
  let beat: Beat = "establish";
  let beatTick = 0;
  for (const item of index.beats) {
    if (item.tick > tick) break;
    beat = item.beat;
    beatTick = item.tick;
  }
  const captions = index.captions
    .filter((item) => item.tick <= tick && tick < item.tick + item.duration)
    .map((item) => ({ text: item.text, local: tick - item.tick, duration: item.duration }));
  const result = index.result && tick >= index.result.tick ? { outcome: index.result.outcome, local: tick - index.result.tick } : null;
  return {
    tick,
    beat,
    beatTick,
    a: actorState(index, "a", tick),
    b: actorState(index, "b", tick),
    captions,
    result,
    ended: tick >= index.replay.durationTicks,
  };
}

/** Ticks of moments worth marking on the scrubber (hits and the result). */
export function keyMoments(index: IndexedReplay) {
  const moments: { tick: number; label: string }[] = [];
  for (const side of ["a", "b"] as const) {
    for (const hit of index.byActor[side].damage) if (hit.heavy) moments.push({ tick: hit.tick, label: "Heavy hit" });
  }
  if (index.result) moments.push({ tick: index.result.tick, label: "Result" });
  return moments.sort((p, q) => p.tick - q.tick);
}
