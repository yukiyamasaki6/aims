// DBに当てる検査(要求の見本と規則の事例)。ローカルのSupabaseのデータのAPIに、利用者として当てる。`pnpm --filter web test:db`で走らせ、`pnpm test`では走らせない。
// (1) 要求の見本：配布済みの版の見本の関数の名前と引数をそのまま送り、その版の端末が読むキーを応答が持つことを確かめる。
// (2) 規則の事例：端末の変更の列を、今の送信の実装で送り、今の取得の実装で読み直した状態を、端末の規則の予測と比べる。
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase } from "@/server";
import { signedInClient } from "@/server/local-supabase-test-helpers";
import {
  type AppliedOperation,
  applyOperations,
  type RoundTables,
  roundTablesFromCreated,
  type SyncOperation,
} from "../rules";
import {
  distanceCreated,
  distanceDisabled,
  distanceUpdated,
  roundCreated,
  roundDisabled,
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "../rules/round-op-test-helpers";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import { acceptFetched, issueFetchTicket } from "./core";
import { createRoundFetcher, type RoundReadDatabase } from "./round-fetcher";
import {
  createRoundSender,
  type RoundWriteDatabase,
  type SendOutcome,
} from "./round-sender";
import samples from "./samples/write-requests.json";

// 見本を、DBの規則を満たす値にして、実行ごとに新しいIDへ置き換える(同じDBへ何度当てても衝突しない)。名前と引数の形は変えない。
// 見本は送信の形を採るために作った値で、2か所がDBの規則に合わない。
// - 的のID(b1000000-…-010)はseedに無いので、seedの的へ置き換える。
// - 距離(m)が未定の距離(Unmarked)はフィールドのラウンドだけが持てるので、作成の形式をフィールドにする。
const SAMPLE_FACE_ID = "b1000000-0000-0000-0000-000000000010";
const SEED_FACE_ID = "a1000000-0000-0000-0000-000000000001";

function freshIds<T>(value: T): T {
  const ids = new Map<string, string>([[SAMPLE_FACE_ID, SEED_FACE_ID]]);
  const text = JSON.stringify(value)
    .replace('"p_format":"outdoor"', '"p_format":"field"')
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      (id) => {
        if (!ids.has(id)) ids.set(id, randomUUID());
        return ids.get(id) as string;
      },
    );
  return JSON.parse(text) as T;
}

// 見本の順。前の見本が、後の見本の前提の状態(ラウンド、距離、矢)を作る。距離(m)を未定にする変更は、距離が未定(Unmarked)のうちに置き、ラウンドの削除は最後に置く。
const SAMPLE_ORDER = [
  "create_round",
  "update_round（全項目）",
  "update_round（完了を入力中へ戻す）",
  "create_distance",
  "update_distance（距離を未設定にする）",
  "update_distance（全項目）",
  "disable_distance",
  "record_shots（同じ距離の3本を1回で送る）",
  "record_shots（切り分けた1本）",
  "clear_shots（同じ距離の2本を1回で送る）",
  "disable_round",
];

// 版10の端末が読む応答の形。`applied`は真偽値、`applied_fields`は無いか、nullか、文字列の配列。
function readableResult(data: unknown): boolean {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return false;
  }
  const result = data as Record<string, unknown>;
  const fields = result.applied_fields;
  return (
    typeof result.applied === "boolean" &&
    (fields === undefined ||
      fields === null ||
      (Array.isArray(fields) && fields.every((f) => typeof f === "string")))
  );
}

describe("配布済みの版の要求の見本を、今のDBに当てる", () => {
  let client: SupabaseClient<Database>;

  beforeAll(async () => {
    ({ client } = await signedInClient());
  });

  it("見本の全ての関数を含む", () => {
    // Given

    // When
    const names = new Set(SAMPLE_ORDER.map((name) => name.split("（")[0]));

    // Then
    expect([...names].sort()).toEqual([...samples.functions].sort());
    expect([...SAMPLE_ORDER].sort()).toEqual(
      samples.cases.map((sample) => sample.name).sort(),
    );
  });

  it("見本の名前と引数のまま受け入れ、版10の端末が読むキーで、見本と同じ結果を返す", async () => {
    // Given
    const cases = freshIds(
      SAMPLE_ORDER.map((name) => {
        const sample = samples.cases.find((c) => c.name === name);
        if (!sample) throw new Error(name);
        return sample;
      }),
    );

    // When
    const observed = [];
    for (const sample of cases) {
      for (const request of sample.requests) {
        const response = await client.rpc(
          request.name as "create_round",
          request.args as Database["public"]["Functions"]["create_round"]["Args"],
        );
        const results = Array.isArray(response.data)
          ? response.data
          : [response.data];
        observed.push({
          name: sample.name,
          error: response.error?.code ?? null,
          readable: results.every(readableResult),
          applied: results.map((r) => (r as { applied?: unknown })?.applied),
        });
      }
    }

    // Then
    expect(observed).toEqual(
      cases.map((sample) => ({
        name: sample.name,
        error: null,
        readable: true,
        applied: (
          sample.outcome as { results: { applied: boolean }[] }
        ).results.map((r) => r.applied),
      })),
    );
  });
});

