// Pose library and procedural animation. Every joint rotation is a pure function of the actor's timeline state,
// so seeking to any tick reproduces the exact frame. Angles are in degrees (x: pitch, y: yaw, z: roll) in each
// joint's local frame; the figure faces +z and holds its weapon in the right hand (−x).
import type { ActorState } from "@/lib/arena/timeline";
import { ease } from "@/lib/arena/timeline";
import type { Joint } from "./figure";

export type Euler = [number, number, number];
export type Pose = Partial<Record<Joint, Euler>> & { crouch?: number; lunge?: number };

const READY: Required<Omit<Pose, "crouch" | "lunge">> & { crouch: number; lunge: number } = {
  hips: [0, -8, 0],
  spine: [6, 4, 0],
  chest: [4, 6, 0],
  neck: [0, 0, 0],
  head: [-4, -4, 0],
  lShoulder: [-28, 0, 22],
  lElbow: [-62, 0, 0],
  lWrist: [0, 0, 0],
  rShoulder: [-30, 10, -18],
  rElbow: [-78, 0, 0],
  rWrist: [-22, 0, 0],
  lHip: [-24, 0, 8],
  lKnee: [28, 0, 0],
  lAnkle: [-6, 0, 0],
  rHip: [14, 0, -10],
  rKnee: [22, 0, 0],
  rAnkle: [-10, 0, 0],
  crouch: -0.05,
  lunge: 0,
};

