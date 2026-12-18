// Builds a tiny synthetic rigged character (Mixamo bone names, one skinned mesh, one clip per arena role) and
// compresses it through the same pipeline as generated characters. It exists only to test the model path (loader,
// skinning, clip blending, contact timing, anchors) without spending Meshy credits. Marked "fixture": it is only
// used locally with ?arenaFixtures, never in a production build.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-fixture-model.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, prune } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const ROOT = new URL("../", import.meta.url);
const OUT = new URL("public/arena/models/fixture-celestials.glb", ROOT);
const MANIFEST = new URL("public/arena/models/manifest.json", ROOT);

const doc = new Document();
const buffer = doc.createBuffer();
type V3 = [number, number, number];

// ---------- skeleton (bind pose: standing, arms down, facing +Z, right side at −X) ----------
const bones: { name: string; parent: string | null; t: V3 }[] = [
  { name: "Hips", parent: null, t: [0, 0.95, 0] },
  { name: "Spine", parent: "Hips", t: [0, 0.1, 0] },
  { name: "Spine1", parent: "Spine", t: [0, 0.12, 0] },
  { name: "Spine2", parent: "Spine1", t: [0, 0.12, 0] },
  { name: "Neck", parent: "Spine2", t: [0, 0.16, 0] },
  { name: "Head", parent: "Neck", t: [0, 0.08, 0] },
  { name: "LeftArm", parent: "Spine2", t: [0.22, 0.12, 0] },
  { name: "LeftForeArm", parent: "LeftArm", t: [0, -0.28, 0] },
  { name: "LeftHand", parent: "LeftForeArm", t: [0, -0.25, 0] },
  { name: "RightArm", parent: "Spine2", t: [-0.22, 0.12, 0] },
  { name: "RightForeArm", parent: "RightArm", t: [0, -0.28, 0] },
  { name: "RightHand", parent: "RightForeArm", t: [0, -0.25, 0] },
  { name: "LeftUpLeg", parent: "Hips", t: [0.1, -0.05, 0] },
  { name: "LeftLeg", parent: "LeftUpLeg", t: [0, -0.43, 0] },
  { name: "LeftFoot", parent: "LeftLeg", t: [0, -0.42, 0] },
  { name: "RightUpLeg", parent: "Hips", t: [-0.1, -0.05, 0] },
  { name: "RightLeg", parent: "RightUpLeg", t: [0, -0.43, 0] },
  { name: "RightFoot", parent: "RightLeg", t: [0, -0.42, 0] },
];
const nodes = new Map<string, Node>();
const world = new Map<string, V3>();
for (const bone of bones) {
  const node = doc.createNode(bone.name).setTranslation(bone.t);
  nodes.set(bone.name, node);
  const p = bone.parent ? world.get(bone.parent)! : ([0, 0, 0] as V3);
  world.set(bone.name, [p[0] + bone.t[0], p[1] + bone.t[1], p[2] + bone.t[2]]);
  if (bone.parent) nodes.get(bone.parent)!.addChild(node);
}

