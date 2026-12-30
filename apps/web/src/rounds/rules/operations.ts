import type {
  CategoryOption,
  DistanceMode,
  RoundMode,
  WeatherOption,
  WindOption,
} from "./limits";
import { type Preset, presetDistancesInOrder } from "./preset";
import {
  compareDistancePosition,
  type Distance,
  nextPositionKey,
  type RoundConfig,
  type RoundStatus,
  type Shot,
} from "./round";
import { type ShotCell, shotAt } from "./shot-cell";

// 変更の語彙と、変更を作る判断。
// 変更の形を変えるときは、保存の形の版の規則の表(`ledger/browser-record-storage.ts`の`RECORD_SHAPE_HISTORY`)に段を足し、保存した変更(`ops`)の扱いを決める。

// 保存で変えた項目だけの差分。値の無い(undefined)項目は変えない。天気と風のnullは、未設定へ戻す変更である。
export type RoundChanges = Partial<{
  name: string;
  roundDate: string;
  format: string;
  bowType: string;
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  status: RoundStatus;
  // 近射の射数。増減した後の値を送る(後に届いた値が残る)。
  arrowCount: number;
}>;

// 構成は的・エンド数・射数/エンドの1組で、どれかが変われば3項目全てを持つ。
type DistanceConfigChange = {
  totalEnds: number;
  arrowsPerEnd: number;
  targetFaceId: string;
};

// 入力方式と小計は、同じ操作で送ると互いの条件を満たさず、どちらも効かないため、別の操作で送る。
export type DistanceChanges = Partial<{
  distance: number | null;
  isMarked: boolean;
  config: DistanceConfigChange;
  mode: DistanceMode;
  total: number;
}>;

export type SyncOperation =
  | {
      type: "round.created";
      eventId: string;
      roundId: string;
      name: string;
      roundDate: string;
      format: string;
      bowType: string;
      mode: RoundMode;
      // 端末が作成者を射手の番号1を持つ所有者にするための、操作した利用者。サーバーへは送らない(作成者は認証で決まる)。
      creatorUserId: string;
      distances: {
        eventId: string;
        id: string;
        positionKey: string;
        distance: number | null;
        isMarked: boolean;
        totalEnds: number;
        arrowsPerEnd: number;
        targetFaceId: string;
        mode: DistanceMode;
      }[];
    }
  | {
      type: "round.updated";
      eventId: string;
      roundId: string;
      changes: RoundChanges;
    }
  | { type: "round.disabled"; eventId: string; roundId: string }
  | {
      type: "distance.created";
      eventId: string;
      id: string;
      roundId: string;
      positionKey: string;
      distance: number | null;
      totalEnds: number;
      arrowsPerEnd: number;
      targetFaceId: string;
      isMarked: boolean;
      mode: DistanceMode;
    }
  | {
      type: "distance.updated";
      eventId: string;
      distanceId: string;
      changes: DistanceChanges;
    }
  | { type: "distance.disabled"; eventId: string; distanceId: string }
  | {
      type: "shot.recorded";
      eventId: string;
      // 矢はマスで指す。
      distanceId: string;
      endNumber: number;
      shotNumber: number;
      scoreStr: string;
      scoreInt: number;
      shooterNumber: number;
      // 着弾位置(cm)。無いときは両方null。記録は着弾位置の無いことも書く。
      x: number | null;
      y: number | null;
    }
  | {
      type: "shot.cleared";
      eventId: string;
      distanceId: string;
      endNumber: number;
      shotNumber: number;
    };

export type RoundCreated = Extract<SyncOperation, { type: "round.created" }>;

// 10点的(アウトドア・122cm)。距離が1件も無い状態で追加する距離の的として使う。
const DEFAULT_TARGET_FACE_ID = "a1000000-0000-0000-0000-000000000001";

// ラウンドを始める内容。実施日(YYYY-MM-DD)と、通常のラウンドなら選んだプリセット(無ければnull)。近射はプリセットを持たない。種類を省くと通常のラウンドである。実施日の求め方は開始の画面が持つ。
export type NewRoundInput = { roundDate: string } & (
  | { mode?: "target"; preset: Preset | null }
  | { mode: "blank_bale" }
);

