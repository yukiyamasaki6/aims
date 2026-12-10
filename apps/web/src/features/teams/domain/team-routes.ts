// チームの画面の経路を判定・変換する関数。経路の持ち主は経路表(src/routes.ts)である。
import { TEAMS_PATH } from "@/routes";

// チームの画面の経路(`/teams/<ID>`)からチームのIDを読む。形は確かめない(IDでない値は、問い合わせが失敗する)。
export function teamIdOfPath(pathname: string): string {
  return pathname.slice(TEAMS_PATH.length + 1);
}
