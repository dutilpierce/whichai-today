// WhichAI Arena domain types. Pure data shapes shared by the site, the scripts (run directly by Node's type
// stripping, so: relative imports with .ts extensions, no enums or namespaces) and the tests.

export type Mode = "championship" | "exhibition" | "tactical" | "sandbox";
export type Side = "a" | "b";
export type Outcome = Side | "draw" | "unresolved";
export type Modality = "text" | "image" | "video";

/** A model as the arena knows it. `id` is the site's model slug; the display name is the exact published name. */
export interface ModelIdentity {
  id: string;
  displayName: string;
  provider: string;
  factionId: string;
  modality: Modality;
}

/** One participant's published evidence on a category's primary board. */
export interface Evidence {
  categoryId: string;
  primarySignal: string;
  score: number | null;
  unit: string;
  direction: "higher" | "lower";
  context: string;
  sourceUrl: string;
  checked: string;
  /** Which published slot the model holds in this category. */
  slot: "champion" | "challenger" | "open";
}

export interface CategoryTitle {
  id: string;
  slug: string;
  name: string;
  emoji: string;
  modality: Modality;
  primarySignal: string;
  champion: ModelIdentity & { evidence: Evidence };
  challenger: ModelIdentity & { evidence: Evidence };
  openPick: ModelIdentity & { evidence: Evidence };
  /** The host's own label for the lead ("Close race", "2 of 3 sources agree", ...). */
  badge: string;
  closeRace: boolean;
  /** A challenger the host is confirming before any title change. */
  pending: { name: string; since: string } | null;
}

export type TitleEventType = "began" | "change" | "methodology";

export interface TitleEvent {
  categoryId: string;
  date: string;
  type: TitleEventType;
  holder: string;
  previous: string | null;
  evidence: string;
}

export interface ArenaSnapshot {
  /** SHA-256 over the canonical content (not over retrieval time). */
  id: string;
  schemaVersion: 1;
  /** The host's rankings date. */
  rankingsDate: string;
  titles: CategoryTitle[];
  history: TitleEvent[];
  issues: string[];
}

export type Freshness = "fresh" | "aging" | "stale";

export type AdjudicationStatus = "official" | "unavailable";

export interface Adjudication {
  status: AdjudicationStatus;
  mode: Mode;
  outcome: Outcome;
  /** Plain-language reason, built only from published facts. */
  reason: string;
  /** Title fight (champion vs published challenger) or a same-board ranking comparison. */
  kind: "title" | "ranking" | "none";
  closeRace: boolean;
}

export interface Fighter extends ModelIdentity {
  evidence: Evidence | null;
}

export interface BattleRecord {
  id: string;
  mode: Mode;
  categoryId: string | null;
  snapshotId: string | null;
  rankingsDate: string | null;
  a: Fighter;
  b: Fighter;
  outcome: Outcome;
  outcomeReason: string;
  kind: Adjudication["kind"];
  closeRace: boolean;
  seed: string;
  engineVersion: string;
  storyboardVersion: string;
  status: "published" | "superseded";
}

// ---------- replay events ----------
// Time is integer ticks at TICKS_PER_SECOND. Events are sorted by (tick, sequence). Health is a fictional visual
// meter, never a benchmark quantity.

export const TICKS_PER_SECOND = 60;

export type Move =
  | "strike"
  | "heavy"
  | "cast"
  | "special";

export type ReplayEvent =
  | { kind: "beat"; tick: number; sequence: number; beat: Beat; duration: number }
  | { kind: "enter"; tick: number; sequence: number; actor: Side; duration: number }
  | { kind: "pose"; tick: number; sequence: number; actor: Side; pose: Pose; duration: number }
  | { kind: "move"; tick: number; sequence: number; actor: Side; to: number; duration: number }
  | {
      kind: "attack";
      tick: number;
      sequence: number;
      actor: Side;
      target: Side;
      move: Move;
      /** Ticks from `tick` to the contact frame. */
      contactAt: number;
      duration: number;
      result: "hit" | "guarded" | "dodged" | "countered";
      damage: number;
    }
  | { kind: "defend"; tick: number; sequence: number; actor: Side; style: "guard" | "dodge" | "counter"; duration: number }
  | { kind: "damage"; tick: number; sequence: number; target: Side; amount: number; hp: number; heavy: boolean }
  | { kind: "react"; tick: number; sequence: number; actor: Side; react: "hit" | "stagger" | "block"; duration: number }
  | { kind: "caption"; tick: number; sequence: number; text: string; duration: number }
  | { kind: "result"; tick: number; sequence: number; outcome: Outcome; duration: number };

export type Beat = "establish" | "introductions" | "opening" | "escalation" | "decisive" | "result";

export type Pose = "ready" | "taunt" | "charge" | "yield" | "victory" | "draw";

export interface Replay {
  battleId: string;
  storyboard: string;
  engineVersion: string;
  storyboardVersion: string;
  durationTicks: number;
  events: ReplayEvent[];
  /** SHA-256 of the canonical event list. */
  hash: string;
}
