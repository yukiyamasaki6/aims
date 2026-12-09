import { describe, expect, it } from "vitest";
import {
  roundBase,
  roundCreated,
  roundUpdated as roundUpdatedOp,
} from "./round-op-test-helpers";
import { deriveRoundState, originOf, roundScreenState } from "./round-view";
import type { ScoringTargetFace } from "./scorecard-scoring";
import type { SyncOperation } from "./sync-events";

const roundUpdated: SyncOperation = {
  type: "round.updated",
  eventId: "e1",
  roundId: "r1",
  changes: { name: "更新後" },
};
const completedOp: SyncOperation = {
  type: "round.updated",
  eventId: "e2",
  roundId: "r1",
  changes: { status: "completed" },
};

describe("deriveRoundState", () => {
  const created: SyncOperation = {
    type: "round.created",
    eventId: "c1",
    roundId: "r1",
    name: "作成直後",
    roundDate: "2026-09-20",
    format: "outdoor",
    bowType: "recurve",
    creatorUserId: "user-1",
    distances: [
      {
        eventId: "cd1",
        id: "d1",
        positionKey: "a",
        distance: 70,
        isMarked: true,
        totalEnds: 6,
        arrowsPerEnd: 6,
        targetFaceId: "face-1",
      },
    ],
  };
  const shot: SyncOperation = {
    type: "shot.recorded",
    eventId: "s1",
    distanceId: "d1",
    endNumber: 1,
    shotNumber: 1,
    scoreStr: "10",
    scoreInt: 10,
    shooterNumber: 1,
  };
  const pending = (operation: SyncOperation) => ({
    operation,
    confirmedFields: undefined,
  });

  it("ベースがあるときは、ベースに操作を重ねた状態にする", () => {
    // Given

    // When
    const state = deriveRoundState(roundBase(), [
      pending(roundUpdated),
      pending(completedOp),
    ]);

    // Then
    expect(state?.roundConfig.name).toBe("更新後");
    expect(state?.status).toBe("completed");
  });

  it("ベースが無いときは、作成の操作が表す状態を基準にする", () => {
    // Given

    // When
    const state = deriveRoundState(undefined, [
      pending(created),
      pending(shot),
    ]);

    // Then
    expect(state?.roundConfig.name).toBe("作成直後");
    expect(state?.status).toBe("in_progress");
    expect(state?.shots.map((s) => s.score_int)).toEqual([10]);
  });

  it("矢は的で判定せず、未送信の点数をそのまま反映する", () => {
    // Given

    // When
    const offRing: SyncOperation = {
      ...(shot as Extract<SyncOperation, { type: "shot.recorded" }>),
      scoreStr: "7",
      scoreInt: 7,
    };
    const state = deriveRoundState(undefined, [
      pending(created),
      pending(offRing),
    ]);

    // Then
    expect(state?.shots.map((s) => s.score_int)).toEqual([7]);
  });

  it("ベースが削除の印(null)のときは、nullを返す", () => {
    // Given

    // When
    const state = deriveRoundState(null, [pending(created)]);

    // Then
    expect(state).toBeNull();
  });

  it("ベースも作成の操作も無いときは、nullを返す", () => {
    // Given

    // When
    const results = [
      deriveRoundState(undefined, [pending(roundUpdated)]),
      deriveRoundState(undefined, []),
    ];

    // Then
    expect(results).toEqual([null, null]);
  });
});

describe("roundScreenState", () => {
  const faces: ScoringTargetFace[] = [
    {
      id: "face-1",
      target_face_spots: [
        {
          target_face_rings: [
            { score_str: "10", score_int: 10, z_index: 1, color: "#000000" },
          ],
        },
      ],
    },
  ];

  it("記録のベースに操作を重ねた状態を返す。記録にベースが無ければ、作成の操作が表す状態を起点にする", () => {
    // Given
    const stored = roundBase({ name: "端末" });
    const created = {
      operation: roundCreated({ name: "作成" }),
      confirmedFields: undefined,
    };
    const operation = {
      operation: roundUpdatedOp({ changes: { name: "更新後" } }),
      confirmedFields: undefined,
    };

    // When
    const withBase = roundScreenState(stored.tables, [], faces);
    const createdOrigin = originOf({
      base: undefined,
      operations: [created, operation],
    });
    const withoutBase = roundScreenState(
      createdOrigin ?? stored.tables,
      [created, operation],
      faces,
    );

    // Then
    expect(withBase.state.roundConfig.name).toBe("端末");
    expect(withoutBase.state.roundConfig.name).toBe("更新後");
  });
});
