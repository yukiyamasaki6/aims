import { describe, expect, it } from "vitest";
import {
  isRoundInProgress,
  type RoundConfig,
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
  mode: "shots" as const,
  total: null,
});
const shot = (distanceId: string, end: number) => ({
  distance_id: distanceId,
  end_number: end,
  shot_number: 1,
  score_str: "10",
  score_int: 10,
  shooter_number: 1,
  x: null,
  y: null,
});
const config: RoundConfig = {
  name: "n",
  roundDate: "2026-09-01",
  format: "outdoor",
  bowType: "recurve",
  category: "practice",
  weather: null,
  wind: null,
};

// 利用者`user-1`は番号1の所有者で、番号2はどの所有者も持たない。
const owners: RoundOwner[] = [
  { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
];

const tables: RoundTables = {
  round: {
    config,
    status: "in_progress",
    mode: "target",
    arrowCount: null,
    disabled: false,
    readOnly: false,
  },
  owners,
  invite: null,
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
      mode: "target",
      arrowCount: null,
      roundConfig: config,
      distances: [distance("d-1", "a")],
      shots: [shot("d-1", 1)],
      owners,
      invite: null,
      roundDisabled: false,
      readOnly: false,
    });
  });
});

describe("selectRoundState(削除済みと閲覧のみ)", () => {
  it("ラウンドが削除済みであること、自分が所有者でない(読むだけ)ことを、そのまま状態に持つ", () => {
    // Given
    const readOnlyDeleted: RoundTables = {
      ...tables,
      round: { ...tables.round, disabled: true, readOnly: true },
    };

    // When
    const state = selectRoundState(readOnlyDeleted);

    // Then
    expect(state.roundDisabled).toBe(true);
    expect(state.readOnly).toBe(true);
  });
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
