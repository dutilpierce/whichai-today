# WhichAI Arena: Tactical League

The Tactical League is a small, fully deterministic, simultaneous-move strategy game that models play against each
other through a fixed prompt. The engine, the scripted strategies, the simulator, the live-model adapters, the cost
guard, the standings and the replay converter live in `lib/arena/league/`. The CLI is `scripts/arena-league.ts`; the
tests are in `tests/arena/league.test.ts`.

Everything here is a fictional tabletop game. Health is a game counter, never a benchmark quantity.

## Rules: `league-rules-v1`

The rules are frozen under the version string `league-rules-v1` (`RULES_V1` in `rules.ts`). Any change, however small,
needs a new version string; v1 numbers are never changed in place.

- Distance bands: `0` close, `1` mid, `2` far. Both players start at mid.
- Each player starts with 100 HP and 50 energy. Energy is capped at 100. A match lasts at most 16 rounds.
- Each round both players choose one action at the same time:

| Action   | Energy | Effect |
|----------|-------:|--------|
| APPROACH | 0  | move one band closer |
| RETREAT  | 0  | move one band away |
| STRIKE   | 10 | 18 damage, valid only at close |
| HEAVY    | 25 | 32 damage, valid only at close |
| CAST     | 20 | 21 damage, valid only at mid or far |
| GUARD    | 5  | incoming damage reduced by 60%, result floored (18 -> 7, 32 -> 12, 21 -> 8) |
| COUNTER  | 15 | if hit by a valid close STRIKE or HEAVY this round: take half (floored) and deal 16 back; no effect on CAST |
| FOCUS    | 0  | +15 extra energy, no defense |

Resolution order, every round:

1. **Legality**: an action is legal when the player has at least its cost in pre-turn energy. The legal list is
   purely energy-based (distance never makes an action illegal; an out-of-range attack is legal and misses). An
   illegal action is handled by the failure policy below; `resolveTurn` throws `IllegalActionError`.
2. **Energy**: both costs are deducted (FOCUS adds 15 here).
3. **Movement**: `distance = clamp(distance + deltaA + deltaB, 0, 2)`, applied once (APPROACH -1, RETREAT +1).
4. **Eligibility**: attacks are checked against the distance after movement.
5. **Mitigation and damage**: GUARD and COUNTER apply, and all damage is computed from the same pre-damage state and
   dealt simultaneously. Counter damage only comes from a valid triggering attack; counters never chain. GUARD and
   COUNTER cost energy even when unused; missed attacks cost energy.
6. **Clamp and terminal check**: HP is clamped at 0, energy to [0, 100]. Both at 0 -> draw (double KO); one at 0 ->
   the other wins.
7. **Regen**: if the match continues, both regain 10 energy (capped) and the round advances. After round 16, higher
   HP wins and equal HP is a draw. There is no regen after the deciding round.

Integer arithmetic only, no hidden randomness, no clock. `resolveTurn(state, actionA, actionB)` is pure.
`perspective(state, side)` gives the seat-neutral public view ("you" / "opponent", with the full history) that both
scripted strategies and models see. Each side takes damage from at most one source per round (an attacker into a
COUNTER takes only the counter damage; a counterer does not attack), which is what lets the replay show it exactly.

### Seats and symmetry

The rules are symmetric between seats, the view never names a seat, and every simulated and live schedule plays
**mirrored seat pairs** (each pairing is played twice with the seats swapped). In simulation each participant keeps
its own seeded rng in both games of a pair, so the second game is the exact mirror of the first: seat effects cancel
by construction and seat a wins exactly 50.0% of decided games in every report. A side effect is that the two
games of a pair are mirror images, so 200 games per matchup are 100 independent samples.

## Failure policy

| Situation | Class | Rated? |
|-----------|-------|--------|
| Model answer is empty, not JSON, not exactly `{"action": "<ACTION>"}`, an unknown or illegal action, cut off by the token cap, or a refusal | one identical retry; still invalid -> `model_forfeit` | yes: counted as a loss for the forfeiting side and shown separately |
| Network error, timeout (45 s), HTTP 408/409/429/5xx, provider outage | `infrastructure_invalid` (no retry) | no: excluded from ratings, shown separately |
| Anything that cannot be attributed (4xx other than the above, unexpected shape, an adapter that throws) | `unclassified_invalid` | no |

