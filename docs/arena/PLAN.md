# WhichAI Arena — repository-specific plan

Governing brief: the owner's "WHICH AI: ARENA" master brief (Dec 13, 2026). This file maps it onto this repo.

## What the repo is

- Next.js 16.4.3 App Router, React 19.3, `cacheComponents: true`, Tailwind 4, deployed on Vercel (Pro today,
  Hobby-compatible since #26). Static-first: pages read committed JSON in `lib/` at build time.
- Rankings are produced by GitHub Actions jobs (`scripts/refresh-rankings.mjs`, weekly) that commit
  `lib/models.json` (per category: `leader`, `runner_up`, `open_source_pick`, `primary_signal`, `pending_leader`)
  and `lib/history.json` (title events: began / change / methodology). The host defines "Close race" as a lead
  of 1% or less on the primary board (`leaderBadge` in `lib/picks.ts`).
- No database. Upstash Redis exists for rate limits only. No test runner; scripts use `--self-check`.
- No Blender in this environment. ffmpeg is installed. The desktop browser pane is the visual QA harness.

## Decisions that shape the build (details in DECISIONS.md)

1. **Renderer: vanilla three.js 0.187**, loaded only on `/arena` routes through a client-only dynamic import.
   One dependency, imperative deterministic timeline, explicit disposal. No R3F.
2. **Characters and arena are procedural and original**, built from authored profiles (lathe, extrude, tube
   geometry) with a shared code-defined skeleton and pose library. No downloaded asset packs (no download
   approval, no Blender). The premium-art gate is reported honestly.
3. **Domain code in `lib/arena/*.ts`, runnable by Node 24 type stripping** (relative `.ts` imports), shared by
   pages, scripts and `node:test` tests. No new test framework.
4. **Battles are immutable records** in `lib/arena/battles.json` (append-only), written by
   `scripts/arena-publish.ts` from the current snapshot. Replays are regenerated deterministically from the
   record + engine version and verified against the stored replay hash.
5. **Feature flag**: Arena is on for local and preview builds and off in production unless
   `ARENA_ENABLED=true` (`lib/arena/flags.ts`). Off means `/arena/*` returns 404 and no nav link renders.
6. **Official outcomes come only from the host's published primary-board scores** in the same category. The
   arena never computes a new ranking, never uses RNG or an LLM for an official result.

## Routes (no thin pages)

| Route | Content | Indexed |
|---|---|---|
| `/arena` | General & Everyday title fight, category belts, title holders, recent title changes, league teaser | when flag on |
| `/arena/[category]` | Title fight for one text category (champion vs published challenger) + history | when flag on |
| `/arena/fight/[battleId]` | Immutable battle record + replay + evidence (title or same-board ranking bout) | noindex |
| `/arena/league` | Tactical League rules, status, fixture games clearly labeled | noindex until real games |
| `/arena/methodology` | Modes, outcome rules, limitations, corrections, affiliation statement | when flag on |

Category slugs are the host's (`general`, `coding`, `writing`, `reasoning`, `legal`, `research`, `speed`).
Images and video are excluded from LLM bouts.

## Phases and gates (status lives in EXECUTION.md)

- P00 discovery + plan → docs exist, baseline build passes.
- P01 domain → snapshot, adjudicator, storyboard, validator, battle IDs; ≥1,000 seeded fixtures pass invariants.
- P02 shell → SSR pages with text result, controls, fallback; host pages unaffected.
- P03 3D slice → arena + two fighters + full title fight, seek/replay/skip/mute, inspected screenshots.
- P04 art/polish → all factions + neutral chassis, VFX, audio, mobile framing, perf measured.
- P05 data → battles.json publishing, history belts, pending / methodology / stale states.
- P06 league → rules engine, sims, scripted adapters, budget guard, replay conversion (parallel agent).
- P07 share → OG images per battle, Web Share / copy; sandbox deferred behind flag.
- P08 hardening → full build, lint, tests, browser matrix, a11y checks, perf notes.
- P09 handoff → summary, run commands, gaps, owner-only steps.

## Risks

- Procedural art may not reach "premium" — mitigated by authored silhouettes, lighting and post-processing;
  gap reported, not hidden.
- Bundle weight on `/arena` (three.js ~170 KB gzip) — isolated from every other route.
- Vercel build cost — Arena pages are static and few; no per-view server work.
- Legal/brand — original factions, no logos, independent statement, no public-figure mode.
