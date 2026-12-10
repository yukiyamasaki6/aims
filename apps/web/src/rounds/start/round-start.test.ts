import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundPath } from "@/routes";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  flush,
  USER,
} from "../ledger/round-records-test-helpers";
import type { Preset } from "../rules";
import { createRoundStart, roundDateOf } from "./round-start";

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

describe("roundDateOf", () => {
  it("端末の時差を足した時刻の日付を、YYYY-MM-DDで返す(UTCで前日でも、端末のローカルの日付になる)", () => {
    // Given
    const justBeforeMidnightJst = Date.UTC(2026, 11, 9, 14, 59, 59, 999);
    const midnightJst = Date.UTC(2026, 11, 9, 15, 0, 0, 0);

    // When
    const before = roundDateOf(justBeforeMidnightJst, JST);
    const at = roundDateOf(midnightJst, JST);
    const utc = roundDateOf(midnightJst, 0);

    // Then
    expect(before).toBe("2026-12-09");
    expect(at).toBe("2026-12-10");
    expect(utc).toBe("2026-12-09");
  });

  it("西の時差では、UTCより前の日付になる", () => {
    // Given
    const earlyUtc = Date.UTC(2026, 0, 1, 3, 0, 0);

    // When
    const date = roundDateOf(earlyUtc, -300);

    // Then
    expect(date).toBe("2025-12-31");
  });
});

describe("createRoundStart", () => {
  async function setup(options: { offline?: boolean } = {}) {
    const ledger = createRecordsHarness();
    ledger.records.start(USER);
    await flush();
    const navigation = createFakePageNavigation();
    const connectivity = createFakeConnectivity(options.offline ?? false);
    const roundStart = createRoundStart({
      records: ledger.records,
      clock: createManualClock(Date.UTC(2026, 11, 9, 15, 30), JST),
      connectivity,
      pageNavigation: navigation.pageNavigation,
    });
    return { ledger, navigation, connectivity, roundStart };
  }

  describe("start", () => {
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
      });
      expect(view.state.distances).toEqual([]);
    });

    it("プリセットがあれば、その種別・弓種と、位置の順の距離でラウンドを作らせる", async () => {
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
      expect(view.state.distances.map((d) => d.distance)).toEqual([70, 50]);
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
      await flush();
      expect(settled).toHaveBeenCalledOnce();
    });

    it("オフラインでも、ラウンドを作らせて詳細へ移る", async () => {
      // Given
      const { ledger, navigation, roundStart } = await setup({
        offline: true,
      });

      // When
      roundStart.start(null);

      // Then
      expect(ledger.records.list()?.inProgress).toHaveLength(1);
      expect(navigation.go).toHaveBeenCalledOnce();
    });
  });

  describe("whenOnline", () => {
    it("オフラインなら、通信が戻ったときに1回だけ合図する", async () => {
      // Given
      const { connectivity, roundStart } = await setup({ offline: true });
      const listener = vi.fn();
      roundStart.whenOnline(listener);

      // When
      connectivity.goOnline();

      // Then
      expect(listener).toHaveBeenCalledOnce();
    });
  });
});
