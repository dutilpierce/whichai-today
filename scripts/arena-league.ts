// Tactical League CLI.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts sim [--games N] [--seed S] [--rules v1|v2-candidate]
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts demo [--seed S]
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts run --config path/to/league.json
//
// `sim` and `demo` are offline and free. `run` calls paid model APIs and refuses unless ARENA_LEAGUE_RUNS_ENABLED=true
// and ARENA_LEAGUE_DAILY_BUDGET, ARENA_LEAGUE_TOTAL_BUDGET and ARENA_LEAGUE_MATCH_BUDGET (USD) are all set.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { RULES_V1, RULES_V2_CANDIDATE, rulesFor } from "../lib/arena/league/rules.ts";
import type { MatchRecord } from "../lib/arena/league/rules.ts";
import { balanceReport, formatBalanceReport, matchHash, playMirroredPair, roundRobin, strategyParticipant } from "../lib/arena/league/sim.ts";
import { STRATEGY_IDS } from "../lib/arena/league/strategies.ts";
import { leagueReplay } from "../lib/arena/league/replay.ts";
import { LEAGUE_RULES_TEXT_V1, createLiveAdapter, liveGate } from "../lib/arena/league/adapters.ts";
import type { Effort, LiveEntrant, LiveProvider } from "../lib/arena/league/adapters.ts";
import { DEFAULT_LEDGER_PATH, createBudgetGuard, fileLedger, priceIsKnown } from "../lib/arena/league/budget.ts";
import type { PriceTable } from "../lib/arena/league/budget.ts";
import { BudgetRefusedError, fileCheckpoints, matchIdempotencyKey, runMatch } from "../lib/arena/league/match.ts";
import { computeStandings, formatStandings } from "../lib/arena/league/stats.ts";

const FIXTURES_PATH = fileURLToPath(new URL("../lib/arena/league/fixtures.json", import.meta.url));

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    games: { type: "string" },
    seed: { type: "string" },
    rules: { type: "string" },
    config: { type: "string" },
  },
});
const command = positionals[0];

function rulesOption(name: string | undefined) {
  if (!name || name === "v1" || name === RULES_V1.version) return RULES_V1;
  if (name === "v2-candidate" || name === RULES_V2_CANDIDATE.version) return RULES_V2_CANDIDATE;
  return fail(`Unknown --rules ${name}; use v1 or v2-candidate.`);
}

function sim() {
  const games = Number(values.games ?? 200);
  if (!Number.isInteger(games) || games < 2 || games % 2 !== 0) fail("--games must be an even integer >= 2 (games per matchup, played as mirrored pairs)");
  const seed = values.seed ?? "league-sim";
  const config = rulesOption(values.rules);
  const pairs = games / 2;
  const started = performance.now();
  const matchups = roundRobin({ pairsPerMatchup: pairs, seed, config });
  const report = balanceReport(matchups, { seed, pairsPerMatchup: pairs, rulesVersion: config.version });
  console.log(formatBalanceReport(report));
  console.log(`\n(${((performance.now() - started) / 1000).toFixed(1)} s)`);
}

function demo() {
  const seed = values.seed ?? "league-demo";
  const pairings: [string, string][] = [
    ["aggressive", "range-control"],
    ["guarded", "heuristic"],
    ["lookahead", "aggressive"],
    ["heuristic", "lookahead"],
  ];
  const matches = pairings.flatMap(([x, y], index) => {
    const pairSeed = `${seed}:${index}`;
    const records = playMirroredPair(strategyParticipant(x, `${pairSeed}:x`), strategyParticipant(y, `${pairSeed}:y`), {
      seed: pairSeed,
      config: RULES_V1,
      matchId: `fixture:${x}-vs-${y}`,
      fixture: true,
    });
    return records.map((record) => {
      const replay = leagueReplay(record);
      return { record, matchHash: matchHash(record), replay };
    });
  });
  const out = {
    fixture: true,
    note: "Scripted strategy vs scripted strategy demo matches. These are NOT model games and must never be presented as real model results.",
    rulesVersion: RULES_V1.version,
    seed,
    matches,
  };
  writeFileSync(FIXTURES_PATH, `${JSON.stringify(out, null, 2)}\n`);
  for (const { record, matchHash: hash } of matches) {
    console.log(`${record.id}: ${record.seats.a.modelId} vs ${record.seats.b.modelId} -> ${record.outcome} (${record.endReason}, ${record.turns.length} rounds) ${hash.slice(0, 12)}`);
  }
  console.log(`Wrote ${matches.length} fixture matches to ${FIXTURES_PATH}`);
}

interface LeagueConfig {
  league: string;
  rulesVersion?: string;
  seed: string;
  entrants: LiveEntrant[];
  prices: PriceTable;
  maxOutputTokens: number;
  timeoutMs?: number;
  mirroredPairsPerPairing: number;
  checkpointDir: string;
  resultsPath: string;
  ledgerPath?: string;
}

const PROVIDERS: LiveProvider[] = ["anthropic", "openai", "gemini"];
const EFFORTS: Effort[] = ["low", "medium", "high"];

