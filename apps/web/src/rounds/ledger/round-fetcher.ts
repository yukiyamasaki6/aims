// 写しの取得。1つのラウンドの取得と、端末の保持のための一括の取得を、通信が要る操作の手続き(オフラインでは送らない、サインインの確認、時間の上限)で行う。
// 結果は、サーバーの行(`ServerRound`)と、取得に使ったセッションの利用者である。写しを作ること、受け入れるかの判断、保存は、記録の所有者と`core`が行う。
// 的の一覧は`rounds/reference`が取得するので、ここでは取得しない。
import type { ContentFetcher, FetchFailure } from "@/action";
import {
  type DatabaseGateway,
  type DbResponse,
  type DbSchemaOf,
  failureOfResponses,
  type QueryOutcome,
} from "@/server";
import type { ServerRound } from "./core";

// 写しの取得が使う接続。`createDatabase<"rounds">()`の接続をそのまま渡せる。
export type RoundReadDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"rounds">>,
  "select" | "selectRpc"
>;

// 取得の結果。成功には、取得に使ったセッションの利用者を添える(受け入れるときに、取得を始めた利用者と照らす)。
export type RoundFetchResult<T> =
  | { status: "ok"; data: T; userId: string }
  | FetchFailure;

export type RoundFetcher = {
  // 利用者が読めるラウンドを、全ての所有者とともに得る。存在しない・読めない・削除済みのラウンドは、区別せずnull。
  round(roundId: string): Promise<RoundFetchResult<ServerRound | null>>;
  // 利用者が所有者の入力中のラウンドと、`roundIds`のうち利用者が所有者のラウンドを、まとめて得る。返るのは、削除されていないラウンドだけである。
  // 1つの要求でも失敗したら、全体を失敗にする(一部だけを受け入れると、返らなかった対象が見つからないとして扱われるため)。
  rounds(roundIds: readonly string[]): Promise<RoundFetchResult<ServerRound[]>>;
};

// 取得する列。削除したラウンドと距離の行は取得しない(`LIVE_ROWS`)。取り消した矢は行が無い。
// 所有者は別名`owners`で、射手の番号と名前とともに全員を受ける。
const ROUND_SELECT =
  "id, name, date, format, bow_type, status, owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, shots(distance_id, end_number, shooter_number, score_str, score_int, shot_number))";

const LIVE_ROWS = [
  { op: "is", column: "disabled_at", value: null },
  {
    op: "is",
    column: "disabled_at",
    referencedTable: "distances",
    value: null,
  },
] as const;

// 距離は並び順で返す(同じ並び順はIDの順)。
const DISTANCE_ORDERS = [
  { column: "position_key", referencedTable: "distances" },
  { column: "id", referencedTable: "distances" },
] as const;

// 1回の取得に並べるラウンドIDの上限。取得のURLが長くなりすぎないよう、50件ずつに分ける。
// IDは、初回は`or`の条件に、2回目以降は`p_ids`に、それぞれ1回だけ載せ、ローカルで通ることを確かめた長さ(約3.7KB)を下回る形にする。
const ROUND_IDS_PER_REQUEST = 50;

function chunksOf(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ROUND_IDS_PER_REQUEST) {
    chunks.push(ids.slice(i, i + ROUND_IDS_PER_REQUEST));
  }
  return chunks.length > 0 ? chunks : [[]];
}

// 応答の行の形は、取得する列(`ROUND_SELECT`)が決める。
function toServerRound(data: unknown): ServerRound | null {
  return data as ServerRound | null;
}

function toServerRounds(data: unknown): ServerRound[] {
  return data as ServerRound[];
}

export function createRoundFetcher(deps: {
  content: ContentFetcher;
  database: RoundReadDatabase;
}): RoundFetcher {
  const { content, database } = deps;

  async function queryRound(
    roundId: string,
  ): Promise<QueryOutcome<ServerRound | null>> {
    const response = await database.select({
      table: "rounds",
      columns: ROUND_SELECT,
      filters: [{ op: "eq", column: "id", value: roundId }, ...LIVE_ROWS],
      orders: DISTANCE_ORDERS,
      single: "maybe",
      retry: true,
    });
    const failure = failureOfResponses([response]);
    if (failure) return failure;
    return { status: "ok", data: toServerRound(response.data) };
  }

  // 初回の要求は、利用者が所有者の入力中のラウンドの全てと、最初の50件の対象を読む(`p_ids`で絞らない)。
  // 2回目以降は、対象を`p_ids`で渡し、初回で読んだ入力中のラウンドを除く。
  function queryChunk(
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
            ...LIVE_ROWS,
            { op: "neq", column: "status", value: "in_progress" },
          ],
          orders: DISTANCE_ORDERS,
          retry: true,
        },
      );
    }
    const conditions = ["status.eq.in_progress"];
    if (chunk.length > 0) conditions.push(`id.in.(${chunk.join(",")})`);
    return database.selectRpc(
      "owned_rounds",
      {},
      {
        columns: ROUND_SELECT,
        filters: [...LIVE_ROWS, { op: "or", expression: conditions.join(",") }],
        orders: DISTANCE_ORDERS,
        retry: true,
      },
    );
  }

  async function queryRounds(
    roundIds: readonly string[],
  ): Promise<QueryOutcome<ServerRound[]>> {
    const responses = await Promise.all(chunksOf(roundIds).map(queryChunk));
    const failure = failureOfResponses(responses);
    if (failure) return failure;
    return {
      status: "ok",
      data: responses.flatMap((response) => toServerRounds(response.data)),
    };
  }

  return {
    round: (roundId) => content.fetchContent(() => queryRound(roundId)),
    rounds: (roundIds) => content.fetchContent(() => queryRounds(roundIds)),
  };
}
