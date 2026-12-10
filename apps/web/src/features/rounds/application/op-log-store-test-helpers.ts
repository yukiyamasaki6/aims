import type { OpLogStore, RoundStoreGroup } from "./op-log-store";

// 現在のユーザーの1つのラウンドの組を、`loadAll`の結果から取る。ベースも操作も無いラウンドは空の組にする。
export async function loadRoundGroup(
  store: OpLogStore,
  roundId: string,
  userId: string | null,
): Promise<RoundStoreGroup> {
  const groups = await store.loadAll(userId);
  return groups.get(roundId) ?? { base: undefined, entries: [] };
}
