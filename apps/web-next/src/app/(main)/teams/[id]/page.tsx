import { TEAM_FRAME_ID } from "@/routes";
import { PlaceholderScreen } from "../../../placeholder-screen";

// /rounds/[id]と同じく、全てのIDで同じ静的な枠を配る。/teams/<ID>はnext.configの書き換えで/teams/_へ向け、実際のIDはクライアントがpathnameから得る。
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: TEAM_FRAME_ID }];
}

export default function TeamPage() {
  return <PlaceholderScreen />;
}
