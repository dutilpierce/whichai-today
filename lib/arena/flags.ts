// Arena feature flags. Everything is on for local and preview builds and off in production unless the owner sets
// the variable to "true" in Vercel. Flags are read on the server at build time, so a disabled feature ships no page.
const env = (name: string) => process.env[name]?.trim().toLowerCase();

function flag(name: string, defaultOutsideProduction: boolean) {
  const value = env(name);
  if (value === "true") return true;
  if (value === "false") return false;
  return defaultOutsideProduction && process.env.VERCEL_ENV !== "production";
}

export const arenaEnabled = () => flag("ARENA_ENABLED", true);
export const arena3dEnabled = () => arenaEnabled() && flag("ARENA_3D_ENABLED", true);
export const leagueEnabled = () => arenaEnabled() && flag("ARENA_LEAGUE_ENABLED", true);
/** Live paid model calls. Never on by default, anywhere. */
export const leagueRunsEnabled = () => env("ARENA_LEAGUE_RUNS_ENABLED") === "true";
/** Sandbox and public-figure parody are not built in this release; kept as explicit off switches. */
export const sandboxEnabled = () => false;
export const parodyEnabled = () => false;
