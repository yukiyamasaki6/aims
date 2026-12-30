import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShotCell, ShotValue } from "../rules";
import { roundUpdated } from "../rules/round-op-test-helpers";
import {
  seedTargetFace,
  seedTargetFaces,
} from "../rules/target-face-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
import type { ServerRound } from "./core";
import { resetIndexedDb } from "./record-storage-test-helpers";
import { SEND_TIMEOUT_MS } from "./round-records";
import {
  appliedAll,
  createRecordsHarness,
  drained,
  failureOf,
  fetched,
  OTHER_USER,
  resultsOf,
  serverRound,
  signedIn,
  startRecords,
  USER,
  whenList,
  whenRound,
} from "./round-records-test-helpers";

type Harness = ReturnType<typeof createRecordsHarness>;

// 所有者を利用者で始め、端末の記録の読み込みを終える。
async function started(
  options: Parameters<typeof createRecordsHarness>[0] & {
    user?: string;
  } = {},
): Promise<Harness> {
  const harness = createRecordsHarness(options);
  await startRecords(harness.records, options.user);
  return harness;
}

// 距離が1つの、作成したばかりのラウンド。IDは、作成がid-1(変更)・id-2(ラウンド)、距離の追加がid-3(距離)・id-4(変更)である。
function createRound(harness: Harness) {
  const { roundId } = harness.records.create({
    preset: null,
    roundDate: "2026-12-10",
  });
  const { distanceId } = harness.records.addDistance(roundId);
  return { roundId, distanceId };
}

function cell(distanceId: string, shotNumber = 1, endNumber = 1): ShotCell {
  return { distanceId, endNumber, shotNumber };
}

function score(scoreStr: string, shooterNumber = 1): ShotValue {
  const scoreInt = scoreStr === "X" ? 10 : Number(scoreStr);
  return { scoreStr, scoreInt, shooterNumber, x: null, y: null };
}

// 表示の値の矢を、マスと点数で表す。
function shotsOf(harness: Harness, roundId: string) {
  const view = harness.records.round(roundId);
  if (view.kind !== "shown") return view.kind;
  return view.state.shots.map(
    (shot) => `${shot.end_number}-${shot.shot_number}:${shot.score_str}`,
  );
}

function nameOf(harness: Harness, roundId: string) {
  const view = harness.records.round(roundId);
  return view.kind === "shown" ? view.state.roundConfig.name : view.kind;
}

// 端末の保存にある、利用者のラウンドの組。変更はイベントIDと、確定したか。
async function storedOf(harness: Harness, roundId: string, userId = USER) {
  const group = (await harness.storage.load(userId)).get(roundId);
  return group
    ? {
        base: group.base !== undefined,
        entries: group.entries.map(
          (entry) =>
            `${entry.operation.eventId}${entry.confirmedFields === undefined ? "" : "(確定)"}`,
        ),
      }
    : undefined;
}

// ラウンドの変更が全て送信で確定するまで待つ。
function settledRound(harness: Harness, roundId: string) {
  return whenRound(
    harness.records,
    roundId,
    () => !harness.records.hasUnsent(roundId),
  );
}

// サーバーにあるラウンドを、1つのラウンドの取得で端末へ入れる。
async function openServerRound(harness: Harness, round: ServerRound) {
  const refreshing = harness.records.refresh(round.id);
  await harness.fetch.single.requested();
  harness.fetch.single.respond(fetched(round));
  return refreshing;
}

// 送信の要求に、全て効いたと応答し続ける。
function confirmAll(harness: Harness) {
  harness.send.setAuto(appliedAll);
}

