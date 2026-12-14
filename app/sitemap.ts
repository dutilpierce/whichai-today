import type { MetadataRoute } from "next";
import { appList } from "@/lib/apps";
import { blogPosts } from "@/lib/blog";
import { modelRecords } from "@/lib/catalog";
import { indexedPairs } from "@/lib/compare";
import { modelIndexed, pairIndexed, taskIndexed } from "@/lib/indexing";
import { arenaEnabled } from "@/lib/arena/flags";
import { titles as arenaTitles } from "@/lib/arena/host";
import { releaseIndexed } from "@/lib/release-rows";
import { releaseEntries } from "@/lib/releases";
import { pageDates } from "@/lib/freshness";
import { categoryEntries } from "@/lib/picks";
import audiencesFile from "@/lib/audiences.json";
import guidesFile from "@/lib/prompt-guides.json";
import pairsFile from "@/lib/pairs.json";
import tasksFile from "@/lib/tasks.json";

function item(path: string, changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"], priority: number) {
  return {
    url: path === "/" ? "https://whichai.today" : `https://whichai.today${path}`,
    lastModified: pageDates(path).lastModified,
    changeFrequency,
    priority,
  };
}

// Only pages that ask to be indexed (lib/indexing.ts). Picker steps, the suggest form, change-log entries, retired
// models, task pages, app matchups, and releases of models we don't rank are left out.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    item("/", "daily", 1),
    item("/about", "monthly", 0.8),
    item("/faq", "daily", 0.7),
    item("/methodology", "monthly", 0.6),
    item("/alerts", "weekly", 0.5),
    item("/privacy", "monthly", 0.3),
    item("/data", "daily", 0.5),
    item("/free", "daily", 0.6),
    item("/prompt-builder", "monthly", 0.5),
    item("/which-ai-should-i-use", "daily", 0.8),
    ...audiencesFile.audiences.map((audience) => item(`/for/${audience.slug}`, "weekly", 0.5)),
    ...appList().map((app) => item(`/apps/${app.slug}`, "weekly", 0.5)),
    ...pairsFile.pairs
      .filter((pair) => appList().some((app) => app.slug === pair.left) && appList().some((app) => app.slug === pair.right))
      .filter(pairIndexed)
      .map((pair) => item(`/vs/${pair.slug}`, "daily", 0.6)),
    ...Object.keys(guidesFile.guides).map((assistant) => item(`/prompts/${assistant}`, "monthly", 0.5)),
    item("/embed", "weekly", 0.4),
    item("/tasks", "weekly", 0.6),
    ...tasksFile.tasks.filter(taskIndexed).map((task) => item(`/tasks/${task.slug}`, "daily", 0.6)),
    ...categoryEntries().map(([, category]) => item(`/${category.slug}`, "daily", 0.7)),
    item("/changes", "daily", 0.6),
    item("/releases", "hourly", 0.8),
    item("/blog", "weekly", 0.8),
    ...blogPosts().map((post) => item(`/blog/${post.slug}`, "weekly", 0.7)),
    ...releaseEntries().filter(releaseIndexed).map((entry) => item(`/releases/${entry.id}`, "monthly", 0.5)),
    ...modelRecords().filter(modelIndexed).map((model) => item(`/models/${model.slug}`, "daily", 0.6)),
    item("/compare", "daily", 0.8),
    ...indexedPairs().map((record) => item(`/compare/${record.pair}`, "daily", 0.7)),
    // The arena's substantive pages, only when the feature is on. Battle records and the league stay out (noindex).
    ...(arenaEnabled()
      ? [
          item("/arena", "weekly", 0.6),
          item("/arena/methodology", "monthly", 0.4),
          ...arenaTitles()
            .filter((t) => t.slug !== "general")
            .map((t) => item(`/arena/${t.slug}`, "weekly", 0.5)),
        ]
      : []),
  ];
}
