import { battleOg } from "@/components/arena/ogFor";
import { arenaOgSize } from "@/components/arena/og";
import { battleById } from "@/lib/arena/host";

export const alt = "An Arena battle record on WhichAI.today";
export const size = arenaOgSize;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ battleId: string }> }) {
  const { battleId } = await params;
  const battle = battleById(battleId)!;
  return battleOg(battle, `${battle.a.displayName} vs ${battle.b.displayName}`);
}