beforeEach(() => {
  resetIndexedDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("始めることと読み込み", () => {
  it("始める前と読み込みの前は、ラウンドは読み込み中で、端末の一覧はnullである", async () => {
    // Given
    const harness = createRecordsHarness();

    // When
    const before = harness.records.round("round-1");
    const starting = startRecords(harness.records);
    const loading = harness.records.round("round-1");
    const list = harness.records.list();
    await starting;

    // Then
    expect(before).toEqual({ kind: "loading" });
    expect(loading).toBe(before);
    expect(list).toBeNull();
    expect(harness.records.round("round-1")).toEqual({
      kind: "unready",
      missing: "round",
    });
    expect(harness.records.list()).toEqual({
      inProgress: [],
      deleted: new Set(),
    });
    expect(harness.records.user()).toBe(USER);
  });

  it("読み込みが終わると、購読者へ知らせる", async () => {
    // Given
    const harness = createRecordsHarness();
    const round = vi.fn();
    const list = vi.fn();
    harness.records.watchRound("round-1", round);
    harness.records.watchList(list);

    // When
    await startRecords(harness.records);

    // Then
    expect(round).toHaveBeenCalled();
    expect(list).toHaveBeenCalled();
  });
});

describe("点数を1本記録する(オンライン)", () => {
  it("待たずに適用後の状態を返して1回知らせ、端末に保存し、サーバーへ1回だけ送り、開き直しても同じ内容である", async () => {
    // Given
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await whenRound(
      harness.records,
      roundId,
      () => !harness.records.hasUnsent(roundId),
    );
    const listener = vi.fn();
    harness.records.watchRound(roundId, listener);

    // When
    const result = harness.records.setShot(
      roundId,
      cell(distanceId),
      score("10"),
    );

    // Then: 待たずに反映され、1回知らせる
    expect(result.before).toBeNull();
    expect(result.state.shots).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(shotsOf(harness, roundId)).toEqual(["1-1:10"]);

    // Then: 1回だけ送られて確定し、保存される
    await whenRound(
      harness.records,
      roundId,
      () => !harness.records.hasUnsent(roundId),
    );
    await harness.records.settled();
    expect(harness.send.sent()).toEqual([["id-1"], ["id-4"], ["id-5"]]);
    const reopened = await started({ storage: harness.storage });
    expect(shotsOf(reopened, roundId)).toEqual(["1-1:10"]);
    expect(reopened.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("意図", () => {
  it("各意図は、変更を作ってメモリへ足し、適用後の状態を返す", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId, distanceId } = createRound(harness);
    harness.records.setShot(roundId, cell(distanceId), score("9"));

    // When
    const fixed = harness.records.setShot(
      roundId,
      cell(distanceId),
      score("X"),
    );
    const config = harness.records.changeConfig(roundId, { name: "朝練" });
    const changed = harness.records.changeDistance(roundId, distanceId, {
      distance: 50,
    });
    const added = harness.records.addDistance(roundId);
    const removed = harness.records.removeDistance(roundId, added.distanceId);
    const completed = harness.records.complete(roundId);

    // Then
    expect(fixed.before).toEqual(score("9"));
    expect(fixed.state.shots[0].score_str).toBe("X");
    expect(config.state.roundConfig.name).toBe("朝練");
    expect(changed.state.distances[0].distance).toBe(50);
    expect(added.state.distances.map((d) => d.id)).toEqual([
      distanceId,
      added.distanceId,
    ]);
    expect(removed.state.distances.map((d) => d.id)).toEqual([distanceId]);
    expect(completed.state.status).toBe("completed");
    expect(harness.records.round(roundId)).toEqual({
      kind: "shown",
      state: completed.state,
      targetFaces: expect.any(Array),
    });
  });

  it("通知を受けて読む表示の値は、記録と的が変わらない間は同じ参照である", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);

    // When
    const first = harness.records.round(roundId);
    const second = harness.records.round(roundId);

    // Then
    expect(second).toBe(first);
  });
});

describe("的の写し", () => {
  it("的の写しが無ければ的を待つ表示で、写しが書かれると知らせ、表示できる", async () => {
    // Given
    const harness = await started({ offline: true, faces: null });
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    const listener = vi.fn();
    harness.records.watchRound(roundId, listener);
    const before = harness.records.round(roundId);

    // When
    harness.faces.write([seedTargetFace("A1")]);

    // Then
    expect(before).toEqual({ kind: "unready", missing: "targetFaces" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(harness.records.round(roundId)).toMatchObject({
      kind: "shown",
      targetFaces: [seedTargetFace("A1")],
    });
  });
});

describe("オフラインで続けて操作し、閉じ、後でオンラインで開く", () => {
  it("開き直したアプリが、ラウンドを開かずに、行った順の結果で送る", async () => {
    // Given: オフラインで、記録・直し・距離の追加と削除・完了を続け、保存を終えて閉じる
    const offline = await started({ offline: true });
    const { roundId, distanceId } = createRound(offline);
    offline.records.setShot(roundId, cell(distanceId), score("10"));
    offline.records.setShot(roundId, cell(distanceId), score("9"));
    const added = offline.records.addDistance(roundId);
    offline.records.removeDistance(roundId, added.distanceId);
    offline.records.complete(roundId);
    await offline.records.settled();
    expect(offline.send.sent()).toEqual([]);

    // When: オンラインで開き直す
    const online = createRecordsHarness({
      storage: offline.storage,
      idPrefix: "next",
    });
    confirmAll(online);
    await startRecords(online.records);
    await whenRound(
      online.records,
      roundId,
      () => !online.records.hasUnsent(roundId),
    );
    await online.records.settled();

    // Then: 行った順に、同じ距離の続けた矢は1つの要求で送られる
    expect(online.send.sent()).toEqual([
      ["id-1"],
      ["id-4"],
      ["id-5", "id-6"],
      ["id-8"],
      ["id-9"],
      ["id-10"],
    ]);
    expect(online.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("確定の印は、追記の保存の後に付く", () => {
  it("追記の保存が終わる前に送信の確定が届いても、印は空振りせず、開き直すと未送信が無く、送り直さない", async () => {
    // Given
    const storage = createRecordStorage();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowStorage: RecordStorage = {
      ...storage,
      append: async (...args) => {
        await gate;
        return storage.append(...args);
      },
    };
    const harness = await started({ storage: slowStorage });
    confirmAll(harness);

    // When
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.arrived(1);
    const sentBeforeSaved = harness.send.sent();
    release();
    await harness.records.settled();
    const reopened = await started({ storage });

    // Then
    expect(sentBeforeSaved).toEqual([["id-1"]]);
    expect(await storedOf(harness, roundId)).toEqual({
      base: false,
      entries: ["id-1(確定)"],
    });
    expect(reopened.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("保存の完了待ち(settled)", () => {
  it("呼んだ時点までの変更の保存を待ち、保存が完了した分は開き直しても残る", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId, distanceId } = createRound(harness);
    await harness.records.settled();
    const append = harness.storage.append.bind(harness.storage);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(harness.storage, "append").mockImplementationOnce(
      async (...args) => {
        await gate;
        return append(...args);
      },
    );
    harness.records.setShot(roundId, cell(distanceId), score("10"));

    // When
    const settling = harness.records.settled().then(() => "settled");
    // 保存の読み出しは、止めた追記には妨げられず終わる。それより先に終われば、完了待ちが保存を待っていない。
    const first = await Promise.race([
      settling,
      harness.storage.load(USER).then(() => "read"),
    ]);
    release();
    await settling;

    // Then
    expect(first).toBe("read");
    expect((await storedOf(harness, roundId))?.entries).toContain("id-5");
    const reopened = await started({ storage: harness.storage });
    expect(shotsOf(reopened, roundId)).toEqual(["1-1:10"]);
  });

  it("呼んだ後に生じた変更の保存は待たない", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);
    await harness.records.settled();
    vi.spyOn(harness.storage, "append").mockImplementationOnce(
      () => new Promise<void>(() => {}),
    );

    // When
    const settling = harness.records.settled();
    harness.records.changeConfig(roundId, { name: "保存の途中" });

    // Then
    await expect(settling).resolves.toBeUndefined();
  });
});

describe("変更は確定したが、応答が届かず送り直す", () => {
  it("同じ変更を同じイベントIDで送り直し、確定は1回として記録する", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();

    // When: 応答が届かない(種類の分からない失敗)
    harness.send.respond(failureOf());
    await harness.armed(3000);
    harness.clock.advance(3000);
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await whenRound(
      harness.records,
      roundId,
      () => !harness.records.hasUnsent(roundId),
    );
    await harness.records.settled();

    // Then
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
    expect((await storedOf(harness, roundId))?.entries).toEqual(["id-1(確定)"]);
  });
});

describe("サーバーの受け付けの知らせ", () => {
  it.each([
    ["効いた", true],
    ["効かなかった", false],
  ])("送信に成功の応答(%s)が返ると、1回知らせる", async (_case, applied) => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.records.changeConfig("round-server", { name: "自分の名前" });
    await harness.send.requested();

    // When
    harness.send.respond(resultsOf({ "id-1": { applied } }));
    await settledRound(harness, "round-server");

    // Then
    expect(harness.onAccepted).toHaveBeenCalledOnce();
  });

  it("種類の分からない失敗では知らせず、待機の後の再送が成功すると1回知らせる", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();

    // When
    harness.send.respond(failureOf());
    await harness.armed(3000);
    const afterFailure = harness.onAccepted.mock.calls.length;
    harness.clock.advance(3000);
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);

    // Then
    expect(afterFailure).toBe(0);
    expect(harness.onAccepted).toHaveBeenCalledOnce();
  });

  it("拒否の応答では知らせない", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();

    // When
    harness.send.respond(failureOf("PT403"));
    await settledRound(harness, roundId);

    // Then
    expect(harness.onAccepted).not.toHaveBeenCalled();
  });
});

describe("まとめて送った矢の記録のうち、1件だけが拒否される", () => {
  it("1件ずつに切り分けて送り直し、拒否された1件だけを端末から消し、ほかは保存する", async () => {
    // Given: 3本をオフラインで記録し、オンラインに戻ってまとめて送る
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await settledRound(harness, roundId);
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    harness.records.setShot(roundId, cell(distanceId, 1), score("10"));
    harness.records.setShot(roundId, cell(distanceId, 2), score("9"));
    harness.records.setShot(roundId, cell(distanceId, 3), score("8"));
    harness.connectivity.goOnline();
    await harness.send.requested();

    // When
    harness.send.respond(failureOf("PT422"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await harness.send.requested();
    harness.send.respond(failureOf("PT422"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);
    await harness.records.settled();

    // Then
    expect(harness.send.sent().slice(2)).toEqual([
      ["id-5", "id-6", "id-7"],
      ["id-5"],
      ["id-6"],
      ["id-7"],
    ]);
    expect(shotsOf(harness, roundId)).toEqual(["1-1:10", "1-3:8"]);
    expect((await storedOf(harness, roundId))?.entries).toEqual([
      "id-1(確定)",
      "id-4(確定)",
      "id-5(確定)",
      "id-7(確定)",
    ]);
  });
});

describe("切り分けた変更の1件が拒否された後", () => {
  it("残りの切り分けた変更は、まとめ直さず1件ずつ送る", async () => {
    // Given: 4本のまとめが拒否され、1件ずつに切り分けて送り直している
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await settledRound(harness, roundId);
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    for (const shot of [1, 2, 3, 4]) {
      harness.records.setShot(roundId, cell(distanceId, shot), score("10"));
    }
    harness.connectivity.goOnline();
    await harness.send.requested();
    harness.send.respond(failureOf("PT422"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await harness.send.requested();

    // When: 2件目が拒否され、捨てられる
    harness.send.respond(failureOf("PT422"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);
    await harness.records.settled();

    // Then
    expect(harness.send.sent().slice(2)).toEqual([
      ["id-5", "id-6", "id-7", "id-8"],
      ["id-5"],
      ["id-6"],
      ["id-7"],
      ["id-8"],
    ]);
  });
});

describe("切り分けて送っている間に、矢を足す", () => {
  it("足した矢は、切り分けた変更が全て送られた後に、まとめて送る", async () => {
    // Given: 3本のまとめが拒否され、1件ずつに切り分けて送り直している
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await settledRound(harness, roundId);
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    for (const shot of [1, 2, 3]) {
      harness.records.setShot(roundId, cell(distanceId, shot), score("10"));
    }
    harness.connectivity.goOnline();
    await harness.send.requested();
    harness.send.respond(failureOf("PT422"));
    await harness.send.requested();

    // When: 最初の1件の応答を待つ間に、同じ距離の矢を2本足す
    harness.records.setShot(roundId, cell(distanceId, 4), score("9"));
    harness.records.setShot(roundId, cell(distanceId, 5), score("9"));
    for (let answered = 0; answered < 3; answered += 1) {
      harness.send.respond(appliedAll);
      await harness.send.requested();
    }
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);
    await harness.records.settled();

    // Then
    expect(harness.send.sent().slice(2)).toEqual([
      ["id-5", "id-6", "id-7"],
      ["id-5"],
      ["id-6"],
      ["id-7"],
      ["id-8", "id-9"],
    ]);
  });
});

describe("種類の分からない失敗が続く", () => {
  it("変更を捨てずに待機を延ばして送り直し、同じラウンドの後の変更は待ち、ほかのラウンドは送る", async () => {
    // Given
    const harness = await started();
    const first = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    harness.records.changeConfig(first.roundId, { name: "後の変更" });

    // When: 失敗が続く間に、別のラウンドを作る
    harness.send.respond(failureOf());
    await harness.armed(3000);
    await harness.clock.advanceAsync(2999);
    const beforeWait = harness.send.sent().length;
    harness.clock.advance(1);
    await harness.send.requested();
    harness.send.respond(failureOf("PGRST202"));
    await harness.armed(6000);
    const second = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    await harness.clock.advanceAsync(5999);
    const sentWhileWaiting = harness.send.sent();

    // Then
    expect(beforeWait).toBe(1);
    expect(sentWhileWaiting).toEqual([["id-1"], ["id-1"], ["id-4"]]);
    expect(second.roundId).toBe("id-5");
    expect(harness.records.hasUnsent(first.roundId)).toBe(true);
    await harness.records.settled();
    expect((await storedOf(harness, first.roundId))?.entries).toEqual([
      "id-1",
      "id-3",
    ]);
  });
});

describe("種類の分からない失敗が続く間の待機", () => {
  it("待機は3秒から倍に伸び、60秒で頭打ちになり、回数の上限なく同じ要求を送り直す", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    const expectedWaits = [3000, 6000, 12000, 24000, 48000, 60000, 60000];
    const sentAt: number[] = [];

    // When: 失敗のたびに、次の送り直しの1ms前と、ちょうどの時点を確かめる
    for (const [index, wait] of expectedWaits.entries()) {
      harness.send.respond(failureOf());
      await harness.armed(
        wait,
        expectedWaits.slice(0, index + 1).filter((w) => w === wait).length,
      );
      const sentBefore = harness.send.sent().length;
      await harness.clock.advanceAsync(wait - 1);
      const justBefore = harness.send.sent().length;
      await harness.clock.advanceAsync(1);
      sentAt.push(
        justBefore - sentBefore,
        harness.send.sent().length - sentBefore,
      );
    }

    // Then
    expect(sentAt).toEqual(expectedWaits.flatMap(() => [0, 1]));
    expect(harness.records.hasUnsent(roundId)).toBe(true);
  });
});

describe("拒否の切り分け", () => {
  it("矢のまとめは1回の要求に100本までで、続きは次の要求で送る", async () => {
    // Given
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await settledRound(harness, roundId);
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    for (let end = 1; end <= 17; end += 1) {
      for (let shot = 1; shot <= 6; shot += 1) {
        harness.records.setShot(
          roundId,
          cell(distanceId, shot, end),
          score("10"),
        );
      }
    }
    harness.connectivity.goOnline();
    await harness.send.requested();

    // When
    harness.send.respond(appliedAll);
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);

    // Then
    const [first, second] = harness.send.sent().slice(2);
    expect(first).toHaveLength(100);
    expect(second).toHaveLength(2);
  });
});

describe("サインインが切れている間に入力し、サインインし直す", () => {
  it("サインインしていない間は送らずに送り直しを待ち、サインインし直すと開き直さなくても送る", async () => {
    // Given
    const harness = await started({
      session: { status: "unauthenticated" },
    });
    confirmAll(harness);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.clock.advanceAsync(3000);
    harness.session.set({ status: "unknown" });
    await harness.clock.advanceAsync(6000);
    const whileSignedOut = harness.send.sent();

    // When
    harness.session.set(signedIn());
    harness.clock.advance(12000);
    await settledRound(harness, roundId);

    // Then
    expect(whileSignedOut).toEqual([]);
    expect(harness.send.sent()).toEqual([["id-1"]]);
  });
});

describe("送信の失敗は自動で送り直す", () => {
  it("応答が返らない送信は上限で打ち切り、待機の後に同じ要求を送り直す", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();

    // When
    await harness.clock.advanceAsync(SEND_TIMEOUT_MS - 1);
    const beforeLimit = harness.send.sent().length;
    await harness.clock.advanceAsync(1);
    await harness.armed(3000);
    harness.clock.advance(3000);
    await harness.send.arrived(2);

    // Then
    expect(beforeLimit).toBe(1);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(true);
  });

  it("通信が戻って送り直した要求が再び失敗した後は、前の待機の時間が過ぎても、新しい待機が終わるまで送り直さない", async () => {
    // Given
    const harness = await started();
    harness.records.create({ preset: null, roundDate: "2026-12-10" });
    await harness.send.requested();
    harness.send.respond(failureOf());
    await harness.armed(3000);
    harness.connectivity.goOffline();
    harness.connectivity.goOnline();
    await harness.send.requested();
    harness.send.respond(failureOf());
    await harness.armed(6000);

    // When
    await harness.clock.advanceAsync(3000);
    const afterOldWait = harness.send.sent().length;
    harness.clock.advance(3000);
    await harness.send.requested();

    // Then
    expect(afterOldWait).toBe(2);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"], ["id-1"]]);
  });

  it("待機の時間がオフラインで過ぎると送らず、通信が戻ると送り直す", async () => {
    // Given
    const harness = await started();
    harness.records.create({ preset: null, roundDate: "2026-12-10" });
    await harness.send.requested();
    harness.send.respond(failureOf());
    await harness.armed(3000);
    harness.connectivity.goOffline();

    // When
    await harness.clock.advanceAsync(3000);
    const offline = harness.send.sent().length;
    harness.connectivity.goOnline();
    await harness.send.requested();

    // Then
    expect(offline).toBe(1);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
  });

  it("送り直しを待つ間に通信が戻ると、待機を待たずに送り直し、待つ間の直しも後で送る", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    harness.send.respond(failureOf());
    await harness.armed(3000);
    harness.records.addDistance(roundId);
    harness.connectivity.goOffline();

    // When
    harness.connectivity.goOnline();
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await harness.send.requested();

    // Then
    expect(harness.clock.now()).toBe(0);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"], ["id-4"]]);
  });
});

describe("利用者Aの未送信の変更が残る端末で、利用者Bがサインインし、その後Aが戻る", () => {
  it("Aの変更は、Bに表示されず、Bの認証で送られず、消えず、Aが戻ると送られる", async () => {
    // Given: Aがオフラインで作成を残す
    const userA = await started({ offline: true });
    const { roundId } = userA.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await userA.records.settled();

    // When: Bが同じ端末で開く
    const userB = await started({
      storage: userA.storage,
      user: OTHER_USER,
      session: signedIn(OTHER_USER),
    });
    confirmAll(userB);
    const stillStored = await userB.storage.load(USER);

    // Then
    expect(stillStored.has(roundId)).toBe(true);
    expect(userB.records.round(roundId)).toEqual({
      kind: "unready",
      missing: "round",
    });
    expect(userB.records.list()?.inProgress).toEqual([]);
    expect(userB.records.hasUnsent(roundId)).toBe(false);
    expect(userB.send.sent()).toEqual([]);

    // When: Aが戻る
    const back = createRecordsHarness({ storage: userA.storage });
    confirmAll(back);
    await startRecords(back.records);
    await back.send.arrived(1);

    // Then
    expect(back.send.sent()).toEqual([["id-1"]]);
    expect(back.records.list()?.inProgress.map((r) => r.id)).toEqual([roundId]);
  });

  it("記録の利用者と違う利用者のセッションでは送らず、記録の利用者に戻ると送る", async () => {
    // Given
    const harness = await started({ session: signedIn(OTHER_USER) });
    confirmAll(harness);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await drained(harness);
    const whileOther = harness.send.sent();

    // When
    harness.session.set(signedIn());
    await harness.clock.advanceAsync(3000);
    await settledRound(harness, roundId);

    // Then
    expect(whileOther).toEqual([]);
    expect(harness.send.sent()).toEqual([["id-1"]]);
  });
});

describe("2つの端末が同時に変え、効かなかった", () => {
  it("効かなかった変更は端末から外し、取り直して、再読み込みなしでサーバーの内容に戻る", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound({ name: "元の名前" }));
    harness.records.changeConfig("round-server", { name: "自分の名前" });
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    await harness.send.requested();

    // When
    harness.send.respond(resultsOf({ "id-1": { applied: false } }));
    await harness.send.requested();
    await harness.fetch.single.requested();
    harness.send.respond(
      resultsOf({ "id-2": { appliedFields: [], hasRejectedFields: true } }),
    );
    await harness.fetch.single.requested(2);
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の名前" })),
    );
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の名前" })),
    );
    await whenRound(
      harness.records,
      "round-server",
      () => nameOf(harness, "round-server") === "他の端末の名前",
    );
    await drained(harness);

    // Then
    expect(harness.fetch.single.log).toEqual([
      "round-server",
      "round-server",
      "round-server",
    ]);
    expect(nameOf(harness, "round-server")).toBe("他の端末の名前");
    expect(shotsOf(harness, "round-server")).toEqual([]);
    expect(harness.records.hasUnsent("round-server")).toBe(false);
    expect(harness.records.list()?.deleted.has("round-server")).toBe(false);
  });
});

describe("送信した変更のうち、一部の項目だけが効いた", () => {
  it("効いた項目だけを表示に残し、効かなかった項目は取得するまでサーバーの値のままにする", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound({ name: "元の名前" }));
    harness.records.changeConfig("round-server", {
      name: "自分の名前",
      roundDate: "2026-12-05",
    });
    await harness.send.requested();

    // When
    harness.send.respond(
      resultsOf({
        "id-1": { appliedFields: ["name"], hasRejectedFields: true },
      }),
    );
    await harness.fetch.single.requested();

    // Then
    const view = harness.records.round("round-server");
    expect(view.kind === "shown" && view.state.roundConfig).toMatchObject({
      name: "自分の名前",
      roundDate: "2026-12-01",
    });
    expect(harness.fetch.single.log).toEqual(["round-server", "round-server"]);
  });
});

describe("同じラウンドの取得が重なり、古い結果が後から届く", () => {
  it("確定した自分の変更は、古い取得の結果で表示から消え(文書が認める劣化)、次の取得で戻る。未送信の変更は影響を受けない", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const refreshA = harness.records.refresh("round-server");
    harness.records.setShot("round-server", cell("d-server", 1), score("10"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, "round-server");
    harness.records.setShot("round-server", cell("d-server", 2), score("9"));
    const refreshB = harness.records.refresh("round-server");
    await harness.fetch.single.requested(2);
    await harness.send.arrived(2);
    const withX = serverRound({
      shots: [
        {
          end_number: 1,
          shot_number: 1,
          score_str: "10",
          score_int: 10,
          shooter_number: 1,
        },
      ],
    });

    // When: Bを先に受け入れ、Aが後から届く
    harness.fetch.single.respond(fetched(withX), 1);
    await refreshB;
    const afterB = shotsOf(harness, "round-server");
    harness.fetch.single.respond(fetched(serverRound()));
    await refreshA;
    const afterA = shotsOf(harness, "round-server");
    const refreshC = harness.records.refresh("round-server");
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(withX));
    await refreshC;

    // Then
    expect(afterB).toEqual(["1-1:10", "1-2:9"]);
    expect(afterA).toEqual(["1-2:9"]);
    expect(shotsOf(harness, "round-server")).toEqual(["1-1:10", "1-2:9"]);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-2"]]);
    expect(harness.records.hasUnsent("round-server")).toBe(true);
    expect(harness.records.list()?.deleted.has("round-server")).toBe(false);
  });
});

