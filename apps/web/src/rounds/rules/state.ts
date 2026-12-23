import type { RoundMode } from "./limits";
import type { RoundCreated } from "./operations";
import type {
  Distance,
  RoundConfig,
  RoundInvite,
  RoundOwner,
  RoundStatus,
  Shot,
} from "./round";

// サーバーの表の行の形。ラウンドと距離の行は、端末の削除の操作が付ける削除済みの印(`disabled`)を持つ。取得は削除済みの行を含まない。時刻は端末が持たない。
// rounds行。
type RoundRow = {
  config: RoundConfig;
  status: RoundStatus;
  // 種類は作成のときに決まり、変わらない。
  mode: RoundMode;
  // 近射の射数。近射でなければnull。
  arrowCount: number | null;
  disabled: boolean;
  // 自分が所有者でない(読むだけ)。
  readOnly: boolean;
};
// distances行。
export type DistanceRow = Distance & { disabled: boolean };

// サーバーの表のうち、1つのラウンドに属する行。端末の写しと変更を重ねた最終の状態の形。
export type RoundTables = {
  round: RoundRow;
  // round_owners行。加わった順(同時は利用者ID順)。
  owners: RoundOwner[];
  // round_invites行。招待コードが無い(発行していない、無効にした)ときはnull。端末の変更は変えない。
  invite: RoundInvite | null;
  distances: DistanceRow[];
  // shots行。主キーはマス(距離、エンド、`shot_number`)。消した矢の行は持たない。
  shots: Shot[];
};

// 画面の状態。`RoundTables`から削除済みを除いて導く。
export type RoundState = {
  roundConfig: RoundConfig;
  status: RoundStatus;
  mode: RoundMode;
  arrowCount: number | null;
  distances: Distance[];
  shots: Shot[];
  owners: RoundOwner[];
  invite: RoundInvite | null;
  // ラウンドが削除済みか。入力中の一覧から除く。
  roundDisabled: boolean;
  // 自分が所有者でない。画面はラウンドを変える操作を出さない。
  readOnly: boolean;
};

// 作成の操作が表す、作成直後のラウンドの表。
export function roundTablesFromCreated(operation: RoundCreated): RoundTables {
  return {
    round: {
      config: {
        name: operation.name,
        roundDate: operation.roundDate,
        format: operation.format,
        bowType: operation.bowType,
        // 作成の操作は区分・天気・風を持たない。サーバーの作成と同じく、練習・未設定で始まる。
        category: "practice",
        weather: null,
        wind: null,
      },
      // 作成直後は入力中。作成の操作は状態を持たない。
      status: "in_progress",
      mode: operation.mode,
      // 近射の射数は0で始まる。
      arrowCount: operation.mode === "blank_bale" ? 0 : null,
      disabled: false,
      readOnly: false,
    },
    // 作成者は射手の番号1を持つ所有者として始まる。名前は取得するまで持たない。
    owners: [
      { user_id: operation.creatorUserId, shooter_number: 1, name: null },
    ],
    invite: null,
    distances: operation.distances.map((d) => ({
      id: d.id,
      position_key: d.positionKey,
      distance: d.distance,
      total_ends: d.totalEnds,
      arrows_per_end: d.arrowsPerEnd,
      target_face_id: d.targetFaceId,
      is_marked: d.isMarked,
      mode: d.mode,
      total: null,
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

// 画面に出す状態。削除済みのラウンドは`roundDisabled`で表し、距離は削除済みを除く。
// 削除した距離の矢の行は残るが、画面には出さない。
export function selectRoundState(tables: RoundTables): RoundState {
  const live = tables.distances.filter((d) => !d.disabled);
  const liveIds = new Set(live.map((d) => d.id));
  return {
    roundConfig: tables.round.config,
    status: tables.round.status,
    mode: tables.round.mode,
    arrowCount: tables.round.arrowCount,
    distances: live.map(withoutDisabled),
    shots: tables.shots.filter((s) => liveIds.has(s.distance_id)),
    owners: tables.owners,
    invite: tables.invite,
    roundDisabled: tables.round.disabled,
    readOnly: tables.round.readOnly,
  };
}

// 入力中と見せるか。状態が入力中かだけで決め、満杯でないエンドの有無や記録日では決めない。
// 端末に保持するかの規則とは別で、保持して入力中と見せないラウンドがある。
export function isRoundInProgress(
  state: Pick<RoundState, "status" | "roundDisabled">,
): boolean {
  return !state.roundDisabled && state.status === "in_progress";
}
