import type { SyncOperation } from "../../rules";
import { isRoundInProgress, selectRoundState } from "../../rules";
import type { RoundBase } from "./record";

// 端末に保持するかの規則。取得した写しは全てメモリに置くが、端末の保存に残すのはこの規則に当たるものだけである。

// 写しを端末の保存に残すか。変更が残るものと、自分が所有者の入力中のものを残す。
// 残る変更は、未確定(未送信)の変更と、確定したが確定の後に始めた取得をまだ受け入れていない変更。保存は、控えた変更を消した後の残りで呼ぶ。
// 読むだけのラウンド(チームのメンバーとして読める)は、変更が無ければ残さない(ホームに加えず、端末に保持しない)。
export function keepsRoundBase(
  base: RoundBase,
  entries: readonly unknown[],
): boolean {
  if (entries.length > 0) return true;
  const state = selectRoundState(base.tables);
  return !state.readOnly && isRoundInProgress(state);
}

// 一括の取得の対象にするか。保存の組(写しか変更を必ず持つ)のうち、作成が確定しているもの。
// 取得で返らなかった対象は、見つからないとして受け入れる。削除の変更が残っていても対象にする(二重の削除の後に、写しだけが残って再表示されないため)。
// 確定していない作成は、サーバーにまだ無い。取得で返らなくても削除と扱わないため、対象にしない。
export function isRetainedForRefresh(group: {
  entries: readonly {
    operation: SyncOperation;
    confirmedFields?: string[] | null;
  }[];
}): boolean {
  return !group.entries.some(
    (entry) =>
      entry.operation.type === "round.created" &&
      entry.confirmedFields === undefined,
  );
}
