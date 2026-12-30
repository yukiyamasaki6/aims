import type { SheetRoundInput } from "../rules";

// モデルの出力のクラスの順。X、10〜1、M、矢なし(13クラス)。
export const SCORE_LABELS = [
  "X",
  "10",
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
  "2",
  "1",
  "M",
] as const;
// 何も書いていない枠のクラス。
export const BLANK_CLASS = SCORE_LABELS.length;

const BLOCKS = 2;
const ENDS = 12;
const SHOTS = 6;
// 射数/エンドが3の用紙は、1〜3射目だけを使う。
const SHORT_SHOTS = 3;

// 矢の枠ごとの最大確率のクラス(2区画×12エンド×6射=144。区画、エンド、射の順)から、写真のラウンドの距離を作る。
// 矢のある区画ごとに1つの距離を作り、総エンド数は矢のある最後のエンド、射数/エンドは4射目以降に矢があれば6、なければ3とする。矢が1本も読めなければnull。
export function distancesOf(
  classes: ArrayLike<number>,
): SheetRoundInput["distances"] | null {
  const distances: SheetRoundInput["distances"] = [];
  for (let block = 0; block < BLOCKS; block++) {
    const arrows: SheetRoundInput["distances"][number]["arrows"] = [];
    for (let end = 1; end <= ENDS; end++) {
      for (let shot = 1; shot <= SHOTS; shot++) {
        const label =
          SCORE_LABELS[classes[(block * ENDS + end - 1) * SHOTS + shot - 1]];
        if (label)
          arrows.push({ endNumber: end, shotNumber: shot, scoreStr: label });
      }
    }
    if (arrows.length === 0) continue;
    distances.push({
      totalEnds: Math.max(...arrows.map((a) => a.endNumber)),
      arrowsPerEnd: arrows.some((a) => a.shotNumber > SHORT_SHOTS)
        ? SHOTS
        : SHORT_SHOTS,
      arrows,
    });
  }
  return distances.length === 0 ? null : distances;
}
