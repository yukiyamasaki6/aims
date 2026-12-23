import { describe, expect, it } from "vitest";
import {
  type AppliedOperation,
  applyOperation,
  applyOperations,
  compareDistancePosition,
  type RoundTables,
  reopeningRequired,
  roundTablesFromCreated,
  type ScoringTargetFace,
  type Shot,
  type SyncOperation,
} from ".";
import {
  distanceCreated,
  distanceDisabled,
  distanceUpdated,
  roundCreated,
  roundDisabled,
  roundTablesFromServer,
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "./round-op-test-helpers";
import { seedTargetFace } from "./target-face-test-helpers";

const ring = (scoreStr: string, scoreInt: number, zIndex: number) => ({
  score_str: scoreStr,
  score_int: scoreInt,
  z_index: zIndex,
  color: "#000000",
});

const faces: ScoringTargetFace[] = [
  {
    id: "face-1",
    target_face_spots: [
      {
        target_face_rings: [
          ring("10", 10, 3),
          ring("9", 9, 2),
          ring("5", 5, 1),
        ],
      },
    ],
  },
  {
    id: "face-2",
    target_face_spots: [
      { target_face_rings: [ring("9", 9, 2), ring("5", 5, 1)] },
    ],
  },
];

const distance1 = {
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: "face-1",
  is_marked: true,
  mode: "shots" as const,
  total: null,
};

const base: RoundTables = roundTablesFromServer({
  status: "in_progress",
  roundConfig: {
    name: "元",
    roundDate: "2026-09-01",
    format: "outdoor",
    bowType: "recurve",
    category: "practice",
    weather: null,
    wind: null,
  },
  distances: [distance1],
  shots: [],
});

// フィールドのラウンドに、Unmarkedの距離がある基準。
const fieldWithUnmarked: RoundTables = {
  ...base,
  round: { ...base.round, config: { ...base.round.config, format: "field" } },
  distances: [{ ...base.distances[0], is_marked: false, distance: null }],
};
const field: RoundTables = {
  ...fieldWithUnmarked,
  distances: [base.distances[0]],
};

const pending = (operation: SyncOperation): AppliedOperation => ({
  operation,
  confirmedFields: undefined,
});
const confirmed = (
  operation: SyncOperation,
  confirmedFields: string[] | null,
): AppliedOperation => ({ operation, confirmedFields });

const apply = (tables: RoundTables, operation: SyncOperation) =>
  applyOperation(tables, pending(operation), faces);
const applyConfirmed = (
  tables: RoundTables,
  operation: SyncOperation,
  confirmedFields: string[] | null,
) => applyOperation(tables, confirmed(operation, confirmedFields), faces);

const round = (changes: Record<string, string | null>) =>
  roundUpdated({ changes } as never);
const update = (changes: Record<string, unknown>, distanceId = "d-1") =>
  distanceUpdated({ distanceId, changes } as never);
const cfg = { totalEnds: 12, arrowsPerEnd: 3, targetFaceId: "face-1" };
const disabledOf = (tables: RoundTables, id: string) =>
  tables.distances.find((d) => d.id === id)?.disabled;

describe("update_round(round.updated)", () => {
  it("未確定の差分は、含まれる項目だけを置き換える", () => {
    // Given
    // When
    const next = apply(base, round({ name: "更新後" }));

    // Then
    expect(next.round.config).toEqual({ ...base.round.config, name: "更新後" });
  });

  it("後勝ち: 同じ項目を続けて更新すると、最後の値になる", () => {
    // Given
    // When
    const next = applyOperations(
      base,
      [pending(round({ name: "A" })), pending(round({ name: "B" }))],
      faces,
    );

    // Then
    expect(next.round.config.name).toBe("B");
  });

  describe("確定済み", () => {
    const op = round({
      name: "N",
      roundDate: "2026-10-01",
      bowType: "compound",
    });

    it("項目ごと: 効いた項目だけを、判定せずに反映する", () => {
      // Given
      // When
      const onlyDate = applyConfirmed(base, op, ["date"]);
      const nameAndBow = applyConfirmed(base, op, ["name", "bow_type"]);

      // Then
      expect(onlyDate.round.config).toEqual({
        ...base.round.config,
        roundDate: "2026-10-01",
      });
      expect(nameAndBow.round.config).toEqual({
        ...base.round.config,
        name: "N",
        bowType: "compound",
      });
    });

    it("種別と状態も、効いたと返った項目だけを反映する", () => {
      // Given
      const op = round({ format: "indoor", status: "completed" });

      // When
      const onlyFormat = applyConfirmed(base, op, ["format"]);
      const onlyStatus = applyConfirmed(base, op, ["status"]);

      // Then
      expect(onlyFormat.round.config.format).toBe("indoor");
      expect(onlyFormat.round.status).toBe("in_progress");
      expect(onlyStatus.round.config.format).toBe("outdoor");
      expect(onlyStatus.round.status).toBe("completed");
    });

    it("空は、何も効いていない。差分に無い項目が効いたと返っても反映しない", () => {
      // Given
      // When
      const none = applyConfirmed(base, op, []);
      const notInDiff = applyConfirmed(base, op, ["format"]);

      // Then
      expect(none.round.config).toEqual(base.round.config);
      expect(notInDiff.round.config).toEqual(base.round.config);
    });
  });
});

describe("update_round(round.updated)の天気と風", () => {
  const configured = apply(base, round({ weather: "rain", wind: "weak" }));

  it("未確定: nullは天気を未設定へ戻し、キーの無い更新は天気と風を変えない", () => {
    // Given
    expect(configured.round.config.weather).toBe("rain");

    // When
    const cleared = apply(configured, round({ weather: null }));
    const renamed = apply(configured, round({ name: "N" }));

    // Then
    expect(cleared.round.config.weather).toBeNull();
    expect(cleared.round.config.wind).toBe("weak");
    expect(renamed.round.config.weather).toBe("rain");
    expect(renamed.round.config.wind).toBe("weak");
  });

  it("確定済み: 効いた項目に天気があり値がnullなら、未設定へ戻す", () => {
    // Given
    const op = round({ weather: null });

    // When
    const next = applyConfirmed(configured, op, ["weather"]);

    // Then
    expect(next.round.config.weather).toBeNull();
    expect(next.round.config.wind).toBe("weak");
  });
});

describe("round.updatedのstatus", () => {
  it("未確定でも状態は常に効き、他の項目は変えない", () => {
    // Given
    expect(base.round.status).toBe("in_progress");

    // When
    const next = apply(base, round({ status: "completed" }));

    // Then
    expect(next.round.status).toBe("completed");
    expect(next.round.config).toEqual(base.round.config);
  });

  it("名前だけの差分は状態を変えない", () => {
    // Given
    const completed = apply(base, round({ status: "completed" }));

    // When
    const next = apply(completed, round({ name: "N" }));

    // Then
    expect(next.round.status).toBe("completed");
  });

  it("後勝ち: 完了の後の入力中へ戻す操作で入力中になる", () => {
    // Given
    // When
    const next = applyOperations(
      base,
      [
        pending(round({ status: "completed" })),
        pending(round({ status: "in_progress" })),
      ],
      faces,
    );

    // Then
    expect(next.round.status).toBe("in_progress");
  });
});

describe("disable_round(round.disabled)", () => {
  it("ラウンド行を削除済みにする", () => {
    // Given
    // When
    const disabled = apply(base, roundDisabled());

    // Then
    expect(disabled.round.disabled).toBe(true);
  });

  it("削除済みのラウンドへの操作は、確定済みでも反映しない", () => {
    // Given
    const disabled = apply(base, roundDisabled());

    // When
    const updated = apply(disabled, roundUpdated());
    const created = apply(
      disabled,
      distanceCreated({ id: "d-9", positionKey: "z" }),
    );
    const recorded = applyConfirmed(disabled, shotRecorded(), null);

    // Then
    expect(updated).toBe(disabled);
    expect(created).toBe(disabled);
    expect(recorded).toBe(disabled);
  });
});

describe("create_distance(distance.created)", () => {
  it("距離の作成は、末尾へ削除されていない距離として追加する", () => {
    // Given
    const op = distanceCreated({ id: "d-2", positionKey: "b" });

    // When
    const next = apply(base, op);

    // Then
    expect(next.distances.map((d) => d.id)).toEqual(["d-1", "d-2"]);
    expect(next.distances[1].disabled).toBe(false);
  });

  it("同じ距離の作成を重ねても、追加しない", () => {
    // Given
    const op = distanceCreated({ id: "d-2", positionKey: "b" });
    const once = apply(base, op);

    // When
    const twice = apply(once, op);

    // Then
    expect(twice).toBe(once);
  });

  it("同じ位置へ別IDで同時に追加した2件は、適用順によらず両方が効いて並びが同じで、得点が残る", () => {
    // Given
    const first = distanceCreated({ id: "d-2", positionKey: "b" });
    const second = distanceCreated({ id: "d-3", positionKey: "b" });
    const shot = shotRecorded({ distanceId: "d-2" });
    const order = (tables: RoundTables) =>
      [...tables.distances].sort(compareDistancePosition).map((d) => d.id);

    // When
    const a = applyOperations(base, [first, second, shot].map(pending), faces);
    const b = applyOperations(base, [second, first, shot].map(pending), faces);

    // Then
    expect(order(a)).toEqual(["d-1", "d-2", "d-3"]);
    expect(order(b)).toEqual(order(a));
    expect(a.shots.map((s) => s.distance_id)).toEqual(["d-2"]);
    expect(b.shots.map((s) => s.distance_id)).toEqual(["d-2"]);
  });

  it("削除済みの距離と同じIDの作成は、効かない", () => {
    // Given
    const deleted = apply(base, distanceDisabled());

    // When
    const next = apply(
      deleted,
      distanceCreated({ id: "d-1", positionKey: "z" }),
    );

    // Then
    expect(next).toBe(deleted);
  });
});

describe("update_distance(distance.updated)", () => {
  it("存在しない距離への更新は、効かない", () => {
    // Given
    // When
    const next = apply(base, update({ distance: 50 }, "none"));

    // Then
    expect(next).toBe(base);
  });

  it("削除済みの距離への更新は、確定済みでも効かない", () => {
    // Given
    const deleted = apply(base, distanceDisabled());

    // When
    const pendingUpdate = apply(deleted, update({ distance: 50 }));
    const confirmedUpdate = applyConfirmed(
      deleted,
      update({ distance: 50 }),
      null,
    );

    // Then
    expect(pendingUpdate).toBe(deleted);
    expect(confirmedUpdate).toBe(deleted);
  });

  it("差分の項目だけを置き換える", () => {
    // Given
    // When
    const next = apply(
      base,
      update({
        distance: 50,
        config: { ...cfg, targetFaceId: "face-2" },
      }),
    );

    // Then
    expect(next.distances[0]).toMatchObject({
      distance: 50,
      total_ends: 12,
      arrows_per_end: 3,
      target_face_id: "face-2",
      is_marked: true,
      position_key: "a",
    });
  });

  it("後勝ち: 同じ項目を続けて更新すると、最後の値になる", () => {
    // Given
    // When
    const next = applyOperations(
      base,
      [pending(update({ distance: 50 })), pending(update({ distance: 30 }))],
      faces,
    );

    // Then
    expect(next.distances[0].distance).toBe(30);
  });

  describe("構成", () => {
    const withShot = (endNumber: number, scoreStr = "10") =>
      apply(
        base,
        shotRecorded({
          endNumber,
          scoreStr,
          scoreInt: Number(scoreStr),
        }),
      );
    // エンド1の、マス1から指定した番号までに点数を記録した基準(6エンド×6射)。
    const withShotsInEnd1 = (count: number) =>
      Array.from({ length: count }, (_, i) => i + 1).reduce(
        (tables, n) => apply(tables, shotRecorded({ shotNumber: n })),
        base,
      );

    it("表示中の矢が新しい構成の範囲外のマスにあるなら、構成の3項目とも反映せず、同じ保存の他の項目は反映する", () => {
      // Given
      const four = withShotsInEnd1(4);

      // When
      const blocked = apply(four, update({ config: cfg, distance: 40 }));

      // Then
      expect(blocked.distances[0]).toMatchObject({
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: "face-1",
        distance: 40,
      });
    });

    it("記録済みのエンドより小さいエンド数にする構成は、反映しない。記録済みのエンドまでなら反映する", () => {
      // Given
      const shotInEnd5 = withShot(5);
      const config = (totalEnds: number) => ({
        totalEnds,
        arrowsPerEnd: 6,
        targetFaceId: "face-1",
      });

      // When
      const narrowed = apply(shotInEnd5, update({ config: config(4) }));
      const upToEnd5 = apply(shotInEnd5, update({ config: config(5) }));

      // Then
      expect(narrowed.distances[0].total_ends).toBe(6);
      expect(upToEnd5.distances[0].total_ends).toBe(5);
    });

    it("ほかの距離の矢は、この距離の構成の変更を妨げない", () => {
      // Given
      const two = apply(base, distanceCreated({ id: "d-2", positionKey: "b" }));
      const shotInOther = apply(
        two,
        shotRecorded({ distanceId: "d-2", endNumber: 5 }),
      );

      // When
      const next = apply(
        shotInOther,
        update({ config: { ...cfg, totalEnds: 2 } }),
      );

      // Then
      expect(next.distances[0].total_ends).toBe(2);
    });

    it("的が変わって矢の得点が無効になるなら、反映しない", () => {
      // Given
      const nine = withShot(1, "9");
      const ten = withShot(1, "10");

      // When
      const changeFace = {
        totalEnds: 6,
        arrowsPerEnd: 6,
        targetFaceId: "face-2",
      };
      const nineResult = apply(nine, update({ config: changeFace }));
      const tenResult = apply(ten, update({ config: changeFace }));

      // Then
      expect(nineResult.distances[0].target_face_id).toBe("face-2");
      expect(tenResult.distances[0].target_face_id).toBe("face-1");
    });

    it("確定済みの構成は、矢の値もマスも変えず引き継ぐ(取り除かない)", () => {
      // Given
      const withShots = apply(withShot(5), shotRecorded({ shotNumber: 2 }));

      // When
      const next = applyConfirmed(withShots, update({ config: cfg }), [
        "config",
      ]);

      // Then
      expect(next.distances[0].total_ends).toBe(12);
      expect(next.shots).toEqual(withShots.shots);
      expect(next.shots.map((s) => [s.end_number, s.shot_number])).toEqual([
        [5, 1],
        [1, 2],
      ]);
    });
  });

  describe("確定済み", () => {
    it("項目ごと: 効いた項目だけを反映する", () => {
      // Given
      const op = update({ distance: 50, isMarked: false, config: cfg });

      // When
      const onlyDistance = applyConfirmed(field, op, ["distance"]);
      const onlyConfig = applyConfirmed(field, op, ["config"]);
      const onlyMarked = applyConfirmed(field, op, ["is_marked"]);

      // Then
      expect(onlyDistance.distances[0]).toMatchObject({
        distance: 50,
        is_marked: true,
        total_ends: 6,
      });
      expect(onlyConfig.distances[0]).toMatchObject({
        distance: 70,
        total_ends: 12,
      });
      expect(onlyMarked.distances[0]).toMatchObject({
        is_marked: false,
        distance: 70,
      });
    });

    it("空は、何も効いていない", () => {
      // Given
      const op = update({ distance: 50, config: cfg });

      // When
      const none = applyConfirmed(base, op, []);

      // Then
      expect(none.distances[0]).toEqual(base.distances[0]);
    });

    it("効いたと確定した項目は、規則の判定をせずに反映する", () => {
      // Given
      // When
      const next = applyConfirmed(
        fieldWithUnmarked,
        update({ isMarked: true }),
        ["is_marked"],
      );

      // Then
      expect(next.distances[0].is_marked).toBe(true);
    });
  });
});

describe("disable_distance(distance.disabled)", () => {
  it("距離の行を削除済みにし、矢の行は残す", () => {
    // Given
    const withShot = apply(base, shotRecorded());

    // When
    const next = apply(withShot, distanceDisabled());

    // Then
    expect(disabledOf(next, "d-1")).toBe(true);
    expect(next.shots).toEqual(withShot.shots);
  });

  it("存在しない距離と、削除済みの距離への削除は、効かない", () => {
    // Given
    const deleted = apply(base, distanceDisabled());

    // When
    const unknown = apply(base, distanceDisabled("none"));
    const again = apply(deleted, distanceDisabled());

    // Then
    expect(unknown).toBe(base);
    expect(again).toBe(deleted);
  });
});

// 取得した行のように、射手を持つ矢の行を足した表。既定はマス(d-1、エンド1、マス1)。
const withShotRow = (
  tables: RoundTables,
  overrides: Partial<Shot> = {},
): RoundTables => ({
  ...tables,
  shots: [
    ...tables.shots,
    {
      distance_id: "d-1",
      end_number: 1,
      shot_number: 1,
      score_str: "10",
      score_int: 10,
      shooter_number: 1,
      x: null,
      y: null,
      ...overrides,
    },
  ],
});

describe("record_shots(shot.recorded)", () => {
  const cellsOf = (tables: RoundTables) =>
    tables.shots.map((s) => [s.end_number, s.shot_number, s.score_str]);

  it("空のマスへの記録は、指定の射手を持つそのマスの行として足す。同じエンドの別のマスの記録は互いに残る", () => {
    // Given
    const first = apply(base, shotRecorded({ shotNumber: 1 }));

    // When
    const second = apply(
      first,
      shotRecorded({
        shotNumber: 2,
        scoreStr: "9",
        scoreInt: 9,
        shooterNumber: 2,
      }),
    );

    // Then
    expect(cellsOf(second)).toEqual([
      [1, 1, "10"],
      [1, 2, "9"],
    ]);
    expect(second.shots.map((s) => s.shooter_number)).toEqual([1, 2]);
  });

  it("同じマスの記録は、点数と射手を指定の値に置き換える", () => {
    // Given
    const recorded = withShotRow(base, { shooter_number: 2 });

    // When
    const next = apply(
      recorded,
      shotRecorded({ scoreStr: "9", scoreInt: 9, shooterNumber: 3 }),
    );

    // Then
    expect(next.shots).toEqual([
      expect.objectContaining({
        end_number: 1,
        shot_number: 1,
        score_str: "9",
        shooter_number: 3,
      }),
    ]);
  });

  it("同じマスの記録は、着弾位置も操作の値に置き換え、着弾位置の無い記録は着弾位置を消す", () => {
    // Given
    const placed = apply(base, shotRecorded({ x: 1.5, y: -2.25 }));

    // When
    const unplaced = apply(placed, shotRecorded({ x: null, y: null }));

    // Then
    expect(placed.shots).toEqual([
      expect.objectContaining({ score_str: "10", x: 1.5, y: -2.25 }),
    ]);
    expect(unplaced.shots).toEqual([
      expect.objectContaining({ score_str: "10", x: null, y: null }),
    ]);
  });

  it("記録・取り消し・記録の順のマスは、最後の記録だけの表と同じになる", () => {
    // Given
    const record = shotRecorded({
      scoreStr: "9",
      scoreInt: 9,
      shooterNumber: 3,
    });
    const cleared = apply(
      withShotRow(base, { shooter_number: 2 }),
      shotCleared(),
    );

    // When
    const revived = apply(cleared, record);

    // Then
    expect(revived).toEqual(apply(base, record));
  });

  it("別の距離・別のエンドの同じ番号のマスは、別のマスとして足す", () => {
    // Given
    const withTwo = apply(
      base,
      distanceCreated({ id: "d-2", positionKey: "b" }),
    );
    const recorded = apply(withTwo, shotRecorded());

    // When
    const otherEnd = apply(recorded, shotRecorded({ endNumber: 2 }));
    const otherDistance = apply(recorded, shotRecorded({ distanceId: "d-2" }));

    // Then
    expect(otherEnd.shots).toHaveLength(2);
    expect(otherDistance.shots).toHaveLength(2);
  });

  it("未確定の矢は、現在の構成で無効(範囲外のエンド・番号、的に無い点数)なら、同じマスの先の矢も置き換えない", () => {
    // Given
    const first = apply(base, shotRecorded({ scoreStr: "9", scoreInt: 9 }));

    // When
    const outOfEnds = apply(first, shotRecorded({ endNumber: 7 }));
    const outOfNumbers = apply(first, shotRecorded({ shotNumber: 7 }));
    const numberZero = apply(first, shotRecorded({ shotNumber: 0 }));
    const offRing = apply(first, shotRecorded({ scoreStr: "7", scoreInt: 7 }));

    // Then
    expect(outOfEnds).toBe(first);
    expect(outOfNumbers).toBe(first);
    expect(numberZero).toBe(first);
    expect(offRing).toBe(first);
  });

  it("未確定の矢は、エンドは1〜エンド数、番号は1〜射数/エンドの内側だけ効く", () => {
    // Given
    const recordedAt = (cell: { endNumber?: number; shotNumber?: number }) =>
      apply(base, shotRecorded(cell)).shots.length;

    // When
    const ends = [0, 1, 6, 7].map((endNumber) => recordedAt({ endNumber }));
    const numbers = [0, 1, 6, 7].map((shotNumber) =>
      recordedAt({ shotNumber }),
    );

    // Then
    expect(ends).toEqual([0, 1, 1, 0]);
    expect(numbers).toEqual([0, 1, 1, 0]);
  });

  it("未確定の矢は、点数名と点数の両方が的のリングと一致するときだけ効き、Mは的にリングが無くても効く", () => {
    // Given
    const recorded = (scoreStr: string, scoreInt: number) =>
      apply(base, shotRecorded({ scoreStr, scoreInt })).shots.length;

    // When
    const results = [
      ["10", 10],
      ["10", 9],
      ["9", 10],
      ["M", 0],
      ["M", 5],
      ["X", 0],
    ].map(([scoreStr, scoreInt]) =>
      recorded(scoreStr as string, scoreInt as number),
    );

    // Then
    expect(results).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it("未確定の矢は、距離の的のリングが手元に無ければ、点数を判定せずに効く", () => {
    // Given
    const unknownFace: RoundTables = {
      ...base,
      distances: [{ ...base.distances[0], target_face_id: "face-unknown" }],
    };

    // When
    const next = apply(
      unknownFace,
      shotRecorded({ scoreStr: "7", scoreInt: 7 }),
    );

    // Then
    expect(next.shots).toHaveLength(1);
  });

  it("確定済みの矢は、構成の判定をせずに反映し、構成が狭まっていても重ねる", () => {
    // Given
    const narrow: RoundTables = {
      ...base,
      distances: [{ ...base.distances[0], total_ends: 1, arrows_per_end: 1 }],
    };

    // When
    const outOfEnds = applyConfirmed(
      base,
      shotRecorded({ endNumber: 7 }),
      null,
    );
    const outOfNumbers = applyConfirmed(
      narrow,
      shotRecorded({ shotNumber: 2 }),
      null,
    );

    // Then
    expect(outOfEnds.shots).toHaveLength(1);
    expect(outOfNumbers.shots).toHaveLength(1);
  });

  it("存在しない距離と、削除済みの距離への記録は、効かない", () => {
    // Given
    const deleted = apply(base, distanceDisabled());

    // When
    const unknown = apply(base, shotRecorded({ distanceId: "none" }));
    const onDeleted = apply(deleted, shotRecorded());

    // Then
    expect(unknown).toBe(base);
    expect(onDeleted).toBe(deleted);
  });
});

describe("clear_shots(shot.cleared)", () => {
  it("同じマスの行を除く", () => {
    // Given
    const withShot = withShotRow(base, { shooter_number: 2 });

    // When
    const next = apply(withShot, shotCleared());

    // Then
    expect(next.shots).toEqual([]);
  });

  it("同じエンドの別のマスは消さない", () => {
    // Given
    const two = apply(
      apply(base, shotRecorded()),
      shotRecorded({ shotNumber: 2 }),
    );

    // When
    const next = apply(two, shotCleared({ shotNumber: 2 }));

    // Then
    expect(next.shots.map((s) => s.shot_number)).toEqual([1]);
  });

  it("存在しない距離、削除済みの距離、矢の無い別の距離のマスの取り消しは、効かない", () => {
    // Given
    const withTwo = apply(
      apply(base, distanceCreated({ id: "d-2", positionKey: "b" })),
      shotRecorded(),
    );
    const withShot = apply(apply(base, shotRecorded()), distanceDisabled());

    // When
    const unknown = apply(base, shotCleared({ distanceId: "none" }));
    const otherDistance = apply(withTwo, shotCleared({ distanceId: "d-2" }));
    const onDeleted = apply(withShot, shotCleared());

    // Then
    expect(unknown).toBe(base);
    expect(otherDistance).toBe(withTwo);
    expect(onDeleted).toBe(withShot);
  });
});

describe("round.created", () => {
  it("作成の操作から、ラウンドの設定と距離を持つ矢の無いテーブルを作り、作成者を番号1を持つ唯一の所有者にする", () => {
    // Given
    const operation = roundCreated();
    if (operation.type !== "round.created") throw new Error("type");

    // When
    const tables = roundTablesFromCreated(operation);

    // Then
    expect(tables).toEqual({
      round: {
        config: {
          name: "",
          roundDate: "2026-09-29",
          format: "indoor",
          bowType: "compound",
          category: "practice",
          weather: null,
          wind: null,
        },
        status: "in_progress",
        mode: "target",
        arrowCount: null,
        disabled: false,
        readOnly: false,
      },
      owners: [{ user_id: "user-1", shooter_number: 1, name: null }],
      invite: null,
      distances: [
        {
          id: "d-1",
          position_key: "a",
          distance: 18,
          total_ends: 10,
          arrows_per_end: 3,
          target_face_id: "face-1",
          is_marked: true,
          mode: "shots",
          total: null,
          disabled: false,
        },
      ],
      shots: [],
    });
  });

  it("基準が作成の操作から作られているため、重ねても変えない", () => {
    // Given
    const operation = roundCreated();
    if (operation.type !== "round.created") throw new Error("type");
    const tables = roundTablesFromCreated(operation);

    // When
    const next = apply(tables, operation);

    // Then
    expect(next).toBe(tables);
  });
});

describe("applyOperations", () => {
  const ops = [
    roundUpdated(),
    distanceCreated({ id: "d-2", positionKey: "b" }),
    shotRecorded(),
    shotRecorded({ shotNumber: 2, eventId: "e-2" }),
    shotCleared({ shotNumber: 3, distanceId: "d-2" }),
    distanceUpdated(),
  ].map(pending);

  it("同じ操作の列を重ねて適用しても、結果は変わらない(冪等)", () => {
    // Given
    const once = applyOperations(base, ops, faces);

    // When
    const twice = applyOperations(once, ops, faces);

    // Then
    expect(twice).toEqual(once);
  });
});

const reopeningRing = (scoreStr: string, scoreInt: number, zIndex: number) => ({
  score_str: scoreStr,
  score_int: scoreInt,
  z_index: zIndex,
  color: "#000000",
});
const reopeningFaces: ScoringTargetFace[] = [
  {
    id: "face-1",
    target_face_spots: [
      {
        target_face_rings: [
          reopeningRing("10", 10, 3),
          reopeningRing("9", 9, 2),
        ],
      },
    ],
  },
];

const reopeningDistance = {
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
  mode: "shots" as const,
  total: null,
};
const reopeningShot = (shotNumber: number, scoreStr = "10", endNumber = 1) => ({
  distance_id: "d-1",
  end_number: endNumber,
  shot_number: shotNumber,
  // 取得した行は、DBのNOT NULL列のため必ず射手の番号を持つ。
  shooter_number: 1,
  score_str: scoreStr,
  score_int: Number(scoreStr),
  x: null as number | null,
  y: null as number | null,
});
// 着弾位置のある矢。
const placedShot = { ...reopeningShot(1), x: 1.5, y: -2.25 };
function reopeningTables(
  status: "in_progress" | "completed",
  shots: ReturnType<typeof reopeningShot>[] = [placedShot],
  distances = [reopeningDistance],
): RoundTables {
  return roundTablesFromServer({
    status,
    roundConfig: {
      name: "R",
      roundDate: "2026-09-01",
      format: "outdoor",
      bowType: "recurve",
    },
    distances,
    shots,
  } as never);
}

const required = (t: RoundTables, op: SyncOperation) =>
  reopeningRequired(t, op, reopeningFaces);

describe("reopeningRequired", () => {
  describe("完了のラウンドで表示が変わる編集", () => {
    it.each<[string, SyncOperation]>([
      [
        "空のマスへの記録",
        shotRecorded({ shotNumber: 2, scoreStr: "9", scoreInt: 9 }),
      ],
      [
        "別の点数への変更",
        shotRecorded({ shotNumber: 1, scoreStr: "9", scoreInt: 9 }),
      ],
      [
        "着弾位置の横の座標だけが違う記録",
        shotRecorded({ shotNumber: 1, x: 1.51, y: -2.25 }),
      ],
      [
        "着弾位置の縦の座標だけが違う記録",
        shotRecorded({ shotNumber: 1, x: 1.5, y: -2.26 }),
      ],
      [
        "着弾位置を消すだけの記録",
        shotRecorded({ shotNumber: 1, x: null, y: null }),
      ],
      ["記録済みのマスのクリア", shotCleared({ shotNumber: 1 })],
      ["距離の追加", distanceCreated({ id: "d-2", positionKey: "b" })],
      ["距離の変更", distanceUpdated({ changes: { distance: 50 } })],
      ["距離の削除", distanceDisabled("d-1")],
    ])("%sは入力中へ戻す必要がある", (_name, op) => {
      // Given
      const t = reopeningTables("completed");

      // When
      const result = required(t, op);

      // Then
      expect(result).toBe(true);
    });
  });

  describe("戻さない場合", () => {
    it.each<[string, SyncOperation]>([
      [
        "同じ点数と着弾位置の上書き",
        shotRecorded({
          shotNumber: 1,
          scoreStr: "10",
          scoreInt: 10,
          x: 1.5,
          y: -2.25,
        }),
      ],
      [
        "同じ点数と着弾位置で射手だけが違う上書き",
        shotRecorded({
          shotNumber: 1,
          scoreStr: "10",
          scoreInt: 10,
          shooterNumber: 2,
          x: 1.5,
          y: -2.25,
        }),
      ],
      ["空のマスのクリア", shotCleared({ shotNumber: 2 })],
      [
        "的にない点数の記録",
        shotRecorded({ shotNumber: 2, scoreStr: "7", scoreInt: 7 }),
      ],
      [
        "存在しない距離への記録",
        shotRecorded({ distanceId: "d-x", shotNumber: 2 }),
      ],
      [
        "削除済みでない距離の同じ値への変更",
        distanceUpdated({ changes: { distance: 70 } }),
      ],
      ["ラウンド設定の変更", roundUpdated({ changes: { name: "新" } })],
      [
        "区分・天気・風だけの設定の変更",
        roundUpdated({
          changes: { category: "match", weather: "rain", wind: "strong" },
        }),
      ],
      ["ラウンドの削除", roundDisabled()],
    ])("%sは戻す必要がない", (_name, op) => {
      // Given
      const t = reopeningTables("completed");

      // When
      const result = required(t, op);

      // Then
      expect(result).toBe(false);
    });

    it("入力中のラウンドへの編集は戻す必要がない", () => {
      // Given
      const t = reopeningTables("in_progress");

      // When
      const result = required(
        t,
        shotRecorded({ shotNumber: 2, scoreStr: "9", scoreInt: 9 }),
      );

      // Then
      expect(result).toBe(false);
    });

    it("完了で、射数/エンドの外のマスへの記録は戻す必要がない", () => {
      // Given
      const full = reopeningTables("completed", [
        reopeningShot(1),
        reopeningShot(2),
        reopeningShot(3),
      ]);

      // When
      const result = required(full, shotRecorded({ shotNumber: 4 }));

      // Then
      expect(result).toBe(false);
    });

    it("完了で、削除済みの距離への記録は戻す必要がない", () => {
      // Given
      const t = reopeningTables("completed", [], [reopeningDistance]);
      const gone = {
        ...t,
        distances: t.distances.map((d) => ({ ...d, disabled: true })),
      };

      // When
      const result = required(gone, shotRecorded());

      // Then
      expect(result).toBe(false);
    });
  });
});

// 小計入力の距離と近射(`rounds/aggregate-input`)。上限は的の最高点で決まるので、シードの的を使う(屋外122cmは最高点10、フィールド80cmは最高点6)。
const OUTDOOR_FACE = seedTargetFace("A1");
const FIELD_FACE = seedTargetFace("A10");
const seedFaces = [OUTDOOR_FACE, FIELD_FACE];

// 屋外の小計入力の距離(6エンド×6射、上限360)。
const outdoorTotal = (overrides: Record<string, unknown> = {}) => ({
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: OUTDOOR_FACE.id,
  is_marked: true,
  mode: "total",
  total: null,
  ...overrides,
});
// 素点入力の距離(屋外、6エンド×6射)。
const outdoorShots = (overrides: Record<string, unknown> = {}) =>
  outdoorTotal({ mode: "shots", ...overrides });

function aggregateTables(
  distances: Record<string, unknown>[],
  {
    shots = [],
    status = "in_progress",
    format = "outdoor",
  }: {
    shots?: Shot[];
    status?: "in_progress" | "completed";
    format?: string;
  } = {},
): RoundTables {
  return roundTablesFromServer({
    status,
    roundConfig: {
      name: "R",
      roundDate: "2026-09-01",
      format,
      bowType: "recurve",
    },
    distances,
    shots,
  } as never);
}

const applySeed = (tables: RoundTables, operation: SyncOperation) =>
  applyOperation(tables, pending(operation), seedFaces);
const distanceRow = (tables: RoundTables, id = "d-1") =>
  tables.distances.find((d) => d.id === id);
const arrowCountUpdate = (arrowCount: number, eventId = `e-${arrowCount}`) =>
  roundUpdated({ eventId, changes: { arrowCount } } as never);

// 作成したばかりの近射(射数0、距離なし)。
function blankBale(): RoundTables {
  const operation = roundCreated({
    mode: "blank_bale",
    distances: [],
  } as never);
  if (operation.type !== "round.created") throw new Error("type");
  return roundTablesFromCreated(operation);
}

// 素点入力の距離(d-1)の5エンド分の30本。10点22本、5点6本、M2本で、和は250。
const thirtyShots: Shot[] = Array.from({ length: 30 }, (_, i) => {
  const [scoreStr, scoreInt] =
    i < 22 ? ["10", 10] : i < 28 ? ["5", 5] : ["M", 0];
  return {
    distance_id: "d-1",
    end_number: Math.floor(i / 6) + 1,
    shot_number: (i % 6) + 1,
    shooter_number: 1,
    score_str: scoreStr as string,
    score_int: scoreInt as number,
    x: null,
    y: null,
  };
});

describe("update_distance(distance.updated)の入力方式の切り替え", () => {
  it("矢が無く小計が未入力の距離は、小計入力に変わり、小計は未入力のまま", () => {
    // Given
    const tables = aggregateTables([outdoorShots()]);

    // When
    const next = applySeed(tables, update({ mode: "total" }));

    // Then
    expect(distanceRow(next)).toMatchObject({ mode: "total", total: null });
  });

  it("矢のある距離は、小計入力に変わり、矢の点数の和を小計に引き継ぎ、その距離の矢を消す", () => {
    // Given
    const tables = aggregateTables([outdoorShots()], { shots: thirtyShots });

    // When
    const next = applySeed(tables, update({ mode: "total" }));

    // Then
    expect(distanceRow(next)).toMatchObject({ mode: "total", total: 250 });
    expect(next.shots.filter((s) => s.distance_id === "d-1")).toEqual([]);
  });

  it("小計を入力済みの距離は、素点入力に変わり、小計を消す", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })]);

    // When
    const next = applySeed(tables, update({ mode: "shots" }));

    // Then
    expect(distanceRow(next)).toMatchObject({ mode: "shots", total: null });
  });

  it("今と同じ方式への切り替えは、何も変えない", () => {
    // Given
    const tables = aggregateTables([outdoorShots()], {
      shots: thirtyShots.slice(0, 3),
    });

    // When
    const next = applySeed(tables, update({ mode: "shots" }));

    // Then
    expect(next).toEqual(tables);
  });
});

