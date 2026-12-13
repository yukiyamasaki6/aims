import {
  LINK_GOOGLE_PARAM,
  LINK_GOOGLE_VALUE,
  ROUNDS_PATH,
  SETTINGS_ACCOUNT_HASH,
} from "@/routes";
import {
  type AccountSummaryStore,
  type AuthFailureKind,
  failureOf,
  type LinkGoogleAuthenticator,
} from "@/session";
import type { Connectivity } from "@/signals";
import type { EmailIdentityPreparation } from "./account-database";
import type { GoogleReturn } from "./google-return";

// 行に示すGoogleの手段は、端末のアカウントの概要の記録が持ち、手続きは読み直しと解除の結果を記録へ書く(行は記録を購読して描く)。
// 各手続きは、行に示す失敗の種類を返す(成功と、何も示さない結果はnull)。
export type LinkGoogle = {
  // 「追加」の押下。オフラインなら送らずに示し、そうでなければGoogleの画面へ移す(成功ではnullを返し、移るまで画面が処理中を保つ)。
  start(): Promise<AuthFailureKind | null>;
  // 行の部品のマウント時に、追加の戻りが無いときに呼ぶ。オンラインのとき読み直す。
  refresh(): Promise<void>;
  // 追加の戻り(入口が読み込み時に読んで渡す)を処理する。
  handleReturn(googleReturn: GoogleReturn): Promise<AuthFailureKind | null>;
  // 解除の確認の後。メールの手段を確かめてから、Googleの手段を解除する。
  remove(input: { identityId: string }): Promise<AuthFailureKind | null>;
};

type Dependencies = {
  authenticator: LinkGoogleAuthenticator;
  emailIdentity: EmailIdentityPreparation;
  summaries: AccountSummaryStore;
  connectivity: Pick<Connectivity, "isOffline">;
};

// 追加の戻り先。成功の戻りではハッシュが保たれ、失敗の戻りでは認証サービスが置き換える(入口が分類「アカウント」を開き直す)。背景の画面はホームに固定する。
const RETURN_PATH = `${ROUNDS_PATH}?${LINK_GOOGLE_PARAM}=${LINK_GOOGLE_VALUE}${SETTINGS_ACCOUNT_HASH}`;

// 戻りの失敗。取り消し・拒否は、何も示さない(失敗の種類も作らない)。
function returnFailureOf(
  googleReturn: Exclude<GoogleReturn, { kind: "code" }>,
): AuthFailureKind | null {
  switch (googleReturn.kind) {
    case "cancelled":
      return null;
    case "taken":
      return "google_link_taken";
    default:
      return "google_auth_failed";
  }
}

export function createLinkGoogle({
  authenticator,
  emailIdentity,
  summaries,
  connectivity,
}: Dependencies): LinkGoogle {
  // 読み直して(保存したセッションの利用者も新しくなる)、記録を更新する。読めなかったときは記録を変えない。
  async function reread() {
    const account = await authenticator.readAccount();
    if (account) summaries.write(account);
  }

  return {
    async start() {
      // 押下の直前に1回だけ読む(購読しない)。
      if (connectivity.isOffline()) return "offline";
      // 成功では、SDKがGoogleの画面へ移す。
      const failure = failureOf(
        await authenticator.startGoogleLink({ returnPath: RETURN_PATH }),
      );
      // 認証サービスの理由によらず、同じ種類で示す。
      return failure ? "google_auth_failed" : null;
    },
    async refresh() {
      if (!connectivity.isOffline()) await reread();
    },
    async handleReturn(googleReturn) {
      if (googleReturn.kind !== "code") return returnFailureOf(googleReturn);
      // `code`は交換しない。結び付けは認証サービスが戻り(`/callback`)の時点で済ませている。読み直して行を更新する(知らせは出さない)。読み直せなかったときも何も示さず、行は記録のままにする(次に開いたときの読み直しで追いつく)。
      await reread();
      return null;
    },
    async remove(input) {
      if (connectivity.isOffline()) return "offline";
      // 先にメールの手段を確かめる。失敗ならGoogleは変わらない。
      if (!(await emailIdentity.ensure())) return "google_unlink_failed";
      // 届かなかったときも失敗を示す(もう一度押せば、結び付きが無いことを確かめて受け付ける)。
      if (!(await authenticator.unlinkGoogle(input.identityId)))
        return "google_unlink_failed";
      // 読み直して、行を「追加」にする。読み直せなかったときは、記録を変えず、行が「解除」のまま残る(次に開いたときの読み直しか、もう一度の押下で直る)。
      await reread();
      return null;
    },
  };
}
