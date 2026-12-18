// Fighters: one interface over two kinds of figure.
// - ProceduralFighter: the code-built figurine (figure.ts) posed by the pose library (motion.ts).
// - ModelFighter: a generated, rigged GLB (public/arena/models) driven by its authored animation clips.
// Both are pure functions of the replay state: clip times and weights are set explicitly every frame, never advanced
// by wall-clock time, so seeking and skipping stay exact.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import type { Faction } from "@/lib/arena/factions";
import type { ActorState } from "@/lib/arena/timeline";
import { TICKS_PER_SECOND } from "@/lib/arena/types";
import { buildFigure, JOINTS, type Figure } from "./figure";
import { poseFor } from "./motion";

const DEG = Math.PI / 180;

export interface FighterAnchors {
  chest: THREE.Vector3;
  weaponTip: THREE.Vector3;
  offHand: THREE.Vector3;
}

export interface Fighter {
  readonly root: THREE.Object3D;
  readonly kind: "procedural" | "model";
  /** Pose for this instant; returns the forward lunge (meters) the engine adds to the stage position. */
  apply(actor: ActorState, time: number, phase: number, reducedEffects: boolean): number;
  anchors(): FighterAnchors;
  setGlow(intensity: number): void;
  dispose(): void;
}

// ---------- procedural ----------

export class ProceduralFighter implements Fighter {
  readonly kind = "procedural" as const;
  readonly root: THREE.Object3D;
  private figure: Figure;
  constructor(faction: Faction) {
    this.figure = buildFigure(faction);
    this.root = this.figure.root;
  }
  apply(actor: ActorState, time: number, phase: number, reduced: boolean) {
    const figure = this.figure;
    const pose = poseFor(actor, time, phase);
    figure.body.position.y = pose.crouch;
    for (const joint of JOINTS) {
      const e = pose[joint];
      figure.joints[joint].rotation.set(e[0] * DEG, e[1] * DEG, e[2] * DEG);
    }
    const defeated = actor.pose?.pose === "yield";
    figure.uniforms.flash.value = actor.sinceHit !== null && actor.sinceHit < 10 && !reduced ? (1 - actor.sinceHit / 10) * 0.9 : 0;
    figure.uniforms.rim.value = defeated ? 0.08 : 0.24;
    figure.updateCape(time, actor.walking !== null ? 0.4 : pose.lunge, Math.max(0, -pose.crouch));
    figure.orbiters.forEach((o, k) => {
      const a = time * 1.6 + (k / figure.orbiters.length) * Math.PI * 2;
      o.position.set(Math.cos(a) * 0.55, 1.35 + Math.sin(a * 1.3) * 0.1 + pose.crouch, Math.sin(a) * 0.55);
      o.rotation.y = time * 2;
    });
    this.setGlow(defeated ? 0.5 : 1.8);
    return pose.lunge;
  }
  anchors() {
    const v = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    return { chest: v(this.figure.chestAnchor), weaponTip: v(this.figure.weaponTip), offHand: v(this.figure.offHand) };
  }
  setGlow(intensity: number) {
    for (const m of this.figure.glowMaterials) m.emissiveIntensity = intensity;
  }
  dispose() {
    this.figure.dispose();
  }
}

// ---------- generated models ----------

/** Roles the arena needs from a model's clip set; the manifest maps each to a clip name in the GLB. */
export const CLIP_ROLES = ["idle", "walk", "strike", "heavy", "cast", "block", "hit", "dodge", "yield", "victory", "taunt"] as const;
export type ClipRole = (typeof CLIP_ROLES)[number];

export interface ModelEntry {
  factionId: string;
  file: string;
  sha256: string;
  bytes: number;
  triangles: number;
  /** Role → clip name, plus the contact moment (seconds into the clip) for attack clips. */
  clips: Partial<Record<ClipRole, { name: string; contact?: number }>>;
  license: string;
  source: string;
  generated: string;
  fixture?: boolean;
}

export interface ModelManifest {
  version: 1;
  models: ModelEntry[];
}

let manifestPromise: Promise<ModelManifest | null> | null = null;
function loadManifest() {
  manifestPromise ??= fetch("/arena/models/manifest.json", { cache: "force-cache" })
    .then((res) => (res.ok ? (res.json() as Promise<ModelManifest>) : null))
    .catch(() => null);
  return manifestPromise;
}

const gltfCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
function loadGltf(url: string) {
  let pending = gltfCache.get(url);
  if (!pending) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    pending = loader.loadAsync(url).then((gltf) => ({ scene: gltf.scene, animations: gltf.animations }));
    gltfCache.set(url, pending);
  }
  return pending;
}

/** Remove horizontal root motion so the engine alone decides where a fighter stands. */
function stripRootMotion(clip: THREE.AnimationClip) {
  const copy = clip.clone();
  for (const track of copy.tracks) {
    if (!/hips\.position$/i.test(track.name)) continue;
    const values = track.values;
    const x0 = values[0];
    const z0 = values[2];
    for (let i = 0; i < values.length; i += 3) {
      values[i] = x0;
      values[i + 2] = z0;
    }
  }
  return copy;
}


export class ModelFighter implements Fighter {
  readonly kind = "model" as const;
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions = new Map<ClipRole, { action: THREE.AnimationAction; duration: number; contact: number }>();
  private bones: { chest?: THREE.Object3D; right?: THREE.Object3D; left?: THREE.Object3D } = {};
  private materials: THREE.MeshStandardMaterial[] = [];
  private uniforms = { flash: { value: 0 }, rim: { value: 0.22 }, rimColor: { value: new THREE.Color() } };

  constructor(source: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }, entry: ModelEntry, faction: Faction) {
    const model = SkeletonUtils.clone(source.scene);
    // Stand on the floor at the origin.
    const box = new THREE.Box3().setFromObject(model);
    model.position.y -= box.min.y;
    model.position.x -= (box.min.x + box.max.x) / 2;
    model.position.z -= (box.min.z + box.max.z) / 2;
    this.root.add(model);
    this.uniforms.rimColor.value.set(faction.glow).lerp(new THREE.Color("#ffffff"), 0.35);
    model.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.frustumCulled = false;
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (material?.isMeshStandardMaterial) {
          const own = material.clone();
          this.patch(own);
          mesh.material = own;
          this.materials.push(own);
        }
      }
      const name = object.name.toLowerCase();
      if (!this.bones.chest && /spine2|chest|upperchest/.test(name)) this.bones.chest = object;
      if (!this.bones.right && /right.?hand$|hand_r$|r_hand$/.test(name)) this.bones.right = object;
      if (!this.bones.left && /left.?hand$|hand_l$|l_hand$/.test(name)) this.bones.left = object;
    });
    this.mixer = new THREE.AnimationMixer(model);
    for (const role of CLIP_ROLES) {
      const spec = entry.clips[role];
      const clip = spec ? source.animations.find((c) => c.name === spec.name) : undefined;
      if (!clip) continue;
      const action = this.mixer.clipAction(stripRootMotion(clip));
      action.play();
      action.setEffectiveWeight(0);
      this.actions.set(role, { action, duration: clip.duration, contact: spec?.contact ?? clip.duration * 0.45 });
    }
  }

  private patch(material: THREE.MeshStandardMaterial) {
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uFlash = uniforms.flash;
      shader.uniforms.uRim = uniforms.rim;
      shader.uniforms.uRimColor = uniforms.rimColor;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float uFlash; uniform float uRim; uniform vec3 uRimColor;\nvoid main() {")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
           float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
           totalEmissiveRadiance += uRimColor * rimF * uRim + vec3(uFlash);`,
        );
    };
    material.customProgramCacheKey = () => "arena-rim";
  }

  /** Pick the clip for this instant and where in it to be; every value derives from the replay state. */
  apply(actor: ActorState, time: number, phase: number, reduced: boolean) {
    const weights = new Map<ClipRole, { w: number; t: number }>();
    const set = (role: ClipRole, w: number, t: number) => {
      if (!this.actions.has(role)) role = role === "walk" || role === "taunt" ? "idle" : role === "dodge" ? "block" : "idle";
      const entry = this.actions.get(role);
      if (!entry) return;
      const prev = weights.get(role);
      weights.set(role, { w: (prev?.w ?? 0) + w, t });
    };
    let layer = 1;
    const put = (role: ClipRole, w: number, t: number) => {
      set(role, w * layer, t);
      layer *= 1 - w;
    };
    // Highest priority first: reactions, defence, attacks, timed poses, walking, then idle takes what is left.
    if (actor.react) {
      const { event, local } = actor.react;
      const w = Math.min(1, local / 5, (event.duration - local) / 8);
      const hit = this.actions.get("hit");
      put("hit", Math.max(0, w), hit ? Math.min(hit.duration, (local / TICKS_PER_SECOND) * (event.react === "stagger" ? 0.8 : 1.2)) : 0);
    }
    if (actor.defend) {
      const { event, local } = actor.defend;
      const w = Math.min(1, local / 7, (event.duration - local) / 9);
      const role: ClipRole = event.style === "dodge" ? "dodge" : "block";
      const clip = this.actions.get(role) ?? this.actions.get("block");
      put(role, Math.max(0, w), clip ? Math.min(clip.duration * 0.6, local / TICKS_PER_SECOND) : 0);
    }
    if (actor.attack) {
      const { event, local } = actor.attack;
      const role: ClipRole = event.move === "heavy" || event.move === "special" ? "heavy" : event.move === "cast" ? "cast" : "strike";
      const clip = this.actions.get(role) ?? this.actions.get("strike");
      if (clip) {
        // Time-warp the clip so its own contact moment lands exactly on the replay's contact tick.
        const c = event.contactAt;
        const t = local < c ? (local / c) * clip.contact : clip.contact + (local - c) / TICKS_PER_SECOND;
        const w = Math.min(1, local / 6, (event.duration - local) / 10);
        put(role, Math.max(0, w), Math.min(clip.duration, t));
      }
    }
    if (actor.pose) {
      const { pose, local, duration } = actor.pose;
      const terminal = pose === "yield" || pose === "victory" || pose === "draw";
      const role: ClipRole = pose === "victory" ? "victory" : pose === "yield" || pose === "draw" ? "yield" : pose === "charge" ? "cast" : "taunt";
      const clip = this.actions.get(role);
      if (clip) {
        const seconds = local / TICKS_PER_SECOND;
        // Defeat holds its last frame; victory loops; others play through.
        const t = role === "yield" ? Math.min(clip.duration - 0.001, seconds) : role === "victory" ? seconds % clip.duration : Math.min(clip.duration, seconds);
        const w = terminal ? Math.min(1, local / 12) : Math.min(1, local / 8, (duration - local) / 10);
        put(role, Math.max(0, w), t);
      }
    }
    if (actor.walking !== null) put("walk", 1, (time * 1.1) % (this.actions.get("walk")?.duration ?? 1));
    put("idle", 1, (time + phase) % (this.actions.get("idle")?.duration ?? 1));

    for (const [role, entry] of this.actions) {
      const target = weights.get(role);
      entry.action.setEffectiveWeight(target ? Math.min(1, target.w) : 0);
      if (target) entry.action.time = target.t;
    }
    this.mixer.update(0);
    const defeated = actor.pose?.pose === "yield";
    this.uniforms.flash.value = actor.sinceHit !== null && actor.sinceHit < 10 && !reduced ? (1 - actor.sinceHit / 10) * 0.7 : 0;
    this.uniforms.rim.value = defeated ? 0.06 : 0.22;
    return 0;
  }

  anchors(): FighterAnchors {
    this.root.updateMatrixWorld(true);
    const at = (o: THREE.Object3D | undefined, fallbackY: number) => (o ? o.getWorldPosition(new THREE.Vector3()) : this.root.localToWorld(new THREE.Vector3(0, fallbackY, 0.2)));
    const right = at(this.bones.right, 1.1);
    const chest = at(this.bones.chest, 1.25);
    // No weapon bone: the tip sits a little beyond the hand, away from the chest.
    const tip = right.clone().add(right.clone().sub(chest).setY(0.1).normalize().multiplyScalar(0.45));
    return { chest, weaponTip: tip, offHand: at(this.bones.left, 1.1) };
  }

  setGlow(intensity: number) {
    for (const material of this.materials) if (material.emissiveMap) material.emissiveIntensity = intensity / 1.8;
  }

  dispose() {
    this.mixer.stopAllAction();
    for (const material of this.materials) material.dispose();
  }
}

/** A generated model when the manifest has one for this faction, else the procedural figurine. */
export async function createFighter(faction: Faction, opts: { allowFixtures: boolean }): Promise<Fighter> {
  const manifest = await loadManifest();
  const entry = manifest?.models.find((m) => m.factionId === faction.id && (opts.allowFixtures || !m.fixture));
  if (!entry) return new ProceduralFighter(faction);
  try {
    const gltf = await loadGltf(`/arena/models/${entry.file}`);
    if (!gltf.animations.length) return new ProceduralFighter(faction);
    return new ModelFighter(gltf, entry, faction);
  } catch (error) {
    console.warn(`Arena: model for ${faction.id} failed to load, using the figurine.`, error);
    return new ProceduralFighter(faction);
  }
}
