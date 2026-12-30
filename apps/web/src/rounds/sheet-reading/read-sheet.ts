// 写真の認識の後段。モデルの出力(矢の対数確率144×13、数の対数確率312×4×11)から、属性の推定、矢の読み、日付を求める。

import {
  distanceLikelihood,
  type Format,
  inferAttributes,
} from "./reader-attributes";
import {
  buildEvidence,
  competitionScores,
  type Strengths,
} from "./reader-evidence";
import { readArrows } from "./reader-net";
import weights from "./reader-weights.json";
import type { SheetRead } from "./sheet-round";

const strengths = weights.strengths as Strengths;
// 日付の欄(年、月、日)の数の枠。
const DATE_SLOTS = [304, 305, 306];

// モデルの出力から、写真の読みの結果を作る。
export function readSheet(
  arrowLogProbs: Float32Array,
  numberLogProbs: Float32Array,
): SheetRead {
  const scores = competitionScores(arrowLogProbs, numberLogProbs, strengths);
  const attributes = inferAttributes(
    arrowLogProbs,
    scores as Record<Format, number>,
    distanceLikelihood(numberLogProbs),
  );
  const evidence = buildEvidence(arrowLogProbs, numberLogProbs, strengths, {
    competition: attributes.format,
    allowed: attributes.allowed,
    prior: attributes.prior,
  });
  const date = DATE_SLOTS.map((slot) => evidence.numbers[slot]);
  return {
    arrows: readArrows(evidence),
    format: attributes.format,
    bow: attributes.bow,
    units: attributes.units.map((unit) => {
      const chosen = attributes.chosen(unit);
      return {
        index: unit.index,
        distance: chosen.distance,
        face: attributes.faces[chosen.face],
      };
    }),
    date: date.some((v) => v < 0) ? null : (date as [number, number, number]),
  };
}
