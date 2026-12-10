import { describe, expect, it, vi } from "vitest";
import { roundBase, roundUpdated } from "../domain/round-op-test-helpers";
import { operationsOf } from "../domain/round-record";
import type { SyncOperation } from "../domain/sync-events";
import { createTestRoundHub } from "./round-record-test-helpers";

const ROUND_ID = "round-1";

type RecordChange = { roundId: string };

// 記録の規則(保存の完了、利用者の照合)が検証対象で、操作の中身は問わないため、名前だけの更新を使う。
function op(id: string): SyncOperation {
  return roundUpdated({ eventId: id, changes: { name: id } });
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await flush();
  return done;
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

// 起動して読み込みの完了まで進めた記録。
async function startedHub(
  userId: string | null = "user-1",
  shared: Parameters<typeof createTestRoundHub>[0] = {},
) {
  const tab = createTestRoundHub(shared);
  const changes: RecordChange[] = [];
  tab.hub.subscribe((change) => changes.push(change));
  tab.hub.start(userId);
  await tab.hub.ready();
  return { ...tab, changes };
}

function applied(fields: string[] | null = null) {
  return {
    applied: true,
    appliedFields: fields,
    hasRejectedFields: false,
  };
}

describe("ready", () => {
  it("起動後の読み込みが終わるまで解決せず、終わると解決する", async () => {
    // Given
    const { hub, store } = createTestRoundHub();
    const loading = deferred<Awaited<ReturnType<typeof store.loadAll>>>();
    vi.spyOn(store, "loadAll").mockReturnValueOnce(loading.promise);
    hub.start("user-1");

    // When
    const ready = hub.ready();
    const beforeLoad = await settled(ready);
    loading.resolve(new Map());
    const afterLoad = await settled(ready);

    // Then
    expect(beforeLoad).toBe(false);
    expect(afterLoad).toBe(true);
  });

  it("読み込みの後に呼ぶとすぐ解決し、startの前は解決しない", async () => {
    // Given
    const { hub } = createTestRoundHub();
    const beforeStart = await settled(hub.ready());
    hub.start("user-1");
    await hub.ready();

    // When
    const afterLoad = await settled(hub.ready());

    // Then
    expect(beforeStart).toBe(false);
    expect(afterLoad).toBe(true);
  });
});

describe("start", () => {
  it("起動時に、現在の利用者の保存済みの全ての列を読んで記録にする", async () => {
    // Given
    const { hub, store } = createTestRoundHub();
    const mine = op("mine");
    await store.append({
      eventId: "mine",
      roundId: ROUND_ID,
      userId: "user-1",
      operation: mine,
    });
    await store.append({
      eventId: "other",
      roundId: "round-2",
      userId: "user-2",
      operation: op("other"),
    });

    // When
    hub.start("user-1");
    await hub.ready();

    // Then
    expect(hub.roundIds()).toEqual([ROUND_ID]);
    expect(hub.record(ROUND_ID).items.map((item) => item.eventId)).toEqual([
      "mine",
    ]);
  });
});

describe("isRecordUser", () => {
  it("記録の利用者と同じなら真、違う利用者は偽を返す", async () => {
    // Given
    const { hub } = await startedHub("user-1");

    // When
    const matches = ["user-1", "user-2"].map(hub.isRecordUser);

    // Then
    expect(matches).toEqual([true, false]);
  });
});

describe("append", () => {
  it("追記は直ちに画面用の列へ入って知らせ、戻り値は保存の完了後に解決する", async () => {
    // Given
    const { hub, store, changes } = await startedHub();
    const saving = deferred<number>();
    vi.spyOn(store, "append").mockReturnValueOnce(saving.promise);

    // When
    const appended = hub.append(ROUND_ID, op("a"));
    const beforeSave = {
      shown: operationsOf(hub.record(ROUND_ID)).length,
      notified: changes.length,
      settled: await settled(appended),
    };
    saving.resolve(3);
    await appended;

    // Then
    expect(beforeSave).toEqual({
      shown: 1,
      notified: 1,
      settled: false,
    });
    expect(operationsOf(hub.record(ROUND_ID))).toHaveLength(1);
    expect(changes).toHaveLength(1);
  });

  it("利用者と、このタブのベースを、保存の依頼に渡す", async () => {
    // Given
    const { hub, store } = await startedHub("user-1");
    const append = vi.spyOn(store, "append");
    await hub.commit(ROUND_ID, roundBase(), "user-1", []);

    // When
    await hub.append(ROUND_ID, op("a"));

    // Then
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "a",
        roundId: ROUND_ID,
        userId: "user-1",
      }),
      roundBase(),
    );
  });
});