// 作成の操作。名前は空で、プリセットが無ければ屋外・リカーブの距離無し(近射も同じ)。距離はプリセットの位置の順で、入力方式は素点入力(プリセットは入力方式を持たない)。
// IDは`newId`で、操作、ラウンド、距離ごとに(操作、距離)の順に振る。IDはどれも新しい値で、振る順は意味を持たない。
export function roundCreatedOperation(
  input: NewRoundInput,
  newId: () => string,
  creatorUserId: string,
): RoundCreated {
  const preset = input.mode === "blank_bale" ? null : input.preset;
  return {
    type: "round.created",
    eventId: newId(),
    roundId: newId(),
    name: "",
    roundDate: input.roundDate,
    format: preset?.format ?? "outdoor",
    bowType: preset?.bow_type ?? "recurve",
    mode: input.mode ?? "target",
    creatorUserId,
    distances: (preset ? presetDistancesInOrder(preset) : []).map((d) => ({
      eventId: newId(),
      id: newId(),
      positionKey: d.position_key,
      distance: d.distance,
      isMarked: d.is_marked,
      totalEnds: d.total_ends,
      arrowsPerEnd: d.arrows_per_end,
      targetFaceId: d.target_face_id,
      mode: "shots" as const,
    })),
  };
}

// 写真から読んだラウンド。距離ごとに、構成(総エンド数と射数/エンド)と、読めた矢(マスと点数の文字列)を持つ。距離(m)と的は決めない。
export type SheetRoundInput = {
  roundDate: string;
  // 種別と弓種。読めなければ省き、屋外・リカーブにする。
  format?: string;
  bowType?: string;
  distances: {
    // 距離(m)と的のID。読めなければ省き、距離は未設定、的は既定にする。
    distance?: number | null;
    targetFaceId?: string;
    totalEnds: number;
    arrowsPerEnd: number;
    arrows: { endNumber: number; shotNumber: number; scoreStr: string }[];
  }[];
};

// 点数の文字列の整数値。Xは10、Mは0。
function scoreIntOf(scoreStr: string): number {
  if (scoreStr === "X") return 10;
  if (scoreStr === "M") return 0;
  return Number(scoreStr);
}

// 写真から読んだラウンドを端末へ足す操作の列。先頭が作成(距離を素点入力で、位置キーの順に持つ。距離(m)は未設定、的は既定)、続いて矢の記録(射手は1、着弾位置なし)。
// 種別と弓種は、読めたものを使い、無ければ通常の開始と同じ屋外・リカーブにする。名前なし。
export function sheetRoundOperations(
  input: SheetRoundInput,
  newId: () => string,
  creatorUserId: string,
): SyncOperation[] {
  const eventId = newId();
  const roundId = newId();
  let positionKey = "a";
  const distances = input.distances.map((d, i) => {
    if (i > 0) positionKey = nextPositionKey(positionKey);
    return {
      eventId: newId(),
      id: newId(),
      positionKey,
      distance: d.distance ?? null,
      isMarked: d.distance != null,
      totalEnds: d.totalEnds,
      arrowsPerEnd: d.arrowsPerEnd,
      targetFaceId: d.targetFaceId ?? DEFAULT_TARGET_FACE_ID,
      mode: "shots" as const,
    };
  });
  const created: RoundCreated = {
    type: "round.created",
    eventId,
    roundId,
    name: "",
    roundDate: input.roundDate,
    format: input.format ?? "outdoor",
    bowType: input.bowType ?? "recurve",
    mode: "target",
    creatorUserId,
    distances,
  };
  const shots = input.distances.flatMap((d, i) =>
    d.arrows.map((arrow) =>
      shotOperation(
        {
          distanceId: distances[i].id,
          endNumber: arrow.endNumber,
          shotNumber: arrow.shotNumber,
        },
        {
          scoreStr: arrow.scoreStr,
          scoreInt: scoreIntOf(arrow.scoreStr),
          shooterNumber: 1,
          x: null,
          y: null,
        },
        newId(),
      ),
    ),
  );
  return [created, ...shots];
}

// 設定のダイアログで保存した値と表示中の値の差分。差分が無ければnull。
export function roundChangesOf(
  saved: RoundConfig,
  config: RoundConfig,
): RoundChanges | null {
  const changes: RoundChanges = {};
  if (config.name !== saved.name) changes.name = config.name;
  if (config.roundDate !== saved.roundDate) {
    changes.roundDate = config.roundDate;
  }
  if (config.format !== saved.format) changes.format = config.format;
  if (config.bowType !== saved.bowType) changes.bowType = config.bowType;
  if (config.category !== saved.category) changes.category = config.category;
  if (config.weather !== saved.weather) changes.weather = config.weather;
  if (config.wind !== saved.wind) changes.wind = config.wind;
  return Object.keys(changes).length === 0 ? null : changes;
}

export function roundUpdatedOperation(
  roundId: string,
  changes: RoundChanges,
  eventId: string,
): Extract<SyncOperation, { type: "round.updated" }> {
  return { type: "round.updated", eventId, roundId, changes };
}

// ラウンドの状態を変える操作。
export function statusOperation(
  roundId: string,
  status: RoundStatus,
  eventId: string,
): Extract<SyncOperation, { type: "round.updated" }> {
  return roundUpdatedOperation(roundId, { status }, eventId);
}

