// チームの画面の経路を判定・変換する関数。経路の持ち主は経路表(src/routes.ts)である。
import { NEW_TEAM_PATH, TEAM_FRAME_PATH, TEAMS_PATH } from "@/routes";

const TEAM_PATH = new RegExp(
  `^${TEAMS_PATH}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
  "i",
);

// 経路からチームのIDを読む。UUIDでなければnull。
export function teamIdOfPath(pathname: string): string | null {
  return TEAM_PATH.exec(pathname)?.[1] ?? null;
}

// 経路に対応する枠の経路。枠のない経路はnull。
// 末尾スラッシュ付きやチームの画面の下の経路は一致させず、従来どおりネットワークに任せる。
export function teamFramePathOf(pathname: string): string | null {
  if (pathname === TEAMS_PATH) return TEAMS_PATH;
  if (pathname === NEW_TEAM_PATH) return NEW_TEAM_PATH;
  if (new RegExp(`^${TEAMS_PATH}/[^/]+$`).test(pathname)) {
    return TEAM_FRAME_PATH;
  }
  return null;
}
