import { ROUND_FRAME_ID } from "@/routes";
import { PlaceholderScreen } from "../../../placeholder-screen";

// /rounds/[id]を静的な枠にするため、プレースホルダーだけをプリレンダーする。実際のIDはクライアントがpathnameから得る。
// /rounds/<ID>はnext.configの書き換え(経路の表から導く)で/rounds/_の枠へ向けるため、未知のIDは動的ルートに届かない。
// dynamicParams=falseで、書き換えが壊れてIDごとのHTMLが生成され続けるのを防ぐ。
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: ROUND_FRAME_ID }];
}

export default function RoundPage() {
  return <PlaceholderScreen />;
}
