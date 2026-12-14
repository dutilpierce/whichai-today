// Generates the arena's faction characters with Meshy (text → textured model → auto-rig → animation clips),
// downloads them before Meshy deletes them (3 days), compresses them, and records each in
// public/arena/models/manifest.json with its source and license.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-assets.ts plan
//       Prompts, clip roles and the credit estimate. No key, no network, no spending.
//   MESHY_API_KEY=… node … scripts/arena-assets.ts library
//       Reads Meshy's animation library (free) and writes scripts/arena-assets.actions.json: one action per role.
//       Review that file before generating.
//   MESHY_API_KEY=… node … scripts/arena-assets.ts generate --max-credits 140 --faction celestials --faction legion
//       Spends credits. Refuses unless the estimate fits --max-credits. Resumable: task ids are checkpointed in
//       .arena-assets/state.json, so a rerun polls existing tasks instead of paying again.
//   node … scripts/arena-assets.ts optimize --faction celestials
//       Re-runs only the local compression step on an already-downloaded raw file.
//
// The key is read from the environment only and is never printed or written anywhere.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { FACTIONS, type Faction } from "../lib/arena/factions.ts";

const ROOT = new URL("../", import.meta.url);
const STATE_DIR = new URL(".arena-assets/", ROOT);
const STATE_FILE = new URL("state.json", STATE_DIR);
const RAW_DIR = new URL("raw/", STATE_DIR);
const OUT_DIR = new URL("public/arena/models/", ROOT);
const MANIFEST = new URL("manifest.json", OUT_DIR);
const ACTIONS_FILE = new URL("scripts/arena-assets.actions.json", ROOT);
const API = "https://api.meshy.ai/openapi/v2";

// Meshy API v2 credit costs (docs.meshy.ai/en/api/pricing, read 2026-12-14). Reference values; Meshy may change them.
const COST = { textTo3dTextured: 30, rigging: 5, perAction: 3 };
export const ROLES = ["idle", "walk", "strike", "heavy", "cast", "block", "hit", "yield", "victory", "taunt"] as const;
type Role = (typeof ROLES)[number];
export const CREDITS_PER_FIGHTER = COST.textTo3dTextured + COST.rigging + COST.perAction * ROLES.length;

/** Keywords to find each role's clip in Meshy's animation library, best first. */
const ROLE_KEYWORDS: Record<Role, string[]> = {
  idle: ["idle", "breathing idle", "fighting idle"],
  walk: ["walk", "casual walk"],
  strike: ["sword slash", "slash", "attack", "attacking with weapon"],
  heavy: ["combo attack", "heavy attack", "overhead", "great sword"],
  cast: ["cast", "spell", "magic"],
  block: ["block", "guard", "defend"],
  hit: ["hit reaction", "hit", "impact", "get hit"],
  yield: ["kneel", "defeated", "death", "fall"],
  victory: ["victory", "cheer", "celebrate", "fist pump"],
  taunt: ["taunt", "wave", "hello"],
};

const WEAPON_WORDS: Record<Faction["weapon"], string> = {
  staff: "a tall wooden staff topped with a glowing crystal",
  glaive: "a long glaive with a curved ceramic blade",
  starblade: "a straight knightly sword with a star-shaped crystal on the guard",
  crescent: "a curved crescent-moon blade",
  hammer: "a heavy two-handed war hammer",
  halberd: "a long halberd with an axe head",
  blade: "a straight longsword",
};

const HELM_WORDS: Record<Faction["helm"], string> = {
  hood: "a deep hood that hides the face in shadow with two glowing eyes",
  crest: "a smooth great helm with a swept crest and a glowing eye slit",
  halo: "a rounded great helm with a thin glowing halo behind the head and a glowing eye slit",
  crown: "a sleek helm with a crescent crown and a glowing eye slit",
  visor: "a boxy helm with a glowing T-shaped visor",
  horned: "a helm with two short curved horns and a glowing eye slit",
  plain: "a rounded great helm with a bronze ridge and a glowing eye slit",
};

