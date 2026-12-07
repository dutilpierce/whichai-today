import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPayloads } from "./freshness.mjs";
import { checkPrompt } from "../lib/prompt-rules.mjs";
import { validateEntry } from "./refresh-releases.mjs";
import { postProblems, storedPostProblems } from "./blog-rules.mjs";

const MODELS = new URL("../lib/models.json", import.meta.url);
const HISTORY = new URL("../lib/history.json", import.meta.url);
const PROVIDERS = new URL("../lib/providers.json", import.meta.url);
const HELD = new URL("../lib/held.json", import.meta.url);
const SLOTS = ["leader", "runner_up", "open_source_pick"];
const FRESH_DAYS = 45;

// A job's check (--scope) blocks only on its own data and on site-wide rules. Age limits never
// block a scoped job: stale privacy or app data must not stop fresh releases or rankings from
// publishing. The unscoped weekly audit still fails on all of it, which opens an alert.
const SCOPE_AREAS = {
  rankings: ["rankings"],
  releases: ["releases"],
  apps: ["apps"],
  blog: ["blog"],
};
const AGE_ERROR = /older than \d+ days|last checked more than \d+ days/;

export function splitByScope(tagged, scope) {
  if (!scope) return { errors: tagged.map((item) => item.message), warnings: [] };
  const areas = SCOPE_AREAS[scope];
  if (!areas) throw new Error(`unknown --scope ${scope}; use ${Object.keys(SCOPE_AREAS).join(", ")}`);
  const errors = [];
  const warnings = [];
  for (const { area, message } of tagged) {
    const owned = area === "site" || areas.includes(area);
    (owned && !AGE_ERROR.test(message) ? errors : warnings).push(message);
  }
  return { errors, warnings };
}

export function numbersIn(value) {
  return value.match(/\d+(?:\.\d+)?/g) ?? [];
}

export function alertable(entry) {
  return entry?.type === "change" && Boolean(entry.previous);
}

export function checkTasks(tasks, models, providers) {
  const errors = [];
  const seen = new Set();
  const slots = ["leader", "runner_up", "open_source_pick"];
  for (const task of tasks?.tasks ?? []) {
    if (seen.has(task.slug)) errors.push(`duplicate task ${task.slug}`);
    seen.add(task.slug);
    const category = Object.values(models.categories).find((item) => item.slug === task.category);
    const capabilities = new Set([
      "web_search",
      "file_upload",
      "image_generation",
      "video_generation",
      "presentations",
      "code_editing",
      "voice",
      "team_plan",
    ]);
    if (task.capability) {
      if (task.category) errors.push(`${task.slug} has both a category and a capability`);
      if (!capabilities.has(task.capability)) errors.push(`${task.slug} has an unknown capability`);
    } else if (!category) errors.push(`${task.slug} does not match a category`);
    for (const field of ["title", "tip", "starter_prompt", "caution", "measured"]) {
      if (typeof task[field] !== "string" || !task[field].trim()) errors.push(`${task.slug} ${field} is empty`);
      else if (numbersIn(task[field]).length) errors.push(`${task.slug} ${field} cites a number`);
    }
    if (category && /client|contract|confidential|paste/i.test(task.caution ?? "")) {
      const trains = slots.some((slot) => {
        const text = providers[category[slot].provider]?.trains_by_default ?? "";
        return /by default|can be used|prompts and files|user input/i.test(text);
      });
      if (!trains) errors.push(`${task.slug} warns about private files, but no pick's provider trains by default`);
    }
  }
  return errors;
}

export function bareBrand(title) {
  return /WhichAI(?!\.today)/.test(title);
}

