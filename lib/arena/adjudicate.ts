// Official outcomes. The result is an input to the replay, decided here from the host's published scores before
// any animation exists. No randomness, no model calls, no derived combat stats.
import type { Adjudication, CategoryTitle, Evidence, ModelIdentity } from "./types.ts";
import { BOARDS } from "./snapshot.ts";

type Slotted = ModelIdentity & { evidence: Evidence };

const UNAVAILABLE = (reason: string): Adjudication => ({
  status: "unavailable",
  mode: "exhibition",
  outcome: "unresolved",
  reason,
  kind: "none",
  closeRace: false,
});

function formatScore(evidence: Evidence) {
  return evidence.score === null ? "no score" : `${evidence.score}${evidence.unit.startsWith("%") ? "%" : ""}`;
}

export function slotsOf(title: CategoryTitle): Slotted[] {
  return [title.champion, title.challenger, title.openPick];
}

/** Adjudicate a bout between two of a category's published models, a (left) and b (right). */
export function adjudicate(title: CategoryTitle, aId: string, bId: string): Adjudication {
  if (title.modality !== "text") return UNAVAILABLE("Arena bouts are for text models only.");
  if (aId === bId) return UNAVAILABLE("A model cannot face itself.");
  const a = slotsOf(title).find((slot) => slot.id === aId);
  const b = slotsOf(title).find((slot) => slot.id === bId);
  if (!a || !b) return UNAVAILABLE(`We only have comparable ${title.name} evidence for the models WhichAI publishes in that category.`);
  const board = BOARDS[title.primarySignal];
  if (!board) return UNAVAILABLE(`We don't know how to read the ${title.primarySignal} board yet.`);
  const sa = a.evidence.score;
  const sb = b.evidence.score;
  if (sa === null || sb === null) return UNAVAILABLE(`One of these models has no published ${title.primarySignal} score.`);

  const better = (x: number, y: number) => (board.direction === "higher" ? x > y : x < y);
  const isTitle =
    (a.evidence.slot === "champion" && b.evidence.slot === "challenger") ||
    (a.evidence.slot === "challenger" && b.evidence.slot === "champion");
  const champion = a.evidence.slot === "champion" ? a : b.evidence.slot === "champion" ? b : null;

  if (isTitle && champion) {
    const challenger = champion === a ? b : a;
    if (better(challenger.evidence.score!, champion.evidence.score!)) {
      // The host's confirmed leader should always lead its own published runner-up. If the stored scores say
      // otherwise, the data is inconsistent and the arena makes no claim.
      return UNAVAILABLE("The published scores and the confirmed title disagree, so there is no official result until the rankings are rechecked.");
    }
    const close = title.closeRace;
    const verb = champion.evidence.score === challenger.evidence.score ? "keeps the title on a tied score" : "holds the title";
    return {
      status: "official",
      mode: "championship",
      outcome: champion === a ? "a" : "b",
      reason: `${champion.displayName} ${verb}: ${formatScore(champion.evidence)} to ${formatScore(challenger.evidence)} on ${title.primarySignal}${close ? ", a close race" : ""}.`,
      kind: "title",
      closeRace: close,
    };
  }

  // Any other pair of published slots: a same-board ranking bout. Higher score wins; an equal score is a draw.
  const closeRace = Math.abs(sa - sb) / Math.max(Math.abs(sa), Math.abs(sb)) <= 0.01;
  if (sa === sb) {
    return {
      status: "official",
      mode: "exhibition",
      outcome: "draw",
      reason: `${a.displayName} and ${b.displayName} have the same published ${title.primarySignal} score (${formatScore(a.evidence)}).`,
      kind: "ranking",
      closeRace: true,
    };
  }
  const winner = better(sa, sb) ? a : b;
  const loser = winner === a ? b : a;
  return {
    status: "official",
    mode: "exhibition",
    outcome: winner === a ? "a" : "b",
    reason: `${winner.displayName} ranks above ${loser.displayName} on ${title.primarySignal}: ${formatScore(winner.evidence)} to ${formatScore(loser.evidence)}${closeRace ? ", a close race" : ""}. This is a ranking bout, not a title fight.`,
    kind: "ranking",
    closeRace,
  };
}
