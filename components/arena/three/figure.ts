// Miniature fighter figurines. One shared skeleton (code-defined joints) and one body plan; factions change
// helm, weapon, pauldron bulk, cape and palette. Proportions are stylized (about four heads tall) with oversized
// hands, feet and shoulders so silhouettes read at a distance. Faces are hidden behind helms and hoods with lit eye
// slits: readable, original, and never a likeness of anyone.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Faction } from "@/lib/arena/factions";
import { shade } from "./textures";

export const JOINTS = [
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "lShoulder",
  "lElbow",
  "lWrist",
  "rShoulder",
  "rElbow",
  "rWrist",
  "lHip",
  "lKnee",
  "lAnkle",
  "rHip",
  "rKnee",
  "rAnkle",
] as const;
export type Joint = (typeof JOINTS)[number];

export interface Figure {
  root: THREE.Group;
  /** Moves for crouch and lunge; the root carries world position and facing. */
  body: THREE.Group;
  joints: Record<Joint, THREE.Object3D>;
  weaponTip: THREE.Object3D;
  offHand: THREE.Object3D;
  chestAnchor: THREE.Object3D;
  /** Material uniforms: hit flash and rim strength. */
  uniforms: { flash: { value: number }; rim: { value: number }; rimColor: { value: THREE.Color } };
  glowMaterials: THREE.MeshStandardMaterial[];
  orbiters: THREE.Object3D[];
  updateCape(time: number, sway: number, lean: number): void;
  dispose(): void;
}

const V = (x: number, y: number) => new THREE.Vector2(x, y);

function lathe(points: [number, number][], segments = 20) {
  return new THREE.LatheGeometry(points.map(([x, y]) => V(x, y)), segments);
}

