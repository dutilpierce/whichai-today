# Arena test plan and results (Dec 14, 2026)

## Automated (`npm run test:arena`) — 61 pass, 0 fail

- Domain (13): snapshot mirrors host titles exactly; text-only categories; every current title fight official,
  champion wins, replays validate, 20–36 s; host close-race rule carried through (Legal 88.5 vs 88.3 → narrow
  defense); adjudication never overrides or invents (inverted scores, missing score, unknown board, cross-category,
  image modality → unavailable; draw only on equal scores; seat order doesn't change winners); 1,200 seeded fixtures
  validate and reproduce byte-identical replays; cosmetic variants never change the result; every storyboard ×
  outcome × 30 seeds validates; tampered replays and records are detected; weekly re-checks keep battle ids; exact
  integer damage allocation; 14/30-day freshness; no `Math.random` in `lib/arena`.
- League (48): see LEAGUE.md (rules edge cases, seat symmetry, determinism, replay invariants, budget caps,
  failure classes, checkpoint resume, env gates).
- `npm run arena:check`: every stored battle re-verifies its id and replays cleanly.
- `node scripts/vercel-ignore.mjs --self-check`, `node scripts/watchdog.mjs --self-check`: pass.
- `npx tsc --noEmit -p .`, eslint on all arena paths: clean. `next build`: 536 pages, schema check ok.

## Browser checks (desktop app browser pane, production build)

| Check | Result |
|---|---|
| `/arena` desktop 1440×900 | Poster, real names, mode, date, close-race notice render before any script; 3D fight plays end to end |
| Frames inspected | Establishing orbit, intro close-ups, wide exchange with projectile, impact, charge column, decisive push-in, victory + result card (both a-wins and b-wins layouts) |
| Mobile 390×844 | No horizontal overflow (scrollWidth = 390); tabs scroll; 4:3 stage; controls ≥44 px |
| No WebGL (getContext forced null) | Poster stays, plain message, 14-line written fight below |
| Keyboard | Stage focusable; Space pauses; S skips to result; result text in DOM |
| Production flag off (`VERCEL_ENV=production` build) | `/arena*` 404; no nav link, teaser, compare link or sitemap entries |
| Share cards | `/arena/opengraph-image` 1200×630 PNG with mode, scores, winner, board, date, "not a live test" |
| Bad battle id | not-found page with `noindex` (same streaming status behavior as host routes) |

## Performance (measured, this machine: Intel UHD 630 integrated GPU, Chromium/ANGLE D3D11)

- Arena page initial scripts: 154 KB (compressed). Renderer chunk (three.js + engine): 165 KB, one request, loaded
  only after "Watch the fight". Scene ready 763 ms after click. Host pages load none of it.
- Frame rate: 30 fps, p95 frame 34 ms — but the browser pane itself caps rAF at 30 Hz (an empty page measures 30),
  so headroom above 30 is unmeasured. CPU cost per frame: ~2 ms. Quality picked: high (DPR clamp 2, 2048 shadows,
  bloom, 360 crowd).
- Draw-call counter fixed after measurement (bloom pass was resetting it); re-measure on the preview.

## Not yet verified (release blockers for a public launch)

- Real phones (iOS Safari, mid-range Android) and 60 Hz desktop GPUs.
- Screen reader pass (VoiceOver/NVDA) and an axe audit.
- Reduced motion via the OS setting (code reads `prefers-reduced-motion`; not emulated in the pane).
- Long-session memory across many replays; WebGL context-loss recovery on a real device.
