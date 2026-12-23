// 記録の送信。1回の要求のまとまり(`core`の送信の組が作る)を、書き込み8種のサーバーの関数で送り、変更ごとの結果にする。
// 関数の名前、引数、応答のキーは、配布済みの版が版の印なしで頼る契約なので変えない。
// いつ送り、失敗をどう扱うか(送り直し、捨てる、切り分ける)は、記録の所有者と`core`が決める。サインインと利用者の確認は、送る前に所有者が行う。
import type { Json } from "@/database-types";
import type {
  DatabaseGateway,
  DbResponse,
  DbSchemaOf,
  FunctionsOf,
} from "@/server";
import type { DistanceChanges, RoundChanges, SyncOperation } from "../rules";
import {
  isShotOperation,
  type OutboxItem,
  type RecordSendResult,
  type ShotOperation,
  type SyncFailure,
} from "./core";

type CreateDistance = FunctionsOf<"rounds">["create_distance"];

// 距離の作成は、SQLが`p_distance`にnull(未定の距離)を受け付けるが、生成した型は数値で出す。
type RoundWriteFunctions = {
  create_distance: Omit<CreateDistance, "Args"> & {
    Args: Omit<CreateDistance["Args"], "p_distance"> & {
      p_distance: number | null;
    };
  };
};

// 送信が使う接続。`createDatabase<"rounds">()`の接続をそのまま渡せる。
export type RoundWriteDatabase = Pick<
  DatabaseGateway<DbSchemaOf<"rounds", RoundWriteFunctions>>,
  "rpc"
>;

// 1回の要求の結果。成功なら、要求の変更と同じ順の、変更ごとの結果を持つ。
export type SendOutcome =
  | { ok: true; results: RecordSendResult[] }
  | { ok: false; failure: SyncFailure };

export type RoundSender = {
  // 例外: 投げない(接続が投げたときは、種類の分からない失敗にする)。
  send(entries: readonly OutboxItem[]): Promise<SendOutcome>;
};

// 種類の分からない失敗。応答の形が違うときと、接続が投げたとき。所有者は送り直す。
const UNKNOWN_FAILURE: SendOutcome = { ok: false, failure: {} };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// 関数の結果(jsonb)を、変更ごとの結果へ写す。読むのは`applied`、`applied_fields`、`rejected_fields`だけで、形が違えばundefined。
function resultOf(data: unknown): RecordSendResult | undefined {
  if (!isObject(data) || typeof data.applied !== "boolean") return undefined;
  const { applied_fields, rejected_fields } = data;
  const appliedFields = Array.isArray(applied_fields) ? applied_fields : null;
  return {
    applied: data.applied,
    appliedFields,
    hasRejectedFields:
      Array.isArray(rejected_fields) && rejected_fields.length > 0,
  };
}

function single(data: unknown): SendOutcome {
  const result = resultOf(data);
  return result ? { ok: true, results: [result] } : UNKNOWN_FAILURE;
}

// 矢のまとまりの結果。要求の変更と同じ数の配列でなければ、形が違うとする。
function many(data: unknown, count: number): SendOutcome {
  if (!Array.isArray(data) || data.length !== count) return UNKNOWN_FAILURE;
  const results: RecordSendResult[] = [];
  for (const item of data) {
    const result = resultOf(item);
    if (!result) return UNKNOWN_FAILURE;
    results.push(result);
  }
  return { ok: true, results };
}

// 誤りの応答は、SQLSTATE(`error.code`)だけを読む。
function outcomeOf(
  response: DbResponse,
  read: (data: unknown) => SendOutcome = single,
): SendOutcome {
  const { data, error } = response;
  if (error) return { ok: false, failure: { code: error.code } };
  return read(data);
}

// 変えた項目を、関数のキー名の`p_changes`へ写す。値がundefinedの項目は送らない。
function roundChangesJson(changes: RoundChanges): Json {
  const json: { [key: string]: Json } = {};
  if (changes.name !== undefined) json.name = changes.name;
  if (changes.roundDate !== undefined) json.date = changes.roundDate;
  if (changes.format !== undefined) json.format = changes.format;
  if (changes.bowType !== undefined) json.bow_type = changes.bowType;
  if (changes.category !== undefined) json.category = changes.category;
  // 天気と風のnullは、未設定へ戻す変更として、キーを付けて送る。
  if (changes.weather !== undefined) json.weather = changes.weather;
  if (changes.wind !== undefined) json.wind = changes.wind;
  if (changes.status !== undefined) json.status = changes.status;
  if (changes.arrowCount !== undefined) json.arrow_count = changes.arrowCount;
  return json;
}

