import { describe, expect, it } from "vitest";
import { createHistoryPagesMemory } from "./history-pages-memory";

// 公開の契約(記憶の書き込み)の引数から、表示の記憶の型を得る。
type HistoryPagesSnapshot = Parameters<
  ReturnType<typeof createHistoryPagesMemory>["write"]
>[0];

const snapshot = (id: string): HistoryPagesSnapshot => ({
  list: {
    items: [
      {
        id,
        name: id,
        roundDate: "2026-09-15",
        format: "outdoor",
        bowType: "recurve",
        total: 500,
        distances: [{ distance: 70, isMarked: true, total: 500 }],
        owned: true,
        deletable: true,
        ownerNames: ["佐藤"],
      },
    ],
    after: id,
    deleted: new Set(),
  },
  people: { selfId: "user-1", teams: [] },
  scrollTop: 120,
});

describe("createHistoryPagesMemory", () => {
  it("書いた内容を読める", () => {
    // Given
    const memory = createHistoryPagesMemory();

    // When
    memory.write(snapshot("a"));

    // Then
    expect(memory.read()).toEqual(snapshot("a"));
  });

  it("何も書いていないときは、読むとnullを返す", () => {
    // Given
    const memory = createHistoryPagesMemory();

    // When
    const read = memory.read();

    // Then
    expect(read).toBeNull();
  });

  it("消すと、読むとnullを返す", () => {
    // Given
    const memory = createHistoryPagesMemory();
    memory.write(snapshot("a"));

    // When
    memory.clear();

    // Then
    expect(memory.read()).toBeNull();
  });
});
