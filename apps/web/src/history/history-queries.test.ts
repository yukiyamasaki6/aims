import { describe, expect, it, vi } from "vitest";
import type { DbResponse } from "@/server";
import { createHistoryQueries, type HistoryDatabase } from "./history-queries";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";

const OK: DbResponse = {
  data: { rounds: [], after: null },
  error: null,
  status: 200,
};

function setup(response: DbResponse = OK) {
  const rpc = vi.fn(async () => response);
  const queries = createHistoryQueries({ rpc } as unknown as HistoryDatabase);
  const calls = () =>
    rpc.mock.calls.map(([name, args]: unknown[]) => ({ name, args }));
  return { queries, rpc, calls };
}

const faceId = "a1000000-0000-0000-0000-000000000001";
const after = { v1: -9500, v2: 0, created_at: "t", id: "round-9" };
// 全項目を指定した条件。ラウンド構成と距離の指定の両方を持ち、チームの利用者を選んでいる。
const specified: HistoryInput = {
  unit: "round",
  dateDirection: "asc",
  scoreDirection: "desc",
  format: "indoor",
  bowType: "compound",
  dateFrom: "2026-05-01",
  dateTo: "2026-05-31",
  distances: [
    { distance: 50, targetFaceId: faceId },
    { distance: 30, targetFaceId: null },
  ],
  distanceRow: { distance: 70, targetFaceId: faceId },
  teamId: "team-1",
  ownerIds: ["owner-1", "owner-2"],
};
// 単位によらない条件の引数。一覧と出力で同じである。
const commonArgs = {
  p_owner_ids: ["owner-1", "owner-2"],
  p_date_direction: "asc",
  p_score_direction: "desc",
  p_format: "indoor",
  p_bow_type: "compound",
  p_date_from: "2026-05-01",
  p_date_to: "2026-05-31",
};
const roundDistances = [
  { distance: 50, target_face_id: faceId },
  { distance: 30, target_face_id: null },
];

describe("page", () => {
  it("ラウンド単位は、rounds_listを、共通の条件、射つ順のラウンド構成、続きの位置、50件で1回呼び、距離の指定は送らない", async () => {
    // Given
    const rig = setup();

    // When
    await rig.queries.page({ input: specified, userId: "user-1", after });

    // Then
    expect(rig.calls()).toEqual([
      {
        name: "rounds_list",
        args: {
          ...commonArgs,
          p_after: after,
          p_limit: 50,
          p_distances: roundDistances,
        },
      },
    ]);
  });

  it("距離単位は、distances_listを、共通の条件、距離の指定、続きの位置、50件で1回呼び、ラウンド構成は送らない", async () => {
    // Given
    const rig = setup();

    // When
    await rig.queries.page({
      input: { ...specified, unit: "distance" },
      userId: "user-1",
      after,
    });

    // Then
    expect(rig.calls()).toEqual([
      {
        name: "distances_list",
        args: {
          ...commonArgs,
          p_after: after,
          p_limit: 50,
          p_distance: { distance: 70, target_face_id: faceId },
        },
      },
    ]);
  });

  it.each([
    ["round", { p_distances: null }],
    ["distance", { p_distance: null }],
  ] as const)(
    "単位が%sで指定の無い条件と先頭のページの位置はnullで渡し、チームを選んでいなければ自分だけを送る",
    async (unit, distanceArg) => {
      // Given
      const rig = setup();

      // When
      await rig.queries.page({
        input: { ...DEFAULT_HISTORY_INPUT, unit },
        userId: "user-1",
        after: null,
      });

      // Then
      expect(rig.calls()[0].args).toEqual({
        p_owner_ids: ["user-1"],
        p_date_direction: "desc",
        p_score_direction: null,
        p_format: null,
        p_bow_type: null,
        p_date_from: null,
        p_date_to: null,
        p_after: null,
        p_limit: 50,
        ...distanceArg,
      });
    },
  );

  it("応答のページをそのまま返し、失敗は結果の種類に写す", async () => {
    // Given
    const ok = setup();
    const failed = setup({ data: null, error: { message: "x" }, status: 500 });

    // When
    const results = await Promise.all(
      [ok, failed].map((rig) =>
        rig.queries.page({ input: specified, userId: "user-1", after: null }),
      ),
    );

    // Then
    expect(results).toEqual([
      { status: "ok", data: OK.data },
      { status: "failed" },
    ]);
  });
});

describe("exportPage", () => {
  it("ラウンド単位は、rounds_exportを、一覧と同じ共通の条件とラウンド構成と件数で呼ぶ", async () => {
    // Given
    const rig = setup();

    // When
    await rig.queries.exportPage({
      input: specified,
      userId: "user-1",
      ids: null,
      size: 500,
    });

    // Then
    expect(rig.calls()).toEqual([
      {
        name: "rounds_export",
        args: {
          ...commonArgs,
          p_distances: roundDistances,
          p_ids: null,
          p_limit: 500,
        },
      },
    ]);
  });

  it("距離単位の表示中も、rounds_exportを、共通の条件だけで(ラウンド構成も距離の指定も送らずに)呼ぶ", async () => {
    // Given
    const rig = setup();

    // When
    await rig.queries.exportPage({
      input: { ...specified, unit: "distance" },
      userId: "user-1",
      ids: null,
      size: 500,
    });

    // Then
    expect(rig.calls()).toEqual([
      {
        name: "rounds_export",
        args: { ...commonArgs, p_distances: null, p_ids: null, p_limit: 500 },
      },
    ]);
  });

  it("一覧と出力は、同じ条件の値から同じ共通の引数を作る", async () => {
    // Given
    const rig = setup();
    const input = { ...specified, teamId: null };

    // When
    await rig.queries.page({ input, userId: "user-1", after: null });
    await rig.queries.exportPage({
      input,
      userId: "user-1",
      ids: null,
      size: 500,
    });

    // Then
    const [list, exported] = rig
      .calls()
      .map(({ args }) => args as Record<string, unknown>);
    for (const key of Object.keys(commonArgs)) {
      expect(exported[key]).toEqual(list[key]);
    }
    expect(list.p_owner_ids).toEqual(["user-1"]);
  });

  it("続きは指定したIDを順のまま渡し、応答の1回分を返す", async () => {
    // Given
    const data = { ids: [], items: [] };
    const rig = setup({ data, error: null, status: 200 });
    const ids = ["id-3", "id-1", "id-2"];

    // When
    const result = await rig.queries.exportPage({
      input: DEFAULT_HISTORY_INPUT,
      userId: "user-1",
      ids,
      size: 500,
    });

    // Then
    expect((rig.calls()[0].args as { p_ids: unknown }).p_ids).toEqual(ids);
    expect(result).toEqual({ status: "ok", data });
  });

  it("失敗は結果の種類に写す", async () => {
    // Given
    const rig = setup({ data: null, error: { message: "x" }, status: 0 });

    // When
    const result = await rig.queries.exportPage({
      input: DEFAULT_HISTORY_INPUT,
      userId: "user-1",
      ids: null,
      size: 500,
    });

    // Then
    expect(result).toEqual({ status: "comm-failure" });
  });
});
