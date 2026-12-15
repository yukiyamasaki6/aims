import { describe, expect, it } from "vitest";
import {
  distanceListItem,
  roundListItem,
} from "@/rounds/parts/card-items-test-helpers";
import { visibleItemsOf } from "./list";

describe("visibleItemsOf", () => {
  it("端末で入力中のラウンドと、このタブで削除したラウンドを除き、サーバーの順を保つ", () => {
    // Given
    const items = ["a", "progress", "deleted", "b"].map((id) =>
      roundListItem({ id }),
    );
    const local = {
      inProgress: [roundListItem({ id: "progress" })],
      deleted: new Set(["deleted"]),
    };

    // When
    const visible = visibleItemsOf(items, local);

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
    const visible = visibleItemsOf(items, local);

    // Then
    expect(visible.map((item) => item.id)).toEqual(["d-1"]);
  });
});
