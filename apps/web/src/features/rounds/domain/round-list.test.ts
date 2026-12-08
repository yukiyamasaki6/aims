import { describe, expect, it } from "vitest";
import {
  appendRoundsList,
  type DistanceListItem,
  deletedRoundIdsOf,
  isDistanceListItem,
  isRoundListItem,
  type LoadedRoundsList,
  localRoundsList,
  type RoundListItem,
  roundIdOfItem,
  roundsPageOf,
  type ServerHistoryPage,
} from "./round-list";
import {
  distanceDisabled,
  roundBase,
  roundCreated,
  roundDisabled,
  shotCleared,
  shotRecorded,
} from "./round-op-test-helpers";

// 公開の契約(履歴の1ページ)から、履歴の1件の型を得る。
type ServerRoundSummary = Extract<
  ServerHistoryPage,
  { rounds: unknown }
>["rounds"][number];

const pending = (operation: ReturnType<typeof roundDisabled>) => ({
  operation,
  confirmedFields: undefined,
});

describe("deletedRoundIdsOf", () => {
  it("削除の操作を持つラウンドのIDを、確定の有無によらず返す", () => {
    // Given
    const snapshots = new Map([
      [
        "r-unsent",
        { base: undefined, operations: [pending(roundDisabled("e1"))] },
      ],
      [
        "r-confirmed",
        {
          base: undefined,
          operations: [
            { operation: roundDisabled("e2"), confirmedFields: null },
          ],
        },
      ],
      ["r-alive", { base: undefined, operations: [pending(roundCreated())] }],
    ]);

    // When
    const deleted = deletedRoundIdsOf(snapshots);

    // Then
    expect([...deleted]).toEqual(["r-unsent", "r-confirmed"]);
  });
});

