import Link from "next/link";
import type { Metadata } from "next";
import { NOT_INDEXED } from "@/lib/indexing";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { changeById, confirmedChanges, methodologyUpdates } from "@/lib/catalog";
import { changeTitle, entryKind, formatDay } from "@/lib/picks";
import { changeArticle, pageGraph } from "@/lib/schema";

export function generateStaticParams() {
  return [...confirmedChanges(), ...methodologyUpdates()].map((change) => ({ id: change.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const change = changeById(id);
  if (!change) return {};
  const title = changeTitle(change, change.slug);
  const description = change.evidence;
  const url = `https://whichai.today/changes/${id}`;
  return {
    title,
    description,
    alternates: { canonical: `/changes/${id}` },
    robots: NOT_INDEXED,
    openGraph: { title, description, url, siteName: "WhichAI.today", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function ChangePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const change = changeById(id);
  if (!change) notFound();
  const leader = change.category.leader;
  const path = `/changes/${id}`;
  const title = changeTitle(change, change.slug);
  const crumbs = [
    { name: "Home", path: "/" },
    { name: "Changes", path: "/changes" },
    { name: title, path },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <JsonLd data={pageGraph(path, crumbs, [changeArticle(change, change.slug, path)])} />
      <main>
        <Link href="/changes" className="text-sm text-zinc-400 hover:text-white">
          All changes
        </Link>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          {changeTitle(change, change.slug)}
        </h1>
        <p className="mt-4 text-sm text-zinc-400">{formatDay(change.date)}</p>
        <p className="mt-4 text-base leading-7 text-zinc-300">{change.evidence}</p>
        {entryKind(change) === "methodology" ? (
          <p className="mt-4 text-base leading-7 text-zinc-300">
            This is a change in how the category is ranked, not a model pulling ahead. It is not sent as an alert.
          </p>
        ) : (
          <p className="mt-4 text-base leading-7 text-zinc-300">
            The previous leader was {change.previous}. {leader.where_to_get}
          </p>
        )}
        <p className="mt-6">
          <Link href={`/${change.slug}`} className="text-sm font-medium text-emerald-300 hover:text-emerald-200">
            {change.category.emoji} {change.category.display_name}
          </Link>
        </p>
      </main>
    </div>
  );
}
