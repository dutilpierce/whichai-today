// The arena renderer. Draws a frame for any replay tick; owns every GPU resource it creates and frees them in
// dispose(). Loaded only on arena pages, through a client-side dynamic import.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Faction } from "@/lib/arena/factions";
import { indexReplay, stateAt, type IndexedReplay, type PlaybackState } from "@/lib/arena/timeline";
import { TICKS_PER_SECOND, type Replay, type Side } from "@/lib/arena/types";
import { buildArena, type ArenaSet } from "./arena";
import { ArenaAudio } from "./audio";
import { cameraAt, planShots, type CameraMode } from "./camera";
import { Effects, type ActorAnchors } from "./effects";
import { buildFigure, JOINTS, type Figure } from "./figure";
import { poseFor } from "./motion";

export type Quality = "high" | "medium" | "low";

const QUALITY: Record<Quality, { dpr: number; shadowSize: number; bloom: boolean; crowd: number; braziers: number }> = {
  high: { dpr: 2, shadowSize: 2048, bloom: true, crowd: 360, braziers: 4 },
  medium: { dpr: 1.5, shadowSize: 1024, bloom: true, crowd: 220, braziers: 2 },
  low: { dpr: 1, shadowSize: 1024, bloom: false, crowd: 110, braziers: 1 },
};

export function pickQuality(): Quality {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const mobile = /Mobi|Android|iPhone|iPad/i.test(nav.userAgent) || window.matchMedia("(pointer: coarse)").matches;
  if (nav.connection?.saveData) return "low";
  if (mobile) return (nav.deviceMemory ?? 4) >= 6 ? "medium" : "low";
  return (nav.hardwareConcurrency ?? 4) >= 8 ? "high" : "medium";
}

export interface RendererOptions {
  quality: Quality;
  reducedEffects: boolean;
  cameraMode: CameraMode;
  onContextLost?: () => void;
}

const DEG = Math.PI / 180;

