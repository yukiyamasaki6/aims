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
// 変更の形は、配布済みの端末の保存(版10の`ops`)に残る形なので、型の名前と項目を変えない。

// 保存で変えた項目だけの差分。値の無い(undefined)項目は変えない。
export type RoundChanges = Partial<{
  name: string;
  roundDate: string;
  format: string;
  bowType: string;
  status: RoundStatus;
}>;

// 構成は的・エンド数・射数/エンドの1組で、どれかが変われば3項目全てを持つ。
type DistanceConfigChange = {
  totalEnds: number;
  arrowsPerEnd: number;
  targetFaceId: string;
};

export type DistanceChanges = Partial<{
  distance: number | null;
  isMarked: boolean;
  config: DistanceConfigChange;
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
      // 端末が作成者を射手の番号1を持つ所有者にするための、操作した利用者。サーバーへは送らない(作成者は認証で決まる)。
      creatorUserId: string | null;
      distances: {
        eventId: string;
        id: string;
        positionKey: string;
        distance: number | null;
        isMarked: boolean;
        totalEnds: number;
        arrowsPerEnd: number;
        targetFaceId: string;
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

// ラウンドを始める内容。選んだプリセット(無ければnull)と、実施日(YYYY-MM-DD)。実施日の求め方は開始の画面が持つ。
export type NewRoundInput = {
  preset: Preset | null;
  roundDate: string;
};

// 作成の操作。名前は空で、プリセットが無ければ屋外・リカーブの距離無し。距離はプリセットの位置の順。
// IDは`newId`で、操作、ラウンド、距離ごとに(操作、距離)の順に振る。IDはどれも新しい値で、振る順は意味を持たない。
export function roundCreatedOperation(
  input: NewRoundInput,
  newId: () => string,
  creatorUserId: string | null,
): RoundCreated {
  const { preset, roundDate } = input;
  return {
    type: "round.created",
    eventId: newId(),
    roundId: newId(),
    name: "",
    roundDate,
    format: preset?.format ?? "outdoor",
    bowType: preset?.bow_type ?? "recurve",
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
    })),
  };
}

// 設定のダイアログで保存した値と表示中の値の差分。差分が無ければnull。
// 名前はダイアログで変えないため比べない(名前の編集と並んで開いたダイアログが、古い名前で上書きしないため)。
export function roundChangesOf(
  saved: RoundConfig,
  config: RoundConfig,
): RoundChanges | null {
  const changes: RoundChanges = {};
  if (config.roundDate !== saved.roundDate) {
    changes.roundDate = config.roundDate;
  }
  if (config.format !== saved.format) changes.format = config.format;
  if (config.bowType !== saved.bowType) changes.bowType = config.bowType;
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
// 並び順で最後の距離の内容を引き継ぎ、距離が1件も無い場合は既定の内容にする。最後の距離の距離(m)が未設定の場合は、距離(m)だけ既定の値にする。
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

// 保存した値と編集後の値の差分。差分が無ければnull。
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

// 設定の保存で、その距離のマスの構成または得点判定が変わるか。変わる距離のマスへの書き込みは、戻す・進むの対象から外す。
// 距離(m)とMarked/Unmarkedはマスの構成にも得点判定にも影響しないため、変わらない扱いとする。
// 変更前の距離が無いときは、変わったとは見なさない。
export function changesDistanceStructure(
  distances: Distance[],
  updated: Distance,
): boolean {
  const previous = distances.find((d) => d.id === updated.id);
  return previous !== undefined && configChanged(previous, updated);
}

// マス1つの矢の値。点数と射手の番号を持つ。
export type ShotValue = {
  scoreStr: string;
  scoreInt: number;
  shooterNumber: number;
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
    };
  }
  return { type: "shot.cleared", eventId, distanceId, endNumber, shotNumber };
}
