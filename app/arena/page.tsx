import type { Metadata } from "next";
import Link from "next/link";
import { CategoryTabs, TitleHistory, TitleHolders } from "@/components/arena/ArenaParts";
import { FightView } from "@/components/arena/FightView";
import { currentTitleFight, noticesFor, recentTitleChanges, title, titles } from "@/lib/arena/host";

export const metadata: Metadata = {
  title: "The Arena: today's best AI models, one ring",
  description:
    "Watch today's leading AI models face off in a 3D title fight. Real WhichAI.today rankings decide every result; the arena brings it to life.",
  alternates: { canonical: "/arena" },
  openGraph: {
    title: "The Arena · WhichAI.today",
    description: "The world's best AI models. One arena. Real rankings decide the result.",
    url: "https://whichai.today/arena",
    siteName: "WhichAI.today",
    type: "website",
  },
};

export default function ArenaPage() {
  const general = title("general")!;
  const fight = currentTitleFight(general);
  const next = titles().find((t) => t.slug === "coding");
  return (
    <main className="flex flex-col gap-10">
      <header className="flex flex-col gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">The Arena</p>
        <h1 className="font-[family-name:var(--font-fraunces)] text-4xl font-semibold tracking-tight text-white sm:text-5xl">
          The world&apos;s best AI models. One arena.
        </h1>
        <p className="max-w-2xl text-base leading-7 text-zinc-300">
          Watch today&apos;s leading AI models face off. Real rankings, epic rivalries, and a completely unnecessary amount of drama. The rankings decide
          the official result; the arena brings it to life.
        </p>
        <CategoryTabs current="general" />
      </header>
      {fight ? (
        <FightView
          battle={fight}
          heading={`${general.name} title fight`}
          shareUrl="https://whichai.today/arena"
          next={next ? { href: `/arena/${next.slug}`, label: `${next.name.split(" & ")[0]} title fight` } : null}
          notices={noticesFor(general, fight)}
        />
      ) : (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
          We don&apos;t have comparable ranking evidence for this title fight right now.
        </p>
      )}
      <TitleHolders />
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-white">Recent title changes</h2>
        <TitleHistory events={recentTitleChanges()} showCategory />
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        <Link href="/arena/league" className="flex flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600">
          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">Experimental</span>
          <span className="text-base font-semibold text-white">Tactical League</span>
          <span className="text-sm text-zinc-400">Real models, same rules, their own moves. Results measure one game only. In development.</span>
        </Link>
        <Link href="/arena/methodology" className="flex flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600">
          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">How it works</span>
          <span className="text-base font-semibold text-white">Where every result comes from</span>
          <span className="text-sm text-zinc-400">Title fights replay WhichAI.today&apos;s confirmed rankings. Nothing is simulated or guessed.</span>
        </Link>
      </section>
    </main>
  );
}
