import { describe, expect, it } from "vitest";
import type { SyncOperation } from "../../rules";
import {
  distanceCreated,
  roundCreated,
  roundDisabled,
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "../../rules/round-op-test-helpers";
import {
  IDLE_STREAM,
  isShotOperation,
  launchNext,
  type OutboxItem,
  resumeWaiting,
  type SendStream,
  settleFailed,
  settleSucceeded,
} from ".";

const NOW = 1_000_000;

const item = (operation: SyncOperation): OutboxItem => ({
  eventId: operation.eventId,
  operation,
});

const recorded = (id: string, distanceId = "d-1") =>
  item(shotRecorded({ eventId: id, distanceId }));
const cleared = (id: string, distanceId = "d-1") =>
  item(shotCleared({ eventId: id, distanceId }));
const other = (id: string) =>
  item(roundUpdated({ eventId: id, changes: { name: id } }));

const ids = (entries: readonly OutboxItem[]) =>
  entries.map((entry) => entry.eventId);

// 列から最初の要求を始めた状態。
function launched(outbox: OutboxItem[], stream: SendStream = IDLE_STREAM) {
  const started = launchNext(stream, outbox, NOW);
  if (!started) throw new Error("始まる要求がある列で呼ぶ");
  return started;
}

describe("isShotOperation", () => {
  it("矢の記録と消去だけが矢の変更である", () => {
    // Given
    const operations = [
      shotRecorded(),
      shotCleared(),
      roundCreated(),
      roundUpdated(),
      roundDisabled(),
      distanceCreated(),
    ];

    // When
    const results = operations.map(isShotOperation);

    // Then
    expect(results).toEqual([true, true, false, false, false, false]);
  });
});

describe("送信の組(launchNext)", () => {
  it("送る変更が無ければ、要求を始めない", () => {
    // Given
    const outbox: OutboxItem[] = [];

    // When
    const started = launchNext(IDLE_STREAM, outbox, NOW);

    // Then
    expect(started).toBeNull();
  });

  it("先頭が矢の記録なら、続く同じ距離の矢の記録をまとめ、種類か距離が変わる手前で止める", () => {
    // Given
    const outbox = [recorded("a"), recorded("b"), cleared("c"), recorded("d")];
    const otherDistance = [recorded("a"), recorded("b", "d-2")];

    // When
    const batches = [
      launched(outbox).flight.entries,
      launched(otherDistance).flight.entries,
    ];

    // Then
    expect(batches.map(ids)).toEqual([["a", "b"], ["a"]]);
  });

  it("矢の消去も、続く同じ距離の矢の消去をまとめる", () => {
    // Given
    const outbox = [cleared("a"), cleared("b"), recorded("c")];

    // When
    const { flight } = launched(outbox);

    // Then
    expect(ids(flight.entries)).toEqual(["a", "b"]);
  });

  it("矢以外の変更は、続く変更に依らず1件だけにする", () => {
    // Given
    const outbox = [other("a"), other("b"), recorded("c")];

    // When
    const { flight } = launched(outbox);

    // Then
    expect(ids(flight.entries)).toEqual(["a"]);
    expect(flight).toMatchObject({ attempt: 0, notBefore: null });
  });

  it("矢は1つの要求に100件までまとめる", () => {
    // Given
    const outbox = Array.from({ length: 101 }, (_, i) => recorded(`s${i}`));

    // When
    const { flight } = launched(outbox);

    // Then
    expect(flight.entries).toHaveLength(100);
  });

  it("応答待ちの間は、次の要求を始めない(同じラウンドの要求は同時に1本まで)", () => {
    // Given
    const { stream } = launched([other("a"), other("b")]);

    // When
    const next = launchNext(stream, [other("a"), other("b")], NOW);

    // Then
    expect(next).toBeNull();
  });

  it("成功すると次の要求を始められ、残りの列から次の組を作る", () => {
    // Given
    const { stream, flight } = launched([other("a")]);

    // When
    const settled = settleSucceeded(stream, flight);
    const next = launchNext(settled, [other("b")], NOW);

    // Then
    expect(settled.flight).toBeNull();
    expect(next && ids(next.flight.entries)).toEqual(["b"]);
  });
});

describe("失敗の分類と送り直し(settleFailed)", () => {
  it("SQLSTATEの無い失敗(通信の失敗、送れなかった)と、3種の拒否以外の失敗は、待機時間を伸ばして同じ要求を送り直す", () => {
    // Given
    const { stream, flight } = launched([other("a")]);
    const failures = [
      {},
      { code: "PGRST202" },
      { code: "23505" },
      { code: "42501" },
    ];

    // When
    const results = failures.map((failure) =>
      settleFailed(stream, flight, failure, NOW),
    );

    // Then
    expect(results.map((result) => result.next)).toEqual(
      failures.map(() => ({ type: "retry", delayMs: 3000 })),
    );
    expect(results[0].stream.flight).toEqual({
      entries: flight.entries,
      attempt: 1,
      notBefore: NOW + 3000,
    });
  });

  it("送り直しは回数の上限なく続き、待機時間は3秒から倍に伸び、60秒で頭打ちになる", () => {
    // Given
    let { stream, flight } = launched([other("a")]);
    const delays: number[] = [];

    // When
    for (let i = 0; i < 7; i++) {
      const failed = settleFailed(stream, flight, {}, NOW);
      if (failed.next.type === "retry") delays.push(failed.next.delayMs);
      const relaunched = launchNext(failed.stream, [], NOW + 60_000);
      if (!relaunched) throw new Error("待機の後は送り直す");
      ({ stream, flight } = relaunched);
    }

    // Then
    expect(delays).toEqual([3000, 6000, 12000, 24000, 48000, 60000, 60000]);
  });

  it("待機の間は後続を送らず、待機時刻が来ると同じ要求を送り直す", () => {
    // Given
    const { stream, flight } = launched([other("a"), other("b")]);
    const waiting = settleFailed(stream, flight, {}, NOW).stream;

    // When
    const early = launchNext(waiting, [other("a"), other("b")], NOW + 2999);
    const due = launchNext(waiting, [other("a"), other("b")], NOW + 3000);

    // Then
    expect(early).toBeNull();
    expect(due?.flight).toEqual({
      entries: flight.entries,
      attempt: 1,
      notBefore: null,
    });
  });

  it("認可の拒否(PT403)、今の状態では行えない拒否(PT409)、契約の不一致(PT422)の1件の要求は、その変更を捨て、後続を止めない", () => {
    // Given
    const { stream, flight } = launched([other("a"), other("b")]);

    // When
    const results = ["PT403", "PT409", "PT422"].map((code) =>
      settleFailed(stream, flight, { code }, NOW),
    );
    const next = launchNext(results[0].stream, [other("b")], NOW);

    // Then
    expect(results.map((result) => result.next)).toEqual(
      results.map(() => ({ type: "discard", eventIds: ["a"] })),
    );
    expect(next && ids(next.flight.entries)).toEqual(["b"]);
  });

  it("古い版の変更が、形を変えた後のサーバーに契約の不一致で拒否されると、捨てる", () => {
    // Given
    const { stream, flight } = launched([recorded("old-shape")]);

    // When
    const result = settleFailed(stream, flight, { code: "PT422" }, NOW);

    // Then
    expect(result.next).toEqual({ type: "discard", eventIds: ["old-shape"] });
  });

  it("複数件の要求が拒否されると単独に切り分けて1件ずつ送り、拒否された1件だけを捨て、成功すると切り分けの印を外す", () => {
    // Given
    const outbox = [recorded("a"), recorded("b"), recorded("c")];
    const first = launched(outbox);

    // When
    const isolated = settleFailed(
      first.stream,
      first.flight,
      { code: "PT422" },
      NOW,
    );
    const soloA = launched(outbox, isolated.stream);
    const afterA = settleSucceeded(soloA.stream, soloA.flight);
    const soloB = launched(outbox.slice(1), afterA);
    const discarded = settleFailed(
      soloB.stream,
      soloB.flight,
      { code: "PT422" },
      NOW,
    );

    // Then
    expect(isolated.next).toEqual({ type: "isolate" });
    expect(ids(soloA.flight.entries)).toEqual(["a"]);
    expect(ids(soloB.flight.entries)).toEqual(["b"]);
    expect(discarded.next).toEqual({ type: "discard", eventIds: ["b"] });
    expect([...discarded.stream.solo]).toEqual(["c"]);
  });

  it("切り分けた変更が列の途中にあれば、その手前でまとめを止める", () => {
    // Given
    const outbox = [recorded("a"), recorded("b"), recorded("c")];
    const stream: SendStream = { flight: null, solo: new Set(["b"]) };

    // When
    const { flight } = launched(outbox, stream);

    // Then
    expect(ids(flight.entries)).toEqual(["a"]);
  });
});

describe("通信の復帰(resumeWaiting)", () => {
  it("送り直しの待機中の要求を、試行の番号を進めずに、すぐ送れるようにする", () => {
    // Given
    const { stream, flight } = launched([other("a")]);
    const waiting = settleFailed(stream, flight, {}, NOW).stream;

    // When
    const resumed = resumeWaiting(waiting, NOW + 10);
    const relaunched = launchNext(resumed, [], NOW + 10);

    // Then
    expect(relaunched?.flight).toEqual({
      entries: flight.entries,
      attempt: 1,
      notBefore: null,
    });
  });

  it("待機中の要求が無ければ(何も無い、応答待ち)、状態を変えない", () => {
    // Given
    const { stream } = launched([other("a")]);

    // When
    const results = [
      resumeWaiting(IDLE_STREAM, NOW),
      resumeWaiting(stream, NOW),
    ];

    // Then
    expect(results[0]).toBe(IDLE_STREAM);
    expect(results[1]).toBe(stream);
  });
});
