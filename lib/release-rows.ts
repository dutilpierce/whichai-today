import { currentModels } from "./catalog";
import { modelSlug } from "./picks";
import { releaseEntries, type Release } from "./releases";
import type { ReleaseRowData } from "@/components/ReleaseRow";

// Rows for the page, without the evidence quote, and linked to a model page when we rank that model.
export function releaseRows(limit?: number): ReleaseRowData[] {
  const ranked = new Set(currentModels().map((model) => model.slug));
  return releaseEntries()
    .slice(0, limit)
    .map((entry) => {
      const { evidence: _evidence, ...rest } = entry;
      void _evidence;
      const slug = modelSlug(entry.name);
      return { ...rest, ranked: ranked.has(slug) ? slug : null };
    });
}

// A release page gets its own search listing only when we rank its model, because then it adds where the model ranks
// and its matchups. Otherwise the page is a short near copy of its timeline row, and many of those make the site
// read as thin to Google (lib/indexing.ts).
export function releaseIndexed(entry: Pick<Release, "name">) {
  const slug = modelSlug(entry.name);
  return currentModels().some((model) => model.slug === slug);
}
