import { beforeEach, describe, expect, it } from "vitest";
import type { TargetFaceOption } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import {
  readRawStorage,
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

describe("X-1・R-K5 段0の保存の見本(版10)", () => {
  it("旧い実装が書いた保存を、新しい所有者が読み、表示し、未送信の変更をラウンドごとに列の順で送る", async () => {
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

  it("新しい所有者が足した変更は、見本の全ての行より後の連番で保存され、見本の変更の後に送られる", async () => {
    // Given
    await seedSampleStorage();
    const sampleKeys = (await readRawStorage()).ops.map(
      ({ key }) => key as number,
    );
    const harness = createRecordsHarness({
      faces: sampleFaces(),
      session: signedIn(SAMPLE_USERS.A),
    });
    harness.records.start(SAMPLE_USERS.A);
    await flush();

    // When
    const result = harness.records.setShot(
      round(1),
      {
        distanceId: "20000000-0000-4000-8000-000000000012",
        endNumber: 2,
        shotNumber: 1,
      },
      { scoreStr: "8", scoreInt: 8, shooterNumber: 1 },
    );
    await harness.records.settled();
    harness.send.setAuto(appliedAll);
    await flush();

    // Then
    expect(result.effective).toBe(true);
    const added = (await readRawStorage()).ops.filter(
      ({ key }) => !sampleKeys.includes(key as number),
    );
    expect(
      added.map(({ value }) => (value as { eventId: string }).eventId),
    ).toEqual(["id-1"]);
    expect(added[0].key).toBeGreaterThan(Math.max(...sampleKeys));
    const roundOne = harness.send
      .sent()
      .flat()
      .filter((id) =>
        [event(6), event(7), event(10), event(11), event(13), "id-1"].includes(
          id,
        ),
      );
    expect(roundOne).toEqual([
      event(6),
      event(7),
      event(10),
      event(11),
      event(13),
      "id-1",
    ]);
  });
});
