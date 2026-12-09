import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpLogEntry, OpLogStore } from "../application/op-log-store";
import { loadRoundGroup } from "../application/op-log-store-test-helpers";
import type { RoundBaseRecord } from "../domain/round-base";
import { roundBase } from "../domain/round-op-test-helpers";
import { createIndexedDbOpLogStore } from "./indexeddb-op-log-store";

type NewOpLogEntry = Parameters<OpLogStore["append"]>[0];

const ROUND = "r1";

// 値を名前の変更に載せた操作。
function entry(
  value: string,
  overrides: Partial<NewOpLogEntry> = {},
): NewOpLogEntry {
  const eventId = crypto.randomUUID();
  const roundId = overrides.roundId ?? ROUND;
  return {
    eventId,
    roundId,
    userId: "user-1",
    operation: {
      type: "round.updated",
      eventId,
      roundId,
      changes: { name: value },
    },
    ...overrides,
  };
}

// 操作に載せた値。
function nameOf({ operation }: Pick<OpLogEntry, "operation">) {
  return operation.type === "round.updated"
    ? operation.changes.name
    : undefined;
}

// 取得時点を名前で区別するベース。`keep`が偽なら完了のラウンドで、操作が残らなければ保持の規則に当たらない。
const base = (version: number, keep = true): RoundBaseRecord =>
  roundBase({
    name: `v${version}`,
    status: keep ? "in_progress" : "completed",
  });