// 端末の規則の予測と比べるための形。削除した行と、取得では得ない値(所有者の名前)を除き、並びをそろえる。
function comparable(tables: RoundTables | null) {
  if (!tables || tables.round.disabled) return null;
  const live = tables.distances.filter((d) => !d.disabled);
  const liveIds = new Set(live.map((d) => d.id));
  return {
    config: tables.round.config,
    status: tables.round.status,
    owners: tables.owners.map((o) => [o.user_id, o.shooter_number]),
    distances: live
      .map(({ disabled: _disabled, ...d }) => d)
      .sort((a, b) => a.id.localeCompare(b.id)),
    shots: tables.shots
      .filter((s) => liveIds.has(s.distance_id))
      .map((s) => ({ ...s }))
      .sort(
        (a, b) =>
          a.distance_id.localeCompare(b.distance_id) ||
          a.end_number - b.end_number ||
          a.shot_number - b.shot_number,
      ),
  };
}

type Example = {
  name: string;
  // DBが効かせない変更(拒否、効かない、項目の拒否)の数。事例が裁定の分かれる場面を含むことを確かめる。
  rejected: number;
  // 作成の後に送る変更。IDは`ids`の名前で書き、実行ごとに新しいIDへ置き換える。
  operations: (ids: Ids) => SyncOperation[];
};
type Ids = { round: string; d1: string; d2: string; d3: string };

// seedの的。屋外122cm(1点〜X)と、屋内60cmの縦の3つのスポット(6点〜10点)。
const OUTDOOR_FACE = "a1000000-0000-0000-0000-000000000001";
const VERTICAL_FACE = "a1000000-0000-0000-0000-000000000006";

function created(ids: Ids, userId: string): SyncOperation {
  return roundCreated({
    eventId: randomUUID(),
    roundId: ids.round,
    format: "outdoor",
    bowType: "recurve",
    creatorUserId: userId,
    distances: [
      {
        eventId: randomUUID(),
        id: ids.d1,
        positionKey: "a",
        distance: 70,
        isMarked: true,
        totalEnds: 6,
        arrowsPerEnd: 6,
        targetFaceId: OUTDOOR_FACE,
      },
      {
        eventId: randomUUID(),
        id: ids.d2,
        positionKey: "b",
        distance: 30,
        isMarked: true,
        totalEnds: 2,
        arrowsPerEnd: 3,
        targetFaceId: VERTICAL_FACE,
      },
    ],
  });
}

const e = () => randomUUID();

// 規則の事例。端末の規則とサーバーの規則が、同じ結果を出すことを確かめる場面。
const EXAMPLES: Example[] = [
  {
    name: "記録、取消し、設定の変更、距離の追加と削除、完了",
    rejected: 0,
    operations: ({ round, d1, d2, d3 }) => [
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        scoreStr: "X",
        scoreInt: 10,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 2,
        scoreStr: "9",
        scoreInt: 9,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 3,
        scoreStr: "M",
        scoreInt: 0,
      }),
      shotCleared({ eventId: e(), distanceId: d1, shotNumber: 2 }),
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { name: "事例", roundDate: "2026-12-03" },
      }),
      distanceUpdated({
        eventId: e(),
        distanceId: d2,
        changes: { distance: 40 },
      }),
      distanceCreated({
        eventId: e(),
        id: d3,
        roundId: round,
        positionKey: "c",
        distance: 50,
        totalEnds: 6,
        arrowsPerEnd: 6,
        targetFaceId: OUTDOOR_FACE,
        isMarked: true,
      }),
      distanceDisabled(d2, e()),
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { status: "completed" },
      }),
    ],
  },
  {
    name: "完了の後に入力中へ戻し、矢を記録する",
    rejected: 0,
    operations: ({ round, d1 }) => [
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { status: "completed" },
      }),
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { status: "in_progress" },
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        endNumber: 6,
        shotNumber: 6,
      }),
    ],
  },
  {
    name: "記録のある距離の構成と的を変える",
    rejected: 1,
    operations: ({ d1 }) => [
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        endNumber: 6,
        shotNumber: 6,
      }),
      distanceUpdated({
        eventId: e(),
        distanceId: d1,
        changes: {
          config: {
            totalEnds: 3,
            arrowsPerEnd: 3,
            targetFaceId: VERTICAL_FACE,
          },
        },
      }),
    ],
  },
  {
    name: "削除した距離への矢と、削除したラウンドの変更",
    rejected: 2,
    operations: ({ round, d1, d2 }) =>
      [
        distanceDisabled(d2, e()),
        shotRecorded({ eventId: e(), distanceId: d2 }),
        shotRecorded({ eventId: e(), distanceId: d1 }),
        roundDisabled(e()),
        roundUpdated({
          eventId: e(),
          roundId: round,
          changes: { name: "削除の後" },
        }),
      ].map((op) =>
        op.type === "round.disabled" ? { ...op, roundId: round } : op,
      ),
  },
  {
    name: "構成の外のマスと、的に無い点数",
    rejected: 2,
    operations: ({ d1, d2 }) => [
      shotRecorded({
        eventId: e(),
        distanceId: d2,
        endNumber: 3,
        shotNumber: 1,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d2,
        scoreStr: "5",
        scoreInt: 5,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        scoreStr: "5",
        scoreInt: 5,
      }),
    ],
  },
];

