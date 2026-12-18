import { describe, expect, it } from "vitest";
import { compareDistancePosition, type Distance, nextPositionKey } from ".";

function distance(id: string, positionKey: string): Distance {
  return {
    id,
    position_key: positionKey,
    distance: 30,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: "face-1",
    is_marked: true,
    mode: "shots",
    total: null,
  };
}

describe("nextPositionKey", () => {
  it("最後の文字を1つ進める", () => {
    // Given
    const keys = ["a", "ay"];

    // When
    const next = keys.map(nextPositionKey);

    // Then
    expect(next).toEqual(["b", "az"]);
  });

  it("最後の文字がzなら、aを足す", () => {
    // Given
    const keys = ["z", "az"];

    // When
    const next = keys.map(nextPositionKey);

    // Then
    expect(next).toEqual(["za", "aza"]);
  });
});

describe("compareDistancePosition", () => {
  it("position_keyの順に並べ、同じposition_keyではidの順に並べる", () => {
    // Given

    // When
    const distances = [
      distance("d-2", "b"),
      distance("d-3", "a"),
      distance("d-1", "b"),
    ];
    const ids = [...distances].sort(compareDistancePosition).map((d) => d.id);

    // Then
    expect(ids).toEqual(["d-3", "d-1", "d-2"]);
  });
});