describe("whenPersisted", () => {
  it("呼んだ時点で保存の途中の操作が全て終わるまで解決しない", async () => {
    // Given
    const { hub, store } = await startedHub();
    const first = deferred<number>();
    const second = deferred<number>();
    vi.spyOn(store, "append")
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    void hub.append(ROUND_ID, op("a"));
    void hub.append(ROUND_ID, op("b"));

    // When
    const persisted = hub.whenPersisted();
    first.resolve(1);
    const afterFirst = await settled(persisted);
    second.resolve(2);
    const afterSecond = await settled(persisted);

    // Then
    expect(afterFirst).toBe(false);
    expect(afterSecond).toBe(true);
  });

  it("保存の途中の操作が無ければ、すぐ解決する", async () => {
    // Given
    const { hub } = await startedHub();

    // When
    const persisted = hub.whenPersisted();

    // Then
    await expect(persisted).resolves.toBeUndefined();
  });
});

describe("applySendResults と discard", () => {
  it("確定した結果を記録と保存先に書き、操作は列に残し、効かなかったものが無いことを返す", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.append(ROUND_ID, op("a"));

    // When
    const diverged = hub.applySendResults(ROUND_ID, ["a"], [applied(["name"])]);

    // Then
    expect(diverged).toBe(false);
    expect(hub.record(ROUND_ID).items[0]).toMatchObject({
      confirmedFields: ["name"],
    });
    await vi.waitFor(async () => {
      const stored = (await hub.readStored()).get(ROUND_ID);
      expect(stored?.entries[0]).toMatchObject({
        eventId: "a",
        confirmedFields: ["name"],
      });
    });
  });

  it("効かなかった操作は記録から外して保存先からも退かせ、効かなかったものがあることを返す", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.append(ROUND_ID, op("a"));

    // When
    const diverged = hub.applySendResults(ROUND_ID, ["a"], [ineffective]);

    // Then
    expect(hub.record(ROUND_ID).items).toEqual([]);
    expect(diverged).toBe(true);
    await vi.waitFor(async () => {
      expect((await hub.readStored()).has(ROUND_ID)).toBe(false);
    });
  });

  it("認可・契約で拒否された操作は、記録から外して保存先からも退かせる", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.append(ROUND_ID, op("a"));

    // When
    await hub.discard(ROUND_ID, ["a"]);

    // Then
    expect(hub.record(ROUND_ID).items).toEqual([]);
    expect((await hub.readStored()).has(ROUND_ID)).toBe(false);
  });
});

