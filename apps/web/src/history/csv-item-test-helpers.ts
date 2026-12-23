// 出力の関数が返す項目(`RoundExportItem`)の検証データ。屋外の形(各距離6エンド×6射)を既定にする。
import { seedTargetFace } from "@/rounds/rules/target-face-test-helpers";
import type { RoundExportItem } from "./csv";

type RoundExportDistance = RoundExportItem["distances"][number];

type Shot = RoundExportDistance["shots"][number];

// 矢1本。点数は表記から決まる(Xは10、Mは0)。射手の既定は、名前を決めていない番号1。
export function exportShot(
  endNumber: number,
  shotNumber: number,
  scoreStr: string,
  shooter: Pick<Shot, "shooterNumber" | "shooterName"> = {
    shooterNumber: 1,
    shooterName: null,
  },
): Shot {
  const scoreInt =
    scoreStr === "X" ? 10 : scoreStr === "M" ? 0 : Number(scoreStr);
  return { endNumber, shotNumber, scoreStr, scoreInt, ...shooter };
}

// 1エンドに、1番のマスから順に記録した矢。
export function exportEnd(
  endNumber: number,
  scores: readonly string[],
): Shot[] {
  return scores.map((score, index) => exportShot(endNumber, index + 1, score));
}

// 距離。`number`は有効な距離の中の番号。既定は70mで、シードの屋外122cmの的の、素点入力の距離。
export function exportDistance(
  number: number,
  overrides: Partial<RoundExportDistance> = {},
): RoundExportDistance {
  return {
    number,
    isMarked: true,
    distance: 70,
    arrowsPerEnd: 6,
    totalEnds: 6,
    targetFaceId: seedTargetFace("A1").id,
    mode: "shots",
    total: null,
    shots: [],
    ...overrides,
  };
}

// インドアの距離。既定は18mの10エンド×3射で、シードのインドア60cmの的。
export function indoorExportDistance(
  number: number,
  overrides: Partial<RoundExportDistance> = {},
): RoundExportDistance {
  return exportDistance(number, {
    distance: 18,
    totalEnds: 10,
    arrowsPerEnd: 3,
    targetFaceId: seedTargetFace("A4").id,
    ...overrides,
  });
}

// フィールドの距離。既定は50mの12エンド×3射で、シードのフィールド80cmの的。
export function fieldExportDistance(
  number: number,
  overrides: Partial<RoundExportDistance> = {},
): RoundExportDistance {
  return exportDistance(number, {
    distance: 50,
    totalEnds: 12,
    arrowsPerEnd: 3,
    targetFaceId: seedTargetFace("A10").id,
    ...overrides,
  });
}

// 項目。既定は屋外・リカーブの練習の通常のラウンドで、天気と風は未設定、距離は無い。
export function exportItem(
  overrides: Partial<RoundExportItem> = {},
): RoundExportItem {
  return {
    name: "午前練習",
    roundDate: "2026-11-20",
    mode: "target",
    arrowCount: null,
    format: "outdoor",
    bowType: "recurve",
    category: "practice",
    weather: null,
    wind: null,
    distances: [],
    ...overrides,
  };
}
