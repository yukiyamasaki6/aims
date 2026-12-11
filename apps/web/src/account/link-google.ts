import {
  LINK_GOOGLE_PARAM,
  LINK_GOOGLE_VALUE,
  ROUNDS_PATH,
  SETTINGS_ACCOUNT_HASH,
} from "@/routes";
import {
  type AccountSummaryStore,
  type AuthFailure,
  failureOf,
  type LinkGoogleAuthenticator,
} from "@/session";
import type { Connectivity } from "@/signals";
import type { EmailIdentityPreparation } from "./account-database";
import type { GoogleReturn } from "./google-return";
import {
  beginAddGoogle,
  beginGoogleLinkReturn,
  beginRemoveGoogle,
  type LinkGoogleEvent,
  type LinkGoogleFlow,
} from "./link-google-flow";
import type { ScreenView } from "./screen-view";

type LinkGoogleView = ScreenView<LinkGoogleFlow, LinkGoogleEvent>;

// 行に示すGoogleの手段は、端末のアカウントの概要の記録が持ち、手続きは読み直しと解除の結果を記録へ書く(行は記録を購読して描く)。
export type LinkGoogle = {
  // 「追加」の押下。オフラインなら示して留まり、そうでなければGoogleの画面へ移す。
  start(view: LinkGoogleView): Promise<void>;
  // 行の部品のマウント時に呼ぶ。追加の戻り(入口が読み込み時に読んで渡す)があれば処理する。無ければ、オンラインのとき読み直す。
  load(view: LinkGoogleView, googleReturn: GoogleReturn | null): Promise<void>;
  // 解除の確認の後。メールの手段を確かめてから、Googleの手段を解除する。
  remove(input: { identityId: string }, view: LinkGoogleView): Promise<void>;
};

type Dependencies = {
  authenticator: LinkGoogleAuthenticator;
  emailIdentity: EmailIdentityPreparation;
  summaries: AccountSummaryStore;
  connectivity: Pick<Connectivity, "isOffline">;
};

// 追加の戻り先。成功の戻りではハッシュが保たれ、失敗の戻りでは認証サービスが置き換える(入口が分類「アカウント」を開き直す)。背景の画面はホームに固定する。
const RETURN_PATH = `${ROUNDS_PATH}?${LINK_GOOGLE_PARAM}=${LINK_GOOGLE_VALUE}${SETTINGS_ACCOUNT_HASH}`;

// 追加の失敗と、解除の失敗。認証サービスの理由によらず、同じ種類で示す。
const AUTH_FAILED: AuthFailure = { kind: "google_auth_failed" };
const UNLINK_FAILED: AuthFailure = { kind: "google_unlink_failed" };

// 記録の概要からGoogleの手段を外す。
function removeGoogle(summaries: AccountSummaryStore) {
  const recorded = summaries.read();
  if (recorded) summaries.write({ ...recorded, google: null });
}

// 戻りの失敗。取り消し・拒否は、何も示さない(失敗の種類も作らない)。
function returnFailureOf(googleReturn: GoogleReturn): AuthFailure | null {
  switch (googleReturn.kind) {
    case "cancelled":
      return null;
    case "taken":
      return { kind: "google_link_taken" };
    default:
      return AUTH_FAILED;
  }
}

// 操作の終わりを反映する。
function finish(view: LinkGoogleView, failure: AuthFailure | null) {
  view.dispatch({ type: "finished", failure: failure?.kind ?? null });
}

export function createLinkGoogle({
  authenticator,
  emailIdentity,
  summaries,
  connectivity,
}: Dependencies): LinkGoogle {
  // 読み直して(保存したセッションの利用者も新しくなる)、記録を更新する。読めなかったときは記録を変えず、偽を返す。
  async function reread(): Promise<boolean> {
    const account = await authenticator.readAccount();
    if (account) summaries.write(account);
    return account !== null;
  }

  async function handleReturn(
    view: LinkGoogleView,
    googleReturn: GoogleReturn,
  ) {
    if (googleReturn.kind !== "code") {
      finish(view, returnFailureOf(googleReturn));
      return;
    }
    view.begin(beginGoogleLinkReturn);
    // `code`は交換しない。結び付けは認証サービスが戻り(`/callback`)の時点で済ませている。読み直して行を更新する(知らせは出さない)。読み直せなかったときも何も示さず、行は記録のままにする(次に開いたときの読み直しで追いつく)。
    await reread();
    finish(view, null);
  }

  return {
    async start(view) {
      // 押下の直前に1回だけ読む(購読しない)。判定は集約が行う。
      const offline = connectivity.isOffline();
      if (!view.begin((flow) => beginAddGoogle(flow, { offline }))) return;
      // 成功では、SDKがGoogleの画面へ移す。実行中は解除しない(bfcacheで戻ったときは画面が解く)。
      const failure = failureOf(
        await authenticator.startGoogleLink({ returnPath: RETURN_PATH }),
      );
      if (failure) finish(view, AUTH_FAILED);
    },
    async load(view, googleReturn) {
      if (googleReturn) await handleReturn(view, googleReturn);
      else if (!connectivity.isOffline()) await reread();
    },
    async remove(input, view) {
      const offline = connectivity.isOffline();
      if (!view.begin((flow) => beginRemoveGoogle(flow, { offline }))) return;
      // 先にメールの手段を確かめる。失敗ならGoogleは変わらない。
      if (!(await emailIdentity.ensure())) {
        finish(view, UNLINK_FAILED);
        return;
      }
      // 届かなかったときも失敗を示す(もう一度押せば、結び付きが無いことを確かめて受け付ける)。
      if (!(await authenticator.unlinkGoogle(input.identityId))) {
        finish(view, UNLINK_FAILED);
        return;
      }
      // 読み直して、行を「追加」にする。読み直せなかったときは、記録の概要からGoogleを外す。
      if (!(await reread())) removeGoogle(summaries);
      finish(view, null);
    },
  };
}