export function buildFigure(faction: Faction): Figure {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const g = <T extends THREE.BufferGeometry>(geometry: T) => {
    geometries.push(geometry);
    return geometry;
  };

  const uniforms = {
    flash: { value: 0 },
    rim: { value: 0.24 },
    rimColor: { value: new THREE.Color(faction.glow).lerp(new THREE.Color("#ffffff"), 0.35) },
  };
  // A view-dependent rim and a hit flash on every body material, so the figure separates from the dark arena.
  const withRim = <M extends THREE.MeshStandardMaterial>(material: M) => {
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
    materials.push(material);
    return material;
  };

  const ceramic = faction.id === "ascendants" || faction.id === "moon";
  const armor = withRim(
    ceramic
      ? new THREE.MeshPhysicalMaterial({ color: faction.primary, roughness: 0.28, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.15 })
      : new THREE.MeshStandardMaterial({ color: faction.primary, roughness: 0.36, metalness: 0.62 }),
  );
  const cloth = withRim(new THREE.MeshStandardMaterial({ color: faction.secondary, roughness: 0.82, metalness: 0.0 }));
  const trim = withRim(new THREE.MeshStandardMaterial({ color: faction.trim, roughness: 0.28, metalness: 0.88 }));
  const mail = withRim(new THREE.MeshStandardMaterial({ color: shade(faction.secondary, -0.45), roughness: 0.55, metalness: 0.55 }));
  const leather = withRim(new THREE.MeshStandardMaterial({ color: "#2b2520", roughness: 0.78, metalness: 0.05 }));
  const glowMaterial = new THREE.MeshStandardMaterial({ color: "#000000", emissive: faction.glow, emissiveIntensity: 1.8, roughness: 1 });
  materials.push(glowMaterial);
  const dark = new THREE.MeshBasicMaterial({ color: "#050608" });
  materials.push(dark);

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position?: [number, number, number], rotation?: [number, number, number], scale?: [number, number, number]) => {
    const m = new THREE.Mesh(g(geometry), material);
    if (position) m.position.set(...position);
    if (rotation) m.rotation.set(...rotation);
    if (scale) m.scale.set(...scale);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const joint = (parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const hips = joint(body, 0, 0.8);
  const spine = joint(hips, 0, 0.06);
  const chest = joint(spine, 0, 0.2);
  const neck = joint(chest, 0, 0.36);
  const head = joint(neck, 0, 0.06);
  const lShoulder = joint(chest, 0.26, 0.28);
  const lElbow = joint(lShoulder, 0, -0.28);
  const lWrist = joint(lElbow, 0, -0.26);
  const rShoulder = joint(chest, -0.26, 0.28);
  const rElbow = joint(rShoulder, 0, -0.28);
  const rWrist = joint(rElbow, 0, -0.26);
  const lHip = joint(hips, 0.12, -0.04);
  const lKnee = joint(lHip, 0, -0.37);
  const lAnkle = joint(lKnee, 0, -0.35);
  const rHip = joint(hips, -0.12, -0.04);
  const rKnee = joint(rHip, 0, -0.37);
  const rAnkle = joint(rKnee, 0, -0.35);

  // ---------- torso ----------
  mesh(lathe([[0.0, -0.06], [0.16, -0.05], [0.2, 0.04], [0.17, 0.2], [0.0, 0.22]], 18), leather, spine, [0, 0, 0], undefined, [1, 1, 0.78]);
  mesh(new THREE.TorusGeometry(0.185, 0.035, 8, 24), trim, spine, [0, 0.0, 0], [Math.PI / 2, 0, 0], [1, 0.78, 1]);
  // Tassets: a flared skirt of plates.
  mesh(lathe([[0.17, 0.02], [0.2, -0.06], [0.25, -0.22], [0.27, -0.3], [0.2, -0.3]], 16), cloth, hips, [0, 0.02, 0], undefined, [1, 1, 0.82]);
  mesh(new RoundedBoxGeometry(0.2, 0.32, 0.04, 2, 0.015), cloth, hips, [0, -0.13, 0.19]);
  mesh(new RoundedBoxGeometry(0.21, 0.04, 0.05, 1, 0.01), trim, hips, [0, -0.28, 0.195]);
  // Breastplate.
  // Broad, flattened plate that tapers to the waist, with a center ridge and banded abdomen.
  mesh(
    lathe([[0.0, -0.04], [0.17, -0.03], [0.22, 0.06], [0.26, 0.18], [0.27, 0.27], [0.23, 0.33], [0.13, 0.38], [0.0, 0.39]], 28),
    armor,
    chest,
    [0, 0, 0],
    undefined,
    [1.14, 1, 0.68],
  );
  mesh(new RoundedBoxGeometry(0.035, 0.28, 0.04, 1, 0.012), trim, chest, [0, 0.17, 0.175], [-0.12, 0, 0]);
  for (const y of [0.06, 0.13]) {
    mesh(new THREE.TorusGeometry(0.175, 0.022, 6, 28), armor, spine, [0, y, 0], [Math.PI / 2, 0, 0], [1.05, 0.76, 1]);
  }
  mesh(new THREE.TorusGeometry(0.205, 0.018, 6, 24, Math.PI), trim, chest, [0, 0.27, 0.02], [-0.2, 0, 0], [1, 1, 0.75]);
  const gem = mesh(new THREE.OctahedronGeometry(0.045, 0), glowMaterial, chest, [0, 0.16, 0.2]);
  gem.castShadow = false;
  mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.1, 12), leather, neck, [0, 0.0, 0]);

  // ---------- head and helm ----------
  const headRadius = 0.2;
  const eyes = (z: number, y: number, spread = 0.07, w = 0.06) => {
    for (const s of [-1, 1]) {
      const eye = mesh(new THREE.BoxGeometry(w, 0.022, 0.02), glowMaterial, head, [s * spread, y, z]);
      eye.castShadow = false;
    }
  };
  // Great helm: a turned shell with a brow band, a face ridge and a recessed glowing slit.
  const helmShell = () => {
    mesh(lathe([[0.0, 0.43], [0.1, 0.42], [0.17, 0.38], [0.205, 0.31], [0.215, 0.2], [0.21, 0.1], [0.19, 0.02], [0.15, -0.02], [0.0, -0.02]], 28), armor, head, [0, 0, 0], undefined, [1, 1, 1.08]);
    mesh(new THREE.TorusGeometry(0.216, 0.016, 8, 40), trim, head, [0, 0.255, 0], [Math.PI / 2, 0, 0], [1, 1.08, 1]);
    mesh(new RoundedBoxGeometry(0.03, 0.15, 0.03, 1, 0.01), trim, head, [0, 0.105, 0.226]);
    mesh(new THREE.BoxGeometry(0.24, 0.044, 0.012), dark, head, [0, 0.205, 0.229]).castShadow = false;
    mesh(new THREE.BoxGeometry(0.19, 0.011, 0.006), glowMaterial, head, [0, 0.205, 0.236]).castShadow = false;
  };
  switch (faction.helm) {
    case "hood": {
      mesh(new THREE.SphereGeometry(headRadius * 1.12, 24, 18), cloth, head, [0, 0.2, -0.01], undefined, [1, 1.12, 1.08]);
      mesh(new THREE.ConeGeometry(0.12, 0.24, 12), cloth, head, [0, 0.4, -0.12], [-0.9, 0, 0]);
      mesh(new THREE.CircleGeometry(0.15, 24), dark, head, [0, 0.18, 0.212], undefined, [1, 1.2, 1]).castShadow = false;
      eyes(0.215, 0.2, 0.06, 0.045);
      mesh(new THREE.TorusGeometry(0.2, 0.02, 6, 24, Math.PI), trim, head, [0, 0.19, 0.08], [0, 0, 0], [1.05, 1.25, 1]);
      break;
    }
    case "crest": {
      helmShell();
      const fin = new THREE.Shape();
      fin.moveTo(0, 0);
      fin.quadraticCurveTo(-0.05, 0.22, -0.32, 0.18);
      fin.quadraticCurveTo(-0.12, 0.12, 0.08, -0.02);
      fin.closePath();
      mesh(new THREE.ExtrudeGeometry(fin, { depth: 0.03, bevelEnabled: false }), trim, head, [-0.015, 0.36, 0.1], [0, Math.PI / 2, 0]);
      break;
    }
    case "halo": {
      helmShell();
      const halo = mesh(new THREE.TorusGeometry(0.27, 0.016, 8, 48), glowMaterial, head, [0, 0.3, -0.16], [0.25, 0, 0]);
      halo.castShadow = false;
      mesh(new THREE.OctahedronGeometry(0.05, 0), glowMaterial, head, [0, 0.36, 0.17], undefined, [0.7, 1.4, 0.7]).castShadow = false;
      break;
    }
    case "crown": {
      helmShell();
      const crescent = mesh(new THREE.TorusGeometry(0.2, 0.03, 8, 32, Math.PI * 1.25), trim, head, [0, 0.42, -0.02], [0, 0, Math.PI * -0.125]);
      crescent.scale.set(1, 0.9, 1);
      break;
    }
    case "visor": {
      mesh(new RoundedBoxGeometry(0.38, 0.4, 0.38, 3, 0.09), armor, head, [0, 0.21, 0]);
      mesh(new THREE.BoxGeometry(0.3, 0.045, 0.03), glowMaterial, head, [0, 0.24, 0.19]).castShadow = false;
      mesh(new THREE.BoxGeometry(0.045, 0.14, 0.03), glowMaterial, head, [0, 0.16, 0.19]).castShadow = false;
      mesh(new RoundedBoxGeometry(0.06, 0.2, 0.42, 2, 0.02), trim, head, [0, 0.42, 0]);
      break;
    }
    case "horned": {
      helmShell();
      for (const s of [-1, 1]) {
        const horn = mesh(new THREE.ConeGeometry(0.05, 0.3, 10), trim, head, [s * 0.2, 0.34, -0.02], [0, 0, s * -0.9]);
        horn.scale.set(1, 1, 1);
      }
      break;
    }
    default: {
      helmShell();
      mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 24, Math.PI), trim, head, [0, 0.22, 0], [0, Math.PI / 2, 0], [1, 1.1, 1]);
    }
  }

  // ---------- arms ----------
  const bulk = faction.bulk;
  for (const [shoulder, elbow, wrist, side] of [
    [lShoulder, lElbow, lWrist, 1],
    [rShoulder, rElbow, rWrist, -1],
  ] as const) {
    // Layered pauldrons.
    mesh(new THREE.SphereGeometry(0.15 * bulk, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), armor, shoulder, [side * 0.03, 0.02, 0], [0, 0, side * -0.35], [1.15, 0.85, 1.05]);
    mesh(new THREE.SphereGeometry(0.135 * bulk, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), trim, shoulder, [side * 0.05, -0.05, 0], [0, 0, side * -0.45], [1.15, 0.7, 1.0]);
    mesh(new THREE.CapsuleGeometry(0.066, 0.16, 4, 10), mail, shoulder, [0, -0.14, 0]);
    mesh(new THREE.SphereGeometry(0.07, 12, 10), trim, elbow, [0, 0, 0]);
    mesh(lathe([[0.062, 0.0], [0.07, -0.08], [0.085, -0.2], [0.1, -0.24], [0.09, -0.26], [0.0, -0.26]], 14), armor, elbow, [0, 0, 0]);
    mesh(new RoundedBoxGeometry(0.11, 0.12, 0.1, 2, 0.03), leather, wrist, [0, -0.05, 0.0]);
  }

  // ---------- legs ----------
  for (const [hip, knee, ankle] of [
    [lHip, lKnee, lAnkle],
    [rHip, rKnee, rAnkle],
  ] as const) {
    mesh(new THREE.CapsuleGeometry(0.09, 0.2, 4, 10), mail, hip, [0, -0.18, 0]);
    mesh(new THREE.SphereGeometry(0.075, 12, 10), trim, knee, [0, 0, 0.03], undefined, [1, 1, 0.9]);
    mesh(lathe([[0.075, 0.02], [0.09, -0.08], [0.095, -0.18], [0.08, -0.3], [0.0, -0.32]], 14), armor, knee, [0, 0, 0], undefined, [1, 1, 0.9]);
    mesh(new RoundedBoxGeometry(0.14, 0.1, 0.26, 2, 0.04), leather, ankle, [0, -0.02, 0.05]);
  }

  // ---------- cape ----------
  let cape: THREE.Mesh | null = null;
  let capeBase: Float32Array | null = null;
  if (faction.cape) {
    const capeGeometry = g(new THREE.PlaneGeometry(0.56, 1.0, 6, 12));
    capeGeometry.translate(0, -0.5, 0);
    capeBase = Float32Array.from(capeGeometry.attributes.position.array as Float32Array);
    const capeMaterial = withRim(new THREE.MeshStandardMaterial({ color: faction.secondary, roughness: 0.9, side: THREE.DoubleSide }));
    cape = new THREE.Mesh(capeGeometry, capeMaterial);
    cape.position.set(0, 0.32, -0.19);
    cape.castShadow = true;
    chest.add(cape);
    mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.56, 8), trim, chest, [0, 0.32, -0.18], [0, 0, Math.PI / 2]);
  }

  // ---------- weapon (held in the right hand; blade along the hand's +z) ----------
  const weapon = new THREE.Group();
  rWrist.add(weapon);
  weapon.position.set(0, -0.06, 0);
  const weaponTip = new THREE.Object3D();
  const shaft = (from: number, to: number, r = 0.025, material: THREE.Material = leather) => {
    const s = mesh(new THREE.CylinderGeometry(r, r, to - from, 10), material, weapon, [0, 0, (from + to) / 2], [Math.PI / 2, 0, 0]);
    return s;
  };
  const bladeShape = (length: number, width: number, curve = 0) => {
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, 0);
    shape.lineTo(width / 2, 0);
    shape.quadraticCurveTo(width / 2 + curve, length * 0.6, curve * 0.5, length);
    shape.quadraticCurveTo(-width / 2 + curve * 0.3, length * 0.6, -width / 2, 0);
    return shape;
  };
  const blade = (length: number, width: number, z: number, material: THREE.Material, curve = 0, thickness = 0.02) => {
    const geometry = new THREE.ExtrudeGeometry(bladeShape(length, width, curve), { depth: thickness, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 });
    geometry.translate(0, 0, -thickness / 2);
    return mesh(geometry, material, weapon, [0, 0, z], [Math.PI / 2, 0, 0]);
  };
  const edgeGlow = glowMaterial;
  switch (faction.weapon) {
    case "staff": {
      shaft(-0.55, 1.0, 0.024);
      mesh(new THREE.TorusGeometry(0.11, 0.018, 8, 24), trim, weapon, [0, 0, 1.05]);
      mesh(new THREE.TorusGeometry(0.075, 0.014, 8, 24), trim, weapon, [0, 0, 1.05], [0, Math.PI / 2, 0]);
      mesh(new THREE.OctahedronGeometry(0.07, 0), edgeGlow, weapon, [0, 0, 1.05], undefined, [0.8, 0.8, 1.4]).castShadow = false;
      weaponTip.position.set(0, 0, 1.05);
      break;
    }
    case "glaive": {
      shaft(-0.5, 0.85, 0.022, trim);
      blade(0.5, 0.12, 0.83, armor, 0.12, 0.025);
      mesh(new THREE.BoxGeometry(0.008, 0.008, 0.42), edgeGlow, weapon, [0.07, 0, 1.06]).castShadow = false;
      weaponTip.position.set(0.05, 0, 1.3);
      break;
    }
    case "starblade": {
      shaft(-0.12, 0.08, 0.026);
      mesh(new RoundedBoxGeometry(0.28, 0.05, 0.05, 1, 0.015), trim, weapon, [0, 0, 0.09]);
      blade(0.82, 0.1, 0.11, armor, 0, 0.022);
      mesh(new THREE.BoxGeometry(0.01, 0.006, 0.7), edgeGlow, weapon, [0, 0.0, 0.48]).castShadow = false;
      mesh(new THREE.OctahedronGeometry(0.045, 0), edgeGlow, weapon, [0, 0, 0.09]).castShadow = false;
      weaponTip.position.set(0, 0, 0.9);
      break;
    }
    case "crescent": {
      shaft(-0.18, 0.32, 0.022, trim);
      const crescent = new THREE.Shape();
      crescent.absarc(0, 0, 0.36, Math.PI * 0.15, Math.PI * 0.85, false);
      crescent.absarc(0, -0.1, 0.3, Math.PI * 0.8, Math.PI * 0.2, true);
      crescent.closePath();
      const cg = new THREE.ExtrudeGeometry(crescent, { depth: 0.02, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 });
      mesh(cg, armor, weapon, [0, 0, 0.16], [Math.PI / 2, 0, 0]);
      mesh(new THREE.TorusGeometry(0.33, 0.006, 6, 32, Math.PI * 0.7), edgeGlow, weapon, [0, 0, 0.16], [Math.PI / 2, 0, Math.PI * 0.15]).castShadow = false;
      weaponTip.position.set(0, 0, 0.5);
      break;
    }
    case "hammer": {
      shaft(-0.3, 0.72, 0.03);
      mesh(new RoundedBoxGeometry(0.4, 0.22, 0.24, 3, 0.04), armor, weapon, [0, 0, 0.8]);
      for (const x of [-0.12, 0.12]) mesh(new THREE.BoxGeometry(0.03, 0.235, 0.255), trim, weapon, [x, 0, 0.8]);
      mesh(new THREE.BoxGeometry(0.02, 0.02, 0.26), edgeGlow, weapon, [0, 0.115, 0.8]).castShadow = false;
      weaponTip.position.set(0, 0, 0.82);
      break;
    }
    case "halberd": {
      shaft(-0.55, 1.0, 0.024);
      const axe = new THREE.Shape();
      axe.moveTo(0, -0.12);
      axe.quadraticCurveTo(0.3, -0.18, 0.3, 0.02);
      axe.quadraticCurveTo(0.3, 0.2, 0, 0.14);
      axe.closePath();
      mesh(new THREE.ExtrudeGeometry(axe, { depth: 0.02, bevelEnabled: false }), armor, weapon, [0, 0.01, 0.86], [Math.PI / 2, Math.PI / 2, 0]);
      mesh(new THREE.ConeGeometry(0.035, 0.24, 8), trim, weapon, [0, 0, 1.1], [Math.PI / 2, 0, 0]);
      mesh(new THREE.SphereGeometry(0.035, 8, 8), edgeGlow, weapon, [0, 0, 0.98]).castShadow = false;
      weaponTip.position.set(0, 0, 1.2);
      break;
    }
    default: {
      shaft(-0.12, 0.08, 0.024);
      mesh(new RoundedBoxGeometry(0.24, 0.045, 0.045, 1, 0.012), trim, weapon, [0, 0, 0.09]);
      blade(0.74, 0.085, 0.11, armor, 0, 0.02);
      mesh(new THREE.BoxGeometry(0.008, 0.006, 0.6), edgeGlow, weapon, [0, 0, 0.44]).castShadow = false;
      weaponTip.position.set(0, 0, 0.8);
    }
  }
  weapon.add(weaponTip);

  // Off-hand focus point (projectiles leave from here) and Celestial orbiting crystals.
  const offHand = new THREE.Object3D();
  offHand.position.set(0, -0.1, 0.06);
  lWrist.add(offHand);
  const orbiters: THREE.Object3D[] = [];
  if (faction.id === "celestials" || faction.id === "order") {
    for (let k = 0; k < 3; k++) {
      const o = mesh(new THREE.OctahedronGeometry(0.04, 0), glowMaterial, root, [0, 1.3, 0], undefined, [0.7, 1.4, 0.7]);
      o.castShadow = false;
      orbiters.push(o);
    }
  }

  const chestAnchor = new THREE.Object3D();
  chestAnchor.position.set(0, 0.18, 0.1);
  chest.add(chestAnchor);

  function updateCape(time: number, sway: number, lean: number) {
    if (!cape || !capeBase) return;
    const position = cape.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      const bx = capeBase[i * 3];
      const by = capeBase[i * 3 + 1];
      const t = -by; // 0 at the shoulders, 1 at the hem
      const flutter = Math.sin(time * 3.2 + by * 5 + bx * 4) * 0.025 * t;
      const back = -(0.06 + Math.abs(sway) * 0.35 + lean * 0.25) * t * t;
      position.setZ(i, back + flutter);
      position.setX(i, bx * (1 + 0.12 * t) + Math.sin(time * 2.1 + by * 3) * 0.015 * t);
    }
    position.needsUpdate = true;
    cape.geometry.computeVertexNormals();
  }

  return {
    root,
    body,
    joints: { hips, spine, chest, neck, head, lShoulder, lElbow, lWrist, rShoulder, rElbow, rWrist, lHip, lKnee, lAnkle, rHip, rKnee, rAnkle },
    weaponTip,
    offHand,
    chestAnchor,
    uniforms,
    glowMaterials: [glowMaterial],
    orbiters,
    updateCape,
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
