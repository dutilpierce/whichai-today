// Small, flag-gated arena entry points for host pages. Static markup only: no WebGL or arena scripts are added to
// the host pages' critical path.
import Link from "next/link";
import { arenaEnabled } from "@/lib/arena/flags";
import { allBattles, categoryName, categorySlug, currentTitleFight, factionsOf, isCurrent, title } from "@/lib/arena/host";
import { PosterArt } from "./PosterArt";

/** "Watch the current champion" card for the homepage. */
export function ArenaTeaser() {
  if (!arenaEnabled()) return null;
  const general = title("general");
  const fight = general ? currentTitleFight(general) : null;
  if (!general || !fight) return null;
  const factions = factionsOf(fight);
  return (
    <section className="mt-10">
      <Link
        href="/arena"
        className="group grid overflow-hidden rounded-2xl bg-[#111720] text-[#f1ebdd] ring-1 ring-[#b99a63]/30 sm:grid-cols-[1.2fr_1fr]"
      >
        <div className="aspect-video sm:aspect-auto">
          <PosterArt a={factions.a} b={factions.b} title={`${fight.a.displayName} against ${fight.b.displayName}`} />
        </div>
        <div className="flex flex-col justify-center gap-2 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#b99a63]">New · The Arena</p>
          <p className="font-[family-name:var(--font-fraunces)] text-xl font-semibold">Watch the current champion</p>
          <p className="text-sm leading-6 text-[#c9d1da]">
            {fight.a.displayName} defends the {general.name} title against {fight.b.displayName}. Real rankings decide the result.
          </p>
          <span className="text-sm font-semibold text-[#e2bf6e] group-hover:underline">Enter the arena →</span>
        </div>
      </Link>
    </section>
  );
}

/** "Watch this matchup" for a compare page, only when the two models have a current arena bout. */
export function ArenaMatchupLink({ a, b }: { a: string; b: string }) {
  if (!arenaEnabled()) return null;
  const names = new Set([a, b]);
  const battle = allBattles().find((item) => isCurrent(item) && names.has(item.a.displayName) && names.has(item.b.displayName));
  if (!battle) return null;
  const slug = categorySlug(battle.categoryId);
  const href = battle.kind === "title" && slug ? (slug === "general" ? "/arena" : `/arena/${slug}`) : `/arena/fight/${battle.id}`;
  return (
    <p className="mt-3 text-sm">
      <Link href={href} className="font-semibold text-emerald-300 hover:text-emerald-200">
        ⚔ Watch this matchup in the Arena
      </Link>
      <span className="text-zinc-500"> · {battle.kind === "title" ? `${categoryName(battle.categoryId)} title fight` : `${categoryName(battle.categoryId)} ranking bout`}</span>
    </p>
  );
}
