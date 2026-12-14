// Turns the host's published rankings (lib/models.json, lib/history.json) into a validated, content-addressed
// arena snapshot. The host stays the only ranking authority: this file reads, checks and labels; it never ranks.
import { factionFor } from "./factions.ts";
import { hashOf } from "./hash.ts";
import type { ArenaSnapshot, CategoryTitle, Evidence, Freshness, Modality, ModelIdentity, TitleEvent } from "./types.ts";

/** Loose shapes of the host files; only the fields the arena reads. */
export interface HostPick {
  name: string;
  provider: string;
  benchmark_context?: string;
  source_url?: string;
  checked?: string;
  primary_score?: number | null;
}
export interface HostCategory {
  slug: string;
  display_name: string;
  emoji?: string;
  primary_signal: string;
  leader: HostPick;
  runner_up: HostPick;
  open_source_pick: HostPick;
  pending_leader?: { name: string; since: string } | null;
}
export interface HostModels {
  last_updated: string;
  categories: Record<string, HostCategory>;
}
export interface HostHistory {
  entries: { category: string; leader: string; previous: string | null; date: string; type?: string; evidence?: string }[];
}

/** Primary boards the arena knows how to read. An unknown board is never guessed at. */
export const BOARDS: Record<string, { unit: string; direction: "higher" | "lower" }> = {
  "LMArena Code": { unit: "rating", direction: "higher" },
  "LMArena Text overall": { unit: "rating", direction: "higher" },
  "LMArena Creative Writing": { unit: "rating", direction: "higher" },
  "LMArena Search": { unit: "rating", direction: "higher" },
  "LMArena Text-to-Image": { unit: "rating", direction: "higher" },
  "LMArena Text-to-Video": { unit: "rating", direction: "higher" },
  "Vals LegalBench": { unit: "% accuracy", direction: "higher" },
  "Humanity's Last Exam": { unit: "% correct", direction: "higher" },
  "Artificial Analysis output speed": { unit: "tokens/s", direction: "higher" },
};

/** Host display order for arena tabs; text categories only. */
export const ARENA_ORDER = ["general", "coding", "reasoning", "writing", "research", "legal", "speed"];

export function modelId(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function modalityOf(slug: string): Modality {
  if (slug === "images") return "image";
  if (slug === "video") return "video";
  return "text";
}

/** The host's close-race rule (lib/picks.ts leaderBadge): a lead of 1% of the leader's score or less. */
export function isCloseRace(leader: number | null, runner: number | null) {
  return leader !== null && runner !== null && leader !== 0 && Math.abs(leader - runner) / Math.abs(leader) <= 0.01;
}

function identity(pick: HostPick, slug: string): ModelIdentity {
  return {
    id: modelId(pick.name),
    displayName: pick.name,
    provider: pick.provider,
    factionId: factionFor(pick.provider).id,
    modality: modalityOf(slug),
  };
}

function evidence(pick: HostPick, key: string, signal: string, slot: Evidence["slot"]): Evidence {
  const board = BOARDS[signal];
  return {
    categoryId: key,
    primarySignal: signal,
    score: typeof pick.primary_score === "number" ? pick.primary_score : null,
    unit: board?.unit ?? "",
    direction: board?.direction ?? "higher",
    context: pick.benchmark_context ?? "",
    sourceUrl: pick.source_url ?? "",
    checked: pick.checked ?? "",
    slot,
  };
}

function badge(title: Omit<CategoryTitle, "badge" | "closeRace">, sourcesAgreeing: number, sourcesChecked: number) {
  if (isCloseRace(title.champion.evidence.score, title.challenger.evidence.score)) return "Close race";
  if (sourcesChecked > 1) return `${sourcesAgreeing} of ${sourcesChecked} sources agree`;
  return `Leads ${title.primarySignal}`;
}

function historyType(entry: HostHistory["entries"][number]): TitleEvent["type"] {
  if (entry.type === "methodology") return "methodology";
  if (entry.type === "change") return "change";
  return entry.previous ? "change" : "began";
}

export function buildSnapshot(models: HostModels, history: HostHistory): ArenaSnapshot {
  const issues: string[] = [];
  const titles: CategoryTitle[] = [];
  for (const [key, category] of Object.entries(models.categories)) {
    const base = {
      id: key,
      slug: category.slug,
      name: category.display_name,
      emoji: category.emoji ?? "",
      modality: modalityOf(category.slug),
      primarySignal: category.primary_signal,
      champion: { ...identity(category.leader, category.slug), evidence: evidence(category.leader, key, category.primary_signal, "champion") },
      challenger: { ...identity(category.runner_up, category.slug), evidence: evidence(category.runner_up, key, category.primary_signal, "challenger") },
      openPick: { ...identity(category.open_source_pick, category.slug), evidence: evidence(category.open_source_pick, key, category.primary_signal, "open") },
      pending: category.pending_leader ? { name: category.pending_leader.name, since: category.pending_leader.since } : null,
    };
    if (!BOARDS[category.primary_signal]) issues.push(`${key}: unknown primary board "${category.primary_signal}"`);
    for (const fighter of [base.champion, base.challenger, base.openPick]) {
      if (fighter.evidence.score === null) issues.push(`${key}: ${fighter.displayName} has no ${category.primary_signal} score`);
    }
    if (base.champion.id === base.challenger.id) issues.push(`${key}: champion and challenger are the same model`);
    const leaderPick = category.leader as HostPick & { sources_agreeing?: number; sources_checked?: number };
    titles.push({
      ...base,
      badge: badge({ ...base }, leaderPick.sources_agreeing ?? 0, leaderPick.sources_checked ?? 0),
      closeRace: isCloseRace(base.champion.evidence.score, base.challenger.evidence.score),
    });
  }
  const order = (slug: string) => {
    const index = ARENA_ORDER.indexOf(slug);
    return index === -1 ? ARENA_ORDER.length : index;
  };
  titles.sort((a, b) => order(a.slug) - order(b.slug));
  const historyEvents: TitleEvent[] = history.entries.map((entry) => ({
    categoryId: entry.category,
    date: entry.date,
    type: historyType(entry),
    holder: entry.leader,
    previous: entry.previous,
    evidence: entry.evidence ?? "",
  }));
  const content = { schemaVersion: 1 as const, rankingsDate: models.last_updated, titles, history: historyEvents, issues };
  return { id: hashOf(content), ...content };
}

/** Text categories eligible for arena bouts. */
export function arenaTitles(snapshot: ArenaSnapshot) {
  return snapshot.titles.filter((title) => title.modality === "text" && ARENA_ORDER.includes(title.slug));
}

export function titleBySlug(snapshot: ArenaSnapshot, slug: string) {
  return arenaTitles(snapshot).find((title) => title.slug === slug) ?? null;
}

const DAY = 24 * 60 * 60 * 1000;
export const AGING_DAYS = 14;
export const STALE_DAYS = 30;

export function freshness(rankingsDate: string, now: Date): Freshness {
  const age = (now.getTime() - new Date(rankingsDate).getTime()) / DAY;
  if (age > STALE_DAYS) return "stale";
  if (age > AGING_DAYS) return "aging";
  return "fresh";
}
