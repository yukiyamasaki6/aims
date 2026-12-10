// 詳細の画面の経路からラウンドのIDを読む。経路の値は経路表(`@/routes`)が持つ。
import { ROUNDS_PATH } from "@/routes";

const ROUND_PATH = new RegExp(
  `^${ROUNDS_PATH}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
  "i",
);

// 経路からラウンドのIDを読む。UUIDでなければnull(枠のプレースホルダーを含む)。
// UUIDでないIDを問い合わせると、「見つからない」と区別できない誤りになるため、問い合わせる前に形を確かめる。
export function roundIdOfPath(pathname: string): string | null {
  return ROUND_PATH.exec(pathname)?.[1] ?? null;
}
