import { describe, expect, it } from "vitest";
import { type Preset, presetDistancesInOrder } from ".";

function preset(
  id: string,
  distances: { position_key: string; distance: number | null }[],
): Preset {
  return {
    id,
    name: id,
    format: "outdoor",
    bow_type: "recurve",
    preset_distances: distances.map((d, index) => ({
      id: `${id}-distance-${index}`,
      position_key: d.position_key,
      distance: d.distance,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      target_faces: { size: 122, target_face_spots: [] },
    })),
  };
}

describe("presetDistancesInOrder", () => {
  const unordered = preset("p", [
    { position_key: "1-2", distance: 50 },
    { position_key: "1-1", distance: 70 },
  ]);

  it("距離を位置の順に並べる", () => {
    // Given

    // When
    const distances = presetDistancesInOrder(unordered);

    // Then
    expect(distances.map((d) => d.position_key)).toEqual(["1-1", "1-2"]);
  });

  it("位置キーが同じ距離は、IDの順に並べる", () => {
    // Given
    const tied = preset("p", [
      { position_key: "1-1", distance: 50 },
      { position_key: "1-1", distance: 70 },
    ]);
    tied.preset_distances.reverse();

    // When
    const distances = presetDistancesInOrder(tied);

    // Then
    expect(distances.map((d) => d.id)).toEqual([
      "p-distance-0",
      "p-distance-1",
    ]);
  });

  it("元の配列を並べ替えない", () => {
    // Given

    // When
    presetDistancesInOrder(unordered);

    // Then
    expect(unordered.preset_distances.map((d) => d.position_key)).toEqual([
      "1-2",
      "1-1",
    ]);
  });
});
