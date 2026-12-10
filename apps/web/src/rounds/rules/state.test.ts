import { describe, expect, it } from "vitest";
import {
  isRoundInProgress,
  type RoundOwner,
  type RoundTables,
  selectRoundState,
} from ".";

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
});

describe("isRoundInProgress", () => {
  it("削除されておらず、状態が入力中のときだけ真になる", () => {
    // Given

    // When
    const results = (
      [
        { status: "in_progress", roundDisabled: false },
        { status: "completed", roundDisabled: false },
        { status: "in_progress", roundDisabled: true },
      ] as const
    ).map((round) => isRoundInProgress(round));

    // Then
    expect(results).toEqual([true, false, false]);
  });
});
