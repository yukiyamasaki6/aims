import { describe, expect, it } from "vitest";
import { applyOperation } from "@/features/rounds/domain/round-op-apply";
import { shotCleared } from "@/features/rounds/domain/round-op-test-helpers";
import {
  baseOfServerRound,
  type RoundTables,
  type ServerRound,
  selectRoundState,
} from "@/features/rounds/domain/round-tables";
import type { HistoryEntry } from "@/features/rounds/domain/score-history";
import type {
  RoundOwner,
  Shot,
} from "@/features/rounds/domain/scorecard-types";
import {
  buildShotOperation,
  clearHistoryEntry,
  reassignHistoryEntry,
  replayHistoryEntry,
  scoreHistoryEntry,
  selectedShooterNumber,
  shooterNumberFor,
} from "@/features/rounds/domain/shot-operations";

function shot(
  distanceId: string,
  end: number,
  shotNumber: number,
  scoreStr = "10",
  scoreInt = 10,
  shooterNumber = 1,
): Shot {
  return {
    distance_id: distanceId,
    end_number: end,
    shot_number: shotNumber,
    score_str: scoreStr,
    score_int: scoreInt,
    shooter_number: shooterNumber,
  };
}

const score = { scoreStr: "9", scoreInt: 9, shooterNumber: 1 };

// 番号1は別の所有者、番号3は操作する所有者が持ち、番号2はどの所有者も持たない。
const owners: RoundOwner[] = [
  { user_id: "user-other", shooter_number: 1, name: "佐藤" },
  { user_id: "user-1", shooter_number: 3, name: "わたなべ" },
  { user_id: "user-numberless", shooter_number: null, name: "鈴木" },
];

// 取得した結果。マス1は番号2の取り消し済みの矢である。
const fetchedWithCancelledShot: ServerRound = {
  id: "round-1",
  name: "午前練習",
  date: "2026-09-15",
  format: "outdoor",
  bow_type: "recurve",
  status: "in_progress",
  revision: 1,
  owners: owners.map(({ user_id, shooter_number, name }) => ({
    user_id,
    shooter_number,
    created_at: "2026-09-15T00:00:00+00:00",
    users: { name },
  })),
  distances: [
    {
      id: "d-a",
      position_key: "a",
      distance: 70,
      total_ends: 12,
      arrows_per_end: 3,
      target_face_id: "face-1",
      is_marked: true,
      revision: 1,
      disabled_at: null,
      shots: [
        {
          ...shot("d-a", 1, 1, "8", 8, 2),
          revision: 2,
          disabled_at: "2026-09-15T00:00:00Z",
        },
      ],
    },
  ],
};

describe("selectedShooterNumber", () => {
  it.each([
    ["選んだ番号があれば", "user-1", 4, 4],
    ["選んでいなければ、自分が持つ番号3を", "user-1", undefined, 3],
    ["自分が番号を持たなければ、1を", "user-numberless", undefined, 1],
    ["利用者が分からなければ、1を", null, undefined, 1],
  ])("%s選択している番号にする", (_name, userId, chosen, expected) => {
    // Given

    // When
    const number = selectedShooterNumber(owners, userId, chosen);

    // Then
    expect(number).toBe(expected);
  });
});