// 変更を1件ずつ、今の送信の実装で送る。効いた変更は、サーバーが効かせた項目とともに返す。
async function sendOneByOne(
  database: RoundWriteDatabase,
  operations: readonly SyncOperation[],
) {
  const sender = createRoundSender(database);
  const confirmed: AppliedOperation[] = [];
  const failures: SendOutcome[] = [];
  let rejected = 0;
  for (const operation of operations) {
    const outcome = await sender.send([
      { eventId: operation.eventId, operation },
    ]);
    if (!outcome.ok) {
      failures.push(outcome);
      continue;
    }
    const [result] = outcome.results;
    if (!result.applied || result.hasRejectedFields) rejected += 1;
    if (result.applied) {
      confirmed.push({ operation, confirmedFields: result.appliedFields });
    }
  }
  return { confirmed, failures, rejected };
}

// 今の取得の実装。取得の手続き(オフライン、サインインの確認、時間の上限)は通さず、利用者の接続で問い合わせる。
function fetcherOf(database: RoundReadDatabase, userId: string) {
  return createRoundFetcher({
    database,
    content: {
      async fetchContent(run) {
        const outcome = await run({ userId } as never);
        if (outcome.status !== "ok") throw new Error(outcome.status);
        return { ...outcome, userId };
      },
    },
  });
}

// 今の取得の実装で読み直し、記録の所有者と同じ受理の手順で写しの表にする。
async function ruledTables(
  database: RoundReadDatabase,
  roundId: string,
  userId: string,
): Promise<RoundTables | null> {
  const fetcher = fetcherOf(database, userId);
  const fetched = await fetcher.round(roundId);
  if (fetched.status !== "ok") throw new Error(fetched.status);
  const accepted = acceptFetched(issueFetchTicket(undefined), {
    currentUser: userId,
    fetchedBy: userId,
    data: fetched.data,
  });
  return accepted?.base?.tables ?? null;
}

describe("規則の事例を、今の送信と取得の実装で今のDBに当てる", () => {
  let client: SupabaseClient<Database>;
  let userId: string;

  beforeAll(async () => {
    ({ client, userId } = await signedInClient());
  });

  it.each(EXAMPLES.map((example) => [example.name, example] as const))(
    "%s：端末の規則の予測と、DBが裁定した状態が一致する",
    async (_name, example) => {
      // Given
      const ids: Ids = {
        round: randomUUID(),
        d1: randomUUID(),
        d2: randomUUID(),
        d3: randomUUID(),
      };
      const first = created(ids, userId);
      const changes = example.operations(ids);
      const database = createDatabase<"rounds">(() => client);
      const faces = seedTargetFaces();
      const base = roundTablesFromCreated(first as never);

      // When
      const sent = await sendOneByOne(database, [first, ...changes]);
      const ruled = await ruledTables(database, ids.round, userId);
      const predicted = applyOperations(
        base,
        changes.map((operation) => ({ operation, confirmedFields: undefined })),
        faces,
      );
      const interpreted = applyOperations(base, sent.confirmed.slice(1), faces);

      // Then
      // 送信は失敗しない(DBの拒否は、変更ごとの結果で返る)。事例は、裁定の分かれる場面を含む。
      expect(sent.failures).toEqual([]);
      expect(sent.rejected).toBe(example.rejected);
      // 応答の読み方：サーバーが効かせた項目だけを効かせた予測は、裁定と一致する。
      expect(comparable(interpreted)).toEqual(comparable(ruled));
      // 規則の一致：確定を待たない端末の予測は、裁定と一致する。
      expect(comparable(predicted)).toEqual(comparable(ruled));
    },
  );
});