describe("「見つからない」の結果と、成功の結果が重なる", () => {
  it("作成が未確定のラウンドは、取得せず延期し、一括の取得の対象にせず、見つからないにしない", async () => {
    // Given
    const harness = createRecordsHarness();
    await startRecords(harness.records);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.records.settled();

    // When
    const result = await harness.records.refresh(roundId);
    harness.connectivity.goOffline();
    harness.connectivity.goOnline();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([]));
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([]));
    await drained(harness);

    // Then
    expect(result).toBe("deferred");
    expect(harness.fetch.bulk.log).toEqual([[], []]);
    expect(harness.records.round(roundId).kind).toBe("shown");
  });

  it("別のタブが取得した写しと、作成が未確定のままの変更を保存に持つラウンドは、開き直した後に取得する", async () => {
    // Given
    const reader = await started({ idPrefix: "reader" });
    const creator = await started({ storage: reader.storage });
    const { roundId } = creator.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await creator.records.settled();
    const reading = reader.records.refresh(roundId);
    await reader.fetch.single.requested();
    reader.fetch.single.respond(fetched(serverRound({ id: roundId })));
    await reading;
    const reopened = await started({ storage: reader.storage });

    // When
    const result = reopened.records.refresh(roundId);
    await reopened.fetch.single.requested();

    // Then
    expect(reopened.fetch.single.log).toEqual([roundId]);
    reopened.fetch.single.respond(fetched(serverRound({ id: roundId })));
    expect(await result).toBe("ok");
  });

  it("作成が確定したラウンドでは、届いた順に受け入れ、見つからないの後の成功で表示に戻る(文書が認める劣化)", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const first = harness.records.refresh("round-server");
    const second = harness.records.refresh("round-server");
    await harness.fetch.single.requested(2);

    // When
    harness.fetch.single.respond(fetched(null));
    const firstResult = await first;
    const afterNotFound = harness.records.round("round-server").kind;
    harness.fetch.single.respond(fetched(serverRound()));
    const secondResult = await second;

    // Then
    expect(firstResult).toBe("not-found");
    expect(afterNotFound).toBe("gone");
    expect(secondResult).toBe("ok");
    expect(harness.records.round("round-server").kind).toBe("shown");
  });
});

