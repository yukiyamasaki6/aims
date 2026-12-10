import { describe, expect, it } from "vitest";
import {
  changesDistanceStructure,
  type Distance,
  distanceChangesOf,
  distanceDisabledOperation,
  distanceToAdd,
  distanceUpdatedOperation,
  type Preset,
  type RoundConfig,
  roundChangesOf,
  roundCreatedOperation,
  roundDisabledOperation,
  roundUpdatedOperation,
  type Shot,
  shotOperation,
  shotValueAt,
  statusOperation,
} from ".";

const distanceA: Distance = {
  id: "d-a",
  position_key: "a",
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
};

const distanceB: Distance = {
  id: "d-b",
  position_key: "b",
  distance: 30,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-2",
  is_marked: false,
};

// distanceAの設定をそのまま保存する内容。
function configOfA(overrides: Partial<Distance> = {}): Distance {
  return {
    id: "d-a",
    position_key: "a",
    distance: 70,
    total_ends: 12,
    arrows_per_end: 3,
    target_face_id: "face-1",
    is_marked: true,
    ...overrides,
  };
}

const ids = { id: "d-new", eventId: "e-1", roundId: "round-1" };

describe("distanceToAdd", () => {
  describe("距離がある場合", () => {
    it("並び順で最後の距離の内容を引き継ぎ、その後ろの位置キーで追加する", () => {
      // Given
      // When
      const distances = [distanceB, distanceA];
      const result = distanceToAdd(distances, ids);

      // Then
      expect(result.distance).toEqual({
        id: "d-new",
        position_key: "c",
        distance: 30,
        total_ends: 12,
        arrows_per_end: 3,
        target_face_id: "face-2",
        is_marked: false,
      });
    });

    it("追加する距離の作成を、既存の距離の件数に続く番号のラベルで操作の列へ積む", () => {
      // Given
      // When
      const distances = [distanceA, distanceB];
      const result = distanceToAdd(distances, ids);

      // Then
      expect(result.operation).toEqual({
        type: "distance.created",
        eventId: "e-1",
        id: "d-new",
        roundId: "round-1",
        positionKey: "c",
        distance: 30,
        totalEnds: 12,
        arrowsPerEnd: 3,
        targetFaceId: "face-2",
        isMarked: false,
      });
    });

    it("位置キーは、最後のキーの最後の文字を1つ進める。`z`以上なら`a`を足す", () => {
      // Given
      // When
      const keyOf = (positionKey: string) =>
        distanceToAdd([{ ...distanceB, position_key: positionKey }], ids)
          .distance.position_key;
      const keys = [keyOf("b"), keyOf("y"), keyOf("z"), keyOf("az")];

      // Then
      expect(keys[0]).toBe("c");
      expect(keys[1]).toBe("z");
      expect(keys[2]).toBe("za");
      expect(keys[3]).toBe("aza");
    });

    it("最後の距離の距離（m）が未設定の場合は、距離（m）だけ既定の70mにする", () => {
      // Given
      // When
      const distances = [{ ...distanceB, distance: null }];
      const result = distanceToAdd(distances, ids);

      // Then
      expect(result.distance).toEqual({
        id: "d-new",
        position_key: "c",
        distance: 70,
        total_ends: 12,
        arrows_per_end: 3,
        target_face_id: "face-2",
        is_marked: false,
      });
    });
  });

  describe("距離が無い場合", () => {
    it("既定の内容で先頭の位置キーの距離を追加し、1つ目の距離として操作の列へ積む", () => {
      // Given
      // When
      const distances: Distance[] = [];
      const result = distanceToAdd(distances, ids);

      // Then
      expect(result).toEqual({
        distance: {
          id: "d-new",
          position_key: "a",
          distance: 70,
          total_ends: 6,
          arrows_per_end: 6,
          target_face_id: "a1000000-0000-0000-0000-000000000001",
          is_marked: true,
        },
        operation: {
          type: "distance.created",
          eventId: "e-1",
          id: "d-new",
          roundId: "round-1",
          positionKey: "a",
          distance: 70,
          totalEnds: 6,
          arrowsPerEnd: 6,
          targetFaceId: "a1000000-0000-0000-0000-000000000001",
          isMarked: true,
        },
      });
    });
  });
});