export class ArenaRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 200);
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private arena: ArenaSet;
  private effects = new Effects();
  readonly audio = new ArenaAudio();
  private figures: Partial<Record<Side, Figure>> = {};
  private factions: Partial<Record<Side, Faction>> = {};
  private rimLights: Partial<Record<Side, THREE.PointLight>> = {};
  private index: IndexedReplay | null = null;
  private shots: ReturnType<typeof planShots> = [];
  private envTexture: THREE.Texture | null = null;
  private keyLight: THREE.DirectionalLight;
  private options: RendererOptions;
  private contextLost = false;
  private frameTimes: number[] = [];
  /** Exposed for the stats overlay and performance notes. */
  stats = { fps: 0, drawCalls: 0, triangles: 0 };

  constructor(private canvas: HTMLCanvasElement, options: RendererOptions) {
    this.options = options;
    const q = QUALITY[options.quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: options.quality !== "low", powerPreference: "high-performance", alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Count draw calls across all post-processing passes, not just the last one.
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    canvas.addEventListener("webglcontextlost", this.handleLost, false);

    this.scene.background = new THREE.Color("#0b111b");
    this.scene.fog = new THREE.FogExp2("#0d1520", 0.028);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envTexture = pmrem.fromScene(room, 0.04).texture;
    room.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose?.();
    });
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.32;

    // Lighting: warm key with soft shadows, cool moon fill, low hemisphere.
    this.scene.add(new THREE.HemisphereLight("#6d89a8", "#2b2119", 0.55));
    this.keyLight = new THREE.DirectionalLight("#ffd9a8", 2.6);
    this.keyLight.position.set(5.5, 10, 7);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(q.shadowSize, q.shadowSize);
    const sc = this.keyLight.shadow.camera;
    sc.left = -7;
    sc.right = 7;
    sc.top = 7;
    sc.bottom = -7;
    sc.near = 1;
    sc.far = 30;
    this.keyLight.shadow.bias = -0.0006;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);
    const moon = new THREE.DirectionalLight("#7fa6d6", 0.9);
    moon.position.set(-8, 6, -7);
    this.scene.add(moon);

    this.arena = buildArena({ crowd: q.crowd, braziers: q.braziers, shadows: options.quality !== "low" });
    this.scene.add(this.arena.group);
    this.scene.add(this.effects.group);
    this.effects.reduced = options.reducedEffects;

    if (q.bloom) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), options.reducedEffects ? 0.25 : 0.45, 0.5, 0.86);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
  }

  private handleLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    this.options.onContextLost?.();
  };

  setReplay(replay: Replay, factions: Record<Side, Faction>) {
    this.index = indexReplay(replay);
    this.shots = planShots(this.index);
    for (const side of ["a", "b"] as const) {
      const old = this.figures[side];
      if (old) {
        this.scene.remove(old.root);
        old.dispose();
      }
      const figure = buildFigure(factions[side]);
      this.figures[side] = figure;
      this.factions[side] = factions[side];
      this.scene.add(figure.root);
      if (!this.rimLights[side]) {
        const light = new THREE.PointLight(factions[side].glow, 4, 4.5, 2);
        this.rimLights[side] = light;
        this.scene.add(light);
      }
      this.rimLights[side]!.color.set(factions[side].glow);
    }
    const sigil = (f: Faction) => f.id;
    this.arena.setBanners(
      { primary: factions.a.trim, secondary: factions.a.primary, trim: factions.a.trim, sigil: sigil(factions.a) },
      { primary: factions.b.trim, secondary: factions.b.primary, trim: factions.b.trim, sigil: sigil(factions.b) },
    );
  }

  setOptions(options: Partial<RendererOptions>) {
    this.options = { ...this.options, ...options };
    this.effects.reduced = this.options.reducedEffects;
    if (this.bloom) this.bloom.strength = this.options.reducedEffects ? 0.25 : 0.45;
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / Math.max(1, height);
    // Keep both fighters in frame on tall screens by widening the lens.
    this.camera.userData.portraitBoost = this.camera.aspect < 1.2 ? (1.2 - this.camera.aspect) * 22 : 0;
    this.camera.updateProjectionMatrix();
  }

  private placeFigure(side: Side, figure: Figure, state: PlaybackState, time: number) {
    const actor = state[side];
    const pose = poseFor(actor, time, side === "a" ? 0 : 1.7);
    const facing = side === "a" ? 1 : -1;
    // Face the opponent, turned a little toward the camera so faces and weapons read.
    const yaw = facing * (Math.PI / 2 - 0.42);
    figure.root.position.set(actor.x + facing * pose.lunge, 0, actor.z);
    figure.root.rotation.y = actor.walking !== null && actor.z < -0.05 ? (side === "a" ? 0.9 : -0.9) + yaw * 0.3 : yaw;
    figure.body.position.y = pose.crouch;
    for (const joint of JOINTS) {
      const e = pose[joint];
      figure.joints[joint].rotation.set(e[0] * DEG, e[1] * DEG, e[2] * DEG);
    }
    // Hit flash and a dimmer defeated figure.
    const flash = actor.sinceHit !== null && actor.sinceHit < 10 && !this.options.reducedEffects ? (1 - actor.sinceHit / 10) * 0.9 : 0;
    figure.uniforms.flash.value = flash;
    const defeated = actor.pose?.pose === "yield";
    figure.uniforms.rim.value = defeated ? 0.08 : 0.24;
    figure.updateCape(time, actor.walking !== null ? 0.4 : pose.lunge, Math.max(0, -pose.crouch));
    figure.orbiters.forEach((o, k) => {
      const a = time * 1.6 + (k / figure.orbiters.length) * Math.PI * 2;
      o.position.set(Math.cos(a) * 0.55, 1.35 + Math.sin(a * 1.3) * 0.1 + pose.crouch, Math.sin(a) * 0.55);
      o.rotation.y = time * 2;
    });
    for (const m of figure.glowMaterials) m.emissiveIntensity = defeated ? 0.5 : 1.8;
    const rim = this.rimLights[side];
    if (rim) {
      rim.position.set(actor.x - facing * 0.9, 2.1, actor.z - 1.1);
      rim.intensity = defeated ? 0.6 : 2.5 + (actor.attack ? 2 : 0);
    }
  }

  private anchors(side: Side): ActorAnchors {
    const figure = this.figures[side]!;
    figure.root.updateMatrixWorld(true);
    const v = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    return {
      chest: v(figure.chestAnchor),
      weaponTip: v(figure.weaponTip),
      offHand: v(figure.offHand),
      feet: figure.root.position.clone(),
      facing: figure.root.rotation.y,
      glow: new THREE.Color(this.factions[side]!.glow),
    };
  }

  /** Draw the frame for `tick` (float, in replay ticks). `time` is wall-clock seconds for idle motion. */
  render(tick: number, time: number, playing: boolean) {
    if (this.contextLost || !this.index) return;
    const start = performance.now();
    this.renderer.info.reset();
    const state = stateAt(this.index, tick);
    for (const side of ["a", "b"] as const) this.placeFigure(side, this.figures[side]!, state, time);
    const anchors = { a: this.anchors("a"), b: this.anchors("b") };
    this.effects.update(this.index, state, anchors);
    const crown = state.result ? Math.min(1, state.result.local / 40) : 0.15;
    this.arena.update(time, this.effects.excitement(this.index, state), crown);
    const pose = cameraAt(this.shots, this.index, state, this.options.cameraMode, !this.options.reducedEffects);
    this.camera.position.copy(pose.position);
    this.camera.fov = pose.fov + (this.camera.userData.portraitBoost ?? 0);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(pose.target);
    this.audio.update(this.index, tick, playing);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.frameTimes.push(performance.now() - start);
    if (this.frameTimes.length > 60) this.frameTimes.shift();
  }

  /** Average CPU frame cost in ms over the last 60 frames. */
  frameCost() {
    return this.frameTimes.length ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length : 0;
  }

  get durationTicks() {
    return this.index?.replay.durationTicks ?? 0;
  }

  static ticksPerSecond = TICKS_PER_SECOND;

  /** Returns a still image of the current frame (for posters). */
  snapshot(type = "image/jpeg", quality = 0.86) {
    return this.canvas.toDataURL(type, quality);
  }

  dispose() {
    this.canvas.removeEventListener("webglcontextlost", this.handleLost);
    this.audio.dispose();
    for (const side of ["a", "b"] as const) this.figures[side]?.dispose();
    this.effects.dispose();
    this.arena.dispose();
    this.envTexture?.dispose();
    this.composer?.dispose();
    this.bloom?.dispose();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry?.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