describe("取得したラウンドの所有者と招待", () => {
  it("所有者を、加わった順(同時は利用者ID順)に並べ、番号と名前の無い所有者も含める", async () => {
    // Given
    const harness = await started();
    const round = serverRound({ owners: [USER, "user-2", "user-3"] });
    round.owners = [
      {
        user_id: "user-2",
        shooter_number: null,
        created_at: "2026-09-15T00:00:00+00:00",
        users: null,
      },
      {
        user_id: USER,
        shooter_number: 1,
        created_at: "2026-09-15T00:00:00+00:00",
        users: { name: "わたなべ" },
      },
      {
        user_id: "user-3",
        shooter_number: 3,
        created_at: "2026-09-14T00:00:00+00:00",
        users: { name: "さとう" },
      },
    ];

    // When
    await openServerRound(harness, round);

    // Then
    const view = harness.records.round(round.id);
    expect(view.kind === "shown" && view.state.owners).toEqual([
      { user_id: "user-3", shooter_number: 3, name: "さとう" },
      { user_id: USER, shooter_number: 1, name: "わたなべ" },
      { user_id: "user-2", shooter_number: null, name: null },
    ]);
  });

  it("招待コードと期限を表に入れ、無ければ無しにする", async () => {
    // Given
    const harness = await started();
    const invited = serverRound({ id: "round-invited" });
    invited.invite = { code: "ABC123", expires_at: "2026-12-31T00:00:00Z" };

    // When
    await openServerRound(harness, invited);
    await openServerRound(harness, serverRound({ id: "round-plain" }));

    // Then
    const invitedView = harness.records.round("round-invited");
    const plainView = harness.records.round("round-plain");
    expect(invitedView.kind === "shown" && invitedView.state.invite).toEqual({
      code: "ABC123",
      expiresAt: "2026-12-31T00:00:00Z",
    });
    expect(plainView.kind === "shown" && plainView.state.invite).toBeNull();
  });

  it("距離は、取得した行の並びによらず、射つ順で端末の一覧に出す", async () => {
    // Given
    const harness = await started();
    const round = serverRound();
    const [near] = round.distances;
    round.distances = [
      { ...near, id: "d-later", position_key: "b", distance: 30 },
      { ...near, id: "d-first", position_key: "a", distance: 70 },
    ];

    // When
    await openServerRound(harness, round);

    // Then
    expect(
      harness.records.list()?.inProgress[0].distances.map((d) => d.distance),
    ).toEqual([70, 30]);
  });
});

