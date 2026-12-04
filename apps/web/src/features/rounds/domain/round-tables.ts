import type { Tables } from "@/types/supabase";
import type { RoundConfig } from "./round-config";
import type { Distance, RoundOwner, Shot } from "./scorecard-types";
import { cellOfShot, shotCellKey } from "./shot-cell";
import type { RoundStatus, SyncOperation } from "./sync-events";

// 対象ごとに、サーバーが確定した最新のrevision。取り消した矢と無効化した距離の行も含む。
// 画面を開く前に確定した操作が、取得に反映済みかを判定する。
export type RoundRevisions = {
  round: number;
  // 距離IDごと。
  distances: Record<string, number>;
  // マスの鍵(`shotCellKey`)ごと。
  shots: Record<string, number>;
};

// サーバーのテーブルの行の形。各行は削除済みの印(`disabled`)を持つ。時刻は端末が持たない。
// rounds行。
type RoundRow = {
  config: RoundConfig;
  status: RoundStatus;
  disabled: boolean;
  // 自分が所有者でない(読むだけ)。
  readOnly: boolean;
};
// distances行。
export type DistanceRow = Distance & { disabled: boolean };
// shots行。主キーはマス(距離、エンド、`shot_number`)。
export type ShotRow = Shot & { disabled: boolean };

// サーバーのテーブルのうち、1つのラウンドに属する行。端末の基準と操作を重ねた最終状態の形。
export type RoundTables = {
  round: RoundRow;
  // round_owners行。加わった順(同時は利用者ID順)。
  owners: RoundOwner[];
  distances: DistanceRow[];
  shots: ShotRow[];
};

// 画面の状態。`RoundTables`から削除済みを除いて導く。
export type RoundState = {
  roundConfig: RoundConfig;
  status: RoundStatus;
  distances: Distance[];
  shots: Shot[];
  owners: RoundOwner[];
  // ラウンドの削除が列にあるか。画面は枠の中の見つからない表示にする。
  roundDisabled: boolean;
  // 自分が所有者でない。画面はラウンドを変える操作を出さない。
  readOnly: boolean;
  // 読むだけのときの、名前を決めた所有者の名前。読むだけでないときは空。
  ownerNames: string[];
};

// 作成の操作が表す、作成直後のラウンドの状態。
export function roundTablesFromCreated(
  operation: Extract<SyncOperation, { type: "round.created" }>,
): RoundTables {
  return {
    round: {
      config: {
        name: operation.name,
        roundDate: operation.roundDate,
        format: operation.format,
        bowType: operation.bowType,
      },
      // 作成直後は入力中。作成の操作は状態を持たない。
      status: "in_progress",
      disabled: false,
      readOnly: false,
    },
    // 作成者は射手の番号1を持つ所有者として始まる。名前は取得するまで持たない。
    owners:
      operation.creatorUserId === null
        ? []
        : [{ user_id: operation.creatorUserId, shooter_number: 1, name: null }],
    distances: operation.distances.map((d) => ({
      id: d.id,
      position_key: d.positionKey,
      distance: d.distance,
      total_ends: d.totalEnds,
      arrows_per_end: d.arrowsPerEnd,
      target_face_id: d.targetFaceId,
      is_marked: d.isMarked,
      disabled: false,
    })),
    shots: [],
  };
}

function withoutDisabled<T extends { disabled: boolean }>(
  row: T,
): Omit<T, "disabled"> {
  const { disabled: _disabled, ...rest } = row;
  return rest;
}

// 名前を決めた所有者の名前を、`owners`の順(加わった順)に並べる。
function namedOwners(owners: readonly RoundOwner[]): string[] {
  return owners.flatMap((owner) => (owner.name ? [owner.name] : []));
}

