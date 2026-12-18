// The one arena: a raised circular stone dais under a night sky, ringed by pillars, braziers, tiered crowd
// silhouettes and gothic arches, with an empty throne and the title crown behind. Built from authored profiles.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createRng } from "@/lib/arena/prng";
import { bannerTexture, daisTextures, glowTexture, stoneTexture } from "./textures";

export interface ArenaQuality {
  crowd: number;
  braziers: number;
  shadows: boolean;
}

export interface ArenaSet {
  group: THREE.Group;
  /** Advance cosmetic motion (flames, banners, crowd, runes). `excitement` 0..1 from the fight. */
  update(time: number, excitement: number, crownGlow: number): void;
  setBanners(left: BannerSpec, right: BannerSpec): void;
  dispose(): void;
}

export interface BannerSpec {
  primary: string;
  secondary: string;
  trim: string;
  sigil: string;
}

const P = (x: number, y: number) => new THREE.Vector2(x, y);

export function buildArena(quality: ArenaQuality): ArenaSet {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(item: T) => {
    disposables.push(item);
    return item;
  };

  // ---------- sky ----------
  const skyMaterial = keep(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color("#05070d") },
        mid: { value: new THREE.Color("#0f1c2b") },
        horizon: { value: new THREE.Color("#22364a") },
      },
      vertexShader: `varying vec3 vPos; void main(){ vPos = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; varying vec3 vPos;
        void main(){ float h = clamp(vPos.y, -0.2, 1.0);
          vec3 c = mix(horizon, mid, smoothstep(-0.05, 0.25, h));
          c = mix(c, top, smoothstep(0.25, 0.9, h));
          gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(80, 32, 16)), skyMaterial);
  group.add(sky);

  const rng = createRng("arena-stars");
  const starPositions: number[] = [];
  for (let i = 0; i < 900; i++) {
    const theta = rng.next() * Math.PI * 2;
    const phi = Math.acos(0.08 + rng.next() * 0.9);
    const r = 70;
    starPositions.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
  }
  const starGeometry = keep(new THREE.BufferGeometry());
  starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(starPositions, 3));
  const glow = keep(glowTexture(64, 0.1));
  const stars = new THREE.Points(
    starGeometry,
    keep(new THREE.PointsMaterial({ size: 0.45, map: glow, transparent: true, depthWrite: false, color: "#cfd8ff", fog: false, blending: THREE.AdditiveBlending })),
  );
  group.add(stars);

  const moon = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glow, color: "#dfe8ff", fog: false, depthWrite: false })));
  moon.position.set(-26, 30, -52);
  moon.scale.setScalar(9);
  group.add(moon);
  const moonHalo = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glow, color: "#5f7fae", fog: false, depthWrite: false, opacity: 0.45, blending: THREE.AdditiveBlending })));
  moonHalo.position.copy(moon.position);
  moonHalo.scale.setScalar(30);
  group.add(moonHalo);

  // ---------- materials ----------
  const dais = daisTextures(quality.crowd > 200 ? 1024 : 512);
  keep(dais.map);
  keep(dais.bump);
  const daisTop = keep(new THREE.MeshStandardMaterial({ map: dais.map, bumpMap: dais.bump, bumpScale: 1.4, roughness: 0.86, metalness: 0.05 }));
  const stone = keep(new THREE.MeshStandardMaterial({ map: keep(stoneTexture("walls", [62, 66, 74], 512, 3)), roughness: 0.92, color: "#9aa3ae" }));
  const darkStone = keep(new THREE.MeshStandardMaterial({ map: keep(stoneTexture("steps", [44, 47, 54], 512, 4)), roughness: 0.95, color: "#7f8792" }));
  const bronze = keep(new THREE.MeshStandardMaterial({ color: "#b99a63", metalness: 0.85, roughness: 0.32 }));
  const gold = keep(new THREE.MeshStandardMaterial({ color: "#e2bf6e", metalness: 0.9, roughness: 0.22, emissive: "#3a2508", emissiveIntensity: 0.4 }));

  // ---------- ground and dais ----------
  const floor = new THREE.Mesh(keep(new THREE.CircleGeometry(30, 64)), darkStone);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.62;
  floor.receiveShadow = true;
  group.add(floor);

  const daisSide = new THREE.Mesh(
    keep(new THREE.LatheGeometry([P(5.35, -0.62), P(5.35, -0.5), P(4.75, -0.48), P(4.68, -0.08), P(4.6, 0)], 96)),
    stone,
  );
  daisSide.receiveShadow = true;
  daisSide.castShadow = true;
  group.add(daisSide);
  const top = new THREE.Mesh(keep(new THREE.CircleGeometry(4.6, 96)), daisTop);
  top.rotation.x = -Math.PI / 2;
  top.receiveShadow = true;
  group.add(top);
  const rim = new THREE.Mesh(keep(new THREE.TorusGeometry(4.63, 0.06, 10, 128)), bronze);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.02;
  group.add(rim);
  const lowerRim = new THREE.Mesh(keep(new THREE.TorusGeometry(5.3, 0.045, 8, 128)), bronze);
  lowerRim.rotation.x = Math.PI / 2;
  lowerRim.position.y = -0.5;
  group.add(lowerRim);
  // Inlaid center seal.
  const seal = new THREE.Mesh(keep(new THREE.RingGeometry(0.62, 0.7, 64)), bronze);
  seal.rotation.x = -Math.PI / 2;
  seal.position.y = 0.004;
  group.add(seal);
  const runeMaterial = keep(new THREE.MeshBasicMaterial({ color: "#4fd1c5", transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
  const runeRing = new THREE.Mesh(keep(new THREE.RingGeometry(3.86, 3.98, 128)), runeMaterial);
  runeRing.rotation.x = -Math.PI / 2;
  runeRing.position.y = 0.006;
  group.add(runeRing);

  // ---------- pillars and back wall with gothic arches ----------
  const pillarGeometry = keep(
    new THREE.LatheGeometry(
      [P(0, 0), P(0.55, 0), P(0.55, 0.22), P(0.44, 0.3), P(0.4, 0.5), P(0.37, 3.2), P(0.34, 5.6), P(0.44, 5.75), P(0.56, 5.95), P(0.56, 6.15), P(0, 6.15)],
      20,
    ),
  );
  const pillarCount = 12;
  const pillarRadius = 9.4;
  for (let k = 0; k < pillarCount; k++) {
    const a = (k / pillarCount) * Math.PI * 2 + Math.PI / pillarCount;
    // Keep the camera side open.
    if (Math.sin(a) > 0.55) continue;
    const pillar = new THREE.Mesh(pillarGeometry, stone);
    pillar.position.set(Math.cos(a) * pillarRadius, -0.62, Math.sin(a) * pillarRadius);
    pillar.castShadow = quality.shadows;
    pillar.receiveShadow = true;
    group.add(pillar);
  }

  // Arched wall panel: a slab with a pointed-arch opening, extruded.
  const panelShape = new THREE.Shape();
  const w = 4.2;
  const h = 9;
  panelShape.moveTo(-w / 2, 0);
  panelShape.lineTo(w / 2, 0);
  panelShape.lineTo(w / 2, h);
  panelShape.lineTo(-w / 2, h);
  panelShape.closePath();
  const hole = new THREE.Path();
  const ow = 1.35;
  const oh = 4.6;
  hole.moveTo(-ow, 1.2);
  hole.lineTo(ow, 1.2);
  hole.lineTo(ow, oh);
  hole.quadraticCurveTo(ow, oh + 1.6, 0, oh + 2.4);
  hole.quadraticCurveTo(-ow, oh + 1.6, -ow, oh);
  hole.closePath();
  panelShape.holes.push(hole);
  const panelGeometry = keep(new THREE.ExtrudeGeometry(panelShape, { depth: 0.8, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 }));
  panelGeometry.translate(0, 0, -0.4);
  const wallRadius = 15.5;
  const panels = 15;
  for (let k = 0; k < panels; k++) {
    const a = Math.PI + (k / (panels - 1)) * Math.PI; // back half: angles PI..2PI (negative z)
    const panel = new THREE.Mesh(panelGeometry, stone);
    panel.position.set(Math.cos(a) * wallRadius, -0.62, Math.sin(a) * wallRadius);
    panel.lookAt(0, -0.62, 0);
    panel.receiveShadow = true;
    group.add(panel);
  }
  // A soft glow behind the arches so the openings read against the sky.
  const backGlow = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(17.5, 17.5, 10, 48, 1, true, Math.PI * 0.5, Math.PI)),
    keep(new THREE.MeshBasicMaterial({ color: "#1d3346", side: THREE.BackSide, fog: false, transparent: true, opacity: 0.55 })),
  );
  backGlow.position.y = 4;
  group.add(backGlow);

  // ---------- tiered crowd ----------
  // Stepped seating rings around the back half (lathe sectors: x = r·sinφ, z = r·cosφ, so φ ∈ [0.62π, 1.38π] is z < 0).
  const TIER_START = Math.PI * 0.62;
  const TIER_SPAN = Math.PI * 0.76;
  const tierTop = (tier: number) => -0.62 + 0.55 * (tier + 1);
  for (let tier = 0; tier < 3; tier++) {
    const inner = 10.4 + tier * 1.25;
    const outer = inner + 1.25;
    const tierMesh = new THREE.Mesh(
      keep(new THREE.LatheGeometry([P(inner, -0.62), P(inner, tierTop(tier)), P(outer, tierTop(tier)), P(outer, -0.62)], 64, TIER_START, TIER_SPAN)),
      darkStone,
    );
    tierMesh.receiveShadow = true;
    group.add(tierMesh);
  }
  const body = new THREE.CapsuleGeometry(0.2, 0.42, 4, 8);
  body.translate(0, 0.42, 0);
  const head = new THREE.SphereGeometry(0.15, 10, 8);
  head.translate(0, 0.92, 0);
  const crowdGeometry = keep(mergeGeometries([body, head])!);
  body.dispose();
  head.dispose();
  const crowdMaterial = keep(new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.9 }));
  const crowd = new THREE.InstancedMesh(crowdGeometry, crowdMaterial, quality.crowd);
  const crowdRng = createRng("crowd");
  const crowdBase: { x: number; y: number; z: number; phase: number; lean: number }[] = [];
  const palette = ["#2a3142", "#352c3a", "#24323a", "#3b3226", "#2c2c34", "#3a2a2a"];
  const m = new THREE.Matrix4();
  for (let i = 0; i < quality.crowd; i++) {
    const tier = i % 3;
    const phi = TIER_START + 0.03 + crowdRng.next() * (TIER_SPAN - 0.06);
    const r = 10.4 + tier * 1.25 + 0.3 + crowdRng.next() * 0.65;
    const x = Math.sin(phi) * r;
    const z = Math.cos(phi) * r;
    const y = tierTop(tier);
    crowdBase.push({ x, y, z, phase: crowdRng.next() * Math.PI * 2, lean: crowdRng.next() });
    crowd.setColorAt(i, new THREE.Color(palette[crowdRng.int(0, palette.length - 1)]).multiplyScalar(0.75 + crowdRng.next() * 0.5));
    m.makeTranslation(x, y, z);
    crowd.setMatrixAt(i, m);
  }
  crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(crowd);

  // ---------- throne and title crown ----------
  const throne = new THREE.Group();
  throne.position.set(0, -0.62, -8.3);
  const stepMaterial = stone;
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(keep(new RoundedBoxGeometry(4.6 - s * 0.9, 0.36, 2.4 - s * 0.45, 2, 0.05)), stepMaterial);
    step.position.y = 0.18 + s * 0.36;
    step.receiveShadow = true;
    step.castShadow = quality.shadows;
    throne.add(step);
  }
  const seatMaterial = keep(new THREE.MeshStandardMaterial({ color: "#3b2a22", roughness: 0.7, metalness: 0.2 }));
  const seat = new THREE.Mesh(keep(new RoundedBoxGeometry(1.5, 0.5, 1.1, 3, 0.08)), seatMaterial);
  seat.position.y = 1.35;
  throne.add(seat);
  const backShape = new THREE.Shape();
  backShape.moveTo(-0.8, 0);
  backShape.lineTo(0.8, 0);
  backShape.lineTo(0.8, 2.1);
  backShape.quadraticCurveTo(0.6, 2.9, 0, 3.5);
  backShape.quadraticCurveTo(-0.6, 2.9, -0.8, 2.1);
  backShape.closePath();
  const back = new THREE.Mesh(keep(new THREE.ExtrudeGeometry(backShape, { depth: 0.25, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05 })), seatMaterial);
  back.position.set(0, 1.3, -0.6);
  throne.add(back);
  const trimBack = new THREE.Mesh(keep(new THREE.TorusGeometry(0.45, 0.04, 8, 32)), gold);
  trimBack.position.set(0, 3.6, -0.3);
  throne.add(trimBack);
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(keep(new RoundedBoxGeometry(0.22, 0.5, 1.1, 2, 0.06)), gold);
    arm.position.set(side * 0.82, 1.7, 0);
    throne.add(arm);
  }
  // Crown floating above the seat.
  const crown = new THREE.Group();
  const band = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.34, 0.3, 0.2, 32, 1, true)), gold);
  crown.add(band);
  const spike = keep(new THREE.ConeGeometry(0.06, 0.24, 8));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const s = new THREE.Mesh(spike, gold);
    s.position.set(Math.cos(a) * 0.32, 0.2, Math.sin(a) * 0.32);
    crown.add(s);
  }
  const crownGlowMaterial = keep(new THREE.SpriteMaterial({ map: glow, color: "#ffcf73", blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
  const crownGlow = new THREE.Sprite(crownGlowMaterial);
  crownGlow.scale.setScalar(2.2);
  crown.add(crownGlow);
  crown.position.set(0, 2.25, 0);
  throne.add(crown);
  const crownLight = new THREE.PointLight("#ffcf73", 3, 6, 2);
  crownLight.position.set(0, 2.6, 0.6);
  throne.add(crownLight);
  group.add(throne);

  // ---------- braziers ----------
  const bowl = keep(new THREE.LatheGeometry([P(0, 0.0), P(0.18, 0.02), P(0.34, 0.16), P(0.4, 0.3), P(0.36, 0.32), P(0.0, 0.2)], 24));
  const leg = keep(new THREE.CylinderGeometry(0.035, 0.05, 1.1, 6));
  const flameMaterial = keep(new THREE.SpriteMaterial({ map: glow, color: "#ff9a3c", blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const coreMaterial = keep(new THREE.SpriteMaterial({ map: glow, color: "#ffe2a0", blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const braziers: { flames: THREE.Sprite[]; light: THREE.PointLight | null; phase: number }[] = [];
  const brazierAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  brazierAngles.forEach((a, index) => {
    const g = new THREE.Group();
    g.position.set(Math.cos(a) * 5.9, -0.62, Math.sin(a) * 5.9);
    for (let k = 0; k < 3; k++) {
      const l = new THREE.Mesh(leg, bronze);
      const la = (k / 3) * Math.PI * 2;
      l.position.set(Math.cos(la) * 0.18, 0.55, Math.sin(la) * 0.18);
      l.rotation.set(Math.sin(la) * 0.18, 0, -Math.cos(la) * 0.18);
      g.add(l);
    }
    const b = new THREE.Mesh(bowl, bronze);
    b.position.y = 1.05;
    g.add(b);
    const flames: THREE.Sprite[] = [];
    for (let k = 0; k < 3; k++) {
      const f = new THREE.Sprite(k === 2 ? coreMaterial : flameMaterial);
      f.position.y = 1.45 + k * 0.08;
      g.add(f);
      flames.push(f);
    }
    let light: THREE.PointLight | null = null;
    if (index < quality.braziers) {
      light = new THREE.PointLight("#ff9a4a", 6, 9, 2);
      light.position.y = 1.7;
      g.add(light);
    }
    braziers.push({ flames, light, phase: index * 1.7 });
    group.add(g);
  });

  // ---------- banners ----------
  const bannerGeometry = keep(new THREE.PlaneGeometry(1.1, 2.6, 4, 10));
  bannerGeometry.translate(0, -1.3, 0);
  const bannerBase = Float32Array.from(bannerGeometry.attributes.position.array as Float32Array);
  const bannerMaterials: THREE.MeshStandardMaterial[] = [];
  const bannerMeshes: THREE.Mesh[] = [];
  const bannerSpots: [number, number, number, number][] = [
    // x, y, z, facing angle
    [-7.6, 5.1, -4.6, 0.75],
    [7.6, 5.1, -4.6, -0.75],
    [-3.2, 5.6, -8.9, 0.1],
    [3.2, 5.6, -8.9, -0.1],
  ];
  bannerSpots.forEach(([x, y, z, ry], index) => {
    const material = keep(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85, transparent: true, alphaTest: 0.5 }));
    bannerMaterials.push(material);
    const geometry = index === 0 ? bannerGeometry : keep(bannerGeometry.clone());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = false;
    group.add(mesh);
    bannerMeshes.push(mesh);
    const pole = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.035, 0.035, 1.4, 6)), bronze);
    pole.rotation.z = Math.PI / 2;
    pole.position.set(x, y + 0.05, z);
    pole.rotation.y = ry;
    group.add(pole);
  });

  let bannerTextures: THREE.Texture[] = [];
  function setBanners(left: BannerSpec, right: BannerSpec) {
    for (const texture of bannerTextures) texture.dispose();
    const l = bannerTexture(left.primary, left.secondary, left.trim, left.sigil);
    const r = bannerTexture(right.primary, right.secondary, right.trim, right.sigil);
    bannerTextures = [l, r];
    bannerMaterials.forEach((material, index) => {
      material.map = index % 2 === 0 ? l : r;
      material.needsUpdate = true;
    });
  }

  function update(time: number, excitement: number, crownLevel: number) {
    // Flames.
    braziers.forEach(({ flames, light, phase }) => {
      flames.forEach((flame, k) => {
        const flicker = 0.85 + 0.15 * Math.sin(time * (9 + k * 3) + phase) + 0.08 * Math.sin(time * 23 + phase * 2);
        flame.scale.set((k === 2 ? 0.45 : 0.75) * flicker, (k === 2 ? 0.7 : 1.15) * flicker, 1);
        flame.position.y = 1.45 + k * 0.08 + 0.04 * Math.sin(time * 7 + k);
      });
      if (light) light.intensity = 5 + 1.4 * Math.sin(time * 11 + phase) + 0.6 * Math.sin(time * 27 + phase);
    });
    // Banners ripple.
    bannerMeshes.forEach((mesh, index) => {
      const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < position.count; i++) {
        const bx = bannerBase[i * 3];
        const by = bannerBase[i * 3 + 1];
        const depth = -by / 2.6;
        position.setZ(i, Math.sin(time * 1.6 + by * 1.8 + bx * 1.2 + index) * 0.09 * depth + Math.sin(time * 0.7 + index) * 0.05 * depth);
      }
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    });
    // Crowd sways, and rises with the action.
    for (let i = 0; i < crowdBase.length; i++) {
      const c = crowdBase[i];
      const bob = Math.max(0, Math.sin(time * (2 + excitement * 5) + c.phase)) * (0.02 + excitement * 0.16 * c.lean);
      m.makeTranslation(c.x, c.y + bob, c.z);
      crowd.setMatrixAt(i, m);
    }
    crowd.instanceMatrix.needsUpdate = true;
    runeMaterial.opacity = 0.18 + 0.1 * Math.sin(time * 1.3) + excitement * 0.25;
    crownGlowMaterial.opacity = 0.35 + crownLevel * 0.65 + 0.06 * Math.sin(time * 2);
    crownLight.intensity = 2 + crownLevel * 10;
    crown.rotation.y = time * 0.35;
    crown.position.y = 2.25 + 0.06 * Math.sin(time * 1.2);
  }

  return {
    group,
    update,
    setBanners,
    dispose() {
      for (const texture of bannerTextures) texture.dispose();
      for (const item of disposables) item.dispose();
      crowd.dispose();
    },
  };
}