describe("shooterNumberFor", () => {
  const cell = { distanceId: "d-a", endNumber: 1, shotNumber: 1 };

  it("矢のあるマスは、どの所有者も持たない番号の矢でも、選択が別でも、その矢の番号を指定する", () => {
    // Given
    const shots = [shot("d-a", 1, 1, "9", 9, 2), shot("d-a", 1, 2, "9", 9, 1)];

    // When
    const numbers = [1, 2].map((shotNumber) =>
      shooterNumberFor({ owners, shots }, { ...cell, shotNumber }, "user-1", 4),
    );

    // Then
    expect(numbers).toEqual([2, 1]);
  });

  it("空のマスと、端末で取り消した矢や取得した取り消し済みの矢のマスは、選択の番号を指定し、選んでいなければ既定値にする", () => {
    // Given
    const fetched = baseOfServerRound(
      fetchedWithCancelledShot,
      "user-1",
    ).tables;
    const recorded: RoundTables = {
      ...fetched,
      shots: [{ ...shot("d-a", 1, 1, "8", 8, 2), disabled: false }],
    };
    const cancelledHere = applyOperation(
      recorded,
      {
        operation: shotCleared({ distanceId: "d-a" }),
        confirmedFields: undefined,
      },
      [],
    );
    const emptyCell = { ...cell, shotNumber: 2 };
    const cases = [
      [selectRoundState(cancelledHere), cell],
      [selectRoundState(fetched), cell],
      [selectRoundState(fetched), emptyCell],
    ] as const;

    // When
    const numbers = [4, undefined].map((chosen) =>
      cases.map(([state, target]) =>
        shooterNumberFor(state, target, "user-1", chosen),
      ),
    );

    // Then
    expect(numbers).toEqual([
      [4, 4, 4],
      [3, 3, 3],
    ]);
  });
});

describe("reassignHistoryEntry", () => {
  it("記録済みのマスの付け替えは、元の矢の状態から、点数が同じで番号だけが違う状態への、マスの1件になる", () => {
    // Given
    const s = shot("d-a", 1, 2, "X", 10, 2);

    // When
    const entry = reassignHistoryEntry(s, 4);

    // Then
    expect(entry).toEqual({
      distanceId: "d-a",
      endNumber: 1,
      shotNumber: 2,
      before: { alive: true, scoreStr: "X", scoreInt: 10, shooterNumber: 2 },
      after: { alive: true, scoreStr: "X", scoreInt: 10, shooterNumber: 4 },
    });
  });
});

describe("取り消しの列の1件", () => {
  it("空のマスへ書くと、矢が無い状態から点数を持つ状態への、マスの1件になる", () => {
    // Given
    const cell = { distanceId: "d-a", endNumber: 2, shotNumber: 3 };

    // When
    const entry = scoreHistoryEntry([], cell, score);

    // Then
    expect(entry).toEqual({
      distanceId: "d-a",
      endNumber: 2,
      shotNumber: 3,
      before: { alive: false },
      after: { alive: true, scoreStr: "9", scoreInt: 9, shooterNumber: 1 },
    });
  });

  it("記録済みのマスへ書くと、そのマスの前の点数から新しい点数への1件になり、別のマスの矢は前の状態にしない", () => {
    // Given
    const shots = [shot("d-a", 1, 1, "8", 8), shot("d-a", 1, 2, "X", 10)];
    const cell = { distanceId: "d-a", endNumber: 1, shotNumber: 2 };

    // When
    const entry = scoreHistoryEntry(shots, cell, score);

    // Then
    expect(entry).toEqual({
      distanceId: "d-a",
      endNumber: 1,
      shotNumber: 2,
      before: { alive: true, scoreStr: "X", scoreInt: 10, shooterNumber: 1 },
      after: { alive: true, scoreStr: "9", scoreInt: 9, shooterNumber: 1 },
    });
  });

  it("クリアは、前の点数を持つ状態から消えた状態への、マスの1件になる", () => {
    // Given
    const s = shot("d-a", 1, 2, "X", 10, 2);

    // When
    const entry = clearHistoryEntry(s);

    // Then
    expect(entry).toEqual({
      distanceId: "d-a",
      endNumber: 1,
      shotNumber: 2,
      before: { alive: true, scoreStr: "X", scoreInt: 10, shooterNumber: 2 },
      after: { alive: false },
    });
  });
});

