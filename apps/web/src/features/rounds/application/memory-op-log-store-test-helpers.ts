import type { RoundBaseRecord } from "../domain/round-base";
import type { OpLogEntry, OpLogStore, RoundStoreGroup } from "./op-log-store";

export type MemoryOpLogStore = OpLogStore & {
  // 保存している行。2つのハブが同じ保存先を共有する様子を、テストが覗く。
  rows: OpLogEntry[];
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
export function createMemoryOpLogStore(): MemoryOpLogStore {
  const rows: OpLogEntry[] = [];
  const bases = new Map<string, RoundBaseRecord>();
  let seq = 0;

  const groupOf = (
    roundId: string,
    userId: string | null,
  ): RoundStoreGroup => ({
    base: bases.get(`${userId}/${roundId}`),
    entries: rows.filter(
      (row) => row.roundId === roundId && row.userId === userId,
    ),
  });

  return {
    rows,
    async append(entry, base) {
      seq += 1;
      rows.push({ ...entry, seq });
      const key = `${entry.userId}/${entry.roundId}`;
      if (base && entry.userId !== null && !bases.has(key)) {
        bases.set(key, base);
      }
      return seq;
    },
    async loadAll(userId) {
      const all = new Map<string, RoundStoreGroup>();
      for (const row of rows) {
        if (row.userId === userId) {
          all.set(row.roundId, groupOf(row.roundId, userId));
        }
      }
      for (const key of bases.keys()) {
        const [owner, roundId] = key.split("/");
        if (owner === String(userId)) {
          all.set(roundId, groupOf(roundId, userId));
        }
      }
      return all;
    },
    async commit(roundId, userId, base, covered) {
      const key = `${userId}/${roundId}`;
      removeRows(
        rows,
        (row) =>
          row.roundId === roundId &&
          row.userId === userId &&
          covered.includes(row.eventId),
      );
      if (base === null) {
        bases.delete(key);
        return;
      }
      bases.set(key, base);
    },
    async ack(eventId, appliedFields) {
      const row = rows.find((candidate) => candidate.eventId === eventId);
      if (row && row.confirmedFields === undefined) {
        row.confirmedFields = appliedFields;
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
