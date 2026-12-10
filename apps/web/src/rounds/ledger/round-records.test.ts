import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorage } from "@/storage";
import type { ShotCell, ShotValue } from "../rules";
import { roundUpdated } from "../rules/round-op-test-helpers";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
import type { ServerRound } from "./core";
import { resetIndexedDb } from "./record-storage-test-helpers";
import {
  appliedAll,
  createRecordsHarness,
  failureOf,
  fetched,
  flush,
  OTHER_USER,
  resultsOf,
  serverRound,
  signedIn,
  USER,
} from "./round-records-test-helpers";

type Harness = ReturnType<typeof createRecordsHarness>;

// 所有者を利用者で始め、端末の記録の読み込みを終える。
async function started(
  options: Parameters<typeof createRecordsHarness>[0] & {
    user?: string | null;
  } = {},
): Promise<Harness> {
  const harness = createRecordsHarness(options);
  harness.records.start(options.user === undefined ? USER : options.user);
  await flush();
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
  return { scoreStr, scoreInt, shooterNumber };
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

// サーバーにあるラウンドを、1つのラウンドの取得で端末へ入れる。
async function openServerRound(harness: Harness, round: ServerRound) {
  const refreshing = harness.records.refresh(round.id);
  await flush();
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
    harness.records.start(USER);
    const loading = harness.records.round("round-1");
    const list = harness.records.list();
    await flush();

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

  it("2度始めると投げる", async () => {
    // Given
    const harness = await started();

    // When
    const again = () => harness.records.start(USER);

    // Then
    expect(again).toThrow("記録の所有者は、1度だけ始めます。");
  });

  it("読み込みが終わると、購読者へ知らせる", async () => {
    // Given
    const harness = createRecordsHarness();
    const round = vi.fn();
    const list = vi.fn();
    harness.records.watchRound("round-1", round);
    harness.records.watchList(list);

    // When
    harness.records.start(USER);
    await flush();

    // Then
    expect(round).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe("S-1 点数を1本記録する(オンライン)", () => {
  it("待たずに適用後の状態を返して1回知らせ、端末に保存し、サーバーへ1回だけ送り、開き直しても同じ内容である", async () => {
    // Given
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await flush();
    const listener = vi.fn();
    harness.records.watchRound(roundId, listener);

    // When
    const result = harness.records.setShot(
      roundId,
      cell(distanceId),
      score("10"),
    );

    // Then: 待たずに反映され、1回知らせる
    expect(result.effective).toBe(true);
    expect(result.before).toBeNull();
    expect(result.state.shots).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(shotsOf(harness, roundId)).toEqual(["1-1:10"]);

    // Then: 1回だけ送られて確定し、保存される
    await flush();
    await harness.records.settled();
    expect(harness.send.sent()).toEqual([["id-1"], ["id-4"], ["id-5"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
    const reopened = await started({ storage: harness.storage });
    expect(shotsOf(reopened, roundId)).toEqual(["1-1:10"]);
    expect(reopened.records.hasUnsent(roundId)).toBe(false);
    await flush();
    expect(reopened.send.sent()).toEqual([]);
  });
});

describe("意図", () => {
  it("作成以外の意図は、表示できないラウンドへは投げる", async () => {
    // Given
    const harness = await started();

    // When
    const call = () => harness.records.complete("round-unknown");

    // Then
    expect(call).toThrow("表示できないラウンドへは、意図を渡せません。");
  });

  it("各意図は、変更を作ってメモリへ足し、適用後の状態と状態が変わったかを返す", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId, distanceId } = createRound(harness);
    harness.records.setShot(roundId, cell(distanceId), score("9"));

    // When
    const same = harness.records.setShot(roundId, cell(distanceId), score("9"));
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
    expect(same.effective).toBe(false);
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

  it("的の写しの読取りが投げても、投げずに始め、記録の読み込みと一括の取得は始まり、的は無いとして扱う", async () => {
    // Given
    const harness = createRecordsHarness();
    harness.faces.source.saved = () => {
      throw new SyntaxError("壊れた写し");
    };

    // When
    harness.records.start(USER);
    await flush();

    // Then
    expect(harness.records.list()).not.toBeNull();
    expect(harness.fetch.bulk.log).toHaveLength(1);
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    expect(harness.records.round(roundId)).toEqual({
      kind: "unready",
      missing: "targetFaces",
    });
  });
});

describe("S-2 オフラインで続けて操作し、閉じ、後でオンラインで開く", () => {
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
    await flush();
    expect(offline.send.sent()).toEqual([]);

    // When: オンラインで開き直す
    const online = createRecordsHarness({
      storage: offline.storage,
      idPrefix: "next",
    });
    confirmAll(online);
    online.records.start(USER);
    await flush();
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
    expect(online.fetch.single.log).toEqual([]);
  });
});

describe("9.2節の2 確定の印は、追記の保存の後に付く", () => {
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
    await flush();
    const sentBeforeSaved = harness.send.sent();
    release();
    await harness.records.settled();
    const reopened = await started({ storage });
    await flush();

    // Then
    expect(sentBeforeSaved).toEqual([["id-1"]]);
    expect(await storedOf(harness, roundId)).toEqual({
      base: false,
      entries: ["id-1(確定)"],
    });
    expect(reopened.records.hasUnsent(roundId)).toBe(false);
    expect(reopened.send.sent()).toEqual([]);
  });
});

describe("S-3・S-26 保存の完了待ち(settled)", () => {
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
    let done = false;

    // When
    const settling = harness.records.settled().then(() => {
      done = true;
    });
    await flush();
    const beforeRelease = done;
    release();
    await settling;

    // Then
    expect(beforeRelease).toBe(false);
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

describe("S-4 変更は確定したが、応答が届かず送り直す", () => {
  it("同じ変更を同じイベントIDで送り直し、確定は1回として記録する", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();

    // When: 応答が届かない(種類の分からない失敗)
    harness.send.respond(failureOf());
    await flush();
    harness.clock.advance(3000);
    await flush();
    harness.send.respond(appliedAll);
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
    expect((await storedOf(harness, roundId))?.entries).toEqual(["id-1(確定)"]);
  });
});

describe("S-5 まとめて送った矢の記録のうち、1件だけが拒否される", () => {
  it("1件ずつに切り分けて送り直し、拒否された1件だけを端末から消し、ほかは保存する", async () => {
    // Given: 3本をオフラインで記録し、オンラインに戻ってまとめて送る
    const harness = await started();
    confirmAll(harness);
    const { roundId, distanceId } = createRound(harness);
    await flush();
    harness.send.setAuto(null);
    harness.connectivity.goOffline();
    harness.records.setShot(roundId, cell(distanceId, 1), score("10"));
    harness.records.setShot(roundId, cell(distanceId, 2), score("9"));
    harness.records.setShot(roundId, cell(distanceId, 3), score("8"));
    harness.connectivity.goOnline();
    await flush();

    // When
    harness.send.respond(failureOf("PT422"));
    await flush();
    harness.send.respond(appliedAll);
    await flush();
    harness.send.respond(failureOf("PT422"));
    await flush();
    harness.send.respond(appliedAll);
    await flush();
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

describe("S-6 種類の分からない失敗が続く", () => {
  it("変更を捨てずに待機を延ばして送り直し、同じラウンドの後の変更は待ち、ほかのラウンドは送る", async () => {
    // Given
    const harness = await started();
    const first = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();
    harness.records.changeConfig(first.roundId, { name: "後の変更" });

    // When: 失敗が続く間に、別のラウンドを作る
    harness.send.respond(failureOf());
    await flush();
    harness.clock.advance(2999);
    await flush();
    const beforeWait = harness.send.sent().length;
    harness.clock.advance(1);
    await flush();
    harness.send.respond(failureOf("PGRST202"));
    await flush();
    const second = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();
    harness.clock.advance(5999);
    await flush();
    const sentWhileWaiting = harness.send.sent();

    // Then
    expect(beforeWait).toBe(1);
    expect(sentWhileWaiting).toEqual([["id-1"], ["id-1"], ["id-4"]]);
    expect(second.roundId).toBe("id-5");
    expect(harness.records.hasUnsent(first.roundId)).toBe(true);
    expect((await storedOf(harness, first.roundId))?.entries).toEqual([
      "id-1",
      "id-3",
    ]);
  });
});

describe("S-7 サインインが切れている間に入力し、サインインし直す", () => {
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
    await flush();
    harness.clock.advance(3000);
    await flush();
    harness.session.set({ status: "unknown" });
    harness.clock.advance(6000);
    await flush();
    const whileSignedOut = harness.send.sent();

    // When
    harness.session.set(signedIn());
    harness.clock.advance(12000);
    await flush();

    // Then
    expect(whileSignedOut).toEqual([]);
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
  });
});

describe("R-B4 送信の失敗は自動で送り直す", () => {
  it("待機のタイマーが待機の時刻より前に発火しても、残りの時間の後に送り直す", async () => {
    // Given
    const harness = await started();
    harness.records.create({ preset: null, roundDate: "2026-12-10" });
    await flush();
    harness.send.respond(failureOf());
    await flush();
    const now = harness.clock.now;
    harness.clock.now = () => now() - 1;

    // When
    await harness.clock.advanceAsync(3000);
    const early = harness.send.sent().length;
    harness.clock.now = now;
    await harness.clock.advanceAsync(1);

    // Then
    expect(early).toBe(1);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
  });

  it("送り直しを待つ間に通信が戻ると、待機を待たずに送り直し、待つ間の直しも後で送る", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();
    harness.send.respond(failureOf());
    await flush();
    harness.records.addDistance(roundId);
    harness.connectivity.goOffline();

    // When
    harness.connectivity.goOnline();
    await flush();
    harness.send.respond(appliedAll);
    await flush();

    // Then
    expect(harness.clock.now()).toBe(0);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"], ["id-4"]]);
  });
});

describe("S-8 利用者Aの未送信の変更が残る端末で、利用者Bがサインインし、その後Aが戻る", () => {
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
    await flush();

    // Then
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
    back.records.start(USER);
    await flush();

    // Then
    expect(back.send.sent()).toEqual([["id-1"]]);
    expect(back.records.list()?.inProgress.map((r) => r.id)).toEqual([roundId]);
  });

  it("記録の利用者と違う利用者のセッションでは送らず、記録の利用者に戻ると送る", async () => {
    // Given
    const harness = await started({ session: signedIn(OTHER_USER) });
    confirmAll(harness);
    harness.records.create({ preset: null, roundDate: "2026-12-10" });
    await flush();
    const whileOther = harness.send.sent();

    // When
    harness.session.set(signedIn());
    harness.clock.advance(3000);
    await flush();

    // Then
    expect(whileOther).toEqual([]);
    expect(harness.send.sent()).toEqual([["id-1"]]);
  });
});

describe("S-9・R-C7 2つの端末が同時に変え、効かなかった", () => {
  it("効かなかった変更は端末から外し、取り直して、再読み込みなしでサーバーの内容に戻る", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound({ name: "元の名前" }));
    harness.records.changeConfig("round-server", { name: "自分の名前" });
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    await flush();

    // When
    harness.send.respond(resultsOf({ "id-1": { applied: false } }));
    await flush();
    harness.send.respond(
      resultsOf({ "id-2": { appliedFields: [], hasRejectedFields: true } }),
    );
    await flush();
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の名前" })),
    );
    await flush();
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の名前" })),
    );
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.fetch.single.log).toEqual([
      "round-server",
      "round-server",
      "round-server",
    ]);
    expect(nameOf(harness, "round-server")).toBe("他の端末の名前");
    expect(shotsOf(harness, "round-server")).toEqual([]);
    expect(harness.records.hasUnsent("round-server")).toBe(false);
  });
});

