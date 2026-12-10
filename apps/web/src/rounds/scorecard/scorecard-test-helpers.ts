// 詳細の画面のテストの、距離と矢の組立て。
import type { Distance, Shot } from "../rules";
import { seedTargetFaces } from "../rules/target-face-test-helpers";

const FACE_ID = seedTargetFaces()[0].id;

// 距離。省いた項目は、6射×6エンドの70mで、的は公式の的の最初のもの。
export function distanceOf(
  id: string,
  overrides: Partial<Distance> = {},
): Distance {
  return {
    id,
    position_key: "a",
    distance: 70,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: FACE_ID,
    is_marked: true,
    ...overrides,
  };
}

// 矢。点数は数字の文字か`X`(10点)か`M`(0点)。
export function shotOf(
  distanceId: string,
  endNumber: number,
  shotNumber: number,
  scoreStr = "9",
  shooterNumber = 1,
): Shot {
  const scoreInt =
    scoreStr === "X" ? 10 : scoreStr === "M" ? 0 : Number(scoreStr);
  return {
    distance_id: distanceId,
    end_number: endNumber,
    shot_number: shotNumber,
    score_str: scoreStr,
    score_int: scoreInt,
    shooter_number: shooterNumber,
  };
}

// 距離の全てのマスを埋めた矢。
export function fullShots(distance: Distance): Shot[] {
  const shots: Shot[] = [];
  for (let end = 1; end <= distance.total_ends; end++) {
    for (let n = 1; n <= distance.arrows_per_end; n++) {
      shots.push(shotOf(distance.id, end, n));
    }
  }
  return shots;
}
