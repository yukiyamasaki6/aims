import { describe, expect, it, vi } from "vitest";
import {
  roundUpdated,
  shotCleared,
  shotRecorded,
} from "../domain/round-op-test-helpers";
import {
  baseAfterWriteback,
  baseBeforeWriteback,
} from "../domain/round-writeback-test-helpers";
import { roundStreamId } from "../domain/sync-events";
import { createSenderRig, flush } from "./op-sender-test-helpers";
import type { SendOutcome } from "./operation-sending";
import {
  appliedOutcome,
  createMemoryRoundStore,
} from "./round-record-test-helpers";

const STREAM = roundStreamId("round-1");

// 送信の規則(順序、まとめ、リトライ)が検証対象で、矢の点数は問わないため、矢は識別子とマスだけで表す。
const shot = (id: string, cell = 1, distance = "d-1") =>
  shotRecorded({
    eventId: id,
    distanceId: distance,
    endNumber: 1,
    shotNumber: cell,
  });
const clear = (id: string, cell = 1, distance = "d-1") =>
  shotCleared({
    eventId: id,
    distanceId: distance,
    endNumber: 1,
    shotNumber: cell,
  });

const rpcFailure = (code?: string): SendOutcome => ({
  ok: false,
  failure: code === undefined ? {} : { code },
});

type Rig = ReturnType<typeof createSenderRig>;
type RigOptions = Parameters<typeof createSenderRig>[0];

// 起動して、保存の読み込みを終えた送信器。
async function started(options: RigOptions = {}): Promise<Rig> {
  const rig = createSenderRig(options);
  await rig.hub.ready();
  rig.sender.start();
  await flush();
  return rig;
}

const sentIds = (rig: Rig) => rig.sent.map((flight) => flight.eventIds);
const itemIds = (rig: Rig) =>
  rig.hub.record(STREAM).items.map((item) => item.eventId);

async function respond(rig: Rig, index: number, outcome: SendOutcome) {
  rig.sent[index].resolve(outcome);
  await flush();
}

describe("送信の順序", () => {
  it("追記は保存の完了を待たずに送る", async () => {
    // Given
    const rig = await started();
    const saving = Promise.withResolvers<void>();
    const save = rig.store.append.bind(rig.store);
    vi.spyOn(rig.store, "append").mockImplementationOnce(async (...args) => {
      await saving.promise;
      return save(...args);
    });

    // When
    void rig.hub.append(STREAM, shot("a"));
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["a"]]);
    saving.resolve();
  });

  it("成功すると確定を記録へ書き、操作は列に残し、取り直さない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a"));
    await flush();

    // When
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(rig.hub.record(STREAM).items[0]).toMatchObject({
      eventId: "a",
      confirmedFields: null,
    });
    expect(rig.sent).toHaveLength(1);
    expect(rig.refreshRound).not.toHaveBeenCalled();
  });

  it("応答待ちの間に積んだ操作は、応答の後に残りを1本の要求にまとめて送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();

    // When
    await rig.hub.append(STREAM, shot("b", 2));
    await rig.hub.append(STREAM, shot("c", 3));
    await rig.hub.append(STREAM, shot("d", 4));
    await flush();
    const whileWaiting = sentIds(rig);
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(whileWaiting).toEqual([["a"]]);
    expect(sentIds(rig)).toEqual([["a"], ["b", "c", "d"]]);
  });

  it("同じマスの記録と取り消しは、前の確定を待って順に送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("rec"));
    await rig.hub.append(STREAM, clear("clr", 1));
    await flush();
    const beforeAck = sentIds(rig);

    // When
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(beforeAck).toEqual([["rec"]]);
    expect(sentIds(rig)).toEqual([["rec"], ["clr"]]);
  });

  it("同じラウンドの要求は、異なる距離でも前の応答を待って1本ずつ送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1, "d-1"));
    await rig.hub.append(STREAM, shot("b", 1, "d-2"));
    await flush();
    const beforeResponse = sentIds(rig);

    // When
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(beforeResponse).toEqual([["a"]]);
    expect(sentIds(rig)).toEqual([["a"], ["b"]]);
  });

  it("別のラウンドの要求は、前の応答を待たずに送る", async () => {
    // Given
    const rig = await started();

    // When
    await rig.hub.append(STREAM, shot("a"));
    await rig.hub.append(roundStreamId("round-2"), shot("b"));
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["a"], ["b"]]);
  });

  it("送る前に、サインインの状態をその時点で読む(送るたびに読み直す)", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    await respond(rig, 0, appliedOutcome(1));
    rig.signIn.reading = { status: "unauthenticated" };

    // When
    await rig.hub.append(STREAM, shot("b", 2));
    await flush();

    // Then
    expect(rig.readSession).toHaveBeenCalledTimes(2);
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("始める前に操作が追記されても、投げずに待ち、始めると送る", async () => {
    // Given
    const rig = createSenderRig();
    await rig.hub.ready();
    await rig.hub.append(STREAM, shot("a"));
    await flush();
    const beforeStart = rig.sent.length;

    // When
    rig.sender.start();
    await flush();

    // Then
    expect(beforeStart).toBe(0);
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("2回目のstartは何もしない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a"));
    await flush();

    // When
    rig.sender.start();
    await flush();

    // Then
    expect(rig.sent).toHaveLength(1);
  });
});

