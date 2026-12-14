// Vercel's Ignored Build Step (vercel.json "ignoreCommand"): exit 0 skips the build, exit 1 builds.
//
// Vercel bills every production build (build CPU, page writes, deployment storage), and the data jobs commit two to
// four times a day. So a production build runs only when:
//   - anything other than the data files the jobs write has changed (code, content, config), or
//   - the commit changes the day the site shows as "Updated" (the first release check of each UTC day), or
//   - the live deployment is more than STALE_HOURS old.
// Other data-only commits wait for the next build. Nothing is lost: every build uses the newest commit.
// Previews always build. When in doubt (no earlier deployment, unreadable history), build.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const REPO = "https://github.com/dutilpierce/whichai-today.git";
export const STALE_HOURS = 20;
// Files the scheduled jobs commit through scripts/publish.sh. Hand-edited JSON (tasks, guides, pairs) is not here,
// so editing it always builds.
export const DATA_FILES = new Set([
  "lib/apps.json",
  "lib/arena/battles.json",
  "lib/archive.json",
  "lib/blog.json",
  "lib/freshness.json",
  "lib/held.json",
  "lib/history.json",
  "lib/models.json",
  "lib/providers.json",
  "lib/releases.json",
]);

/** The date the homepage shows as "Updated": the newer of the rankings date and the last release check. */
export function siteDay(models, releases) {
  return [models?.last_updated ?? "", releases?.last_checked ?? ""].sort().at(-1).slice(0, 10);
}

/** Returns [build: boolean, reason]. */
export function decide({ environment, previous, changed, previousDay, nextDay, previousAgeHours }) {
  if (environment !== "production") return [true, "not a production deployment"];
  if (!previous) return [true, "no earlier deployment to compare with"];
  const other = changed.filter((file) => !DATA_FILES.has(file));
  if (other.length) return [true, `${other.length} non-data file(s) changed, e.g. ${other[0]}`];
  if (!changed.length) return [false, "nothing changed since the live deployment"];
  if (previousDay !== nextDay) return [true, `the site's Updated day moves from ${previousDay} to ${nextDay}`];
  if (previousAgeHours > STALE_HOURS) return [true, `the live deployment is ${Math.round(previousAgeHours)} hours old`];
  return [false, `data-only change on ${nextDay}, already published that day; it goes out with the next build`];
}

function selfCheck() {
  const base = {
    environment: "production",
    previous: "abc",
    changed: ["lib/releases.json", "lib/freshness.json"],
    previousDay: "2026-12-06",
    nextDay: "2026-12-06",
    previousAgeHours: 3,
  };
  const ok = (input, expected, label) => {
    if (decide({ ...base, ...input })[0] !== expected) throw new Error(`vercel-ignore self-check failed: ${label}`);
  };
  ok({}, false, "a second data commit on the same day waits");
  ok({ nextDay: "2026-12-07" }, true, "the first check of a new day builds");
  ok({ previousAgeHours: 21 }, true, "a stale deployment builds");
  ok({ changed: ["lib/releases.json", "app/page.tsx"] }, true, "a code change builds");
  ok({ changed: ["lib/task-guides.json"] }, true, "hand-edited content builds");
  ok({ environment: "preview" }, true, "previews build");
  ok({ previous: "" }, true, "a first deployment builds");
  ok({ changed: [] }, false, "an empty change skips");
  if (siteDay({ last_updated: "2026-11-30T12:00:00Z" }, { last_checked: "2026-12-02T08:02:37Z" }) !== "2026-12-02") {
    throw new Error("vercel-ignore self-check failed: siteDay takes the newer date");
  }
  console.log("vercel-ignore self-check ok");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function readAt(commit, file) {
  try {
    return JSON.parse(git("show", `${commit}:${file}`));
  } catch {
    return null;
  }
}

function main() {
  const environment = process.env.VERCEL_ENV ?? "";
  const previous = process.env.VERCEL_GIT_PREVIOUS_SHA ?? "";
  let input = { environment, previous, changed: [], previousDay: "", nextDay: "", previousAgeHours: Infinity };
  if (environment === "production" && previous) {
    try {
      try {
        git("cat-file", "-e", `${previous}^{commit}`);
      } catch {
        // Vercel clones shallowly; the deployed commit may be outside the clone. The repo is public.
        git("fetch", "--quiet", "--depth=1", REPO, previous);
      }
      input = {
        ...input,
        changed: git("diff", "--name-only", previous, "HEAD").split("\n").filter(Boolean),
        previousDay: siteDay(readAt(previous, "lib/models.json"), readAt(previous, "lib/releases.json")),
        nextDay: siteDay(readAt("HEAD", "lib/models.json"), readAt("HEAD", "lib/releases.json")),
        previousAgeHours: (Date.now() / 1000 - Number(git("show", "-s", "--format=%ct", previous))) / 3600,
      };
    } catch (error) {
      console.log(`Building: could not compare with the live deployment (${error.message.split("\n")[0]})`);
      process.exit(1);
    }
  }
  const [build, reason] = decide(input);
  console.log(`${build ? "Building" : "Skipping the build"}: ${reason}`);
  process.exit(build ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--self-check")) selfCheck();
  else main();
}
