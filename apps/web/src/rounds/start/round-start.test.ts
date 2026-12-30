import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundPath } from "@/routes";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import { createManualClock } from "@/signals/signals-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  startRecords,
} from "../ledger/round-records-test-helpers";
import type { Preset } from "../rules";
import type { SheetRead } from "../sheet-reading";
import { createRoundStart } from "./round-start";

const A1 = "a1000000-0000-0000-0000-000000000001";

const preset: Preset = {
  id: "preset-1",
  name: "70mラウンド",
  format: "indoor",
  bow_type: "compound",
  preset_distances: [
    {
      id: "pd-2",
      position_key: "b",
      distance: 50,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 3,
      target_face_id: A1,
      target_faces: { size: 80, target_face_spots: [] },
    },
    {
      id: "pd-1",
      position_key: "a",
      distance: 70,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: A1,
      target_faces: { size: 122, target_face_spots: [] },
    },
  ],
};

const JST = 540;

beforeEach(async () => {
  await resetIndexedDb();
});

describe("createRoundStart", () => {
  async function setup() {
    const ledger = createRecordsHarness();
    await startRecords(ledger.records);
    const navigation = createFakePageNavigation();
    const roundStart = createRoundStart({
      records: ledger.records,
      clock: createManualClock(Date.UTC(2026, 11, 9, 15, 30), JST),
      pageNavigation: navigation.pageNavigation,
    });
    return { ledger, navigation, roundStart };
  }

  describe("start", () => {
    it.each([
      [
        "東の時差で、UTCでは前日の終わりが端末の日付では当日の0時",
        Date.UTC(2026, 11, 9, 15, 0, 0, 0),
        JST,
        "2026-12-10",
      ],
      [
        "東の時差で、当日の0時の1ミリ秒前は前日",
        Date.UTC(2026, 11, 9, 14, 59, 59, 999),
        JST,
        "2026-12-09",
      ],
      [
        "時差が0ならUTCの日付",
        Date.UTC(2026, 11, 9, 15, 0, 0, 0),
        0,
        "2026-12-09",
      ],
      [
        "西の時差では、UTCより前の日付",
        Date.UTC(2026, 0, 1, 3, 0, 0),
        -300,
        "2025-12-31",
      ],
    ])(
      "開始の日付は、端末の時差を足した日付になる: %s",
      async (_label, now, offset, expected) => {
        // Given
        const ledger = createRecordsHarness();
        await startRecords(ledger.records);
        const roundStart = createRoundStart({
          records: ledger.records,
          clock: createManualClock(now, offset),
          pageNavigation: createFakePageNavigation().pageNavigation,
        });

        // When
        roundStart.start(null);

        // Then
        const [created] = ledger.records.list()?.inProgress ?? [];
        const view = ledger.records.round(created.id);
        expect(view.kind === "shown" && view.state.roundConfig.roundDate).toBe(
          expected,
        );
      },
    );

    it("プリセットが無ければ、開始の日付で、距離の無い屋外・リカーブのラウンドを記録の持ち主に作らせ、そのラウンドの詳細へ移る", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup();

      // When
      roundStart.start(null);

      // Then
      const [roundId] =
        ledger.records.list()?.inProgress.map((r) => r.id) ?? [];
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(roundPath(roundId));
      const view = ledger.records.round(roundId);
      expect(view.kind).toBe("shown");
      if (view.kind !== "shown") return;
      expect(view.state.roundConfig).toEqual({
        name: "",
        roundDate: "2026-12-10",
        format: "outdoor",
        bowType: "recurve",
        category: "practice",
        weather: null,
        wind: null,
      });
      expect(view.state.distances).toEqual([]);
    });

    it("プリセットがあれば、その種別・弓種と、距離でラウンドを作らせる", async () => {
      // Given
      const { ledger, roundStart } = await setup();

      // When
      roundStart.start(preset);

      // Then
      const [round] = ledger.records.list()?.inProgress ?? [];
      const view = ledger.records.round(round.id);
      if (view.kind !== "shown") throw new Error("表示できない");
      expect(view.state.roundConfig).toMatchObject({
        format: "indoor",
        bowType: "compound",
      });
      expect(view.state.distances).toHaveLength(2);
    });

    it("端末の保存の完了を待たずに、同じ呼び出しの中で詳細へ移る", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup();
      const settled = vi.fn();

      // When
      roundStart.start(null);
      void ledger.records.settled().then(settled);

      // Then
      expect(navigation.go).toHaveBeenCalledOnce();
      expect(settled).not.toHaveBeenCalled();
      await ledger.records.settled();
      expect(settled).toHaveBeenCalledOnce();
    });
  });

  describe("startBlankBale", () => {
    it("開始の日付で、プリセット無しと同じ種別・弓種の、射数0で距離の無い近射を記録の持ち主に作らせ、その詳細へ移る", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup();

      // When
      roundStart.startBlankBale();

      // Then
      const [roundId] =
        ledger.records.list()?.inProgress.map((r) => r.id) ?? [];
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(roundPath(roundId));
      const view = ledger.records.round(roundId);
      if (view.kind !== "shown") throw new Error(view.kind);
      expect(view.state.mode).toBe("blank_bale");
      expect(view.state.arrowCount).toBe(0);
      expect(view.state.roundConfig).toEqual({
        name: "",
        roundDate: "2026-12-10",
        format: "outdoor",
        bowType: "recurve",
        category: "practice",
        weather: null,
        wind: null,
      });
      expect(view.state.distances).toEqual([]);
    });
  });

  describe("startFromSheet", () => {
    // 1区画の1行目の1射目に10を読んだ写真。
    const arrows = new Array<number>(144).fill(12);
    arrows[0] = 1;
    const read: SheetRead = {
      arrows,
      format: "indoor",
      bow: "compound",
      units: [{ index: 0, distance: 18, face: "Indoor 60cm Compound" }],
      date: null,
    };

    it("開始の日付で、読んだ種別・弓種・距離・的・矢のラウンドを作らせ、そのラウンドの詳細へ移る", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup();

      // When
      roundStart.startFromSheet(read);

      // Then
      const [roundId] =
        ledger.records.list()?.inProgress.map((r) => r.id) ?? [];
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(roundPath(roundId));
      const view = ledger.records.round(roundId);
      if (view.kind !== "shown") throw new Error(view.kind);
      expect(view.state.roundConfig).toMatchObject({
        roundDate: "2026-12-10",
        format: "indoor",
        bowType: "compound",
      });
      expect(view.state.distances).toMatchObject([{ distance: 18 }]);
      expect(view.state.shots).toHaveLength(1);
    });

    it("作ったラウンドのIDを、移る前に知らせる", async () => {
      // Given
      const { navigation, roundStart } = await setup();
      const onCreated = vi.fn(() => {
        expect(navigation.go).not.toHaveBeenCalled();
      });

      // When
      roundStart.startFromSheet(read, onCreated);

      // Then
      expect(onCreated).toHaveBeenCalledOnce();
    });

    it("矢が読めていなければ、ラウンドを作らず、移らない", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup();

      // When
      const moved = await roundStart.startFromSheet({
        ...read,
        arrows: new Array<number>(144).fill(12),
      });

      // Then
      expect(moved).toBe(false);
      expect(navigation.go).not.toHaveBeenCalled();
      expect(ledger.records.list()?.inProgress).toEqual([]);
    });
  });
});