describe("送る候補", () => {
  it("確定済みの操作は送らず、確定していない操作だけを送る", async () => {
    // Given
    const rig = createSenderRig();
    await rig.hub.ready();
    await rig.hub.append(STREAM, roundUpdated({ eventId: "confirmed" }));
    rig.hub.applySendResults(
      STREAM,
      ["confirmed"],
      [
        {
          applied: true,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );
    await rig.hub.append(STREAM, shotRecorded({ eventId: "shot" }));

    // When
    rig.sender.start();
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["shot"]]);
  });

  it("応答待ちの間に追記した操作は、応答まで送らない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shotRecorded({ eventId: "rec" }));
    await rig.hub.append(STREAM, shotCleared({ eventId: "clr" }));
    await flush();

    // When
    await rig.hub.append(STREAM, shotCleared({ eventId: "clr2" }));
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["rec"]]);
  });
});

describe("記録が返す平らな失敗", () => {
  type Report = Awaited<ReturnType<Rig["sending"]["send"]>>;
  type Row = [string, Report | Error, "破棄" | "再送"];
  const rows: Row[] = [
    ["PT403", { ok: false, failure: { code: "PT403" } }, "破棄"],
    ["PT422", { ok: false, failure: { code: "PT422" } }, "破棄"],
    ["XX000", { ok: false, failure: { code: "XX000" } }, "再送"],
    ["PGRST202", { ok: false, failure: { code: "PGRST202" } }, "再送"],
    ["コードの無い失敗", { ok: false, failure: {} }, "再送"],
    ["sendが例外を投げる", new Error("boom"), "再送"],
  ];

  it.each(rows)(
    "記録の送信が%sを返すと、操作を%sする",
    async (_name, returned, expected) => {
      // Given
      const rig = await started();
      const send = vi
        .spyOn(rig.sending, "send")
        .mockImplementation(async () => {
          if (returned instanceof Error) throw returned;
          return returned;
        });
      await rig.hub.append(STREAM, shot("a", 1));
      await flush();
      const afterFirst = send.mock.calls.length;

      // When
      await rig.clock.advanceAsync(2999);
      const beforeDelay = send.mock.calls.length;
      await rig.clock.advanceAsync(1);
      await flush();

      // Then
      expect(afterFirst).toBe(1);
      expect(beforeDelay).toBe(1);
      if (expected === "破棄") {
        expect(send).toHaveBeenCalledTimes(1);
        expect(itemIds(rig)).toEqual([]);
      } else {
        expect(send).toHaveBeenCalledTimes(2);
        expect(itemIds(rig)).toEqual(["a"]);
      }
    },
  );
});

