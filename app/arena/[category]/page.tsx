import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CategoryTabs, TitleHistory } from "@/components/arena/ArenaParts";
import { FightView, scoreText } from "@/components/arena/FightView";
import { currentBattles, currentTitleFight, historyFor, noticesFor, title, titles } from "@/lib/arena/host";

// "general" lives at /arena itself.
// Every page is prerendered from generateStaticParams; an unknown id renders a 404, so blocking is fine.
export const instant = false;

export function generateStaticParams() {
  return titles()
    .filter((t) => t.slug !== "general")
    .map((t) => ({ category: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  const t = title(category);
  if (!t || t.slug === "general") return {};
  const heading = `${t.name} title fight: ${t.champion.displayName} vs ${t.challenger.displayName}`;
  const description = `${t.champion.displayName} defends the ${t.name} title against ${t.challenger.displayName} in a 3D cinematic of WhichAI.today's published ${t.primarySignal} ranking.`;
  return {
    title: heading,
    description,
    alternates: { canonical: `/arena/${t.slug}` },
    openGraph: { title: heading, description, url: `https://whichai.today/arena/${t.slug}`, siteName: "WhichAI.today", type: "website" },
  };
}

export default async function ArenaCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  const t = title(category);
  if (!t || t.slug === "general") notFound();
  const fight = currentTitleFight(t);
  const bouts = currentBattles(t).filter((battle) => battle.kind === "ranking");
  const order = titles();
  const nextTitle = order[(order.findIndex((item) => item.slug === t.slug) + 1) % order.length];
  return (
    <main className="flex flex-col gap-10">
      <header className="flex flex-col gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
          <Link href="/arena" className="hover:text-white">
            The Arena
          </Link>{" "}
          · {t.name}
        </p>
        <h1 className="font-[family-name:var(--font-fraunces)] text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          {t.emoji} {t.name} title
        </h1>
        <p className="max-w-2xl text-base leading-7 text-zinc-300">
          {t.champion.displayName} holds the belt on {t.primarySignal}, WhichAI.today&apos;s primary board for this category. {t.badge}.
        </p>
        <CategoryTabs current={t.slug} />
      </header>
      {fight ? (
        <FightView
          battle={fight}
          heading={`${t.name} title fight`}
          shareUrl={`https://whichai.today/arena/${t.slug}`}
          next={nextTitle ? { href: nextTitle.slug === "general" ? "/arena" : `/arena/${nextTitle.slug}`, label: `${nextTitle.name.split(" & ")[0]} title fight` } : null}
          notices={noticesFor(t, fight)}
        />
      ) : (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
          We don&apos;t have comparable ranking evidence for this title fight right now, so there is no official result.
        </p>
      )}
      {bouts.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-white">Ranking bouts</h2>
          <p className="text-sm leading-6 text-zinc-500">Same board, same category, no title on the line.</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {bouts.map((battle) => {
              const winner = battle.outcome === "a" ? battle.a : battle.outcome === "b" ? battle.b : null;
              return (
                <li key={battle.id}>
                  <Link href={`/arena/fight/${battle.id}`} className="flex h-full flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600">
                    <span className="text-base font-semibold text-white">
                      {battle.a.displayName} vs {battle.b.displayName}
                    </span>
                    <span className="text-sm text-zinc-400">
                      {winner ? `${winner.displayName} wins` : "Level"}: {scoreText(battle.a.evidence)} to {scoreText(battle.b.evidence)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-white">Title history</h2>
        <TitleHistory events={historyFor(t.id)} />
      </section>
    </main>
  );
}