describe("update_distance(distance.updated)の小計", () => {
  it("屋外の小計入力の距離は、0から上限(6エンド×6射×10点=360)までを反映し、上限を超える値は反映しない", () => {
    // Given
    const tables = aggregateTables([outdoorTotal()]);

    // When
    const totals = [360, 361, 0].map(
      (total) => distanceRow(applySeed(tables, update({ total })))?.total,
    );

    // Then
    expect(totals).toEqual([360, null, 0]);
  });

  it("フィールドの小計入力の距離は、上限が的の最高点で決まり(12エンド×3射×6点=216)、超える値は反映しない", () => {
    // Given
    const tables = aggregateTables(
      [
        outdoorTotal({
          total_ends: 12,
          arrows_per_end: 3,
          target_face_id: FIELD_FACE.id,
        }),
      ],
      { format: "field" },
    );

    // When
    const totals = [216, 217].map(
      (total) => distanceRow(applySeed(tables, update({ total })))?.total,
    );

    // Then
    expect(totals).toEqual([216, null]);
  });

  it("素点入力の距離へは、小計を反映しない", () => {
    // Given
    const tables = aggregateTables([outdoorShots()]);

    // When
    const next = applySeed(tables, update({ total: 100 }));

    // Then
    expect(distanceRow(next)).toMatchObject({ mode: "shots", total: null });
  });

  it("効いたと確定した小計は、規則の判定をせずに反映する", () => {
    // Given
    const tables = aggregateTables([outdoorTotal()]);

    // When
    const next = applyOperation(
      tables,
      confirmed(update({ total: 361 }), ["total"]),
      seedFaces,
    );

    // Then
    expect(distanceRow(next)?.total).toBe(361);
  });
});