describe("保存の印が付く前に、他の端末が新しい内容にした", () => {
  it("確定したこの端末の変更は、一括の取得の結果で置き換わり、古い変更が新しい内容を上書きしない", async () => {
    // Given
    const storage = createRecordStorage();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowStorage: RecordStorage = {
      ...storage,
      settle: async (...args) => {
        await gate;
        return storage.settle(...args);
      },
    };
    const harness = await started({ storage: slowStorage });
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond({ status: "offline" });
    await openServerRound(harness, serverRound({ name: "元の名前" }));
    confirmAll(harness);
    harness.records.changeConfig("round-server", { name: "自分の名前" });
    await harness.send.arrived(1);

    // When
    harness.visibility.becomeVisible();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(
      fetched([serverRound({ name: "他の端末の名前" })]),
    );
    // 取得の結果の受け入れは、止めた確定の印の保存の後に積まれる。積まれるまで、保存の読み出しで待つ。
    await harness.storage.load(USER);
    release();
    await harness.records.settled();

    // Then
    expect(nameOf(harness, "round-server")).toBe("他の端末の名前");
  });
});

describe("作成が確定したラウンドの一括の取得", () => {
  it("写しがまだ無くても、取得の対象にする", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond({ status: "offline" });
    confirmAll(harness);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await settledRound(harness, roundId);
    await harness.records.settled();

    // When
    harness.visibility.becomeVisible();
    await harness.fetch.bulk.requested();

    // Then
    expect(harness.fetch.bulk.log.at(-1)).toEqual([roundId]);
  });
});

describe("未送信の変更が残るラウンドの一括の取得", () => {
  it("確定した作成を持つラウンドを、取得の対象にする", async () => {
    // Given
    const harness = await started({ offline: true });
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond({ status: "offline" });
    await openServerRound(harness, serverRound());
    harness.records.changeConfig("round-server", { name: "オフラインの名前" });
    await harness.records.settled();

    // When
    harness.connectivity.goOnline();
    await harness.fetch.bulk.requested();

    // Then
    expect(harness.fetch.bulk.log.at(-1)).toEqual(["round-server"]);
  });
});

describe("作成が確定した後、写しを取る前に変更する", () => {
  it("作成が確定していれば、写しが無くても取得を延期せず行う", async () => {
    // Given
    const harness = await started();
    confirmAll(harness);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await settledRound(harness, roundId);
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    harness.records.changeConfig(roundId, { name: "オフラインの名前" });
    harness.connectivity.goOnline();
    await harness.send.requested();

    // When
    void harness.records.refresh(roundId);
    await harness.fetch.single.requested();

    // Then
    expect(harness.fetch.single.log).toEqual([roundId]);
  });
});

describe("取得を始めた利用者と、結果が届いたときの利用者が違う", () => {
  it("1つのラウンドの取得と一括の取得の結果を、記録にも保存にも書かない", async () => {
    // Given
    const harness = await started();
    const refreshing = harness.records.refresh("round-server");
    await harness.fetch.single.requested();
    await harness.fetch.bulk.requested();

    // When
    harness.fetch.single.respond(fetched(serverRound(), OTHER_USER));
    const result = await refreshing;
    harness.fetch.bulk.respond(
      fetched([serverRound({ id: "round-bulk" })], OTHER_USER),
    );
    await drained(harness);

    // Then
    expect(result).toBe("ok");
    expect(harness.records.round("round-server").kind).toBe("unready");
    expect(harness.records.round("round-bulk").kind).toBe("unready");
    expect(await harness.storage.load(USER)).toEqual(new Map());
    expect(await harness.storage.load(OTHER_USER)).toEqual(new Map());
  });
});

describe("2つのタブで同じラウンドを削除する", () => {
  it("後のタブの一覧に戻って見え(文書が認める劣化)、取り直しで見つからないになる", async () => {
    // Given
    const tab1 = await started();
    await openServerRound(tab1, serverRound());
    const tab2 = await started({ storage: tab1.storage, idPrefix: "tab2" });
    confirmAll(tab1);
    tab1.records.remove("round-server");
    await tab1.send.arrived(1);
    await drained(tab1);
    tab2.records.remove("round-server");
    await tab2.send.requested();

    // When
    tab2.send.respond(resultsOf({ "tab2-1": { applied: false } }));
    await tab2.fetch.single.requested();
    const shownAgain = tab2.records.list()?.inProgress.map((round) => round.id);
    tab2.fetch.single.respond(fetched(null));
    await whenRound(
      tab2.records,
      "round-server",
      () => tab2.records.round("round-server").kind === "gone",
    );

    // Then
    expect(shownAgain).toEqual(["round-server"]);
    expect(tab2.records.round("round-server").kind).toBe("gone");
    expect(tab2.records.list()?.inProgress).toEqual([]);
  });
});

describe("完了のラウンドに点数を1本書く", () => {
  it("入力中へ戻す変更を同じ呼出しで足し、端末の保存へは1つのまとまりで書く。開き直しても入力中である", async () => {
    // Given
    const harness = await started({ offline: true });
    harness.connectivity.goOnline();
    await openServerRound(harness, serverRound({ status: "completed" }));
    harness.connectivity.goOffline();
    const append = vi.spyOn(harness.storage, "append");

    // When
    const result = harness.records.setShot(
      "round-server",
      cell("d-server"),
      score("10"),
    );
    await harness.records.settled();

    // Then
    expect(result.state.status).toBe("in_progress");
    expect(harness.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { status: "in_progress" },
    });
    harness.faces.write(seedTargetFaces());
    expect(harness.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { status: "in_progress" },
    });
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0][2].map((op) => op.type)).toEqual([
      "shot.recorded",
      "round.updated",
    ]);
    const reopened = await started({
      storage: harness.storage,
      offline: true,
    });
    expect(reopened.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { status: "in_progress" },
    });
  });
});

describe("近射の射数を続けて変える", () => {
  it("3回の意図(10、11、14)は、押した順に3つの設定の保存の変更を積み、開き直すと同じ順で残り、その順に送る", async () => {
    // Given
    const harness = await started({ offline: true });
    harness.connectivity.goOnline();
    await openServerRound(
      harness,
      serverRound({ blankBale: { arrowCount: 0 } }),
    );
    harness.connectivity.goOffline();

    // When
    for (const arrowCount of [10, 11, 14]) {
      harness.records.changeConfig("round-server", { arrowCount });
    }
    await harness.records.settled();

    // Then
    const stored = (await harness.storage.load(USER)).get("round-server");
    expect(stored?.entries.map((entry) => entry.operation)).toMatchObject([
      { type: "round.updated", changes: { arrowCount: 10 } },
      { type: "round.updated", changes: { arrowCount: 11 } },
      { type: "round.updated", changes: { arrowCount: 14 } },
    ]);
    const reopened = createRecordsHarness({
      storage: harness.storage,
      idPrefix: "next",
    });
    confirmAll(reopened);
    await startRecords(reopened.records);
    await settledRound(reopened, "round-server");
    expect(
      reopened.send
        .sentOperations()
        .flat()
        .map((operation) =>
          operation.type === "round.updated"
            ? operation.changes.arrowCount
            : operation.type,
        ),
    ).toEqual([10, 11, 14]);
  });
});

describe("完了の近射の射数を変える", () => {
  it("射数の変更と入力中へ戻す変更を、端末の保存へ1つのまとまりで書く", async () => {
    // Given
    const harness = await started({ offline: true });
    harness.connectivity.goOnline();
    await openServerRound(
      harness,
      serverRound({ status: "completed", blankBale: { arrowCount: 10 } }),
    );
    harness.connectivity.goOffline();
    const append = vi.spyOn(harness.storage, "append");

    // When
    const result = harness.records.changeConfig("round-server", {
      arrowCount: 25,
    });
    await harness.records.settled();

    // Then
    expect(result.state.status).toBe("in_progress");
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0][2]).toMatchObject([
      { type: "round.updated", changes: { arrowCount: 25 } },
      { type: "round.updated", changes: { status: "in_progress" } },
    ]);
  });
});

describe("他の端末が完了にしたことを知らない端末で、編集する", () => {
  it("入力中へ戻す変更を足さず(対象外)、取り直すとサーバーの状態で表示する", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const completedElsewhere = serverRound({
      status: "completed",
      shots: [
        {
          end_number: 1,
          shot_number: 1,
          score_str: "10",
          score_int: 10,
          shooter_number: 1,
        },
      ],
    });

    // When
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, "round-server");
    const refreshing = harness.records.refresh("round-server");
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(completedElsewhere));
    await refreshing;

    // Then
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(harness.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { status: "completed" },
    });
  });
});

