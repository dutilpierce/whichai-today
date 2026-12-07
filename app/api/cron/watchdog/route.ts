// Backup timer for the GitHub watchdog. GitHub runs scheduled workflows hours late and skips
// many hourly runs, so Vercel's schedule (vercel.json) calls this route once a day, the most the free Hobby plan
// allows, and it starts the watchdog workflow. The watchdog decides whether any data job needs a restart; this
// route makes no AI calls and changes no data.
// Env (set in Vercel, never in code): CRON_SECRET, which Vercel sends as a Bearer token on
// scheduled calls, and GITHUB_DISPATCH_TOKEN, a fine-grained GitHub token limited to this repo
// with Actions read and write.
import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";

const REPO = process.env.GITHUB_DISPATCH_REPO ?? "dutilpierce/whichai-today";
const WORKFLOW = "watchdog.yml";

function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  await connection();
  if (!authorized(request.headers.get("authorization"))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    console.error("watchdog trigger: GITHUB_DISPATCH_TOKEN is not set");
    return Response.json({ ok: false, error: "not configured" }, { status: 503 });
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      // "source" names the run "Watchdog (vercel)", which is how the watchdog notices if this
      // backup stops (an expired token, say).
      body: JSON.stringify({ ref: "main", inputs: { source: "vercel" } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      console.error(`watchdog trigger: GitHub returned ${res.status}: ${detail}`);
      return Response.json({ ok: false, status: res.status }, { status: 502 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("watchdog trigger failed", error);
    return Response.json({ ok: false }, { status: 502 });
  }
}
