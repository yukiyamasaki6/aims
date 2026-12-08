import { describe, expect, it } from "vitest";
import {
  distanceUpdated,
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "./round-op-test-helpers";
import { nextBatch, type OutboxItem } from "./send-queue";
import type { SyncOperation } from "./sync-events";

const item = (operation: SyncOperation): OutboxItem => ({
  eventId: operation.eventId,
  operation,
});
const shot = (eventId: string, distanceId = "d-1") =>
  item(shotRecorded({ eventId, distanceId }));
const clear = (eventId: string, distanceId = "d-1") =>
  item(shotCleared({ eventId, distanceId }));

const ids = (batch: OutboxItem[]) => batch.map((entry) => entry.eventId);

describe("nextBatch", () => {
  it("送る操作が無ければ、空にする", () => {
    // Given

    // When
    const batch = nextBatch([], new Set());

    // Then
    expect(batch).toEqual([]);
  });

  it("先頭が矢の記録なら、続く同じ距離の矢の記録をまとめ、種類か距離が変わる手前で止める", () => {
    // Given
    const outbox = [
      shot("a"),
      shot("b"),
      clear("c"),
      shot("d"),
      shot("e", "d-2"),
    ];

    // When
    const batch = nextBatch(outbox, new Set());

    // Then
    expect(ids(batch)).toEqual(["a", "b"]);
  });

  it("矢の消去も、続く同じ距離の矢の消去をまとめる", () => {
    // Given
    const outbox = [clear("a"), clear("b"), shot("c")];

    // When
    const batch = nextBatch(outbox, new Set());

    // Then
    expect(ids(batch)).toEqual(["a", "b"]);
  });

  it("矢以外の操作は、続く操作によらず1件だけにする", () => {
    // Given
    const outbox = [
      item(roundUpdated({ eventId: "u1" })),
      item(roundUpdated({ eventId: "u2" })),
    ];
    const distance = [item(distanceUpdated({ eventId: "d1" })), shot("s")];

    // When
    const batches = [
      nextBatch(outbox, new Set()),
      nextBatch(distance, new Set()),
    ];

    // Then
    expect(batches.map(ids)).toEqual([["u1"], ["d1"]]);
  });

  it("矢は1つの要求に100件までまとめる", () => {
    // Given
    const outbox = Array.from({ length: 101 }, (_, i) => shot(`s-${i}`));

    // When
    const batch = nextBatch(outbox, new Set());

    // Then
    expect(batch).toHaveLength(100);
    expect(batch.at(-1)?.eventId).toBe("s-99");
  });

  it("切り分けた操作は、先頭なら単独にし、続く位置ならその手前で止める", () => {
    // Given
    const outbox = [shot("a"), shot("b"), shot("c")];

    // When
    const soloFirst = nextBatch(outbox, new Set(["a"]));
    const soloLater = nextBatch(outbox, new Set(["b"]));

    // Then
    expect(ids(soloFirst)).toEqual(["a"]);
    expect(ids(soloLater)).toEqual(["a"]);
  });
});
