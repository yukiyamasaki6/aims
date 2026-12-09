import type {
  DatabaseGateway,
  DbOrder,
  DbResponse,
} from "@/lib/supabase/contract/database";
import { failureOfResponses } from "@/shared/fetching/db-response-outcome";
import type { RoundQueries } from "../application/round-fetching";
import {
  historyPeopleOf,
  type ServerHistoryTeam,
} from "../domain/history-people";
import type {
  HistoryDistanceRow,
  HistoryInput,
} from "../domain/history-view-state";
import type { PresetRecord } from "../domain/preset";
import { firstById } from "../domain/round-base";
import type {
  RoundExportDistance,
  RoundExportPage,
} from "../domain/round-export";
import {
  HISTORY_PAGE_SIZE,
  type ServerHistoryPage,
} from "../domain/round-list";
import type { ServerRound } from "../domain/round-tables";
import type { TargetFaceOption } from "../domain/target-face";
import {
  ROUND_PRESET_SELECT,
  TARGET_FACE_SELECT,
} from "./reference-query-constants";
import type { RoundsDbSchema } from "./rounds-db-schema";

// 無効化した距離と取り消した矢の行は取得しない(`liveRows`)。
// 所有者は別名`owners`で、射手の番号と名前とともに全員を受ける。詳細は所有者で絞らない(自分がいなければ読むだけにして、名前を出す)。端末の保持の取得は、owned_roundsで呼び出し元が所有者のラウンドに絞る。
const ROUND_SELECT =
  "id, name, date, format, bow_type, status, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number))";
const HISTORY_PEOPLE_SELECT = "id, name, team_members(user_id, users(name))";

// 1回の取得に並べるラウンドIDの上限。GETのURLが長くなりすぎないよう50件ずつに分ける。
// IDは初回のor条件、2回目以降のp_idsにそれぞれ1回だけ載せ、ローカルで通ることを確かめた長さ(約3.7KB)を下回る形にする。
const roundIdsPerRequest = 50;

function chunkIds(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += roundIdsPerRequest) {
    chunks.push(ids.slice(i, i + roundIdsPerRequest));
  }
  return chunks;
}

// 履歴の関数の戻り値を、ページの形に写す。ラウンド単位は({ rounds: [{ id, name, date, format, bow_type, total, distances, owned, owner_names }], after })、距離単位は({ distances: [{ id, round_id, name, date, format, bow_type, distance, is_marked, total, owner_names }], after })。`after`は続きの位置(続きが無ければnull)。
function pageOfResponse(data: unknown): ServerHistoryPage {
  return data as ServerHistoryPage;
}

// 距離の行の引数の形(distance、target_face_id)。
function distanceRowArgOf(row: HistoryDistanceRow) {
  return { distance: row.distance, target_face_id: row.targetFaceId };
}

// 単位によらない条件の引数。一覧の取得と出力で共有する。期間は通信量を抑えるため、指定があるものだけ送る。
// 利用者は、チームを選んでいないときは自分だけ、選んでいるときは選んだ利用者を送る。
function commonArgsOf(input: HistoryInput, userId: string) {
  return {
    p_owner_ids: input.teamId === null ? [userId] : input.ownerIds,
    p_date_direction: input.dateDirection,
    p_score_direction: input.scoreDirection,
    p_format: input.format,
    p_bow_type: input.bowType,
    ...(input.dateFrom !== null && { p_date_from: input.dateFrom }),
    ...(input.dateTo !== null && { p_date_to: input.dateTo }),
  };
}

// ラウンド構成の引数。行が1つ以上のときだけ送る。
function distancesArgOf(input: HistoryInput) {
  if (input.distances.length === 0) return {};
  return { p_distances: input.distances.map(distanceRowArgOf) };
}

