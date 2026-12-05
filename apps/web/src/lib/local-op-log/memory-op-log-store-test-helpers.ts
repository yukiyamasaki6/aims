import type {
  OpBase,
  OpLogEntry,
  OpLogStore,
  StreamBase,
  StreamGroup,
  StreamRules,
} from "./contract/op-log-store";

export type MemoryOpLogStore<Op extends OpBase, Base> = OpLogStore<Op, Base> & {
  // 保存している行。2つのハブが同じ保存先を共有する様子を、テストが覗く。
  rows: OpLogEntry<Op>[];
};

// 条件に合う行を、保存から除く。
function removeRows<Row>(rows: Row[], matches: (row: Row) => boolean) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (matches(rows[index])) rows.splice(index, 1);
  }
}

// 端末の保存の代わりに、2つのハブが共有できるメモリの保存先。
// 実物(IndexedDB)の全ての規則は持たず、取得の反映は「今の同期の世代で取得した新しい結果だけを採り、反映済みの行を消す」までを、
// 同期の世代の取り込みは「確定済みの行を消し、利用者の今の世代を替える」までを再現する。
export function createMemoryOpLogStore<Op extends OpBase, Base>(
  rules: Pick<StreamRules<Op, Base>, "reflects">,
): MemoryOpLogStore<Op, Base> {
  const rows: OpLogEntry<Op>[] = [];
  const bases = new Map<string, StreamBase<Base>>();
  const generations = new Map<string, string | null>();
  let seq = 0;

  const groupOf = (
    streamId: string,
    userId: string | null,
  ): StreamGroup<Op, Base> => ({
    base: bases.get(`${userId}/${streamId}`),
    entries: rows.filter(
      (row) => row.streamId === streamId && row.userId === userId,
    ),
  });

  return {
    rows,
    async append(entry) {
      seq += 1;
      rows.push({ ...entry, seq });
      return seq;
    },
    async loadAll(userId) {
      const all = new Map<string, StreamGroup<Op, Base>>();
      for (const row of rows) {
        if (row.userId === userId) {
          all.set(row.streamId, groupOf(row.streamId, userId));
        }
      }
      for (const key of bases.keys()) {
        const [owner, streamId] = key.split("/");
        if (owner === String(userId)) {
          all.set(streamId, groupOf(streamId, userId));
        }
      }
      const generation = generations.get(String(userId)) ?? null;
      return { streams: all, generation };
    },
    async adoptSyncGeneration(userId, generation) {
      if (generation === (generations.get(userId) ?? null)) return;
      removeRows(
        rows,
        (row) => row.userId === userId && row.ackedRevision !== undefined,
      );
      generations.set(userId, generation);
    },
    async commit(streamId, userId, fetched) {
      const { startedAt, base } = fetched;
      if (fetched.generation !== (generations.get(userId) ?? null)) return;
      const key = `${userId}/${streamId}`;
      const stored = bases.get(key);
      const newer = stored !== undefined && stored.startedAt > startedAt;
      const adopted = newer ? stored : fetched;
      const reflected = new Set(
        groupOf(streamId, userId).entries.filter((row) =>
          rules.reflects(adopted.base, row),
        ),
      );
      removeRows(rows, (row) => reflected.has(row));
      if (newer) return;
      // nullは印を保存せず、ベースの行を消す(未送信の操作は残る)。
      if (base === null) bases.delete(key);
      else bases.set(key, adopted);
    },
    async ack(eventId, revision, appliedFields) {
      const row = rows.find((candidate) => candidate.eventId === eventId);
      if (row && row.ackedRevision === undefined) {
        row.ackedRevision = revision ?? 0;
        if (appliedFields) row.ackedFields = appliedFields;
      }
    },
    async retire(eventIds) {
      for (const id of eventIds) {
        const index = rows.findIndex((row) => row.eventId === id);
        if (index >= 0) rows.splice(index, 1);
      }
    },
    async erase(userId) {
      removeRows(rows, (row) => row.userId === userId);
      for (const key of [...bases.keys()]) {
        if (key.startsWith(`${userId}/`)) bases.delete(key);
      }
      generations.delete(userId);
    },
  };
}
