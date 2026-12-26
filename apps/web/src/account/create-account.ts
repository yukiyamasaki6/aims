// サインインと、設定の分類「アカウント」の手続きを組み立てる。入口が1つ作り、文脈で画面へ渡す。
import type { AccountSummaryStore, Authenticator, Session } from "@/session";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import {
  type AccountDatabase,
  createAccountDeletion,
  createEmailIdentityPreparation,
} from "./account-database";
import { type ChangeEmail, createChangeEmail } from "./change-email";
import { createDeleteAccount, type DeleteAccount } from "./delete-account";
import { createGoogleSignIn, type GoogleSignIn } from "./google-sign-in";
import { createLinkGoogle, type LinkGoogle } from "./link-google";
import { createSignIn, type SignIn } from "./sign-in";

export type AccountDependencies = {
  authenticator: Authenticator;
  // 行に示すアカウントの概要の記録(持ち主はセッション)。
  summaries: AccountSummaryStore;
  // サインアウトと、退会の完了でのセッションの終了。
  session: Pick<Session, "signOut" | "endDeleted">;
  // 退会の成功を知ったときに呼ぶ、端末にある利用者の記録の消去(端末の保存の`eraseUser`)。全ての記録を試み、拒否しない。
  eraseUser: (userId: string) => Promise<void>;
  // 持ち主が`account`の関数を呼べる接続(`createDatabase<"account">()`)。
  database: AccountDatabase;
  pageNavigation: Pick<
    PageNavigation,
    "replace" | "rewrite" | "here" | "loadReplacing"
  >;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
  // セキュリティチェックのサイトキー(環境変数の値)。空のときはウィジェットがエラーを報告し、チェック未完了のまま送信は止まる。
  siteKey: string;
};

// 画面が使う、アプリで1つの手続きと値。
export type Account = {
  signIn: SignIn;
  googleSignIn: GoogleSignIn;
  changeEmail: ChangeEmail;
  deleteAccount: DeleteAccount;
  linkGoogle: LinkGoogle;
  summaries: AccountSummaryStore;
  signOut: Session["signOut"];
  siteKey: string;
  // 戻りを外したURLへの書き換え(Googleアカウントの追加の戻り)。
  pageNavigation: Pick<PageNavigation, "rewrite">;
};

// 生成は副作用を持たない(事前描画でも作れる)。
export function createAccount({
  authenticator,
  summaries,
  session,
  eraseUser,
  database,
  pageNavigation,
  clock,
  connectivity,
  siteKey,
}: AccountDependencies): Account {
  return {
    signIn: createSignIn({
      authenticator,
      clock,
      connectivity,
      pageNavigation,
    }),
    googleSignIn: createGoogleSignIn({
      authenticator,
      pageNavigation,
      connectivity,
    }),
    changeEmail: createChangeEmail({ authenticator, connectivity, clock }),
    deleteAccount: createDeleteAccount({
      authenticator,
      account: createAccountDeletion(database),
      eraseUser,
      session,
      clock,
      connectivity,
    }),
    linkGoogle: createLinkGoogle({
      authenticator,
      emailIdentity: createEmailIdentityPreparation(database),
      summaries,
      connectivity,
    }),
    summaries,
    signOut: () => session.signOut(),
    siteKey,
    pageNavigation,
  };
}
