// チームの画面の経路を判定・変換する関数。経路の持ち主は経路表(src/routes.ts)である。
import { TEAMS_PATH } from "@/routes";

const TEAM_PATH = new RegExp(
  `^${TEAMS_PATH}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
  "i",
);

// 経路からチームのIDを読む。UUIDでなければnull。
export function teamIdOfPath(pathname: string): string | null {
  return TEAM_PATH.exec(pathname)?.[1] ?? null;
}
