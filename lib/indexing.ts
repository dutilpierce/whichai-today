// Which pages ask search engines to index them. Google judges a young domain by its typical page,
// so short templated pages (change-log entries, retired models, feature-release notes, picker
// steps, unranked tasks) stay reachable and their links followed, but they stay out of the index
// and the sitemap. The sitemap and each page's robots tag read the same rules.
export const NOT_INDEXED = { index: false, follow: true } as const;

/** Tasks with no ranked category only carry a tip and a prompt. */
export const taskIndexed = (task: { category: string }) => task.category !== "";

/** Retired models keep their record for links, but the page is a stub. */
export const modelIndexed = (model: { archived: boolean }) => !model.archived;
