# Arena decision log

| # | Decision | Why | Brief deviation? |
|---|---|---|---|
| 1 | Vanilla three.js, not React Three Fiber | Imperative, deterministic timeline playback with exact seeking and explicit disposal; one dependency; no peer-dependency risk on React 19.3 / Next 16.4 | Brief allows it ("use isolated vanilla Three.js or an appropriate renderer") |
| 2 | Procedural, code-authored characters and arena; no GLB assets | No Blender in the environment; downloading asset packs needs owner approval; procedural geometry is original and licensed with the site | Premium-art gate reported as not met (see ART_BIBLE) |
| 3 | Domain code runs under Node's type stripping (`.ts` relative imports) | One engine shared by pages, publish script and tests; no test framework added | none |
| 4 | Tests use `node:test` | Repo had no runner; adds nothing to install | Playwright not installed (would download browsers); browser QA done in the desktop browser pane instead |
| 5 | Battles stored append-only in `lib/arena/battles.json` | Site is static, no database; records reviewable in git | none |
| 6 | Battle identity excludes weekly "checked" dates and evidence prose | Otherwise every weekly re-check would mint a new battle for unchanged evidence | none |
| 7 | Challenger = host's published runner-up ("Top Alternative") | That is the host's own pairing; it is not always #2 on the board (e.g. General: best non-Google model), and pages say "published challenger", never "second place" | none |
| 8 | Ranking bouts for the other two pairs of published slots | Same category, same primary board, numeric scores: evidence-supported; labeled "Ranking bout", not a title fight | none |
| 9 | Freshness measured against the site's latest daily check, not wall clock | Pages are prerendered (Cache Components forbids `new Date()` in prerender); the site rebuilds daily | none |
| 10 | Arena flag on for local/preview, off in production | No env-var changes needed to preview; production unaffected until the owner opts in | none |
| 11 | Sandbox / Break Room and public-figure parody not built | Brief makes them optional and last; parody needs legal review | Flags exist and are hard-off |
| 12 | League v1 kept as specified despite 30.8% draws and a dominant lookahead | Brief forbids silent rebalancing; v2 candidate documented separately | none |
| 13 | Live league adapters built but never called | No authorized spend | none |
| 14 | Faction palettes: Legion steel-over-blue | Celestials and Legion were both blue and unreadable side by side | Brief's Legion is "royal blue/steel"; kept both colors, swapped emphasis |
