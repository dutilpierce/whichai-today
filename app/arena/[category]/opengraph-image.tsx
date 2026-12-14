import { battleOg } from "@/components/arena/ogFor";
import { arenaOgSize } from "@/components/arena/og";
import { currentTitleFight, title } from "@/lib/arena/host";

export const alt = "An Arena title fight on WhichAI.today";
export const size = arenaOgSize;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  const t = title(category)!;
  return battleOg(currentTitleFight(t)!, `${t.name} title fight`);
}
