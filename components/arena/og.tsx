// Share cards for arena pages (1200×630). Every card states its mode, the evidence board and the snapshot date.
import { ImageResponse } from "next/og";
import type { Faction } from "@/lib/arena/factions";

export const arenaOgSize = { width: 1200, height: 630 };

export function arenaOg({
  mode,
  heading,
  a,
  b,
  result,
  evidence,
}: {
  mode: string;
  heading: string;
  a: { name: string; faction: Faction; score: string; won: boolean };
  b: { name: string; faction: Faction; score: string; won: boolean };
  result: string;
  evidence: string;
}) {
  const side = (f: typeof a) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "28px 32px", borderRadius: 24, background: "#19212c", border: `3px solid ${f.won ? "#e2bf6e" : "#2a3442"}` }}>
      <div style={{ fontSize: 22, letterSpacing: 4, textTransform: "uppercase", color: f.faction.trim }}>{f.faction.name}</div>
      <div style={{ fontSize: 46, fontWeight: 700, color: "#f1ebdd", marginTop: 8 }}>{f.name}</div>
      <div style={{ display: "flex", alignItems: "center", marginTop: 14 }}>
        <div style={{ width: 22, height: 22, borderRadius: 11, background: f.faction.primary, border: `3px solid ${f.faction.glow}` }} />
        <div style={{ fontSize: 30, color: "#c9d1da", marginLeft: 12 }}>{f.score}</div>
        {f.won ? <div style={{ fontSize: 22, marginLeft: 16, padding: "4px 12px", borderRadius: 999, background: "#e2bf6e", color: "#1a1408" }}>Winner</div> : null}
      </div>
    </div>
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "linear-gradient(180deg, #0b111b 0%, #111720 60%, #1a2330 100%)", padding: 56, color: "#f1ebdd" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 24, color: "#b99a63", letterSpacing: 4, textTransform: "uppercase" }}>
          <div>{mode}</div>
          <div style={{ color: "#a5afba", letterSpacing: 1, textTransform: "none" }}>WhichAI.today Arena</div>
        </div>
        <div style={{ fontSize: 56, fontWeight: 700, marginTop: 18 }}>{heading}</div>
        <div style={{ display: "flex", gap: 24, marginTop: 30 }}>
          {side(a)}
          {side(b)}
        </div>
        <div style={{ fontSize: 30, marginTop: 30, color: "#f1ebdd" }}>{result}</div>
        <div style={{ fontSize: 22, marginTop: 10, color: "#a5afba" }}>{evidence}</div>
      </div>
    ),
    arenaOgSize,
  );
}
