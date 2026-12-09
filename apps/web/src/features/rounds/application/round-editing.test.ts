import { describe, expect, it, vi } from "vitest";
import {
  roundTablesFromServer,
  shotRecorded,
} from "../domain/round-op-test-helpers";
import { statusOperation } from "../domain/round-progress";
import type { RoundTables } from "../domain/round-tables";
import type { ScoringTargetFace } from "../domain/scorecard-scoring";
import type { SyncOperation } from "../domain/sync-events";
import { createFakeUniqueIds } from "./fake-unique-ids-test-helpers";
import { createRoundEditing } from "./round-editing";

const faces: ScoringTargetFace[] = [
  {
    id: "face-1",
    target_face_spots: [
      {
        target_face_rings: [
          { score_str: "10", score_int: 10, z_index: 3, color: "#000000" },
          { score_str: "9", score_int: 9, z_index: 2, color: "#000000" },
        ],
      },
    ],
  },
];

const distance = {
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 12,
  arrows_per_end: 3,
  target_face_id: "face-1",
  is_marked: true,
};

function tables(status: "in_progress" | "completed"): RoundTables {
  return roundTablesFromServer({
    status,
    roundConfig: {
      name: "R",
      roundDate: "2026-09-01",
      format: "outdoor",
      bowType: "recurve",
    },
    distances: [distance],
    shots: [
      {
        distance_id: "d-1",
        end_number: 1,
        shot_number: 1,
        score_str: "7",
        score_int: 7,
        shooter_number: 1,
      },
    ],
  });
}

// 完了のラウンドで、空のマスへ記録する(表示が変わる)。
const displayChanging = shotRecorded({ shotNumber: 2 });

function setup(options: { state?: "completed" | "in_progress" } = {}) {
  const appended: { roundId: string; operation: SyncOperation }[] = [];
  const append = vi.fn(async (roundId: string, operation: SyncOperation) => {
    appended.push({ roundId, operation });
  });
  const { ids, issued } = createFakeUniqueIds();
  const current = {
    tables: tables(options.state ?? "completed"),
    targetFaces: faces,
  };
  const editing = createRoundEditing({ hub: { append }, ids });
  return { editing, appended, issued, current };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createRoundEditing", () => {
  it("再開が要るとき、元の操作の追記の後に、そのラウンドの列へ入力中に戻す操作を続けて追記し、保存は2回になる", async () => {
    // Given
    const { editing, current, appended, issued } = setup();

    // When
    editing.append("round-1", displayChanging, current);
    await flush();

    // Then
    expect(appended).toEqual([
      { roundId: "round-1", operation: displayChanging },
      {
        roundId: "round-1",
        operation: statusOperation("round-1", "in_progress", issued()[0]),
      },
    ]);
  });

  it("再開が要らないとき(入力中のラウンドへの記録)は、元の操作だけを追記し、ids.next()を消費しない", async () => {
    // Given
    const { editing, current, appended, issued } = setup({
      state: "in_progress",
    });

    // When
    editing.append("round-1", displayChanging, current);
    await flush();

    // Then
    expect(appended.map((item) => item.operation)).toEqual([displayChanging]);
    expect(issued()).toEqual([]);
  });
});