// 画面に出す状態。削除済みのラウンドは`roundDisabled`で表し、距離と矢は削除済みを除く。
// 削除した距離の矢の行は残るが、画面には出さない。
export function selectRoundState(tables: RoundTables): RoundState {
  const live = tables.distances.filter((d) => !d.disabled);
  const liveIds = new Set(live.map((d) => d.id));
  return {
    roundConfig: tables.round.config,
    status: tables.round.status,
    distances: live.map(withoutDisabled),
    shots: tables.shots
      .filter((s) => !s.disabled && liveIds.has(s.distance_id))
      .map(withoutDisabled),
    owners: tables.owners,
    roundDisabled: tables.round.disabled,
    readOnly: tables.round.readOnly,
    ownerNames: tables.round.readOnly ? namedOwners(tables.owners) : [],
  };
}

// サーバーから取得した、1つのラウンドの行。取り消した矢と無効化した距離の行も含み、対象ごとにrevisionを持つ。
// 列の型は生成型から導く。`status`だけ、生成型が`string`のため状態の型で絞る。
type ServerShot = Pick<
  Tables<"shots">,
  | "distance_id"
  | "end_number"
  | "shooter_number"
  | "score_str"
  | "score_int"
  | "shot_number"
  | "revision"
  | "disabled_at"
>;
type ServerDistance = Pick<
  Tables<"distances">,
  | "id"
  | "position_key"
  | "distance"
  | "total_ends"
  | "arrows_per_end"
  | "target_face_id"
  | "is_marked"
  | "revision"
  | "disabled_at"
> & { shots: ServerShot[] };
type ServerOwner = Pick<
  Tables<"round_owners">,
  "user_id" | "shooter_number" | "created_at"
> & { users: { name: string | null } | null };
export type ServerRound = Pick<
  Tables<"rounds">,
  "id" | "name" | "date" | "format" | "bow_type" | "revision"
> & {
  status: RoundStatus;
  owners: ServerOwner[];
  distances: ServerDistance[];
};

// 所有者を、加わった順(同時は利用者ID順)に並べる。
function ownersInJoinOrder(owners: readonly ServerOwner[]): RoundOwner[] {
  return [...owners]
    .sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) ||
        a.user_id.localeCompare(b.user_id),
    )
    .map(({ user_id, shooter_number, users }) => ({
      user_id,
      shooter_number,
      name: users?.name ?? null,
    }));
}

// 取得した行から、端末に持つベース(表と、対象ごとのrevision)を作る。`userId`が所有者でなければ読むだけにする。無効化した距離と、その矢は表に入れない。取り消した矢の行は、削除済みの印を付けて残す。
// 戻りは、`round-base.ts`の`RoundBaseRecord`と同じ構造である(`round-base.ts`がこのファイルを参照するため、型の名前では書かない)。
export function baseOfServerRound(
  round: ServerRound,
  userId: string,
): {
  tables: RoundTables;
  revisions: RoundRevisions;
} {
  const revisions: RoundRevisions = {
    round: round.revision,
    distances: {},
    shots: {},
  };
  const owners = ownersInJoinOrder(round.owners);
  const distances: DistanceRow[] = [];
  const shots: ShotRow[] = [];
  for (const row of round.distances) {
    const { shots: shotRows, revision, disabled_at, ...distance } = row;
    revisions.distances[distance.id] = revision;
    const distanceLive = disabled_at === null;
    if (distanceLive) distances.push({ ...distance, disabled: false });
    for (const shotRow of shotRows) {
      const {
        revision: shotRevision,
        disabled_at: shotDisabledAt,
        ...shot
      } = shotRow;
      revisions.shots[shotCellKey(cellOfShot(shot))] = shotRevision;
      if (distanceLive) {
        shots.push({ ...shot, disabled: shotDisabledAt !== null });
      }
    }
  }
  return {
    tables: {
      round: {
        config: {
          name: round.name,
          roundDate: round.date,
          format: round.format,
          bowType: round.bow_type,
        },
        status: round.status,
        disabled: false,
        readOnly: !owners.some((owner) => owner.user_id === userId),
      },
      owners,
      distances,
      shots,
    },
    revisions,
  };
}
