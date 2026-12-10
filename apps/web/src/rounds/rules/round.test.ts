import { describe, expect, it } from "vitest";
import { compareDistancePosition, type Distance, nextPositionKey } from ".";
import { comparePositionKey } from "./round";

function distance(id: string, positionKey: string): Distance {
  return {
    id,
    position_key: positionKey,
    distance: 30,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: "face-1",
    is_marked: true,
  };
}

describe("comparePositionKey", () => {
  it("position_keyの辞書順で並べる", () => {
    expect(comparePositionKey("a", "z", "b", "a")).toBeLessThan(0);
  });

  it("position_keyの辞書順が逆の場合も正しく並べる", () => {
    expect(comparePositionKey("b", "a", "a", "z")).toBeGreaterThan(0);
  });

  it("position_keyが同じ場合はIDで順序を確定する", () => {
    expect(comparePositionKey("a", "1", "a", "2")).toBeLessThan(0);
  });

  it("position_keyが同じでIDの順序が逆の場合も正しく並べる", () => {
    expect(comparePositionKey("a", "2", "a", "1")).toBeGreaterThan(0);
  });

  it("position_key・ID共に同じ場合は0を返す", () => {
    expect(comparePositionKey("a", "1", "a", "1")).toBe(0);
  });
});

describe("nextPositionKey", () => {
  it("最後の文字を1つ進める", () => {
    expect(nextPositionKey("a")).toBe("b");
    expect(nextPositionKey("ay")).toBe("az");
  });

  it("最後の文字がzなら、aを足す", () => {
    expect(nextPositionKey("z")).toBe("za");
    expect(nextPositionKey("az")).toBe("aza");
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
