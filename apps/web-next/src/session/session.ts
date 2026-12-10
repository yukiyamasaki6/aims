import { signInHref } from "@/auth-routes";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import {
  type AuthFailure,
  failureOf,
  type SessionAuthenticator,
} from "./auth-operations";
import type { IdentityWriter } from "./local-identity";
import {
  beginSignOut,
  endSignOut,
  expireSignOut,
  initialSessionEndFlow,
  leave,
  lostByStatus,
  SIGN_OUT_TIMEOUT_MS,
  type SignOutVerdict,
  startSignOut,
} from "./session-end-flow";

// サインアウトの結果。画面が区別するのは、失敗(理由を示して再試行できる)とそれ以外だけである。
// ignored: 完了(遷移で画面ごと捨てられる)、実行中のため始めなかった、のどれか。
type SignOutResult =
  | { readonly kind: "failed"; readonly failure: AuthFailure }
  | { readonly kind: "ignored" };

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
  // サインアウトを始める。実行中に呼ぶと何もしない(ignored)。終えられたら、遷移元を付けずにサインインへ移す。
  signOut(): Promise<SignOutResult>;
  // アカウント削除の完了。この端末のセッションを(失敗でも)削除し、結果によらず遷移元を付けずにサインインへ移す。
  // 削除はSIGN_OUT_TIMEOUT_MSで打ち切る。実行中を取り、削除の通知による喪失の遷移はしない。
  endDeleted(): Promise<void>;
  // セッションの喪失と、記録の利用者と違う利用者のサインインを見張る。失ったらサインインへ、違う利用者なら今の場所へ、ページ全体を置き換える。見張りをやめる関数を返す。
  watch(): () => void;
};

function resultOf(verdict: SignOutVerdict): SignOutResult {
  return verdict.kind === "failed"
    ? { kind: "failed", failure: verdict.failure }
    : { kind: "ignored" };
}

// サインアウトは、この端末のサインインの終了を頼んだ後、サインインの状態を読み、未認証なら終えられたとしてサインインへ移す。
// 手続き全体はSIGN_OUT_TIMEOUT_MSで打ち切り、終えられなかった(通信エラー)として返す。打ち切った後の続きは、世代が違うため何も変えない(遅れて本当にサインアウトできたときは、見張りがサインインへ移す)。
// セッションの喪失(サインアウトの通知、更新の拒否、確認の結果の未認証)は見張りが検知して移す。サインアウトの実行中の喪失は、サインアウトの判定に委ねる。
// サインインの通知の利用者が記録の利用者と違うとき(起動時の復元の不一致、別の利用者のサインイン)は、新しい利用者を端末の識別情報へ書き、今の場所を読み込み直す。新しい文書は、その利用者の記録で起動する。
// 実行中の状態(SessionEndFlow)は、この手続きが1つ持ち、サインアウトと見張りと、アカウント削除の完了(endDeleted)が使う。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: サインアウトと見張りが1つの可変の状態(flow)を共有する生成関数で、内側の関数は個々に上限内である。外へ分けると状態を引数で渡すことになり、責務は分かれず追いにくくなる。
export function createSession({
  authenticator,
  pageNavigation,
  recordUser,
  identity,
  clock,
  connectivity,
}: Dependencies): Session {
  let flow = initialSessionEndFlow;
  let reloadRequested = false;

  async function signOut(): Promise<SignOutResult> {
    const start = startSignOut(flow, connectivity.isOffline());
    flow = start.state;
    if (start.failure !== null)
      return { kind: "failed", failure: start.failure };
    if (!start.started) return { kind: "ignored" };
    return endWithin(flow.generation);
  }

  // 世代mineの実行を、サインインの終了の上限(SIGN_OUT_TIMEOUT_MS)で打ち切って進める。
  // 打ち切りは、時計のコールバックの中で同期に適用する。完了と同時なら、先に決まった一方だけが効く。
  async function endWithin(mine: number): Promise<SignOutResult> {
    const { promise: expired, resolve } =
      Promise.withResolvers<SignOutResult>();
    const cancel = clock.after(SIGN_OUT_TIMEOUT_MS, () => {
      const expiry = expireSignOut(flow);
      flow = expiry.state;
      resolve(resultOf(expiry.result));
    });
    try {
      return await Promise.race([finishSignOut(mine), expired]);
    } finally {
      cancel();
    }
  }

  // 世代が変わった(打ち切られた)後は、状態も遷移も変えない。
  async function finishSignOut(mine: number): Promise<SignOutResult> {
    const failure = failureOf(await authenticator.signOutHere());
    if (flow.generation !== mine) return { kind: "ignored" };
    const reading = await authenticator.readSession();
    if (flow.generation !== mine) return { kind: "ignored" };
    const ended = endSignOut(flow, { status: reading.status, failure });
    flow = ended.state;
    if (ended.result.kind === "completed") go(signInHref(null));
    return resultOf(ended.result);
  }

  async function endDeleted(): Promise<void> {
    flow = beginSignOut(flow);
    const { promise: expired, resolve } = Promise.withResolvers<void>();
    const cancel = clock.after(SIGN_OUT_TIMEOUT_MS, resolve);
    await Promise.race([authenticator.discardHere(), expired]);
    cancel();
    pageNavigation.loadReplacing(signInHref(null));
  }

  function go(destination: string) {
    const target = leave(flow, destination);
    if (target !== null) pageNavigation.loadReplacing(target);
  }

  function lose() {
    go(signInHref(pageNavigation.here()));
  }

  // 記録の利用者と違う利用者のサインインは、今の文書を読み込み直す。サインアウトの実行中は読み込み直さない(サインアウトの判定に委ねる)。
  // 読み込み直しの前に、識別情報へ書く。
  // 読み込み直しの指示は、1つの文書で1回にする。認証サービスのクライアント(auth-js)は起動時に`SIGNED_IN`と`INITIAL_SESSION`の両方を通知し、どちらもサインインとして届くためである。
  function reloadFor(userId: string) {
    if (flow.running || recordUser() === userId || reloadRequested) return;
    identity.write(userId);
    reloadRequested = true;
    pageNavigation.reload();
  }

  // 起動時に1回、サインインの状態を確かめる。保存先が空の起動ではサインアウトの通知が来ないため、これが要る。
  // 保存先が空の未認証は、オフラインでも移る(ブラウザ標準のオフラインの表示になる)。
  function watch() {
    let disposed = false;

    async function check() {
      const reading = await authenticator.readSession();
      if (disposed) return;
      if (lostByStatus(reading.status)) lose();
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
