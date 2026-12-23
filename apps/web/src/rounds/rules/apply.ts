import type { DistanceChanges, SyncOperation } from "./operations";
import type { Distance, RoundConfig, Shot } from "./round";
import {
  distanceTotalLimit,
  type ScoringTargetFace,
  shotFitsDistance,
  shotsFitDistance,
} from "./scoring";
import { shotAt } from "./shot-cell";
import { type DistanceRow, type RoundTables, selectRoundState } from "./state";

// 変更の列から状態を求める規則。サーバーの各手続きと同じ判定の順で、表へ反映する。

type Op<T extends SyncOperation["type"]> = Extract<SyncOperation, { type: T }>;

// 操作と、サーバーが確定した効いた項目。
// confirmedFieldsは、未確定ならundefined。確定済みなら、項目に分ける更新(update_round・update_distance)はサーバーが効かせた項目(手続きのキー名)、矢の記録は点数、射手の番号、着弾位置、それ以外の操作はnull。
export type AppliedOperation = {
  operation: SyncOperation;
  confirmedFields: string[] | null | undefined;
};

type Confirmed = AppliedOperation["confirmedFields"];

// 確定済みの操作で効く項目。差分に含まれるキーのうち、サーバーが効かせたものだけ。
// 未確定(undefined)は呼び出し側が規則で判定する。
function appliedFields(
  confirmedFields: Confirmed,
  keys: string[],
): Set<string> {
  return new Set(keys.filter((key) => confirmedFields?.includes(key)));
}

function replaceDistance(tables: RoundTables, next: DistanceRow): RoundTables {
  return {
    ...tables,
    distances: tables.distances.map((d) => (d.id === next.id ? next : d)),
  };
}

// update_roundの項目(手続きのキー名)。
const ROUND_FIELDS = [
  "name",
  "date",
  "format",
  "bow_type",
  "category",
  "weather",
  "wind",
  "status",
  "arrow_count",
];
// update_distanceの項目(手続きのキー名)。
const DISTANCE_FIELDS = ["is_marked", "distance", "config", "mode", "total"];

// update_round。効く項目は、確定済みはサーバーが返した項目、未確定は差分に含まれる全項目(状態と射数を含め常に効く。近射でないラウンドの射数が効かないことは再現しない)。書き込みは共通。
function updateRound(
  tables: RoundTables,
  operation: Op<"round.updated">,
  confirmedFields: Confirmed,
): RoundTables {
  const { changes } = operation;
  // 差分に無い項目は、下の`changes.x !== undefined`が反映しない。
  const fields =
    confirmedFields === undefined
      ? new Set(ROUND_FIELDS)
      : appliedFields(confirmedFields, ROUND_FIELDS);
  const next: RoundConfig = { ...tables.round.config };
  if (fields.has("name") && changes.name !== undefined) {
    next.name = changes.name;
  }
  if (fields.has("date") && changes.roundDate !== undefined) {
    next.roundDate = changes.roundDate;
  }
  if (fields.has("format") && changes.format !== undefined) {
    next.format = changes.format;
  }
  if (fields.has("bow_type") && changes.bowType !== undefined) {
    next.bowType = changes.bowType;
  }
  if (fields.has("category") && changes.category !== undefined) {
    next.category = changes.category;
  }
  // 天気と風のnullは未設定へ戻す変更で、undefined(変えない)と区別する。
  if (fields.has("weather") && changes.weather !== undefined) {
    next.weather = changes.weather;
  }
  if (fields.has("wind") && changes.wind !== undefined) {
    next.wind = changes.wind;
  }
  const status =
    fields.has("status") && changes.status !== undefined
      ? changes.status
      : tables.round.status;
  const arrowCount =
    fields.has("arrow_count") && changes.arrowCount !== undefined
      ? changes.arrowCount
      : tables.round.arrowCount;
  return {
    ...tables,
    round: { ...tables.round, config: next, status, arrowCount },
  };
}

