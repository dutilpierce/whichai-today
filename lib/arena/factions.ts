// Cosmetic factions. Provider → faction → fighter. These are original creative inventions for an entertainment
// feature: not provider affiliations, endorsements, or claims about any company's character. Every faction gets
// the same craft and the same mechanics; a stronger model never gets better-looking art.

export type Weapon = "glaive" | "staff" | "starblade" | "crescent" | "hammer" | "halberd" | "blade";
export type Helm = "crest" | "hood" | "halo" | "horned" | "visor" | "crown" | "plain";

export interface Faction {
  id: string;
  name: string;
  motto: string;
  /** Hex colors. */
  primary: string;
  secondary: string;
  trim: string;
  glow: string;
  weapon: Weapon;
  helm: Helm;
  cape: boolean;
  /** Shoulder plate scale; silhouettes differ by more than color. */
  bulk: number;
  /** Short description for the roster and alt text. */
  look: string;
}

export const FACTIONS: Record<string, Faction> = {
  order: {
    id: "order",
    name: "The Order",
    motto: "Every rule written down.",
    primary: "#b8743a",
    secondary: "#3b2a22",
    trim: "#e2b46a",
    glow: "#ffb35c",
    weapon: "staff",
    helm: "hood",
    cape: true,
    bulk: 0.95,
    look: "Copper-and-amber archivist mage in layered robes and bronze plate, carrying a glyph staff.",
  },
  ascendants: {
    id: "ascendants",
    name: "The Ascendants",
    motto: "Higher, then higher again.",
    primary: "#e9e4d6",
    secondary: "#1f5f4f",
    trim: "#c9b37a",
    glow: "#4dffb4",
    weapon: "glaive",
    helm: "crest",
    cape: true,
    bulk: 1.05,
    look: "Ivory-and-emerald sentinel in polished ceramic plate with a split cape and a prism glaive.",
  },
  celestials: {
    id: "celestials",
    name: "The Celestials",
    motto: "Read the sky, then move.",
    primary: "#2c4fa8",
    secondary: "#1b1f4a",
    trim: "#d8c27a",
    glow: "#7fb2ff",
    weapon: "starblade",
    helm: "halo",
    cape: true,
    bulk: 1.0,
    look: "Cobalt astral knight in indigo plate with orbiting crystals and a star-forged blade.",
  },
  moon: {
    id: "moon",
    name: "The Moon Court",
    motto: "Quiet steps, bright edges.",
    primary: "#d9d3e8",
    secondary: "#4b3a78",
    trim: "#b9a6e8",
    glow: "#c8a8ff",
    weapon: "crescent",
    helm: "crown",
    cape: false,
    bulk: 0.85,
    look: "Pearl-and-violet lunar duelist with a crescent silhouette and a moon-blade.",
  },
  legion: {
    id: "legion",
    name: "The Legion",
    motto: "Many parts, one stride.",
    primary: "#9aa4b2",
    secondary: "#24418a",
    trim: "#5b7fd6",
    glow: "#7fe3ff",
    weapon: "hammer",
    helm: "visor",
    cape: false,
    bulk: 1.2,
    look: "Steel construct commander in segmented armor over royal-blue cloth, with a heavy builder's hammer.",
  },
  wardens: {
    id: "wardens",
    name: "The Wardens",
    motto: "Hold the gate. Find the way.",
    primary: "#c76b2a",
    secondary: "#1f4f55",
    trim: "#e0c48a",
    glow: "#ff8a3c",
    weapon: "halberd",
    helm: "horned",
    cape: true,
    bulk: 1.1,
    look: "Ember-and-teal gate warden in riveted plate with a long halberd and lantern sigils.",
  },
  renegades: {
    id: "renegades",
    name: "The Renegades",
    motto: "Loud, fast, and early.",
    primary: "#3a3a40",
    secondary: "#8e1f22",
    trim: "#d36a4a",
    glow: "#ff3b3b",
    weapon: "hammer",
    helm: "horned",
    cape: false,
    bulk: 1.2,
    look: "Charcoal-and-crimson storm brawler with heavy gauntlets and a meteor hammer.",
  },
  shadows: {
    id: "shadows",
    name: "The Shadows",
    motto: "Gone before the echo.",
    primary: "#1e2a44",
    secondary: "#9aa7b8",
    trim: "#c9d3df",
    glow: "#6fd6ff",
    weapon: "blade",
    helm: "hood",
    cape: true,
    bulk: 0.85,
    look: "Ink-blue and silver blade dancer with a flowing scarf and twin water-blades.",
  },
  independent: {
    id: "independent",
    name: "Independent House",
    motto: "No banner but its own.",
    primary: "#6b6f78",
    secondary: "#2a2e36",
    trim: "#b99a63",
    glow: "#f1ebdd",
    weapon: "blade",
    helm: "plain",
    cape: true,
    bulk: 1.0,
    look: "Neutral knight in pewter plate with a bronze crest, used for any house without its own banner.",
  },
};

const BY_PROVIDER: Record<string, string> = {
  anthropic: "order",
  openai: "ascendants",
  google: "celestials",
  "moonshot ai": "moon",
  moonshot: "moon",
  meta: "legion",
  alibaba: "wardens",
  xai: "renegades",
  "spacex super intelligence": "renegades",
  deepseek: "shadows",
};

export function factionFor(provider: string): Faction {
  return FACTIONS[BY_PROVIDER[provider.trim().toLowerCase()] ?? "independent"];
}
