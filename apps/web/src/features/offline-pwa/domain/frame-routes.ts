// 画面の枠の経路を判定する関数。経路の持ち主は経路表(src/routes.ts)である。
import {
  FRAME_PATHS,
  ROUND_FRAME_PATH,
  ROUNDS_PATH,
  TEAM_FRAME_PATH,
  TEAMS_PATH,
} from "@/routes";

const ROUND_PATH = new RegExp(`^${ROUNDS_PATH}/[^/]+$`);
const TEAM_PATH = new RegExp(`^${TEAMS_PATH}/[^/]+$`);

// 経路に対応する枠の経路。枠のない経路はnull。
// 枠の経路そのものはその枠、ラウンドとチームの下の任意の1区切りは、IDを含む画面の枠(全てのIDで共有する)に対応する。
// 末尾スラッシュ付きや、IDを含む画面の下の経路は一致させない。
export function framePathOf(pathname: string): string | null {
  if (FRAME_PATHS.includes(pathname)) return pathname;
  if (ROUND_PATH.test(pathname)) return ROUND_FRAME_PATH;
  if (TEAM_PATH.test(pathname)) return TEAM_FRAME_PATH;
  return null;
}
