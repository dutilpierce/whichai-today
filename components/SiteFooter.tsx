import Link from "next/link";
import { CategoryLinks } from "@/components/CategoryLinks";
import { appList } from "@/lib/apps";
import audiencesFile from "@/lib/audiences.json";
import models from "@/lib/models.json";
import pairsFile from "@/lib/pairs.json";
import guidesFile from "@/lib/prompt-guides.json";
import { formatDay } from "@/lib/picks";

type FooterLink = { href: string; label: string };

// Guide pages that nothing else links to on every page. Without these links Google finds them only through the
// sitemap and tends to leave them out of its index.
function guideRows(): { title: string; links: FooterLink[] }[] {
  const apps = appList();
  const appName = (slug: string) => apps.find((app) => app.slug === slug)?.name;
  const matchups = pairsFile.pairs.flatMap((pair) => {
    const left = appName(pair.left);
    const right = appName(pair.right);
    return left && right ? [{ href: `/vs/${pair.slug}`, label: `${left} vs ${right}` }] : [];
  });
  return [
    { title: "Matchups", links: matchups },
    {
      title: "Best AI for",
      links: [
        ...audiencesFile.audiences.map((audience) => ({ href: `/for/${audience.slug}`, label: audience.name })),
        { href: "/tasks", label: "Every task" },
      ],
    },
    { title: "Apps", links: apps.map((app) => ({ href: `/apps/${app.slug}`, label: app.name })) },
    {
      title: "Prompt guides",
      links: Object.entries(guidesFile.guides).map(([slug, guide]) => ({ href: `/prompts/${slug}`, label: guide.name })),
    },
  ];
}

export function SiteFooter({ includeChanges = false }: { includeChanges?: boolean }) {
  const reviewed = formatDay(models.last_updated);

  return (
    <footer className="mx-auto mt-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8 text-xs text-zinc-500">
      <CategoryLinks />
      <nav className="flex flex-col gap-2" aria-label="Guides">
        {guideRows().map((row) => (
          <p key={row.title} className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="text-zinc-500">{row.title}:</span>
            {row.links.map((link) => (
              <Link key={link.href} href={link.href} className="text-zinc-400 hover:text-white">
                {link.label}
              </Link>
            ))}
          </p>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          Rankings compiled from LMArena, Artificial Analysis, Vals AI, and
          SWE-bench, last reviewed {reviewed}. No affiliate links. No paid placement.
        </p>
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Site">
          <Link href="/about" className="text-zinc-400 hover:text-white">
            About
          </Link>
          <Link href="/faq" className="text-zinc-400 hover:text-white">
            FAQ
          </Link>
          <Link href="/privacy" className="text-zinc-400 hover:text-white">
            Privacy
          </Link>
          <Link href="/methodology" className="text-zinc-400 hover:text-white">
            Methodology
          </Link>
          <Link href="/data" className="text-zinc-400 hover:text-white">
            Data
          </Link>
          <Link href="/blog" className="text-zinc-400 hover:text-white">
            Weekly roundup
          </Link>
          <Link href="/compare" className="text-zinc-400 hover:text-white">
            Compare
          </Link>
          {includeChanges ? (
            <Link href="/changes" className="text-zinc-400 hover:text-white">
              Changes
            </Link>
          ) : null}
          <Link href="/alerts" className="text-zinc-400 hover:text-white">
            Get alerts
          </Link>
          <Link href="/suggest" className="text-zinc-400 hover:text-white">
            Suggest
          </Link>
          <Link href="/embed" className="text-zinc-400 hover:text-white">
            Embed
          </Link>
        </nav>
      </div>
    </footer>
  );
}
