import { describe, expect, it } from "vitest";
import type { Distance, RoundOwner, Shot, SyncOperation } from "../../rules";
import {
  distanceCreated,
  distanceDisabled,
  roundCreated,
  roundDisabled,
  roundTables,
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "../../rules/round-op-test-helpers";
import { seedTargetFace } from "../../rules/target-face-test-helpers";
import {
  appendPending,
  deriveRound,
  EMPTY_RECORD,
  localListOf,
  type RoundRecord,
} from ".";
import { hasAllTargetFaces } from "./view";

const FACE = seedTargetFace("A1");

const distance = (id: string, key: string, meters = 70): Distance => ({
  id,
  position_key: key,
  distance: meters,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: FACE.id,
  is_marked: true,
});

const shot = (distanceId: string, shotNumber: number, score: number): Shot => ({
  distance_id: distanceId,
  end_number: 1,
  shot_number: shotNumber,
  score_str: String(score),
  score_int: score,
  shooter_number: 1,
});

function fetchedRecord(
  overrides: Parameters<typeof roundTables>[0] = {},
  operations: SyncOperation[] = [],
  readOnly = false,
): RoundRecord {
  const tables = roundTables(overrides);
  return appendPending(
    {
      base: { tables: { ...tables, round: { ...tables.round, readOnly } } },
      items: [],
    },
    operations,
  );
}

const pending = (...operations: SyncOperation[]): RoundRecord =>
  appendPending(EMPTY_RECORD, operations);

describe("deriveRound", () => {
  it("写しに変更を重ねた状態と、端末の的の一覧を表示の値にし、導いた表を添える", () => {
    // Given
    const record = fetchedRecord({ distances: [distance("d-1", "a")] }, [
      shotRecorded({ distanceId: "d-1", scoreStr: "9", scoreInt: 9 }),
    ]);

    // When
    const { view, tables } = deriveRound(record, [FACE]);

    // Then
    expect(view.kind).toBe("shown");
    if (view.kind !== "shown") return;
    expect(view.targetFaces).toEqual([FACE]);
    expect(view.state.shots.map((s) => s.score_int)).toEqual([9]);
    expect(tables?.shots).toEqual(view.state.shots);
  });

  it("写しが無ければ、未確定の作成の変更が表す状態を起点にする", () => {
    // Given
    const record = pending(roundCreated());

    // When
    const { view } = deriveRound(record, []);

    // Then
    expect(view.kind).toBe("shown");
    if (view.kind !== "shown") return;
    expect(view.state.roundConfig.format).toBe("indoor");
    expect(view.state.distances.map((d) => d.id)).toEqual(["d-1"]);
  });

  it("見つからないと受け入れた写し(null)と、削除の変更がある記録は、無いと分かっているものにする", () => {
    // Given
    const notFound: RoundRecord = { base: null, items: [] };
    const deleted = fetchedRecord({}, [roundDisabled()]);

    // When
    const views = [deriveRound(notFound, [FACE]), deriveRound(deleted, [FACE])];

    // Then
    expect(views.map(({ view }) => view)).toEqual([
      { kind: "gone" },
      { kind: "gone" },
    ]);
    expect(views.map(({ tables }) => tables)).toEqual([null, null]);
  });

  it("記録が無いか、写しも作成の変更も無ければ(保持の終了、作成の拒否の後)、ラウンドが端末に無いとする", () => {
    // Given
    const afterRejection = pending(distanceCreated(), shotRecorded());

    // When
    const views = [
      deriveRound(undefined, [FACE]).view,
      deriveRound(afterRejection, [FACE]).view,
    ];

    // Then
    expect(views).toEqual([
      { kind: "unready", missing: "round" },
      { kind: "unready", missing: "round" },
    ]);
  });

  it("起点はあるが、端末に的の一覧が無ければ、的が端末に無いとする。空の一覧は的があるとする", () => {
    // Given
    const record = pending(roundCreated());

    // When
    const views = [
      deriveRound(record, null).view,
      deriveRound(record, []).view,
    ];

    // Then
    expect(views[0]).toEqual({ kind: "unready", missing: "targetFaces" });
    expect(views[1].kind).toBe("shown");
  });

  it("内容を持たない表示の値は、呼ぶたびに同じ参照を返す", () => {
    // Given
    const notFound: RoundRecord = { base: null, items: [] };

    // When
    const first = deriveRound(notFound, null).view;
    const second = deriveRound(notFound, null).view;

    // Then
    expect(second).toBe(first);
    expect(deriveRound(undefined, null).view).toBe(
      deriveRound(undefined, null).view,
    );
  });
});

describe("hasAllTargetFaces", () => {
  it("距離の参照する的が全て一覧にあれば真で、1つでも無ければ偽にする。距離が無ければ空の一覧でも真にする", () => {
    // Given
    const distances = [
      distance("d-1", "a"),
      { ...distance("d-2", "b"), target_face_id: "other" },
    ];

    // When
    const results = [
      hasAllTargetFaces([FACE], distances.slice(0, 1)),
      hasAllTargetFaces([FACE], distances),
      hasAllTargetFaces([], []),
    ];

    // Then
    expect(results).toEqual([true, false, true]);
  });
});

describe("localListOf", () => {
  it("自分が所有者の入力中のラウンドだけを一覧にし、完了・削除済み・読むだけ・見つからない・起点の無い記録を含めない。この端末で削除したもの(削除の変更、確定して外れた削除)だけを削除済みにし、見つからないだけのものは含めない", () => {
    // Given
    const records = new Map<string, RoundRecord>([
      ["in-progress", fetchedRecord({ name: "入力中" })],
      ["completed", fetchedRecord({ status: "completed" })],
      [
        "reopened",
        fetchedRecord({ status: "completed" }, [
          roundUpdated({ changes: { status: "in_progress" } }),
        ]),
      ],
      ["deleted", fetchedRecord({}, [roundDisabled()])],
      ["read-only", fetchedRecord({}, [], true)],
      ["not-found", { base: null, items: [] }],
      ["deletion-settled", { base: null, items: [], deletionSettled: true }],
      ["no-origin", pending(shotRecorded())],
    ]);

    // When
    const list = localListOf(records);

    // Then
    expect(list.inProgress.map((item) => item.id)).toEqual([
      "in-progress",
      "reopened",
    ]);
    expect(list.inProgress[0]).toMatchObject({
      name: "入力中",
      roundDate: "2026-09-15",
      format: "outdoor",
      bowType: "recurve",
      owned: true,
      ownerNames: [],
    });
    expect([...list.deleted]).toEqual(["deleted", "deletion-settled"]);
  });

  it("距離を射つ順に並べ、距離ごとの小計とその和を合計にする。無効にした距離と消した矢は数えない", () => {
    // Given
    const record = fetchedRecord(
      {
        distances: [
          distance("d-b", "b", 50),
          distance("d-a", "a", 70),
          distance("d-c", "c", 30),
        ],
        shots: [
          shot("d-a", 1, 10),
          shot("d-a", 2, 9),
          shot("d-b", 1, 8),
          shot("d-c", 1, 7),
        ],
      },
      [
        distanceDisabled("d-c"),
        shotCleared({ distanceId: "d-a", shotNumber: 2 }),
      ],
    );

    // When
    const [item] = localListOf(new Map([["round-1", record]])).inProgress;

    // Then
    expect(item.distances).toEqual([
      { distance: 70, isMarked: true, total: 10 },
      { distance: 50, isMarked: true, total: 8 },
    ]);
    expect(item.total).toBe(18);
  });

  it("作成が未確定のまま記録した矢の点数を、的で判定せずに合計へ含める", () => {
    // Given
    const record = pending(
      roundCreated(),
      shotRecorded({ distanceId: "d-1", scoreStr: "9", scoreInt: 9 }),
    );

    // When
    const [item] = localListOf(new Map([["round-1", record]])).inProgress;

    // Then
    expect(item.total).toBe(9);
  });

  it("削除できるのは、所有者が自分だけのラウンドである", () => {
    // Given
    const owners: RoundOwner[] = [
      { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
      { user_id: "user-2", shooter_number: 2, name: "たなか" },
    ];
    const records = new Map([
      ["alone", fetchedRecord()],
      ["shared", fetchedRecord({ owners })],
    ]);

    // When
    const list = localListOf(records);

    // Then
    expect(list.inProgress.map((item) => [item.id, item.deletable])).toEqual([
      ["alone", true],
      ["shared", false],
    ]);
  });
});
