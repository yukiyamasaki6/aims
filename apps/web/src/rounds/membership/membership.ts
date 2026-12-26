// 所有者の番号変更・脱退と共有コードの管理・参加、読める範囲の変更通知を扱う。
// 操作はその場で送って後送りせず、通信・認証・時間制限と失敗の分類はcontentに任せる。
// 履歴のキャッシュと画面遷移は持たず、通知と呼び出し側のコールバックで連携する。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnlineOf,
} from "@/action";
import type { InviteCode, InviteMatch } from "@/invitation";
import type { QueryOutcome } from "@/server";
import type { Preparation } from "@/shell";
import type { Connectivity } from "@/signals";
import type { RoundRecords } from "../ledger";
import type { MemberWrite } from "./member-outcome";
import {
  createMemberQueries,
  type MembershipDatabase,
  type RoundInvitation,
} from "./member-queries";

// 参加の画面の準備の結果を受け取る鍵。
export const roundJoinKeyOf = (code: string) => `round-join:${code}`;

// 外れた後の動き(移動や、確認を閉じる動き)。引数は複製先のラウンドで、複製しなければnull。
// 元のラウンドの画面に残ったら偽を返す。
export type AfterLeave =
  | ((newRoundId: string | null) => Promise<boolean>)
  | ((newRoundId: string | null) => void);

export type Membership = {
  // 所有者のダイアログを開くときにラウンドを裏で取り直す。結果は待たず、失敗は黙って許す。
  load(roundId: string): void;
  // 有効期間は秒数で渡し、発行したコードと期限を返す。
  issueCode(roundId: string, seconds: number): Promise<FetchResult<InviteCode>>;
  deleteCode(roundId: string): Promise<FetchResult<null>>;
  // 招待の先のラウンド。参加はしない。
  lookupInvite(
    code: string,
  ): Promise<FetchResult<InviteMatch<RoundInvitation>>>;
  // 招待コードで参加し、ラウンドのIDを返す。参加したラウンドは、端末の記録に取り込んでから返す(取り込めなくても、参加は成功として返す)。
  join(code: string): Promise<FetchResult<InviteMatch<string>>>;
  setNumber(
    roundId: string,
    userId: string,
    shooterNumber: number | null,
  ): Promise<FetchResult<MemberWrite>>;
  // keepが真なら、記録を新しいラウンドに複製して外れる。
  // 外れた後の動きは呼び出し側が渡し、終わるまで待つ。
  leave(
    roundId: string,
    keep: boolean,
    onLeft: AfterLeave,
  ): Promise<FetchResult<MemberWrite>>;
  // 脱退で読める範囲が変わったことを購読する(購読は文書の寿命の間続く)。
  onAccessChanged(listener: () => void): void;
  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ呼ぶ。
  whenOnline: WhenOnline;
};

// このタブに未送信の記録があるため、脱退を送らなかった結果。
const REFUSED_UNSENT: FetchResult<MemberWrite> = {
  status: "ok",
  data: { applied: false, reason: "UNSENT_RECORDS" },
};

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
    for (const listener of listeners) listener();
  };
  const send = <T>(run: () => PromiseLike<QueryOutcome<T>>) =>
    content.fetchContent(run);

  // offline以外は、失敗や時間切れでも書き込みが効いた可能性があるため、ラウンドを取り直す。結果は待たず、取り直しの失敗は黙って許す(表示は次の取得で直る)。
  const refreshInBackground = (roundId: string) => {
    void records.refresh(roundId).then(ignore, ignore);
  };
  const settled = (
    roundId: string,
    write: FetchResult<MemberWrite>,
  ): FetchResult<MemberWrite> => {
    if (write.status !== "offline") refreshInBackground(roundId);
    return write;
  };

  // 未送信の記録は、脱退後に送ると権限がなく捨てられるため、脱退を送らない。
  // 成功時は通知、呼び出し側の動き、記録の保持終了の順に行う。複製先があれば、一覧に出るように取得も始める。
  // 画面の表示が記録の破棄で変わる前に移動できるよう、呼び出し側の動きが終わるまで記録を保つ。
  // 元のラウンドは、その画面に残ったときだけ、破棄した後の表示を決めるために取り直す。
  // 失敗か結果不明なら記録を保持し、ラウンドを取り直す。
  async function leave(
    roundId: string,
    keep: boolean,
    onLeft: AfterLeave,
  ): Promise<FetchResult<MemberWrite>> {
    if (records.hasUnsent(roundId)) return REFUSED_UNSENT;
    const write = await send(() =>
      keep ? queries.split(roundId) : queries.leave(roundId),
    );
    if (write.status !== "ok" || !write.data.applied)
      return settled(roundId, write);
    const newRoundId = write.data.newRoundId ?? null;
    accessChanged();
    const moved = await onLeft(newRoundId);
    records.forget(roundId);
    if (newRoundId) refreshInBackground(newRoundId);
    if (moved === false) refreshInBackground(roundId);
    return write;
  }
  return {
    load: refreshInBackground,
    issueCode: (roundId, seconds) =>
      send(() => queries.issueCode(roundId, seconds)),
    deleteCode: (roundId) => send(() => queries.deleteCode(roundId)),
    lookupInvite: (code) => send(() => queries.lookup(code)),
    async join(code) {
      const joined = await send(() => queries.join(code));
      if (joined.status === "ok" && joined.data.matched)
        await records.refresh(joined.data.value).then(ignore, ignore);
      return joined;
    },
    setNumber: async (roundId, userId, shooterNumber) =>
      settled(
        roundId,
        await send(() => queries.setNumber(roundId, userId, shooterNumber)),
      ),
    leave,
    onAccessChanged(listener) {
      listeners.add(listener);
    },
    whenOnline: whenOnlineOf(connectivity),
  };
}

// 参加の画面の準備。招待の先の照会を始める。
export function prepareRoundJoin(
  code: string,
  membership: Pick<Membership, "lookupInvite">,
): Preparation {
  return { key: roundJoinKeyOf(code), result: membership.lookupInvite(code) };
}
