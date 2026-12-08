import { matchRecordUser } from "../domain/record-user";
import type { RecordBase } from "../domain/round-base";
import {
  appendPending,
  applySendResults,
  commitFetched,
  EMPTY_RECORD,
  operationsOf,
  type RecordSendResult,
  type RecordSnapshot,
  type RoundRecord,
  recordOfStored,
  retireItems,
} from "../domain/round-record";
import type { SyncOperation } from "../domain/sync-events";
import type { OpLogStore, RoundStoreGroup } from "./op-log-store";

type RecordChange = {
  roundId: string;
};

export type RoundRecordHub = ReturnType<typeof createRoundRecordHub>;

// アプリで1つの、ラウンドの端末の記録。列(ラウンド)ごとの記録を、集約の値として保つ。
// メモリの記録を真とする。起動時に保存先(端末)を読んで取り込み、以後の変更は記録と保存先へ同じ順で書く。一覧の材料も記録から作る。
// 保存先が使えない環境(書き込みの失敗を含む)は想定しない。保存先の失敗は呼び手へ伝わる。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 可変の状態を閉じ込めるファクトリで、内側の関数は個々に上限内である。外へ分けると状態を引数で渡すかクラスへ書き換えることになり、責務は分かれず追いにくくなる。
export function createRoundRecordHub(deps: { store: OpLogStore }) {
  const { store } = deps;
  let userId: string | null = null;
  // 起動時の読み込みが終わると解決する。
  let markLoaded: () => void = () => {};
  const loaded = new Promise<void>((resolve) => {
    markLoaded = resolve;
  });
  const records = new Map<string, RoundRecord>();
  const listeners = new Set<(change: RecordChange) => void>();
  // 保存の途中の`append`。`whenPersisted`が終わりを待つ。
  const persisting = new Set<Promise<void>>();
  const ready = (): Promise<void> => loaded;
  // 列ごとの保存の連鎖。前の保存と記録の更新が終わってから、次を始める。別の列は待たない。
  const chains = new Map<string, Promise<unknown>>();

  // 同じ列の保存(`append`の保存部分と`commit`)を、呼んだ順に1つずつ実行する。前が失敗しても次を止めない(失敗は呼び手へ返す)。
  function inStream<T>(roundId: string, run: () => Promise<T>): Promise<T> {
    const result = (chains.get(roundId) ?? Promise.resolve()).then(run);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    chains.set(roundId, tail);
    void tail.then(() => {
      if (chains.get(roundId) === tail) chains.delete(roundId);
    });
    return result;
  }

  function record(roundId: string): RoundRecord {
    return records.get(roundId) ?? EMPTY_RECORD;
  }

  function emit(roundId: string) {
    for (const listener of listeners) listener({ roundId });
  }

  function put(roundId: string, next: RoundRecord) {
    records.set(roundId, next);
    emit(roundId);
  }

  // 現在の利用者の全ての列を読み、記録へ取り込む。
  async function reloadAll() {
    const groups = await store.loadAll(userId);
    for (const [roundId, group] of groups) {
      put(roundId, recordOfStored(group));
    }
    markLoaded();
  }

  function append(roundId: string, operation: SyncOperation): Promise<void> {
    const entryUserId = userId;
    put(roundId, appendPending(record(roundId), operation));
    // 保存へ渡すベースは、実行する時点のメモリから読む(先の`commit`が削除済みにしていれば保存しない)。
    const persisted = inStream(roundId, async () => {
      await store.append(
        {
          eventId: operation.eventId,
          roundId,
          userId: entryUserId,
          operation,
        },
        record(roundId).base,
      );
    });
    persisting.add(persisted);
    void persisted.finally(() => persisting.delete(persisted));
    return persisted;
  }

  // 取得したベースを反映する。保存(1つのトランザクション)を待ち、取得したベースでこの記録を1回の通知で変える。
  // ベースの新旧は比べず、届いた順に置き換える。`covered`(取得を始める前に確定していた操作)を、保存と記録から外す。
  // 別の利用者の取得は、保存せず、このタブの記録も変えない(個別の問い合わせは本人のラウンドだけを返す)。
  async function commit(
    roundId: string,
    fetched: RecordBase,
    fetchedUserId: string,
    covered: readonly string[],
  ): Promise<void> {
    await ready();
    if (matchRecordUser(userId, fetchedUserId) !== "same") return;
    await inStream(roundId, async () => {
      await store.commit(roundId, fetchedUserId, fetched, covered);
      put(roundId, commitFetched(record(roundId), fetched, covered));
    });
  }

  function memorySnapshot(current: RoundRecord): RecordSnapshot {
    return { base: current.base, operations: operationsOf(current) };
  }

  return {
    start(initialUserId: string | null) {
      userId = initialUserId;
      void reloadAll();
    },
    userId: () => userId,
    isRecordUser: (candidate: string | null): boolean =>
      matchRecordUser(userId, candidate) === "same",
    // 起動時の読み込みが終わるまで解決しない。読み込みが失敗すると解決しない。`start`の前も解決しない。
    ready,
    // 端末に保存されている現在の利用者の全ての組を、返す。メモリの記録は使わない。読み込みの完了後に読み、失敗は投げる。
    // 保存から読むままにする理由: 保存は保持の規則に当たらない組を丸ごと消すが、メモリの記録はベースを持ち続ける。
    // 一括の取得の対象(`isRetainedForRefresh`)は保存の組で決めるため、メモリの記録に替えると対象が変わる。
    // また、別のタブが確定した操作は、保存の組にだけ確定の印がある。
    async readStored(): Promise<Map<string, RoundStoreGroup>> {
      await ready();
      return store.loadAll(userId);
    },
    // 一覧の材料。読み込みの完了後に、現在の利用者の全ての列のベースと操作を、メモリの記録から作って返す。
    async readList(): Promise<Map<string, RecordSnapshot>> {
      await ready();
      return new Map(
        [...records].map(([roundId, current]) => [
          roundId,
          memorySnapshot(current),
        ]),
      );
    },
    record,
    roundIds: (): string[] => [...records.keys()],
    subscribe(listener: (change: RecordChange) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // 記録へ追記し、画面へは直ちに反映する。戻り値は、保存が終わった時点で解決する。保存先の失敗では拒否する。
    append,
    // 呼んだ時点で保存の途中の操作が全て終わる(失敗した追記も待ちの対象に含める)と解決し、自身は拒否しない。`append`は保存先の失敗で拒否しうる。再読み込みの前に呼び、保存の途中の操作を失わないため。
    async whenPersisted(): Promise<void> {
      await Promise.allSettled([...persisting]);
    },
    commit,
    // 送信が成功した結果を記録へ書く。保存先への書き込みは待たない。効かなかった操作か項目があったか(diverged)を返す。
    applySendResults(
      roundId: string,
      eventIds: readonly string[],
      results: readonly RecordSendResult[],
    ): boolean {
      const applied = applySendResults(record(roundId), eventIds, results);
      put(roundId, applied.record);
      eventIds.forEach((eventId, index) => {
        const result = results[index];
        if (!result.applied) return;
        void store.ack(eventId, result.appliedFields);
      });
      if (applied.ineffective.length > 0) {
        void store.retire(applied.ineffective);
      }
      return applied.diverged;
    },
    // 認可・契約で拒否された操作を、記録から外し、保存先からも退かせる。
    async discard(roundId: string, eventIds: readonly string[]) {
      put(roundId, retireItems(record(roundId), eventIds));
      await store.retire([...eventIds]);
    },
  };
}
