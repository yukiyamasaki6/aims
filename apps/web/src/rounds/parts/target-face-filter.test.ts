import { describe, expect, it } from "vitest";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import {
  FILTER_ALL,
  filterTargetFaces,
  lookupTargetFace,
} from "./target-face-filter";

describe("filterTargetFaces", () => {
  const outdoorRecurve = {
    id: "outdoor-recurve",
    format: "outdoor",
    bow_type: ["recurve", "compound"],
  };
  const outdoorCompound = {
    id: "outdoor-compound",
    format: "outdoor",
    bow_type: ["compound"],
  };
  const indoorRecurve = {
    id: "indoor-recurve",
    format: "indoor",
    bow_type: ["recurve"],
  };
  const faces = [outdoorRecurve, outdoorCompound, indoorRecurve];

  function idsOf(filtered: { id: string }[]) {
    return filtered.map((f) => f.id);
  }

  describe("種別・弓種を指定した場合", () => {
    it("種別が一致し、弓種を含む的だけを返す", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, "outdoor", "recurve");

      // Then
      expect(idsOf(filtered)).toEqual(["outdoor-recurve"]);
    });

    it("弓種は、的が対応する弓種のどれかに含まれていればよい", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, "outdoor", "compound");

      // Then
      expect(idsOf(filtered)).toEqual(["outdoor-recurve", "outdoor-compound"]);
    });

    it("条件に合う的がなければ空になる", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, "field", "barebow");

      // Then
      expect(filtered).toEqual([]);
    });
  });

  describe("「すべて」を指定した場合", () => {
    it("種別が「すべて」なら弓種だけで絞り込む", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, FILTER_ALL, "recurve");

      // Then
      expect(idsOf(filtered)).toEqual(["outdoor-recurve", "indoor-recurve"]);
    });

    it("弓種が「すべて」なら種別だけで絞り込む", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, "outdoor", FILTER_ALL);

      // Then
      expect(idsOf(filtered)).toEqual(["outdoor-recurve", "outdoor-compound"]);
    });

    it("両方が「すべて」なら全件を返す", () => {
      // Given
      // When
      const filtered = filterTargetFaces(faces, FILTER_ALL, FILTER_ALL);

      // Then
      expect(idsOf(filtered)).toEqual([
        "outdoor-recurve",
        "outdoor-compound",
        "indoor-recurve",
      ]);
    });
  });
});

describe("lookupTargetFace", () => {
  it('一覧にidが無ければ"missing"を返す(空の一覧を含む)', () => {
    // Given
    const faces = [seedTargetFace("A1"), seedTargetFace("A2")];

    // When
    const absent = lookupTargetFace(faces, "unknown");
    const empty = lookupTargetFace([], faces[0].id);

    // Then
    expect(absent).toBe("missing");
    expect(empty).toBe("missing");
  });

  it("一覧にidがあれば、その的を返す", () => {
    // Given
    const faces = [seedTargetFace("A1"), seedTargetFace("A2")];

    // When
    const found = lookupTargetFace(faces, faces[1].id);

    // Then
    expect(found).toBe(faces[1]);
  });
});
