import { describe, expect, it, vi } from "vitest";
import type { Distance, RoundStatus, SyncOperation } from "../../rules";
import {
  roundTables,
  roundUpdated,
  shotRecorded,
} from "../../rules/round-op-test-helpers";
import { seedTargetFace } from "../../rules/target-face-test-helpers";
import { appendIntent, deriveRound, type RoundRecord } from ".";

const FACE = seedTargetFace("A1");
const FACES = [FACE];

const distance: Distance = {
  id: "d-1",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: FACE.id,
  is_marked: true,
};

// 矢が1本(10点、射手1)ある、距離1つのラウンドの記録。
function recordOf(status: RoundStatus): RoundRecord {
  return {
    base: {
      tables: roundTables({
        status,
        distances: [distance],
        shots: [
          {
            distance_id: "d-1",
            end_number: 1,
            shot_number: 1,
            score_str: "10",
            score_int: 10,
            shooter_number: 1,
          },
        ],
      }),
    },
    items: [],
  };
}

function intend(record: RoundRecord, operation: SyncOperation) {
  const { tables } = deriveRound(record, FACES);
  if (!tables) throw new Error("表示できる記録で呼ぶ");
  const newId = vi.fn(() => "e-reopen");
  const result = appendIntent(
    { roundId: "round-1", record, tables },
    operation,
    FACES,
    newId,
  );
  return { result, newId };
}

describe("appendIntent", () => {
  it("入力中のラウンドへの矢は、その変更だけを記録へ足し、適用後の状態を返す。IDを払い出さない", () => {
    // Given
    const record = recordOf("in_progress");
    const operation = shotRecorded({
      shotNumber: 2,
      scoreStr: "9",
      scoreInt: 9,
    });

    // When
    const { result, newId } = intend(record, operation);

    // Then
    expect(result.operations).toEqual([operation]);
    expect(result.record.items.map((item) => item.operation)).toEqual([
      operation,
    ]);
    expect(result.applied.state.shots.map((s) => s.score_int)).toEqual([10, 9]);
    expect(result.applied.effective).toBe(true);
    expect(newId).not.toHaveBeenCalled();
  });

  it("完了のラウンドの矢を変えると、入力中へ戻す変更を同じ呼出しで続けて足し、2つを1つのまとまりとして返す", () => {
    // Given
    const record = recordOf("completed");
    const operation = shotRecorded({ scoreStr: "9", scoreInt: 9 });

    // When
    const { result, newId } = intend(record, operation);

    // Then
    expect(result.operations).toEqual([
      operation,
      {
        type: "round.updated",
        eventId: "e-reopen",
        roundId: "round-1",
        changes: { status: "in_progress" },
      },
    ]);
    expect(result.record.items.map((item) => item.operation)).toEqual(
      result.operations,
    );
    expect(result.applied.state.status).toBe("in_progress");
    expect(newId).toHaveBeenCalledTimes(1);
  });

  it("完了のラウンドでも、設定の変更と、同じ点数の上書きでは入力中へ戻さない", () => {
    // Given
    const record = recordOf("completed");
    const operations = [
      roundUpdated({ changes: { name: "名前" } }),
      shotRecorded({ shooterNumber: 2 }),
    ];

    // When
    const results = operations.map(
      (operation) => intend(record, operation).result,
    );

    // Then
    expect(results.map((result) => result.operations.length)).toEqual([1, 1]);
    expect(results.map((result) => result.applied.state.status)).toEqual([
      "completed",
      "completed",
    ]);
  });

  it("状態が変わらない変更(同じ値の上書き、規則で効かない矢)は、足すが、変わらなかったことを返す", () => {
    // Given
    const record = recordOf("in_progress");
    const operations = [
      shotRecorded(),
      shotRecorded({ endNumber: 99, scoreStr: "9", scoreInt: 9 }),
    ];

    // When
    const results = operations.map(
      (operation) => intend(record, operation).result,
    );

    // Then
    expect(results.map((result) => result.applied.effective)).toEqual([
      false,
      false,
    ]);
    expect(results.map((result) => result.record.items.length)).toEqual([1, 1]);
  });

  it("戻りの表は、足した後の記録から導いた表と同じである", () => {
    // Given
    const record = recordOf("completed");

    // When
    const { result } = intend(record, shotRecorded({ shotNumber: 3 }));

    // Then
    expect(result.tables).toEqual(deriveRound(result.record, FACES).tables);
  });
});
