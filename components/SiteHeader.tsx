"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

function current(path: string, href: string) {
  if (href === "/prompt-builder") return path === "/prompt-builder" || path.startsWith("/prompts");
  if (href === "/compare" || href === "/releases" || href === "/blog") return path === href || path.startsWith(`${href}/`);
  return path === href;
}

export function SiteHeader({ arena = false }: { arena?: boolean }) {
  const path = usePathname();
  const prompt = current(path, "/prompt-builder");
  const guide = current(path, "/which-ai-should-i-use");
  const compare = current(path, "/compare");
  const releases = current(path, "/releases");
  const blog = current(path, "/blog");
  const free = current(path, "/free");
  const inArena = path === "/arena" || path.startsWith("/arena/");

  return (
    <header className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 pt-8">
      <Link href="/" className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="" width={28} height={28} className="h-7 w-7" />
        WhichAI.today
      </Link>
      <nav className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Primary">
        <Link
          href="/prompt-builder"
          aria-current={prompt ? "page" : undefined}
          className="rounded-full bg-zinc-900 px-3 py-1.5 text-sm font-semibold text-emerald-300 shadow-[0_1px_2px_rgba(60,50,35,0.08)] ring-1 ring-inset ring-zinc-700/60 hover:ring-zinc-600"
        >
          Prompt builder
        </Link>
        <Link
          href="/which-ai-should-i-use"
          aria-current={guide ? "page" : undefined}
          className={guide ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
        >
          Which AI
        </Link>
        <Link
          href="/compare"
          aria-current={compare ? "page" : undefined}
          className={compare ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
        >
          Compare
        </Link>
        <Link
          href="/releases"
          aria-current={releases ? "page" : undefined}
          className={releases ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
        >
          Releases
        </Link>
        <Link
          href="/blog"
          aria-current={blog ? "page" : undefined}
          className={blog ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
        >
          Blog
        </Link>
        <Link
          href="/free"
          aria-current={free ? "page" : undefined}
          className={free ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
        >
          Free
        </Link>
        {arena ? (
          <Link
            href="/arena"
            aria-current={inArena ? "page" : undefined}
            className={inArena ? "text-sm font-medium text-white" : "text-sm font-medium text-zinc-400 hover:text-white"}
          >
            Arena <span className="ml-0.5 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-400">New</span>
          </Link>
        ) : null}
      </nav>
    </header>
  );
}
