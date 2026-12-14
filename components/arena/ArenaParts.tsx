// Small server components shared by the arena pages: category tabs, title holders, title history.
import Link from "next/link";
import { factionFor } from "@/lib/arena/factions";
import { titles } from "@/lib/arena/host";
import type { TitleEvent } from "@/lib/arena/types";
import { formatDay } from "@/lib/picks";
import { scoreText } from "./FightView";

export function CategoryTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Arena categories" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
      {titles().map((t) => {
        const active = t.slug === current;
        return (
          <Link
            key={t.slug}
            href={t.slug === "general" ? "/arena" : `/arena/${t.slug}`}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium ring-1 ring-inset ${
              active ? "bg-[#111720] text-[#f1ebdd] ring-[#b99a63]" : "bg-zinc-900 text-zinc-300 ring-zinc-800 hover:ring-zinc-600"
            }`}
          >
            <span aria-hidden="true">{t.emoji}</span>
            {t.name.split(" & ")[0].replace(", Math", "")}
          </Link>
        );
      })}
    </nav>
  );
}

export function TitleHolders() {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-white">Current title holders</h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {titles().map((t) => {
          const faction = factionFor(t.champion.provider);
          return (
            <li key={t.slug}>
              <Link
                href={t.slug === "general" ? "/arena" : `/arena/${t.slug}`}
                className="flex h-full flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-900 p-4 hover:border-zinc-600"
              >
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">
                  {t.emoji} {t.name}
                </span>
                <span className="text-base font-semibold text-white">{t.champion.displayName}</span>
                <span className="flex items-center gap-2 text-xs text-zinc-500">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: faction.primary, boxShadow: `0 0 0 2px ${faction.trim}` }} aria-hidden="true" />
                  {faction.name} · {scoreText(t.champion.evidence)} on {t.primarySignal}
                </span>
                <span className="text-xs text-zinc-500">
                  {t.badge}
                  {t.pending ? ` · contender under review: ${t.pending.name}` : ""}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const EVENT_LABEL: Record<TitleEvent["type"], string> = {
  began: "Tracking began",
  change: "New champion",
  methodology: "Method update",
};

export function TitleHistory({ events, showCategory = false }: { events: TitleEvent[]; showCategory?: boolean }) {
  if (!events.length) return <p className="text-sm text-zinc-500">No title changes recorded yet.</p>;
  const name = new Map(titles().map((t) => [t.id, t]));
  return (
    <ol className="flex flex-col gap-2">
      {events.map((event) => {
        const t = name.get(event.categoryId);
        return (
          <li key={`${event.categoryId}-${event.date}-${event.holder}`} className="rounded-xl border border-zinc-800 bg-zinc-900 p-3">
            <p className="text-xs text-zinc-500">
              {formatDay(event.date)} · {EVENT_LABEL[event.type]}
              {showCategory && t ? ` · ${t.name}` : ""}
            </p>
            <p className="text-sm text-white">
              {event.type === "methodology"
                ? `${event.holder} leads after a change to how the category is measured${event.previous ? ` (was ${event.previous})` : ""}. Not a defeat.`
                : event.previous
                  ? `${event.holder} took the title from ${event.previous}.`
                  : `${event.holder} held the title when tracking began.`}
            </p>
            {event.evidence ? <p className="text-xs leading-5 text-zinc-500">{event.evidence}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}
