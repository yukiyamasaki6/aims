import {
  applyOperations,
  type CategoryOption,
  compareDistancePosition,
  distanceSubtotal,
  isRoundInProgress,
  type RoundMode,
  type RoundState,
  type RoundTables,
  roundTablesFromCreated,
  selectRoundState,
  type TargetFaceOption,
  type WeatherOption,
  type WindOption,
} from "../../rules";
import {
  hasDeletion,
  isDeletedHere,
  operationsOf,
  type RoundRecord,
} from "./record";

// ラウンド1つの、表示のための値。
export type RoundView =
  // 端末の記録の読み込みが終わっていない(所有者が返す。記録からは導かない)。
  | { kind: "loading" }
  | { kind: "shown"; state: RoundState; targetFaces: TargetFaceOption[] }
  // 表示できる内容が、まだ端末に無い。
  | { kind: "unready"; missing: "round" | "targetFaces" }
  // 無いと分かっている(サーバーに無いと受け入れた、または端末に削除の変更がある)。
  | { kind: "gone" };

// 無いと分かっているか。サーバーに無いと受け入れた(写しがnull)か、端末に削除の変更がある。
function isGone(record: RoundRecord): boolean {
  return record.base === null || hasDeletion(record);
}

// 表示の値のうち、内容を持たないもの。同じ参照を返し、購読する画面が変化の無い通知で描き直さないようにする。
const GONE: RoundView = { kind: "gone" };
const UNREADY_ROUND: RoundView = { kind: "unready", missing: "round" };
const UNREADY_FACES: RoundView = { kind: "unready", missing: "targetFaces" };

// 状態を求める起点の表。記録の写し、無ければ作成の変更が表すもの。どちらも無ければundefined。
function originOf(record: RoundRecord): RoundTables | undefined {
  if (record.base) return record.base.tables;
  const created = record.items.find(
    (item) => item.operation.type === "round.created",
  )?.operation;
  return created?.type === "round.created"
    ? roundTablesFromCreated(created)
    : undefined;
}

// 記録と端末の的の一覧から、表示の値と、それを導いた表(`shown`のときだけ)を求める。
// 表は、意図(`appendIntent`)が今の状態として受け取る。同じ導出を2度しないため、表示の値と一緒に返す。
// 記録が無い(`undefined`)のは、端末に一度も無いか、保持を終えたラウンドで、表示できる内容が無い。
export function deriveRound(
  record: RoundRecord | undefined,
  faces: TargetFaceOption[] | null,
): { view: RoundView; tables: RoundTables | null } {
  const noRound = { view: UNREADY_ROUND, tables: null };
  if (!record) return noRound;
  if (isGone(record)) {
    return { view: GONE, tables: null };
  }
  const origin = originOf(record);
  if (!origin) return noRound;
  if (faces === null) return { view: UNREADY_FACES, tables: null };
  const tables = applyOperations(origin, operationsOf(record), faces);
  const state = selectRoundState(tables);
  return { view: { kind: "shown", state, targetFaces: faces }, tables };
}

// 距離ごとの小計の1件。距離は無印の距離で判明していないときnull。
type DistanceSubtotal = {
  distance: number | null;
  isMarked: boolean;
  total: number;
};

// 端末の一覧の1件。履歴の一覧の項目と同じ形にし、カードが同じ部品で描けるようにする。
// 端末の一覧は自分が所有者のラウンドだけなので、`owned`は常に真で、所有者の名前は出さない。
// `arrowCount`は近射の射数で、近射でなければnull。近射の`total`は0で、カードは表示しない。
export type LocalRound = {
  id: string;
  name: string;
  roundDate: string;
  format: string;
  bowType: string;
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  mode: RoundMode;
  arrowCount: number | null;
  total: number;
  distances: DistanceSubtotal[];
  owned: boolean;
  deletable: boolean;
  ownerNames: string[];
};

// 端末の一覧。入力中のラウンドと、この端末で削除したラウンドのID(削除の変更があるか、それが確定して記録から外れたもの。履歴が、取得した結果から除く)。
// サーバーに無いと受け入れただけのラウンド(所有者から外れたが読める、など)は含まない。
export type LocalList = {
  inProgress: LocalRound[];
  deleted: ReadonlySet<string>;
};

function localRoundOf(roundId: string, state: RoundState): LocalRound {
  const distances = [...state.distances]
    .sort(compareDistancePosition)
    .map((d) => ({
      distance: d.distance,
      isMarked: d.is_marked,
      total: distanceSubtotal(
        d.total,
        state.shots
          .filter((shot) => shot.distance_id === d.id)
          .map((shot) => shot.score_int),
      ),
    }));
  return {
    id: roundId,
    name: state.roundConfig.name,
    roundDate: state.roundConfig.roundDate,
    format: state.roundConfig.format,
    bowType: state.roundConfig.bowType,
    category: state.roundConfig.category,
    weather: state.roundConfig.weather,
    wind: state.roundConfig.wind,
    mode: state.mode,
    arrowCount: state.arrowCount,
    total: distances.reduce((sum, d) => sum + d.total, 0),
    distances,
    owned: true,
    deletable: state.owners.length <= 1,
    ownerNames: [],
  };
}

// 端末の記録から、端末の一覧を求める。入力中のラウンドは、詳細と同じ導出と表示の規則で求め、読むだけのラウンドは出さない。
// 的を読まない(一覧が的の写しに依らないため)。未送信の矢の点数は的で判定せずに合計へ含めるので、的に無い点数の異常系だけ、合計が詳細と異なり得る。
export function localListOf(
  records: ReadonlyMap<string, RoundRecord>,
): LocalList {
  const inProgress: LocalRound[] = [];
  const deleted = new Set<string>();
  for (const [roundId, record] of records) {
    if (isDeletedHere(record)) deleted.add(roundId);
    const origin = record.base !== null ? originOf(record) : undefined;
    if (!origin) continue;
    const state = selectRoundState(
      applyOperations(origin, operationsOf(record), []),
    );
    if (state.readOnly || !isRoundInProgress(state)) continue;
    inProgress.push(localRoundOf(roundId, state));
  }
  return { inProgress, deleted };
}
