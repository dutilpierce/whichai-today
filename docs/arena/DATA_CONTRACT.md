# Arena data contract

## Source of truth

The host's committed files, read at build time. The arena never fetches or scrapes rankings itself.

| Arena field | Host source |
|---|---|
| Category id / slug / name / emoji | `lib/models.json` `categories[key]` (`key`, `slug`, `display_name`, `emoji`) |
| Primary board | `categories[key].primary_signal` |
| Champion | `categories[key].leader` (confirmed leader under the host's two-week policy) |
| Challenger | `categories[key].runner_up` (the host's published "Top Alternative") |
| Open pick | `categories[key].open_source_pick` (labeled "Best open model", never "third place") |
| Score | `primary_score` on the primary board, same board for all three slots |
| Evidence text / link / date | `benchmark_context`, `source_url`, `checked` |
| Close race | host rule: lead ≤ 1% of the leader's score (`leaderBadge`, `lib/picks.ts`) |
| Pending challenger | `categories[key].pending_leader` `{ name, since }` |
| Rankings date | `models.last_updated` |
| Title history | `lib/history.json` `entries[]`: no `type` + `previous: null` = tracking began; `change`; `methodology` |

## Modalities

`images` → image, `video` → video, everything else → text. Arena bouts are text-only in v1.

## Score direction

All current primary boards rank higher-is-better (LMArena ratings, Vals LegalBench %, Humanity's Last Exam %,
Artificial Analysis output speed tokens/s). `lib/arena/snapshot.ts` keeps an explicit table; an unknown board
makes the category ineligible for official bouts rather than guessing.

## Snapshot

`ArenaSnapshot.id = sha256(canonicalJson(content))` where content excludes nothing time-varying except what the
host itself changed. Same host data → same snapshot id.

## Outcome rules (lib/arena/adjudicate.ts)

1. Both fighters must be in the same text category on the same primary board with numeric scores.
2. Champion vs published challenger → **title fight**; the confirmed champion keeps or wins the title. If the
   challenger's score is higher (should not happen), the bout is **unavailable**: the arena never overrides the
   host.
3. Any other pair of published slots in that category → **ranking bout**: higher score wins; equal score →
   draw (only because the data says so).
4. Anything else → unavailable (no official claim). No cross-category, cross-board or cross-modality inference.
5. A pending challenger is shown as "under review"; the confirmed title does not change.
6. Methodology events are shown as method updates, not defeats.

## Freshness

Warning ("aging") 14 days after the rankings date; "stale" at 30 days, after which no new official bouts are
published and pages say "Showing the last verified title fight from [date]".

## Battle records (lib/arena/battles.json)

Append-only. `id = sha256(canonical(record without id/status))`. Records keep the participants' evidence as
published at the time, the snapshot id, seed, engine and storyboard versions. A record is never edited except
`status: "superseded"` when the host corrects data; corrected bouts get a new record.

License note: the host publishes its own picks under CC BY 4.0; upstream board data stays attributed to its
source links.
