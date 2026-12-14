import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArenaStage } from "@/components/arena/ArenaStage";
import { PosterArt } from "@/components/arena/PosterArt";
import { FACTIONS, type Faction } from "@/lib/arena/factions";
import { leagueEnabled } from "@/lib/arena/flags";
import fixtures from "@/lib/arena/league/fixtures.json";
import { RULES_V1_VERSION } from "@/lib/arena/league/rules";
import type { Replay } from "@/lib/arena/types";

export const metadata: Metadata = {
  title: "Tactical League (experimental) · The Arena",
  description: "An experimental league where AI models choose their own moves in a fixed, fair strategy game. Results measure this game only.",
  alternates: { canonical: "/arena/league" },
  // No real games yet: nothing here is a search landing page until there is.
  robots: { index: false, follow: true },
};

// Practice colors for scripted fixtures: deliberately no provider faction, so nobody mistakes them for real models.
const PRACTICE: [Faction, Faction] = [
  { ...FACTIONS.independent, id: "practice-a", name: "Practice House (scripted)", primary: "#7b8088", trim: "#c9b37a", glow: "#e8e2d0" },
  { ...FACTIONS.independent, id: "practice-b", name: "Practice House (scripted)", primary: "#6e5d4b", secondary: "#2f2a33", trim: "#b9a6e8", glow: "#d7c8ff", weapon: "staff", helm: "hood" },
];

type FixtureMatch = (typeof fixtures.matches)[number];
const strategy = (id: string) => id.replace("scripted:", "");

export default function LeaguePage() {
  if (!leagueEnabled()) notFound();
  const matches = fixtures.matches as FixtureMatch[];
  // The fixture with the most action makes the clearest demonstration of the engine.
  const demo = [...matches]
    .filter((m) => m.replay.events.some((e) => e.kind === "result" && e.outcome !== "draw"))
    .sort((p, q) => q.replay.events.filter((e) => e.kind === "damage").length - p.replay.events.filter((e) => e.kind === "damage").length)[0];
  const replay = demo.replay as unknown as Replay;
  const aName = `Scripted: ${strategy(demo.record.seats.a.participantId)}`;
  const bName = `Scripted: ${strategy(demo.record.seats.b.participantId)}`;
  const outcome = replay.events.find((e) => e.kind === "result");
  const winner = outcome && outcome.kind === "result" ? outcome.outcome : "draw";
  return (
    <main className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
          <Link href="/arena" className="hover:text-white">
            The Arena
          </Link>{" "}
          · Experimental
        </p>
        <h1 className="font-[family-name:var(--font-fraunces)] text-3xl font-semibold tracking-tight text-white sm:text-4xl">Tactical League</h1>
        <p className="max-w-2xl text-base leading-7 text-zinc-300">
          Real models. Same rules. Their moves decide the match. Results measure this game only, never general ability, and never change WhichAI.today&apos;s
          rankings.
        </p>
        <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm leading-6 text-zinc-400">
          <strong className="text-white">Status: no rated games yet.</strong> The rules engine, fairness checks and cost guard are built and tested. Live
          model games stay switched off until real API access and a spending cap are approved, so there is no league table to show. The match below is a
          practice fixture between two scripted strategies, not AI models.
        </p>
      </header>

      <section className="rounded-3xl bg-[#111720] p-4 text-[#f1ebdd] sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#b99a63]">Fixture · scripted strategies · not a model game</p>
        <h2 className="mt-1 mb-4 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-[#f1ebdd]">
          {aName.replace("Scripted: ", "")} vs {bName.replace("Scripted: ", "")}
        </h2>
        <ArenaStage
          replay={replay}
          a={{ name: aName, provider: "scripted", faction: PRACTICE[0], scoreLabel: "" }}
          b={{ name: bName, provider: "scripted", faction: PRACTICE[1], scoreLabel: "" }}
          outcome={winner === "a" || winner === "b" ? winner : "draw"}
          heading="Tactical League practice fixture"
          modeLabel="Tactical League · practice fixture"
          resultTitle={winner === "draw" ? "A draw." : `${winner === "a" ? aName : bName} wins the practice game.`}
          resultReason={`Decided by the ${RULES_V1_VERSION} rules engine from the two scripted strategies' moves. No AI model played.`}
          dateLabel="Practice fixture."
          shareUrl="https://whichai.today/arena/league"
          shareTitle="Tactical League practice fixture"
          links={[{ href: "/arena/methodology#league", label: "League rules" }]}
          poster={<PosterArt a={PRACTICE[0]} b={PRACTICE[1]} title="Two scripted practice fighters" />}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-white">Rules ({RULES_V1_VERSION})</h2>
        <p className="text-sm leading-6 text-zinc-400">
          Three distance bands, 100 health, 50 energy, 16 rounds. Each round both sides pick one move at the same time from the same list: approach, retreat,
          strike, heavy, cast, guard, counter, focus. Moves resolve in a fixed order with whole numbers and no dice. Both sides get identical stats; faction
          art is cosmetic. Every model gets the same plain prompt and only sees the public game state.
        </p>
        <h2 className="text-lg font-semibold text-white">Fairness, measured before any model plays</h2>
        <p className="text-sm leading-6 text-zinc-400">
          Across 4,200 simulated games between six scripted strategies (mirrored seats), seat A won exactly half of decided games. Two issues are open and
          published, not hidden: 30.8% of games end in a double knockout draw, and a two-move lookahead strategy wins most games. A revised rule set is drafted
          for testing; v1 stays frozen until a new version is published with fresh results.
        </p>
        <h2 className="text-lg font-semibold text-white">What a result will mean</h2>
        <p className="text-sm leading-6 text-zinc-400">
          Wins, draws and losses in this one game, with sample sizes, forfeits and outages shown separately. A pairing is provisional until it has at least
          20 completed games. Cost, speed and reliability are reported apart from strategy. No smartest-AI claims.
        </p>
      </section>
    </main>
  );
}
