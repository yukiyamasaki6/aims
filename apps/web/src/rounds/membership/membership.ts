// 所有者の番号変更・脱退と共有コードの管理・参加を扱う。
// 操作はその場で送って後送りせず、通信・認証・時間制限と失敗の分類はcontentに任せる。
// 画面遷移は持たず、呼び出し側のコールバックで連携する。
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
export type AfterLeave =
  | ((newRoundId: string | null) => Promise<void>)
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
  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ呼ぶ。
  whenOnline: WhenOnline;
};

const ignore = () => {};

export function createMembership(deps: {
  records: Pick<RoundRecords, "sent" | "forget" | "refresh">;
  content: ContentFetcher;
  database: MembershipDatabase;
  connectivity: Connectivity;
  // 脱退か参加をサーバーが受け付けたとみなすたびに、1回呼ぶ。
  onAccepted: () => void;
}): Membership {
  const { records, content, connectivity, onAccepted } = deps;
  const queries = createMemberQueries(deps.database);
  const send = <T>(run: () => PromiseLike<QueryOutcome<T>>) =>
    content.fetchContent(run);
  // ラウンドの未送信の変更を送ってから、操作を送る。待ちと操作を合わせた上限は、contentが持つ。
  // 上限の後に送り終わっても、操作は送らない(失敗を示した後に効かせないため)。
  const sendAfter = async <T>(
    roundId: string,
    what: Parameters<RoundRecords["sent"]>[1],
    run: () => PromiseLike<QueryOutcome<T>>,
  ) => {
    let over = false;
    const result = await send<T>(async () => {
      await records.sent(roundId, what);
      return over ? { status: "failed" } : run();
    });
    over = true;
    return result;
  };
  // 脱退と参加の結果を待つ。自動で送り直さないため、offline以外は、失敗や時間切れでも受け付けとみなす。
  const counted = async <T>(sending: Promise<FetchResult<T>>) => {
    const result = await sending;
    if (result.status !== "offline") onAccepted();
    return result;
  };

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

  // 未送信の記録は、脱退後に送ると権限がなく捨てられるため、全て送ってから脱退を送る。
  // 成功時は受け付けの知らせ、呼び出し側の動き、記録の保持終了の順に行う。複製先があれば、一覧に出るように取得も始める。
  // 画面の表示が記録の破棄で変わる前に移動できるよう、呼び出し側の動きが終わるまで記録を保つ。
  // 元のラウンドは取り直さない(抜けた後に表示する画面が無い)。
  // 失敗か結果不明なら記録を保持し、ラウンドを取り直す。
  async function leave(
    roundId: string,
    keep: boolean,
    onLeft: AfterLeave,
  ): Promise<FetchResult<MemberWrite>> {
    const write = await counted(
      sendAfter(roundId, "all", () =>
        keep ? queries.split(roundId) : queries.leave(roundId),
      ),
    );
    if (write.status !== "ok" || !write.data.applied)
      return settled(roundId, write);
    const newRoundId = write.data.newRoundId ?? null;
    await onLeft(newRoundId);
    records.forget(roundId);
    if (newRoundId) refreshInBackground(newRoundId);
    return write;
  }
  return {
    load: refreshInBackground,
    issueCode: (roundId, seconds) =>
      sendAfter(roundId, "creation", () => queries.issueCode(roundId, seconds)),
    deleteCode: (roundId) => send(() => queries.deleteCode(roundId)),
    lookupInvite: (code) => send(() => queries.lookup(code)),
    async join(code) {
      const joined = await counted(send(() => queries.join(code)));
      if (joined.status === "ok" && joined.data.matched)
        await records.refresh(joined.data.value).then(ignore, ignore);
      return joined;
    },
    setNumber: async (roundId, userId, shooterNumber) =>
      settled(
        roundId,
        await sendAfter(roundId, "creation", () =>
          queries.setNumber(roundId, userId, shooterNumber),
        ),
      ),
    leave,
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
