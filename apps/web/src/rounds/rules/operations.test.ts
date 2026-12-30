import { describe, expect, it } from "vitest";
import {
  type Distance,
  distanceChangesOf,
  distanceToAdd,
  distanceUpdatedOperation,
  type Preset,
  type RoundConfig,
  roundChangesOf,
  roundCreatedOperation,
  roundDisabledOperation,
  roundUpdatedOperation,
  type Shot,
  sheetRoundOperations,
  shotOperation,
  shotValueAt,
} from ".";

const distanceA: Distance = {
  id: "d-a",
  position_key: "a",
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
  mode: "shots",
  total: null,
};

const distanceB: Distance = {
  id: "d-b",
  position_key: "b",
  distance: 30,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-2",
  is_marked: false,
  mode: "shots",
  total: null,
};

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
        mode: "shots",
        total: null,
      });
    });

    it("追加する距離の作成の操作は、最後の距離の設定を引き継ぎ、次の位置キーを持つ", () => {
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
        mode: "shots",
      });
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
        mode: "shots",
        total: null,
      });
    });
  });

  describe("最後の距離が小計入力の距離の場合", () => {
    it("追加する距離の作成の操作は、小計入力の入力方式を引き継ぐ", () => {
      // Given
      // When
      const distances = [
        distanceA,
        { ...distanceB, mode: "total" as const, total: 300 },
      ];
      const result = distanceToAdd(distances, ids);

      // Then
      expect(result.operation.mode).toBe("total");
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
          mode: "shots",
          total: null,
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
          mode: "shots",
        },
      });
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
    mode: "shots",
    total: null,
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

describe("roundChangesOf・roundUpdatedOperation", () => {
  const saved: RoundConfig = {
    name: "朝練",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
    category: "practice",
    weather: null,
    wind: null,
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

  it("区分・天気・風だけが変わった設定は、その項目だけを差分に持つ", () => {
    // Given
    const config: RoundConfig = {
      ...saved,
      category: "match",
      weather: "light_rain",
      wind: "calm",
    };

    // When
    const changes = roundChangesOf(saved, config);
    const operation =
      changes && roundUpdatedOperation("round-1", changes, "event-1");

    // Then
    expect(operation?.changes).toStrictEqual({
      category: "match",
      weather: "light_rain",
      wind: "calm",
    });
  });

  it("天気が設定済みから未設定に変わると、差分はキーを付けたnullを持ち、風のキーは持たない", () => {
    // Given
    const configured: RoundConfig = {
      ...saved,
      weather: "sunny",
      wind: "weak",
    };
    const config = { ...configured, weather: null };

    // When
    const changes = roundChangesOf(configured, config);

    // Then
    expect(changes).toStrictEqual({ weather: null });
  });

  it.each(["夕練", ""])(
    "ラウンド名を「%s」に変えた設定は、名前だけを差分に持つ",
    (name) => {
      // Given
      const config = { ...saved, name };

      // When
      const changes = roundChangesOf(saved, config);

      // Then
      expect(changes).toStrictEqual({ name });
    },
  );

  it("保存した値と同じ設定は、差分を作らない", () => {
    // Given
    const config = { ...saved };

    // When
    const changes = roundChangesOf(saved, config);

    // Then
    expect(changes).toBeNull();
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
      mode: "target",
      distances: [],
    });
  });

  it("近射は、種類が近射で、距離を持たず、名前は空、種別と弓種はプリセットなしで始めたときと同じ値になる", () => {
    // Given
    const withoutPreset = roundCreatedOperation(
      { preset: null, roundDate: "2026-09-29" },
      sequentialIds(),
      "user-1",
    );

    // When
    const operation = roundCreatedOperation(
      { mode: "blank_bale", roundDate: "2026-09-29" },
      sequentialIds(),
      "user-1",
    );

    // Then
    expect(operation).toEqual({
      ...withoutPreset,
      mode: "blank_bale",
      name: "",
      distances: [],
    });
  });

  it("プリセットがあれば、種別と弓種を使い、距離を位置の順に並べ、新しいIDを振る。名前とプリセットの距離のIDは転記しない", () => {
    // Given

    // When
    const operation = roundCreatedOperation(
      { preset, roundDate: "2026-09-29" },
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
      format: "indoor",
      bowType: "compound",
      creatorUserId: "user-1",
      mode: "target",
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
          mode: "shots",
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
          mode: "shots",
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
    x: null,
    y: null,
  };

  it("マスに矢があれば点数と射手の番号を値として返し、無ければnullを返す", () => {
    // Given
    const shots = [recorded];

    // When
    const value = shotValueAt(shots, cell);
    const empty = shotValueAt(shots, { ...cell, shotNumber: 1 });

    // Then
    expect(value).toEqual({
      scoreStr: "9",
      scoreInt: 9,
      shooterNumber: 2,
      x: null,
      y: null,
    });
    expect(empty).toBeNull();
  });

  it("値があれば、マスで指し、矢のIDを持たず、射手番号を持つ記録にする", () => {
    // Given

    // When
    const operation = shotOperation(
      cell,
      { scoreStr: "9", scoreInt: 9, shooterNumber: 2, x: null, y: null },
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
      x: null,
      y: null,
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
});

describe("sheetRoundOperations", () => {
  function idSource() {
    let n = 0;
    return () => `id-${++n}`;
  }
  const input = {
    roundDate: "2026-12-10",
    distances: [
      {
        totalEnds: 2,
        arrowsPerEnd: 3,
        arrows: [
          { endNumber: 1, shotNumber: 1, scoreStr: "X" },
          { endNumber: 1, shotNumber: 2, scoreStr: "9" },
          { endNumber: 2, shotNumber: 1, scoreStr: "M" },
        ],
      },
      { totalEnds: 1, arrowsPerEnd: 6, arrows: [] },
    ],
  };

  it("作成の操作に、読んだ数だけの距離を、素点入力で、位置キーの順に入れる", () => {
    // Given

    // When
    const [created] = sheetRoundOperations(input, idSource(), "user-1");

    // Then
    expect(created).toMatchObject({
      type: "round.created",
      roundDate: "2026-12-10",
      format: "outdoor",
      bowType: "recurve",
      mode: "target",
      creatorUserId: "user-1",
    });
    const distances = (created as { distances: unknown[] }).distances;
    expect(distances).toMatchObject([
      {
        positionKey: "a",
        distance: null,
        totalEnds: 2,
        arrowsPerEnd: 3,
        mode: "shots",
      },
      { positionKey: "b", distance: null, totalEnds: 1, arrowsPerEnd: 6 },
    ]);
  });

  it("読んだ矢を、距離のマスへ、点数と射手1で、着弾位置なしに記録する", () => {
    // Given

    // When
    const [created, ...shots] = sheetRoundOperations(
      input,
      idSource(),
      "user-1",
    );

    // Then
    const firstDistanceId = (created as { distances: { id: string }[] })
      .distances[0].id;
    expect(shots.map((s) => ({ ...s, eventId: "" }))).toEqual([
      {
        type: "shot.recorded",
        eventId: "",
        distanceId: firstDistanceId,
        endNumber: 1,
        shotNumber: 1,
        scoreStr: "X",
        scoreInt: 10,
        shooterNumber: 1,
        x: null,
        y: null,
      },
      expect.objectContaining({ shotNumber: 2, scoreStr: "9", scoreInt: 9 }),
      expect.objectContaining({
        endNumber: 2,
        shotNumber: 1,
        scoreStr: "M",
        scoreInt: 0,
      }),
    ]);
  });

  it("読めた種別・弓種・距離・的は、作成の操作に入れ、距離が読めた距離は設定済みにする", () => {
    // Given
    const read = {
      roundDate: "2026-12-10",
      format: "indoor",
      bowType: "compound",
      distances: [
        {
          distance: 18,
          targetFaceId: "face-x",
          totalEnds: 1,
          arrowsPerEnd: 3,
          arrows: [],
        },
      ],
    };

    // When
    const [created] = sheetRoundOperations(read, idSource(), "user-1");

    // Then
    expect(created).toMatchObject({
      format: "indoor",
      bowType: "compound",
      distances: [{ distance: 18, isMarked: true, targetFaceId: "face-x" }],
    });
  });

  it("操作のIDは、全て異なる", () => {
    // Given

    // When
    const operations = sheetRoundOperations(input, idSource(), "user-1");

    // Then
    const ids = operations.map((o) => o.eventId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