describe("S-10・S-11 同じラウンドの取得が重なり、古い結果が後から届く", () => {
  it("S-10 確定した自分の変更は、古い取得の結果で表示から消え(文書が認める劣化)、次の取得で戻る。未送信の変更は影響を受けない", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const refreshA = harness.records.refresh("round-server");
    harness.records.setShot("round-server", cell("d-server", 1), score("10"));
    await flush();
    harness.send.respond(appliedAll);
    await flush();
    harness.records.setShot("round-server", cell("d-server", 2), score("9"));
    const refreshB = harness.records.refresh("round-server");
    await flush();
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
    await flush();
    harness.fetch.single.respond(fetched(withX));
    await refreshC;

    // Then
    expect(afterB).toEqual(["1-1:10", "1-2:9"]);
    expect(afterA).toEqual(["1-2:9"]);
    expect(shotsOf(harness, "round-server")).toEqual(["1-1:10", "1-2:9"]);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-2"]]);
    expect(harness.records.hasUnsent("round-server")).toBe(true);
  });

  it("S-11 取得の間に入った他の端末の変更は、古い読み取りが後から届くと消えて見え(文書が認める劣化)、次の取得で戻る", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const refreshA = harness.records.refresh("round-server");
    const refreshB = harness.records.refresh("round-server");
    await flush();

    // When
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の変更" })),
      1,
    );
    await refreshB;
    const afterB = nameOf(harness, "round-server");
    harness.fetch.single.respond(fetched(serverRound()));
    await refreshA;
    const afterA = nameOf(harness, "round-server");
    const refreshC = harness.records.refresh("round-server");
    await flush();
    harness.fetch.single.respond(
      fetched(serverRound({ name: "他の端末の変更" })),
    );
    await refreshC;

    // Then
    expect(afterB).toBe("他の端末の変更");
    expect(afterA).toBe("サーバーの名前");
    expect(nameOf(harness, "round-server")).toBe("他の端末の変更");
  });
});