// 構成の3項目(的、エンド数、射数)は、1組の`config`で送る。入力方式と小計は、それぞれ`mode`と`total`で送る。
function distanceChangesJson(changes: DistanceChanges): Json {
  const json: { [key: string]: Json } = {};
  // 距離(m)の未定は、キーを送ってnullにする。
  if (changes.distance !== undefined) json.distance = changes.distance;
  if (changes.isMarked !== undefined) json.is_marked = changes.isMarked;
  if (changes.config) {
    json.config = {
      total_ends: changes.config.totalEnds,
      arrows_per_end: changes.config.arrowsPerEnd,
      target_face_id: changes.config.targetFaceId,
    };
  }
  if (changes.mode !== undefined) json.mode = changes.mode;
  if (changes.total !== undefined) json.total = changes.total;
  return json;
}

type SingleOperation = Exclude<SyncOperation, ShotOperation>;

// 矢以外の変更は、1件ずつの要求で送る。
function sendSingle(
  database: RoundWriteDatabase,
  operation: SingleOperation,
): Promise<DbResponse> {
  switch (operation.type) {
    case "round.created":
      // 作成者は認証で決まるため、`creatorUserId`は送らない。
      return database.rpc("create_round", {
        p_round_event_id: operation.eventId,
        p_id: operation.roundId,
        p_name: operation.name,
        p_date: operation.roundDate,
        p_format: operation.format,
        p_bow_type: operation.bowType,
        p_mode: operation.mode,
        p_distances: operation.distances.map((distance) => ({
          distance_event_id: distance.eventId,
          id: distance.id,
          position_key: distance.positionKey,
          distance: distance.distance,
          is_marked: distance.isMarked,
          total_ends: distance.totalEnds,
          arrows_per_end: distance.arrowsPerEnd,
          target_face_id: distance.targetFaceId,
          mode: distance.mode,
        })),
      });
    case "round.updated":
      return database.rpc("update_round", {
        p_round_event_id: operation.eventId,
        p_round_id: operation.roundId,
        p_changes: roundChangesJson(operation.changes),
      });
    case "round.disabled":
      return database.rpc("disable_round", {
        p_round_event_id: operation.eventId,
        p_round_id: operation.roundId,
      });
    case "distance.created":
      return database.rpc("create_distance", {
        p_distance_event_id: operation.eventId,
        p_id: operation.id,
        p_round_id: operation.roundId,
        p_position_key: operation.positionKey,
        p_distance: operation.distance,
        p_total_ends: operation.totalEnds,
        p_arrows_per_end: operation.arrowsPerEnd,
        p_target_face_id: operation.targetFaceId,
        p_is_marked: operation.isMarked,
        p_mode: operation.mode,
      });
    case "distance.updated":
      return database.rpc("update_distance", {
        p_distance_event_id: operation.eventId,
        p_distance_id: operation.distanceId,
        p_changes: distanceChangesJson(operation.changes),
      });
    case "distance.disabled":
      return database.rpc("disable_distance", {
        p_distance_event_id: operation.eventId,
        p_distance_id: operation.distanceId,
      });
  }
}

// 矢のまとまり(同じ距離・同じ種類)は、列の順で1回の要求に詰める。矢はマス(距離、エンド、射順)で指す。
async function sendShots(
  database: RoundWriteDatabase,
  operations: readonly ShotOperation[],
): Promise<SendOutcome> {
  const read = (data: unknown) => many(data, operations.length);
  const recorded = operations.flatMap((operation) =>
    operation.type === "shot.recorded" ? [operation] : [],
  );
  if (recorded.length === operations.length) {
    const response = await database.rpc("record_shots", {
      p_shots: recorded.map((operation) => ({
        shot_event_id: operation.eventId,
        distance_id: operation.distanceId,
        end_number: operation.endNumber,
        shot_number: operation.shotNumber,
        score_str: operation.scoreStr,
        score_int: operation.scoreInt,
        shooter_number: operation.shooterNumber,
        x: operation.x,
        y: operation.y,
      })),
    });
    return outcomeOf(response, read);
  }
  const response = await database.rpc("clear_shots", {
    p_shots: operations.map((operation) => ({
      shot_event_id: operation.eventId,
      distance_id: operation.distanceId,
      end_number: operation.endNumber,
      shot_number: operation.shotNumber,
    })),
  });
  return outcomeOf(response, read);
}

export function createRoundSender(database: RoundWriteDatabase): RoundSender {
  async function send(entries: readonly OutboxItem[]): Promise<SendOutcome> {
    const operations = entries.map((entry) => entry.operation);
    const [first] = operations;
    if (isShotOperation(first)) {
      return sendShots(database, operations.filter(isShotOperation));
    }
    // 矢以外の変更は、送信の組が1件ずつの要求にする。
    return outcomeOf(await sendSingle(database, first));
  }

  return {
    async send(entries) {
      try {
        return await send(entries);
      } catch {
        return UNKNOWN_FAILURE;
      }
    },
  };
}