describe("changesDistanceStructure", () => {
  describe("構成が変わる場合", () => {
    // 1項目だけを変えた判定を確かめるため、変えた後の射数/エンドは実際の形にならない。
    it.each([
      { field: "総エンド数", overrides: { total_ends: 6 } },
      { field: "射数/エンド", overrides: { arrows_per_end: 6 } },
      { field: "的", overrides: { target_face_id: "face-2" } },
    ])("$fieldが変わると、変わったと判定する", ({ overrides }) => {
      // Given
      // When
      const distances = [distanceA, distanceB];
      const result = changesDistanceStructure(distances, configOfA(overrides));

      // Then
      expect(result).toBe(true);
    });
  });

  describe("構成が変わらない場合", () => {
    it("設定を変えずに保存すると、変わらないと判定する", () => {
      // Given
      // When
      const distances = [distanceA, distanceB];
      const result = changesDistanceStructure(distances, configOfA());

      // Then
      expect(result).toBe(false);
    });

    it("距離（m）とMarked/Unmarkedだけを変えても、変わらないと判定する", () => {
      // Given
      // When
      const distances = [distanceA, distanceB];
      const result = changesDistanceStructure(
        distances,
        configOfA({ distance: 30, is_marked: false }),
      );

      // Then
      expect(result).toBe(false);
    });
  });

  describe("変更前の距離が無い場合", () => {
    it("変わったと判定しない", () => {
      // Given
      const distances = [distanceB];

      // When
      const result = changesDistanceStructure(distances, configOfA());

      // Then
      expect(result).toBe(false);
    });
  });
});

describe("distanceChangesOf・distanceUpdatedOperation", () => {
  const saved: Distance = {
    id: "distance-2",
    position_key: "b",
    distance: 70,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: "face-1",
    is_marked: true,
  };

  it("変えた項目だけを差分に持ち、その差分で距離を指す操作を作る", () => {
    // Given
    const config = { ...saved, distance: null, is_marked: false };

    // When
    const changes = distanceChangesOf(saved, config);
    const operation =
      changes && distanceUpdatedOperation(saved.id, changes, "event-1");

    // Then
    expect(changes).toEqual({ distance: null, isMarked: false });
    expect(operation).toEqual({
      type: "distance.updated",
      eventId: "event-1",
      distanceId: "distance-2",
      changes: { distance: null, isMarked: false },
    });
  });

  it.each([
    { field: "総エンド数", overrides: { total_ends: 12 } },
    { field: "射数/エンド", overrides: { arrows_per_end: 3 } },
    { field: "的", overrides: { target_face_id: "face-2" } },
  ])(
    "構成の3項目のうち$fieldが変われば、configに3項目全てを持つ",
    ({ overrides }) => {
      // Given
      const config = { ...saved, ...overrides };

      // When
      const changes = distanceChangesOf(saved, config);

      // Then
      expect(changes).toEqual({
        config: {
          totalEnds: config.total_ends,
          arrowsPerEnd: config.arrows_per_end,
          targetFaceId: config.target_face_id,
        },
      });
    },
  );

  it("変えた項目が無ければ、差分を作らない", () => {
    // Given

    // When
    const changes = distanceChangesOf(saved, { ...saved });

    // Then
    expect(changes).toBeNull();
  });
});

describe("distanceDisabledOperation", () => {
  it("距離の削除操作を作る", () => {
    // Given
    // When
    const operation = distanceDisabledOperation("distance-3", "event-1");

    // Then
    expect(operation).toEqual({
      type: "distance.disabled",
      eventId: "event-1",
      distanceId: "distance-3",
    });
  });
});

describe("roundChangesOf・roundUpdatedOperation", () => {
  const saved: RoundConfig = {
    name: "午前練習",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
  };

  it("保存した値と変えた項目だけを差分に持ち、その差分でラウンドを指す操作を作る", () => {
    // Given
    const config = { ...saved, format: "indoor" };

    // When
    const changes = roundChangesOf(saved, config);
    const operation =
      changes && roundUpdatedOperation("round-1", changes, "event-1");

    // Then
    expect(operation).toEqual({
      type: "round.updated",
      eventId: "event-1",
      roundId: "round-1",
      changes: { format: "indoor" },
    });
  });

  it("実施日と弓種の変更も、差分に持つ", () => {
    // Given
    const config = { ...saved, roundDate: "2026-10-01", bowType: "compound" };

    // When
    const changes = roundChangesOf(saved, config);

    // Then
    expect(changes).toEqual({ roundDate: "2026-10-01", bowType: "compound" });
  });

  it("名前は設定のダイアログで変えないため比べず、名前だけが違っても差分を作らない", () => {
    // Given
    const config = { ...saved, name: "別の名前" };

    // When
    const changes = roundChangesOf(saved, config);

    // Then
    expect(changes).toBeNull();
  });

  it("名前の編集は、名前だけの差分の操作になる", () => {
    // Given

    // When
    const operation = roundUpdatedOperation(
      "round-1",
      { name: "夕方練習" },
      "event-1",
    );

    // Then
    expect(operation).toEqual({
      type: "round.updated",
      eventId: "event-1",
      roundId: "round-1",
      changes: { name: "夕方練習" },
    });
  });
});

describe("statusOperation", () => {
  it("状態だけを持つround.updatedを返す", () => {
    // Given

    // When
    const result = statusOperation("round-1", "completed", "e-1");

    // Then
    expect(result).toEqual({
      type: "round.updated",
      eventId: "e-1",
      roundId: "round-1",
      changes: { status: "completed" },
    });
  });
});

describe("roundDisabledOperation", () => {
  it("ラウンドIDとイベントIDを持つ削除の操作を返す", () => {
    // Given

    // When
    const operation = roundDisabledOperation("round-1", "event-1");

    // Then
    expect(operation).toEqual({
      type: "round.disabled",
      eventId: "event-1",
      roundId: "round-1",
    });
  });
});

