import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FightView } from "@/components/arena/FightView";
import { allBattles, battleById, categoryName, categorySlug, isCurrent, noticesFor, replayOf, title } from "@/lib/arena/host";
import { formatDay } from "@/lib/picks";

// Every page is prerendered from generateStaticParams; an unknown id renders a 404, so blocking is fine.
export const instant = false;

export function generateStaticParams() {
  return allBattles().map((battle) => ({ battleId: battle.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ battleId: string }> }): Promise<Metadata> {
  const { battleId } = await params;
  const battle = battleById(battleId);
  if (!battle) return {};
  const heading = `${battle.a.displayName} vs ${battle.b.displayName}`;
  return {
    title: `${heading} · Arena battle record`,
    description: battle.outcomeReason,
    alternates: { canonical: `/arena/fight/${battle.id}` },
    // Individual records support the category pages; they are shareable but not search landing pages.
    robots: { index: false, follow: true },
    openGraph: { title: `${heading} · WhichAI Arena`, description: battle.outcomeReason, url: `https://whichai.today/arena/fight/${battle.id}`, siteName: "WhichAI.today", type: "website" },
  };
}

export default async function BattlePage({ params }: { params: Promise<{ battleId: string }> }) {
  const { battleId } = await params;
  const battle = battleById(battleId);
  if (!battle) notFound();
  const category = categoryName(battle.categoryId);
  const slug = categorySlug(battle.categoryId);
  const current = isCurrent(battle);
  const { replay } = replayOf(battle);
  const notices = [
    ...(current ? [] : [`Historical record from ${formatDay(battle.firstPublished)}. The rankings have moved since; the current bout is on the category page.`]),
    ...(slug ? noticesFor(title(slug), battle) : []),
  ];
  const heading = `${battle.a.displayName} vs ${battle.b.displayName}`;
  return (
    <main className="flex flex-col gap-8">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
        <Link href="/arena" className="hover:text-white">
          The Arena
        </Link>
        {slug ? (
          <>
            {" · "}
            <Link href={slug === "general" ? "/arena" : `/arena/${slug}`} className="hover:text-white">
              {category}
            </Link>
          </>
        ) : null}{" "}
        · Battle record
      </p>
      <FightView battle={battle} heading={heading} headingLevel="h1" shareUrl={`https://whichai.today/arena/fight/${battle.id}`} notices={notices} />
      <section className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
        <h2 className="text-base font-semibold text-white">Record</h2>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <div>
            <dt className="inline text-zinc-500">Battle id: </dt>
            <dd className="inline font-mono text-xs">{battle.id}</dd>
          </div>
          <div>
            <dt className="inline text-zinc-500">First published: </dt>
            <dd className="inline">{formatDay(battle.firstPublished)}</dd>
          </div>
          <div>
            <dt className="inline text-zinc-500">Kind: </dt>
            <dd className="inline">{battle.kind === "title" ? "Title fight" : "Ranking bout"}</dd>
          </div>
          <div>
            <dt className="inline text-zinc-500">Engine: </dt>
            <dd className="inline font-mono text-xs">
              {battle.engineVersion} · {battle.storyboardVersion}
            </dd>
          </div>
          {replay ? (
            <div className="sm:col-span-2">
              <dt className="inline text-zinc-500">Replay hash (SHA-256): </dt>
              <dd className="inline break-all font-mono text-xs">{replay.hash}</dd>
            </div>
          ) : null}
        </dl>
        <p className="text-xs leading-5 text-zinc-500">
          Records are immutable. If WhichAI.today corrects a ranking, the old record is marked superseded and the corrected bout gets a new record.
        </p>
      </section>
    </main>
  );
}
