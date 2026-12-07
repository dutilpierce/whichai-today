import Link from "next/link";
import type { Metadata } from "next";
import { NOT_INDEXED, taskIndexed } from "@/lib/indexing";
import { notFound } from "next/navigation";
import { CopyText } from "@/components/CopyText";
import { Freshness } from "@/components/Freshness";
import { JsonLd } from "@/components/JsonLd";
import { ModelCard } from "@/components/ModelCard";
import { appsWithCapability } from "@/lib/apps";
import type { ModelProfile } from "@/lib/match";
import { categoryBySlug, modelSlug } from "@/lib/picks";
import { faqNode, pageGraph } from "@/lib/schema";
import { sensitiveKind, sensitiveLine } from "@/lib/sensitive";
import { taskGuide, type TaskGuide } from "@/lib/task-guides";
import tasksFile from "@/lib/tasks.json";

type Category = NonNullable<ReturnType<typeof categoryBySlug>>["category"];

/**
 * A task with a written guide shows the guide, and only a short list of the category's picks with links, so the page
 * isn't a copy of its category page's ranking cards.
 */
function GuideBody({ guide, category, caution }: { guide: TaskGuide; category: Category; caution: string }) {
  const picks: [string, ModelProfile][] = [
    ["Top pick", category.leader],
    ["Alternative", category.runner_up],
    ["Open source", category.open_source_pick],
  ];
  return (
    <>
      {guide.intro.map((paragraph) => (
        <p key={paragraph} className="mt-4 text-base leading-7 text-zinc-300">
          {paragraph}
        </p>
      ))}
      {guide.sections.map((section) => (
        <section key={section.heading}>
          <h2 className="mt-10 text-xl font-semibold text-white">{section.heading}</h2>
          {(section.paragraphs ?? []).map((paragraph) => (
            <p key={paragraph} className="mt-4 text-base leading-7 text-zinc-300">
              {paragraph}
            </p>
          ))}
          {section.list ? (
            <ul className="mt-4 flex list-disc flex-col gap-2 pl-5 text-base leading-7 text-zinc-300">
              {section.list.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      <h2 className="mt-10 text-xl font-semibold text-white">Prompts to copy</h2>
      {guide.prompts.map((prompt) => (
        <div key={prompt.label} className="mt-6">
          <h3 className="text-base font-semibold text-zinc-200">{prompt.label}</h3>
          <CopyText value={prompt.text} label="Copy prompt" />
        </div>
      ))}
      <p className="mt-6 text-base leading-7 text-zinc-300">{caution}</p>
      <h2 className="mt-10 text-xl font-semibold text-white">Which AI to use</h2>
      <p className="mt-4 text-base leading-7 text-zinc-300">
        These follow the {category.display_name} rankings. Each name links to its full profile with cost, free tier, and
        privacy settings.
      </p>
      <ul className="mt-4 flex flex-col gap-3 text-base leading-7 text-zinc-300">
        {picks.map(([label, model]) => (
          <li key={label}>
            <span className="text-zinc-400">{label}: </span>
            <Link href={`/models/${modelSlug(model.name)}`} className="text-emerald-300 hover:text-emerald-200">
              {model.name}
            </Link>
            <span className="text-zinc-400"> from {model.provider}.</span> {model.why}
          </li>
        ))}
      </ul>
      <h2 className="mt-10 text-xl font-semibold text-white">Questions</h2>
      <dl className="mt-4 flex flex-col gap-5">
        {guide.faq.map((item) => (
          <div key={item.question}>
            <dt className="text-base font-semibold text-zinc-200">{item.question}</dt>
            <dd className="mt-1 text-base leading-7 text-zinc-300">{item.answer}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function generateStaticParams() {
  return tasksFile.tasks.map((task) => ({ task: task.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ task: string }>;
}): Promise<Metadata> {
  const { task: slug } = await params;
  const task = tasksFile.tasks.find((item) => item.slug === slug);
  if (!task) return {};
  const title = `Best AI for ${task.title} right now`;
  const leader = "capability" in task ? null : categoryBySlug(task.category)?.category.leader;
  const description = leader
    ? `For ${task.title}, use ${leader.name} from ${leader.provider} today, with a ready prompt to copy. ${task.tip}`
    : `The AI apps that can handle ${task.title} today, with a ready prompt to copy. ${task.tip}`;
  return {
    title,
    description,
    alternates: { canonical: `/tasks/${slug}` },
    robots: taskIndexed(task) ? undefined : NOT_INDEXED,
    openGraph: {
      title,
      description,
      url: `https://whichai.today/tasks/${slug}`,
      siteName: "WhichAI.today",
      type: "website",
    },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function TaskPage({
  params,
}: {
  params: Promise<{ task: string }>;
}) {
  const { task: slug } = await params;
  const task = tasksFile.tasks.find((item) => item.slug === slug);
  if (!task) notFound();
  const capability = "capability" in task ? task.capability : "";
  const found = capability ? null : categoryBySlug(task.category);
  if (!capability && !found) notFound();
  const category = found?.category;
  const title = `Best AI for ${task.title} right now`;
  const path = `/tasks/${slug}`;
  const notice = sensitiveLine(sensitiveKind(`${task.title}. ${task.caution}`));
  const capable = capability ? appsWithCapability(capability) : [];
  const guide = taskGuide(slug);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-10">
      <JsonLd
        data={pageGraph(path, [
          { name: "Home", path: "/" },
          { name: "Tasks", path: "/tasks" },
          { name: title, path },
        ], guide ? [faqNode(guide.faq)] : [])}
      />
      <main>
        <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">{title}</h1>
        <Freshness path={path} />
        <p className="mt-4 text-base leading-7 text-zinc-300">{task.tip}</p>
        <p className="mt-4 text-sm leading-6 text-zinc-400">{task.measured}</p>
        {notice ? <p className="mt-4 text-sm leading-6 text-amber-200/90">{notice}</p> : null}
        {guide && category ? (
          <GuideBody guide={guide} category={category} caution={task.caution} />
        ) : (
          <>
            <h2 className="mt-8 text-lg font-semibold text-white">Try this prompt</h2>
            <CopyText value={task.starter_prompt} label="Copy prompt" />
            <p className="mt-6 text-base leading-7 text-zinc-300">{task.caution}</p>
          </>
        )}
        {guide && category ? null : category ? (
          <div className="mt-8 flex flex-col gap-4">
            <ModelCard
              model={category.leader}
              label="#1 Champion"
              signal={category.primary_signal}
              leaderScore={category.leader.primary_score}
              runnerScore={category.runner_up.primary_score}
              featured
            />
            <div className="grid gap-4 md:grid-cols-2">
              <ModelCard model={category.runner_up} label="Top Alternative" />
              <ModelCard model={category.open_source_pick} label="Best Open Source" />
            </div>
          </div>
        ) : (
          <div className="mt-8">
            <h2 className="text-lg font-semibold text-white">Apps that say they can do this</h2>
            {capable.length ? (
              <ul className="mt-3 flex flex-col gap-2 text-sm text-zinc-300">
                {capable.map((app) => (
                  <li key={app.slug}>
                    <a href={app.link} className="text-emerald-300 hover:text-emerald-200">
                      {app.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-zinc-400">No app in the table is stored as able to do this yet.</p>
            )}
          </div>
        )}
        <p className="mt-8 text-sm">
          {category ? (
            <Link href={`/${category.slug}`} className="text-emerald-300 hover:text-emerald-200">
              {category.emoji} More on {category.display_name}
            </Link>
          ) : (
            <Link href="/which-ai-should-i-use" className="text-emerald-300 hover:text-emerald-200">
              Which AI should I use
            </Link>
          )}
          <Link href="/prompt-builder" className="ml-4 text-zinc-400 hover:text-white">
            Prompt builder
          </Link>
        </p>
      </main>
    </div>
  );
}