// disable_round。
function disableRound(tables: RoundTables): RoundTables {
  return { ...tables, round: { ...tables.round, disabled: true } };
}

// create_distance。同じIDの行(削除済みを含む)があれば効かない。同じ位置は許す。近射のラウンドへの追加が効かないことは再現しない。
function createDistance(
  tables: RoundTables,
  operation: Op<"distance.created">,
): RoundTables {
  if (tables.distances.some((d) => d.id === operation.id)) {
    return tables;
  }
  return {
    ...tables,
    distances: [
      ...tables.distances,
      {
        id: operation.id,
        position_key: operation.positionKey,
        distance: operation.distance,
        total_ends: operation.totalEnds,
        arrows_per_end: operation.arrowsPerEnd,
        target_face_id: operation.targetFaceId,
        is_marked: operation.isMarked,
        mode: operation.mode,
        total: null,
        disabled: false,
      },
    ],
  };
}

// 構成を変えるとき、新しい構成で無効な表示中の矢(範囲外のマス、的に無い点数)があるか。
function hasShotInvalidUnder(
  tables: RoundTables,
  distance: DistanceRow,
  config: NonNullable<DistanceChanges["config"]>,
  faces: ScoringTargetFace[],
): boolean {
  const next: Distance = {
    ...distance,
    total_ends: config.totalEnds,
    arrows_per_end: config.arrowsPerEnd,
    target_face_id: config.targetFaceId,
  };
  return !shotsFitDistance(next, tables.shots, faces);
}

// 小計が、構成の上限を超えるか。的のリングが手元に無ければ判定せず、超えないとする(サーバーに委ねる)。
function totalOverLimit(
  total: number,
  config: Pick<Distance, "total_ends" | "arrows_per_end" | "target_face_id">,
  faces: ScoringTargetFace[],
): boolean {
  const limit = distanceTotalLimit(config, faces);
  return limit !== null && total > limit;
}

// 入力方式の切り替え(update_distanceの`mode`)。今と同じ方式なら何も変えない。
// 素点入力から小計入力へは、表示中の矢の点数の和を小計にし(矢が無ければnull)、その距離の矢を全て取り除く。小計入力から素点入力へは、小計をnullにする。
function switchMode(
  tables: RoundTables,
  target: DistanceRow,
  mode: Distance["mode"],
): { tables: RoundTables; target: DistanceRow } {
  if (mode === target.mode) return { tables, target };
  if (mode === "shots")
    return { tables, target: { ...target, mode, total: null } };
  const shots = tables.shots.filter((s) => s.distance_id === target.id);
  const total =
    shots.length === 0 ? null : shots.reduce((sum, s) => sum + s.score_int, 0);
  return {
    tables: {
      ...tables,
      shots: tables.shots.filter((s) => s.distance_id !== target.id),
    },
    target: { ...target, mode, total },
  };
}

// update_distanceの規則の判定。サーバーと同じく、入力方式、構成、小計の順に、それまでに効いた値で判定する(入力方式は常に効くので、切り替えた後の表と距離を受け取る)。
// is_markedとdistanceは常に効く。構成は、表示中の矢が無効になるときと、入力済みの小計が新しい構成の上限を超えるときに効かない。小計は、入力方式が小計入力で、構成の上限以下のときだけ効く。
function judgeDistanceFields(
  tables: RoundTables,
  target: DistanceRow,
  changes: DistanceChanges,
  faces: ScoringTargetFace[],
): Set<string> {
  // 差分に無い項目は、反映する側の`changes.x !== undefined`が反映しない。
  const fields = new Set(["is_marked", "distance", "mode"]);
  let config: Pick<
    Distance,
    "total_ends" | "arrows_per_end" | "target_face_id"
  > = target;
  if (
    changes.config &&
    !hasShotInvalidUnder(tables, target, changes.config, faces)
  ) {
    const next = {
      total_ends: changes.config.totalEnds,
      arrows_per_end: changes.config.arrowsPerEnd,
      target_face_id: changes.config.targetFaceId,
    };
    if (target.total === null || !totalOverLimit(target.total, next, faces)) {
      fields.add("config");
      config = next;
    }
  }
  if (
    changes.total !== undefined &&
    target.mode === "total" &&
    !totalOverLimit(changes.total, config, faces)
  ) {
    fields.add("total");
  }
  return fields;
}

