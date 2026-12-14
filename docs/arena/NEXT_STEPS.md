# Arena: next steps and owner-only decisions

## To see it

- Local: `npm run build && npm run start`, open http://localhost:3000/arena (flag is on outside production).
- Preview: the `feat/whichai-arena` branch deploys to a Vercel preview (behind Vercel login), Arena on.
- Production: nothing changes until the branch is merged **and** `ARENA_ENABLED=true` is set in Vercel Production.
  Rollback: set `ARENA_ENABLED=false` (or remove it) and redeploy; every arena entry point disappears.

## Owner decisions (I can't make these)

1. **Premium character art (Meshy pipeline ready).** Owner: subscribe to Meshy Pro ($20/month, 1,000 credits;
   API needs Pro), create an API key at meshy.ai/developers/keys, and put `MESHY_API_KEY=…` in `.env.local`
   (git-ignored). Then: `npm run arena:assets -- library` (free), a 2-fighter pilot
   (`generate --max-credits 130 --faction celestials --faction legion`), review in the browser, then the rest
   (~455 more credits). Paid-plan output is owned by the site; cancel the plan afterwards if no more is needed.
2. **Public launch.** Merge + set `ARENA_ENABLED=true` after a look at the preview and a real-phone check.
3. **Tactical League spend.** Needs: API keys in GitHub/Vercel secrets, real per-token prices in the config, and a
   budget (suggested pilot $5/day, $30 total, $1/match). Then `ARENA_LEAGUE_RUNS_ENABLED=true`. Also decide rules v1
   vs the v2 candidate (LEAGUE.md) before any rated game.
4. **Name.** "WhichAI Arena / Gods of Compute" is not trademark-cleared.

## Engineering follow-ups

- Real-device performance pass; tune `pickQuality` from measurements.
- Screen-reader and axe audit; OS reduced-motion check.
- Optional: rendered poster stills (capture a frame per title fight) to replace the SVG poster.
- Optional: 9:16 / 16:9 highlight clips via a capture route + ffmpeg (ffmpeg is installed locally).
- Sandbox / Break Room: not built; flags hard-off.
