// Builds the share card for one battle.
import { factionsOf, title as titleOf, categorySlug, type StoredBattle } from "@/lib/arena/host";
import { formatDay } from "@/lib/picks";
import { modeLabel, resultTitle, scoreText } from "./FightView";
import { arenaOg } from "./og";

export function battleOg(battle: StoredBattle, heading: string) {
  const factions = factionsOf(battle);
  const slug = categorySlug(battle.categoryId);
  const t = slug ? titleOf(slug) : null;
  return arenaOg({
    mode: modeLabel(battle),
    heading,
    a: { name: battle.a.displayName, faction: factions.a, score: `${scoreText(battle.a.evidence)}`, won: battle.outcome === "a" },
    b: { name: battle.b.displayName, faction: factions.b, score: `${scoreText(battle.b.evidence)}`, won: battle.outcome === "b" },
    result: resultTitle(battle, t?.name ?? "Exhibition"),
    evidence: `Based on WhichAI.today's published ${t?.primarySignal ?? ""} ranking, ${formatDay(battle.rankingsDate ?? battle.firstPublished)}. A cinematic of the ranking, not a live test.`,
  });
}
