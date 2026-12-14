import { notFound } from "next/navigation";
import { arenaEnabled } from "@/lib/arena/flags";

// The whole arena is behind ARENA_ENABLED: on for local and preview builds, off in production until the owner turns it on.
export default function ArenaLayout({ children }: { children: React.ReactNode }) {
  if (!arenaEnabled()) notFound();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-8 sm:py-10">
      {children}
      <p className="mt-12 border-t border-zinc-800 pt-6 text-xs leading-5 text-zinc-500">
        An independent WhichAI.today experience. Fictional characters and cinematic fights are for entertainment. Model names identify the AI
        systems being discussed; no affiliation or endorsement implied. Factions are original inventions, not company emblems.
      </p>
    </div>
  );
}