describe("commit", () => {
  const named = (name: string) => roundBase({ name });

  it("取得したベースを、保存とメモリの両方に置き換え、控えの操作だけを外し、控えに無い確定済みの操作と未確定の操作は残す", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.append(ROUND_ID, op("covered"));
    await hub.append(ROUND_ID, op("confirmed"));
    await hub.append(ROUND_ID, op("unsent"));
    hub.applySendResults(
      ROUND_ID,
      ["covered", "confirmed"],
      [applied(), applied()],
    );
    await flush();

    // When
    await hub.commit(ROUND_ID, named("サーバー"), "user-1", ["covered"]);
    const stored = (await hub.readStored()).get(ROUND_ID);

    // Then
    expect(hub.record(ROUND_ID).base).toEqual(named("サーバー"));
    expect(hub.record(ROUND_ID).items.map((item) => item.eventId)).toEqual([
      "confirmed",
      "unsent",
    ]);
    expect(stored?.base).toEqual(named("サーバー"));
    expect(stored?.entries.map((entry) => entry.eventId)).toEqual([
      "confirmed",
      "unsent",
    ]);
  });

  it.each([
    ["別の利用者", "user-2", "user-1"],
    ["記録の利用者がnull(unowned)", "user-1", null],
  ])(
    "%sの取得は、端末へ保存せず、このタブのベースも変えない",
    async (_name, fetchedUser, recordUser) => {
      // Given
      const { hub, store } = await startedHub(recordUser);
      const commit = vi.spyOn(store, "commit");

      // When
      await hub.commit(ROUND_ID, roundBase(), fetchedUser, []);

      // Then
      expect(commit).not.toHaveBeenCalled();
      expect(hub.record(ROUND_ID).base).toBeUndefined();
      expect((await hub.readStored()).size).toBe(0);
    },
  );

  it("削除の印(null)は、保存のベースを消し、メモリを削除の印にし、控えの操作を外して、控えに無い操作は残す", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.commit(ROUND_ID, named("サーバー"), "user-1", []);
    await hub.append(ROUND_ID, op("covered"));
    await hub.append(ROUND_ID, op("unsent"));
    hub.applySendResults(ROUND_ID, ["covered"], [applied()]);
    await flush();

    // When
    await hub.commit(ROUND_ID, null, "user-1", ["covered"]);
    const stored = (await hub.readStored()).get(ROUND_ID);

    // Then
    expect(hub.record(ROUND_ID).base).toBeNull();
    expect(hub.record(ROUND_ID).items.map((item) => item.eventId)).toEqual([
      "unsent",
    ]);
    expect(stored?.base).toBeUndefined();
    expect(stored?.entries.map((entry) => entry.eventId)).toEqual(["unsent"]);
  });

  it("削除の印の保存中に届いた取得は、届いた順にベースを置き換え、追記は操作だけが残る", async () => {
    // Given
    const { hub, store } = await startedHub();
    await hub.commit(ROUND_ID, named("最初"), "user-1", []);
    const release = deferred<void>();
    const storeCommit = store.commit.bind(store);
    vi.spyOn(store, "commit").mockImplementationOnce(async (...args) => {
      await release.promise;
      return storeCommit(...args);
    });

    // When
    const deleting = hub.commit(ROUND_ID, null, "user-1", []);
    const late = hub.commit(ROUND_ID, named("後から"), "user-1", []);
    const appending = hub.append(ROUND_ID, op("late"));
    release.resolve();
    await Promise.all([deleting, late, appending]);
    const stored = (await hub.readStored()).get(ROUND_ID);

    // Then
    expect(hub.record(ROUND_ID).base).toEqual(named("後から"));
    expect(stored?.base).toEqual(named("後から"));
    expect(stored?.entries.map((entry) => entry.eventId)).toEqual(["late"]);
  });

  it("別の列の保存は、ある列の保存を待たない。前の保存が失敗しても次を止めない", async () => {
    // Given
    const { hub, store } = await startedHub();
    const release = deferred<void>();
    const storeCommit = store.commit.bind(store);
    vi.spyOn(store, "commit").mockImplementationOnce(async () => {
      await release.promise;
      throw new Error("idb");
    });

    // When
    const failing = hub.commit(ROUND_ID, named("1回目"), "user-1", []);
    const failed = failing.catch((error: Error) => error.message);
    const next = hub.commit(ROUND_ID, named("2回目"), "user-1", []);
    const other = "round-2";
    await hub.commit(other, named("別の列"), "user-1", []);
    const otherDone = hub.record(other).base;
    release.resolve();
    vi.spyOn(store, "commit").mockImplementation(storeCommit);

    // Then
    expect(otherDone).toEqual(named("別の列"));
    expect(await failed).toBe("idb");
    await next;
    expect(hub.record(ROUND_ID).base).toEqual(named("2回目"));
  });

  it("読み込みの完了を待ってから反映する", async () => {
    // Given
    const { hub, store } = createTestRoundHub();
    const loading = deferred<Awaited<ReturnType<typeof store.loadAll>>>();
    vi.spyOn(store, "loadAll").mockReturnValueOnce(loading.promise);
    hub.start("user-1");

    // When
    const committing = hub.commit(ROUND_ID, named("取得"), "user-1", []);
    const beforeLoad = await settled(committing);
    loading.resolve(new Map());
    await committing;

    // Then
    expect(beforeLoad).toBe(false);
    expect(hub.record(ROUND_ID).base).toEqual(named("取得"));
  });
});