describe("失敗の扱い", () => {
  it("一時的な失敗の後のリトライ待機中は、同じラウンドの後続を送らない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    await rig.hub.append(STREAM, shot("other-cell", 2));

    // When
    await respond(rig, 0, rpcFailure());

    // Then
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("待機時間が経つと同じ要求を再送し、確定すると止めていた後続を送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    await rig.hub.append(STREAM, shot("follower", 1));
    await respond(rig, 0, rpcFailure());
    await rig.clock.advanceAsync(2999);
    const beforeDelay = rig.sent.length;

    // When
    await rig.clock.advanceAsync(1);
    const resent = sentIds(rig);
    await respond(rig, 1, appliedOutcome(1));

    // Then
    expect(beforeDelay).toBe(1);
    expect(resent).toEqual([["a"], ["a"]]);
    expect(sentIds(rig)).toEqual([["a"], ["a"], ["follower"]]);
  });

  it("失敗が続くと待機時間を3秒、6秒と伸ばして再送し、その間も後続は止める", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    await rig.hub.append(STREAM, shot("follower", 1));
    await respond(rig, 0, rpcFailure());
    await rig.clock.advanceAsync(3000);
    await respond(rig, 1, rpcFailure());

    // When
    await rig.clock.advanceAsync(5999);
    const beforeSecond = rig.sent.length;
    await rig.clock.advanceAsync(1);

    // Then
    expect(beforeSecond).toBe(2);
    expect(sentIds(rig)).toEqual([["a"], ["a"], ["a"]]);
  });

  it("送信が例外を投げたら、再試行する失敗として扱う", async () => {
    // Given
    const rig = await started();
    vi.mocked(rig.transport.send).mockRejectedValueOnce(
      new Error("接続が切れた"),
    );
    await rig.hub.append(STREAM, shot("a"));
    await flush();

    // When
    await rig.clock.advanceAsync(3000);

    // Then
    expect(sentIds(rig)).toEqual([["a"]]);
    expect(itemIds(rig)).toEqual(["a"]);
  });

  it("認可・契約で拒否された操作(PT403)は、破棄して列から外し、後続を止めない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("rejected", 1));
    await flush();
    await rig.hub.append(STREAM, shot("follower", 1));

    // When
    await respond(rig, 0, rpcFailure("PT403"));

    // Then
    expect(itemIds(rig)).toEqual(["follower"]);
    expect(sentIds(rig)).toEqual([["rejected"], ["follower"]]);
  });

  it("PGRST202や4xxなどのPT403・PT422以外の失敗は、破棄せず再試行する", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a"));
    await flush();

    // When
    await respond(rig, 0, rpcFailure("PGRST202"));
    await rig.clock.advanceAsync(3000);

    // Then
    expect(itemIds(rig)).toEqual(["a"]);
    expect(sentIds(rig)).toEqual([["a"], ["a"]]);
  });

  it("複数件の要求がPT422で拒否されたら、単独に切り分け、拒否された1件だけを破棄する", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("first", 1));
    await flush();
    await rig.hub.append(STREAM, shot("b", 2));
    await rig.hub.append(STREAM, shot("c", 3));
    await rig.hub.append(STREAM, shot("d", 4));
    await respond(rig, 0, appliedOutcome(1));

    // When
    await respond(rig, 1, rpcFailure("PT422"));
    await respond(rig, 2, rpcFailure("PT422"));
    await respond(rig, 3, appliedOutcome(1));
    await respond(rig, 4, appliedOutcome(1));

    // Then
    expect(sentIds(rig)).toEqual([
      ["first"],
      ["b", "c", "d"],
      ["b"],
      ["c"],
      ["d"],
    ]);
    expect(itemIds(rig)).toEqual(["first", "c", "d"]);
  });

  it("ある距離の破棄は、別の距離の確定に及ばない", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1, "d-1"));
    await rig.hub.append(STREAM, shot("b", 1, "d-2"));
    await flush();

    // When
    await respond(rig, 0, rpcFailure("PT403"));
    await respond(rig, 1, appliedOutcome(1));

    // Then
    expect(itemIds(rig)).toEqual(["b"]);
    expect(rig.hub.record(STREAM).items[0].confirmedFields).toBeNull();
  });

  it("効かなかった操作は列から外し、そのラウンドを1回取り直して、後続を送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    await rig.hub.append(STREAM, shot("follower", 1));

    // When
    await respond(rig, 0, {
      ok: true,
      results: [
        {
          applied: false,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    });

    // Then
    expect(itemIds(rig)).toEqual(["follower"]);
    expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith("round-1");
    expect(sentIds(rig)).toEqual([["a"], ["follower"]]);
  });
});