describe("localRoundsList", () => {
  it("入力中のラウンドだけを、名前と日付と合計点で返し、完了済み・削除済み・基準のないラウンドを含めない", () => {
    // Given
    const snapshots = new Map([
      [
        "r-active",
        {
          base: roundBase({ name: "午前" }),
          operations: [],
        },
      ],
      [
        "r-done",
        {
          base: roundBase({ status: "completed" }),
          operations: [],
        },
      ],
      [
        "r-deleted",
        { base: undefined, operations: [pending(roundDisabled())] },
      ],
      ["r-empty", { base: undefined, operations: [] }],
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress).toEqual([
      {
        id: "r-active",
        name: "午前",
        roundDate: "2026-09-15",
        format: "outdoor",
        bowType: "recurve",
        total: 0,
        distances: [],
        owned: true,
        deletable: true,
        ownerNames: [],
      },
    ]);
  });

  it("読むだけの入力中のラウンドを含めない", () => {
    // Given
    const owned = roundBase({ name: "自分" });
    const teammate = roundBase({ name: "仲間" });
    const snapshots = new Map([
      [
        "r-owned",
        {
          base: owned,
          operations: [],
        },
      ],
      [
        "r-teammate",
        {
          base: {
            ...teammate,
            tables: {
              ...teammate.tables,
              owners: [
                { user_id: "user-other", shooter_number: 1, name: "佐藤" },
              ],
              round: { ...teammate.tables.round, readOnly: true },
            },
          },
          operations: [],
        },
      ],
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress.map((item) => item.id)).toEqual(["r-owned"]);
  });

  it.each([
    ["1人", 1, true],
    ["2人", 2, false],
  ])(
    "端末の記録の所有者が%sなら、削除できるかを%sにする",
    (_name, count, deletable) => {
      // Given
      const owners = [
        { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
        { user_id: "user-2", shooter_number: 2, name: "佐藤" },
      ].slice(0, count);
      const snapshots = new Map([
        [
          "r-1",
          {
            base: roundBase({ owners }),
            operations: [],
          },
        ],
      ]);

      // When
      const { inProgress } = localRoundsList(snapshots);

      // Then
      expect(inProgress.map((item) => item.deletable)).toEqual([deletable]);
    },
  );

  it("作成が未確定で記録した矢の点数を、合計に含める", () => {
    // Given
    const snapshots = new Map([
      [
        "round-1",
        {
          base: undefined,
          operations: [
            pending(roundCreated({ name: "新規" })),
            pending(shotRecorded({ scoreStr: "10", scoreInt: 10 })),
            pending(
              shotRecorded({
                eventId: "e-2",
                shotNumber: 2,
                scoreStr: "9",
                scoreInt: 9,
              }),
            ),
          ],
        },
      ],
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress).toEqual([
      {
        id: "round-1",
        name: "新規",
        roundDate: "2026-09-29",
        format: "indoor",
        bowType: "compound",
        total: 19,
        distances: [{ distance: 18, isMarked: true, total: 19 }],
        owned: true,
        deletable: true,
        ownerNames: [],
      },
    ]);
  });
});

describe("localRoundsList: 距離ごとの小計", () => {
  const distanceOf = (
    id: string,
    positionKey: string,
    distance: number,
    isMarked = true,
  ) => ({
    eventId: `e-created-${id}`,
    id,
    positionKey,
    distance,
    isMarked,
    totalEnds: 10,
    arrowsPerEnd: 3,
    targetFaceId: "face-1",
  });
  const shot = (shotNumber: number, distanceId: string, score: number) =>
    pending(
      shotRecorded({
        eventId: `e-${shotNumber}-${distanceId}`,
        shotNumber,
        distanceId,
        scoreStr: String(score),
        scoreInt: score,
      }),
    );
  const snapshotOf = (operations: ReturnType<typeof pending>[]) =>
    new Map([["round-1", { base: undefined, operations }]]);

  it("距離を射つ順に並べ、距離ごとの小計と、その和の合計点を返す。矢のない距離の小計は0にする", () => {
    // Given
    // 作成時の並びでなく、射つ順(位置のキー)で並ぶことを見分けるため、位置のキーを作成の順と逆にする。
    const snapshots = snapshotOf([
      pending(
        roundCreated({
          distances: [
            distanceOf("d-late", "b", 50),
            distanceOf("d-first", "a", 70, false),
            distanceOf("d-empty", "c", 30),
          ],
        }),
      ),
      shot(1, "d-late", 9),
      shot(2, "d-first", 10),
      shot(3, "d-first", 8),
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress[0]?.distances).toEqual([
      { distance: 70, isMarked: false, total: 18 },
      { distance: 50, isMarked: true, total: 9 },
      { distance: 30, isMarked: true, total: 0 },
    ]);
    expect(inProgress[0]?.total).toBe(27);
  });

  it("無効にした距離と、消した矢を、距離にも小計にも合計にも含めない", () => {
    // Given
    const snapshots = snapshotOf([
      pending(
        roundCreated({
          distances: [distanceOf("d-1", "a", 70), distanceOf("d-2", "b", 50)],
        }),
      ),
      shot(1, "d-1", 10),
      shot(2, "d-1", 9),
      shot(3, "d-2", 8),
      pending(
        shotCleared({ eventId: "e-clear", shotNumber: 2, distanceId: "d-1" }),
      ),
      pending(distanceDisabled("d-2")),
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress[0]?.distances).toEqual([
      { distance: 70, isMarked: true, total: 10 },
    ]);
    expect(inProgress[0]?.total).toBe(10);
  });
});

describe("localRoundsList: 的に無い点数", () => {
  it("未送信の矢の点数が距離の的に無い点数でも、合計に含める(一覧は的を読まない)", () => {
    // Given
    const snapshots = new Map([
      [
        "round-1",
        {
          base: undefined,
          operations: [
            pending(roundCreated({ name: "新規" })),
            pending(shotRecorded({ scoreStr: "7", scoreInt: 7 })),
            pending(
              shotRecorded({
                eventId: "e-2",
                shotNumber: 2,
                scoreStr: "10",
                scoreInt: 10,
              }),
            ),
          ],
        },
      ],
    ]);

    // When
    const { inProgress } = localRoundsList(snapshots);

    // Then
    expect(inProgress).toEqual([
      {
        id: "round-1",
        name: "新規",
        roundDate: "2026-09-29",
        format: "indoor",
        bowType: "compound",
        total: 17,
        distances: [{ distance: 18, isMarked: true, total: 17 }],
        owned: true,
        deletable: true,
        ownerNames: [],
      },
    ]);
  });
});

describe("roundsPageOf: 削除できるか", () => {
  it.each([
    ["所有者が名前を決めていない自分だけ", true, [], true],
    ["所有者が自分だけ", true, ["わたなべ"], true],
    ["所有者が2人以上", true, ["わたなべ", "佐藤"], false],
    ["自分が所有者でない", false, ["佐藤"], false],
  ])(
    "%sのラウンドは、削除できるかを所有者から決める",
    (_name, owned, names, deletable) => {
      // Given
      const summary = {
        id: "round-1",
        name: "午前練習",
        date: "2026-09-15",
        format: "outdoor",
        bow_type: "recurve",
        total: 0,
        distances: [],
        owned,
        owner_names: names,
      };

      // When
      const [item] = roundsPageOf({ rounds: [summary], after: null }).items;

      // Then
      expect(item).toMatchObject({ deletable });
    },
  );
});

describe("roundsPageOf: ラウンド単位の項目", () => {
  it("サーバーの応答の列を、画面の名前(roundDate、format、bowType、total、距離ごとの小計、owned、ownerNames)へ写す", () => {
    // Given
    const summary: ServerRoundSummary = {
      id: "round-2",
      name: "午後練習",
      date: "2026-09-16",
      format: "indoor",
      bow_type: "compound",
      total: 640,
      distances: [
        { distance: 18, is_marked: true, total: 400 },
        { distance: null, is_marked: false, total: 240 },
      ],
      owned: false,
      owner_names: ["佐藤", "鈴木"],
    };

    // When
    const [item] = roundsPageOf({ rounds: [summary], after: null }).items;

    // Then
    expect(item).toEqual({
      id: "round-2",
      name: "午後練習",
      roundDate: "2026-09-16",
      format: "indoor",
      bowType: "compound",
      total: 640,
      distances: [
        { distance: 18, isMarked: true, total: 400 },
        { distance: null, isMarked: false, total: 240 },
      ],
      owned: false,
      deletable: false,
      ownerNames: ["佐藤", "鈴木"],
    });
  });
});

describe("roundsPageOf", () => {
  const summary = (id: string): ServerRoundSummary => ({
    id,
    name: id,
    date: "2026-09-16",
    format: "outdoor",
    bow_type: "recurve",
    total: 500,
    distances: [],
    owned: true,
    owner_names: [],
  });

  it("サーバーの順のまま項目にし、サーバーが返した続きの位置をそのまま持ち、続きがあるとする", () => {
    // Given
    const after = { v1: -9500, v2: 0, created_at: "t", id: "a" };
    const page = { rounds: [summary("b"), summary("a")], after };

    // When
    const result = roundsPageOf(page);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["b", "a"]);
    expect(result.hasMore).toBe(true);
    expect(result.after).toBe(after);
  });

  it("続きの位置がnullのページは、続きが無いとする", () => {
    // Given
    const page = { rounds: [], after: null };

    // When
    const result = roundsPageOf(page);

    // Then
    expect(result).toEqual({ items: [], hasMore: false, after: null });
  });
});

describe("roundsPageOf: 距離単位", () => {
  const summary = (id: string, roundId: string, distance: number | null) => ({
    id,
    round_id: roundId,
    name: `${roundId}の名前`,
    date: "2026-09-16",
    format: "outdoor",
    bow_type: "recurve",
    distance,
    is_marked: distance !== null,
    total: 300,
    owner_names: [`${id}の所有者`],
  });

  it("サーバーの応答の列を画面の名前へ写し、距離がnullならnullのまま写す", () => {
    // Given
    const page = {
      distances: [summary("d-1", "r-1", 50), summary("d-2", "r-1", null)],
      after: null,
    };

    // When
    const result = roundsPageOf(page);

    // Then
    expect(result.items).toEqual([
      {
        id: "d-1",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        format: "outdoor",
        bowType: "recurve",
        distance: 50,
        isMarked: true,
        total: 300,
        ownerNames: ["d-1の所有者"],
      },
      {
        id: "d-2",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        format: "outdoor",
        bowType: "recurve",
        distance: null,
        isMarked: false,
        total: 300,
        ownerNames: ["d-2の所有者"],
      },
    ]);
  });

  it("サーバーの順のまま項目にし、サーバーが返した続きの位置をそのまま持つ", () => {
    // Given
    const after = { id: "d-3", round_id: "r-1", position_key: "a0" };
    const page = {
      distances: [summary("d-9", "r-2", 30), summary("d-3", "r-1", 50)],
      after,
    };

    // When
    const result = roundsPageOf(page);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["d-9", "d-3"]);
    expect(result.hasMore).toBe(true);
    expect(result.after).toBe(after);
  });

  it("続きの位置がnullのページは、続きが無いとする", () => {
    // Given
    const page = { distances: [], after: null };

    // When
    const result = roundsPageOf(page);

    // Then
    expect(result).toEqual({ items: [], hasMore: false, after: null });
  });
});

const entry = (id: string): RoundListItem => ({
  id,
  name: id,
  roundDate: "2026-09-16",
  format: "outdoor",
  bowType: "recurve",
  total: 500,
  distances: [{ distance: 70, isMarked: true, total: 500 }],
  owned: true,
  deletable: true,
  ownerNames: [],
});
const distanceEntry = (id: string, roundId: string): DistanceListItem => ({
  id,
  roundId,
  name: id,
  roundDate: "2026-09-16",
  format: "outdoor",
  bowType: "recurve",
  distance: 50,
  isMarked: true,
  total: 500,
  ownerNames: [],
});

describe("roundIdOfItem", () => {
  it("距離単位の項目は属するラウンドのID、ラウンド単位の項目は自身のIDを返す", () => {
    // Given
    const roundItem = entry("r-1");
    const distanceItem = distanceEntry("d-1", "r-2");

    // When
    const ids = [roundIdOfItem(roundItem), roundIdOfItem(distanceItem)];

    // Then
    expect(ids).toEqual(["r-1", "r-2"]);
  });

  it("項目の種類を、距離単位とラウンド単位で見分ける", () => {
    // Given
    const items = [entry("r-1"), distanceEntry("d-1", "r-2")];

    // When
    const kinds = items.map((item) => [
      isRoundListItem(item),
      isDistanceListItem(item),
    ]);

    // Then
    expect(kinds).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});

describe("appendRoundsList", () => {
  const loaded = (
    ids: string[],
    overrides: Partial<LoadedRoundsList> = {},
  ): LoadedRoundsList => ({
    items: ids.map(entry),
    hasMore: true,
    after: ids.at(-1) ?? null,
    deleted: new Set(),
    ...overrides,
  });

  it("次のページの項目を、取得済みの項目の後ろに連結する", () => {
    // Given
    const current = loaded(["a", "b"]);
    const next = loaded(["c", "d"]);

    // When
    const result = appendRoundsList(current, next);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("IDが重なる項目は、先に出た方を残して2回出さない", () => {
    // Given
    const current = loaded(["a", "b"]);
    const next = loaded(["b", "c"]);
    next.items[0] = { ...entry("b"), name: "後のページのb" };

    // When
    const result = appendRoundsList(current, next);

    // Then
    expect(result.items).toEqual([entry("a"), entry("b"), entry("c")]);
  });

  it("続きの有無と位置は新しいページのものにし、削除済みのIDは和にする", () => {
    // Given
    const current = loaded(["a"], { deleted: new Set(["x"]) });
    const next = loaded(["b"], {
      hasMore: false,
      after: "b",
      deleted: new Set(["y"]),
    });

    // When
    const result = appendRoundsList(current, next);

    // Then
    expect(result.hasMore).toBe(false);
    expect(result.after).toBe("b");
    expect([...result.deleted].sort()).toEqual(["x", "y"]);
  });

  it("距離単位では、距離のIDが重なる項目は先に出た方を残し、同じラウンドの別の距離は残す", () => {
    // Given
    const distance = distanceEntry;
    const current: LoadedRoundsList = {
      ...loaded([]),
      items: [distance("d-1", "r-1"), distance("d-2", "r-1")],
    };
    const next: LoadedRoundsList = {
      ...loaded([]),
      items: [distance("d-2", "r-1"), distance("d-3", "r-1")],
    };

    // When
    const result = appendRoundsList(current, next);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["d-1", "d-2", "d-3"]);
  });

  it("空のページを連結しても、取得済みの項目は変わらない", () => {
    // Given
    const current = loaded(["a", "b"]);
    const next = loaded([], { hasMore: false, after: null });

    // When
    const result = appendRoundsList(current, next);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["a", "b"]);
    expect(result.hasMore).toBe(false);
  });
});
