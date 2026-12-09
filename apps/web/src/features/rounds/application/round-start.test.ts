import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import { roundPath } from "@/routes";
import type { Preset } from "../domain/preset";
import { roundCreatedDraftOf } from "../domain/round-start";
import { createFakeUniqueIds } from "./fake-unique-ids-test-helpers";
import { createRoundStart } from "./round-start";

// UTCでも日本時間でも2026-09-29になる時刻。
const NOW = Date.parse("2026-09-29T12:00:00.000Z");

const preset: Preset = {
  id: "preset-1",
  name: "プリセット",
  format: "indoor",
  bow_type: "compound",
  preset_distances: [
    {
      id: "d2",
      position_key: "1-2",
      distance: 25,
      is_marked: false,
      total_ends: 10,
      arrows_per_end: 3,
      target_face_id: "face-2",
      target_faces: { size: 122, target_face_spots: [] },
    },
    {
      id: "d1",
      position_key: "1-1",
      distance: 18,
      is_marked: true,
      total_ends: 20,
      arrows_per_end: 3,
      target_face_id: "face-1",
      target_faces: { size: 122, target_face_spots: [] },
    },
  ],
};

// 追記の呼び出しと遷移の順序を、1つの列に積んで観測する。追記の保存は終わらない(待たずに進むことを確かめるため)。
function setup(options: { utcOffsetMinutes?: number } = {}) {
  const calls: string[] = [];
  const clock = createManualClock(NOW, options.utcOffsetMinutes);
  const append = vi.fn((_roundId: string, _operation: unknown) => {
    calls.push("append");
    return new Promise<void>(() => {});
  });
  const { pageNavigation } = createFakePageNavigation({ log: calls });
  const { ids, issued } = createFakeUniqueIds();
  const roundStart = createRoundStart({
    hub: { append, userId: () => "user-record" },
    ids,
    clock,
    pageNavigation,
  });
  return { roundStart, clock, append, calls, issued };
}

// 追記した作成の操作のラウンドID。
function appendedRoundId(append: { mock: { calls: unknown[][] } }): string {
  return (append.mock.calls[0][1] as { roundId: string }).roundId;
}

describe("createRoundStart", () => {
  describe("開始できる場合", () => {
    it("プリセット未選択では、作成をそのラウンドの列へ1回だけ追記する", () => {
      // Given
      const { roundStart, append } = setup();

      // When
      roundStart.startRound(null);

      // Then
      expect(append).toHaveBeenCalledTimes(1);
      const [roundId, operation] = append.mock.calls[0] as [
        string,
        { type: string; roundId: string; eventId: string },
      ];
      expect(operation.type).toBe("round.created");
      expect(roundId).toBe(operation.roundId);
    });

    it("操作・ラウンド・各距離のIDは、全て新しい互いに異なる値で振られ、IDの数が距離の数と対応する", () => {
      // Given
      const { roundStart, append, issued } = setup();

      // When
      roundStart.startRound(preset);

      // Then
      const operation = append.mock.calls[0][1] as {
        eventId: string;
        roundId: string;
        distances: { eventId: string; id: string }[];
      };
      const used = [
        operation.eventId,
        operation.roundId,
        ...operation.distances.flatMap((d) => [d.eventId, d.id]),
      ];
      expect(operation.distances).toHaveLength(2);
      expect(used).toHaveLength(6);
      expect(new Set(used).size).toBe(6);
      expect(new Set(used)).toEqual(new Set(issued()));
    });

    it("プリセット選択時の追記は、下書きにIDと端末の記録の利用者(作成者)を足しただけで、内容を変えない", () => {
      // Given
      const { roundStart, append } = setup();

      // When
      roundStart.startRound(preset);

      // Then
      const operation = append.mock.calls[0][1] as {
        eventId: string;
        roundId: string;
        distances: { eventId: string; id: string }[];
      };
      const {
        eventId: _eventId,
        roundId: _roundId,
        distances,
        ...rest
      } = operation;
      const draft = roundCreatedDraftOf(preset, NOW, 0);
      expect(rest).toEqual({
        ...draft,
        creatorUserId: "user-record",
        distances: undefined,
      });
      expect(
        distances.map(({ eventId: _e, id: _i, ...content }) => content),
      ).toEqual(draft.distances);
    });

    it("実施日は、手続きが読んだ時計の時刻と時差から求めたローカルの日付になる", () => {
      // Given
      const { roundStart, append, clock } = setup({ utcOffsetMinutes: 540 });
      clock.advance(24 * 60 * 60 * 1000);

      // When
      roundStart.startRound(null);

      // Then
      const operation = append.mock.calls[0][1] as { roundDate: string };
      expect(operation.roundDate).toBe(
        roundCreatedDraftOf(null, clock.now(), 540).roundDate,
      );
      expect(operation.roundDate).toBe("2026-09-30");
    });

    it("作成を追記し、端末への保存の完了を待たずに、詳細の画面へ進む", () => {
      // Given
      const { roundStart, append, calls } = setup();

      // When
      roundStart.startRound(null);

      // Then
      expect(calls).toEqual([
        "append",
        `go:${roundPath(appendedRoundId(append))}`,
      ]);
    });
  });
});