describe("サインインの状態", () => {
  it("未認証なら送らずに再試行し、サインインし直した後の再試行で送る", async () => {
    // Given
    const rig = await started({
      reading: { status: "unauthenticated" },
    });
    await rig.hub.append(STREAM, shot("a", 1));
    await flush();
    const whileSignedOut = rig.sent.length;

    // When
    rig.signIn.reading = { status: "authenticated", userId: "user-1" };
    await rig.clock.advanceAsync(3000);

    // Then
    expect(whileSignedOut).toBe(0);
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("サインインの状態が不明(通信失敗)なら送らずに再試行し、確認できるようになると送る", async () => {
    // Given
    const rig = await started({
      reading: { status: "unknown" },
    });
    await rig.hub.append(STREAM, shot("a"));
    await flush();
    rig.signIn.reading = { status: "authenticated", userId: "user-1" };

    // When
    await rig.clock.advanceAsync(3000);

    // Then
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("サインインしている利用者が列の利用者と違えば、送らない", async () => {
    // Given
    const rig = await started({
      reading: { status: "authenticated", userId: "user-2" },
    });

    // When
    await rig.hub.append(STREAM, shot("a"));
    await flush();
    await rig.clock.advanceAsync(3000);

    // Then
    expect(rig.sent).toHaveLength(0);
  });

  it("列の利用者がnull(unowned)なら、サインインしている利用者で送る", async () => {
    // Given
    const rig = await started({ userId: null });

    // When
    await rig.hub.append(STREAM, shot("a"));
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["a"]]);
  });
});

describe("保存の読み込み", () => {
  it("別のタブが保存していた新しい列の操作も、起動したタブが保存から読んで送る", async () => {
    // Given
    const store = createMemoryRoundStore();
    const writer = createSenderRig({ shared: { store } });
    await writer.hub.ready();
    await writer.hub.append(STREAM, shot("a"));
    const starting = createSenderRig({ shared: { store } });

    // When
    await starting.hub.ready();
    starting.sender.start();
    await flush();

    // Then
    expect(sentIds(starting)).toEqual([["a"]]);
  });
});

describe("通信の可否", () => {
  it("オフラインの間は要求を始めず、onlineの知らせで送る", async () => {
    // Given
    const rig = await started({ offline: true });
    await rig.hub.append(STREAM, shot("a"));
    await flush();
    const whileOffline = rig.sent.length;

    // When
    rig.connectivity.goOnline();
    await flush();

    // Then
    expect(whileOffline).toBe(0);
    expect(sentIds(rig)).toEqual([["a"]]);
  });

  it("オンラインへ戻ると、待機中の再送を待たずに再開する", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, shot("a"));
    await flush();
    await respond(rig, 0, rpcFailure());
    await rig.clock.advanceAsync(1000);

    // When
    rig.connectivity.goOnline();
    await flush();

    // Then
    expect(sentIds(rig)).toEqual([["a"], ["a"]]);
  });

  it("通信の復帰の購読は、起動で1つ増える", () => {
    // Given
    const rig = createSenderRig();
    const initial = rig.connectivity.subscribers().online;

    // When
    rig.sender.start();
    const started = rig.connectivity.subscribers().online;

    // Then
    expect([initial, started]).toEqual([0, 1]);
  });
});

describe("名前だけの更新の操作", () => {
  it("ラウンドの更新は1件ずつ、前の確定を待って送る", async () => {
    // Given
    const rig = await started();
    await rig.hub.append(STREAM, roundUpdated({ eventId: "u1" }));
    await rig.hub.append(STREAM, roundUpdated({ eventId: "u2" }));
    await flush();

    // When
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(sentIds(rig)).toEqual([["u1"], ["u2"]]);
  });
});

describe("所有者の番号を外した書き戻しの後の送信", () => {
  it("書き戻した状態を取り込んでも、別の項目の未送信の操作は残り、そのまま送る", async () => {
    // Given
    const rig = createSenderRig();
    await rig.hub.ready();
    await rig.hub.commit(STREAM, baseBeforeWriteback(), "user-1", []);
    await rig.hub.append(STREAM, shot("unsent", 3));
    await rig.hub.commit(STREAM, baseAfterWriteback(), "user-1", []);

    // When
    rig.sender.start();
    await flush();
    await respond(rig, 0, appliedOutcome(1));

    // Then
    expect(rig.hub.record(STREAM).base).toEqual(baseAfterWriteback());
    expect(sentIds(rig)).toEqual([["unsent"]]);
    expect(rig.hub.record(STREAM).items[0].confirmedFields).toBeNull();
  });
});
