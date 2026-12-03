import { TeamScreen } from "@/features/teams/ui/team-screen";
import { TEAM_FRAME_ID } from "@/routes";

// /rounds/[id]と同じく、全てのIDで同じ静的な枠を配る。/teams/<ID>はnext.configのrewriteで/teams/_へ向け、実際のIDはクライアントがpathnameから得る。
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: TEAM_FRAME_ID }];
}

export default function TeamPage() {
  return <TeamScreen />;
}
