import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpLogStore, StreamRules } from "../contract/op-log-store";
import { loadStreamGroup } from "../op-log-store-test-helpers";
import { createIndexedDbOpLogStore } from "./indexeddb-op-log-store";

type Op = { eventId: string; value: string };

// 公開の契約(append・規則)の引数から、操作の型を得る。
type NewOpLogEntry<O extends { eventId: string }> = Parameters<
  OpLogStore<O, unknown>["append"]
>[0];
type StreamEntry<O extends { eventId: string }> = Parameters<
  StreamRules<O, unknown>["reflects"]
>[1];

// ベースは取得時点のrevisionと、保持の対象かだけを持つ。
type Base = { revision: number; keep: boolean };

const reflects = (base: Base | null, entry: StreamEntry<Op>) =>
  entry.ackedRevision !== undefined &&
  (base === null || entry.ackedRevision <= base.revision);

// ベースに反映されていない操作(未送信、または確定済みで未反映)が残るあいだは保持する。
const rules: StreamRules<Op, Base> = {
  reflects,
  keeps: (base, entries) =>
    base.keep || entries.some((e) => !reflects(base, e)),
  isOlder: (current, incoming) => incoming.revision < current.revision,
};

const STREAM = "round:r1";

// 指定した開始時刻と同期の世代で取得した結果。
function fetched(
  base: Base | null,
  startedAt: number,
  generation: string | null = null,
) {
  return { startedAt, generation, base };
}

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
    const all = (await store.loadAll("user-1")).streams;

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
    const all = (await store.loadAll("user-1")).streams;
    const others = (await store.loadAll("user-2")).streams;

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

    it("commitは、ベースの保存と、反映済みの操作の削除を、1つのトランザクションで行う", async () => {
      // Given
      const store = newStore();
      const confirmed = entry("confirmed");
      const unsent = entry("unsent");
      await store.append(confirmed);
      await store.append(unsent);
      await store.ack(confirmed.eventId, 2, null);

      // When
      await store.commit(STREAM, "user-1", fetched(base(2), 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(2), 10));
      expect(stored.entries.map((e) => e.operation.value)).toEqual(["unsent"]);
    });

    it("commitは、保持の規則に当たらなければ、ベースと反映済みの操作を消す", async () => {
      // Given
      const store = newStore();
      const reflected = entry("reflected");
      await store.append(reflected);
      await store.commit(STREAM, "user-1", fetched(base(1), 10));
      await store.ack(reflected.eventId, 1, null);

      // When
      await store.commit(STREAM, "user-1", fetched(base(3, false), 20));
      const stored = await group(store);

      // Then
      expect(stored).toEqual({ base: undefined, entries: [] });
    });

    it("commitは、保存済みのベースより開始時刻が新しくても、revisionが古い取得では何も変えない", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", fetched(base(2), 10));

      // When
      const before = await group(store);
      await store.commit(STREAM, "user-1", fetched(base(1), 20));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(2), 10));
      expect(stored).toEqual(before);
    });

    it("commitは、確定済みでベースに未反映の操作が残るあいだは、古いベースを2回受けても組を消さない", async () => {
      // Given
      const store = newStore();
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.ack(confirmed.eventId, 2, null);

      // When
      await store.commit(STREAM, "user-1", fetched(base(1, false), 10));
      await store.commit(STREAM, "user-1", fetched(base(1, false), 11));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(1, false), 11));
      expect(stored.entries.map((e) => e.operation.value)).toEqual([
        "confirmed",
      ]);
    });

    it("commitは、確定済みの操作が反映された取得を受けると、組を消す", async () => {
      // Given
      const store = newStore();
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.ack(confirmed.eventId, 2, null);
      await store.commit(STREAM, "user-1", fetched(base(1, false), 10));
      await store.commit(STREAM, "user-1", fetched(base(1, false), 11));

      // When
      await store.commit(STREAM, "user-1", fetched(base(2, false), 20));
      const stored = await group(store);

      // Then
      expect(stored).toEqual({ base: undefined, entries: [] });
    });

    it("commitは、古い取得で新しい保存済みのベースを上書きせず、確定済みの操作を残す", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", fetched(base(5), 20));
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.ack(confirmed.eventId, 1, null);

      // When
      await store.commit(STREAM, "user-1", fetched(base(1), 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(5), 20));
      expect(stored.entries.map((e) => e.operation.value)).toEqual([
        "confirmed",
      ]);
    });

    it("見つからない(null)の反映は、ベースの行を消し、印を保存しない", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", fetched(base(5), 20));

      // When
      await store.commit(STREAM, "user-1", fetched(null, 30));
      const all = (await store.loadAll("user-1")).streams;

      // Then
      expect(all.has(STREAM)).toBe(false);
    });

    it("見つからない(null)の反映は、確定済みの操作を全て外し、未確定の操作は残す", async () => {
      // Given
      const store = newStore();
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, 99, null);
      await store.commit(STREAM, "user-1", fetched(base(1), 5));

      // When
      await store.commit(STREAM, "user-1", fetched(null, 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toBeUndefined();
      expect(stored.entries.map((e) => e.operation.value)).toEqual(["unsent"]);
    });

    it("保存済みのベースより開始時刻が古い見つからない(null)の反映は、何も変えない", async () => {
      // Given
      const store = newStore();
      await store.commit(STREAM, "user-1", fetched(base(5), 20));

      // When
      await store.commit(STREAM, "user-1", fetched(null, 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(5), 20));
    });

    it("commitの途中で失敗したら、ベースも操作も変えない", async () => {
      // Given
      const store = newStore();
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.ack(confirmed.eventId, 1, null);
      await store.commit(STREAM, "user-1", fetched(base(0), 10));
      const before = await group(store);
      const failing = createIndexedDbOpLogStore<Op, Base>({
        ...rules,
        keeps: () => {
          throw new Error("keeps");
        },
      });

      // When
      const error = await failing
        .commit(STREAM, "user-1", fetched(base(5), 20))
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
      const reflected = entry("reflected");
      const later = entry("later");
      await store.append(reflected);
      await store.append(later);
      await store.commit(STREAM, "user-1", fetched(base(3), 10));

      // When
      await store.ack(reflected.eventId, 3, null);
      await store.ack(later.eventId, 4, null);
      const { entries } = await group(store);

      // Then
      expect(entries.map((e) => [e.operation.value, e.ackedRevision])).toEqual([
        ["reflected", 3],
        ["later", 4],
      ]);
    });

    it("反映済みの操作は、後の操作が未反映でも、次の取得のベースとともに消える", async () => {
      // Given
      const store = newStore();
      const reflected = entry("reflected");
      const later = entry("later");
      await store.append(reflected);
      await store.append(later);
      await store.commit(STREAM, "user-1", fetched(base(3), 10));
      await store.ack(reflected.eventId, 3, null);
      await store.ack(later.eventId, 4, null);

      // When
      await store.commit(STREAM, "user-1", fetched(base(3), 11));
      const stored = await group(store);

      // Then
      expect(stored.entries.map((e) => e.operation.value)).toEqual(["later"]);
    });

    it("appendは、タブのベースが保存済みより新しく、保持の規則に当たるとき、ベースも保存する", async () => {
      // Given
      const store = newStore();

      // When
      await store.append(entry("a"), fetched(base(1), 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(1), 10));
    });

    it("appendは、タブのベースが保存済みより古いとき、ベースを保存しない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("a"), fetched(base(1), 10));

      // When
      await store.append(entry("b"), fetched(base(0), 5));
      const stored = await group(store);

      // Then
      expect(stored.base?.startedAt).toBe(10);
    });

    it("appendは、保持の規則に当たらないベースでも、操作を足すと未送信が残るため、ベースを保存する", async () => {
      // Given
      const store = newStore();
      const other = "round:r2";

      // When
      await store.append(
        entry("c", { streamId: other }),
        fetched(base(0, false), 1),
      );
      const stored = await loadStreamGroup(store, other, "user-1");

      // Then
      expect(stored.base).toEqual(fetched(base(0, false), 1));
    });

    it("appendは、サーバーに無い(null)ベースを受けると、操作だけを保存し、ベースの行を書かない", async () => {
      // Given
      const store = newStore();

      // When
      await store.append(entry("a"), fetched(null, 10));
      const stored = await group(store);

      // Then
      expect(stored.base).toBeUndefined();
      expect(stored.entries.map((e) => e.operation.value)).toEqual(["a"]);
    });

    it("loadAllは、ベースだけを持つ列と、他のユーザーのベースを分けて返す", async () => {
      // Given
      const store = newStore();
      await store.commit("round:a", "user-1", fetched(base(1), 10));
      await store.commit("round:b", "user-2", fetched(base(1), 10));
      await store.append(entry("x", { streamId: "round:c" }));

      // When
      const all = (await store.loadAll("user-1")).streams;

      // Then
      expect([...all.keys()].sort()).toEqual(["round:a", "round:c"]);
      expect(all.get("round:a")?.base?.base).toEqual(base(1));
    });
  });

  describe("同期の世代", () => {
    const G1 = "11111111-1111-4111-8111-111111111111";
    const G2 = "22222222-2222-4222-8222-222222222222";
    const base = (revision: number): Base => ({ revision, keep: true });
    const group = (store: OpLogStore<Op, Base>) =>
      loadStreamGroup(store, STREAM, "user-1");
    const values = (entries: { operation: Op }[]) =>
      entries.map((e) => e.operation.value);

    // 利用者の1つの列に、今の世代のベース、確定済みの操作(ベースに未反映と、revisionの無い確定)、未送信の操作を置く。
    async function seedStream(
      store: OpLogStore<Op, Base>,
      streamId: string,
      userId: string | null,
      generation: string | null = null,
    ) {
      const unreflected = entry("unreflected", { streamId, userId });
      const withoutRevision = entry("without-revision", { streamId, userId });
      if (userId !== null) {
        await store.commit(streamId, userId, fetched(base(1), 10, generation));
      }
      await store.append(unreflected);
      await store.append(withoutRevision);
      await store.append(entry("unsent", { streamId, userId }));
      await store.ack(unreflected.eventId, 5, null);
      await store.ack(withoutRevision.eventId, null, null);
    }

    it.each([
      { from: null, to: G1 },
      { from: G1, to: G2 },
    ])(
      "利用者の世代が$fromから$toへ変わると、全ての列の確定済みの操作(revisionが0の確定を含む)だけが消え、未送信とベースは残る",
      async ({ from, to }) => {
        // Given
        const store = newStore();
        if (from !== null) await store.adoptSyncGeneration("user-1", from);
        await seedStream(store, STREAM, "user-1", from);
        await seedStream(store, "round:r2", "user-1", from);
        const before = await group(store);

        // When
        await store.adoptSyncGeneration("user-1", to);
        const after = await store.loadAll("user-1");

        // Then
        expect(before.entries.map((e) => e.ackedRevision)).toEqual([
          5,
          0,
          undefined,
        ]);
        expect(after.generation).toBe(to);
        expect([...after.streams.keys()].sort()).toEqual([STREAM, "round:r2"]);
        for (const stored of after.streams.values()) {
          expect(values(stored.entries)).toEqual(["unsent"]);
          expect(stored.base).toEqual(fetched(base(1), 10, from));
        }
      },
    );

    it("同じ世代をもう一度取り込んでも、その世代で確定した操作を含め、何も変わらない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G1);
      await seedStream(store, STREAM, "user-1", G1);
      const before = await store.loadAll("user-1");

      // When
      await store.adoptSyncGeneration("user-1", G1);
      const after = await store.loadAll("user-1");

      // Then
      expect(after).toEqual(before);
      expect(after.streams.get(STREAM)?.entries).toHaveLength(3);
    });

    it("世代を取り込んでも、別の利用者と利用者なしの操作、ベース、世代は変わらない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-2", G1);
      await seedStream(store, STREAM, "user-1");
      await seedStream(store, STREAM, "user-2", G1);
      await seedStream(store, STREAM, null);
      const other = await store.loadAll("user-2");
      const anonymous = await store.loadAll(null);

      // When
      await store.adoptSyncGeneration("user-1", G2);

      // Then
      expect(await store.loadAll("user-2")).toEqual(other);
      expect(await store.loadAll(null)).toEqual(anonymous);
      expect(other.generation).toBe(G1);
      expect(anonymous.generation).toBeNull();
    });

    it("世代の書き換えが途中で失敗したら、世代も操作もベースも取り込みの前のまま残る", async () => {
      // Given
      const store = newStore();
      await seedStream(store, STREAM, "user-1");
      const before = await store.loadAll("user-1");
      // 確定済みの操作の削除の後の、世代の行の書き込みで失敗させる。
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
        throw new Error("put");
      });

      // When
      const error = await store
        .adoptSyncGeneration("user-1", G1)
        .catch((e: unknown) => e);
      vi.restoreAllMocks();

      // Then
      expect((error as Error).message).toBe("put");
      expect(await store.loadAll("user-1")).toEqual(before);
    });

    it.each([
      { first: "loadAll", generation: null, count: 3 },
      { first: "adopt", generation: G1, count: 1 },
    ])(
      "別の接続の世代の取り込みと読み出しが重なっても($firstが先)、同じ時点の世代と組を返す",
      async ({ first, generation, count }) => {
        // Given
        const reader = newStore();
        const writer = newStore();
        await seedStream(writer, STREAM, "user-1");
        await reader.loadAll("user-1");

        // When
        const adopt = () => writer.adoptSyncGeneration("user-1", G1);
        const adopted = first === "adopt" ? adopt() : undefined;
        const reading = reader.loadAll("user-1");
        await Promise.all([adopted ?? adopt(), reading]);
        const result = await reading;

        // Then
        expect(result.generation).toBe(generation);
        expect(result.streams.get(STREAM)?.entries).toHaveLength(count);
      },
    );

    it("世代だけを持つ利用者は、列の無い組と今の世代を返し、世代の行を列にしない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G1);

      // When
      const result = await store.loadAll("user-1");

      // Then
      expect(result).toEqual({ streams: new Map(), generation: G1 });
    });

    it("同じversionのDBの、世代の欄の無い行は、世代がnullのベースと操作として読み、消さない", async () => {
      // Given
      // 世代を持たない版が作った保存を、今と同じversionの形で直接置く。
      await newStore().loadAll("user-1");
      const database = await openDB("aims-sync");
      await database.add("ops", {
        ...entry("confirmed"),
        ackedRevision: 2,
      });
      await database.add("ops", entry("unsent"));
      await database.put("bases", {
        userId: "user-1",
        streamId: STREAM,
        startedAt: 10,
        base: base(1),
      });
      database.close();

      // When
      const result = await newStore().loadAll("user-1");

      // Then
      expect(result.generation).toBeNull();
      expect(result.streams.get(STREAM)?.base).toEqual(fetched(base(1), 10));
      expect(values(result.streams.get(STREAM)?.entries ?? [])).toEqual([
        "confirmed",
        "unsent",
      ]);
    });

    it("今の世代で取得した結果は、その世代のまま保存し、開始時刻とrevisionの古い取得は受け付けない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G1);

      // When
      await store.commit(STREAM, "user-1", fetched(base(2), 10, G1));
      await store.commit(STREAM, "user-1", fetched(base(1), 20, G1));
      await store.commit(STREAM, "user-1", fetched(base(3), 5, G1));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(2), 10, G1));
    });

    it("appendは、保存にベースの無い列へ、開始時刻が新しくても古い世代のベースを書かず、操作だけを保存する", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G2);

      // When
      await store.append(entry("a"), fetched(base(20), 20, G1));
      const stored = await group(store);

      // Then
      expect(stored.base).toBeUndefined();
      expect(values(stored.entries)).toEqual(["a"]);
    });

    it("appendは、開始時刻が新しくても古い世代のベースで、今の世代のベースを上書きしない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G2);
      await store.commit(STREAM, "user-1", fetched(base(10), 10, G2));

      // When
      await store.append(entry("a"), fetched(base(20), 20, G1));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(10), 10, G2));
      expect(values(stored.entries)).toEqual(["a"]);
    });

    it.each([
      { result: "ベース", incoming: base(20) },
      { result: "見つからない(null)", incoming: null },
    ])(
      "古い世代で取得した結果($result)は、開始時刻とrevisionが新しくても、ベースも操作も変えない",
      async ({ incoming }) => {
        // Given
        const store = newStore();
        await store.adoptSyncGeneration("user-1", G2);
        await seedStream(store, STREAM, "user-1", G2);
        await store.commit(STREAM, "user-1", fetched(base(10), 10, G2));
        const before = await store.loadAll("user-1");

        // When
        await store.commit(STREAM, "user-1", fetched(incoming, 20, G1));

        // Then
        expect(await store.loadAll("user-1")).toEqual(before);
        expect(before.streams.get(STREAM)?.base).toEqual(
          fetched(base(10), 10, G2),
        );
        expect(before.streams.get(STREAM)?.entries).not.toHaveLength(0);
      },
    );

    it("今の世代の見つからない(null)結果は、古い世代のベースと確定済みの操作を消し、未送信だけを残し、開き直してもベースが戻らない", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G1);
      await store.commit(STREAM, "user-1", fetched(base(10), 10, G1));
      await store.adoptSyncGeneration("user-1", G2);
      const confirmed = entry("confirmed");
      await store.append(confirmed);
      await store.append(entry("unsent"));
      await store.ack(confirmed.eventId, 99, null);

      // When
      await store.commit(STREAM, "user-1", fetched(null, 20, G2));
      const reopened = await group(newStore());

      // Then
      expect(reopened.base).toBeUndefined();
      expect(values(reopened.entries)).toEqual(["unsent"]);
    });

    it("保存のベースが古い世代なら、今の世代で取得した小さいrevisionのベースに置き換える", async () => {
      // Given
      const store = newStore();
      await store.adoptSyncGeneration("user-1", G1);
      await store.commit(STREAM, "user-1", fetched(base(10), 10, G1));
      await store.adoptSyncGeneration("user-1", G2);

      // When
      await store.commit(STREAM, "user-1", fetched(base(1), 20, G2));
      const stored = await group(store);

      // Then
      expect(stored.base).toEqual(fetched(base(1), 20, G2));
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
      await store.commit("round:r3", "user-1", fetched(base(1), 10));
      await store.commit("round:r3", "user-2", fetched(base(1), 10));

      // When
      await store.erase("user-1");

      // Then
      const mine = (await store.loadAll("user-1")).streams;
      const other = (await store.loadAll("user-2")).streams;
      const anonymous = (await store.loadAll(null)).streams;
      expect(mine.size).toBe(0);
      expect(other.get(STREAM)?.entries.map((e) => e.operation.value)).toEqual([
        "other-user",
      ]);
      expect(other.get("round:r3")?.base).toBeDefined();
      expect(
        anonymous.get(STREAM)?.entries.map((e) => e.operation.value),
      ).toEqual(["signed-out"]);
    });

    it("指定した利用者の同期の世代も消し、他の利用者の世代は残す", async () => {
      // Given
      const store = newStore();
      const generation = "11111111-1111-4111-8111-111111111111";
      await store.adoptSyncGeneration("user-1", generation);
      await store.adoptSyncGeneration("user-2", generation);
      await store.commit(
        "round:r3",
        "user-1",
        fetched(base(1), 10, generation),
      );

      // When
      await store.erase("user-1");

      // Then
      expect(await store.loadAll("user-1")).toEqual({
        streams: new Map(),
        generation: null,
      });
      expect((await store.loadAll("user-2")).generation).toBe(generation);
    });

    it("消す行が無くても失敗しない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("other-user", { userId: "user-2" }));

      // When
      const erasing = store.erase("user-1");

      // Then
      await expect(erasing).resolves.toBeUndefined();
      expect((await store.loadAll("user-2")).streams.size).toBe(1);
    });

    it("消去の後に同じ利用者のIDで追記された行(別のタブの追記)は、別の利用者から読めない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("before"));
      await store.erase("user-1");

      // When
      await store.append(entry("late-from-other-tab"));

      // Then
      expect((await store.loadAll("user-2")).streams.size).toBe(0);
      expect((await store.loadAll(null)).streams.size).toBe(0);
    });

    it("ベースの消去が失敗したとき、トランザクションを取り消し、操作もベースも一部だけが消えた状態にならない", async () => {
      // Given
      const store = newStore();
      await store.append(entry("mine"));
      await store.commit("round:r3", "user-1", fetched(base(1), 10));
      const before = (await store.loadAll("user-1")).streams;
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
      expect((await store.loadAll("user-1")).streams).toEqual(before);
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
      await store.commit(
        STREAM,
        "user-1",
        fetched({ revision: 1, keep: true }, 10),
      );
      const reloaded = await loadStreamGroup(store, STREAM, "user-1");
      const database = await openDB("aims-sync");
      const names = Array.from(database.objectStoreNames).sort();
      database.close();

      // Then
      expect(reloaded.entries.map((e) => e.operation.value)).toEqual(["a"]);
      expect(reloaded.base?.startedAt).toBe(10);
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
