// DBに当てる検査(規則の事例)。ローカルのSupabaseのデータのAPIに、利用者として当てる。`pnpm --filter web test:db`で走らせ、`pnpm test`では走らせない。
// 規則の事例：端末の変更の列を、今の送信の実装で送り、今の取得の実装で読み直した状態を、端末の規則の予測と比べる。
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/database-types";
import { createDatabase } from "@/server";
import { signedInClient } from "@/server/local-supabase-test-helpers";
import {
  type AppliedOperation,
  applyOperations,
  type RoundChanges,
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

// 端末の規則の予測と比べるための形。削除した行と、取得では得ない値(所有者の名前)を除き、並びをそろえる。
function comparable(tables: RoundTables | null) {
  if (!tables || tables.round.disabled) return null;
  const live = tables.distances.filter((d) => !d.disabled);
  const liveIds = new Set(live.map((d) => d.id));
  // ラウンドの行は、設定(区分・天気・風を含む)・状態と、種類・射数を含めて比べる(削除済みは上で除き、読むだけの印は所有者の自分では常に偽)。
  const { disabled: _disabled, readOnly: _readOnly, ...round } = tables.round;
  return {
    round,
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
  // 作成の操作。無ければ`created`。
  create?: (ids: Ids, userId: string) => SyncOperation;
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
    mode: "target",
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
        mode: "shots",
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
        mode: "shots",
      },
    ],
  });
}

// 近射の作成の操作。距離を持たない。
function createdBlankBale(ids: Ids, userId: string): SyncOperation {
  return roundCreated({
    eventId: randomUUID(),
    roundId: ids.round,
    format: "outdoor",
    bowType: "recurve",
    creatorUserId: userId,
    mode: "blank_bale",
    distances: [],
  } as never);
}

const e = () => randomUUID();

const outdoorConfig = (totalEnds: number) => ({
  totalEnds,
  arrowsPerEnd: 6,
  targetFaceId: OUTDOOR_FACE,
});
const distanceChange = (distanceId: string, changes: Record<string, unknown>) =>
  distanceUpdated({ eventId: e(), distanceId, changes } as never);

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
  {
    name: "小計の距離への切り替えと小計の入力、上限を超える小計、上限を超える構成、小計の距離への矢",
    rejected: 3,
    operations: ({ d1 }) => [
      distanceChange(d1, { mode: "total" }),
      distanceChange(d1, { total: 300 }),
      distanceChange(d1, { total: 361 }),
      distanceChange(d1, { config: outdoorConfig(5) }),
      distanceChange(d1, { config: outdoorConfig(4) }),
      shotRecorded({ eventId: e(), distanceId: d1 }),
    ],
  },
  {
    name: "矢のある距離の切り替えと戻し、切り替えの後の矢",
    rejected: 1,
    operations: ({ d1 }) => [
      shotRecorded({ eventId: e(), distanceId: d1, shotNumber: 1 }),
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
      distanceChange(d1, { mode: "total" }),
      shotRecorded({ eventId: e(), distanceId: d1, endNumber: 2 }),
      distanceChange(d1, { mode: "shots" }),
    ],
  },
  {
    name: "着弾位置のある記録、着弾位置のある上書き、同じ点数の着弾位置の無い上書き",
    rejected: 0,
    operations: ({ d1 }) => [
      // 余白のMは、絶対値の上限の内側の着弾位置を持てる。
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 1,
        scoreStr: "M",
        scoreInt: 0,
        x: -999.99,
        y: 12.34,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 2,
        scoreStr: "9",
        scoreInt: 9,
        x: 1.5,
        y: -6.07,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 2,
        scoreStr: "8",
        scoreInt: 8,
        x: -10.01,
        y: 9.2,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 3,
        scoreStr: "9",
        scoreInt: 9,
        x: 3,
        y: 4,
      }),
      shotRecorded({
        eventId: e(),
        distanceId: d1,
        shotNumber: 3,
        scoreStr: "9",
        scoreInt: 9,
      }),
    ],
  },
  {
    name: "近射の射数(後勝ち)",
    rejected: 0,
    create: createdBlankBale,
    operations: ({ round }) => [
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { arrowCount: 10 },
      } as never),
      roundUpdated({
        eventId: e(),
        roundId: round,
        changes: { arrowCount: 25 },
      } as never),
    ],
  },
  {
    name: "区分・天気・風の設定、キーの無い変更、未設定へ戻す",
    rejected: 0,
    operations: ({ round }) => {
      const steps: RoundChanges[] = [
        { category: "practice", weather: "sunny", wind: "calm" },
        { weather: "cloudy", wind: "weak" },
        { weather: "light_rain", wind: "medium" },
        { weather: "rain", wind: "strong" },
        { category: "match", weather: "snow" },
        { name: "名前だけ" },
        { weather: null },
        { category: "match" },
      ];
      return steps.map((changes) =>
        roundUpdated({ eventId: e(), roundId: round, changes }),
      );
    },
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
      const first = (example.create ?? created)(ids, userId);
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
  it("所有者には、1つの取得でも一括の取得でも有効な招待コードと期限が返り、発行していなければnullで", async () => {
    // Given
    const owner = await signedInClient();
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
  });
});
