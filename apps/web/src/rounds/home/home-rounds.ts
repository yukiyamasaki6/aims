// ホームに出す入力中のラウンドを、端末の一覧から求める。
import type { LocalList, LocalRound } from "../ledger";

// 端末の一覧の入力中のラウンドを、実施日の新しい順に並べる(同じ日付は一覧の順のまま)。読み込みの前(null)は、何も出さない(null)。
// 自分が所有者の入力中だけを持つこと、削除したラウンドを除くこと、別の利用者のものを持たないことは、記録の持ち主の一覧が保証する。
export function homeRoundsOf(list: LocalList | null): LocalRound[] | null {
  if (list === null) return null;
  return [...list.inProgress].sort((a, b) =>
    b.roundDate.localeCompare(a.roundDate),
  );
}