export function checkPages(audiences, picker, tasks) {
  const errors = [];
  const slugs = new Set((tasks?.tasks ?? []).map((task) => task.slug));
  for (const audience of audiences?.audiences ?? []) {
    if (!audience.caution?.trim() || !audience.free?.trim()) errors.push(`${audience.slug} is missing its caution or free note`);
    if (numbersIn(`${audience.caution ?? ""} ${audience.free ?? ""}`).length) errors.push(`${audience.slug} cites a number`);
    for (const task of audience.tasks ?? []) {
      if (!slugs.has(task)) errors.push(`${audience.slug} links missing task ${task}`);
    }
  }
  for (const topic of picker?.topics ?? []) {
    const goals = topic.goals ?? [];
    if (goals.length < 3 || goals.length > 5) errors.push(`${topic.slug} should have about four goals`);
    for (const goal of goals) {
      if (!slugs.has(goal.task)) errors.push(`${topic.slug} links missing task ${goal.task}`);
    }
  }
  return errors;
}

async function titleProblems() {
  const problems = [];
  async function walk(dir) {
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        await walk(full);
      } else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".html")) {
        const text = await readFile(full, "utf8");
        for (const match of text.matchAll(/<title>([^<]+)<\/title>/gi)) {
          if (bareBrand(match[1])) problems.push(`${full}: ${match[1]}`);
        }
        for (const match of text.matchAll(/title:\s*(?:\{[^}]*default:\s*)?["'`]([^"'`]+)["'`]/g)) {
          if (bareBrand(match[1])) problems.push(`${full}: ${match[1]}`);
        }
      }
    }
  }
  const root = new URL("../", import.meta.url);
  await walk(fileURLToPath(new URL("app", root)));
  await walk(fileURLToPath(new URL(".next/server/app", root)));
  return problems;
}

export function checkGuides(guides, tasks) {
  const errors = [];
  const slugs = new Set((tasks?.tasks ?? []).map((task) => task.slug));
  for (const [slug, guide] of Object.entries(guides?.guides ?? {})) {
    const tips = guide?.tips ?? [];
    if (tips.length < 5 || tips.length > 8) errors.push(`${slug} needs 5 to 8 tips`);
    for (const tip of tips) {
      if (!tip?.text?.trim()) errors.push(`${slug} has an empty tip`);
      if (!String(tip?.source_url ?? "").startsWith("https://")) errors.push(`${slug} tip has no source`);
    }
    for (const task of guide?.tasks ?? []) {
      if (!slugs.has(task)) errors.push(`${slug} links missing task ${task}`);
    }
  }
  return errors;
}

/** Weekly roundup posts: shape, writing rules, unique weeks, newest first. */
export function checkBlog(blog, today) {
  const errors = [];
  const posts = blog?.posts ?? [];
  const weeks = new Set();
  for (const post of posts) {
    errors.push(...storedPostProblems(post));
    errors.push(...postProblems(post).map((problem) => `${post.slug}: ${problem}`));
    if (weeks.has(post.week)) errors.push(`${post.week} has two posts`);
    weeks.add(post.week);
    if ((post.published ?? "") > today) errors.push(`${post.slug} is published in the future`);
  }
  if (posts.some((post, index) => index > 0 && post.week > posts[index - 1].week)) errors.push("blog posts are not newest first");
  return errors;
}

export function checkFreshness(paths, freshness, today) {
  const errors = [];
  for (const path of paths) {
    const changed = freshness?.pages?.[path]?.changed;
    if (!changed || !/^\d{4}-\d{2}-\d{2}$/.test(changed)) errors.push(`${path} has no freshness date`);
    else if (changed > today) errors.push(`${path} freshness date is in the future`);
  }
  return errors;
}

export function latestEntry(history, key) {
  return history.entries
    .map((entry, index) => ({ entry, index }))
    .filter((item) => item.entry.category === key)
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.index - b.index)
    .at(-1)?.entry ?? null;
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function daysSince(value, today) {
  const start = new Date(`${value.slice(0, 10)}T12:00:00Z`).getTime();
  const end = new Date(`${today}T12:00:00Z`).getTime();
  return Math.round((end - start) / 86400000);
}

export function checkData(models, history, providers, today) {
  const errors = [];
  const facts = [];
  const pages = [];

  function fail(message, fact) {
    errors.push(message);
    if (fact) facts.push({ ...fact, reason: message });
  }

  for (const [provider, privacy] of Object.entries(providers)) {
    if (!privacy.source_url) fail(`${provider} privacy has no source`, { kind: "privacy", provider });
    if (!privacy.checked || daysSince(privacy.checked, today) > FRESH_DAYS) {
      fail(`${provider} privacy is older than ${FRESH_DAYS} days`, { kind: "privacy", provider });
    }
  }

  for (const [key, category] of Object.entries(models.categories)) {
    const signal = category.primary_signal;
    for (const slot of SLOTS) {
      const pick = category[slot];
      if (!pick.source_url) fail(`${key}.${slot} has no source`, { kind: "cost", model: pick.name });
      if (!pick.checked || daysSince(pick.checked, today) > FRESH_DAYS) {
        fail(`${key}.${slot} cost and free tier are older than ${FRESH_DAYS} days`, { kind: "cost", model: pick.name });
      }
      if (/not cited/i.test(pick.benchmark_context ?? "")) {
        fail(`${key}.${slot} evidence says a board was not cited`, { kind: "cost", model: pick.name });
      }
      if (slot === "leader" && !pick.benchmark_context?.startsWith(signal)) {
        fail(`${key}.${slot} evidence does not start with ${signal}`, { kind: "cost", model: pick.name });
      }
      if (Array.isArray(category.sources) && category.sources.length && pick.sources_checked > category.sources.length) {
        fail(`${key}.${slot} sources_checked is larger than the source list`, { kind: "cost", model: pick.name });
      }
      const evidence = `${pick.benchmark_context ?? ""} ${pick.cost ?? ""}`;
      for (const number of numbersIn(pick.why ?? "")) {
        if (!evidence.includes(number)) {
          fail(`${key}.${slot} why cites ${number}, which is not in the stored evidence`, { kind: "cost", model: pick.name });
        }
      }
    }
    const leaderScore = category.leader.primary_score;
    const runnerScore = category.runner_up.primary_score;
    if (leaderScore !== null && runnerScore !== null && runnerScore > leaderScore) {
      fail(`${key} runner-up scores higher than the leader on ${signal}`, { kind: "cost", model: category.leader.name });
      pages.push(`/${category.slug}`);
      pages.push(`/compare/${[slugify(category.leader.name), slugify(category.runner_up.name)].sort().join("-vs-")}`);
    }
    const latest = latestEntry(history, key);
    if (!latest || latest.leader !== category.leader.name) {
      fail(`${key} history does not name the current leader`, { kind: "cost", model: category.leader.name });
    }
  }

  return { errors, facts, pages: [...new Set(pages)] };
}

export function checkApps(apps, models, today, archive = { models: [] }) {
  const errors = [];
  const known = new Set();
  for (const category of Object.values(models.categories ?? {})) {
    for (const slot of SLOTS) known.add(category[slot]?.name);
  }
  for (const model of archive.models ?? []) known.add(model?.name);
  const seen = new Set();
  for (const app of apps?.apps ?? []) {
    const slug = app?.slug || "app";
    if (!app?.slug || seen.has(app.slug)) errors.push(`${slug} is missing or duplicated`);
    seen.add(app.slug);
    if (!app.checked || daysSince(app.checked, today) > FRESH_DAYS) {
      errors.push(`${slug} was last checked more than ${FRESH_DAYS} days ago`);
    }
    if (!["Beginner", "Some setup", "Technical"].includes(app.skill)) errors.push(`${slug} skill is invalid`);
    for (const plan of app.plans ?? []) {
      if (typeof plan.price_usd_month === "number" && !plan.source_url) {
        errors.push(`${slug} price has no source`);
      }
    }
    if (app.privacy && !app.privacy.source_url) errors.push(`${slug} privacy has no source`);
    for (const model of app.models ?? []) {
      if (!known.has(model.name)) errors.push(`${slug} lists ${model.name}, which is not a tracked model`);
      if (!(app.plans ?? []).some((plan) => plan.name === model.plan)) {
        errors.push(`${slug} puts ${model.name} on ${model.plan}, which is not one of its plans`);
      }
    }
  }
  return errors;
}

export function checkReleases(releases, today) {
  const errors = [];
  const ids = new Set();
  for (const entry of releases?.entries ?? []) {
    const label = entry?.id || "release";
    if (!entry?.id || ids.has(entry.id)) errors.push(`${label} is missing or duplicated`);
    ids.add(entry?.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry?.added ?? "") || entry.added > today) errors.push(`${label} added date is invalid`);
    else if (entry.date > entry.added) errors.push(`${label} was added before its release date`);
    try {
      validateEntry(entry, entry.added ?? today, Infinity);
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  }
  const dates = (releases?.entries ?? []).map((entry) => entry?.date ?? "");
  if (dates.some((date, index) => index > 0 && date > dates[index - 1])) errors.push("releases are not newest first");
  return errors;
}

const LINK_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function linkStatus(status) {
  if (status === 403 || status === 429) return { warn: true };
  if (status === 404 || status === 410 || status >= 400) return { fail: true };
  return {};
}

export function linkFailure(error) {
  const code = error?.cause?.code || error?.code;
  if (code === "ENOTFOUND") return { fail: true, message: "could not be found" };
  return { warn: true, message: "did not load" };
}

async function checkLink(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(20_000),
        headers: { "User-Agent": LINK_AGENT },
      });
      const classified = linkStatus(res.status);
      if (classified.fail) return { fail: `${url} returned ${res.status}` };
      if (classified.warn) return { warn: `${url} returned ${res.status}` };
      return {};
    } catch (error) {
      const kind = linkFailure(error);
      if (kind.fail) return { fail: `${url} ${kind.message}` };
      if (attempt === 0) continue;
      return { warn: `${url} ${kind.message}` };
    }
  }
  return { warn: `${url} did not load` };
}

export async function checkLinks(models, providers, apps = { apps: [] }, releases = { entries: [] }) {
  const urls = new Set();
  for (const entry of releases.entries ?? []) if (entry.source_url) urls.add(entry.source_url);
  for (const app of apps.apps ?? []) {
    if (app.link) urls.add(app.link);
    if (app.privacy?.source_url) urls.add(app.privacy.source_url);
    for (const plan of app.plans ?? []) if (plan.source_url) urls.add(plan.source_url);
  }
  for (const privacy of Object.values(providers)) {
    if (privacy.source_url) urls.add(privacy.source_url);
  }
  for (const category of Object.values(models.categories)) {
    for (const slot of SLOTS) {
      const pick = category[slot];
      if (pick.source_url) urls.add(pick.source_url);
      if (pick.direct_link) urls.add(pick.direct_link);
    }
  }
  const errors = [];
  const warnings = [];
  for (const url of urls) {
    const result = await checkLink(url);
    if (result.fail) errors.push(result.fail);
    if (result.warn) warnings.push(result.warn);
  }
  return { errors, warnings };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function selfCheck() {
  const today = "2026-10-24";
  const providers = {
    Test: { trains_by_default: "No.", opt_out: "Off.", source_url: "https://example.com", checked: today },
  };
  const pick = (name, score, why = "Because.") => ({
    name,
    why,
    benchmark_context: "Board 1",
    cost: "$1",
    source_url: "https://example.com/board",
    direct_link: "https://example.com",
    checked: today,
    primary_score: score,
  });
  const models = {
    categories: {
      coding: {
        slug: "coding",
        primary_signal: "Board",
        leader: pick("Alpha", 2),
        runner_up: pick("Beta", 1),
        open_source_pick: pick("Gamma", null),
      },
    },
  };
  const history = { entries: [{ category: "coding", leader: "Alpha", previous: null, date: today, evidence: "Board 1" }] };
  const ok = checkData(models, history, providers, today);
  assert(ok.errors.length === 0, `clean data should pass: ${ok.errors.join("; ")}`);

  const missing = checkData(models, history, { Test: { ...providers.Test, source_url: "" } }, today);
  assert(missing.errors.some((error) => error.includes("no source")), "missing privacy source should fail");

  const drifted = structuredClone(models);
  drifted.categories.coding.leader.why = "It scored 99.";
  const drift = checkData(drifted, history, providers, today);
  assert(drift.errors.some((error) => error.includes("99")), "a number missing from the evidence should fail");

  const beaten = structuredClone(models);
  beaten.categories.coding.runner_up.primary_score = 9;
  const beat = checkData(beaten, history, providers, today);
  assert(beat.errors.some((error) => error.includes("scores higher")), "a higher runner-up score should fail");
  assert(beat.pages.includes("/coding"), "a contradiction should hold the category page");

  const wrong = structuredClone(models);
  wrong.categories.coding.leader.benchmark_context = "Other board 1";
  const signal = checkData(wrong, history, providers, today);
  assert(signal.errors.some((error) => error.includes("does not start")), "leader evidence must start with the primary signal");

  const otherEvidence = structuredClone(models);
  otherEvidence.categories.coding.runner_up.benchmark_context = "88.2% on SWE-bench Pro.";
  const allowed = checkData(otherEvidence, history, providers, today);
  assert(allowed.errors.length === 0, "an alternative may cite evidence other than the primary signal");

  const uncited = structuredClone(models);
  uncited.categories.coding.open_source_pick.benchmark_context = "Board not cited. Score 1.";
  const missingCite = checkData(uncited, history, providers, today);
  assert(missingCite.errors.some((error) => error.includes("not cited")), "not cited is not evidence");

  const stale = structuredClone(models);
  stale.categories.coding.leader.checked = "2026-01-01";
  const old = checkData(stale, history, providers, today);
  assert(old.errors.some((error) => error.includes("older than")), "stale cost facts should fail");

  assert(alertable({ type: "change", previous: "Other" }) === true, "a real change is alertable");
  assert(alertable({ type: "methodology", previous: "Other" }) === false, "a methodology entry is not alertable");

  const tooMany = structuredClone(models);
  tooMany.categories.coding.sources = ["LMArena Code"];
  tooMany.categories.coding.leader.sources_checked = 4;
  const counted = checkData(tooMany, history, providers, today);
  assert(counted.errors.some((error) => error.includes("source list")), "sources_checked cannot exceed the list");

  assert(checkFreshness(["/coding"], { pages: {} }, "2026-10-24").some((error) => error.includes("no freshness")), "a missing freshness date should fail");
  assert(
    checkFreshness(["/coding"], { pages: { "/coding": { changed: "2026-12-01" } } }, "2026-10-24").some((error) => error.includes("future")),
    "a future freshness date should fail",
  );
  assert(
    checkTasks(
      { tasks: [{ slug: "demo", title: "demo", category: "missing", tip: "Tip.", starter_prompt: "Prompt.", caution: "Careful.", measured: "Measured." }] },
      models,
      providers,
    ).some((error) => error.includes("does not match")),
    "a task must match a real category",
  );

  const promptOpts = {
    query: "Fix the bug",
    target: "Alpha",
    targetProvider: "Test",
    names: ["Beta", "Alpha"],
    providers: ["OpenAI", "Test"],
    boards: ["LMArena Code"],
  };
  const sample = [
    "Role: Helper",
    "Task: Fix the bug",
    "Context: [file]",
    "Output format: a patch",
    "Tone: Plain and direct.",
    "Constraints: Show the smallest change.",
  ].join("\n");
  assert(checkPrompt(sample, promptOpts).length === 0, `a plain prompt should pass: ${checkPrompt(sample, promptOpts).join("; ")}`);
  assert(checkPrompt(`${sample}\nIt costs $20.`, promptOpts).some((error) => error.includes("price")), "a price should fail");
  assert(checkPrompt(sample.replace("Helper", "Use Beta"), promptOpts).some((error) => error.includes("Beta")), "another model should fail");
  assert(checkPrompt(`${sample}\nScore 99.`, promptOpts).some((error) => error.includes("99")), "a number outside the request should fail");
  assert(checkPrompt("Here is the finished essay.", promptOpts).some((error) => error.includes("not instructions")), "content is not a prompt");
  assert(checkPrompt(`${sample}\n1. Read it.\n2. Fix it.`, promptOpts).length === 0, "step numbers are allowed");

  const staleApp = checkApps(
    {
      apps: [
        {
          slug: "demo",
          skill: "Beginner",
          checked: "2026-01-01",
          plans: [{ name: "Plus", price_usd_month: 20, source_url: "" }],
          models: [{ name: "Nope", plan: "Plus" }],
          privacy: { source_url: "" },
        },
      ],
    },
    models,
    today,
  );
  assert(staleApp.some((error) => error.includes("last checked")), "a stale app should fail");
  assert(staleApp.some((error) => error.includes("no source")), "an app price needs a source");
  assert(staleApp.some((error) => error.includes("not a tracked model")), "an app model must be tracked");
  assert(
    checkApps(
      {
        apps: [
          {
            slug: "demo",
            skill: "Beginner",
            checked: today,
            plans: [{ name: "Plus", price_usd_month: null }],
            models: [{ name: "Retired", plan: "Ultra" }],
          },
        ],
      },
      models,
      today,
      { models: [{ name: "Retired" }] },
    ).some((error) => error.includes("not one of its plans")),
    "an app model must sit on one of the app's plans",
  );
  assert(
    checkApps(
      {
        apps: [
          {
            slug: "kept",
            skill: "Beginner",
            checked: today,
            plans: [{ name: "Free", price_usd_month: null }],
            models: [{ name: "Retired", plan: "Free" }],
          },
        ],
      },
      models,
      today,
      { models: [{ name: "Retired" }] },
    ).length === 0,
    "an archived model should still be allowed on an app",
  );
  assert(checkApps({ apps: [] }, models, today).length === 0, "an empty app list should pass");
  assert(
    checkGuides({ guides: { demo: { tips: [{ text: "", source_url: "" }], tasks: ["missing"] } } }, { tasks: [] }).some((error) => error.includes("5 to 8")),
    "a short prompt guide should fail",
  );
  assert(bareBrand("WhichAI") && !bareBrand("WhichAI.today"), "a bare WhichAI title should fail");
  assert(linkStatus(404).fail && !linkStatus(404).warn, "a 404 should fail");
  const timeout = new Error("timeout");
  timeout.code = "ETIMEDOUT";
  assert(linkFailure(timeout).warn && !linkFailure(timeout).fail, "a timeout should warn");
  const release = {
    id: "2026-10-26-test-alpha-2",
    date: "2026-10-26",
    added: "2026-10-26",
    name: "Alpha 2",
    provider: "Test",
    kind: "model",
    status: "available",
    summary: "Alpha 2 handles a 1M token context.",
    features: ["1M context"],
    evidence: "A context window of 1M tokens.",
    source_url: "https://example.com/alpha-2",
  };
  assert(checkReleases({ entries: [release] }, "2026-10-27").length === 0, "a clean release should pass");
  assert(
    checkReleases({ entries: [{ ...release, summary: "Alpha 2 is 40% faster." }] }, "2026-10-27").some((error) => error.includes("40")),
    "a release number missing from the evidence should fail",
  );
  assert(
    checkReleases({ entries: [release, release] }, "2026-10-27").some((error) => error.includes("duplicated")),
    "a duplicate release id should fail",
  );
  assert(
    checkReleases({ entries: [{ ...release, added: "2026-10-30" }] }, "2026-10-27").some((error) => error.includes("added date")),
    "a future added date should fail",
  );
  assert(
    checkReleases({ entries: [{ ...release, id: "a", date: "2026-10-20", added: "2026-10-20" }, { ...release, id: "b" }] }, "2026-10-27").some((error) => error.includes("newest first")),
    "releases out of order should fail",
  );
  assert(
    checkReleases({ entries: [{ ...release, date: "2026-01-01", added: "2026-01-02" }] }, "2026-10-27").length === 0,
    "an old release stays valid",
  );

  assert(checkBlog({ posts: [] }, today).length === 0, "an empty blog should pass");
  assert(
    checkBlog({ posts: [{ week: "2026-W46", slug: "Bad Slug" }] }, today).some((error) => error.includes("bad slug")),
    "a malformed post should fail",
  );

  const missingHost = new Error("missing");
  missingHost.code = "ENOTFOUND";
  assert(linkFailure(missingHost).fail, "a missing domain should fail");

  const tagged = [
    { area: "apps", message: "chatgpt was last checked more than 45 days ago" },
    { area: "rankings", message: "Anthropic privacy is older than 45 days" },
    { area: "apps", message: "chatgpt skill is invalid" },
    { area: "releases", message: "x: source_url is too long" },
    { area: "site", message: "/faq has no freshness date" },
  ];
  const forReleases = splitByScope(tagged, "releases");
  assert(forReleases.errors.length === 2, "a releases run blocks only on releases and site errors");
  assert(forReleases.warnings.length === 3, "other areas and stale data only warn in a releases run");
  assert(splitByScope(tagged, "apps").errors.includes("chatgpt skill is invalid"), "an apps run blocks on a bad app");
  assert(!splitByScope(tagged, "apps").errors.some((e) => e.includes("45 days")), "stale data never blocks a scoped run");
  assert(splitByScope(tagged, null).errors.length === 5, "the unscoped audit blocks on everything");

  console.log("fact-check self-check ok");
}

if (process.argv.includes("--self-check")) {
  selfCheck();
  process.exit(0);
}

const today = new Date().toISOString().slice(0, 10);
const models = JSON.parse(await readFile(MODELS, "utf8"));
const history = JSON.parse(await readFile(HISTORY, "utf8"));
const providers = JSON.parse(await readFile(PROVIDERS, "utf8"));
const result = checkData(models, history, providers, today);
const tagged = result.errors.map((message) => ({ area: "rankings", message }));
const add = (area, messages) => tagged.push(...messages.map((message) => ({ area, message })));
let apps = { apps: [] };
try {
  apps = JSON.parse(await readFile(new URL("../lib/apps.json", import.meta.url), "utf8"));
} catch {
  apps = { apps: [] };
}
let archive = { models: [] };
try {
  archive = JSON.parse(await readFile(new URL("../lib/archive.json", import.meta.url), "utf8"));
} catch {
  archive = { models: [] };
}
add("apps", checkApps(apps, models, today, archive));
let releases = { entries: [] };
try {
  releases = JSON.parse(await readFile(new URL("../lib/releases.json", import.meta.url), "utf8"));
} catch {
  releases = { entries: [] };
}
add("releases", checkReleases(releases, today));
let blog = { posts: [] };
try {
  blog = JSON.parse(await readFile(new URL("../lib/blog.json", import.meta.url), "utf8"));
} catch {
  blog = { posts: [] };
}
add("blog", checkBlog(blog, today));

try {
  const freshness = JSON.parse(await readFile(new URL("../lib/freshness.json", import.meta.url), "utf8"));
  const held = JSON.parse(await readFile(HELD, "utf8"));
  let tasks = null;
  try {
    tasks = JSON.parse(await readFile(new URL("../lib/tasks.json", import.meta.url), "utf8"));
  } catch {
    tasks = null;
  }
  let guides = null;
  try {
    guides = JSON.parse(await readFile(new URL("../lib/prompt-guides.json", import.meta.url), "utf8"));
  } catch {
    guides = null;
  }
  const files = {};
  for (const [path, relative] of Object.entries({
    "/about": "../app/about/page.tsx",
    "/faq": "../app/faq/page.tsx",
    "/privacy": "../app/privacy/page.tsx",
    "/alerts": "../app/alerts/page.tsx",
    "/methodology": "../app/methodology/page.tsx",
    "/embed": "../app/embed/page.tsx",
    "/data": "../app/data/page.tsx",
    "/free": "../app/free/page.tsx",
    "/prompt-builder": "../app/prompt-builder/page.tsx",
    "/suggest": "../app/suggest/page.tsx",
    "/which-ai-should-i-use": "../app/which-ai-should-i-use/page.tsx",
    "/pick": "../app/pick/page.tsx",
  })) {
    try {
      files[path] = await readFile(new URL(relative, import.meta.url), "utf8");
    } catch {
      // The page does not exist yet.
    }
  }
  const audiences = JSON.parse(await readFile(new URL("../lib/audiences.json", import.meta.url), "utf8"));
  const picker = JSON.parse(await readFile(new URL("../lib/picker.json", import.meta.url), "utf8"));
  const payloads = buildPayloads({
    models,
    history,
    providers,
    archive,
    tasks,
    files,
    held,
    guides,
    audiences,
    picker,
    apps,
    releases,
    blog,
  });
  if (tasks) add("site", checkPages(audiences, picker, tasks));
  add("site", checkFreshness(Object.keys(payloads), freshness, today));
  if (tasks) add("site", checkTasks(tasks, models, providers));
  if (guides) add("site", checkGuides(guides, tasks));
  // A written guide is what lets a task page into the index, so it must belong to a ranked task.
  const taskGuides = JSON.parse(await readFile(new URL("../lib/task-guides.json", import.meta.url), "utf8"));
  add(
    "site",
    Object.keys(taskGuides.guides)
      .filter((slug) => !(tasks?.tasks ?? []).some((task) => task.slug === slug && task.category))
      .map((slug) => `task guide ${slug} has no ranked task`),
  );
} catch (error) {
  add("site", [error instanceof Error ? error.message : "freshness.json is missing"]);
}

try {
  const posted = JSON.parse(await readFile(new URL("../changes-this-run.json", import.meta.url), "utf8"));
  if (Array.isArray(posted) && posted.some((entry) => !alertable(entry))) {
    add("rankings", ["changes-this-run.json contains an entry that is not a confirmed change"]);
  }
} catch {
  // The file exists only after a refresh that confirmed a switch.
}

add("site", await titleProblems());

if (process.argv.includes("--links")) {
  const links = await checkLinks(models, providers, apps, releases);
  add("site", links.errors);
  for (const warning of links.warnings) console.warn(`warning: ${warning}`);
}

if (process.argv.includes("--hold")) {
  await writeFile(HELD, `${JSON.stringify({ pages: result.pages, facts: result.facts }, null, 2)}\n`);
}

const scopeIndex = process.argv.indexOf("--scope");
const scope = scopeIndex === -1 ? null : process.argv[scopeIndex + 1];
const { errors, warnings } = splitByScope(tagged, scope);
for (const warning of warnings) console.warn(`warning (not blocking ${scope}): ${warning}`);

if (errors.length) {
  for (const error of errors) console.error(error);
  process.exit(1);
}

console.log(scope ? `fact-check ok (${scope})` : "fact-check ok");