/** Named poses, as full or partial overrides of READY. */
export const POSES: Record<string, Pose> = {
  strikeWindup: { chest: [0, -32, 0], spine: [2, -10, 0], rShoulder: [-120, 0, -55], rElbow: [-70, 0, 0], rWrist: [-40, 0, 0], lShoulder: [-40, 0, 30] },
  strike: { chest: [10, 30, 0], spine: [14, 12, 0], rShoulder: [-75, -20, 25], rElbow: [-18, 0, 0], rWrist: [10, 0, 0], lShoulder: [-10, 0, 35], lHip: [-40, 0, 8], lKnee: [42, 0, 0], lunge: 0.3, crouch: -0.1 },
  heavyWindup: { spine: [-14, 0, 0], chest: [-10, -8, 0], rShoulder: [-175, 0, -12], rElbow: [-35, 0, 0], rWrist: [-30, 0, 0], lShoulder: [-165, 0, 14], lElbow: [-40, 0, 0], crouch: -0.08 },
  heavy: { spine: [34, 0, 0], chest: [16, 6, 0], head: [-18, 0, 0], rShoulder: [-55, 0, 8], rElbow: [-10, 0, 0], rWrist: [10, 0, 0], lShoulder: [-60, 0, -10], lElbow: [-20, 0, 0], lHip: [-50, 0, 8], lKnee: [60, 0, 0], rHip: [30, 0, -10], lunge: 0.42, crouch: -0.2 },
  castWindup: { chest: [-6, -34, 0], lShoulder: [25, 0, 40], lElbow: [-40, 0, 0], rShoulder: [-140, 0, -25], rElbow: [-40, 0, 0], crouch: -0.07 },
  cast: { chest: [6, 26, 0], spine: [8, 8, 0], lShoulder: [-92, 0, 4], lElbow: [-6, 0, 0], lWrist: [-20, 0, 0], rShoulder: [-60, 0, -30], lunge: 0.12 },
  charge: { spine: [-16, 0, 0], chest: [-10, 0, 0], head: [-24, 0, 0], lShoulder: [-150, 0, 48], lElbow: [-20, 0, 0], rShoulder: [-160, 0, -40], rElbow: [-20, 0, 0], lHip: [-12, 0, 14], rHip: [12, 0, -14], lKnee: [18, 0, 0], rKnee: [18, 0, 0], crouch: 0.04 },
  special: { spine: [30, 20, 0], chest: [18, 30, 0], rShoulder: [-70, -30, 35], rElbow: [-6, 0, 0], lShoulder: [-90, 0, 0], lElbow: [-4, 0, 0], lHip: [-56, 0, 8], lKnee: [64, 0, 0], rHip: [34, 0, -10], lunge: 0.55, crouch: -0.22 },
  guard: { spine: [12, 0, 0], chest: [8, -10, 0], rShoulder: [-75, -10, 42], rElbow: [-95, 0, 0], rWrist: [-60, 0, 30], lShoulder: [-70, 0, -32], lElbow: [-105, 0, 0], head: [10, 0, 0], crouch: -0.12, lunge: -0.08 },
  counter: { spine: [16, 18, 0], chest: [10, 34, 0], rShoulder: [-90, -20, 30], rElbow: [-14, 0, 0], lShoulder: [-50, 0, -20], lunge: 0.18, crouch: -0.12 },
  dodge: { spine: [-22, -10, 0], chest: [-12, -15, 0], head: [-8, 0, 0], lShoulder: [-10, 0, 50], rShoulder: [-20, 0, -40], lHip: [-8, 0, 12], rHip: [30, 0, -14], rKnee: [40, 0, 0], crouch: -0.16, lunge: -0.2 },
  hit: { spine: [-20, -8, 0], chest: [-14, -16, 0], head: [-24, 10, 0], lShoulder: [-10, 0, 55], rShoulder: [-35, 0, -50], lunge: -0.12 },
  stagger: { spine: [28, -10, 6], chest: [16, -10, 0], head: [22, 0, 0], lShoulder: [-20, 0, 25], lElbow: [-20, 0, 0], rShoulder: [-10, 0, -15], rElbow: [-30, 0, 0], lKnee: [44, 0, 0], rKnee: [40, 0, 0], crouch: -0.16, lunge: -0.22 },
  block: { spine: [8, 0, 0], rShoulder: [-80, -10, 40], rElbow: [-90, 0, 0], lShoulder: [-75, 0, -28], lElbow: [-100, 0, 0], crouch: -0.1, lunge: -0.06 },
  taunt: { chest: [-8, 0, 0], head: [-12, 0, 0], rShoulder: [-150, 0, -50], rElbow: [-30, 0, 0], rWrist: [-60, 0, 0], lShoulder: [-60, 0, 10], lElbow: [-90, 0, 0], lHip: [-8, 0, 6], rHip: [8, 0, -6], lKnee: [8, 0, 0], rKnee: [8, 0, 0], crouch: 0 },
  yield: { hips: [10, -8, 0], spine: [34, 0, 0], chest: [18, 0, 0], head: [36, 0, 0], rShoulder: [-30, 0, -10], rElbow: [-20, 0, 0], rWrist: [40, 0, 0], lShoulder: [-40, 0, 10], lElbow: [-70, 0, 0], lHip: [-92, 0, 6], lKnee: [96, 0, 0], lAnkle: [-6, 0, 0], rHip: [10, 0, -6], rKnee: [118, 0, 0], rAnkle: [30, 0, 0], crouch: -0.36, lunge: 0 },
  victory: { spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-20, 0, 0], rShoulder: [-172, 0, -12], rElbow: [-8, 0, 0], rWrist: [-30, 0, 0], lShoulder: [-30, 0, 48], lElbow: [-80, 0, 0], lHip: [-6, 0, 8], rHip: [6, 0, -8], lKnee: [4, 0, 0], rKnee: [4, 0, 0], crouch: 0.02 },
  draw: { spine: [30, 0, 0], chest: [10, 0, 0], head: [20, 0, 0], rShoulder: [-20, 0, -10], lShoulder: [-20, 0, 10], lHip: [-70, 0, 6], lKnee: [80, 0, 0], rKnee: [60, 0, 0], crouch: -0.24 },
};

/** A working pose: every joint set, plus body offsets. */
export type FullPose = typeof READY;

export function readyPose(): FullPose {
  return structuredClone(READY);
}

/** Blend `target` (partial) into `pose` by weight w, per joint and offset. */
export function blendInto(pose: FullPose, target: Pose, w: number) {
  if (w <= 0) return;
  for (const key of Object.keys(target) as (keyof Pose)[]) {
    const value = target[key];
    if (value === undefined) continue;
    if (key === "crouch" || key === "lunge") {
      pose[key] += ((value as number) - pose[key]) * w;
    } else {
      const from = pose[key as Joint];
      const to = value as Euler;
      from[0] += (to[0] - from[0]) * w;
      from[1] += (to[1] - from[1]) * w;
      from[2] += (to[2] - from[2]) * w;
    }
  }
}