describe("update_distance(distance.updated)の構成と小計", () => {
  it("小計が新しい構成の上限以下なら、構成を反映する", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })]);

    // When
    const next = applySeed(
      tables,
      update({
        config: {
          totalEnds: 5,
          arrowsPerEnd: 6,
          targetFaceId: OUTDOOR_FACE.id,
        },
      }),
    );

    // Then
    expect(distanceRow(next)).toMatchObject({
      total_ends: 5,
      arrows_per_end: 6,
      total: 300,
    });
  });

  it("小計が新しい構成の上限を超えるなら、構成の3項目とも反映せず、同じ操作の他の項目は反映する", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })]);

    // When
    const next = applySeed(
      tables,
      update({
        distance: 40,
        config: {
          totalEnds: 4,
          arrowsPerEnd: 6,
          targetFaceId: OUTDOOR_FACE.id,
        },
      }),
    );

    // Then
    expect(distanceRow(next)).toMatchObject({
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: OUTDOOR_FACE.id,
      distance: 40,
      total: 300,
    });
  });
});

describe("record_shots(shot.recorded)と小計入力の距離", () => {
  it("小計入力の距離への矢は、反映しない", () => {
    // Given
    const tables = aggregateTables([outdoorTotal()]);

    // When
    const next = applySeed(tables, shotRecorded());

    // Then
    expect(next.shots).toEqual([]);
  });

  it("素点入力から小計入力へ切り替えた後の距離への矢は、反映しない", () => {
    // Given
    const switched = applySeed(
      aggregateTables([outdoorShots()], { shots: thirtyShots.slice(0, 3) }),
      update({ mode: "total" }),
    );

    // When
    const next = applySeed(switched, shotRecorded());

    // Then
    expect(next.shots).toEqual([]);
  });
});

