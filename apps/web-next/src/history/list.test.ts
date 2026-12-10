import { describe, expect, it } from "vitest";
import {
  distanceListItem,
  roundListItem,
} from "@/rounds/parts/card-items-test-helpers";
import {
  appendHistoryPage,
  type HistoryPage,
  historyPageOf,
  isDistanceListItem,
  isHistoryReturn,
  visibleItemsOf,
} from "./list";

const roundSummary = (id: string, overrides: object = {}) => ({
  id,
  name: id,
  date: "2026-09-16",
  format: "outdoor",
  bow_type: "recurve",
  total: 500,
  distances: [],
  owned: true,
  owner_names: [],
  ...overrides,
});

describe("historyPageOf: 削除できるか", () => {
  it.each([
    ["所有者が名前を決めていない自分だけ", true, [], true],
    ["所有者が自分だけ", true, ["わたなべ"], true],
    ["所有者が2人以上", true, ["わたなべ", "佐藤"], false],
    ["自分が所有者でない", false, ["佐藤"], false],
  ])(
    "%sのラウンドは、削除できるかを所有者から決める",
    (_name, owned, names, deletable) => {
      // Given
      const summary = roundSummary("round-1", { owned, owner_names: names });

      // When
      const [item] = historyPageOf({ rounds: [summary], after: null }).items;

      // Then
      expect(item).toMatchObject({ deletable });
    },
  );
});

describe("historyPageOf: ラウンド単位", () => {
  it("サーバーの応答の列を、画面の名前(roundDate、format、bowType、total、距離ごとの小計、owned、ownerNames)へ写す", () => {
    // Given
    const summary = roundSummary("round-2", {
      name: "午後練習",
      format: "indoor",
      bow_type: "compound",
      total: 640,
      distances: [
        { distance: 18, is_marked: true, total: 400 },
        { distance: null, is_marked: false, total: 240 },
      ],
      owned: false,
      owner_names: ["佐藤", "鈴木"],
    });

    // When
    const [item] = historyPageOf({ rounds: [summary], after: null }).items;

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

  it("サーバーの順のまま項目にし、サーバーが返した続きの位置をそのまま持つ", () => {
    // Given
    const after = { v1: -9500, v2: 0, created_at: "t", id: "a" };

    // When
    const page = historyPageOf({
      rounds: [roundSummary("b"), roundSummary("a")],
      after,
    });

    // Then
    expect(page.items.map((item) => item.id)).toEqual(["b", "a"]);
    expect(page.after).toBe(after);
  });
});

describe("historyPageOf: 距離単位", () => {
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
    const result = historyPageOf(page);

    // Then
    expect(result.items).toEqual([
      distanceListItem({
        id: "d-1",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        total: 300,
        ownerNames: ["d-1の所有者"],
      }),
      distanceListItem({
        id: "d-2",
        roundId: "r-1",
        name: "r-1の名前",
        roundDate: "2026-09-16",
        distance: null,
        isMarked: false,
        total: 300,
        ownerNames: ["d-2の所有者"],
      }),
    ]);
    expect(result.items.map(isDistanceListItem)).toEqual([true, true]);
  });
});

describe("appendHistoryPage", () => {
  const page = (ids: string[], after: string | null = null): HistoryPage => ({
    items: ids.map((id) => roundListItem({ id })),
    after,
  });

  it("次のページの項目を、取得済みの項目の後ろに連結し、続きの位置は次のページのものにする", () => {
    // Given
    const current = page(["a", "b"], "b");
    const next = page(["c", "d"], "d");

    // When
    const result = appendHistoryPage(current, next);

    // Then
    expect(result.items.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    expect(result.after).toBe("d");
  });

  it("IDが重なる項目は、先に出た方を残して2回出さない(R-D10)", () => {
    // Given
    const current = page(["a", "b"]);
    const next = page(["b", "c"]);
    next.items[0] = roundListItem({ id: "b", name: "後のページのb" });

    // When
    const result = appendHistoryPage(current, next);

    // Then
    expect(result.items).toEqual([
      roundListItem({ id: "a" }),
      roundListItem({ id: "b" }),
      roundListItem({ id: "c" }),
    ]);
  });
});

describe("visibleItemsOf", () => {
  const none = new Set<string>();

  it("端末で入力中のラウンドと、端末で削除したラウンドと、記憶の除くIDのラウンドを除き、サーバーの順を保つ(R-D8)", () => {
    // Given
    const items = ["a", "progress", "deleted", "excluded", "b"].map((id) =>
      roundListItem({ id }),
    );
    const local = {
      inProgress: [roundListItem({ id: "progress" })],
      deleted: new Set(["deleted"]),
    };

    // When
    const visible = visibleItemsOf(items, local, new Set(["excluded"]));

    // Then
    expect(visible.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("距離単位の項目は、属するラウンドのIDで除く", () => {
    // Given
    const items = [
      distanceListItem({ id: "d-1", roundId: "kept" }),
      distanceListItem({ id: "d-2", roundId: "progress" }),
      distanceListItem({ id: "d-3", roundId: "deleted" }),
    ];
    const local = {
      inProgress: [roundListItem({ id: "progress" })],
      deleted: new Set(["deleted"]),
    };

    // When
    const visible = visibleItemsOf(items, local, none);

    // Then
    expect(visible.map((item) => item.id)).toEqual(["d-1"]);
  });
});

describe("isHistoryReturn", () => {
  it.each([
    ["?return=1", true],
    ["return=1&x=2", true],
    ["", false],
    ["?return=0", false],
    ["?other=1", false],
  ])("検索部「%s」の戻りの印は%s", (search, marked) => {
    expect(isHistoryReturn(search)).toBe(marked);
  });
});