describe("一括の取得を、今のDBに当てる", () => {
  const newIds = (): Ids => ({
    round: randomUUID(),
    d1: randomUUID(),
    d2: randomUUID(),
    d3: randomUUID(),
  });

  it("利用者が所有者の入力中のラウンドの全てと、対象のうち利用者が所有者の削除していないラウンドを、削除していない距離とともに返す。対象が50件を超えても全てを返す", async () => {
    // Given
    const owner = await signedInClient();
    const other = await signedInClient();
    const database = createDatabase<"rounds">(() => owner.client);
    const inProgress = newIds();
    // 51件で、対象を最初の問い合わせ(入力中と並べる形)と2回目以降の問い合わせ(対象だけを渡す形)の両方に分ける。
    const completed = Array.from({ length: 51 }, newIds);
    const removed = newIds();
    const othersRound = newIds();
    const setup = await sendOneByOne(database, [
      created(inProgress, owner.userId),
      distanceDisabled(inProgress.d2, e()),
      ...completed.flatMap((ids) => [
        created(ids, owner.userId),
        roundUpdated({
          eventId: e(),
          roundId: ids.round,
          changes: { status: "completed" },
        }),
      ]),
      created(removed, owner.userId),
      { type: "round.disabled", eventId: e(), roundId: removed.round },
    ]);
    const othersSetup = await sendOneByOne(
      createDatabase<"rounds">(() => other.client),
      [created(othersRound, other.userId)],
    );
    const targets = [
      removed.round,
      ...completed.map((ids) => ids.round),
      othersRound.round,
    ];

    // When
    const result = await fetcherOf(database, owner.userId).rounds(targets);

    // Then
    expect([setup.rejected, othersSetup.rejected]).toEqual([0, 0]);
    if (result.status !== "ok") throw new Error(result.status);
    expect(result.data.map((round) => round.id).sort()).toEqual(
      [inProgress.round, ...completed.map((ids) => ids.round)].sort(),
    );
    const fetchedInProgress = result.data.find(
      (round) => round.id === inProgress.round,
    );
    expect(fetchedInProgress?.distances.map((d) => d.id)).toEqual([
      inProgress.d1,
    ]);
  });
});

describe("取得に含める招待コードを、今のDBに当てる", () => {
  it("所有者には、1つの取得でも一括の取得でも有効な招待コードと期限が返り、発行していなければnullで、所有者でない読み手には返らない", async () => {
    // Given
    const owner = await signedInClient();
    const other = await signedInClient();
    const database = createDatabase<"rounds">(() => owner.client);
    const withInvite: Ids = {
      round: randomUUID(),
      d1: randomUUID(),
      d2: randomUUID(),
      d3: randomUUID(),
    };
    const withoutInvite: Ids = {
      round: randomUUID(),
      d1: randomUUID(),
      d2: randomUUID(),
      d3: randomUUID(),
    };
    const setup = await sendOneByOne(database, [
      created(withInvite, owner.userId),
      created(withoutInvite, owner.userId),
    ]);
    // 招待コードの発行は、名前を決めた利用者だけができる。
    const named = await owner.client
      .from("users")
      .update({ name: "所有者" })
      .eq("id", owner.userId);
    const issued = await owner.client.rpc("issue_round_invite_code", {
      p_round_id: withInvite.round,
      p_valid_seconds: 3600,
    });
    const fetcher = fetcherOf(database, owner.userId);

    // When
    const single = await fetcher.round(withInvite.round);
    const bulk = await fetcher.rounds([]);
    const notIssued = await fetcher.round(withoutInvite.round);
    const asOther = await other.client
      .from("rounds")
      .select("id, invite:round_invites(code, expires_at)")
      .eq("id", withInvite.round);

    // Then
    expect(setup.rejected).toBe(0);
    expect(named.error).toBeNull();
    expect(issued.error).toBeNull();
    const [row] = issued.data as { code: string; expires_at: string }[];
    if (single.status !== "ok" || bulk.status !== "ok") throw new Error("取得");
    expect(single.data?.invite).toEqual(row);
    expect(
      bulk.data.find((round) => round.id === withInvite.round)?.invite,
    ).toEqual(row);
    expect(row.code).toMatch(/\S/);
    if (notIssued.status !== "ok") throw new Error(notIssued.status);
    expect(notIssued.data?.invite).toBeNull();
    expect(asOther.data).toEqual([]);
  });
});
