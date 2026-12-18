// One bout, as a page section: the dark stage band with the 3D player, then the evidence and the written fight in
// the host's own style. Server component; all facts are rendered as HTML before any script runs.
import Link from "next/link";
import { modelBySlug } from "@/lib/catalog";
import { pairBySlug, pairUrl } from "@/lib/compare";
import { describeReplay } from "@/lib/arena/describe";
import { factionsOf, replayOf, title as titleOf, categorySlug, type StoredBattle } from "@/lib/arena/host";
import { modelId } from "@/lib/arena/snapshot";
import type { Evidence, Fighter } from "@/lib/arena/types";
import { formatDay } from "@/lib/picks";
import { ArenaStage } from "./ArenaStage";
import { PosterArt } from "./PosterArt";

const SLOT: Record<Evidence["slot"], string> = {
  champion: "Champion",
  challenger: "Published challenger",
  open: "Best open model",
};

export function scoreText(evidence: Evidence | null) {
  if (!evidence || evidence.score === null) return "no score";
  if (evidence.unit.startsWith("%")) return `${evidence.score}%`;
  if (evidence.unit === "tokens/s") return `${evidence.score} tokens/s`;
  return `${evidence.score}`;
}

export function modeLabel(battle: StoredBattle) {
  return battle.kind === "title" ? "Championship · Ranking-based cinematic" : "Ranking bout · Ranking-based cinematic";
}

export function resultTitle(battle: StoredBattle, category: string) {
  if (battle.outcome === "draw") return `${battle.a.displayName} and ${battle.b.displayName} are level.`;
  const winner = battle.outcome === "a" ? battle.a : battle.b;
  return battle.kind === "title" ? `${winner.displayName} holds the ${category} title.` : `${winner.displayName} wins the ranking bout.`;
}

function compareHref(a: string, b: string) {
  const href = pairUrl(a, b);
  return pairBySlug(href.split("/").pop() ?? "") ? href : null;
}

function FighterEvidence({ fighter, won, factionName }: { fighter: Fighter; won: boolean; factionName: string }) {
  const evidence = fighter.evidence;
  const model = modelBySlug(modelId(fighter.displayName));
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">
        {evidence ? SLOT[evidence.slot] : "Exhibition"} · {factionName}
      </p>
      <p className="text-lg font-semibold text-white">
        {model ? (
          <Link href={`/models/${model.slug}`} className="hover:text-emerald-300">
            {fighter.displayName}
          </Link>
        ) : (
          fighter.displayName
        )}{" "}
        <span className="text-sm font-normal text-zinc-500">by {fighter.provider}</span>
      </p>
      <p className="text-2xl font-semibold tabular-nums text-white">
        {scoreText(evidence)} <span className="text-sm font-normal text-zinc-500">on {evidence?.primarySignal}</span>
        {won ? <span className="ml-2 rounded-full bg-emerald-300/10 px-2 py-0.5 align-middle text-xs font-semibold text-emerald-300">Winner</span> : null}
      </p>
      {evidence?.context ? <p className="text-sm leading-6 text-zinc-400">{evidence.context}</p> : null}
      <p className="text-xs text-zinc-500">
        {evidence?.checked ? `Checked ${formatDay(evidence.checked)}. ` : ""}
        {evidence?.sourceUrl ? (
          <a href={evidence.sourceUrl} className="text-emerald-300 hover:text-emerald-200" rel="noopener">
            View source
          </a>
        ) : null}
      </p>
    </div>
  );
}

