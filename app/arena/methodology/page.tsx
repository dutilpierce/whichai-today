import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "How the Arena works",
  description:
    "Every Arena result comes from WhichAI.today's published rankings. How title fights, ranking bouts, the Tactical League and corrections work.",
  alternates: { canonical: "/arena/methodology" },
};

const MODES = [
  ["Championship", "Confirmed WhichAI.today category ranking", "A visual dramatization of a published ranking"],
  ["Ranking bout", "Two published models' scores on the same primary board", "Which of the two ranks higher on that board"],
  ["Tactical League", "Validated moves from pinned model APIs in one fixed game", "Performance in this game and configuration only"],
];

export default function ArenaMethodologyPage() {
  return (
    <main className="flex max-w-3xl flex-col gap-6 text-base leading-7 text-zinc-300">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
        <Link href="/arena" className="hover:text-white">
          The Arena
        </Link>{" "}
        · How it works
      </p>
      <h1 className="font-[family-name:var(--font-fraunces)] text-3xl font-semibold tracking-tight text-white sm:text-4xl">How the Arena works</h1>
      <p>The rankings decide the official result. The arena brings it to life. It never runs the models, never guesses, and never overrides the rankings.</p>

      <h2 className="text-xl font-semibold text-white">Three modes, never mixed</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-zinc-500">
            <tr>
              <th className="py-2 pr-4 font-semibold">Mode</th>
              <th className="py-2 pr-4 font-semibold">Who decides the result</th>
              <th className="py-2 font-semibold">What it claims</th>
            </tr>
          </thead>
          <tbody>
            {MODES.map(([mode, source, claim]) => (
              <tr key={mode} className="border-t border-zinc-800">
                <td className="py-2 pr-4 font-semibold text-white">{mode}</td>
                <td className="py-2 pr-4">{source}</td>
                <td className="py-2">{claim}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Every fight, replay and share card is labeled with its mode.</p>

      <h2 className="text-xl font-semibold text-white">Title fights</h2>
      <p>
        Each text category has a champion: the leader WhichAI.today has confirmed on that category&apos;s primary board, under the site&apos;s{" "}
        <Link href="/methodology" className="text-emerald-300 hover:text-emerald-200">
          two-week confirmation rule
        </Link>
        . The title fight is the champion against the site&apos;s published challenger (the top alternative). The champion keeps the belt because the
        published ranking says so, decided before the animation starts. If the stored scores ever disagreed with the confirmed title, the arena would show no
        result rather than pick one.
      </p>
      <ul className="list-disc pl-5">
        <li>A lead of 1% or less is labeled a close race and gets a hard-fought fight, never a draw. A close race is not a tie.</li>
        <li>A contender still being confirmed is shown as under review. The confirmed title does not change until the site confirms it.</li>
        <li>A change in how a category is measured is shown as a method update, not a defeat.</li>
        <li>There is no overall champion across categories. General &amp; Everyday is the main belt because it is the general category, and it is labeled that way.</li>
        <li>Images and video are not part of these fights. Text, image and video models are never compared as if they were the same.</li>
      </ul>

      <h2 className="text-xl font-semibold text-white">What the fight shows, and what it doesn&apos;t</h2>
      <p>
        Health bars, hits and the size of a win are choreography. A fight that looks close does not mean the scores are close by any particular amount, and
        nothing on screen is a measured statistic except the scores in the evidence panel. Fights are built from a fixed seed, so the same record always plays
        the same way, and each one is checked before it is shown: the right winner, no hits after the end, health that adds up.
      </p>

      <h2 className="text-xl font-semibold text-white">Records and corrections</h2>
      <p>
        Every bout is stored as a record with an id derived from its evidence. When the rankings move, new bouts get new records and old ones stay viewable
        as history. If WhichAI.today corrects a ranking, the old record is marked superseded and links to the corrected one. Nothing is rewritten quietly.
        Rankings over 14 days old are flagged; after 30 days no new official fights are published until they are rechecked.
      </p>

      <h2 id="league" className="text-xl font-semibold text-white">
        The Tactical League
      </h2>
      <p>
        A separate, experimental mode where models choose their own moves in a small fixed strategy game with identical stats for both sides. It measures
        play in that game only and never affects the rankings. It is not live yet: games need approved API access and a spending cap. See{" "}
        <Link href="/arena/league" className="text-emerald-300 hover:text-emerald-200">
          the league page
        </Link>
        .
      </p>

      <h2 className="text-xl font-semibold text-white">Characters</h2>
      <p>
        Factions such as The Order or The Celestials are original creative inventions grouped by provider so fans can follow a house. They are not company
        emblems, endorsements, or claims about any company&apos;s character, and every faction gets the same craft and the same rules. A strong model never
        gets better-looking art. All art and sound are original to WhichAI.today.
      </p>
    </main>
  );
}