describe("ラウンドから外れる(記録の持ち主の分：hasUnsent・forget)", () => {
  it("hasUnsentは、呼んだ時点のこのタブの未送信の変更の有無で、送信が確定すると偽になる", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const before = harness.records.hasUnsent("round-server");

    // When
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    const unsent = harness.records.hasUnsent("round-server");
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, "round-server");

    // Then
    expect(before).toBe(false);
    expect(unsent).toBe(true);
    expect(harness.records.hasUnsent("round-server")).toBe(false);
    expect(harness.records.hasUnsent("round-unknown")).toBe(false);
  });

  it("forgetは、写しと未送信の変更をメモリと保存から外して知らせ、取り直しを受け入れると、読めれば読むだけ、読めなければ見つからないになる", async () => {
    // Given
    const harness = await started({ offline: true });
    harness.connectivity.goOnline();
    await openServerRound(harness, serverRound());
    await openServerRound(harness, serverRound({ id: "round-gone" }));
    harness.connectivity.goOffline();
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    const listener = vi.fn();
    harness.records.watchRound("round-server", listener);

    // When
    harness.records.forget("round-server");
    harness.records.forget("round-gone");
    const notifiedOnForget = listener.mock.calls.length;
    const afterForget = harness.records.round("round-server");
    const listAfterForget = harness.records.list()?.inProgress;
    await harness.records.settled();
    const storedAfterForget = await harness.storage.load(USER);
    harness.connectivity.goOnline();
    await openServerRound(
      harness,
      serverRound({ owners: [OTHER_USER], name: "読むだけ" }),
    );
    const refreshing = harness.records.refresh("round-gone");
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(null));
    await refreshing;
    await harness.records.settled();

    // Then
    expect(notifiedOnForget).toBe(1);
    expect(afterForget).toEqual({ kind: "unready", missing: "round" });
    expect(listAfterForget).toEqual([]);
    expect(storedAfterForget).toEqual(new Map());
    expect(harness.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { readOnly: true, roundConfig: { name: "読むだけ" } },
    });
    expect(harness.records.round("round-gone").kind).toBe("gone");
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(await harness.storage.load(USER)).toEqual(new Map());
  });
});

describe("未送信の変更の送り終わりを待つ(sent)", () => {
  // 解決したかを、後から読めるようにする。
  function tracked(promise: Promise<void>) {
    const state = { done: false };
    void promise.then(() => {
      state.done = true;
    });
    return state;
  }

  it("対象のラウンドに未送信が無ければ、別のラウンドに未送信があっても、すぐ解決し、要求を増やさない", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.records.create({ preset: null, roundDate: "2026-12-10" });
    await harness.send.requested();
    const requests = harness.send.sent().length;

    // When
    await harness.records.sent("round-server", "all");

    // Then
    expect(harness.send.sent()).toHaveLength(requests);
  });

  it("送り直しの待機中に呼び、待つ間に変更を足すと、時計を進めずに送り直し、足した変更も確定してから解決する", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    harness.send.respond(failureOf());
    await harness.armed(3000);

    // When
    const waiting = harness.records.sent(roundId, "all");
    const state = tracked(waiting);
    await harness.send.requested();
    harness.records.changeConfig(roundId, { name: "待つ間の名前" });
    harness.send.respond(appliedAll);
    await harness.send.requested();
    await drained(harness);
    const doneBeforeAdded = state.done;
    harness.send.respond(appliedAll);
    await waiting;

    // Then
    expect(doneBeforeAdded).toBe(false);
    expect(harness.send.sent()).toHaveLength(3);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
  });

  it("作成が確定し後の変更が未送信なら、creationは解決し、allは送信の応答の後に解決し、応答待ちの要求を二重に送らない", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    harness.send.respond(appliedAll);
    await settledRound(harness, roundId);
    harness.records.changeConfig(roundId, { name: "未送信の名前" });
    await harness.send.requested();

    // When
    await harness.records.sent(roundId, "creation");
    const all = harness.records.sent(roundId, "all");
    const state = tracked(all);
    await drained(harness);
    const doneBeforeResponse = state.done;
    harness.send.respond(appliedAll);
    await all;

    // Then
    expect(doneBeforeResponse).toBe(false);
    expect(harness.send.sent()).toHaveLength(2);
  });

  it("未送信が拒否(PT403)されて捨てられると、解決する", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();
    const waiting = harness.records.sent(roundId, "all");

    // When
    harness.send.respond(failureOf("PT403"));
    await waiting;

    // Then
    expect(harness.records.hasUnsent(roundId)).toBe(false);
  });

  it("端末の保存に未送信があるとき、始めた直後(読み込みの前)に呼んでも、送信の応答までは解決しない", async () => {
    // Given
    const before = await started({ offline: true });
    const { roundId } = before.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await before.records.settled();
    const harness = createRecordsHarness({
      storage: before.storage,
      idPrefix: "next",
    });

    // When
    harness.records.start(USER);
    const waiting = harness.records.sent(roundId, "all");
    const state = tracked(waiting);
    await harness.send.requested();
    await drained(harness);
    const doneBeforeResponse = state.done;
    harness.send.respond(appliedAll);
    await waiting;

    // Then
    expect(doneBeforeResponse).toBe(false);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("保存の形式を上げる版が、別のタブで開く", () => {
  it("古い版の所有者は、保存の接続を閉じて、購読者へ知らせる", async () => {
    // Given
    const harness = await started();
    const listener = vi.fn();
    harness.records.onOutdated(listener);

    // When
    const newer = await openDB("aims-sync", 15);
    newer.close();

    // Then
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("復旧で、サーバーが以前の内容に戻る", () => {
  // 別のタブが確定させた矢(1-1)と、未送信の矢(1-2)を残した端末の保存を作る。
  async function restoredDevice() {
    const before = await started();
    confirmAll(before);
    await openServerRound(before, serverRound());
    before.records.setShot("round-server", cell("d-server", 1), score("10"));
    await settledRound(before, "round-server");
    before.send.setAuto(null);
    before.connectivity.goOffline();
    before.records.setShot("round-server", cell("d-server", 2), score("9"));
    await before.records.settled();
    return before.storage;
  }

  it("開くと、利用者の操作なしにサーバーの内容を表示し、送信済みの内容は表示せず、未送信の変更は送る", async () => {
    // Given
    const storage = await restoredDevice();
    const harness = createRecordsHarness({ storage, idPrefix: "after" });

    // When
    await startRecords(harness.records);
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([serverRound()]));
    await whenRound(
      harness.records,
      "round-server",
      () => String(shotsOf(harness, "round-server")) === "1-2:9",
    );
    await harness.send.requested();

    // Then
    expect(harness.fetch.bulk.log).toEqual([["round-server"]]);
    expect(shotsOf(harness, "round-server")).toEqual(["1-2:9"]);
    expect(harness.send.sent()).toEqual([["id-2"]]);
  });

  it("サーバーから無くなったラウンドは見つからないになり、未送信の変更は拒否されて記録されない", async () => {
    // Given
    const storage = await restoredDevice();
    const harness = createRecordsHarness({ storage, idPrefix: "after" });

    // When
    await startRecords(harness.records);
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([]));
    await harness.send.requested();
    harness.send.respond(failureOf("PT403"));
    await whenRound(
      harness.records,
      "round-server",
      () =>
        harness.records.round("round-server").kind === "gone" &&
        !harness.records.hasUnsent("round-server"),
    );
    await drained(harness);

    // Then
    expect(harness.records.round("round-server").kind).toBe("gone");
    expect(harness.records.hasUnsent("round-server")).toBe(false);
    expect(await storedOf(harness, "round-server")).toBeUndefined();
  });
});

describe("復旧の書き戻しで、所有者の射手の番号が外れ矢が消される", () => {
  it.each([{ path: "一括の取得" }, { path: "1つのラウンドの取得" }])(
    "$pathは、書き戻した後のサーバーの内容を写しにし、未送信の変更を残す",
    async ({ path }) => {
      // Given
      const harness = await started();
      const shot = (shotNumber: number, shooterNumber: number) => ({
        end_number: 1,
        shot_number: shotNumber,
        score_str: "9",
        score_int: 9,
        shooter_number: shooterNumber,
      });
      await openServerRound(
        harness,
        serverRound({
          owners: [USER, OTHER_USER],
          shots: [shot(1, 1), shot(2, 2)],
        }),
      );
      harness.connectivity.goOffline();
      harness.records.changeConfig("round-server", { name: "未送信" });
      const writtenBack = serverRound({
        owners: [USER, OTHER_USER],
        shots: [shot(1, 1)],
      });
      writtenBack.owners[1].shooter_number = null;

      // When
      if (path === "一括の取得") {
        await harness.fetch.bulk.requested();
        harness.fetch.bulk.respond(fetched([writtenBack]));
        await whenRound(
          harness.records,
          "round-server",
          () => String(shotsOf(harness, "round-server")) === "1-1:9",
        );
      } else {
        const refreshing = harness.records.refresh("round-server");
        await harness.fetch.single.requested();
        harness.fetch.single.respond(fetched(writtenBack));
        await refreshing;
      }
      await harness.records.settled();

      // Then
      expect(harness.records.round("round-server")).toMatchObject({
        kind: "shown",
        state: {
          roundConfig: { name: "未送信" },
          owners: [
            { user_id: USER, shooter_number: 1 },
            { user_id: OTHER_USER, shooter_number: null },
          ],
        },
      });
      expect(shotsOf(harness, "round-server")).toEqual(["1-1:9"]);
      expect(await storedOf(harness, "round-server")).toEqual({
        base: true,
        entries: ["id-1"],
      });
    },
  );
});

describe("一括の取得のきっかけ", () => {
  it("起動、通信の復帰、画面が見えたときに行い、実行中のきっかけは、完了後に1回だけやり直す", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();
    harness.connectivity.goOffline();
    const atStart = harness.fetch.bulk.log.length;

    // When
    harness.connectivity.goOnline();
    harness.visibility.becomeVisible();
    await drained(harness);
    const whileRunning = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond(fetched([]));
    await harness.fetch.bulk.requested();
    const afterFirst = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond({ status: "offline" });
    await drained(harness);
    harness.visibility.becomeVisible();
    await harness.fetch.bulk.requested();

    // Then
    expect(atStart).toBe(1);
    expect(whileRunning).toBe(1);
    expect(afterFirst).toBe(2);
    expect(harness.fetch.bulk.log.length).toBe(3);
  });

  it("表示の読取りと購読では行わない", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([]));
    await drained(harness);

    // When
    harness.records.watchList(() => {});
    harness.records.watchRound("round-1", () => {});
    harness.records.list();
    harness.records.round("round-1");
    await drained(harness);

    // Then
    expect(harness.fetch.bulk.log).toHaveLength(1);
  });

  it("やり直しの最中に重なるきっかけは、同時に取得せず、完了後に1回にまとめる", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();
    harness.visibility.becomeVisible();
    harness.fetch.bulk.respond(fetched([]));
    await harness.fetch.bulk.requested();
    const rerunning = harness.fetch.bulk.log.length;

    // When
    harness.visibility.becomeVisible();
    harness.visibility.becomeVisible();
    await drained(harness);
    const whileRerunning = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond(fetched([]));
    await harness.fetch.bulk.requested();
    const afterRerun = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond(fetched([]));
    await drained(harness);

    // Then
    expect([rerunning, whileRerunning, afterRerun]).toEqual([2, 2, 3]);
    expect(harness.fetch.bulk.log.length).toBe(3);
  });

  it("一括の取得が失敗して投げても、次のきっかけで一括の取得を行う", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([]));
    await drained(harness);
    let failed = () => {};
    const loadFailed = new Promise<void>((resolve) => {
      failed = resolve;
    });
    vi.spyOn(harness.storage, "load").mockImplementationOnce(async () => {
      failed();
      throw new Error("保存を読めない");
    });

    // When
    harness.visibility.becomeVisible();
    await loadFailed;
    harness.visibility.becomeVisible();
    await harness.fetch.bulk.requested();

    // Then
    expect(harness.fetch.bulk.log).toHaveLength(2);
  });

  it("一括の取得では、ラウンドと並べて的の一覧を取得し、ラウンドの取得に失敗しても的の取得を妨げない", async () => {
    // Given
    const harness = await started();
    await harness.fetch.bulk.requested();

    // When
    harness.fetch.bulk.respond({ status: "error" });

    // Then
    expect(harness.faces.fetch).toHaveBeenCalledTimes(1);
  });

  it("他の端末で始めた入力中のラウンドは、一括の取得の後に端末の一覧に出て、保存に残る", async () => {
    // Given
    const harness = await started();
    const listener = vi.fn();
    harness.records.watchList(listener);
    await harness.fetch.bulk.requested();

    // When
    harness.fetch.bulk.respond(
      fetched([serverRound({ id: "round-elsewhere" })]),
    );
    await whenList(
      harness.records,
      () => harness.records.list()?.inProgress.length === 1,
    );

    // Then
    expect(listener).toHaveBeenCalled();
    expect(harness.records.list()?.inProgress.map((r) => r.id)).toEqual([
      "round-elsewhere",
    ]);
    expect(await storedOf(harness, "round-elsewhere")).toEqual({
      base: true,
      entries: [],
    });
  });
});

