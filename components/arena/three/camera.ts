// Cinematic camera as a pure function of the replay tick. Shots are planned once per replay from its beats and
// attacks; framing changes are seeded so a replay always cuts the same way.
import * as THREE from "three";
import { createRng } from "@/lib/arena/prng";
import { ease, type IndexedReplay, type PlaybackState } from "@/lib/arena/timeline";
import type { Side } from "@/lib/arena/types";

export type CameraMode = "cinematic" | "static";

type ShotKind = "establish" | "introA" | "introB" | "wide" | "leftLow" | "rightLow" | "decisive" | "result";
interface Shot {
  start: number;
  kind: ShotKind;
  /** Ticks to blend in from the previous shot; 0 is a hard cut. */
  blend: number;
}

export interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

export function planShots(index: IndexedReplay): Shot[] {
  const rng = createRng(`${index.replay.battleId}|camera`);
  const shots: Shot[] = [{ start: 0, kind: "establish", blend: 0 }];
  const beatAt = (name: string) => index.beats.find((b) => b.beat === name)?.tick;
  const intro = beatAt("introductions") ?? 180;
  shots.push({ start: intro, kind: "introA", blend: 0 });
  const tauntB = index.byActor.b.poses.find((p) => p.pose === "taunt");
  shots.push({ start: tauntB ? tauntB.tick - 6 : intro + 120, kind: "introB", blend: 0 });
  const opening = beatAt("opening") ?? 420;
  shots.push({ start: opening, kind: "wide", blend: 0 });
  const decisive = beatAt("decisive") ?? index.replay.durationTicks;
  const attacks = [...index.byActor.a.attacks, ...index.byActor.b.attacks].filter((a) => a.tick > opening + 60 && a.tick < decisive).sort((p, q) => p.tick - q.tick);
  let last: ShotKind = "wide";
  for (const attack of attacks) {
    if (!rng.chance(0.45)) continue;
    const options: ShotKind[] = ["wide", "leftLow", "rightLow"].filter((k) => k !== last) as ShotKind[];
    const kind = rng.pick(options);
    shots.push({ start: attack.tick - 8, kind, blend: 26 });
    last = kind;
  }
  shots.push({ start: decisive, kind: "decisive", blend: 40 });
  const result = beatAt("result");
  if (result !== undefined) shots.push({ start: result, kind: "result", blend: 50 });
  return shots.sort((p, q) => p.start - q.start);
}

function framing(kind: ShotKind, state: PlaybackState, tick: number, shotStart: number, winner: Side | null): CameraPose {
  const ax = state.a.x;
  const bx = state.b.x;
  const mid = (ax + bx) / 2;
  const span = Math.abs(bx - ax);
  const local = tick - shotStart;
  switch (kind) {
    case "establish": {
      const t = ease(local / 220);
      const theta = -0.95 + t * 0.8;
      const r = 13 - t * 3.2;
      return { position: new THREE.Vector3(Math.sin(theta) * r, 6.2 - t * 2.6, Math.cos(theta) * r), target: new THREE.Vector3(0, 0.9 + t * 0.2, -0.6 * (1 - t)), fov: 40 };
    }
    case "introA": {
      const drift = local / 300;
      return { position: new THREE.Vector3(ax + 2.2 + drift * 0.25, 1.3, 3.1 - drift * 0.25), target: new THREE.Vector3(ax + 0.15, 1.12, 0), fov: 30 };
    }
    case "introB": {
      const drift = local / 300;
      return { position: new THREE.Vector3(bx - 2.2 - drift * 0.25, 1.3, 3.1 - drift * 0.25), target: new THREE.Vector3(bx - 0.15, 1.12, 0), fov: 30 };
    }
    case "wide": {
      const sway = Math.sin(tick / 140) * 0.35;
      const dist = 6.2 + span * 0.5;
      return { position: new THREE.Vector3(mid * 0.7 + sway, 2.3, dist), target: new THREE.Vector3(mid, 1.0, 0), fov: 38 };
    }
    case "leftLow": {
      return { position: new THREE.Vector3(mid - 3.0 - span * 0.15, 1.25, 4.6 + span * 0.25), target: new THREE.Vector3(mid + 0.3, 1.15, 0), fov: 36 };
    }
    case "rightLow": {
      return { position: new THREE.Vector3(mid + 3.0 + span * 0.15, 1.35, 4.8 + span * 0.25), target: new THREE.Vector3(mid - 0.3, 1.15, 0), fov: 36 };
    }
    case "decisive": {
      const t = ease(local / 160);
      return { position: new THREE.Vector3(mid * 0.85, 0.95 + t * 0.1, 6.6 - t * 1.0), target: new THREE.Vector3(mid, 1.15, 0), fov: 36 - t * 3 };
    }
    case "result": {
      if (!winner) return { position: new THREE.Vector3(mid, 2.1, 6.4), target: new THREE.Vector3(mid, 0.9, 0), fov: 36 };
      const wx = winner === "a" ? ax : bx;
      const toward = winner === "a" ? 1 : -1;
      const drift = ease(local / 260);
      // Shot from the winner's outer side with the defeated figure behind; the result card takes the other third
      // of the frame (the stage puts it on the side away from the winner).
      return {
        position: new THREE.Vector3(wx - toward * (1.15 + drift * 0.3), 1.25 + drift * 0.2, 3.9 - drift * 0.3),
        target: new THREE.Vector3(wx + toward * 0.85, 1.1, 0),
        fov: 34,
      };
    }
  }
}

export function cameraAt(
  shots: Shot[],
  index: IndexedReplay,
  state: PlaybackState,
  mode: CameraMode,
  shake: boolean,
): CameraPose {
  const winner = state.result && (state.result.outcome === "a" || state.result.outcome === "b") ? state.result.outcome : null;
  let pose: CameraPose;
  if (mode === "static") {
    const mid = (state.a.x + state.b.x) / 2;
    pose = { position: new THREE.Vector3(mid * 0.4, 3.0, 9.2), target: new THREE.Vector3(mid * 0.4, 1.0, 0), fov: 38 };
  } else {
    let i = 0;
    while (i + 1 < shots.length && shots[i + 1].start <= state.tick) i++;
    const shot = shots[i];
    pose = framing(shot.kind, state, state.tick, shot.start, winner);
    const local = state.tick - shot.start;
    if (shot.blend > 0 && local < shot.blend && i > 0) {
      const previous = framing(shots[i - 1].kind, state, state.tick, shots[i - 1].start, winner);
      const w = ease(local / shot.blend);
      pose = {
        position: previous.position.lerp(pose.position, w),
        target: previous.target.lerp(pose.target, w),
        fov: previous.fov + (pose.fov - previous.fov) * w,
      };
    }
  }
  if (shake) {
    let sx = 0;
    let sy = 0;
    for (const side of ["a", "b"] as const) {
      for (const hit of index.byActor[side].damage) {
        const age = state.tick - hit.tick;
        if (age < 0 || age > 30) continue;
        const amp = (hit.heavy ? 0.07 : 0.025) * Math.exp(-age / 7);
        sx += Math.sin(age * 2.3 + hit.sequence) * amp;
        sy += Math.cos(age * 2.9 + hit.sequence * 0.7) * amp;
      }
    }
    pose.position.x += sx;
    pose.position.y += sy;
  }
  return pose;
}
