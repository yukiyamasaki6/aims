import type { RecordBase, RoundBaseRecord } from "./round-base";
import { type RoundState, selectRoundState } from "./round-tables";
import type { SyncOperation } from "./sync-events";

// 入力中と見せるか。状態が入力中かだけで決め、満杯でないエンドの有無や記録日では決めない。
export function isRoundInProgress(
  state: Pick<RoundState, "status" | "roundDisabled">,
): boolean {
  return !state.roundDisabled && state.status === "in_progress";
}

// オフラインで開けるよう端末に保持するか。操作が残るものと、ベースが読むだけでない入力中のものを保持する。
// 残る操作は、未確定(未送信)の操作と、確定したが確定の後に始めた取得の結果をまだベースにしていない操作。保存は控えた操作を消した後の残りで呼ぶ。
// 表示の規則(`isRoundInProgress`)とは別で、保持して入力中と見せないラウンドがある。
function keepsRoundBase(
  base: RoundBaseRecord,
  entries: readonly unknown[],
): boolean {
  if (entries.length > 0) return true;
  const state = selectRoundState(base.tables);
  return !state.readOnly && isRoundInProgress(state);
}

// 端末の保存が使う、保持の規則。形は保存の`StreamRules`に構造で合う。
export const roundStreamRules = { keeps: keepsRoundBase };

// 取得して端末の記録へ反映する対象にするか。端末が持つ(ベースか操作がある)ラウンドのうち、作成が確定しているもの。
// 取得で返らなかった対象は、保存を消す。削除の操作が残っていても同じ規則で対象にする(削除済みのラウンドが、二重の削除の後にベースだけ残って再表示されないため)。
// 確定していない作成は、サーバーにまだ無い。取得で返らなくても削除と扱わない。
export function isRetainedForRefresh(group: {
  base: RecordBase | undefined;
  entries: readonly {
    operation: SyncOperation;
    confirmedFields?: string[] | null;
  }[];
}): boolean {
  const unconfirmedCreation = group.entries.some(
    (entry) =>
      entry.operation.type === "round.created" &&
      entry.confirmedFields === undefined,
  );
  if (unconfirmedCreation) return false;
  return Boolean(group.base) || group.entries.length > 0;
}