describe("端末の一覧の項目", () => {
  it("射つ順に並べた距離ごとの小計とその和を合計にし、無効にした距離と消した矢は数えない", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId, distanceId: first } = createRound(harness);
    harness.records.changeDistance(roundId, first, { distance: 50 });
    const second = harness.records.addDistance(roundId).distanceId;
    harness.records.changeDistance(roundId, second, { distance: 70 });
    const third = harness.records.addDistance(roundId).distanceId;
    harness.records.setShot(roundId, cell(first, 1), score("10"));
    harness.records.setShot(roundId, cell(first, 2), score("9"));
    harness.records.setShot(roundId, cell(second, 1), score("8"));
    harness.records.setShot(roundId, cell(third, 1), score("7"));

    // When
    harness.records.setShot(roundId, cell(first, 2), null);
    harness.records.removeDistance(roundId, third);

    // Then
    const [item] = harness.records.list()?.inProgress ?? [];
    expect(item.distances).toEqual([
      { distance: 50, isMarked: true, total: 10 },
      { distance: 70, isMarked: true, total: 8 },
    ]);
    expect(item.total).toBe(18);
  });

  it("自分が所有者の入力中のラウンドとして、取得した内容とともに出し、所有者が自分だけのラウンドだけを削除できるとする", async () => {
    // Given
    const harness = await started();
    await openServerRound(
      harness,
      serverRound({ id: "round-alone", name: "ひとりのラウンド" }),
    );
    await openServerRound(
      harness,
      serverRound({ id: "round-shared", owners: [USER, OTHER_USER] }),
    );

    // When
    const items = harness.records.list()?.inProgress ?? [];

    // Then
    expect(items.map((item) => [item.id, item.deletable])).toEqual([
      ["round-alone", true],
      ["round-shared", false],
    ]);
    expect(items[0]).toMatchObject({
      name: "ひとりのラウンド",
      roundDate: "2026-12-01",
      format: "outdoor",
      bowType: "recurve",
      owned: true,
      ownerNames: [],
    });
  });
});