// update_distance。構成の変更では矢の行を変えない(サーバーは構成の変更で矢を取り除かない)。入力方式の切り替えは、矢と小計を`switchMode`のとおりに変える。
function updateDistance(
  tables: RoundTables,
  operation: Op<"distance.updated">,
  confirmedFields: Confirmed,
  faces: ScoringTargetFace[],
): RoundTables {
  const found = tables.distances.find((d) => d.id === operation.distanceId);
  if (!found || found.disabled) return tables;
  const { changes } = operation;
  const confirmed =
    confirmedFields === undefined
      ? null
      : appliedFields(confirmedFields, DISTANCE_FIELDS);
  const switched =
    changes.mode !== undefined && (confirmed === null || confirmed.has("mode"))
      ? switchMode(tables, found, changes.mode)
      : { tables, target: found };
  const { target } = switched;
  const fields =
    confirmed ?? judgeDistanceFields(switched.tables, target, changes, faces);
  const next: DistanceRow = { ...target };
  if (fields.has("is_marked") && changes.isMarked !== undefined) {
    next.is_marked = changes.isMarked;
  }
  if (fields.has("distance") && changes.distance !== undefined) {
    next.distance = changes.distance;
  }
  if (fields.has("config") && changes.config) {
    next.total_ends = changes.config.totalEnds;
    next.arrows_per_end = changes.config.arrowsPerEnd;
    next.target_face_id = changes.config.targetFaceId;
  }
  if (fields.has("total") && changes.total !== undefined) {
    next.total = changes.total;
  }
  return replaceDistance(switched.tables, next);
}

// disable_distance。矢の行は残す。
function disableDistance(
  tables: RoundTables,
  operation: Op<"distance.disabled">,
): RoundTables {
  const target = tables.distances.find((d) => d.id === operation.distanceId);
  if (!target || target.disabled) return tables;
  return replaceDistance(tables, { ...target, disabled: true });
}

// record_shotsが効くか。確定済みの矢は判定せずに効かせる(サーバーは点数、射手、着弾位置を常に全て書く)。
// 未確定の矢は、小計入力の距離か、現在の構成で無効なマス・点数なら効かない。
function shotApplies(
  distance: DistanceRow,
  operation: Op<"shot.recorded">,
  confirmedFields: Confirmed,
  faces: ScoringTargetFace[],
): boolean {
  if (confirmedFields !== undefined) return true;
  if (distance.mode === "total") return false;
  return shotFitsDistance(
    distance,
    { endNumber: operation.endNumber, shotNumber: operation.shotNumber },
    { scoreStr: operation.scoreStr, scoreInt: operation.scoreInt },
    faces,
  );
}

// record_shots。点数、指定の射手、着弾位置(無いことを含む)を書く。同じマスの行は上書きし、無ければ足す。
function recordShot(
  tables: RoundTables,
  operation: Op<"shot.recorded">,
  confirmedFields: Confirmed,
  faces: ScoringTargetFace[],
): RoundTables {
  const distance = tables.distances.find((d) => d.id === operation.distanceId);
  if (!distance || distance.disabled) return tables;
  if (!shotApplies(distance, operation, confirmedFields, faces)) return tables;
  const existing = shotAt(tables.shots, operation);
  const row: Shot = {
    distance_id: operation.distanceId,
    end_number: operation.endNumber,
    shot_number: operation.shotNumber,
    score_str: operation.scoreStr,
    score_int: operation.scoreInt,
    shooter_number: operation.shooterNumber,
    x: operation.x,
    y: operation.y,
  };
  return {
    ...tables,
    shots: existing
      ? tables.shots.map((s) => (s === existing ? row : s))
      : [...tables.shots, row],
  };
}