function loadConfig(path: string): LeagueConfig {
  let config: LeagueConfig;
  try {
    config = JSON.parse(readFileSync(path, "utf8")) as LeagueConfig;
  } catch (error) {
    return fail(`Cannot read league config ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const problems: string[] = [];
  if (!config.league) problems.push("league is required");
  if (!config.seed) problems.push("seed is required");
  if (!Array.isArray(config.entrants) || config.entrants.length < 2) problems.push("at least two entrants are required");
  for (const entrant of config.entrants ?? []) {
    if (!entrant.id || !entrant.modelId) problems.push(`entrant ${JSON.stringify(entrant)} needs id and a pinned modelId`);
    if (!PROVIDERS.includes(entrant.provider)) problems.push(`entrant ${entrant.id}: provider must be one of ${PROVIDERS.join(", ")}`);
    if (entrant.effort !== undefined && !EFFORTS.includes(entrant.effort)) problems.push(`entrant ${entrant.id}: effort must be one of ${EFFORTS.join(", ")}`);
    if (!priceIsKnown(config.prices?.[entrant.modelId])) problems.push(`no price for ${entrant.modelId} (refusing to run a model with an unknown price)`);
  }
  const efforts = new Set((config.entrants ?? []).map((e) => e.effort ?? "default"));
  if (efforts.size > 1) problems.push("every entrant must use the same effort setting");
  if (!Number.isInteger(config.maxOutputTokens) || config.maxOutputTokens <= 0) problems.push("maxOutputTokens must be a positive integer");
  if (!Number.isInteger(config.mirroredPairsPerPairing) || config.mirroredPairsPerPairing <= 0) problems.push("mirroredPairsPerPairing must be a positive integer");
  if (!config.checkpointDir) problems.push("checkpointDir is required");
  if (!config.resultsPath) problems.push("resultsPath is required");
  if (config.rulesVersion && config.rulesVersion !== RULES_V1.version) problems.push(`only ${RULES_V1.version} can be run live`);
  if (problems.length) fail(`Invalid league config:\n  - ${problems.join("\n  - ")}`);
  return config;
}

async function run() {
  // The env gates come first: nothing is read, constructed or called unless they are on.
  const gate = liveGate(process.env);
  if (!gate.enabled) fail(`Refusing to run the live league. ${gate.reason}`, 2);
  if (!values.config) fail("run needs --config path/to/league.json");
  const config = loadConfig(values.config);
  const rules = rulesFor(config.rulesVersion ?? RULES_V1.version);

  const adapters = new Map(
    config.entrants.map((entrant) => [
      entrant.id,
      createLiveAdapter(entrant, { env: process.env, maxOutputTokens: config.maxOutputTokens, timeoutMs: config.timeoutMs }),
    ]),
  );
  const budget = createBudgetGuard({ prices: config.prices, caps: gate.caps, ledger: fileLedger(config.ledgerPath ?? DEFAULT_LEDGER_PATH) });
  const checkpoints = fileCheckpoints(config.checkpointDir);
  const records: MatchRecord[] = [];

  for (let i = 0; i < config.entrants.length; i++) {
    for (let j = i + 1; j < config.entrants.length; j++) {
      for (let pair = 0; pair < config.mirroredPairsPerPairing; pair++) {
        for (const leg of [0, 1]) {
          const [first, second] = leg === 0 ? [config.entrants[i], config.entrants[j]] : [config.entrants[j], config.entrants[i]];
          const seed = `${config.seed}:${i}-${j}:${pair}`;
          const id = matchIdempotencyKey({
            league: config.league,
            rulesVersion: rules.version,
            seed,
            seats: { a: first.modelId, b: second.modelId },
            slot: `${i}-${j}-${pair}-${leg}`,
          });
          try {
            const record = await runMatch({
              id,
              seed,
              config: rules,
              rulesText: LEAGUE_RULES_TEXT_V1,
              seats: {
                a: { adapter: adapters.get(first.id)!, participantId: first.id, kind: "model" },
                b: { adapter: adapters.get(second.id)!, participantId: second.id, kind: "model" },
              },
              checkpoints,
              budget,
              prices: config.prices,
              maxOutputTokens: config.maxOutputTokens,
            });
            records.push(record);
            console.log(`${id}: ${first.id} vs ${second.id} -> ${record.status}, ${record.outcome} (${record.turns.length} rounds)`);
          } catch (error) {
            if (error instanceof BudgetRefusedError) {
              writeFileSync(config.resultsPath, `${JSON.stringify(records, null, 2)}\n`);
              console.log(formatStandings(computeStandings(records)));
              fail(`Stopped: ${error.message} Finished matches are saved; the interrupted match resumes from its checkpoint.`, 3);
            }
            throw error;
          }
        }
      }
    }
  }
  writeFileSync(config.resultsPath, `${JSON.stringify(records, null, 2)}\n`);
  console.log(formatStandings(computeStandings(records)));
  const spend = budget.spend();
  console.log(`Spend: $${spend.dayUsd.toFixed(4)} today, $${spend.totalUsd.toFixed(4)} total.`);
}

if (command === "sim") sim();
else if (command === "demo") demo();
else if (command === "run") await run();
else {
  fail(
    [
      "Usage:",
      "  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts sim [--games N] [--seed S] [--rules v1|v2-candidate]",
      "  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts demo [--seed S]",
      "  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts run --config path/to/league.json",
      `Strategies: ${STRATEGY_IDS.join(", ")}`,
    ].join("\n"),
  );
}
