import guidesFile from "./task-guides.json";

export type TaskGuide = {
  updated: string;
  intro: string[];
  sections: { heading: string; paragraphs?: string[]; list?: string[] }[];
  prompts: { label: string; text: string }[];
  faq: { question: string; answer: string }[];
};

const guides = guidesFile.guides as Record<string, TaskGuide>;

/** The written guide for a task, if it has one. Only tasks with a guide are indexed (lib/indexing.ts). */
export function taskGuide(slug: string): TaskGuide | null {
  return guides[slug] ?? null;
}