/** One original character per faction. No real person, no brand, no logo, no existing game's design. */
export function promptFor(faction: Faction) {
  const style =
    "Stylized fantasy tabletop miniature figurine, hand-painted look, heroic chunky proportions about four heads tall, " +
    "oversized gauntlets and boots, clean readable silhouette, full body, standing in an A-pose with arms slightly away " +
    "from the body, facing forward, no base, no text, no logos, original design";
  return `${style}. ${faction.look} Wears ${HELM_WORDS[faction.helm]}. Holds ${WEAPON_WORDS[faction.weapon]} in the right hand. ${
    faction.cape ? "A cloth cape hangs from the shoulders. " : ""
  }Painted in its faction colors with a soft glow on the eyes and weapon.`.slice(0, 800);
}

// ---------- state ----------

interface FighterState {
  prompt: string;
  model?: string;
  rig?: string;
  animation?: string;
  raw?: string;
  done?: boolean;
}
type State = Record<string, FighterState>;

function readJson<T>(url: URL, fallback: T): T {
  try {
    return JSON.parse(readFileSync(url, "utf8")) as T;
  } catch {
    return fallback;
  }
}
const saveState = (state: State) => {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
};

// ---------- Meshy API ----------

function key() {
  const value = process.env.MESHY_API_KEY?.trim();
  if (!value) throw new Error("MESHY_API_KEY is not set. Create a key at meshy.ai (Pro plan or higher) and set it in your shell.");
  return value;
}

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 5) {
      const wait = Number(res.headers.get("retry-after") ?? 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`Meshy ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }
}

interface Task {
  id: string;
  status: "PENDING" | "IN_PROGRESS" | "SUCCEEDED" | "FAILED" | "CANCELED";
  progress?: number;
  task_error?: { message?: string; code?: string };
  output?: Record<string, unknown> & { model_urls?: { glb?: string }; animation_glb_url?: string };
  [key: string]: unknown;
}

async function waitFor(id: string, label: string): Promise<Task> {
  for (;;) {
    const task = await api<Task>("GET", `/tasks/${id}`);
    if (task.status === "SUCCEEDED") return task;
    if (task.status === "FAILED" || task.status === "CANCELED") {
      throw new Error(`${label} task ${id} ${task.status}: ${task.task_error?.code ?? ""} ${task.task_error?.message ?? ""}`);
    }
    process.stdout.write(`  ${label}: ${task.status} ${task.progress ?? 0}%   \r`);
    await new Promise((r) => setTimeout(r, 6000));
  }
}

const field = (task: Task, ...names: string[]) => {
  for (const name of names) {
    const value = (task.output as Record<string, unknown> | undefined)?.[name] ?? task[name];
    if (typeof value === "string") return value;
  }
  return undefined;
};

// ---------- commands ----------

function argList(name: string) {
  const out: string[] = [];
  process.argv.forEach((arg, i) => {
    if (arg === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]);
  });
  return out;
}

function chosenFactions() {
  const asked = argList("faction");
  const ids = asked.length ? asked : Object.keys(FACTIONS);
  for (const id of ids) if (!FACTIONS[id]) throw new Error(`Unknown faction ${id}. Known: ${Object.keys(FACTIONS).join(", ")}`);
  return ids.map((id) => FACTIONS[id]);
}

function plan() {
  const factions = chosenFactions();
  const state = readJson<State>(STATE_FILE, {});
  console.log(`Clip roles (${ROLES.length}, one Meshy animation request each fighter): ${ROLES.join(", ")}`);
  console.log(`Estimated credits per fighter: ${CREDITS_PER_FIGHTER} (model ${COST.textTo3dTextured} + rig ${COST.rigging} + ${ROLES.length} clips × ${COST.perAction})`);
  let total = 0;
  for (const faction of factions) {
    const s = state[faction.id];
    const remaining = s?.done ? 0 : (s?.model ? 0 : COST.textTo3dTextured) + (s?.rig ? 0 : COST.rigging) + (s?.animation ? 0 : COST.perAction * ROLES.length);
    total += remaining;
    console.log(`\n${faction.id} (${faction.name}) — ${remaining} credits remaining${s?.done ? " (done)" : ""}\n  ${promptFor(faction)}`);
  }
  console.log(`\nTotal for this selection: ${total} credits. A Meshy Pro month includes 1,000.`);
}

interface LibraryEntry {
  action_id: number;
  name: string;
  key?: string;
  category?: string;
  sub_category?: string;
  rig_type?: string;
}

async function library() {
  const found: Partial<Record<Role, LibraryEntry & { candidates: string[] }>> = {};
  for (const role of ROLES) {
    const candidates: LibraryEntry[] = [];
    for (const word of ROLE_KEYWORDS[role]) {
      const result = await api<{ result?: LibraryEntry[]; data?: LibraryEntry[] } | LibraryEntry[]>("GET", `/animations/library?search=${encodeURIComponent(word)}`);
      const list = Array.isArray(result) ? result : (result.result ?? result.data ?? []);
      for (const entry of list) if (entry.rig_type !== "quadruped" && !candidates.some((c) => c.action_id === entry.action_id)) candidates.push(entry);
      if (candidates.length >= 5) break;
    }
    if (!candidates.length) {
      console.log(`${role}: no match; will fall back to another clip.`);
      continue;
    }
    found[role] = { ...candidates[0], candidates: candidates.slice(0, 5).map((c) => `${c.action_id} ${c.name} (${c.category ?? ""}/${c.sub_category ?? ""})`) };
    console.log(`${role}: ${candidates[0].action_id} ${candidates[0].name}   other options: ${found[role]!.candidates.slice(1).join("; ")}`);
  }
  writeFileSync(ACTIONS_FILE, `${JSON.stringify(found, null, 2)}\n`);
  console.log(`\nWrote ${ACTIONS_FILE.pathname}. Edit an action_id there to pick a different clip, then run generate.`);
}

async function download(url: string, to: URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  mkdirSync(new URL("./", to), { recursive: true });
  writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}

async function generate() {
  const max = Number(argList("max-credits")[0] ?? NaN);
  const factions = chosenFactions();
  const actions = readJson<Partial<Record<Role, { action_id: number; name: string; key?: string }>>>(ACTIONS_FILE, {});
  const roles = ROLES.filter((role) => actions[role]);
  if (roles.length < 4) throw new Error("Run the library command first (scripts/arena-assets.actions.json needs at least idle, strike, hit and yield).");
  const state = readJson<State>(STATE_FILE, {});
  const estimate = factions.reduce((sum, f) => {
    const s = state[f.id];
    if (s?.done) return sum;
    return sum + (s?.model ? 0 : COST.textTo3dTextured) + (s?.rig ? 0 : COST.rigging) + (s?.animation ? 0 : COST.perAction * roles.length);
  }, 0);
  if (!Number.isFinite(max) || estimate > max) {
    throw new Error(`This would spend about ${estimate} credits. Re-run with --max-credits ${estimate} (or higher) to confirm.`);
  }
  console.log(`Generating ${factions.map((f) => f.id).join(", ")}: about ${estimate} credits.`);
  for (const faction of factions) {
    const s = (state[faction.id] ??= { prompt: promptFor(faction) });
    if (s.done) continue;
    console.log(`\n${faction.id}`);
    if (!s.model) {
      const created = await api<{ result?: string; id?: string }>("POST", "/text-to-3d", {
        prompt: s.prompt,
        ai_model: "meshy-7.5",
        should_texture: true,
        texture_model: process.env.MESHY_TEXTURE_MODEL ?? "meshy-7",
        enable_pbr: true,
        texture_resolution: "2k",
        pose_mode: "a-pose",
        should_remesh: true,
        topology: "triangle",
        target_polycount: 18000,
        target_formats: ["glb"],
      });
      s.model = created.result ?? created.id;
      saveState(state);
    }
    await waitFor(s.model!, "model");
    if (!s.rig) {
      const created = await api<{ result?: string; id?: string }>("POST", "/rigging", {
        input_task_id: s.model,
        height_meters: 1.8,
        skeleton_template: "mixamo",
      });
      s.rig = created.result ?? created.id;
      saveState(state);
    }
    await waitFor(s.rig!, "rig");
    if (!s.animation) {
      const created = await api<{ result?: string; id?: string }>("POST", "/animations", {
        rig_task_id: s.rig,
        action_ids: roles.map((role) => actions[role]!.action_id),
        post_process: { operation_type: "change_fps", fps: 30 },
      });
      s.animation = created.result ?? created.id;
      saveState(state);
    }
    const animationTask = await waitFor(s.animation!, "clips");
    const url = field(animationTask, "animation_glb_url");
    if (!url) throw new Error(`clips task ${s.animation} has no animation_glb_url`);
    const raw = new URL(`${faction.id}.glb`, RAW_DIR);
    await download(url, raw);
    s.raw = raw.pathname;
    saveState(state);
    await optimize(faction, roles, actions);
    s.done = true;
    saveState(state);
  }
}

/** Compress a downloaded GLB and record it in the manifest. Local only. */
async function optimize(faction: Faction, roles?: Role[], actions?: Partial<Record<Role, { action_id: number; name: string; key?: string }>>) {
  const { NodeIO } = await import("@gltf-transform/core");
  const { ALL_EXTENSIONS } = await import("@gltf-transform/extensions");
  const { dedup, prune, resample, textureCompress, meshopt, weld } = await import("@gltf-transform/functions");
  const { MeshoptEncoder, MeshoptDecoder } = await import("meshoptimizer");
  const sharp = (await import("sharp")).default;
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
  const raw = new URL(`${faction.id}.glb`, RAW_DIR);
  if (!existsSync(raw)) throw new Error(`No raw file for ${faction.id}; run generate first.`);
  const doc = await io.read(raw.pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  await doc.transform(
    dedup(),
    weld(),
    resample(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [1024, 1024], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  const clips = doc.getRoot().listAnimations().map((a) => a.getName());
  let triangles = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) triangles += (prim.getIndices()?.getCount() ?? prim.getAttribute("POSITION")?.getCount() ?? 0) / 3;
  }
  const file = `${faction.id}.glb`;
  const outPath = new URL(file, OUT_DIR);
  mkdirSync(OUT_DIR, { recursive: true });
  const bytes = await io.writeBinary(doc);
  writeFileSync(outPath, bytes);
  // Clips come back in the order requested; match by order, then by the library key as a check.
  const map: Record<string, { name: string }> = {};
  const used = roles ?? [];
  used.forEach((role, i) => {
    const key = actions?.[role]?.key;
    const byKey = key ? clips.find((name) => name.toLowerCase() === key.toLowerCase()) : undefined;
    const name = byKey ?? clips[i];
    if (name) map[role] = { name };
  });
  const state = readJson<State>(STATE_FILE, {});
  const s = state[faction.id];
  const manifest = readJson<{ version: 1; note?: string; models: Record<string, unknown>[] }>(MANIFEST, { version: 1, models: [] });
  manifest.models = manifest.models.filter((m) => m.factionId !== faction.id);
  manifest.models.push({
    factionId: faction.id,
    file,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.byteLength,
    triangles: Math.round(triangles),
    clips: map,
    clipNames: clips,
    license: "Generated on a paid Meshy plan; output owned by WhichAI.today (Meshy Terms of Use §3.2, 2026-12-04). No attribution required.",
    source: `meshy.ai API v2: text-to-3d ${s?.model ?? "?"}, rigging ${s?.rig ?? "?"}, animations ${s?.animation ?? "?"}`,
    prompt: s?.prompt ?? promptFor(faction),
    generated: new Date().toISOString().slice(0, 10),
  });
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`  ${file}: ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MB, ${Math.round(triangles)} triangles, clips: ${clips.join(", ")}`);
}

const command = process.argv[2];
try {
  if (command === "plan") plan();
  else if (command === "library") await library();
  else if (command === "generate") await generate();
  else if (command === "optimize") {
    const actions = readJson<Partial<Record<Role, { action_id: number; name: string; key?: string }>>>(ACTIONS_FILE, {});
    for (const faction of chosenFactions()) await optimize(faction, ROLES.filter((r) => actions[r]), actions);
  } else {
    console.log("Usage: arena-assets.ts plan | library | generate --max-credits N [--faction id ...] | optimize [--faction id ...]");
    process.exit(command ? 1 : 0);
  }
} catch (error) {
  console.error(`arena-assets: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
