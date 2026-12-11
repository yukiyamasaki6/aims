import { signInHref } from "@/auth-routes";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import {
  type AuthFailure,
  type CallResult,
  failureOf,
  type SessionAuthenticator,
  UNREACHABLE,
} from "./auth-operations";
import type { IdentityWriter } from "./local-identity";

// サインアウトとアカウント削除の完了で、認証サービスへの頼みごとを待つ上限。
// 認証サービスに通信できないとき、セッションの更新の再試行(SDKの内部で約25秒、設定で変えられない)の間、画面が待ち続けるため。
export const SIGN_OUT_TIMEOUT_MS = 10_000;

type Dependencies = {
  authenticator: SessionAuthenticator;
  pageNavigation: Pick<PageNavigation, "loadReplacing" | "reload" | "here">;
  // 記録の利用者(この文書の間、変わらない)。持ち主は記録の持ち主で、入口が渡す。始まる前はnull。
  recordUser: () => string | null;
  identity: IdentityWriter;
  clock: Clock;
  connectivity: Pick<Connectivity, "isOffline">;
};

export type Session = {
  // サインアウト。終えられたら遷移元を付けずにサインインへ移り、nullを返す。終えられなかったら理由を返す。
  signOut(): Promise<AuthFailure | null>;
  // アカウント削除の完了。この端末のセッションを(失敗でも)削除し、結果によらず遷移元を付けずにサインインへ移す。
  endDeleted(): Promise<void>;
  // セッションの喪失と、記録の利用者と違う利用者のサインインを見張る。失ったらサインインへ、違う利用者なら今の場所へ、ページ全体を置き換える。見張りをやめる関数を返す。
  watch(): () => void;
};

const TIMED_OUT: CallResult = { kind: "failed", failure: UNREACHABLE };

// サインアウトは、オフラインなら頼まずに失敗を返す。この端末のセッションの失効を頼み(SIGN_OUT_TIMEOUT_MSで打ち切って通信エラーとする)、受け付けられたら端末のセッションが消えているので、遷移元を付けずにサインインへ移る。
// 消した通知で見張りが遷移元付きのサインインへ移ろうとしても、後から呼ぶこの置き換えが優先される。打ち切った後に遅れて失効できたときは、見張りが遷移元付きのサインインへ移す。
// セッションの喪失(サインアウトの通知、確かめた結果の未認証)は見張りが検知して移す。
// サインインへ移るときは、端末の識別情報を先に消す。描く前の判定(入口)は識別情報の有無でサインイン済みとみなすため、残すと、セッションだけが無いときに記録の画面へ送り返し、行き来し続ける。
// 識別情報を消しても、端末の記録は消えない(利用者ごとに残り、同じ利用者がサインインし直せば読む)。
// サインインの通知の利用者が記録の利用者と違うとき(起動時の復元の不一致、別の利用者のサインイン)は、新しい利用者を端末の識別情報へ書き、今の場所を読み込み直す。新しい文書は、その利用者の記録で起動する。
export function createSession({
  authenticator,
  pageNavigation,
  recordUser,
  identity,
  clock,
  connectivity,
}: Dependencies): Session {
  let reloadRequested = false;

  // 頼みごとをSIGN_OUT_TIMEOUT_MSで打ち切る。打ち切ったら届かなかった失敗にする。
  async function within(call: Promise<CallResult>): Promise<CallResult> {
    const { promise: expired, resolve } = Promise.withResolvers<CallResult>();
    const cancel = clock.after(SIGN_OUT_TIMEOUT_MS, () => resolve(TIMED_OUT));
    try {
      return await Promise.race([call, expired]);
    } finally {
      cancel();
    }
  }

  function toSignIn(from: string | null) {
    identity.write(null);
    pageNavigation.loadReplacing(signInHref(from));
  }

  async function signOut(): Promise<AuthFailure | null> {
    if (connectivity.isOffline()) return { kind: "offline" };
    const failure = failureOf(await within(authenticator.signOutHere()));
    if (failure === null) toSignIn(null);
    return failure;
  }

  async function endDeleted(): Promise<void> {
    await within(authenticator.discardHere());
    toSignIn(null);
  }

  function lose() {
    toSignIn(pageNavigation.here());
  }

  // 記録の利用者と違う利用者のサインインは、今の文書を読み込み直す。読み込み直しの前に、識別情報へ書く。
  // 読み込み直しの指示は、1つの文書で1回にする。認証サービスのクライアント(auth-js)は起動時に`SIGNED_IN`と`INITIAL_SESSION`の両方を通知し、どちらもサインインとして届くためである。
  function reloadFor(userId: string) {
    if (recordUser() === userId || reloadRequested) return;
    identity.write(userId);
    reloadRequested = true;
    pageNavigation.reload();
  }

  // 起動時に1回、サインインの状態を確かめる。保存先が空の起動ではサインアウトの通知が来ないため、これが要る。
  // 喪失とするのは、未認証と確かめられたときだけである(確かめられないときは、通信の失敗でも起きるため移さない)。保存先が空の未認証は、オフラインでも移る。
  function watch() {
    let disposed = false;

    async function check() {
      const reading = await authenticator.readSession();
      if (disposed) return;
      if (reading.status === "unauthenticated") lose();
    }

    const unsubscribe = authenticator.subscribe((change) => {
      if (change.kind === "signed-out") lose();
      else reloadFor(change.userId);
    });
    void check();

    return () => {
      disposed = true;
      unsubscribe();
    };
  }

  return { signOut, endDeleted, watch };
}