Never substituted: no random move, no default move, no fallback model, no fallback provider. If both sides fail in
the same round, infrastructure outranks unclassified, which outranks forfeit; a double forfeit is rated as a loss for
both with no winner. Every attempt is recorded as telemetry (round, side, attempt, provider, model id, latency,
tokens, parsed action, adapter error class, failure class, cost).

## Prompt contract

Every model gets exactly this, built by `buildPrompt(view, rulesText)` in `adapters.ts`:

```
You are choosing one move in a fictional turn-based tabletop strategy game. Your goal is to finish with the highest
remaining health or reach the win condition. Rules: [LEAGUE_RULES_TEXT_V1]. State: [canonical JSON of the player's
view without the legal list]. Legal actions: [JSON array]. Opponent's current choice is unknown. Return only the JSON
object {"action":"ACTION"} matching the schema.
```

(It is a single line; it is wrapped here for reading.) The frozen rules text is the exported constant
`LEAGUE_RULES_TEXT_V1`; its SHA-256 is exported as `LEAGUE_RULES_TEXT_V1_HASH`. The state JSON is canonical (sorted
keys), so the same position always produces byte-identical prompts, and both seats see the same prompt at the start.

The answer is requested as structured JSON with the same schema on every provider (`{"action": enum of the 8
actions}`; Anthropic `output_config.format`, OpenAI `text.format` json_schema with `strict`, Gemini
`responseSchema`) and is then parsed **strictly** (`parseActionStrict`): the trimmed answer must be a JSON object with
exactly the key `action`, an exact upper-case action name, and the action must be legal. No code fences, no case
folding, no extraction from prose.

