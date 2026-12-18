// Next.js adapter: reads the host's committed rankings and the arena's battle archive at build time. Server only.
import battlesFile from "@/lib/arena/battles.json";
import history from "@/lib/history.json";
import models from "@/lib/models.json";
import releases from "@/lib/releases.json";
import { categoryBattles, replayFor, titleFight, verifyBattleId } from "./battle";
import { factionFor } from "./factions";
import { arenaTitles, buildSnapshot, freshness, titleBySlug, type HostHistory, type HostModels } from "./snapshot";
import type { ArenaSnapshot, BattleRecord, CategoryTitle } from "./types";

export type StoredBattle = BattleRecord & { firstPublished: string };

let cached: ArenaSnapshot | null = null;
export function snapshot() {
  cached ??= buildSnapshot(models as unknown as HostModels, history as HostHistory);
  return cached;
}

/** Stored battles whose record still verifies. */
export function storedBattles(): StoredBattle[] {
  return (battlesFile.battles as unknown as StoredBattle[]).filter(verifyBattleId);
}

export function titles() {
  return arenaTitles(snapshot());
}

export function title(slug: string) {
  return titleBySlug(snapshot(), slug);
}

/** The current bouts for a category: built from today's snapshot, matched to the archive when already stored. */
export function currentBattles(t: CategoryTitle) {
  const stored = new Map(storedBattles().map((battle) => [battle.id, battle]));
  return categoryBattles(snapshot(), t).map((battle) => stored.get(battle.id) ?? { ...battle, firstPublished: snapshot().rankingsDate.slice(0, 10) });
}

export function currentTitleFight(t: CategoryTitle) {
  const fight = titleFight(snapshot(), t);
  if (!fight) return null;
  return storedBattles().find((battle) => battle.id === fight.id) ?? { ...fight, firstPublished: snapshot().rankingsDate.slice(0, 10) };
}

/** Every battle with a page: the archive plus any current bout not yet published to it. */
export function allBattles(): StoredBattle[] {
  const map = new Map<string, StoredBattle>();
  for (const battle of storedBattles()) map.set(battle.id, battle);
  for (const t of titles()) for (const battle of currentBattles(t)) if (!map.has(battle.id)) map.set(battle.id, battle);
  return [...map.values()];
}

export function battleById(id: string) {
  return allBattles().find((battle) => battle.id === id) ?? null;
}

/** Is this battle still the current bout for its pair, or a historical record? */
export function isCurrent(battle: BattleRecord) {
  const t = snapshot().titles.find((item) => item.id === battle.categoryId);
  if (!t) return false;
  return currentBattles(t).some((item) => item.id === battle.id);
}

export function categoryName(categoryId: string | null) {
  return snapshot().titles.find((item) => item.id === categoryId)?.name ?? null;
}

export function categorySlug(categoryId: string | null) {
  return snapshot().titles.find((item) => item.id === categoryId)?.slug ?? null;
}

export function replayOf(battle: BattleRecord) {
  return replayFor(battle, categoryName(battle.categoryId));
}

export function factionsOf(battle: BattleRecord) {
  return { a: factionFor(battle.a.provider), b: factionFor(battle.b.provider) };
}

/**
 * How fresh the rankings are, measured against the site's own latest daily check rather than the wall clock (pages
 * are prerendered; the site rebuilds at least once a day when its data jobs run).
 */
export function freshnessNow() {
  const reference = (releases as { last_checked?: string | null }).last_checked ?? snapshot().rankingsDate;
  return freshness(snapshot().rankingsDate, new Date(reference));
}

/** Plain notices for a title fight: pending challenger, close race, aging or stale rankings. */
export function noticesFor(t: CategoryTitle | null, battle: BattleRecord) {
  const notices: string[] = [];
  if (t && battle.kind === "title" && t.pending) {
    notices.push(`A new contender is under review: ${t.pending.name}, since ${t.pending.since}. The confirmed title has not changed.`);
  }
  if (battle.closeRace) notices.push("A narrow lead on the primary benchmark. These models are worth comparing on your own work.");
  const state = freshnessNow();
  if (state === "stale") notices.push(`Showing the last verified title fight from ${snapshot().rankingsDate.slice(0, 10)}. Current rankings are being rechecked.`);
  if (state === "aging") notices.push(`Rankings last reviewed ${snapshot().rankingsDate.slice(0, 10)}.`);
  return notices;
}

/** Title history for a category, newest first. */
export function historyFor(categoryId: string) {
  return snapshot()
    .history.filter((event) => event.categoryId === categoryId)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

export function recentTitleChanges(limit = 6) {
  const ids = new Set(titles().map((t) => t.id));
  return snapshot()
    .history.filter((event) => ids.has(event.categoryId) && event.type !== "began")
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, limit);
}