const seg = (local: number, start: number, end: number) => ease((local - start) / Math.max(1, end - start));

/** Overshoot easing for snappy contact. */
const snap = (t: number) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = 1.7;
  const u = t - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
};

/**
 * The actor's pose at this instant. `time` (seconds) drives idle breathing and walk cycles; everything tied to the
 * fight comes from `state`, which is itself a function of the replay tick.
 */
export function poseFor(state: ActorState, time: number, phase: number): FullPose {
  const pose = readyPose();
  // Idle breathing and weight shift.
  const breath = Math.sin(time * 2.1 + phase);
  pose.chest[0] += breath * 2;
  pose.lShoulder[2] += breath * 2;
  pose.rShoulder[2] -= breath * 2;
  pose.crouch += Math.sin(time * 1.05 + phase) * 0.008;

  // Walking: alternate legs, counter-swing arms.
  if (state.walking !== null) {
    const cycle = time * 9 + phase;
    const s = Math.sin(cycle);
    pose.lHip[0] = -10 + s * 30;
    pose.rHip[0] = -10 - s * 30;
    pose.lKnee[0] = 18 + Math.max(0, -s) * 40;
    pose.rKnee[0] = 18 + Math.max(0, s) * 40;
    pose.lShoulder[0] = -20 - s * 14;
    pose.crouch = -0.03 + Math.abs(Math.cos(cycle)) * 0.03;
  }

  // Timed poses (taunt, charge) and terminal ones (yield, victory, draw).
  if (state.pose) {
    const { pose: name, local, duration } = state.pose;
    const terminal = name === "yield" || name === "victory" || name === "draw";
    const inW = seg(local, 0, name === "yield" ? 34 : 18);
    const outW = terminal ? 1 : 1 - seg(local, duration - 16, duration);
    blendInto(pose, POSES[name] ?? {}, Math.min(inW, outW));
    if (name === "taunt") {
      pose.rWrist[0] += Math.sin(local / 6) * 40 * Math.min(inW, outW);
    }
    if (name === "victory") {
      pose.rShoulder[2] += Math.sin(time * 2.4) * 4;
      pose.crouch += Math.abs(Math.sin(local / 9)) * 0.02 * Math.max(0, 1 - local / 120);
    }
    if (name === "charge") pose.crouch += Math.sin(local / 3) * 0.006;
  }

  // Attacks: anticipation, fast swing into contact, hold, recover.
  if (state.attack) {
    const { event, local } = state.attack;
    const c = event.contactAt;
    const d = event.duration;
    const kind = event.move;
    const windup = kind === "heavy" ? POSES.heavyWindup : kind === "cast" ? POSES.castWindup : kind === "special" ? POSES.charge : POSES.strikeWindup;
    const swing = kind === "heavy" ? POSES.heavy : kind === "cast" ? POSES.cast : kind === "special" ? POSES.special : POSES.strike;
    // Spells release before contact; the projectile covers the distance.
    const release = kind === "cast" ? c - 14 : kind === "special" ? c - 8 : c;
    const swingTime = kind === "heavy" ? 9 : 6;
    const wIn = seg(local, 0, release - swingTime);
    const wSwing = snap((local - (release - swingTime)) / swingTime);
    const wOut = seg(local, c + 10, d);
    blendInto(pose, windup, wIn * (1 - wOut));
    blendInto(pose, swing, wSwing * (1 - wOut));
  }

  // Defence.
  if (state.defend) {
    const { event, local } = state.defend;
    const target = event.style === "dodge" ? POSES.dodge : event.style === "counter" ? POSES.guard : POSES.guard;
    const w = Math.min(seg(local, 0, 8), 1 - seg(local, event.duration - 10, event.duration));
    blendInto(pose, target, w);
    if (event.style === "counter") {
      blendInto(pose, POSES.counter, seg(local, 14, 22) * (1 - seg(local, event.duration - 8, event.duration)));
    }
  }

  // Reactions take priority.
  if (state.react) {
    const { event, local } = state.react;
    const target = event.react === "stagger" ? POSES.stagger : event.react === "block" ? POSES.block : POSES.hit;
    const w = Math.min(snap(local / 5), 1 - seg(local, event.duration * 0.45, event.duration));
    blendInto(pose, target, w);
  }
  return pose;
}
