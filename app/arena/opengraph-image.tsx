import { battleOg } from "@/components/arena/ogFor";
import { arenaOgSize } from "@/components/arena/og";
import { currentTitleFight, title } from "@/lib/arena/host";

export const alt = "The Arena: today's General & Everyday title fight on WhichAI.today";
export const size = arenaOgSize;
export const contentType = "image/png";

export default function Image() {
  const t = title("general")!;
  return battleOg(currentTitleFight(t)!, `${t.name} title fight`);
}