// clear_shots。マスの行を除く。行の無いマスは何もしない。
function clearShot(
  tables: RoundTables,
  operation: Op<"shot.cleared">,
): RoundTables {
  const distance = tables.distances.find((d) => d.id === operation.distanceId);
  if (!distance || distance.disabled) return tables;
  const existing = shotAt(tables.shots, operation);
  if (!existing) return tables;
  return { ...tables, shots: tables.shots.filter((s) => s !== existing) };
}

// 1つの操作を、サーバーの対応する手続きと同じ判定の順序で表へ反映する。
// 未確定の操作は規則で項目ごとに判定し、確定済みの操作はサーバーが効かせた項目(confirmedFields)だけを判定せずに反映する。
// 同じ操作を重ねて適用しても結果は変わらない。ラウンドの削除以降の操作は、削除済みのラウンドに対するものとして反映しない。
export function applyOperation(
  tables: RoundTables,
  { operation, confirmedFields }: AppliedOperation,
  faces: ScoringTargetFace[],
): RoundTables {
  if (tables.round.disabled) return tables;
  switch (operation.type) {
    case "round.created":
      // 作成は基準(`roundTablesFromCreated`)が表す。
      return tables;
    case "round.updated":
      return updateRound(tables, operation, confirmedFields);
    case "round.disabled":
      return disableRound(tables);
    case "distance.created":
      return createDistance(tables, operation);
    case "distance.updated":
      return updateDistance(tables, operation, confirmedFields, faces);
    case "distance.disabled":
      return disableDistance(tables, operation);
    case "shot.recorded":
      return recordShot(tables, operation, confirmedFields, faces);
    case "shot.cleared":
      return clearShot(tables, operation);
  }
}

// 操作を列の順に表へ反映する。読み込み時も操作時も、この関数が唯一の導出である。
export function applyOperations(
  base: RoundTables,
  operations: readonly AppliedOperation[],
  faces: ScoringTargetFace[],
): RoundTables {
  return operations.reduce(
    (tables, applied) => applyOperation(tables, applied, faces),
    base,
  );
}

// 表示中の距離(入力方式と小計を含む)か矢か、近射の射数を変えうる操作。ラウンドの設定・完了・削除は含まない。
function isEditOperation(operation: SyncOperation): boolean {
  if (operation.type === "round.updated") {
    return operation.changes.arrowCount !== undefined;
  }
  return (
    operation.type.startsWith("shot.") || operation.type.startsWith("distance.")
  );
}

// 点数と着弾位置だけを、矢の並びのまま取り出す。射手は、同じ値の上書きの判定に使わない。
// 操作は矢の行を、同じマスで置き換える(並びを保つ)、末尾へ足す、除くのどれかで、マスが変われば本数も変わるため、値の並びでマスの変化も分かる。
function shotValues(shots: Shot[]) {
  return shots.map((s) => [s.score_str, s.score_int, s.x, s.y]);
}

// 完了のラウンドで、表示中の距離か矢か近射の射数が変わる編集の操作を積むとき、続けて入力中へ戻す必要があるか。
// 積む前の状態に操作を重ねて判定し、端末の規則で効かない操作と変化のない操作は数えない(積んだ後の状態では、変化が無いと判定してしまうため)。
export function reopeningRequired(
  tables: RoundTables,
  operation: SyncOperation,
  faces: ScoringTargetFace[],
): boolean {
  if (tables.round.status !== "completed" || !isEditOperation(operation)) {
    return false;
  }
  const before = selectRoundState(tables);
  const after = selectRoundState(
    applyOperation(tables, { operation, confirmedFields: undefined }, faces),
  );
  // 比べる値は、同じ組み立て方の行と点数の並びなので、文字列にして比べる(項目の順も揃う)。
  return (
    JSON.stringify([
      before.distances,
      shotValues(before.shots),
      before.arrowCount,
    ]) !==
    JSON.stringify([after.distances, shotValues(after.shots), after.arrowCount])
  );
}
