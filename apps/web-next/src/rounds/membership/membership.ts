// 所有者の操作(加える、追加を取り消す、射手の番号を変える、外れる)と、外れる手順の順序、読める範囲が変わった通知。
// 操作は通信できるときだけ、その場で送り、後送りしない(R-E3)。通信の可否、サインインの確認、時間の上限、結果の写し方は、通信が要る操作の手続き(`action`の`fetchContent`)が持つ。
// 履歴の表示の記憶と、終わった後の移動は知らない。履歴は通知を自分で購読し、移動は呼んだ画面が渡す。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnline,
} from "@/action";
import type { QueryOutcome } from "@/server";
import type { Connectivity } from "@/signals";
import type { People } from "@/teams";
import type { RefreshResult, RoundRecords } from "../ledger";
import type { MemberOutcome, MemberWrite } from "./member-outcome";
import { createMemberQueries, type MembershipDatabase } from "./member-queries";

// 所有者のダイアログが取得する内容。ラウンド共有の一覧の元になるチームと、呼び出し元が今、追加を取り消せる所有者。
type MembersSource = { people: People; cancellableIds: string[] };

export type Membership = {
  // 所有者のダイアログを開くときに、ラウンドを取り直し、チームのメンバーと追加を取り消せる所有者を取得する。ラウンドを取り直せなければ失敗を返す。
  load(roundId: string): Promise<FetchResult<MembersSource>>;
  addOwner(roundId: string, userId: string): Promise<MemberOutcome>;
  cancelAddition(roundId: string, userId: string): Promise<MemberOutcome>;
  setNumber(
    roundId: string,
    userId: string,
    shooterNumber: number | null,
  ): Promise<MemberOutcome>;
  // 外れる。手順は`leave`の注記のとおりで、`onLeft`は呼んだ画面が渡す「外れた後の動き」(詳細なら遷移元への移動、カードなら一覧に留まる)である。
  leave(roundId: string, onLeft: () => void): Promise<MemberOutcome>;
  // 読める範囲が変わった(外れた、所有者を増減した)。購読をやめる関数を返す。
  onAccessChanged(listener: () => void): () => void;
  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼ぶ(所有者のダイアログの取得の読み直し)。
  whenOnline: WhenOnline;
};

// 未送信の記録があるため、外れる操作を送らなかった結果。
const REFUSED_UNSENT: MemberOutcome = {
  write: { status: "ok", data: { applied: false, reason: "UNSENT_RECORDS" } },
  refresh: null,
};

// 取り直しの結果を、取得の結果にする。「見つからない」(画面が切り替わる)と「延期」(作成がまだ届いていない)は、取得の失敗にしない。
function loadResultOf(refresh: RefreshResult): FetchResult<null> {
  if (refresh === "offline" || refresh === "error") return { status: refresh };
  return { status: "ok", data: null };
}

// 取得の結果から、通信に使った利用者を除く。
function resultOf<T>(
  result: FetchResult<T> & { userId?: string },
): FetchResult<T> {
  return result.status === "ok" ? { status: "ok", data: result.data } : result;
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 手続きを依存(記録の持ち主、取得の手続き、接続、メンバーの照会)とともに閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createMembership(deps: {
  records: Pick<RoundRecords, "hasUnsent" | "forget" | "refresh">;
  content: ContentFetcher;
  database: MembershipDatabase;
  // 所属するチームごとのメンバー(ラウンド共有の一覧の元)。`teams`の照会を、入口が渡す。
  people: () => Promise<FetchResult<People>>;
  connectivity: Connectivity;
}): Membership {
  const { records, content, people, connectivity } = deps;
  const queries = createMemberQueries(deps.database);
  const listeners = new Set<() => void>();

  function accessChanged() {
    for (const listener of [...listeners]) listener();
  }

  const fetchCancellableIds = async (roundId: string) =>
    resultOf(
      await content.fetchContent(() => queries.cancellableOwnerIds(roundId)),
    );

  const send = async (run: () => PromiseLike<QueryOutcome<MemberWrite>>) =>
    resultOf(await content.fetchContent(run));

  // 通信できない場合を除き、ラウンドを取り直す(失敗でも、時間切れでも効いたことがあるため)。取り直しの完了を待って返す。
  const refreshAfter = async (
    roundId: string,
    write: FetchResult<MemberWrite>,
  ): Promise<MemberOutcome> => ({
    write,
    refresh: write.status === "offline" ? null : await records.refresh(roundId),
  });

  // 所有者を増減する操作。通信できない場合を除き、読める範囲が変わったことを知らせる(効いたか分からないときも含む)。
  // ラウンドを取り直せたら、追加を取り消せる所有者も取り直す。その失敗は、取り直しの失敗にする。
  async function changeOwners(
    roundId: string,
    run: () => PromiseLike<QueryOutcome<MemberWrite>>,
  ): Promise<MemberOutcome> {
    const write = await send(run);
    if (write.status !== "offline") accessChanged();
    const outcome = await refreshAfter(roundId, write);
    if (outcome.refresh !== "ok") return outcome;
    const ids = await fetchCancellableIds(roundId);
    return ids.status === "ok"
      ? { ...outcome, cancellableIds: ids.data }
      : { ...outcome, refresh: ids.status };
  }

  // 外れる手順(4.4節)。このタブに未送信の記録があれば、送らずに理由を返す(外れた後に送る変更は、権限が無く捨てられるため)。
  // 送って成功すれば、(1) 読める範囲が変わった通知、(2) 呼んだ画面が渡した動き、(3) 記録の持ち主に保持の終了を頼む、(4) 取り直しを待たずに始める、の順で行う。
  // (2)を(3)の前に置くのは、記録が外れて画面の表示が変わる前に、移動を済ませるためである。失敗か不明なら、保持をやめず、取り直して確かめる。
  async function leave(
    roundId: string,
    onLeft: () => void,
  ): Promise<MemberOutcome> {
    if (records.hasUnsent(roundId)) return REFUSED_UNSENT;
    const write = await send(() => queries.leave(roundId));
    if (write.status !== "ok" || !write.data.applied) {
      return refreshAfter(roundId, write);
    }
    accessChanged();
    onLeft();
    records.forget(roundId);
    void records.refresh(roundId);
    return { write, refresh: null };
  }

  return {
    async load(roundId) {
      const [teams, ids, round] = await Promise.all([
        people(),
        fetchCancellableIds(roundId),
        records.refresh(roundId),
      ]);
      if (teams.status !== "ok") return teams;
      if (ids.status !== "ok") return ids;
      const refreshed = loadResultOf(round);
      if (refreshed.status !== "ok") return refreshed;
      return {
        status: "ok",
        data: { people: teams.data, cancellableIds: ids.data },
      };
    },
    addOwner: (roundId, userId) =>
      changeOwners(roundId, () => queries.addOwner(roundId, userId)),
    cancelAddition: (roundId, userId) =>
      changeOwners(roundId, () => queries.cancelAddition(roundId, userId)),
    setNumber: async (roundId, userId, shooterNumber) =>
      refreshAfter(
        roundId,
        await send(() => queries.setNumber(roundId, userId, shooterNumber)),
      ),
    leave,
    onAccessChanged(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    whenOnline: (listener) => whenOnline(connectivity, listener),
  };
}