// 出力の関数の戻り値の形。キーの繰り返しを避けて、項目、距離、矢を配列で受け取る。
type ExportShotTuple = [
  endNumber: number,
  shotNumber: number,
  scoreStr: string,
  scoreInt: number,
  shooterNumber: number,
  shooterName: string | null,
];
type ExportDistanceTuple = [
  number: number,
  isMarked: boolean,
  distance: number | null,
  arrowsPerEnd: number,
  totalEnds: number,
  targetFaceId: string,
  shots: ExportShotTuple[],
];
type ExportItemTuple = [
  roundId: string,
  name: string,
  roundDate: string,
  format: string,
  bowType: string,
  distances: ExportDistanceTuple[],
];

function exportShotOf([
  endNumber,
  shotNumber,
  scoreStr,
  scoreInt,
  shooterNumber,
  shooterName,
]: ExportShotTuple): RoundExportDistance["shots"][number] {
  return {
    endNumber,
    shotNumber,
    scoreStr,
    scoreInt,
    shooterNumber,
    shooterName,
  };
}

function exportDistanceOf([
  number,
  isMarked,
  distance,
  arrowsPerEnd,
  totalEnds,
  targetFaceId,
  shots,
]: ExportDistanceTuple): RoundExportDistance {
  return {
    number,
    isMarked,
    distance,
    arrowsPerEnd,
    totalEnds,
    targetFaceId,
    shots: shots.map(exportShotOf),
  };
}

function exportPageOf(data: unknown): RoundExportPage {
  const body = data as { ids: string[]; items: ExportItemTuple[] };
  return {
    ids: body.ids,
    items: body.items.map(
      ([roundId, name, roundDate, format, bowType, distances]) => ({
        roundId,
        name,
        roundDate,
        format,
        bowType,
        distances: distances.map(exportDistanceOf),
      }),
    ),
  };
}

function toHistoryTeams(rows: unknown): ServerHistoryTeam[] {
  return rows as ServerHistoryTeam[];
}

function toTargetFaces(rows: unknown): TargetFaceOption[] {
  return rows as TargetFaceOption[];
}

