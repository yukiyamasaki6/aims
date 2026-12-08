import { describe, expect, it } from "vitest";
import { roundCreated } from "./round-op-test-helpers";
import {
  baseOfServerRound,
  type RoundTables,
  roundTablesFromCreated,
  type ServerRound,
  selectRoundState,
} from "./round-tables";
import type { RoundOwner } from "./scorecard-types";
import { cellOfShot, shotCellKey } from "./shot-cell";

const distance = (id: string, key: string) => ({
  id,
  position_key: key,
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
});
const shot = (distanceId: string, end: number) => ({
  distance_id: distanceId,
  end_number: end,
  shot_number: 1,
  score_str: "10",
  score_int: 10,
  shooter_number: 1,
});
const config = {
  name: "n",
  roundDate: "2026-09-01",
  format: "outdoor",
  bowType: "recurve",
};

// 利用者`user-1`は番号1の所有者で、番号2はどの所有者も持たない。
const owners: RoundOwner[] = [
  { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
];

const tables: RoundTables = {
  round: { config, status: "in_progress", disabled: false, readOnly: false },
  owners,
  distances: [
    { ...distance("d-1", "a"), disabled: false },
    { ...distance("d-2", "b"), disabled: true },
  ],
  shots: [shot("d-1", 1), shot("d-2", 1)],
};

describe("selectRoundState", () => {
  it("削除済みの距離と、削除した距離の矢を除き、disabledの列を落とす", () => {
    // Given

    // When
    const state = selectRoundState(tables);

    // Then
    expect(state).toEqual({
      status: "in_progress",
      roundConfig: config,
      distances: [distance("d-1", "a")],
      shots: [shot("d-1", 1)],
      owners,
      roundDisabled: false,
      ownerNames: [],
      readOnly: false,
    });
  });

  it.each([
    ["表が読むだけでない", false],
    ["表が読むだけ", true],
  ])("%sなら、状態のreadOnlyにその値を表す", (_name, readOnly) => {
    // Given
    const stored: RoundTables = {
      ...tables,
      round: { ...tables.round, readOnly },
    };

    // When
    const state = selectRoundState(stored);

    // Then
    expect(state.readOnly).toBe(readOnly);
  });

  it.each([
    ["読むだけ", true, ["佐藤", "鈴木"]],
    ["読むだけでない", false, []],
  ])(
    "表が%sなら、状態のownerNamesは、読むだけのときだけ名前のある所有者の名前を加わった順にする",
    (_name, readOnly, names) => {
      // Given
      const stored: RoundTables = {
        ...tables,
        round: { ...tables.round, readOnly },
        owners: [
          { user_id: "user-2", shooter_number: 2, name: "佐藤" },
          { user_id: "user-numberless", shooter_number: null, name: null },
          { user_id: "user-3", shooter_number: null, name: "鈴木" },
        ],
      };

      // When
      const state = selectRoundState(stored);

      // Then
      expect(state.ownerNames).toEqual(names);
    },
  );

  it("作成の操作が表す作成直後のラウンドは、読むだけでない", () => {
    // Given
    const operation = roundCreated() as Parameters<
      typeof roundTablesFromCreated
    >[0];

    // When
    const state = selectRoundState(roundTablesFromCreated(operation));

    // Then
    expect(state.readOnly).toBe(false);
  });

  it("ラウンドの状態を、statusで表す", () => {
    // Given

    // When
    const state = selectRoundState({
      ...tables,
      round: { config, status: "completed", disabled: false, readOnly: false },
    });

    // Then
    expect(state.status).toBe("completed");
  });

  it("削除済みのラウンドは、roundDisabledで表す", () => {
    // Given

    // When
    const state = selectRoundState({
      ...tables,
      round: { config, status: "in_progress", disabled: true, readOnly: false },
    });

    // Then
    expect(state.roundDisabled).toBe(true);
  });
});

describe("baseOfServerRound", () => {
  const rowShot = (distanceId: string, end: number, shooterNumber = 1) => ({
    ...shot(distanceId, end),
    shooter_number: shooterNumber,
  });
  const ownerRow = (
    userId: string,
    shooterNumber: number | null,
    createdAt = "2026-09-15T00:00:00+00:00",
    name: string | null = null,
  ): ServerRound["owners"][number] => ({
    user_id: userId,
    shooter_number: shooterNumber,
    created_at: createdAt,
    users: { name },
  });
  const serverRound: ServerRound = {
    id: "round-1",
    name: config.name,
    date: config.roundDate,
    format: config.format,
    bow_type: config.bowType,
    status: "completed",
    owners: [ownerRow("user-1", 1)],
    distances: [
      {
        ...distance("d-1", "a"),
        shots: [rowShot("d-1", 1), rowShot("d-1", 2, 2)],
      },
      { ...distance("d-2", "b"), shots: [rowShot("d-2", 1)] },
    ],
  };

  it("取得した距離と、距離ごとの矢を、まとめて表に入れる", () => {
    // Given

    // When
    const result = baseOfServerRound(serverRound, "user-1");

    // Then
    expect(result.tables.distances.map((d) => d.id)).toEqual(["d-1", "d-2"]);
    expect(
      result.tables.shots.map((s) => [
        shotCellKey(cellOfShot(s)),
        s.shooter_number,
      ]),
    ).toEqual([
      ["d-1:1:1", 1],
      ["d-1:2:1", 2],
      ["d-2:1:1", 1],
    ]);
  });

  it("所有者を、加わった順(同時は利用者ID順)に、番号の無い所有者と名前の無い所有者も含めて表に入れる", () => {
    // Given
    const response: ServerRound = {
      ...serverRound,
      owners: [
        ownerRow("user-c", null, "2026-09-16T00:00:00+00:00", "鈴木"),
        ownerRow("user-b", 4, "2026-09-15T00:00:00+00:00", "佐藤"),
        ownerRow("user-a", 2, "2026-09-15T00:00:00+00:00"),
      ],
    };

    // When
    const result = baseOfServerRound(response, "user-a");

    // Then
    expect(result.tables.owners).toEqual([
      { user_id: "user-a", shooter_number: 2, name: null },
      { user_id: "user-b", shooter_number: 4, name: "佐藤" },
      { user_id: "user-c", shooter_number: null, name: "鈴木" },
    ]);
  });

  it.each([
    ["番号を持つ所有者の1人", "user-1", false],
    ["番号を持たない所有者の1人", "user-numberless", false],
    ["所有者でない", "user-3", true],
  ])(
    "利用者が%sなら、読むだけかを所有者の中にいるかで表す",
    (_name, userId, readOnly) => {
      // Given
      const response: ServerRound = {
        ...serverRound,
        owners: [ownerRow("user-1", 1), ownerRow("user-numberless", null)],
      };

      // When
      const result = baseOfServerRound(response, userId);

      // Then
      expect(result.tables.round.readOnly).toBe(readOnly);
    },
  );

  it("ラウンドの設定と状態を表に入れ、ラウンドと距離の行を削除されていないものにする", () => {
    // Given

    // When
    const result = baseOfServerRound(serverRound, "user-1");

    // Then
    expect(result.tables.round).toEqual({
      config,
      status: "completed",
      disabled: false,
      readOnly: false,
    });
    expect(result.tables.distances[0]).toEqual({
      ...distance("d-1", "a"),
      disabled: false,
    });
    expect(result.tables.shots[0]).toEqual(rowShot("d-1", 1));
  });
});
