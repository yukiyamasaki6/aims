import type {
  OpBase,
  OpLogEntry,
  OpLogStore,
  StreamGroup,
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
// 実物(IndexedDB)と同じ意味で、追記に添えたベースを「列のベースが無いときだけ」保存し、取得の反映は「控えの操作を消し、ベースを置き換える(nullは消す)」までを再現する。
// 保持の規則は持たない(保持の規則に当たらない組を消す動きは、実物の保存を使うテストが確かめる)。
export function createMemoryOpLogStore<
  Op extends OpBase,
  Base,
>(): MemoryOpLogStore<Op, Base> {
  const rows: OpLogEntry<Op>[] = [];
  const bases = new Map<string, Base>();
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
    async append(entry, base) {
      seq += 1;
      rows.push({ ...entry, seq });
      const key = `${entry.userId}/${entry.streamId}`;
      if (base && entry.userId !== null && !bases.has(key)) {
        bases.set(key, base);
      }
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
      return all;
    },
    async commit(streamId, userId, base, covered) {
      const key = `${userId}/${streamId}`;
      removeRows(
        rows,
        (row) =>
          row.streamId === streamId &&
          row.userId === userId &&
          covered.includes(row.eventId),
      );
      if (base === null) {
        bases.delete(key);
        return;
      }
      bases.set(key, base);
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
    },
  };
}
