// 所有者の番号変更・脱退と共有コードの管理・参加、読める範囲の変更通知を扱う。
// 操作はその場で送って後送りせず、通信・認証・時間制限と失敗の分類はcontentに任せる。
// 履歴のキャッシュと画面遷移は持たず、通知と呼び出し側のコールバックで連携する。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnlineOf,
} from "@/action";
import {
  type InviteCode,
  type InviteMatch,
  normalizeInviteCode,
} from "@/invitation";
import type { QueryOutcome } from "@/server";
import type { Connectivity } from "@/signals";
import type { RefreshResult, RoundRecords } from "../ledger";
import type { CodeOutcome, MemberOutcome, MemberWrite } from "./member-outcome";
import {
  createMemberQueries,
  type MembershipDatabase,
  type RoundInvitation,
} from "./member-queries";

export type Membership = {
  // 所有者のダイアログを開くときにラウンドを取り直す。
  load(roundId: string): Promise<FetchResult<null>>;
  loadCode(roundId: string): Promise<FetchResult<InviteCode | null>>;
  // 有効期間は秒数で渡す。
  issueCode(roundId: string, seconds: number): Promise<CodeOutcome>;
  deleteCode(roundId: string): Promise<CodeOutcome>;
  // 招待の先のラウンド。参加はしない。
  lookupInvite(
    code: string,
  ): Promise<FetchResult<InviteMatch<RoundInvitation>>>;
  // 招待コードで参加し、ラウンドのIDを返す。
  join(code: string): Promise<FetchResult<InviteMatch<string>>>;
  setNumber(
    roundId: string,
    userId: string,
    shooterNumber: number | null,
  ): Promise<MemberOutcome>;
  // keepが真なら、記録を新しいラウンドに複製して外れる。
  // 外れた後の移動や確認を閉じる動きは呼び出し側が渡す。引数は複製先のラウンドで、複製しなければnull。
  leave(
    roundId: string,
    keep: boolean,
    onLeft: (newRoundId: string | null) => void,
  ): Promise<MemberOutcome>;
  // 参加や脱退で読める範囲が変わったことを購読する。
  onAccessChanged(listener: () => void): () => void;
  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ呼ぶ。
  whenOnline: WhenOnline;
};

// このタブに未送信の記録があるため、脱退を送らなかった結果。
const REFUSED_UNSENT: MemberOutcome = {
  write: { status: "ok", data: { applied: false, reason: "UNSENT_RECORDS" } },
};

// 「見つからない」は画面が切り替わり、「延期」は作成がまだ届いていないため、取得失敗にはしない。
function loadResultOf(refresh: RefreshResult): FetchResult<null> {
  if (refresh === "offline" || refresh === "error") return { status: refresh };
  return { status: "ok", data: null };
}
const ignore = () => {};

export function createMembership(deps: {
  records: Pick<RoundRecords, "hasUnsent" | "forget" | "refresh">;
  content: ContentFetcher;
  database: MembershipDatabase;
  connectivity: Connectivity;
}): Membership {
  const { records, content, connectivity } = deps;
  const queries = createMemberQueries(deps.database);
  const listeners = new Set<() => void>();
  const accessChanged = () => {
    for (const listener of [...listeners]) listener();
  };
  const send = <T>(run: () => PromiseLike<QueryOutcome<T>>) =>
    content.fetchContent(run);
  const loadCode = (roundId: string) => send(() => queries.loadCode(roundId));

  // offline以外は、失敗や時間切れでも書き込みが効いた可能性があるため、ラウンドを取り直す。結果は待たず、取り直しの失敗は黙って許す(表示は次の取得で直る)。
  const refreshInBackground = (roundId: string) => {
    void records.refresh(roundId).then(ignore, ignore);
  };
  const settled = (
    roundId: string,
    write: FetchResult<MemberWrite>,
  ): MemberOutcome => {
    if (write.status !== "offline") refreshInBackground(roundId);
    return { write };
  };

  // 発行の結果。表示するコードは応答のコードと期限から決め、読み直さない。失敗(先に発行されていた場合を含む)は、コードを変えない。
  async function issue(roundId: string, seconds: number): Promise<CodeOutcome> {
    const issued = await send(() => queries.issueCode(roundId, seconds));
    if (issued.status !== "ok") return { write: issued, code: null };
    return {
      write: { status: "ok", data: "done" },
      code: { status: "ok", data: issued.data },
    };
  }

  // 無効化の結果。表示するコードは応答から決め、読み直さない。
  // - 成功と、権限が無かった(所有者でなくなっている): コードは無い。権限が無かったときは、ラウンドを裏で取り直し、画面を切り替える。
  // - offline、失敗(結果不明を含む): コードを変えない(発行済みに留まり、同じ操作を再試行できる)。
  async function invalidate(roundId: string): Promise<CodeOutcome> {
    const write = await send(() => queries.deleteCode(roundId));
    if (write.status !== "ok") return { write, code: null };
    if (write.data === "forbidden") refreshInBackground(roundId);
    return { write, code: { status: "ok", data: null } };
  }

  // 未送信の記録は、脱退後に送ると権限がなく捨てられるため、脱退を送らない。
  // 成功時は通知、呼び出し側の動き、記録の保持終了、取り直し開始の順に行う。複製先があれば、一覧に出るように取得も始める。
  // 画面の表示が記録の破棄で変わる前に移動できるよう、呼び出し側の動きを先にする。
  // 失敗か結果不明なら記録を保持し、ラウンドを取り直す。
  async function leave(
    roundId: string,
    keep: boolean,
    onLeft: (newRoundId: string | null) => void,
  ): Promise<MemberOutcome> {
    if (records.hasUnsent(roundId)) return REFUSED_UNSENT;
    const write = await send(() =>
      keep ? queries.split(roundId) : queries.leave(roundId),
    );
    if (write.status !== "ok" || !write.data.applied)
      return settled(roundId, write);
    const newRoundId = write.data.newRoundId ?? null;
    accessChanged();
    onLeft(newRoundId);
    records.forget(roundId);
    refreshInBackground(roundId);
    if (newRoundId) refreshInBackground(newRoundId);
    return { write };
  }
  return {
    load: async (roundId) => loadResultOf(await records.refresh(roundId)),
    loadCode,
    issueCode: issue,
    deleteCode: invalidate,
    lookupInvite: (code) =>
      send(() => queries.lookup(normalizeInviteCode(code))),
    async join(code) {
      const result = await send(() => queries.join(normalizeInviteCode(code)));
      // 結果不明でも参加が成立した可能性があるため、offline以外は履歴側へ通知する。
      if (result.status !== "offline") accessChanged();
      return result;
    },
    setNumber: async (roundId, userId, shooterNumber) =>
      settled(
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
    whenOnline: whenOnlineOf(connectivity),
  };
}