describe("別のタブが確定した変更を、このタブの一括の取得が含む", () => {
  it("取得の結果が含む変更は、このタブの未送信から外れる", async () => {
    // Given
    const tab1 = await started({ offline: true });
    await tab1.fetch.bulk.requested();
    tab1.fetch.bulk.respond({ status: "offline" });
    const { roundId } = createRound(tab1);
    await tab1.records.settled();
    const tab2 = await started({ storage: tab1.storage, idPrefix: "tab2" });
    confirmAll(tab2);
    await settledRound(tab2, roundId);
    await tab2.records.settled();

    // When
    tab1.connectivity.goOnline();
    await tab1.fetch.bulk.requested();
    tab1.fetch.bulk.respond(fetched([serverRound({ id: roundId })]));
    await settledRound(tab1, roundId);

    // Then
    expect(tab1.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("オフラインで開き直す", () => {
  it("オフラインで記録した入力中のラウンドは、開き直してオフラインのままでも表示され、端末の一覧に1件だけ出る", async () => {
    // Given
    const before = await started({ offline: true });
    const { roundId, distanceId } = createRound(before);
    before.records.setShot(roundId, cell(distanceId), score("10"));
    await before.records.settled();

    // When
    const reopened = await started({
      storage: before.storage,
      offline: true,
    });

    // Then
    expect(shotsOf(reopened, roundId)).toEqual(["1-1:10"]);
    expect(reopened.records.list()?.inProgress).toEqual([
      expect.objectContaining({ id: roundId, total: 10 }),
    ]);
  });
});

describe("削除", () => {
  it("削除するとすぐ見つからないになって一覧から消え、取得せずに見つからないを返す(オフラインでも)", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);

    // When
    harness.records.remove(roundId);
    const result = await harness.records.refresh(roundId);

    // Then
    expect(harness.records.round(roundId).kind).toBe("gone");
    expect(harness.records.list()).toEqual({
      inProgress: [],
      deleted: new Set([roundId]),
    });
    expect(result).toBe("not-found");
    expect(harness.fetch.single.log).toEqual([]);
  });

  it("端末に表示できる内容が無いラウンド(履歴のカード)を削除すると、すぐ見つからないになって削除済みに入り、削除を送り、端末に残す", async () => {
    // Given
    const harness = await started();

    // When
    harness.records.remove("round-history");
    await harness.send.requested();
    await harness.records.settled();

    // Then
    expect(harness.records.round("round-history").kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set(["round-history"]));
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(await storedOf(harness, "round-history")).toEqual({
      base: false,
      entries: ["id-1"],
    });
  });

  it("削除が確定し、そのラウンドを返さない一括の取得を受け入れた後も、見つからないのまま削除済みに入る", async () => {
    // Given
    const harness = await started();
    harness.fetch.bulk.setAuto(() => fetched([]));
    confirmAll(harness);
    harness.records.remove("round-history");
    await settledRound(harness, "round-history");
    await harness.records.settled();

    // When
    harness.visibility.becomeVisible();
    await harness.fetch.bulk.arrived(2);
    await drained(harness);

    // Then
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(harness.fetch.bulk.log.at(-1)).toEqual(["round-history"]);
    expect(harness.records.round("round-history").kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set(["round-history"]));
  });

  it("ほかで既に削除されたラウンドを削除し、削除が効かなかった応答と、見つからない取り直しの後も、削除済みに入る", async () => {
    // Given
    const harness = await started();
    const round = serverRound({ status: "completed" });
    await openServerRound(harness, round);
    harness.records.remove(round.id);
    await harness.send.requested();
    const eventId = harness.send.sent().at(-1)?.at(-1) ?? "";

    // When
    harness.send.respond(resultsOf({ [eventId]: { applied: false } }));
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(null));
    await whenList(
      harness.records,
      () => harness.records.list()?.deleted.has(round.id) === true,
    );
    await harness.records.settled();

    // Then
    expect(harness.records.round(round.id).kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set([round.id]));
  });
});

describe("作成そのものが拒否される", () => {
  it("作成の変更は記録から外れて一覧から消え、その後の取得で見つからないになる", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.send.requested();

    // When
    harness.send.respond(failureOf("PT403"));
    await whenRound(
      harness.records,
      roundId,
      () => harness.records.round(roundId).kind === "unready",
    );
    const afterReject = harness.records.round(roundId);
    const refreshing = harness.records.refresh(roundId);
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(null));
    const result = await refreshing;

    // Then
    expect(afterReject).toEqual({ kind: "unready", missing: "round" });
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(result).toBe("not-found");
    expect(harness.records.round(roundId).kind).toBe("gone");
  });
});

describe("チームのメンバーとして読めるラウンド", () => {
  it("開けるが、端末の一覧に加えず、端末に保持しない", async () => {
    // Given
    const harness = await started();

    // When
    await openServerRound(harness, serverRound({ owners: [OTHER_USER] }));
    await harness.records.settled();

    // Then
    expect(harness.records.round("round-server")).toMatchObject({
      kind: "shown",
      state: { readOnly: true },
    });
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(await harness.storage.load(USER)).toEqual(new Map());
  });
});

describe("端末に無いラウンドの取得", () => {
  it("読み込みの前に呼んでも、読み込みを待ってから取得する", async () => {
    // Given
    const harness = createRecordsHarness();
    const refreshing = harness.records.refresh("round-server");
    await drained(harness);
    const beforeStart = harness.fetch.single.log.length;

    // When
    await startRecords(harness.records);
    await harness.fetch.single.requested();
    harness.fetch.single.respond(fetched(serverRound()));

    // Then
    expect(beforeStart).toBe(0);
    await expect(refreshing).resolves.toBe("ok");
    expect(harness.records.round("round-server").kind).toBe("shown");
  });

  it("取得の失敗とオフラインは、記録を変えずにその結果を返す", async () => {
    // Given
    const harness = await started();
    const failed = harness.records.refresh("round-server");
    const offline = harness.records.refresh("round-server");
    await harness.fetch.single.requested(2);

    // When
    harness.fetch.single.respond({ status: "error" });
    harness.fetch.single.respond({ status: "offline" });

    // Then
    await expect(failed).resolves.toBe("error");
    await expect(offline).resolves.toBe("offline");
    expect(harness.records.round("round-server").kind).toBe("unready");
  });
});

describe("他の端末がラウンドを削除するか、ほかの端末やほかの所有者の操作で所有者から外れる", () => {
  it("一括の取得で返らなかった保持のラウンドは、見つからないになり、一覧と保存から消え、削除していないので削除済みに入らない(チームの仲間として読める履歴に出る)", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.connectivity.goOffline();
    harness.connectivity.goOnline();
    await harness.fetch.bulk.requested();
    harness.fetch.bulk.respond(fetched([serverRound()]));
    await harness.fetch.bulk.requested();

    // When
    harness.fetch.bulk.respond(fetched([]));
    await whenRound(
      harness.records,
      "round-server",
      () => harness.records.round("round-server").kind === "gone",
    );
    await harness.records.settled();

    // Then
    expect(harness.fetch.bulk.log).toEqual([[], ["round-server"]]);
    expect(harness.records.round("round-server").kind).toBe("gone");
    expect(harness.records.list()).toEqual({
      inProgress: [],
      deleted: new Set(),
    });
    expect(await storedOf(harness, "round-server")).toBeUndefined();
  });
});

describe("退会で、記録を消す", () => {
  it("今の利用者の記録をメモリと保存から消して知らせ、別の利用者の行は消さない", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);
    await harness.storage.append("round-other", OTHER_USER, [
      roundUpdated({ eventId: "other-user", roundId: "round-other" }),
    ]);
    const listener = vi.fn();
    harness.records.watchList(listener);

    // When
    await harness.records.eraseUser(USER);

    // Then
    expect(listener).toHaveBeenCalledTimes(1);
    expect(harness.records.round(roundId).kind).toBe("unready");
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(await harness.storage.load(USER)).toEqual(new Map());
    expect((await harness.storage.load(OTHER_USER)).has("round-other")).toBe(
      true,
    );
  });

  it("別の利用者の消去では、今の利用者のメモリを変えない", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);
    await harness.storage.append("round-other", OTHER_USER, [
      roundUpdated({ eventId: "other-user", roundId: "round-other" }),
    ]);

    // When
    await harness.records.eraseUser(OTHER_USER);

    // Then
    expect(harness.records.round(roundId).kind).toBe("shown");
    expect(await harness.storage.load(OTHER_USER)).toEqual(new Map());
  });
});

describe("写真から作る", () => {
  it("ラウンドと距離と読んだ矢を、1回の作成で端末の記録に入れ、表示できる", async () => {
    // Given
    const harness = await started();

    // When
    const { roundId } = harness.records.createFromSheet({
      roundDate: "2026-12-10",
      distances: [
        {
          totalEnds: 2,
          arrowsPerEnd: 3,
          arrows: [
            { endNumber: 1, shotNumber: 1, scoreStr: "X" },
            { endNumber: 2, shotNumber: 3, scoreStr: "7" },
          ],
        },
      ],
    });

    // Then
    expect(shotsOf(harness, roundId)).toEqual(["1-1:X", "2-3:7"]);
    const view = harness.records.round(roundId);
    expect(view.kind === "shown" && view.state.distances).toHaveLength(1);
    await harness.records.settled();
    expect((await storedOf(harness, roundId))?.entries).toHaveLength(3);
  });
});