describe("S-12 「見つからない」の結果と、成功の結果が重なる", () => {
  it("作成が未確定のラウンドは、取得せず延期し、一括の取得の対象にせず、見つからないにしない", async () => {
    // Given
    const harness = createRecordsHarness();
    harness.records.start(USER);
    await flush();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.records.settled();

    // When
    const result = await harness.records.refresh(roundId);
    harness.connectivity.goOnline();
    await flush();
    harness.fetch.bulk.respond(fetched([]));
    await flush();
    harness.fetch.bulk.respond(fetched([]));
    await flush();

    // Then
    expect(result).toBe("deferred");
    expect(harness.fetch.single.log).toEqual([]);
    expect(harness.fetch.bulk.log).toEqual([[], []]);
    expect(harness.records.round(roundId).kind).toBe("shown");
  });

  it("作成が確定したラウンドでは、届いた順に受け入れ、見つからないの後の成功で表示に戻る(文書が認める劣化)", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const first = harness.records.refresh("round-server");
    const second = harness.records.refresh("round-server");
    await flush();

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

describe("S-13 取得を始めた利用者と、結果が届いたときの利用者が違う", () => {
  it("1つのラウンドの取得と一括の取得の結果を、記録にも保存にも書かない", async () => {
    // Given
    const harness = await started();
    const refreshing = harness.records.refresh("round-server");
    await flush();

    // When
    harness.fetch.single.respond(fetched(serverRound(), OTHER_USER));
    const result = await refreshing;
    harness.fetch.bulk.respond(
      fetched([serverRound({ id: "round-bulk" })], OTHER_USER),
    );
    await flush();

    // Then
    expect(result).toBe("ok");
    expect(harness.records.round("round-server").kind).toBe("unready");
    expect(harness.records.round("round-bulk").kind).toBe("unready");
    expect(await harness.storage.load(USER)).toEqual(new Map());
    expect(await harness.storage.load(OTHER_USER)).toEqual(new Map());
  });
});

describe("S-14 別のタブが保存した新しい内容を、このタブの古い取得が上書きする", () => {
  it("保存は届いた順に置き換わり、開き直すと古い内容が見える(文書が認める劣化)。サーバーへは何も送らない", async () => {
    // Given
    const tab1 = await started();
    const tab2 = await started({ storage: tab1.storage });
    const old = tab2.records.refresh("round-server");
    await flush();
    await openServerRound(tab1, serverRound({ name: "新しい内容" }));

    // When
    tab2.fetch.single.respond(fetched(serverRound({ name: "古い内容" })));
    await old;
    const reopened = await started({ storage: tab1.storage });

    // Then
    expect(nameOf(tab1, "round-server")).toBe("新しい内容");
    expect(nameOf(reopened, "round-server")).toBe("古い内容");
    expect([...tab1.send.sent(), ...tab2.send.sent()]).toEqual([]);
  });

  it("2つのタブで同じラウンドを削除すると、後のタブの一覧に戻って見え(文書が認める劣化)、取り直しで見つからないになる", async () => {
    // Given
    const tab1 = await started();
    await openServerRound(tab1, serverRound());
    const tab2 = await started({ storage: tab1.storage, idPrefix: "tab2" });
    confirmAll(tab1);
    tab1.records.remove("round-server");
    await flush();
    tab2.records.remove("round-server");
    await flush();

    // When
    tab2.send.respond(resultsOf({ "tab2-1": { applied: false } }));
    await flush();
    const shownAgain = tab2.records.list()?.inProgress.map((round) => round.id);
    tab2.fetch.single.respond(fetched(null));
    await flush();

    // Then
    expect(shownAgain).toEqual(["round-server"]);
    expect(tab2.records.round("round-server").kind).toBe("gone");
    expect(tab2.records.list()?.inProgress).toEqual([]);
  });
});

describe("S-15・R-A7 完了のラウンドに点数を1本書く", () => {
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

describe("S-16 他の端末が完了にしたことを知らない端末で、編集する", () => {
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
    await flush();
    harness.send.respond(appliedAll);
    await flush();
    const refreshing = harness.records.refresh("round-server");
    await flush();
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

describe("S-17 ラウンドから外れる(記録の持ち主の分：hasUnsent・forget)", () => {
  it("hasUnsentは、呼んだ時点のこのタブの未送信の変更の有無で、送信が確定すると偽になる", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const before = harness.records.hasUnsent("round-server");

    // When
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    const unsent = harness.records.hasUnsent("round-server");
    await flush();
    harness.send.respond(appliedAll);
    await flush();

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
    await flush();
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

  it("forgetより前に始まっていた取得の結果が後から届くと、写しが戻り(保証の範囲)、次の取得で直る", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    const old = harness.records.refresh("round-server");
    await flush();

    // When
    harness.records.forget("round-server");
    harness.fetch.single.respond(fetched(serverRound()));
    await old;
    const afterOld = harness.records.round("round-server").kind;
    const next = harness.records.refresh("round-server");
    await flush();
    harness.fetch.single.respond(fetched(null));
    await next;

    // Then
    expect(afterOld).toBe("shown");
    expect(harness.records.round("round-server").kind).toBe("gone");
  });

  it("forgetより前に始まっていた送信の結果が後から届いても、反映する記録が無いので何もしない", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.records.setShot("round-server", cell("d-server"), score("10"));
    await flush();

    // When
    harness.records.forget("round-server");
    harness.send.respond(appliedAll);
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.records.round("round-server")).toEqual({
      kind: "unready",
      missing: "round",
    });
    expect(await harness.storage.load(USER)).toEqual(new Map());
    expect(harness.send.sent()).toEqual([["id-1"]]);
  });

  it("forgetは、別のタブが残した同じ利用者の未送信の変更も保存から消し(C-11・W-25の受け入れ済みの範囲)、別の利用者の行は消さない", async () => {
    // Given
    const tab1 = await started({ offline: true });
    tab1.connectivity.goOnline();
    await openServerRound(tab1, serverRound());
    tab1.connectivity.goOffline();
    const tab2 = await started({
      storage: tab1.storage,
      offline: true,
      idPrefix: "tab2",
    });
    tab2.records.setShot("round-server", cell("d-server"), score("10"));
    await tab2.records.settled();
    await tab1.storage.append("round-server", OTHER_USER, [
      roundUpdated({ eventId: "other-user", roundId: "round-server" }),
    ]);

    // When
    tab1.records.forget("round-server");
    await tab1.records.settled();

    // Then
    expect(await storedOf(tab1, "round-server")).toBeUndefined();
    expect(await storedOf(tab1, "round-server", OTHER_USER)).toEqual({
      base: false,
      entries: ["other-user"],
    });
  });

  it("利用者の無い記録のforgetは、メモリからだけ外す", async () => {
    // Given
    const harness = await started({ user: null, offline: true });
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await harness.records.settled();

    // When
    harness.records.forget(roundId);
    await harness.records.settled();

    // Then
    expect(harness.records.round(roundId).kind).toBe("unready");
    expect((await harness.storage.load(null)).has(roundId)).toBe(true);
  });
});

describe("S-27 保存の形式を上げる版が、別のタブで開く", () => {
  it("古い版の所有者は、保存の接続を閉じて、購読者へ知らせる", async () => {
    // Given
    const harness = await started();
    const listener = vi.fn();
    harness.records.onOutdated(listener);

    // When
    const newer = await openDB("aims-sync", 11);
    newer.close();

    // Then
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("S-28 古い版の端末が、データの形の変更の後に未送信の変更を送る", () => {
  it("種類の分からない失敗では捨てずに送り直し、新しいサーバーが拒否すれば捨てる", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();

    // When
    harness.send.respond(failureOf("PGRST202"));
    await flush();
    const kept = harness.records.hasUnsent(roundId);
    harness.clock.advance(3000);
    await flush();
    harness.send.respond(failureOf("PT422"));
    await flush();
    await harness.records.settled();

    // Then
    expect(kept).toBe(true);
    expect(harness.send.sent()).toEqual([["id-1"], ["id-1"]]);
    expect(harness.records.hasUnsent(roundId)).toBe(false);
    expect(await storedOf(harness, roundId)).toBeUndefined();
  });
});

describe("S-29・R-C11 復旧で、サーバーが以前の内容に戻る", () => {
  // 別のタブが確定させた矢(1-1)と、未送信の矢(1-2)を残した端末の保存を作る。
  async function restoredDevice() {
    const before = await started();
    confirmAll(before);
    await openServerRound(before, serverRound());
    before.records.setShot("round-server", cell("d-server", 1), score("10"));
    await flush();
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
    harness.records.start(USER);
    await flush();
    harness.fetch.bulk.respond(fetched([serverRound()]));
    await flush();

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
    harness.records.start(USER);
    await flush();
    harness.fetch.bulk.respond(fetched([]));
    await flush();
    harness.send.respond(failureOf("PT403"));
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.records.round("round-server").kind).toBe("gone");
    expect(harness.records.hasUnsent("round-server")).toBe(false);
    expect(await storedOf(harness, "round-server")).toBeUndefined();
  });
});

describe("G-12 復旧の書き戻しで、所有者の射手の番号が外れ矢が消される", () => {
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
        harness.fetch.bulk.respond(fetched([writtenBack]));
        await flush();
      } else {
        const refreshing = harness.records.refresh("round-server");
        await flush();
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

describe("R-B3・R-C9 一括の取得のきっかけ", () => {
  it("起動、通信の復帰、画面が見えたときに行い、表示の読取りと購読では行わない。実行中のきっかけは、完了後に1回だけやり直す", async () => {
    // Given
    const harness = await started();
    harness.records.watchList(() => {});
    harness.records.watchRound("round-1", () => {});
    harness.records.list();
    harness.records.round("round-1");
    const atStart = harness.fetch.bulk.log.length;

    // When
    harness.connectivity.goOnline();
    harness.visibility.becomeVisible();
    await flush();
    const whileRunning = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond(fetched([]));
    await flush();
    const afterFirst = harness.fetch.bulk.log.length;
    harness.fetch.bulk.respond({ status: "offline" });
    await flush();
    harness.visibility.becomeVisible();
    await flush();

    // Then
    expect(atStart).toBe(1);
    expect(whileRunning).toBe(1);
    expect(afterFirst).toBe(2);
    expect(harness.fetch.bulk.log.length).toBe(3);
  });

  it("的の取得が拒否しても、一括の取得のラウンドの結果は受け入れる", async () => {
    // Given
    const harness = await started();
    const round = serverRound({ name: "前の名前" });
    harness.fetch.bulk.respond(fetched([]));
    await openServerRound(harness, round);
    await flush();
    harness.faces.fetch.mockRejectedValue(new Error("写しを書けない"));
    harness.fetch.bulk.setAuto(() =>
      fetched([serverRound({ id: round.id, name: "新しい名前" })]),
    );

    // When
    harness.visibility.becomeVisible();
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.faces.fetch).toHaveBeenCalled();
    expect(nameOf(harness, round.id)).toBe("新しい名前");
  });

  it("一括の取得が失敗して投げても、次のきっかけで一括の取得を行う", async () => {
    // Given
    const harness = await started();
    harness.fetch.bulk.respond(fetched([]));
    await flush();
    vi.spyOn(harness.storage, "load").mockRejectedValueOnce(
      new Error("保存を読めない"),
    );

    // When
    harness.visibility.becomeVisible();
    await flush();
    harness.visibility.becomeVisible();
    await flush();

    // Then
    expect(harness.fetch.bulk.log).toHaveLength(2);
  });

  it("一括の取得では、ラウンドと並べて的の一覧を取得し、ラウンドの取得に失敗しても的の取得を妨げない", async () => {
    // Given
    const harness = await started();

    // When
    harness.fetch.bulk.respond({ status: "error" });
    await flush();

    // Then
    expect(harness.faces.fetch).toHaveBeenCalledTimes(1);
  });

  it("他の端末で始めた入力中のラウンドは、一括の取得の後に端末の一覧に出て、保存に残る", async () => {
    // Given
    const harness = await started();
    const listener = vi.fn();
    harness.records.watchList(listener);

    // When
    harness.fetch.bulk.respond(
      fetched([serverRound({ id: "round-elsewhere" })]),
    );
    await flush();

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

describe("R-A10・R-C12 オフラインで開き直す", () => {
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

describe("R-A8・R-D7 削除", () => {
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
    await flush();

    // Then
    expect(harness.records.round("round-history").kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set(["round-history"]));
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(await storedOf(harness, "round-history")).toEqual({
      base: false,
      entries: ["id-1"],
    });
  });

  it("R-A8 削除が確定し、そのラウンドを返さない一括の取得を受け入れた後も、見つからないのまま削除済みに入る", async () => {
    // Given
    const harness = await started();
    harness.fetch.bulk.setAuto(() => fetched([]));
    confirmAll(harness);
    harness.records.remove("round-history");
    await flush();

    // When
    harness.visibility.becomeVisible();
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.send.sent()).toEqual([["id-1"]]);
    expect(harness.fetch.bulk.log.at(-1)).toEqual(["round-history"]);
    expect(harness.records.round("round-history").kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set(["round-history"]));
  });

  it("R-A8 ほかで既に削除されたラウンドを削除し、削除が効かなかった応答と、見つからない取り直しの後も、削除済みに入る", async () => {
    // Given
    const harness = await started();
    const round = serverRound({ status: "completed" });
    await openServerRound(harness, round);
    await flush();
    harness.records.remove(round.id);
    await flush();
    const eventId = harness.send.sent().at(-1)?.at(-1) ?? "";

    // When
    harness.send.respond(resultsOf({ [eventId]: { applied: false } }));
    await flush();
    harness.fetch.single.respond(fetched(null));
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.records.round(round.id).kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set([round.id]));
  });

  it("R-A8 詳細で写しのあるラウンドを削除し、確定と一括の取得の後も、見つからないのまま削除済みに入る(履歴へ戻ったときの除外)", async () => {
    // Given
    const harness = await started();
    const round = serverRound({ status: "completed" });
    await openServerRound(harness, round);
    await flush();
    harness.fetch.bulk.setAuto(() => fetched([]));
    confirmAll(harness);
    harness.records.remove(round.id);
    await flush();

    // When
    harness.connectivity.goOnline();
    await flush();
    await harness.records.settled();

    // Then
    expect(harness.fetch.bulk.log.at(-1)).toEqual([round.id]);
    expect(harness.records.round(round.id).kind).toBe("gone");
    expect(harness.records.list()?.deleted).toEqual(new Set([round.id]));
  });

  it("端末の記録の読み込みの前に削除すると、投げる", () => {
    // Given
    const harness = createRecordsHarness();

    // When
    const removing = () => harness.records.remove("round-history");

    // Then
    expect(removing).toThrow();
  });
});

describe("R-B6 作成そのものが拒否される", () => {
  it("作成の変更は記録から外れて一覧から消え、その後の取得で見つからないになる", async () => {
    // Given
    const harness = await started();
    const { roundId } = harness.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    await flush();

    // When
    harness.send.respond(failureOf("PT403"));
    await flush();
    const afterReject = harness.records.round(roundId);
    const refreshing = harness.records.refresh(roundId);
    await flush();
    harness.fetch.single.respond(fetched(null));
    const result = await refreshing;

    // Then
    expect(afterReject).toEqual({ kind: "unready", missing: "round" });
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(result).toBe("not-found");
    expect(harness.records.round(roundId).kind).toBe("gone");
  });
});

describe("R-D1 チームのメンバーとして読めるラウンド", () => {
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

describe("R-D6 端末に無いラウンドの取得", () => {
  it("読み込みの前に呼んでも、読み込みを待ってから取得する", async () => {
    // Given
    const harness = createRecordsHarness();
    const refreshing = harness.records.refresh("round-server");
    await flush();
    const beforeStart = harness.fetch.single.log.length;

    // When
    harness.records.start(USER);
    await flush();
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
    await flush();

    // When
    harness.fetch.single.respond({ status: "error" });
    harness.fetch.single.respond({ status: "offline" });

    // Then
    await expect(failed).resolves.toBe("error");
    await expect(offline).resolves.toBe("offline");
    expect(harness.records.round("round-server").kind).toBe("unready");
  });
});

describe("R-C8 他の端末がラウンドを削除する", () => {
  it("一括の取得で返らなかった保持のラウンドは、見つからないになり、一覧と保存から消える", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.connectivity.goOnline();
    await flush();
    harness.fetch.bulk.respond(fetched([serverRound()]));
    await flush();

    // When
    harness.fetch.bulk.respond(fetched([]));
    await flush();

    // Then
    expect(harness.fetch.bulk.log).toEqual([[], ["round-server"]]);
    expect(harness.records.round("round-server").kind).toBe("gone");
    expect(harness.records.list()?.inProgress).toEqual([]);
    expect(await storedOf(harness, "round-server")).toBeUndefined();
  });
});

describe("R-E4 ほかの端末やほかの所有者の操作で、所有者から外れる", () => {
  it("一括の取得で返らなかった保持のラウンドは、削除していないので、端末の一覧の削除済みに入らない(チームの仲間として読める履歴に出る)", async () => {
    // Given
    const harness = await started();
    await openServerRound(harness, serverRound());
    harness.connectivity.goOnline();
    await flush();
    harness.fetch.bulk.respond(fetched([serverRound()]));
    await flush();

    // When
    harness.fetch.bulk.respond(fetched([]));
    await flush();

    // Then
    expect(harness.records.list()?.deleted).toEqual(new Set());
  });
});

describe("R-H8 退会で、記録を消す", () => {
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

  it("保存の登録表へ消去の関数として登録でき、別の利用者の消去ではメモリを変えない", async () => {
    // Given
    const harness = await started({ offline: true });
    const { roundId } = createRound(harness);
    await harness.storage.append("round-other", OTHER_USER, [
      roundUpdated({ eventId: "other-user", roundId: "round-other" }),
    ]);
    const deviceStorage = createStorage();
    deviceStorage.onEraseUser("aims-sync", harness.records.eraseUser);

    // When
    const results = await deviceStorage.eraseUser(OTHER_USER);

    // Then
    expect(results).toContainEqual(
      expect.objectContaining({ key: "aims-sync", erased: true }),
    );
    expect(deviceStorage.unregistered()).toEqual([]);
    expect(harness.records.round(roundId).kind).toBe("shown");
    expect(await harness.storage.load(OTHER_USER)).toEqual(new Map());
  });
});
