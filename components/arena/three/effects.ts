// Visual effects as pure functions of (event, age). Nothing is simulated frame to frame, so seeking, skipping and
// replays always draw the same picture. Particle counts are capped and pooled.
import * as THREE from "three";
import type { IndexedReplay, PlaybackState } from "@/lib/arena/timeline";
import { createRng } from "@/lib/arena/prng";
import { TICKS_PER_SECOND } from "@/lib/arena/types";
import type { ReplayEvent, Side } from "@/lib/arena/types";
import { glowTexture, wardTexture } from "./textures";

type Attack = Extract<ReplayEvent, { kind: "attack" }>;

export interface ActorAnchors {
  /** World positions sampled from the figures this frame. */
  chest: THREE.Vector3;
  weaponTip: THREE.Vector3;
  offHand: THREE.Vector3;
  feet: THREE.Vector3;
  facing: number;
  glow: THREE.Color;
}

const MAX_SPARKS = 420;
const MAX_FLARES = 48;

export class Effects {
  readonly group = new THREE.Group();
  private sparkGeometry = new THREE.BufferGeometry();
  private sparkPositions = new Float32Array(MAX_SPARKS * 3);
  private sparkColors = new Float32Array(MAX_SPARKS * 3);
  private sparkSizes = new Float32Array(MAX_SPARKS);
  private sparks: THREE.Points;
  private flarePool: THREE.Sprite[] = [];
  private wards: Record<Side, THREE.Mesh>;
  private wardMaterials: Record<Side, THREE.MeshBasicMaterial>;
  private rings: THREE.Mesh[] = [];
  private columns: Record<Side, THREE.Mesh>;
  private glow: THREE.Texture;
  private ward: THREE.Texture;
  private disposables: { dispose(): void }[] = [];
  private seeds = new Map<number, number[]>();
  reduced = false;