function newStore(): OpLogStore {
  return createIndexedDbOpLogStore();
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe("op log store", () => {
  it("同じマスの記録・取り消し・記録が、追記した順に3件残る", async () => {
    // Given
    const store = newStore();

    // When
    await store.append(entry("record-1"));
    await store.append(entry("clear"));
    await store.append(entry("record-2"));
    const { entries } = await loadRoundGroup(store, ROUND, "user-1");

    // Then
    expect(entries.map((e) => nameOf(e))).toEqual([
      "record-1",
      "clear",
      "record-2",
    ]);
  });

  it("複数の列の追記が入り交じっても、列ごとにseqの昇順で読み出す", async () => {
    // Given
    const store = newStore();
    const other = "r2";

    // When
    await store.append(entry("a1"));
    await store.append(entry("b1", { roundId: other }));
    await store.append(entry("a2"));
    await store.append(entry("b2", { roundId: other }));
    await store.append(entry("a3"));
    const first = await loadRoundGroup(store, ROUND, "user-1");
    const all = await store.loadAll("user-1");

    // Then
    const seqs = first.entries.map((e) => e.seq);
    expect(first.entries.map((e) => nameOf(e))).toEqual(["a1", "a2", "a3"]);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(all.get(other)?.entries.map((e) => nameOf(e))).toEqual(["b1", "b2"]);
  });

  it("追記を並べて呼んでも、呼び出した順にseqが増える", async () => {
    // Given
    const store = newStore();

    // When
    const seqs = await Promise.all(
      ["a", "b", "c", "d"].map((v) => store.append(entry(v))),
    );
    const { entries } = await loadRoundGroup(store, ROUND, "user-1");

    // Then
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(entries.map((e) => e.seq)).toEqual(seqs);
    expect(entries.map((e) => nameOf(e))).toEqual(["a", "b", "c", "d"]);
  });

  it("時計を戻しても同時刻でも、seqは追記順になる", async () => {
    // Given
    const store = newStore();
    const times = [3000, 1000, 1000];
    const originalNow = Date.now;

    // When
    try {
      for (const [i, time] of times.entries()) {
        Date.now = () => time;
        await store.append(entry(`op-${i}`));
      }
    } finally {
      Date.now = originalNow;
    }
    const { entries } = await loadRoundGroup(store, ROUND, "user-1");

    // Then
    expect(entries.map((e) => nameOf(e))).toEqual(["op-0", "op-1", "op-2"]);
  });

  it("他のstreamと他ユーザーの操作は読まず、保存したまま残す", async () => {
    // Given
    const store = newStore();
    await store.append(entry("mine"));
    await store.append(entry("other-user", { userId: "user-2" }));
    await store.append(entry("other-stream", { roundId: "r2" }));

    // When
    const mine = await loadRoundGroup(store, ROUND, "user-1");
    const otherUser = await loadRoundGroup(store, ROUND, "user-2");

    // Then
    expect(mine.entries.map((e) => nameOf(e))).toEqual(["mine"]);
    expect(otherUser.entries.map((e) => nameOf(e))).toEqual(["other-user"]);
  });

  it("ackは確定の結果を付け(後のackで上書きする)、無い操作には何もせず、操作は列に残る", async () => {
    // Given
    const store = newStore();
    const first = entry("a");
    await store.append(first);

    // When
    await store.ack(first.eventId, ["name"]);
    await store.ack(first.eventId, null);
    await store.ack(crypto.randomUUID(), null);
    const [stored] = (await loadRoundGroup(store, ROUND, "user-1")).entries;

    // Then
    expect(stored.confirmedFields).toBeNull();
    expect(stored.operation).toEqual(first.operation);
  });

  it("retireは指定した操作だけを列から外す", async () => {
    // Given
    const store = newStore();
    const first = entry("a");
    const second = entry("b");
    await store.append(first);
    await store.append(second);

    // When
    await store.retire([first.eventId, crypto.randomUUID()]);
    const { entries } = await loadRoundGroup(store, ROUND, "user-1");

    // Then
    expect(entries.map((e) => nameOf(e))).toEqual(["b"]);
  });

  it("loadAllはユーザーで絞り、roundIdごとにseq順で返し、他のユーザーの行を残す", async () => {
    // Given
    const store = newStore();
    await store.append(entry("a1", { roundId: "a" }));
    await store.append(entry("b1", { roundId: "b" }));
    await store.append(entry("other", { userId: "user-2" }));
    await store.append(entry("a2", { roundId: "a" }));

    // When
    const all = await store.loadAll("user-1");
    const others = await store.loadAll("user-2");

    // Then
    expect([...all.keys()].sort()).toEqual(["a", "b"]);
    expect(all.get("a")?.entries.map((e) => nameOf(e))).toEqual(["a1", "a2"]);
    expect(all.get("b")?.entries.map((e) => nameOf(e))).toEqual(["b1"]);
    expect(
      [...others.values()].flatMap((g) => g.entries).map((e) => nameOf(e)),
    ).toEqual(["other"]);
  });

  describe("ベースと操作の組", () => {
    const group = (store: OpLogStore) => loadRoundGroup(store, ROUND, "user-1");
    const values = (entries: OpLogEntry[]) => entries.map(nameOf);

    it("commitは、取得のベースを保存し、控えの操作だけを消して、それ以外の操作は確定済みも未確定も残す", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      const confirmed = entry("confirmed");
      await store.append(covered);
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, null);

      // When
      await store.commit(ROUND, "user-1", base(2), [covered.eventId]);
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(base(2));
      expect(values(stored.entries)).toEqual(["confirmed", "unsent"]);
    });

    it("commitは、保存済みのベースを届いたベースに置き換える。控えが空なら操作は消さない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("unsent"));
      await store.commit(ROUND, "user-1", base(5), []);

      // When
      await store.commit(ROUND, "user-1", base(1), []);
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(base(1));
      expect(values(stored.entries)).toEqual(["unsent"]);
    });

    it("commitは、保持の規則に当たらなければ、ベースと控えの操作を消し、操作が残るあいだは組を消さない", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      await store.append(covered);
      await store.commit(ROUND, "user-1", base(1), []);
      const kept = entry("kept", { roundId: "r2" });
      await store.append(kept);

      // When
      await store.commit(ROUND, "user-1", base(3, false), [covered.eventId]);
      await store.commit("r2", "user-1", base(3, false), []);
      const stored = await group(store);
      const remaining = await loadRoundGroup(store, "r2", "user-1");

      // Then
      expect(stored).toEqual({ base: undefined, entries: [] });
      expect(remaining.base).toEqual(base(3, false));
      expect(values(remaining.entries)).toEqual(["kept"]);
    });

    it("見つからない(null)の反映は、ベースの行を消し、印を保存しない", async () => {
      // Given
      const store = newStore();
      await store.commit(ROUND, "user-1", base(5), []);

      // When
      await store.commit(ROUND, "user-1", null, []);
      const all = await store.loadAll("user-1");

      // Then
      expect(all.has(ROUND)).toBe(false);
    });

    it("見つからない(null)の反映は、控えの操作を外し、それ以外の操作は残す", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      const confirmed = entry("confirmed");
      await store.append(covered);
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, null);
      await store.commit(ROUND, "user-1", base(1), []);

      // When
      await store.commit(ROUND, "user-1", null, [covered.eventId]);
      const stored = await group(store);

      // Then
      expect(stored.base).toBeUndefined();
      expect(values(stored.entries)).toEqual(["confirmed", "unsent"]);
    });

    it("commitの途中で失敗したら、ベースも操作も変えない", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      await store.append(covered);
      await store.commit(ROUND, "user-1", base(0), []);
      const before = await group(store);
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        ...args
      ) {
        if (this.name === "bases") throw new Error("bases");
        return put.apply(this, args);
      });

      // When
      const error = await store
        .commit(ROUND, "user-1", base(5), [covered.eventId])
        .catch((e: unknown) => e);
      vi.restoreAllMocks();
      const after = await group(store);

      // Then
      expect((error as Error).message).toBe("bases");
      expect(after).toEqual(before);
    });

    it("ackは確定を記録するだけで、操作を消さない", async () => {
      // Given
      const store = newStore();
      const first = entry("first");
      const later = entry("later");
      await store.append(first);
      await store.append(later);
      await store.commit(ROUND, "user-1", base(3), []);

      // When
      await store.ack(first.eventId, null);
      await store.ack(later.eventId, null);
      const { entries } = await group(store);

      // Then
      expect(entries.map((e) => [nameOf(e), e.confirmedFields])).toEqual([
        ["first", null],
        ["later", null],
      ]);
    });

    it("appendは、保存にベースの行が無い列へ、操作と同時にベースを保存する", async () => {
      // Given
      const store = newStore();

      // When
      await store.append(entry("a"), base(1));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(base(1));
      expect(values(stored.entries)).toEqual(["a"]);
    });

    it("appendは、保存にベースの行がある列では、渡されたベースで上書きせず、操作だけを保存する", async () => {
      // Given
      const store = newStore();
      await store.commit(ROUND, "user-1", base(5), []);

      // When
      await store.append(entry("b"), base(1));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(base(5));
      expect(values(stored.entries)).toEqual(["b"]);
    });

    it("appendは、サーバーに無い(null)ベースを受けると、操作だけを保存し、ベースの行を書かない", async () => {
      // Given
      const store = newStore();

      // When
      await store.append(entry("a"), null);
      const stored = await group(store);

      // Then
      expect(stored.base).toBeUndefined();
      expect(values(stored.entries)).toEqual(["a"]);
    });

    it("loadAllは、ベースだけを持つ列と、他のユーザーのベースを分けて返す", async () => {
      // Given
      const store = newStore();
      await store.commit("a", "user-1", base(1), []);
      await store.commit("b", "user-2", base(1), []);
      await store.append(entry("x", { roundId: "c" }));

      // When
      const all = await store.loadAll("user-1");

      // Then
      expect([...all.keys()].sort()).toEqual(["a", "c"]);
      expect(all.get("a")?.base).toEqual(base(1));
    });
  });

  describe("erase", () => {
    it("指定した利用者の操作とベースを全ての列から消し、他の利用者と利用者なしの行は残す", async () => {
      // Given
      const store = newStore();
      await store.append(entry("mine-1"));
      await store.append(entry("mine-2", { roundId: "r2" }));
      await store.append(entry("other-user", { userId: "user-2" }));
      await store.append(entry("signed-out", { userId: null }));
      await store.commit("r3", "user-1", base(1), []);
      await store.commit("r3", "user-2", base(1), []);

      // When
      await store.erase("user-1");

      // Then
      const mine = await store.loadAll("user-1");
      const other = await store.loadAll("user-2");
      const anonymous = await store.loadAll(null);
      expect(mine.size).toBe(0);
      expect(other.get(ROUND)?.entries.map((e) => nameOf(e))).toEqual([
        "other-user",
      ]);
      expect(other.get("r3")?.base).toBeDefined();
      expect(anonymous.get(ROUND)?.entries.map((e) => nameOf(e))).toEqual([
        "signed-out",
      ]);
    });

    it("消す行が無くても失敗しない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("other-user", { userId: "user-2" }));

      // When
      const erasing = store.erase("user-1");

      // Then
      await expect(erasing).resolves.toBeUndefined();
      expect((await store.loadAll("user-2")).size).toBe(1);
    });

    it("消去の後に同じ利用者のIDで追記された行(別のタブの追記)は、別の利用者から読めない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("before"));
      await store.erase("user-1");

      // When
      await store.append(entry("late-from-other-tab"));

      // Then
      expect((await store.loadAll("user-2")).size).toBe(0);
      expect((await store.loadAll(null)).size).toBe(0);
    });

    it("ベースの消去が失敗したとき、トランザクションを取り消し、操作もベースも一部だけが消えた状態にならない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("mine"));
      await store.commit("r3", "user-1", base(1), []);
      const before = await store.loadAll("user-1");
      const remove = IDBObjectStore.prototype.delete;
      vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
        this: IDBObjectStore,
        query,
      ) {
        if (this.name === "bases") throw new Error("bases");
        return remove.call(this, query);
      });

      // When
      const error = await store.erase("user-1").catch((e: unknown) => e);
      vi.restoreAllMocks();

      // Then
      expect((error as Error).message).toBe("bases");
      expect(await store.loadAll("user-1")).toEqual(before);
    });
  });

  describe("保存形式の更新", () => {
    // 前のversion(9)のDBに、列のIDに`round:`の目印を付けたopsとbasesの内容と、別の名前のstoreが残っている状態を作る。
    async function createPreviousVersion() {
      const previous = await openDB("aims-sync", 9, {
        upgrade(database) {
          const ops = database.createObjectStore("ops", {
            keyPath: "seq",
            autoIncrement: true,
          });
          ops.createIndex("by-event-id", "eventId", { unique: true });
          ops.createIndex("by-stream", "streamId");
          database.createObjectStore("bases", {
            keyPath: ["userId", "streamId"],
          });
          database.createObjectStore("other", { keyPath: "eventId" });
        },
      });
      const { roundId, ...previousEntry } = entry("previous");
      await previous.add("ops", {
        ...previousEntry,
        streamId: `round:${roundId}`,
      });
      await previous.put("bases", {
        userId: "user-1",
        streamId: `round:${ROUND}`,
        base: base(1),
      });
      await previous.put("other", { eventId: "previous" });
      previous.close();
    }

    it("前のversionで作られたDBは、内容を読まずに作り直し、前の内容を返さない", async () => {
      // Given
      await createPreviousVersion();

      // When
      const store = newStore();
      const result = await loadRoundGroup(store, ROUND, "user-1");

      // Then
      expect(result).toEqual({ base: undefined, entries: [] });
    });

    it("作り直したDBは、basesとopsのstoreだけを持ち、保存できる", async () => {
      // Given
      await createPreviousVersion();

      // When
      const store = newStore();
      await store.append(entry("a"));
      await store.commit(ROUND, "user-1", base(1), []);
      const reloaded = await loadRoundGroup(store, ROUND, "user-1");
      const database = await openDB("aims-sync");
      const names = Array.from(database.objectStoreNames).sort();
      database.close();

      // Then
      expect(reloaded.entries.map((e) => nameOf(e))).toEqual(["a"]);
      expect(reloaded.base).toEqual(base(1));
      expect(names).toEqual(["bases", "ops"]);
    });

    // 更新を知らされても閉じない、version 3の接続を開いておく。
    function openStaleConnection() {
      return openDB("aims-sync", 3, {
        upgrade(database) {
          const ops = database.createObjectStore("ops", {
            keyPath: "seq",
            autoIncrement: true,
          });
          ops.createIndex("by-event-id", "eventId", { unique: true });
          ops.createIndex("by-stream", "streamId");
        },
      });
    }

    const wait = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));

    it("古い接続が閉じない間は拒否もされず終わらず、古い接続を閉じると終わり、更新後の保存を読み書きできる", async () => {
      // Given
      const previous = await openStaleConnection();
      const store = newStore();
      let settled = false;
      const appending = store.append(entry("a")).finally(() => {
        settled = true;
      });

      // When
      await wait(50);
      const settledWhileBlocked = settled;
      previous.close();
      const seq = await appending;
      const reloaded = await loadRoundGroup(store, ROUND, "user-1");

      // Then
      expect(settledWhileBlocked).toBe(false);
      expect(seq).toBeGreaterThan(0);
      expect(reloaded.entries.map((e) => nameOf(e))).toEqual(["a"]);
    });

    it("新しい版の接続が保存形式を上げようとすると、接続を閉じて知らせ、新しい版の更新が終わる", async () => {
      // Given
      const store = createIndexedDbOpLogStore();
      const closed = vi.fn();
      store.onVersionChange(closed);
      await store.append(entry("a"));

      // When
      // 今の版より十分大きい版で開く。
      const next = await openDB("aims-sync", 1000);
      const version = next.version;
      next.close();

      // Then
      expect(closed).toHaveBeenCalledOnce();
      expect(version).toBe(1000);
      await expect(store.loadAll("user-1")).rejects.toThrow();
    });
  });
});
