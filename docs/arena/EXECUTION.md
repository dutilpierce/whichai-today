# Arena execution journal

Branch: `feat/whichai-arena` (from `main` d8b1620). Never merged to main without the owner's go-ahead; production
stays untouched (Arena flags are off when `VERCEL_ENV=production`).

## Commands

```bash
# tests (domain + league), run directly by Node 24 type stripping
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/arena/*.test.ts
# publish / verify battle records from the current rankings
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-publish.ts [--check]
# league balance sims, scripted demo fixtures, gated live runs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts sim|demo|run --config <file>
npx tsc --noEmit -p . && npx eslint app/arena components/arena lib/arena scripts tests/arena
npm run build && npm run start   # then open http://localhost:3000/arena
```

`next build` sometimes stops on a "SecurityFatalError" upgrade notice in its own output; retrying the build works.
The notice asks to run `next upgrade`; that is the owner's call and has not been done.

## Phase status

| Phase | Status | Evidence |
|---|---|---|
| P00 discovery + plan | done | PLAN.md, DATA_CONTRACT.md; no prior Arena work found in repo, branches or other sessions |
| P01 domain | done | 13 domain tests incl. 1,200 seeded fixtures; `scripts/arena-publish.ts` idempotent, 21 records |
| P02 shell | done | `/arena`, `/arena/[category]`, `/arena/fight/[id]`, `/arena/league`, `/arena/methodology`; SSR text result |
| P03 3D slice | done, iterating | three.js renderer in `components/arena/three/`; full title fight plays, seeks, skips; screenshots inspected |
| P04 art/polish | in progress | tuning rim/bloom/flash/camera after first visual review |
| P05 data/history | done (v1) | belts, title history, pending/close/aging/stale notices, historical records |
| P06 league | done (engine) | 48 league tests; balance report in LEAGUE.md; live runs gated off; no real games |
| P07 share | partial | Web Share / copy link works; OG images per route pending; sandbox not built (flag off) |
| P08 hardening | pending | browser matrix, a11y, perf numbers |
| P09 handoff | pending | |

## Log

- 2026-12-14: branch created; three@0.187.0 + @types/three added; tsconfig `allowImportingTsExtensions`.
- Domain: types, hash (sync SHA-256), prng, snapshot, adjudicate, storyboard, validate, battle, timeline, describe, flags, host.
- League built by a parallel agent on its own worktree, merged (6 commits, 4109f75..ce50d85). Ledger/checkpoints gitignored.
- First visual review: arena, factions, projectile, impact, charge column, victory and result card all render.
  Fixes applied: rim light and bloom toned down, smaller impact flash, Legion recolored steel (was same blue as
  Celestials), intro/decisive/result cameras pulled back, winner framed left of the result card.

## Next actions

1. Rebuild, re-inspect frames (intro, exchange, decisive, result), mobile 390×844 and 360px.
2. Nav link + homepage teaser + compare-page "Watch this matchup" links (flagged).
3. OG images for arena routes; sitemap entries only when flag on.
4. Performance notes (draw calls, triangles, frame cost), reduced-motion and no-WebGL checks.
5. Push branch for a Vercel preview (preview builds have the Arena on).