  constructor() {
    this.glow = glowTexture(128, 0.15);
    this.ward = wardTexture();
    this.disposables.push(this.glow, this.ward, this.sparkGeometry);
    this.sparkGeometry.setAttribute("position", new THREE.BufferAttribute(this.sparkPositions, 3));
    this.sparkGeometry.setAttribute("color", new THREE.BufferAttribute(this.sparkColors, 3));
    this.sparkGeometry.setAttribute("size", new THREE.BufferAttribute(this.sparkSizes, 1));
    const sparkMaterial = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.glow }, scale: { value: 420 } },
      vertexShader: `attribute float size; attribute vec3 color; varying vec3 vColor; uniform float scale;
        void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vColor; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vColor * t.rgb, t.a); }`,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    this.disposables.push(sparkMaterial);
    this.sparks = new THREE.Points(this.sparkGeometry, sparkMaterial);
    this.sparks.frustumCulled = false;
    this.group.add(this.sparks);

    for (let i = 0; i < MAX_FLARES; i++) {
      const material = new THREE.SpriteMaterial({ map: this.glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
      this.disposables.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      this.group.add(sprite);
      this.flarePool.push(sprite);
    }

    const wardGeometry = new THREE.SphereGeometry(0.85, 32, 16, -Math.PI * 0.45, Math.PI * 0.9, Math.PI * 0.12, Math.PI * 0.62);
    this.disposables.push(wardGeometry);
    const makeWard = () => {
      const material = new THREE.MeshBasicMaterial({ map: this.ward, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      this.disposables.push(material);
      const mesh = new THREE.Mesh(wardGeometry, material);
      mesh.visible = false;
      this.group.add(mesh);
      return { mesh, material };
    };
    const wa = makeWard();
    const wb = makeWard();
    this.wards = { a: wa.mesh, b: wb.mesh };
    this.wardMaterials = { a: wa.material, b: wb.material };

    const ringGeometry = new THREE.RingGeometry(0.9, 1.0, 64);
    this.disposables.push(ringGeometry);
    for (let i = 0; i < 6; i++) {
      const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      this.disposables.push(material);
      const ring = new THREE.Mesh(ringGeometry, material);
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      this.group.add(ring);
      this.rings.push(ring);
    }
    const columnGeometry = new THREE.CylinderGeometry(0.55, 0.75, 3.2, 32, 1, true);
    columnGeometry.translate(0, 1.6, 0);
    this.disposables.push(columnGeometry);
    const makeColumn = () => {
      const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, map: this.verticalFade() });
      this.disposables.push(material);
      const mesh = new THREE.Mesh(columnGeometry, material);
      mesh.visible = false;
      this.group.add(mesh);
      return mesh;
    };
    this.columns = { a: makeColumn(), b: makeColumn() };
  }

  private verticalFade() {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 128;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.6, "rgba(255,255,255,0.35)");
    g.addColorStop(1, "rgba(255,255,255,0.9)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 128);
    const texture = new THREE.CanvasTexture(c);
    this.disposables.push(texture);
    return texture;
  }

  /** Seeded unit vectors per event sequence, cached. */
  private seedsFor(sequence: number, count: number) {
    let values = this.seeds.get(sequence);
    if (!values) {
      const rng = createRng(sequence * 7919 + 13);
      values = Array.from({ length: count * 4 }, () => rng.next());
      this.seeds.set(sequence, values);
    }
    return values;
  }

  update(index: IndexedReplay, state: PlaybackState, anchors: Record<Side, ActorAnchors>) {
    const tick = state.tick;
    let spark = 0;
    let flare = 0;
    let ring = 0;
    const white = new THREE.Color("#fff4dd");

    const addSpark = (x: number, y: number, z: number, color: THREE.Color, size: number) => {
      if (spark >= MAX_SPARKS) return;
      this.sparkPositions.set([x, y, z], spark * 3);
      this.sparkColors.set([color.r, color.g, color.b], spark * 3);
      this.sparkSizes[spark] = size;
      spark++;
    };
    const addFlare = (position: THREE.Vector3, color: THREE.Color, scale: number, opacity: number) => {
      if (flare >= MAX_FLARES || opacity <= 0.01) return;
      const sprite = this.flarePool[flare++];
      sprite.visible = true;
      sprite.position.copy(position);
      sprite.scale.setScalar(scale);
      const material = sprite.material as THREE.SpriteMaterial;
      material.color.copy(color);
      material.opacity = opacity;
    };
    const addRing = (x: number, z: number, y: number, radius: number, color: THREE.Color, opacity: number) => {
      if (ring >= this.rings.length || opacity <= 0.01) return;
      const mesh = this.rings[ring++];
      mesh.visible = true;
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(radius);
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.color.copy(color);
      material.opacity = opacity;
    };

    const burst = (sequence: number, origin: THREE.Vector3, ageTicks: number, color: THREE.Color, count: number, power: number) => {
      const age = ageTicks / TICKS_PER_SECOND;
      if (age < 0 || age > 0.7) return;
      const seeds = this.seedsFor(sequence, count);
      const n = this.reduced ? Math.floor(count / 3) : count;
      for (let i = 0; i < n; i++) {
        const u = seeds[i * 4] * 2 - 1;
        const theta = seeds[i * 4 + 1] * Math.PI * 2;
        const speed = (1.2 + seeds[i * 4 + 2] * 2.6) * power;
        const life = 0.25 + seeds[i * 4 + 3] * 0.45;
        if (age > life) continue;
        const s = Math.sqrt(1 - u * u);
        const vx = s * Math.cos(theta) * speed;
        const vy = Math.abs(u) * speed * 0.9 + 0.6;
        const vz = s * Math.sin(theta) * speed;
        const k = 1 - age / life;
        const mix = color.clone().lerp(white, k * 0.6);
        addSpark(origin.x + vx * age, origin.y + vy * age - 4.5 * age * age, origin.z + vz * age, mix.multiplyScalar(1.3 * k), 0.035 + 0.06 * k);
      }
    };

    for (const side of ["a", "b"] as const) {
      const me = anchors[side];
      const foe = anchors[side === "a" ? "b" : "a"];
      // Attacks: projectiles for spells, impact sparks at contact for everything that lands.
      for (const attack of index.byActor[side].attacks as Attack[]) {
        const age = tick - attack.tick;
        if (age < 0 || age > attack.duration + 50) continue;
        const contact = attack.contactAt;
        const color = me.glow;
        if (attack.move === "cast" || attack.move === "special") {
          const release = attack.move === "cast" ? contact - 14 : contact - 8;
          if (age >= release && age < contact) {
            const t = (age - release) / (contact - release);
            const from = attack.move === "cast" ? me.offHand : me.weaponTip;
            const p = from.clone().lerp(foe.chest, t);
            p.y += Math.sin(t * Math.PI) * 0.35;
            const size = attack.move === "special" ? 1.3 : 0.75;
            addFlare(p, color, size, 1);
            addFlare(p, white, size * 0.4, 1);
            for (let k = 1; k <= 6; k++) {
              const tt = Math.max(0, t - k * 0.05);
              const q = from.clone().lerp(foe.chest, tt);
              q.y += Math.sin(tt * Math.PI) * 0.35;
              addFlare(q, color, size * (0.6 - k * 0.07), 0.7 - k * 0.1);
            }
          }
          if (age < release && age > release - 24) {
            const charge = (age - (release - 24)) / 24;
            const from = attack.move === "cast" ? me.offHand : me.weaponTip;
            addFlare(from, color, 0.3 + charge * 0.6, charge);
          }
        } else if (age >= contact - 10 && age < contact + 2) {
          // Weapon trail on the swing.
          const k = (age - (contact - 10)) / 12;
          addFlare(me.weaponTip, color, 0.35 + k * 0.3, 0.6 * (1 - Math.abs(k - 0.7)));
        }
        const sinceContact = age - contact;
        if (sinceContact >= 0 && sinceContact < 40 && attack.result !== "dodged") {
          const at = foe.chest.clone().lerp(me.chest, 0.18);
          const power = attack.move === "heavy" ? 1.3 : attack.move === "special" ? 1.8 : attack.result === "guarded" ? 0.7 : 1;
          const tint = attack.result === "guarded" || attack.result === "countered" ? foe.glow : color;
          burst(attack.sequence, at, sinceContact, tint, attack.move === "special" ? 70 : 34, power);
          const flash = Math.max(0, 1 - sinceContact / 9);
          addFlare(at, white, (attack.move === "special" ? 1.9 : 0.95) * (0.5 + flash), (this.reduced ? 0.3 : 0.7) * flash);
          if (attack.move === "heavy" || attack.move === "special") {
            const r = 0.4 + (sinceContact / 40) * (attack.move === "special" ? 3.2 : 1.8);
            addRing(foe.feet.x, foe.feet.z, 0.02, r, color, (1 - sinceContact / 40) * 0.8);
          }
        }
      }
      // Defence wards.
      const ward = this.wards[side];
      const wardMaterial = this.wardMaterials[side];
      ward.visible = false;
      if (state[side].defend && state[side].defend!.event.style !== "dodge") {
        const { event, local } = state[side].defend!;
        const w = Math.min(local / 6, 1, (event.duration - local) / 8);
        ward.visible = w > 0;
        ward.position.copy(me.chest);
        ward.position.y -= 0.1;
        ward.rotation.set(0, me.facing, 0);
        wardMaterial.color.copy(me.glow);
        wardMaterial.opacity = 0.55 * Math.max(0, w);
        ward.scale.setScalar(event.style === "counter" ? 1.1 : 1);
      }
      // Charge column during the special wind-up and the charge pose.
      const column = this.columns[side];
      column.visible = false;
      const pose = state[side].pose;
      if (pose && pose.pose === "charge") {
        const k = Math.min(1, pose.local / 20) * Math.max(0, 1 - Math.max(0, pose.local - pose.duration + 10) / 10);
        column.visible = k > 0;
        column.position.set(me.feet.x, 0.01, me.feet.z);
        (column.material as THREE.MeshBasicMaterial).color.copy(me.glow);
        (column.material as THREE.MeshBasicMaterial).opacity = 0.5 * k;
        column.scale.set(1 + 0.08 * Math.sin(pose.local / 3), 0.6 + 0.4 * k, 1 + 0.08 * Math.sin(pose.local / 3));
        addRing(me.feet.x, me.feet.z, 0.03, 0.6 + 0.6 * ((pose.local % 30) / 30), me.glow, 0.6 * k);
      }
      // Victory: a crown of light over the winner; the defeated figure dims.
      if (pose && pose.pose === "victory") {
        const k = Math.min(1, pose.local / 30);
        const crown = me.chest.clone();
        crown.y += 1.05;
        addRing(crown.x, crown.z, crown.y, 0.36 + 0.03 * Math.sin(pose.local / 8), new THREE.Color("#ffd27a"), 0.9 * k);
        addFlare(crown, new THREE.Color("#ffd27a"), 1.4 * k, 0.7 * k);
        // Rising motes.
        const motes = this.reduced ? 8 : 28;
        const seeds = this.seedsFor(50000 + (side === "a" ? 0 : 1), motes);
        for (let i = 0; i < motes; i++) {
          const life = 1.6 + seeds[i * 4] * 1.4;
          const t = ((pose.local / TICKS_PER_SECOND + seeds[i * 4 + 1] * life) % life) / life;
          const a = seeds[i * 4 + 2] * Math.PI * 2;
          const r = 0.25 + seeds[i * 4 + 3] * 0.55;
          addSpark(me.feet.x + Math.cos(a) * r, 0.1 + t * 2.4, me.feet.z + Math.sin(a) * r, new THREE.Color("#ffcf73").multiplyScalar((1 - t) * 1.4 * k), 0.05);
        }
      }
    }

    // Zero the unused tail of the pools.
    for (let i = spark; i < MAX_SPARKS; i++) this.sparkSizes[i] = 0;
    this.sparkGeometry.attributes.position.needsUpdate = true;
    this.sparkGeometry.attributes.color.needsUpdate = true;
    this.sparkGeometry.attributes.size.needsUpdate = true;
    this.sparkGeometry.setDrawRange(0, Math.max(1, spark));
    for (let i = flare; i < MAX_FLARES; i++) this.flarePool[i].visible = false;
    for (let i = ring; i < this.rings.length; i++) this.rings[i].visible = false;
  }

  /** Whole-screen excitement 0..1 for crowd and runes: recent heavy hits and the result. */
  excitement(index: IndexedReplay, state: PlaybackState) {
    let e = 0.15;
    for (const side of ["a", "b"] as const) {
      for (const hit of index.byActor[side].damage) {
        const age = state.tick - hit.tick;
        if (age >= 0 && age < 90) e = Math.max(e, (hit.heavy ? 1 : 0.55) * (1 - age / 90));
      }
    }
    if (state.result) e = Math.max(e, 0.9);
    return e;
  }

  dispose() {
    for (const item of this.disposables) item.dispose();
    this.seeds.clear();
  }
}
