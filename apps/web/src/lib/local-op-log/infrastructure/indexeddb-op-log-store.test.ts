import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpLogStore, StreamRules } from "../contract/op-log-store";
import { loadStreamGroup } from "../op-log-store-test-helpers";
import { createIndexedDbOpLogStore } from "./indexeddb-op-log-store";

type Op = { eventId: string; value: string };

// 公開の契約(append)の引数から、操作の型を得る。
type NewOpLogEntry<O extends { eventId: string }> = Parameters<
  OpLogStore<O, unknown>["append"]
>[0];

// ベースは取得時点のrevisionと、保持の対象かだけを持つ。
type Base = { revision: number; keep: boolean };

// ベースが保持の対象か、操作が残るあいだは保持する。
const rules: StreamRules<Op, Base> = {
  keeps: (base, entries) => base.keep || entries.length > 0,
};

const STREAM = "round:r1";

function entry(
  value: string,
  overrides: Partial<NewOpLogEntry<Op>> = {},
): NewOpLogEntry<Op> {
  const eventId = crypto.randomUUID();
  return {
    eventId,
    streamId: STREAM,
    userId: "user-1",
    operation: { eventId, value },
    ...overrides,
  };
}

function newStore(): OpLogStore<Op, Base> {
  return createIndexedDbOpLogStore<Op, Base>(rules);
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
    const { entries } = await loadStreamGroup(store, STREAM, "user-1");

    // Then
    expect(entries.map((e) => e.operation.value)).toEqual([
      "record-1",
      "clear",
      "record-2",
    ]);
  });

  it("複数の列の追記が入り交じっても、列ごとにseqの昇順で読み出す", async () => {
    // Given
    const store = newStore();
    const other = "round:r2";

    // When
    await store.append(entry("a1"));
    await store.append(entry("b1", { streamId: other }));
    await store.append(entry("a2"));
    await store.append(entry("b2", { streamId: other }));
    await store.append(entry("a3"));
    const first = await loadStreamGroup(store, STREAM, "user-1");
    const all = await store.loadAll("user-1");

    // Then
    const seqs = first.entries.map((e) => e.seq);
    expect(first.entries.map((e) => e.operation.value)).toEqual([
      "a1",
      "a2",
      "a3",
    ]);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(all.get(other)?.entries.map((e) => e.operation.value)).toEqual([
      "b1",
      "b2",
    ]);
  });

  it("追記を並べて呼んでも、呼び出した順にseqが増える", async () => {
    // Given
    const store = newStore();

    // When
    const seqs = await Promise.all(
      ["a", "b", "c", "d"].map((v) => store.append(entry(v))),
    );
    const { entries } = await loadStreamGroup(store, STREAM, "user-1");

    // Then
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(entries.map((e) => e.seq)).toEqual(seqs);
    expect(entries.map((e) => e.operation.value)).toEqual(["a", "b", "c", "d"]);
  });

  it("追記が失敗しても、後続の追記は続けて保存する", async () => {
    // Given
    // 同じeventIdの2回目の追記は、一意制約で失敗する。
    const store = newStore();
    const first = entry("first");
    await store.append(first);

    // When
    const duplicate = store.append({ ...entry("dup"), eventId: first.eventId });
    const next = store.append(entry("next"));
    await Promise.allSettled([duplicate, next]);
    const { entries } = await loadStreamGroup(store, STREAM, "user-1");

    // Then
    await expect(duplicate).rejects.toThrow();
    await expect(next).resolves.toBeGreaterThan(0);
    expect(entries.map((e) => e.operation.value)).toEqual(["first", "next"]);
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
    const { entries } = await loadStreamGroup(store, STREAM, "user-1");

    // Then
    expect(entries.map((e) => e.operation.value)).toEqual([
      "op-0",
      "op-1",
      "op-2",
    ]);
  });

  it("他のstreamと他ユーザーの操作は読まず、保存したまま残す", async () => {
    // Given
    const store = newStore();
    await store.append(entry("mine"));
    await store.append(entry("other-user", { userId: "user-2" }));
    await store.append(entry("other-stream", { streamId: "round:r2" }));

    // When
    const mine = await loadStreamGroup(store, STREAM, "user-1");
    const otherUser = await loadStreamGroup(store, STREAM, "user-2");

    // Then
    expect(mine.entries.map((e) => e.operation.value)).toEqual(["mine"]);
    expect(otherUser.entries.map((e) => e.operation.value)).toEqual([
      "other-user",
    ]);
  });

  it("ackは確定の結果を1度だけ付け、操作は列に残る", async () => {
    // Given
    const store = newStore();
    const first = entry("a");
    await store.append(first);

    // When
    await store.ack(first.eventId, 4, ["name"]);
    await store.ack(first.eventId, 9, null);
    await store.ack(crypto.randomUUID(), 1, null);
    const [stored] = (await loadStreamGroup(store, STREAM, "user-1")).entries;

    // Then
    expect(stored.ackedRevision).toBe(4);
    expect(stored.ackedFields).toEqual(["name"]);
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
    const { entries } = await loadStreamGroup(store, STREAM, "user-1");

    // Then
    expect(entries.map((e) => e.operation.value)).toEqual(["b"]);
  });

  it("loadAllはユーザーで絞り、streamIdごとにseq順で返し、他のユーザーの行を残す", async () => {
    // Given
    const store = newStore();
    await store.append(entry("a1", { streamId: "round:a" }));
    await store.append(entry("b1", { streamId: "round:b" }));
    await store.append(entry("other", { userId: "user-2" }));
    await store.append(entry("a2", { streamId: "round:a" }));

    // When
    const all = await store.loadAll("user-1");
    const others = await store.loadAll("user-2");

    // Then
    expect([...all.keys()].sort()).toEqual(["round:a", "round:b"]);
    expect(all.get("round:a")?.entries.map((e) => e.operation.value)).toEqual([
      "a1",
      "a2",
    ]);
    expect(all.get("round:b")?.entries.map((e) => e.operation.value)).toEqual([
      "b1",
    ]);
    expect(
      [...others.values()]
        .flatMap((g) => g.entries)
        .map((e) => e.operation.value),
    ).toEqual(["other"]);
  });

  describe("ベースと操作の組", () => {
    const base = (revision: number, keep = true): Base => ({
      revision,
      keep,
    });
    const group = (store: OpLogStore<Op, Base>) =>
      loadStreamGroup(store, STREAM, "user-1");
    const values = (entries: { operation: Op }[]) =>
      entries.map((e) => e.operation.value);

    it("commitは、取得のベースを保存し、控えの操作だけを消して、それ以外の操作は確定済みも未確定も残す", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      const confirmed = entry("confirmed");
      await store.append(covered);
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, 2, null);

      // When
      await store.commit(STREAM, "user-1", base(2), [covered.eventId]);
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(base(2));
      expect(values(stored.entries)).toEqual(["confirmed", "unsent"]);
    });

    it("commitは、保存済みよりrevisionが小さいベースでも、届いたベースに置き換える。控えが空なら操作は消さない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("unsent"));
      await store.commit(STREAM, "user-1", base(5), []);

      // When
      await store.commit(STREAM, "user-1", base(1), []);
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
      await store.commit(STREAM, "user-1", base(1), []);
      const kept = entry("kept", { streamId: "round:r2" });
      await store.append(kept);

      // When
      await store.commit(STREAM, "user-1", base(3, false), [covered.eventId]);
      await store.commit("round:r2", "user-1", base(3, false), []);
      const stored = await group(store);
      const remaining = await loadStreamGroup(store, "round:r2", "user-1");

      // Then
      expect(stored).toEqual({ base: undefined, entries: [] });
      expect(remaining.base).toEqual(base(3, false));
      expect(values(remaining.entries)).toEqual(["kept"]);
    });

    it("見つからない(null)の反映は、ベースの行を消し、印を保存しない", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", base(5), []);

      // When
      await store.commit(STREAM, "user-1", null, []);
      const all = await store.loadAll("user-1");

      // Then
      expect(all.has(STREAM)).toBe(false);
    });

    it("見つからない(null)の反映は、控えの操作を外し、それ以外の操作は残す", async () => {
      // Given
      const store = newStore();
      const covered = entry("covered");
      const confirmed = entry("confirmed");
      await store.append(covered);
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, 99, null);
      await store.commit(STREAM, "user-1", base(1), []);

      // When
      await store.commit(STREAM, "user-1", null, [covered.eventId]);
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
      await store.commit(STREAM, "user-1", base(0), []);
      const before = await group(store);
      const failing = createIndexedDbOpLogStore<Op, Base>({
        keeps: () => {
          throw new Error("keeps");
        },
      });

      // When
      const error = await failing
        .commit(STREAM, "user-1", base(5), [covered.eventId])
        .catch((e: unknown) => e);
      const after = await group(store);

      // Then
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("keeps");
      expect(after).toEqual(before);
    });

    it("ackは確定を記録するだけで、操作を消さない", async () => {
      // Given
      const store = newStore();
      const first = entry("first");
      const later = entry("later");
      await store.append(first);
      await store.append(later);
      await store.commit(STREAM, "user-1", base(3), []);

      // When
      await store.ack(first.eventId, 3, null);
      await store.ack(later.eventId, 4, null);
      const { entries } = await group(store);

      // Then
      expect(entries.map((e) => [e.operation.value, e.ackedRevision])).toEqual([
        ["first", 3],
        ["later", 4],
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
      await store.commit(STREAM, "user-1", base(5), []);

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
      await store.commit("round:a", "user-1", base(1), []);
      await store.commit("round:b", "user-2", base(1), []);
      await store.append(entry("x", { streamId: "round:c" }));

      // When
      const all = await store.loadAll("user-1");

      // Then
      expect([...all.keys()].sort()).toEqual(["round:a", "round:c"]);
      expect(all.get("round:a")?.base).toEqual(base(1));
    });

    it("loadAllは、開始時刻と世代を持つ以前の版のベースの行を、ベースの欄のとおりに読み、書き換えない", async () => {
      // Given
      await newStore().loadAll("user-1");
      const database = await openDB("aims-sync");
      const legacy = {
        userId: "user-1",
        streamId: STREAM,
        startedAt: 10,
        generation: "11111111-1111-4111-8111-111111111111",
        base: base(1),
      };
      await database.put("bases", legacy);
      await database.add("ops", { ...entry("confirmed"), ackedRevision: 2 });
      await database.add("ops", entry("unsent"));

      // When
      const stored = await group(newStore());
      const row = await database.get("bases", ["user-1", STREAM]);
      database.close();

      // Then
      expect(stored.base).toEqual(base(1));
      expect(values(stored.entries)).toEqual(["confirmed", "unsent"]);
      expect(row).toEqual(legacy);
    });

    it("loadAllは、ベースの欄が無い以前の版の世代の行を列として返さず、ほかの列は読め、行は消えない", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", base(1), []);
      const database = await openDB("aims-sync");
      const generationRow = {
        userId: "user-1",
        streamId: "sync-generation",
        generation: "11111111-1111-4111-8111-111111111111",
      };
      await database.put("bases", generationRow);

      // When
      const all = await store.loadAll("user-1");
      const row = await database.get("bases", ["user-1", "sync-generation"]);
      database.close();

      // Then
      expect([...all.keys()]).toEqual([STREAM]);
      expect(row).toEqual(generationRow);
    });
  });

  describe("erase", () => {
    const base = (revision: number): Base => ({ revision, keep: true });

    it("指定した利用者の操作とベースを全ての列から消し、他の利用者と利用者なしの行は残す", async () => {
      // Given
      const store = newStore();
      await store.append(entry("mine-1"));
      await store.append(entry("mine-2", { streamId: "round:r2" }));
      await store.append(entry("other-user", { userId: "user-2" }));
      await store.append(entry("signed-out", { userId: null }));
      await store.commit("round:r3", "user-1", base(1), []);
      await store.commit("round:r3", "user-2", base(1), []);

      // When
      await store.erase("user-1");

      // Then
      const mine = await store.loadAll("user-1");
      const other = await store.loadAll("user-2");
      const anonymous = await store.loadAll(null);
      expect(mine.size).toBe(0);
      expect(other.get(STREAM)?.entries.map((e) => e.operation.value)).toEqual([
        "other-user",
      ]);
      expect(other.get("round:r3")?.base).toBeDefined();
      expect(
        anonymous.get(STREAM)?.entries.map((e) => e.operation.value),
      ).toEqual(["signed-out"]);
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
      await store.commit("round:r3", "user-1", base(1), []);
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
    // 前のversion(6)のDBに、opsとbasesの内容と、別の名前のstoreが残っている状態を作る。
    async function createPreviousVersion() {
      const previous = await openDB("aims-sync", 6, {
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
      await previous.add("ops", entry("previous"));
      await previous.put("bases", {
        userId: "user-1",
        streamId: STREAM,
        startedAt: 1,
        base: { revision: 1, keep: true },
      });
      await previous.put("other", { eventId: "previous" });
      previous.close();
    }

    it("前のversionで作られたDBは、内容を読まずに作り直し、前の内容を返さない", async () => {
      // Given
      await createPreviousVersion();

      // When
      const store = newStore();
      const result = await loadStreamGroup(store, STREAM, "user-1");

      // Then
      expect(result).toEqual({ base: undefined, entries: [] });
    });

    it("作り直したDBは、basesとopsのstoreだけを持ち、保存できる", async () => {
      // Given
      await createPreviousVersion();

      // When
      const store = newStore();
      await store.append(entry("a"));
      await store.commit(STREAM, "user-1", { revision: 1, keep: true }, []);
      const reloaded = await loadStreamGroup(store, STREAM, "user-1");
      const database = await openDB("aims-sync");
      const names = Array.from(database.objectStoreNames).sort();
      database.close();

      // Then
      expect(reloaded.entries.map((e) => e.operation.value)).toEqual(["a"]);
      expect(reloaded.base).toEqual({ revision: 1, keep: true });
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
      const reloaded = await loadStreamGroup(store, STREAM, "user-1");

      // Then
      expect(settledWhileBlocked).toBe(false);
      expect(seq).toBeGreaterThan(0);
      expect(reloaded.entries.map((e) => e.operation.value)).toEqual(["a"]);
    });
  });
});
