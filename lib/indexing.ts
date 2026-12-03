// Which pages ask search engines to index them. Google judges a young domain by its typical page,
// so short templated pages (change-log entries, retired models, feature-release notes, picker
// steps, task pages, app matchups) stay reachable and their links followed, but they stay out of the
// index and the sitemap. The sitemap and each page's robots tag read the same rules.
//
// Google's November 2026 core update (Nov 10-24) took the site from a few impressions a day to none. It hit
// look-alike pages hardest. Measured on Dec 2: about 90% of each task page's text was the same ranking cards
// its category page shows, and the ChatGPT/Claude/Gemini matchups were over 90% the same as each other.
export const NOT_INDEXED = { index: false, follow: true } as const;

/**
 * Task pages add a tip and a prompt on top of their category's ranking cards, so the category page is the one to
 * index. Add a task's slug here only once it has guidance of its own that the category page doesn't repeat.
 */
const INDEXED_TASKS = new Set<string>([]);
export const taskIndexed = (task: { slug: string; category: string }) =>
  task.category !== "" && INDEXED_TASKS.has(task.slug);

/** App matchups are built from the same app facts and differ by a line or two. Same rule: add a slug once it doesn't. */
const INDEXED_PAIRS = new Set<string>([]);
export const pairIndexed = (pair: { slug: string }) => INDEXED_PAIRS.has(pair.slug);

/** Retired models keep their record for links, but the page is a stub. */
export const modelIndexed = (model: { archived: boolean }) => !model.archived;
