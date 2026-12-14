// Battle records: immutable, content-addressed, built only from a snapshot's published evidence.
//
// Identity covers what decides and shows the bout (models, slots, board, scores, source, outcome, engine and
// storyboard versions, seed) and leaves out what changes every week without changing the bout (the snapshot id,
// the rankings date, the "checked" date and the evidence prose). So an unchanged category keeps its battle, and new
// evidence makes a new one.
import { adjudicate, slotsOf } from "./adjudicate.ts";
import { factionFor } from "./factions.ts";
import { hashOf } from "./hash.ts";
import { ENGINE_VERSION, STORYBOARD_VERSION, buildReplay } from "./storyboard.ts";
import { validateReplay } from "./validate.ts";
import type { ArenaSnapshot, BattleRecord, CategoryTitle, Fighter, Replay } from "./types.ts";

function identityFighter(fighter: Fighter) {
  const { evidence, ...rest } = fighter;
  if (!evidence) return { ...rest, evidence: null };
  const { context, checked, ...kept } = evidence;
  void context;
  void checked;
  return { ...rest, evidence: kept };
}

function identityBody(battle: Omit<BattleRecord, "id" | "status">) {
  return {
    mode: battle.mode,
    categoryId: battle.categoryId,
    a: identityFighter(battle.a),
    b: identityFighter(battle.b),
    outcome: battle.outcome,
    outcomeReason: battle.outcomeReason,
    kind: battle.kind,
    closeRace: battle.closeRace,
    seed: battle.seed,
    engineVersion: battle.engineVersion,
    storyboardVersion: battle.storyboardVersion,
  };
}

/** Build the record for a bout between two published models of one category. Null when there is no official result. */
export function makeBattle(snapshot: ArenaSnapshot, title: CategoryTitle, aId: string, bId: string, variant = 0): BattleRecord | null {
  const verdict = adjudicate(title, aId, bId);
  if (verdict.status !== "official") return null;
  const slots = slotsOf(title);
  const a = slots.find((slot) => slot.id === aId)!;
  const b = slots.find((slot) => slot.id === bId)!;
  const seed = hashOf({
    category: title.id,
    a: identityFighter(a),
    b: identityFighter(b),
    variant,
  }).slice(0, 16);
  const body: Omit<BattleRecord, "id" | "status"> = {
    mode: verdict.mode,
    categoryId: title.id,
    snapshotId: snapshot.id,
    rankingsDate: snapshot.rankingsDate,
    a: { ...a },
    b: { ...b },
    outcome: verdict.outcome,
    outcomeReason: verdict.reason,
    kind: verdict.kind,
    closeRace: verdict.closeRace,
    seed,
    engineVersion: ENGINE_VERSION,
    storyboardVersion: STORYBOARD_VERSION,
  };
  return { id: hashOf(identityBody(body)).slice(0, 20), ...body, status: "published" };
}

/** The current title fight for a category: champion (left) against the published challenger (right). */
export function titleFight(snapshot: ArenaSnapshot, title: CategoryTitle) {
  return makeBattle(snapshot, title, title.champion.id, title.challenger.id);
}

/** The bouts the arena publishes per category: the title fight and the two same-board ranking bouts. */
export function categoryBattles(snapshot: ArenaSnapshot, title: CategoryTitle) {
  return [
    titleFight(snapshot, title),
    makeBattle(snapshot, title, title.challenger.id, title.openPick.id),
    makeBattle(snapshot, title, title.champion.id, title.openPick.id),
  ].filter((battle): battle is BattleRecord => battle !== null);
}

export function replayFor(battle: BattleRecord, categoryName: string | null): { replay: Replay | null; problems: string[] } {
  if (battle.outcome === "unresolved") return { replay: null, problems: ["unresolved"] };
  try {
    const replay = buildReplay({
      battle,
      names: {
        a: battle.a.displayName,
        b: battle.b.displayName,
        factionA: factionFor(battle.a.provider).name,
        factionB: factionFor(battle.b.provider).name,
        category: categoryName,
      },
    });
    const problems = validateReplay(replay, battle.outcome);
    return problems.length ? { replay: null, problems } : { replay, problems: [] };
  } catch (error) {
    return { replay: null, problems: [error instanceof Error ? error.message : String(error)] };
  }
}

/** Re-derive a stored record's id; a mismatch means the record was edited. */
export function verifyBattleId(battle: BattleRecord) {
  const { id, status, ...body } = battle;
  void status;
  return hashOf(identityBody(body)).slice(0, 20) === id;
}