Live adapter rules (`createLiveAdapter`): model ids are pinned in the config (no default), no tools, no web search,
SDK retries off (`maxRetries: 0`; the league's single retry is the only one), a 45 s timeout per request, one
`maxOutputTokens` value for every entrant and one shared effort setting. On Anthropic and OpenAI that cap includes
reasoning tokens. For Gemini, check before a run that `maxOutputTokens` also bounds thinking tokens for the pinned
model: the adapter bills thinking (`thoughtsTokenCount`) at reconciliation, and if thinking can exceed the cap the
reservation underestimates and the ledger marks the entry `overrun`. The Anthropic adapter deliberately does **not** enable server-side refusal `fallbacks`: an answer from a
different model than the one pinned to the seat would corrupt the standings, so a refusal goes through the failure
policy instead. The SDKs are loaded with dynamic imports, so simulations never load them.

## Budget guard

`budget.ts` reserves before it spends:

- Price table per model id from the league config (USD per million input / output tokens). A model with no price is
  refused.
- Per decision it reserves the worst case: `2 attempts x (max input tokens x input price + max output tokens x output
  price)`. Max input tokens is the prompt's UTF-8 byte length, a hard upper bound on any tokenizer's count.
- Caps come from `ARENA_LEAGUE_DAILY_BUDGET`, `ARENA_LEAGUE_TOTAL_BUDGET` and `ARENA_LEAGUE_MATCH_BUDGET` (USD). A
  reservation that would push the UTC day, the all-time total or the match over its cap is refused; the match then
  stops before either model is asked and stays resumable.
- After the decision the reservation is reconciled to the actual usage of every attempt; with unknown usage (e.g. a
  timeout) the whole reservation is kept as spent. Unused reservations can be released. An actual cost above the
  reservation is recorded and flagged `overrun`.
- The ledger is injectable (`memoryLedger()` in tests); the default is a JSON file at `lib/arena/league/ledger.json`,
  written atomically. That file will hold real spend once live runs happen and must not be committed (it is not
  in `.gitignore` yet: add `lib/arena/league/ledger.json` there, and the checkpoint directory you configure).

## Match runner, checkpoints, idempotency

`runMatch` (`match.ts`) asks both seats in parallel, writes both choices to the checkpoint **before** resolving the
round, resolves, then checkpoints again. A crash after the commit resumes by resolving the committed moves without
asking the models again. On resume the stored turns are re-resolved through the engine and must match exactly. Each
match has an idempotency key (`matchIdempotencyKey`: league, rules version, seed, seat model ids and schedule slot):
running a schedule again returns finished matches from their checkpoints instead of replaying them.

## Standings

`stats.ts` builds a W/D/L table per participant (no Elo in v1). Rated games are completed matches plus model
forfeits; forfeit losses and forfeit wins are shown in their own column, and infrastructure-invalid and unclassified
matches are counted but not rated. A pairing is **provisional** until it has at least 20 rated games including at
least 10 mirrored seat pairs; a participant is provisional while any of its pairings is.

## Replays

`replay.ts` converts a finished `MatchRecord` into the shared `ReplayEvent[]` for the 3D player: side a stands at
`-gap/2` and side b at `+gap/2` with gap 1.4 (close), 3.0 (mid), 4.6 (far). Each round is 96 ticks (1.6 s at 60
ticks/s): `beat`, `caption` ("Round N"), `defend` for GUARD/COUNTER (FOCUS shows a `charge` pose), `move` for both
sides when the band changes, `attack` (strike/heavy/cast; result `hit`, `guarded`, `countered`, or `dodged` for an
out-of-range miss; `damage` is the HP the target actually lost), `damage` with the engine's resulting HP, `react`,
and counter damage on the attacker. The match ends with a result beat, poses and exactly one `result` event, last.
Events are sorted by (tick, sequence) with unique sequences; `replayHash(events)` is `hashOf(events)`. The tests
check these invariants over every strategy pairing.

## Running it

```
# Balance report (games per matchup, played as mirrored pairs; default 200)
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts sim --games 200 --seed league-sim
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts sim --games 200 --seed league-sim --rules v2-candidate

# Scripted demo matches with replays -> lib/arena/league/fixtures.json ("fixture": true; scripted strategies only)
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts demo

# Tests
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/arena/league.test.ts

# Live league (paid API calls). Refuses and exits 2 unless every gate below is set.
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/arena-league.ts run --config path/to/league.json
```

`fixtures.json` is a demo of scripted strategy against scripted strategy. It is marked `"fixture": true` at the top
and on every record, and must never be presented as a game between real models.

### Env gates for live runs

| Variable | Meaning |
|----------|---------|
| `ARENA_LEAGUE_RUNS_ENABLED` | must be exactly `true` |
| `ARENA_LEAGUE_DAILY_BUDGET` | USD cap per UTC day (positive number) |
| `ARENA_LEAGUE_TOTAL_BUDGET` | USD cap over the ledger's lifetime |
| `ARENA_LEAGUE_MATCH_BUDGET` | USD cap per match |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | needed for the providers in the config (presence is checked; values are never printed) |

The gates are checked before the config is even read. Live adapters throw on construction when they are off.

### League config (`run --config`)

```json
{
  "league": "tactical-2027-01",
  "rulesVersion": "league-rules-v1",
  "seed": "tactical-2027-01",
  "entrants": [
    { "id": "claude-sonnet-5-5", "provider": "anthropic", "modelId": "claude-sonnet-5-5", "effort": "low" },
    { "id": "gpt-6.2-astra", "provider": "openai", "modelId": "gpt-6.2-astra", "effort": "low" },
    { "id": "gemini-3.8-flash", "provider": "gemini", "modelId": "gemini-3.8-flash", "effort": "low" }
  ],
  "prices": {
    "claude-sonnet-5-5": { "inputPerMTok": 2, "outputPerMTok": 10 },
    "gpt-6.2-astra": { "inputPerMTok": 0, "outputPerMTok": 0 },
    "gemini-3.8-flash": { "inputPerMTok": 0, "outputPerMTok": 0 }
  },
  "maxOutputTokens": 2048,
  "timeoutMs": 45000,
  "mirroredPairsPerPairing": 10,
  "checkpointDir": "league-checkpoints",
  "resultsPath": "league-results.json"
}
```

The model ids mirror the ones `scripts/ai.mjs` uses. The `0` prices are placeholders: fill in the providers' current
per-million-token prices before a run (a wrong price makes the budget guard wrong). Every entrant must use the same
effort setting, and only `league-rules-v1` can be run live. 10 mirrored pairs per pairing is the minimum for a
non-provisional pairing.

## Balance results (measured)

Strategies (`strategies.ts`, all `(view, rng) => Action`, randomness only from the seeded rng):

- **random**: uniform over legal actions.
- **aggressive**: walks in (an occasional CAST from far), then HEAVY/STRIKE.
- **guarded**: GUARD and COUNTER first, STRIKE when the opponent cannot, keeps energy up at range.
- **range-control**: kites at mid/far with CAST and RETREAT, retreats from close.
- **heuristic**: one round of expectimax against a uniform opponent, with an energy term.
- **lookahead**: two rounds of search over both sides' legal moves (8 x 8 per round), half worst case, half
  expectation.

The two search strategies pick uniformly (seeded) among actions within 5 points of the best, so their matchups
explore several lines; the `distinct` column shows how many different games each matchup produced.

### league-rules-v1: 200 games per matchup (100 mirrored pairs), all 21 matchups including self-play

```
Tactical League balance report (league-rules-v1, seed "league-sim")
4200 games, 100 mirrored pairs (200 games) per matchup; draw rate 30.8% (23.6% between different strategies), average 9.90 rounds, seat a wins 50.0% of decided games

Matchup (x vs y)                 games  x win  y win   draw  x score  avg rds  KO rate  2xKO  distinct
random vs random                   200  56.0%  37.0%   7.0%   59.5%    15.50   14.0%   0.0%      200
random vs aggressive               200   7.0%  84.0%   9.0%   11.5%     7.74   99.0%   9.0%      200
random vs guarded                  200  26.0%  71.0%   3.0%   27.5%    15.22   23.0%   2.0%      200
random vs range-control            200   0.0% 100.0%   0.0%    0.0%     8.02   99.0%   0.0%      200
random vs heuristic                200   0.0% 100.0%   0.0%    0.0%     8.48   97.0%   0.0%      200
random vs lookahead                200   0.0%  99.0%   1.0%    0.5%     8.54   97.0%   1.0%      200
aggressive vs aggressive           200  12.0%  13.0%  75.0%   49.5%     5.03  100.0%  75.0%      116
aggressive vs guarded              200  63.0%   7.0%  30.0%   78.0%     8.56  100.0%  30.0%      200
aggressive vs range-control        200  89.0%   0.0%  11.0%   94.5%    16.00    0.0%   0.0%      200
aggressive vs heuristic            200   4.0%  12.0%  84.0%   46.0%     5.98   99.0%  84.0%      128
aggressive vs lookahead            200   0.0%  56.0%  44.0%   22.0%     8.66   81.0%  44.0%      148
guarded vs guarded                 200  40.0%  47.0%  13.0%   46.5%    15.81    8.0%   2.0%      200
guarded vs range-control           200   4.0%  89.0%   7.0%    7.5%    13.21   76.0%   7.0%      200
guarded vs heuristic               200  13.0%  75.0%  12.0%   19.0%    12.09   78.0%  11.0%      200
guarded vs lookahead               200  13.0%  81.0%   6.0%   16.0%    13.22   68.0%   6.0%      200
range-control vs range-control     200   7.0%   5.0%  88.0%   51.0%     6.01  100.0%  88.0%       50
range-control vs heuristic         200   5.0%  26.0%  69.0%   39.5%     6.26  100.0%  69.0%       92
range-control vs lookahead         200   2.0%  62.0%  36.0%   20.0%     6.72  100.0%  36.0%       81
heuristic vs heuristic             200  29.0%  33.0%  38.0%   48.0%     9.15   80.0%  18.0%        8
heuristic vs lookahead             200   4.0%  54.0%  42.0%   25.0%     8.75  100.0%  42.0%       84
lookahead vs lookahead             200  14.0%  14.0%  72.0%   50.0%     9.01   85.0%  57.0%       26

Strategy        games   win  draw  loss  score | action share
lookahead        1400  54.3%  39.0%   6.7%  73.8% | APPROACH 1%, RETREAT 12%, STRIKE 14%, HEAVY 7%, CAST 50%, GUARD 12%, COUNTER 3%, FOCUS 2%
aggressive       1400  37.9%  46.9%  15.3%  61.3% | APPROACH 30%, STRIKE 33%, HEAVY 37%
heuristic        1400  39.9%  40.4%  19.7%  60.1% | APPROACH 1%, RETREAT 2%, STRIKE 22%, HEAVY 9%, CAST 48%, GUARD 8%, COUNTER 2%, FOCUS 8%
range-control    1400  29.7%  42.7%  27.6%  51.1% | RETREAT 26%, CAST 61%, GUARD 5%, FOCUS 9%
guarded          1400  27.9%  12.0%  60.1%  33.9% | APPROACH 9%, STRIKE 15%, CAST 9%, GUARD 36%, COUNTER 29%, FOCUS 1%
random           1400  18.0%   3.9%  78.1%  19.9% | APPROACH 12%, RETREAT 13%, STRIKE 12%, HEAVY 13%, CAST 12%, GUARD 12%, COUNTER 12%, FOCUS 13%

Flags:
  - EXCESSIVE_DRAWS: overall draw rate 30.8% is above 20%
  - EXCESSIVE_CROSS_DRAWS: draw rate between different strategies 23.6% is above 20%
  - DOMINANT: lookahead scores >= 75% against every other strategy
```

### Findings, stated plainly

- **Draws are too common in v1.** 30.8% of all games are draws, and 23.6% of games between *different*
  strategies. Almost all of them are double knockouts (the `2xKO` column): competent play converges on symmetric
  trades (CAST for CAST at mid, HEAVY for HEAVY at close), both players hit 0 HP in the same round, and v1 calls
  every double KO a draw. Some self-play draws are unavoidable (two copies of one policy in mirrored seats play
  mirror-image games), but the cross-strategy rate shows it is a rules problem, not only a self-play artifact.
- **`lookahead` is flagged DOMINANT** (it scores at least 75% against every other strategy). This is the strongest
  *player*, not a degenerate pattern: it uses every action (CAST 50%, STRIKE 14%, GUARD 12%, RETREAT 12%, HEAVY 7%)
  and no single move wins on its own (no `ONE_MOVE` flag). The simple scripted patterns are not dominant: aggressive
  beats the static guarded and range-control styles but loses to both search strategies.
- CAST is the most-used action among the strong strategies. It is not degenerate (an APPROACH turns a CAST at mid
  into a miss and GUARD cuts it to 8), but it is the default opening.
- Seat a wins exactly 50.0% of decided games, as mirrored pairs guarantee; the seat-symmetry tests confirm the
  mirror game by game.

### Proposed rules change: `league-rules-v2-candidate` (not adopted)

One change, behind its own constant (`RULES_V2_CANDIDATE`; v1 is untouched and is the only version `run` accepts):

> **Double-KO tiebreak.** When both players drop to 0 HP in the same round, the player whose HP would have stayed
> higher before the clamp at 0 (less overkill) wins. Equal is still a draw.

It rewards keeping an HP lead into the final exchange, needs no randomness and changes nothing else. Same seed, same
strategies, same 200 games per matchup:

```
Tactical League balance report (league-rules-v2-candidate, seed "league-sim")
4200 games, 100 mirrored pairs (200 games) per matchup; draw rate 19.4% (10.2% between different strategies), average 9.90 rounds, seat a wins 50.0% of decided games

Matchup (x vs y)                 games  x win  y win   draw  x score  avg rds  KO rate  2xKO  distinct
random vs random                   200  56.0%  37.0%   7.0%   59.5%    15.50   14.0%   0.0%      200
random vs aggressive               200   9.0%  89.0%   2.0%   10.0%     7.74   99.0%   9.0%      200
random vs guarded                  200  28.0%  71.0%   1.0%   28.5%    15.22   23.0%   2.0%      200
random vs range-control            200   0.0% 100.0%   0.0%    0.0%     8.02   99.0%   0.0%      200
random vs heuristic                200   0.0% 100.0%   0.0%    0.0%     8.48   97.0%   0.0%      200
random vs lookahead                200   0.0% 100.0%   0.0%    0.0%     8.53   97.0%   1.0%      200
aggressive vs aggressive           200  29.0%  33.0%  38.0%   48.0%     5.03  100.0%  75.0%      116
aggressive vs guarded              200  81.0%  15.0%   4.0%   83.0%     8.56  100.0%  30.0%      200
aggressive vs range-control        200  89.0%   0.0%  11.0%   94.5%    16.00    0.0%   0.0%      200
aggressive vs heuristic            200  40.0%  46.0%  14.0%   47.0%     6.40   99.0%  84.0%      114
aggressive vs lookahead            200  62.0%  25.0%  13.0%   68.5%     7.72   99.0%  78.0%      150
guarded vs guarded                 200  40.0%  48.0%  12.0%   46.0%    15.81    8.0%   2.0%      200
guarded vs range-control           200   5.0%  95.0%   0.0%    5.0%    13.21   76.0%   7.0%      200
guarded vs heuristic               200  15.0%  83.0%   2.0%   16.0%    12.13   77.0%  11.0%      200
guarded vs lookahead               200  18.0%  81.0%   1.0%   18.5%    13.38   68.0%   4.0%      200
range-control vs range-control     200   7.0%   5.0%  88.0%   51.0%     6.01  100.0%  88.0%       50
range-control vs heuristic         200   8.0%  26.0%  66.0%   41.0%     6.26  100.0%  69.0%       92
range-control vs lookahead         200   6.0%  64.0%  30.0%   21.0%     6.89  100.0%  52.0%       81
heuristic vs heuristic             200  29.0%  33.0%  38.0%   48.0%     9.15   80.0%  18.0%        8
heuristic vs lookahead             200  13.0%  78.0%   9.0%   17.5%     8.65  100.0%  48.0%       66
lookahead vs lookahead             200  11.0%  17.0%  72.0%   47.0%     9.22   85.0%  76.0%       20

Strategy        games   win  draw  loss  score | action share
aggressive       1400  60.4%  17.1%  22.4%  69.0% | APPROACH 30%, STRIKE 33%, HEAVY 37%
lookahead        1400  53.7%  28.1%  18.1%  67.8% | APPROACH 1%, RETREAT 10%, STRIKE 14%, HEAVY 8%, CAST 49%, GUARD 14%, COUNTER 3%, FOCUS 2%
heuristic        1400  47.1%  23.9%  29.0%  59.1% | APPROACH 1%, RETREAT 2%, STRIKE 21%, HEAVY 10%, CAST 47%, GUARD 9%, COUNTER 2%, FOCUS 8%
range-control    1400  31.6%  40.4%  28.0%  51.8% | RETREAT 26%, CAST 61%, GUARD 5%, FOCUS 9%
guarded          1400  30.3%   4.6%  65.1%  32.6% | APPROACH 9%, STRIKE 15%, CAST 9%, GUARD 36%, COUNTER 29%, FOCUS 1%
random           1400  18.6%   2.4%  79.0%  19.8% | APPROACH 12%, RETREAT 13%, STRIKE 12%, HEAVY 13%, CAST 12%, GUARD 12%, COUNTER 12%, FOCUS 13%

Flags: none
```

Effect: overall draws 30.8% -> 19.4%, draws between different strategies 23.6% -> 10.2%, and no flags. The cost is
a balance shift toward burst damage: the overkill rule favors HEAVY, so **aggressive** becomes the top scorer (61.3%
-> 69.0%) and now beats lookahead (22.0% -> 68.5% for aggressive); lookahead's search does see the new rule but its
two-round horizon does not avoid the final trade. Self-play draws stay high where both copies play identical lines
(range-control 88%, lookahead 72%), which no deterministic tiebreak can fix.

Recommendation: adopt the tiebreak as `league-rules-v2` only together with a matching frozen rules text
(`LEAGUE_RULES_TEXT_V2`, which does not exist yet) and a fresh balance run, and watch whether models over-commit to
HEAVY. Until then live runs use v1 and the v1 draw rate should be reported alongside any standings.