describe("roundCreatedOperation", () => {
  const preset: Preset = {
    id: "preset-1",
    name: "プリセット名",
    format: "indoor",
    bow_type: "compound",
    preset_distances: [
      {
        id: "d-second",
        position_key: "1-2",
        distance: 25,
        is_marked: false,
        total_ends: 10,
        arrows_per_end: 3,
        target_face_id: "face-2",
        target_faces: { size: 122, target_face_spots: [] },
      },
      {
        id: "d-first",
        position_key: "1-1",
        distance: 18,
        is_marked: true,
        total_ends: 20,
        arrows_per_end: 3,
        target_face_id: "face-1",
        target_faces: { size: 122, target_face_spots: [] },
      },
    ],
  };

  // 呼ぶたびに連番のIDを払い出す。
  function sequentialIds() {
    let count = 0;
    return () => {
      count += 1;
      return `id-${count}`;
    };
  }

  it("プリセットが無ければ、名前は空文字、屋外、リカーブ、距離無しで、渡した実施日と作成者を持つ", () => {
    // Given

    // When
    const operation = roundCreatedOperation(
      { preset: null, roundDate: "2026-09-29" },
      sequentialIds(),
      "user-1",
    );

    // Then
    expect(operation).toEqual({
      type: "round.created",
      eventId: "id-1",
      roundId: "id-2",
      name: "",
      roundDate: "2026-09-29",
      format: "outdoor",
      bowType: "recurve",
      creatorUserId: "user-1",
      distances: [],
    });
  });

  it("プリセットがあれば、種別と弓種を使い、距離を位置の順に並べ、新しいIDを振る。名前とプリセットの距離のIDは転記しない", () => {
    // Given

    // When
    const operation = roundCreatedOperation(
      { preset, roundDate: "2026-09-29" },
      sequentialIds(),
      null,
    );

    // Then
    expect(operation).toEqual({
      type: "round.created",
      eventId: "id-1",
      roundId: "id-2",
      name: "",
      roundDate: "2026-09-29",
      format: "indoor",
      bowType: "compound",
      creatorUserId: null,
      distances: [
        {
          eventId: "id-3",
          id: "id-4",
          positionKey: "1-1",
          distance: 18,
          isMarked: true,
          totalEnds: 20,
          arrowsPerEnd: 3,
          targetFaceId: "face-1",
        },
        {
          eventId: "id-5",
          id: "id-6",
          positionKey: "1-2",
          distance: 25,
          isMarked: false,
          totalEnds: 10,
          arrowsPerEnd: 3,
          targetFaceId: "face-2",
        },
      ],
    });
  });
});

describe("shotValueAt・shotOperation", () => {
  const cell = { distanceId: "d-a", endNumber: 2, shotNumber: 3 };
  const recorded: Shot = {
    distance_id: "d-a",
    end_number: 2,
    shot_number: 3,
    score_str: "9",
    score_int: 9,
    shooter_number: 2,
  };

  it("マスに矢があれば点数と射手の番号を値として返し、無ければnullを返す", () => {
    // Given
    const shots = [recorded];

    // When
    const value = shotValueAt(shots, cell);
    const empty = shotValueAt(shots, { ...cell, shotNumber: 1 });

    // Then
    expect(value).toEqual({ scoreStr: "9", scoreInt: 9, shooterNumber: 2 });
    expect(empty).toBeNull();
  });

  it("値があれば、マスで指し、矢のIDを持たず、射手番号を持つ記録にする", () => {
    // Given

    // When
    const operation = shotOperation(
      cell,
      { scoreStr: "9", scoreInt: 9, shooterNumber: 2 },
      "e-1",
    );

    // Then
    expect(operation).toEqual({
      type: "shot.recorded",
      eventId: "e-1",
      distanceId: "d-a",
      endNumber: 2,
      shotNumber: 3,
      scoreStr: "9",
      scoreInt: 9,
      shooterNumber: 2,
    });
  });

  it("値がnullなら、マスで指し、射手番号を持たないクリアにする", () => {
    // Given

    // When
    const operation = shotOperation(cell, null, "e-1");

    // Then
    expect(operation).toEqual({
      type: "shot.cleared",
      eventId: "e-1",
      distanceId: "d-a",
      endNumber: 2,
      shotNumber: 3,
    });
  });

  it("マスの今の値で作った操作は、戻す・進むで元の内容でそのマスを書く1つの操作になる", () => {
    // Given
    const before = shotValueAt([recorded], cell);

    // When
    const operation = shotOperation(cell, before, "e-undo");

    // Then
    expect(operation).toEqual({
      type: "shot.recorded",
      eventId: "e-undo",
      distanceId: "d-a",
      endNumber: 2,
      shotNumber: 3,
      scoreStr: "9",
      scoreInt: 9,
      shooterNumber: 2,
    });
  });
});