describe("読むだけのベースの端末の保存", () => {
  // 自分が所有者でない(読むだけの)ベース。
  function readOnlyBase() {
    const base = roundBase();
    return {
      ...base,
      tables: {
        ...base.tables,
        owners: [{ user_id: "user-other", shooter_number: 1, name: "佐藤" }],
        round: { ...base.tables.round, readOnly: true },
      },
    };
  }

  // 所有者のときに追記して未送信の操作がある組を作る。
  async function ownedWithUnsent() {
    const { hub } = createTestRoundHub();
    hub.start("user-1");
    await hub.ready();
    await hub.commit(ROUND_ID, roundBase(), "user-1", []);
    await hub.append(ROUND_ID, op("a"));
    return hub;
  }

  it("未送信の操作がある組は、読むだけのベースを反映しても、ベースと操作が端末の保存に残る", async () => {
    // Given
    const hub = await ownedWithUnsent();

    // When
    await hub.commit(ROUND_ID, readOnlyBase(), "user-1", []);

    // Then
    const group = (await hub.readStored()).get(ROUND_ID);
    expect(group?.base).toMatchObject({
      tables: { round: { readOnly: true } },
    });
    expect(group?.entries.map((entry) => entry.eventId)).toEqual(["a"]);
  });

  it("サーバーの拒否で操作を破棄した後は、次の新しいベースの反映で組が端末の保存に残らない", async () => {
    // Given
    const hub = await ownedWithUnsent();
    await hub.commit(ROUND_ID, readOnlyBase(), "user-1", []);
    await hub.discard(ROUND_ID, ["a"]);

    // When
    await hub.commit(ROUND_ID, readOnlyBase(), "user-1", []);

    // Then
    expect((await hub.readStored()).has(ROUND_ID)).toBe(false);
  });
});

describe("読み出し", () => {
  it("readStoredは、端末に保存されている現在の利用者の組を返す。メモリにだけある操作は含まない", async () => {
    // Given
    const { hub, store } = createTestRoundHub();
    await store.append({
      eventId: "a",
      roundId: ROUND_ID,
      userId: "user-1",
      operation: op("a"),
    });
    hub.start("user-1");
    await hub.ready();
    // 保存の完了前の操作は、メモリの記録にあって保存先に無い。
    const saving = deferred<number>();
    vi.spyOn(store, "append").mockReturnValueOnce(saving.promise);
    const appending = hub.append("round-2", op("unsaved"));

    // When
    const stored = await hub.readStored();
    saving.resolve(2);
    await appending;

    // Then
    expect([...stored.keys()]).toEqual([ROUND_ID]);
  });
});

const ineffective = {
  applied: false,
  appliedFields: null,
  hasRejectedFields: false,
};

describe("readList", () => {
  it("確定した操作には確定した項目を付け、控えの操作は外し、ベースを載せる", async () => {
    // Given
    const { hub } = await startedHub();
    await hub.append(ROUND_ID, op("reflected"));
    await hub.append(ROUND_ID, op("confirmed"));
    await hub.append(ROUND_ID, op("pending"));
    hub.applySendResults(
      ROUND_ID,
      ["reflected", "confirmed"],
      [applied(), applied(["name"])],
    );

    // When
    await hub.commit(ROUND_ID, roundBase({ name: "サーバー" }), "user-1", [
      "reflected",
    ]);
    const list = await hub.readList();

    // Then
    expect(list.get(ROUND_ID)?.base).toEqual(roundBase({ name: "サーバー" }));
    expect(list.get(ROUND_ID)?.operations).toEqual([
      { operation: op("confirmed"), confirmedFields: ["name"] },
      { operation: op("pending"), confirmedFields: undefined },
    ]);
  });
});