// ---------- skinned mesh: one box per bone, rigidly weighted ----------
const positions: number[] = [];
const normals: number[] = [];
const joints: number[] = [];
const weights: number[] = [];
const indices: number[] = [];
const box = (center: V3, size: V3, joint: number) => {
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = size.map((v) => v / 2) as V3;
  const faces: [V3, V3[]][] = [
    [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
    [[-1, 0, 0], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]]],
    [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]]],
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
  ];
  for (const [n, corners] of faces) {
    const base = positions.length / 3;
    for (const c of corners) {
      positions.push(cx + c[0] * sx, cy + c[1] * sy, cz + c[2] * sz);
      normals.push(...n);
      joints.push(joint, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
};
const index = (name: string) => bones.findIndex((b) => b.name === name);
const mid = (a: string, b: string): V3 => {
  const p = world.get(a)!;
  const q = world.get(b)!;
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
};
box(mid("Hips", "Spine1"), [0.36, 0.28, 0.22], index("Hips"));
box(mid("Spine1", "Neck"), [0.46, 0.36, 0.26], index("Spine2"));
box([0, world.get("Head")![1] + 0.12, 0], [0.32, 0.32, 0.32], index("Head"));
for (const side of ["Left", "Right"]) {
  box(mid(`${side}Arm`, `${side}ForeArm`), [0.12, 0.3, 0.12], index(`${side}Arm`));
  box(mid(`${side}ForeArm`, `${side}Hand`), [0.13, 0.27, 0.13], index(`${side}ForeArm`));
  const hand = world.get(`${side}Hand`)!;
  box([hand[0], hand[1] - 0.06, hand[2]], [0.12, 0.12, 0.12], index(`${side}Hand`));
  box(mid(`${side}UpLeg`, `${side}Leg`), [0.16, 0.44, 0.16], index(`${side}UpLeg`));
  box(mid(`${side}Leg`, `${side}Foot`), [0.14, 0.43, 0.14], index(`${side}Leg`));
  const foot = world.get(`${side}Foot`)!;
  box([foot[0], foot[1] + 0.05, foot[2] + 0.06], [0.14, 0.1, 0.26], index(`${side}Foot`));
}
// A sword in the right hand so the weapon reads.
const rh = world.get("RightHand")!;
box([rh[0], rh[1] - 0.1, rh[2] + 0.45], [0.04, 0.04, 0.8], index("RightHand"));

const accessor = (type: "SCALAR" | "VEC3" | "VEC4" | "MAT4", array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
const material = doc.createMaterial("fixture-armor").setBaseColorFactor([0.17, 0.31, 0.66, 1]).setMetallicFactor(0.5).setRoughnessFactor(0.4);
const primitive = doc
  .createPrimitive()
  .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions)))
  .setAttribute("NORMAL", accessor("VEC3", new Float32Array(normals)))
  .setAttribute("JOINTS_0", accessor("VEC4", new Uint16Array(joints)))
  .setAttribute("WEIGHTS_0", accessor("VEC4", new Float32Array(weights)))
  .setIndices(accessor("SCALAR", new Uint16Array(indices)))
  .setMaterial(material);
const mesh = doc.createMesh("FixtureBody").addPrimitive(primitive);
const ibm = new Float32Array(bones.length * 16);
bones.forEach((bone, i) => {
  const w = world.get(bone.name)!;
  ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1], i * 16);
});
const skin = doc.createSkin("FixtureSkin").setSkeleton(nodes.get("Hips")!).setInverseBindMatrices(accessor("MAT4", ibm));
for (const bone of bones) skin.addJoint(nodes.get(bone.name)!);
const body = doc.createNode("FixtureBody").setMesh(mesh).setSkin(skin);
doc.createScene("Scene").addChild(nodes.get("Hips")!).addChild(body);