describe("buildShotOperation", () => {
  const target = { distanceId: "d-a", endNumber: 2, shotNumber: 3 };

  it("生きている状態は、マスで指し、矢のIDを持たず、射手番号を持つ記録にする", () => {
    // Given

    // When
    const operation = buildShotOperation(
      target,
      { alive: true, ...score, shooterNumber: 2 },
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

  it("消えた状態は、マスで指し、射手番号を持たないクリアにする", () => {
    // Given

    // When
    const operation = buildShotOperation(target, { alive: false }, "e-1");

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

describe("replayHistoryEntry", () => {
  const entry: HistoryEntry = {
    distanceId: "d-a",
    endNumber: 1,
    shotNumber: 2,
    before: { alive: false },
    after: { alive: true, ...score },
  };

  it("マスを生きている状態にするときは、その点数と射手の記録を作り、そのマスを指す", () => {
    // Given

    // When
    const result = replayHistoryEntry(entry, entry.after, "e-1");

    // Then
    expect(result).toEqual({
      operation: {
        type: "shot.recorded",
        eventId: "e-1",
        distanceId: "d-a",
        endNumber: 1,
        shotNumber: 2,
        scoreStr: "9",
        scoreInt: 9,
        shooterNumber: 1,
      },
      pointer: { distanceId: "d-a", endNumber: 1, shotNumber: 2 },
    });
  });

  it("マスを消えた状態にするときは、クリアを作り、そのマスを指したままにする", () => {
    // Given

    // When
    const result = replayHistoryEntry(entry, entry.before, "e-1");

    // Then
    expect(result).toEqual({
      operation: {
        type: "shot.cleared",
        eventId: "e-1",
        distanceId: "d-a",
        endNumber: 1,
        shotNumber: 2,
      },
      pointer: { distanceId: "d-a", endNumber: 1, shotNumber: 2 },
    });
  });

  // 番号2(持ち主が無い)の矢のマスを、番号2のまま直す。
  const unlinkedShot = shot("d-a", 1, 2, "7", 7, 2);
  const cell = { distanceId: "d-a", endNumber: 1, shotNumber: 2 };

  it("一つ戻ると、直しとクリアの前の点数と射手の記録になる", () => {
    // Given
    const fix = scoreHistoryEntry([unlinkedShot], cell, {
      ...score,
      shooterNumber: 2,
    });
    const clear = clearHistoryEntry(unlinkedShot);

    // When
    const operations = [fix, clear].map(
      (e) => replayHistoryEntry(e, e.before, "e-1").operation,
    );

    // Then
    const restored = {
      type: "shot.recorded",
      eventId: "e-1",
      ...cell,
      scoreStr: "7",
      scoreInt: 7,
      shooterNumber: 2,
    };
    expect(operations).toEqual([restored, restored]);
  });

  it("一つ進むと、やり直す書き込みの射手の記録になる", () => {
    // Given
    // 別の端末で射手が付け替わった後の直しは、前の射手と後の射手が異なる。
    const fix = scoreHistoryEntry([unlinkedShot], cell, {
      ...score,
      shooterNumber: 3,
    });

    // When
    const result = replayHistoryEntry(fix, fix.after, "e-1");

    // Then
    expect(result.operation).toMatchObject({
      type: "shot.recorded",
      scoreStr: "9",
      shooterNumber: 3,
    });
  });

  it("空のマスへの記録を戻して進むと、同じ射手の記録になる", () => {
    // Given
    const record = scoreHistoryEntry([], cell, { ...score, shooterNumber: 3 });
    const undone = replayHistoryEntry(record, record.before, "e-1");

    // When
    const redone = replayHistoryEntry(record, record.after, "e-2");

    // Then
    expect([undone.operation.type, redone.operation]).toEqual([
      "shot.cleared",
      expect.objectContaining({ type: "shot.recorded", shooterNumber: 3 }),
    ]);
  });

  it("マスの射手が後で変わっても、戻る・進むは取り消しの列の射手の記録になる", () => {
    // Given
    const shots = [{ ...unlinkedShot }];
    const fix = scoreHistoryEntry(shots, cell, {
      ...score,
      shooterNumber: 2,
    });
    shots[0].shooter_number = 3;

    // When
    const operations = [fix.before, fix.after].map(
      (state) => replayHistoryEntry(fix, state, "e-1").operation,
    );

    // Then
    expect(operations).toEqual([
      expect.objectContaining({ scoreStr: "7", shooterNumber: 2 }),
      expect.objectContaining({ scoreStr: "9", shooterNumber: 2 }),
    ]);
  });
});