// ラウンドの削除の操作。
export function roundDisabledOperation(
  roundId: string,
  eventId: string,
): Extract<SyncOperation, { type: "round.disabled" }> {
  return { type: "round.disabled", eventId, roundId };
}

// 追加する距離と、その作成の操作。
// 並び順で最後の距離の内容(入力方式を含む)を引き継ぎ、距離が1件も無い場合は既定の内容にする。最後の距離の距離(m)が未設定の場合は、距離(m)だけ既定の値にする。小計は引き継がない。
export function distanceToAdd(
  distances: Distance[],
  ids: { id: string; eventId: string; roundId: string },
): {
  distance: Distance;
  operation: Extract<SyncOperation, { type: "distance.created" }>;
} {
  const last = [...distances].sort(compareDistancePosition).at(-1);
  const distance: Distance = {
    id: ids.id,
    position_key: last ? nextPositionKey(last.position_key) : "a",
    distance: last?.distance ?? 70,
    total_ends: last?.total_ends ?? 6,
    arrows_per_end: last?.arrows_per_end ?? 6,
    target_face_id: last?.target_face_id ?? DEFAULT_TARGET_FACE_ID,
    is_marked: last?.is_marked ?? true,
    mode: last?.mode ?? "shots",
    total: null,
  };
  return {
    distance,
    operation: {
      type: "distance.created",
      eventId: ids.eventId,
      id: distance.id,
      roundId: ids.roundId,
      positionKey: distance.position_key,
      distance: distance.distance,
      totalEnds: distance.total_ends,
      arrowsPerEnd: distance.arrows_per_end,
      targetFaceId: distance.target_face_id,
      isMarked: distance.is_marked,
      mode: distance.mode,
    },
  };
}

function configChanged(saved: Distance, config: Distance): boolean {
  return (
    config.total_ends !== saved.total_ends ||
    config.arrows_per_end !== saved.arrows_per_end ||
    config.target_face_id !== saved.target_face_id
  );
}

// 距離の編集のダイアログで保存した値と編集後の値の差分。差分が無ければnull。ダイアログは入力方式と小計を扱わないので、差分に含めない(入力方式の切り替えと小計の入力は、それぞれの項目だけを持つ操作で送る)。
// 構成は的・エンド数・射数/エンドの1組で、どれかが変われば3項目全てを持つ。
export function distanceChangesOf(
  saved: Distance,
  config: Distance,
): DistanceChanges | null {
  const changes: DistanceChanges = {};
  if (config.distance !== saved.distance) changes.distance = config.distance;
  if (config.is_marked !== saved.is_marked) changes.isMarked = config.is_marked;
  if (configChanged(saved, config)) {
    changes.config = {
      totalEnds: config.total_ends,
      arrowsPerEnd: config.arrows_per_end,
      targetFaceId: config.target_face_id,
    };
  }
  return Object.keys(changes).length === 0 ? null : changes;
}

export function distanceUpdatedOperation(
  distanceId: string,
  changes: DistanceChanges,
  eventId: string,
): Extract<SyncOperation, { type: "distance.updated" }> {
  return { type: "distance.updated", eventId, distanceId, changes };
}

export function distanceDisabledOperation(
  distanceId: string,
  eventId: string,
): Extract<SyncOperation, { type: "distance.disabled" }> {
  return { type: "distance.disabled", eventId, distanceId };
}

// マス1つの矢の値。点数、射手の番号、着弾位置(無ければ両方null)を持つ。
export type ShotValue = {
  scoreStr: string;
  scoreInt: number;
  shooterNumber: number;
  x: number | null;
  y: number | null;
};

// マスにある矢の値。矢が無ければnull。
export function shotValueAt(
  shots: readonly Shot[],
  cell: ShotCell,
): ShotValue | null {
  const shot = shotAt(shots, cell);
  return shot
    ? {
        scoreStr: shot.score_str,
        scoreInt: shot.score_int,
        shooterNumber: shot.shooter_number,
        x: shot.x,
        y: shot.y,
      }
    : null;
}

// マスを値`value`にする操作。値があれば射手を指定した記録、null(矢が無い)ならクリアである。
// 戻す・進むも、元の内容でそのマスを書く1つの操作になる。
export function shotOperation(
  cell: ShotCell,
  value: ShotValue | null,
  eventId: string,
): Extract<SyncOperation, { type: "shot.recorded" | "shot.cleared" }> {
  const { distanceId, endNumber, shotNumber } = cell;
  if (value) {
    return {
      type: "shot.recorded",
      eventId,
      distanceId,
      endNumber,
      shotNumber,
      scoreStr: value.scoreStr,
      scoreInt: value.scoreInt,
      shooterNumber: value.shooterNumber,
      x: value.x,
      y: value.y,
    };
  }
  return { type: "shot.cleared", eventId, distanceId, endNumber, shotNumber };
}