export function FightView({
  battle,
  heading,
  shareUrl,
  next,
  notices = [],
  headingLevel = "h2",
}: {
  battle: StoredBattle;
  heading: string;
  shareUrl: string;
  next?: { href: string; label: string } | null;
  notices?: string[];
  headingLevel?: "h1" | "h2";
}) {
  const { replay } = replayOf(battle);
  const factions = factionsOf(battle);
  const slug = categorySlug(battle.categoryId);
  const t = slug ? titleOf(slug) : null;
  const category = t?.name ?? "Exhibition";
  const compare = compareHref(battle.a.displayName, battle.b.displayName);
  const links = [
    ...(compare ? [{ href: compare, label: "Compare these models" }] : []),
    ...(slug ? [{ href: `/${slug}`, label: `${category} rankings` }] : []),
    { href: `/arena/fight/${battle.id}`, label: "Battle record" },
    { href: "/arena/methodology", label: "How the arena works" },
  ];
  const H = headingLevel;
  const winnerSide = battle.outcome === "a" || battle.outcome === "b" ? battle.outcome : null;
  return (
    <section className="flex flex-col gap-6">
      <div className="rounded-3xl bg-[#111720] p-4 text-[#f1ebdd] shadow-[0_40px_90px_-40px_rgba(17,23,32,0.9)] sm:p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#b99a63]">{modeLabel(battle)}</p>
            <H className="mt-1 font-[family-name:var(--font-fraunces)] text-2xl font-semibold tracking-tight text-[#f1ebdd] sm:text-3xl">{heading}</H>
          </div>
          <p className="text-xs text-[#a5afba]">Ranking snapshot: {formatDay(battle.rankingsDate ?? battle.firstPublished)}</p>
        </div>
        {notices.map((notice) => (
          <p key={notice} className="mb-3 rounded-lg bg-[#19212c] px-3 py-2 text-sm leading-6 text-[#e7d7b0] ring-1 ring-[#b99a63]/30">
            {notice}
          </p>
        ))}
        {replay ? (
          <ArenaStage
            replay={replay}
            a={{ name: battle.a.displayName, provider: battle.a.provider, faction: factions.a, scoreLabel: scoreText(battle.a.evidence) }}
            b={{ name: battle.b.displayName, provider: battle.b.provider, faction: factions.b, scoreLabel: scoreText(battle.b.evidence) }}
            outcome={battle.outcome === "unresolved" ? "draw" : battle.outcome}
            heading={heading}
            modeLabel={modeLabel(battle)}
            resultTitle={resultTitle(battle, category)}
            resultReason={battle.outcomeReason}
            dateLabel={`Based on WhichAI.today's published ${t?.primarySignal ?? ""} ranking, ${formatDay(battle.rankingsDate ?? battle.firstPublished)}.`}
            shareUrl={shareUrl}
            shareTitle={`${heading} · WhichAI Arena`}
            links={links}
            next={next ?? null}
            poster={<PosterArt a={factions.a} b={factions.b} title={`${battle.a.displayName} against ${battle.b.displayName}`} />}
          />
        ) : (
          <p className="rounded-lg bg-[#19212c] p-4 text-sm text-[#f1ebdd]">This replay couldn&apos;t be verified, so it isn&apos;t shown. The result below still stands.</p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-white">Why {winnerSide ? (winnerSide === "a" ? battle.a.displayName : battle.b.displayName) : "it's level"}</h2>
        <p className="text-base leading-7 text-zinc-300">{battle.outcomeReason}</p>
        <p className="text-sm leading-6 text-zinc-500">
          This is a cinematic replay of WhichAI.today&apos;s published ranking, not a live test of the models. The rankings decide the result before the
          fight starts; the arena brings it to life.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FighterEvidence fighter={battle.a} won={battle.outcome === "a"} factionName={factions.a.name} />
          <FighterEvidence fighter={battle.b} won={battle.outcome === "b"} factionName={factions.b.name} />
        </div>
      </div>

      {replay ? (
        <details className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-white">Read the fight</summary>
          <ol className="mt-3 flex flex-col gap-1 text-sm leading-6 text-zinc-400">
            {describeReplay(replay, { a: battle.a.displayName, b: battle.b.displayName }).map((line) => (
              <li key={`${line.tick}-${line.text}`}>
                <span className="mr-2 font-mono text-xs text-zinc-500">{line.at}</span>
                {line.text}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