// ---------- clips ----------
const q = (x: number, y = 0, z = 0) => {
  // Euler XYZ degrees → quaternion [x, y, z, w].
  const [a, b, c] = [x, y, z].map((d) => (d * Math.PI) / 360);
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [sa * cb * cc + ca * sb * sc, ca * sb * cc - sa * cb * sc, ca * cb * sc + sa * sb * cc, ca * cb * cc - sa * sb * sc];
};
type Keys = Record<string, [number, number[]][]>; // bone → [time, quat]
const clip = (name: string, rotations: Keys, hips?: [number, V3][]) => {
  const animation = doc.createAnimation(name);
  const add = (node: Node, path: "rotation" | "translation", times: number[], values: number[]) => {
    const sampler = doc
      .createAnimationSampler()
      .setInput(accessor("SCALAR", new Float32Array(times)))
      .setOutput(accessor(path === "rotation" ? "VEC4" : "VEC3", new Float32Array(values)))
      .setInterpolation("LINEAR");
    animation.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler));
  };
  for (const [bone, keys] of Object.entries(rotations)) add(nodes.get(bone)!, "rotation", keys.map((k) => k[0]), keys.flatMap((k) => k[1]));
  if (hips) add(nodes.get("Hips")!, "translation", hips.map((k) => k[0]), hips.flatMap((k) => k[1]));
};
clip("idle", { Spine1: [[0, q(0)], [1, q(4)], [2, q(0)]], LeftArm: [[0, q(0, 0, 10)], [2, q(0, 0, 10)]], RightArm: [[0, q(0, 0, -10)], [2, q(0, 0, -10)]] });
clip("walk", {
  LeftUpLeg: [[0, q(-30)], [0.5, q(30)], [1, q(-30)]],
  RightUpLeg: [[0, q(30)], [0.5, q(-30)], [1, q(30)]],
  LeftArm: [[0, q(20)], [0.5, q(-20)], [1, q(20)]],
  RightArm: [[0, q(-20)], [0.5, q(20)], [1, q(-20)]],
});
clip("strike", { RightArm: [[0, q(0)], [0.3, q(-160, 0, -20)], [0.45, q(-50, 0, 20)], [1, q(0)]], Spine1: [[0, q(0)], [0.3, q(0, -25)], [0.45, q(10, 25)], [1, q(0)]] });
clip("heavy", {
  RightArm: [[0, q(0)], [0.5, q(-175)], [0.75, q(-40)], [1.4, q(0)]],
  LeftArm: [[0, q(0)], [0.5, q(-170)], [0.75, q(-40)], [1.4, q(0)]],
  Spine1: [[0, q(0)], [0.5, q(-15)], [0.75, q(30)], [1.4, q(0)]],
});
clip("cast", { LeftArm: [[0, q(0)], [0.3, q(30, 0, 30)], [0.5, q(-90)], [1.2, q(0)]], RightArm: [[0, q(0)], [0.5, q(-120, 0, -20)], [1.2, q(0)]] });
clip("block", { RightArm: [[0, q(0)], [0.2, q(-80, 0, 35)], [0.8, q(-80, 0, 35)]], LeftArm: [[0, q(0)], [0.2, q(-80, 0, -35)], [0.8, q(-80, 0, -35)]], RightForeArm: [[0, q(0)], [0.2, q(-70)], [0.8, q(-70)]] });
clip("hit", { Spine1: [[0, q(0)], [0.15, q(-25, 10)], [0.6, q(0)]], Head: [[0, q(0)], [0.15, q(-25)], [0.6, q(0)]] });
clip(
  "yield",
  { Spine1: [[0, q(0)], [1.2, q(40)]], Head: [[0, q(0)], [1.2, q(30)]], LeftUpLeg: [[0, q(0)], [1.2, q(-90)]], LeftLeg: [[0, q(0)], [1.2, q(95)]], RightLeg: [[0, q(0)], [1.2, q(110)]], RightUpLeg: [[0, q(0)], [1.2, q(10)]] },
  [[0, [0, 0.95, 0]], [1.2, [0, 0.58, 0]]],
);
clip("victory", { RightArm: [[0, q(-170)], [0.75, q(-175, 0, -10)], [1.5, q(-170)]], LeftArm: [[0, q(0, 0, 40)], [1.5, q(0, 0, 40)]], Head: [[0, q(-15)], [1.5, q(-15)]] });
clip("taunt", { RightArm: [[0, q(0)], [0.3, q(-130, 0, -40)], [0.6, q(-110, 0, -60)], [0.9, q(-130, 0, -40)], [1.2, q(0)]] });

// ---------- compress and record ----------
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
const bytes = await io.writeBinary(doc);
writeFileSync(OUT, bytes);
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { version: 1; models: Record<string, unknown>[] };
manifest.models = manifest.models.filter((m) => m.file !== "fixture-celestials.glb");
manifest.models.push({
  factionId: "celestials",
  file: "fixture-celestials.glb",
  fixture: true,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.byteLength,
  triangles: indices.length / 3,
  clips: Object.fromEntries(
    ["idle", "walk", "strike", "heavy", "cast", "block", "hit", "yield", "victory", "taunt"].map((role) => [
      role,
      { name: role, ...(role === "strike" ? { contact: 0.45 } : role === "heavy" ? { contact: 0.75 } : role === "cast" ? { contact: 0.5 } : {}) },
    ]),
  ),
  license: "Synthetic test fixture built in code (scripts/arena-fixture-model.ts). Not art; never shown in production.",
  source: "scripts/arena-fixture-model.ts",
  generated: new Date().toISOString().slice(0, 10),
});
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`fixture: ${bytes.byteLength} bytes, ${indices.length / 3} triangles, ${doc.getRoot().listAnimations().length} clips`);