describe("update_round(round.updated)の射数", () => {
  it("後勝ち: 近射の射数を続けて変えると、最後の値だけを変えた結果と同じになる", () => {
    // Given
    const created = blankBale();
    const onlyLast = applySeed(created, arrowCountUpdate(25));

    // When
    const next = applyOperations(
      created,
      [pending(arrowCountUpdate(10)), pending(arrowCountUpdate(25))],
      seedFaces,
    );

    // Then
    expect(onlyLast).not.toEqual(created);
    expect(next).toEqual(onlyLast);
  });
});

describe("reopeningRequired(小計入力の距離と近射)", () => {
  // 射数10で完了した近射。
  function completedBlankBale(): RoundTables {
    return applyOperations(
      blankBale(),
      [
        pending(arrowCountUpdate(10)),
        pending(
          roundUpdated({ eventId: "e-c", changes: { status: "completed" } }),
        ),
      ],
      seedFaces,
    );
  }

  it("完了の近射で射数を変えると、入力中へ戻す必要がある", () => {
    // Given
    const tables = completedBlankBale();

    // When
    const result = reopeningRequired(tables, arrowCountUpdate(25), seedFaces);

    // Then
    expect(result).toBe(true);
  });

  it.each<[string, SyncOperation]>([
    ["同じ射数", arrowCountUpdate(10, "e-same")],
    [
      "名前と実施日の変更",
      roundUpdated({ changes: { name: "新", roundDate: "2026-10-01" } }),
    ],
  ])("完了の近射で、%sは戻す必要がない", (_name, op) => {
    // Given
    const tables = completedBlankBale();

    // When
    const result = reopeningRequired(tables, op, seedFaces);

    // Then
    expect(result).toBe(false);
  });

  it("完了のラウンドで小計を変えると、入力中へ戻す必要がある", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })], {
      status: "completed",
    });

    // When
    const result = reopeningRequired(tables, update({ total: 310 }), seedFaces);

    // Then
    expect(result).toBe(true);
  });

  it("完了のラウンドで矢の無い距離の入力方式を変えると、入力中へ戻す必要がある", () => {
    // Given
    const tables = aggregateTables([outdoorShots()], { status: "completed" });

    // When
    const result = reopeningRequired(
      tables,
      update({ mode: "total" }),
      seedFaces,
    );

    // Then
    expect(result).toBe(true);
  });

  it("完了のラウンドで矢のある距離を小計入力に切り替えると、入力中へ戻す必要がある", () => {
    // Given
    const tables = aggregateTables([outdoorShots()], {
      status: "completed",
      shots: thirtyShots.slice(0, 3),
    });

    // When
    const result = reopeningRequired(
      tables,
      update({ mode: "total" }),
      seedFaces,
    );

    // Then
    expect(result).toBe(true);
  });

  it("完了のラウンドで小計入力の距離を素点入力に切り替えると、入力中へ戻す必要がある", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })], {
      status: "completed",
    });

    // When
    const result = reopeningRequired(
      tables,
      update({ mode: "shots" }),
      seedFaces,
    );

    // Then
    expect(result).toBe(true);
  });

  it("完了のラウンドで素点入力の距離を同じ素点入力にしても、戻す必要がない", () => {
    // Given
    const tables = aggregateTables([outdoorShots()], { status: "completed" });

    // When
    const result = reopeningRequired(
      tables,
      update({ mode: "shots" }),
      seedFaces,
    );

    // Then
    expect(result).toBe(false);
  });

  it("完了のラウンドで、上限を超えて効かない小計は戻す必要がない", () => {
    // Given
    const tables = aggregateTables([outdoorTotal({ total: 300 })], {
      status: "completed",
    });

    // When
    const result = reopeningRequired(tables, update({ total: 361 }), seedFaces);

    // Then
    expect(result).toBe(false);
  });
});
