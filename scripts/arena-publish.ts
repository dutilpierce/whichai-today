// Publishes WhichAI Arena battles from the host's current rankings into lib/arena/battles.json (append-only).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-publish.ts          add new battles
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-publish.ts --check  verify only, write nothing
//
// Every stored record must keep its id (no edits) and replay cleanly against its own outcome. A stale snapshot
// (over 30 days) publishes nothing new. Exits non-zero on any problem so a data job never ships a broken bout.
import { readFileSync, writeFileSync } from "node:fs";
import { categoryBattles, replayFor, verifyBattleId } from "../lib/arena/battle.ts";
import { arenaTitles, buildSnapshot, freshness, type HostHistory, type HostModels } from "../lib/arena/snapshot.ts";
import type { BattleRecord } from "../lib/arena/types.ts";

const ROOT = new URL("../", import.meta.url);
const FILE = new URL("lib/arena/battles.json", ROOT);
const check = process.argv.includes("--check");

interface Archive {
  schemaVersion: 1;
  note: string;
  battles: (BattleRecord & { firstPublished: string })[];
}

const models = JSON.parse(readFileSync(new URL("lib/models.json", ROOT), "utf8")) as HostModels;
const history = JSON.parse(readFileSync(new URL("lib/history.json", ROOT), "utf8")) as HostHistory;
let archive: Archive;
try {
  archive = JSON.parse(readFileSync(FILE, "utf8")) as Archive;
} catch {
  archive = {
    schemaVersion: 1,
    note: "Append-only. Each record is a cinematic of WhichAI's published ranking on that date, not a live test of the models.",
    battles: [],
  };
}

const problems: string[] = [];
const names = new Map<string, string>();
const snapshot = buildSnapshot(models, history);
for (const title of snapshot.titles) names.set(title.id, title.name);

for (const battle of archive.battles) {
  if (!verifyBattleId(battle)) problems.push(`${battle.id}: record no longer matches its id (edited?)`);
  const { problems: replayProblems } = replayFor(battle, battle.categoryId ? (names.get(battle.categoryId) ?? null) : null);
  if (replayProblems.length) problems.push(`${battle.id}: ${replayProblems.join("; ")}`);
}

const known = new Set(archive.battles.map((battle) => battle.id));
const added: string[] = [];
const state = freshness(snapshot.rankingsDate, new Date());
if (snapshot.issues.length) problems.push(...snapshot.issues.map((issue) => `snapshot: ${issue}`));
if (state === "stale") {
  console.log(`Rankings are from ${snapshot.rankingsDate}, over 30 days old: no new official bouts.`);
} else {
  for (const title of arenaTitles(snapshot)) {
    for (const battle of categoryBattles(snapshot, title)) {
      if (known.has(battle.id)) continue;
      const { problems: replayProblems } = replayFor(battle, title.name);
      if (replayProblems.length) {
        problems.push(`new ${title.slug} ${battle.a.displayName} v ${battle.b.displayName}: ${replayProblems.join("; ")}`);
        continue;
      }
      archive.battles.push({ ...battle, firstPublished: snapshot.rankingsDate.slice(0, 10) });
      known.add(battle.id);
      added.push(`${title.slug}: ${battle.a.displayName} v ${battle.b.displayName} (${battle.kind}) ${battle.id}`);
    }
  }
}

if (problems.length) {
  console.error(`arena-publish: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
if (check) {
  console.log(`arena-publish --check ok: ${archive.battles.length} stored battles verified${added.length ? `, ${added.length} new bout(s) pending` : ""}`);
} else {
  if (added.length) writeFileSync(FILE, `${JSON.stringify(archive, null, 2)}\n`);
  console.log(`arena-publish: ${added.length} new battle(s), ${archive.battles.length} stored${added.length ? `\n  ${added.join("\n  ")}` : ""}`);
}