// preset_distances.target_facesはFKの多重度（多対1）上つねに単一のオブジェクトだが、
// 生成型は入れ子embedのカーディナリティを配列として広く推論するため、実体に合わせてキャストする。
function toPresets(rows: unknown): PresetRecord[] {
  return rows as PresetRecord[];
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 問い合わせの組み立てを閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createRoundQueries(
  database: DatabaseGateway<RoundsDbSchema>,
): RoundQueries {
  const selectTargetFaces = () =>
    database.select({
      table: "target_faces",
      columns: TARGET_FACE_SELECT,
      retry: true,
    });

  const roundOrders: readonly DbOrder<RoundsDbSchema, "rounds">[] = [
    { column: "position_key", referencedTable: "distances" },
    { column: "id", referencedTable: "distances" },
  ];
  // 削除されていないラウンド、距離、矢の行。
  const liveRows = [
    { op: "is", column: "disabled_at", value: null },
    {
      op: "is",
      column: "disabled_at",
      referencedTable: "distances",
      value: null,
    },
    {
      op: "is",
      column: "disabled_at",
      referencedTable: "distances.shots",
      value: null,
    },
  ] as const;

  // 最初の取得は入力中のラウンドを含め、以降は入力中を除く(最初の取得で全件を得るため)。
  function selectRoundsChunk(
    chunk: readonly string[],
    index: number,
  ): Promise<DbResponse> {
    if (index > 0) {
      return database.selectRpc(
        "owned_rounds",
        { p_ids: [...chunk] },
        {
          columns: ROUND_SELECT,
          filters: [
            ...liveRows,
            { op: "neq", column: "status", value: "in_progress" },
          ],
          orders: roundOrders,
          retry: true,
        },
      );
    }
    const filter = ["status.eq.in_progress"];
    if (chunk.length > 0) filter.push(`id.in.(${chunk.join(",")})`);
    // 初回は指定外の入力中も取得するため、関数のp_idsで絞らない。
    return database.selectRpc(
      "owned_rounds",
      {},
      {
        columns: ROUND_SELECT,
        filters: [...liveRows, { op: "or", expression: filter.join(",") }],
        orders: roundOrders,
        retry: true,
      },
    );
  }

  return {
    async roundDetail(roundId) {
      const round = await database.select({
        table: "rounds",
        columns: ROUND_SELECT,
        filters: [{ op: "eq", column: "id", value: roundId }, ...liveRows],
        orders: roundOrders,
        single: "maybe",
        retry: true,
      });
      const failure = failureOfResponses([round]);
      if (failure) return failure;
      return { status: "ok", data: round.data as ServerRound | null };
    },
    async targetFaces() {
      const faces = await selectTargetFaces();
      const failure = failureOfResponses([faces]);
      if (failure) return failure;
      return { status: "ok", data: toTargetFaces(faces.data) };
    },
    async roundDetails(roundIds) {
      const chunks = roundIds.length > 0 ? chunkIds(roundIds) : [[]];
      const [faces, ...responses] = await Promise.all([
        selectTargetFaces(),
        ...chunks.map((chunk, index) => selectRoundsChunk(chunk, index)),
      ]);
      const failure = failureOfResponses([...responses, faces]);
      if (failure) return failure;
      const rows = responses.flatMap((r) => r.data as ServerRound[]);
      return {
        status: "ok",
        data: {
          rounds: firstById(rows),
          targetFaces: toTargetFaces(faces.data),
        },
      };
    },
    // 履歴の1ページ。条件の適用(絞り込み、並び、合計点・小計)とページの切り出しは、履歴の関数がサーバーで行う。ラウンド単位はrounds_list、距離単位はdistances_list。
    // 履歴の関数が呼び出し元の読める完了したラウンドを返すため、利用者で絞らない。
    // ラウンド構成はラウンド単位のときだけ、距離の指定は距離単位のときだけ送る。
    async roundsList({ input, userId, after }) {
      const args = {
        ...commonArgsOf(input, userId),
        p_after: after,
        p_limit: HISTORY_PAGE_SIZE,
      };
      const response =
        input.unit === "distance"
          ? await database.rpc("distances_list", {
              ...args,
              ...(input.distanceRow !== null && {
                p_distance: distanceRowArgOf(input.distanceRow),
              }),
            })
          : await database.rpc("rounds_list", {
              ...args,
              ...distancesArgOf(input),
            });
      const failure = failureOfResponses([response]);
      if (failure) return failure;
      return { status: "ok", data: pageOfResponse(response.data) };
    },
    // 出力の1回分。条件の適用と順は、出力の関数(rounds_export)がサーバーで行う。
    // 出力は常にラウンド単位で、距離単位の表示中は共通の条件だけで選ぶ(ラウンド構成も距離の指定も送らない。得点順はラウンドの合計点に適用する)。
    async exportPage({ input, userId, ids, size }) {
      const response = await database.rpc("rounds_export", {
        ...commonArgsOf(input, userId),
        ...(input.unit === "round" && distancesArgOf(input)),
        p_ids: ids === null ? null : [...ids],
        p_limit: size,
      });
      const failure = failureOfResponses([response]);
      if (failure) return failure;
      return { status: "ok", data: exportPageOf(response.data) };
    },
    // teamsのRLSは、呼び出し元が所属するチームだけを見せる。
    async historyPeople(userId) {
      const teams = await database.select({
        table: "teams",
        columns: HISTORY_PEOPLE_SELECT,
      });
      const failure = failureOfResponses([teams]);
      if (failure) return failure;
      return {
        status: "ok",
        data: historyPeopleOf(toHistoryTeams(teams.data), userId),
      };
    },
    // preset_roundsのRLSは公式と自分の行だけを見せる。クエリの絞りは同じ範囲を明示する。
    async presets(userId) {
      const presets = await database.select({
        table: "preset_rounds",
        columns: ROUND_PRESET_SELECT,
        filters: [
          { op: "or", expression: `owner_id.is.null,owner_id.eq.${userId}` },
        ],
      });
      const failure = failureOfResponses([presets]);
      if (failure) return failure;
      return { status: "ok", data: toPresets(presets.data) };
    },
  };
}
