import { beforeEach, describe, expect, it } from "vitest";
import type { TargetFaceOption } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import {
  resetIndexedDb,
  SAMPLE_USERS,
  seedSampleStorage,
} from "./record-storage-test-helpers";
import {
  appliedAll,
  createRecordsHarness,
  flush,
  signedIn,
} from "./round-records-test-helpers";

// 見本のラウンドと変更のID。
const round = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const event = (n: number) =>
  `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// 見本の距離が使う的。点数の規則は公式の的(10点的)と同じにする。
function sampleFaces(): TargetFaceOption[] {
  return [
    "b1000000-0000-0000-0000-000000000010",
    "b1000000-0000-0000-0000-000000000002",
  ].map((id) => ({ ...seedTargetFace("A1"), id }));
}

beforeEach(() => {
  resetIndexedDb();
});

describe("X-1・R-K5 保存の見本(版10)", () => {
  it("配布済みの版が書いた保存を、記録の持ち主が読み、表示し、未送信の変更をラウンドごとに列の順で送る", async () => {
    // Given
    await seedSampleStorage();
    const harness = createRecordsHarness({
      faces: sampleFaces(),
      session: signedIn(SAMPLE_USERS.A),
    });
    harness.send.setAuto(appliedAll);

    // When
    harness.records.start(SAMPLE_USERS.A);
    await flush();
    await harness.records.settled();

    // Then: 表示できる
    expect(harness.records.round(round(1))).toMatchObject({
      kind: "shown",
      state: {
        roundConfig: { name: "70mラウンド（午後）", roundDate: "2026-12-02" },
        status: "in_progress",
      },
    });
    expect(harness.records.round(round(3)).kind).toBe("gone");
    expect(harness.records.round(round(4)).kind).toBe("unready");
    expect(harness.records.list()).toEqual({
      inProgress: [
        expect.objectContaining({ id: round(1) }),
        expect.objectContaining({ id: round(2), name: "18mラウンド" }),
      ],
      deleted: new Set([round(3)]),
    });

    // Then: 確定済みの変更は送らず、欠番(seq 10)の前後を含めて、ラウンドごとに列の順で送る
    const sentOf = (ids: string[]) =>
      harness.send.sent().filter((sent) => sent.some((id) => ids.includes(id)));
    expect(
      sentOf([event(6), event(7), event(10), event(11), event(13)]),
    ).toEqual([[event(6)], [event(7)], [event(10)], [event(11)], [event(13)]]);
    expect(sentOf([event(14)])).toEqual([[event(14)]]);
    expect(sentOf([event(15)])).toEqual([[event(15)]]);
    expect(harness.send.sent()).toHaveLength(7);
    expect(harness.records.hasUnsent(round(1))).toBe(false);
  });
});
