// セッションの終わり(明示のサインアウトと、セッションの喪失)の流れ。開始の可否、終えられたかの判定、遷移の可否を持つ。
import type { SessionReading } from "@/action";
import { type AuthFailure, UNREACHABLE } from "./auth-operations";

// サインインの状態の3分類。確かめられないとき(通信失敗など)はunknownにする。
export type SessionStatus = SessionReading["status"];

// セッションの喪失は、signed-outの通知と、確かめた結果の未認証(確定)に限る。
// 起動時にセッションが無い状態と、確かめられない状態(通信失敗)は、通信失敗でも起きるため喪失としない。
export function lostByStatus(status: SessionStatus): boolean {
  return status === "unauthenticated";
}

// サインアウトの手続き全体(サインアウトの呼び出しと続く状態の読み取り)の上限。
// 認証サービスに通信できないとき、セッションの更新の再試行(SDKの内部で約25秒、設定で変えられない)の間、画面が待ち続けるため。
// 超えたら終えられなかった(通信エラー)として返し、再度確認できるようにする。
export const SIGN_OUT_TIMEOUT_MS = 10_000;

// running: サインアウトを実行中。実行中は、次のサインアウトを開始せず、喪失の遷移はサインアウトの判定に委ねる(遷移しない)。
// generation: 開始のたびに、また打ち切りのたびに進める世代。打ち切られた実行の続きを見分ける(続きが自分の世代でなければ何もしない)。
export type SessionEndFlow = {
  readonly running: boolean;
  readonly generation: number;
};

export const initialSessionEndFlow: SessionEndFlow = {
  running: false,
  generation: 0,
};

// completed: この端末のサインインを終えられた。failed: 終えられなかった(理由つき)。
export type SignOutVerdict =
  | { readonly kind: "completed" }
  | { readonly kind: "failed"; readonly failure: AuthFailure };

// 開始の結果。started: 始めたか。始めないときのfailureは、オフラインの失敗(オフラインで拒否した)か、null(実行中のため始めなかった)。
type SignOutStart = {
  readonly state: SessionEndFlow;
  readonly started: boolean;
  readonly failure: AuthFailure | null;
};

// 命令の結果。新しい状態と、判定。
type SignOutStep = {
  readonly state: SessionEndFlow;
  readonly result: SignOutVerdict;
};

// サインアウトを始める。実行中なら始めない(failureなし)。実行中でなくオフラインなら、始めずにオフラインの失敗を返す(状態も世代も変えない)。
export function startSignOut(
  flow: SessionEndFlow,
  offline: boolean,
): SignOutStart {
  if (flow.running) return { state: flow, started: false, failure: null };
  if (offline) {
    return { state: flow, started: false, failure: { kind: "offline" } };
  }
  return { state: beginSignOut(flow), started: true, failure: null };
}

// 実行中を取り、世代を進める。実行中なら状態を変えない。
// アカウント削除の完了は、この命令を使う(削除の後は、オフラインでも端末のセッションを消すため、オフラインの判定を含めない)。
export function beginSignOut(flow: SessionEndFlow): SessionEndFlow {
  if (flow.running) return flow;
  return { running: true, generation: flow.generation + 1 };
}

// サインアウトの呼び出しの後に観測したこと。
// statusは、呼び出しの後に読んだこの端末のサインインの状態。failureは、呼び出しの失敗(無ければnull)。
type SignOutObservation = {
  readonly status: SessionStatus;
  readonly failure: AuthFailure | null;
};

// サインアウトの結果を判定し、実行中を解く。
// 終えられたかは、呼び出しの成否でなく、呼び出しの後にこの端末が未認証と確かめられたか(喪失の定義と同じ)で決める。
// 認証サービスが失敗を返しても、未認証なら終えられた(失敗は示さない)。未認証と確かめられなければ終えられず、理由は呼び出しの失敗、無ければ通信エラーにする。
export function endSignOut(
  flow: SessionEndFlow,
  observation: SignOutObservation,
): SignOutStep {
  const settled = { ...flow, running: false };
  if (lostByStatus(observation.status)) {
    return { state: settled, result: { kind: "completed" } };
  }
  return {
    state: settled,
    result: { kind: "failed", failure: observation.failure ?? UNREACHABLE },
  };
}

// 実行中のサインアウトが上限に達したときの打ち切り。実行中を解いて世代を進め(打ち切った実行の続きを無視させる)、通信エラーの失敗を返す。
// 打ち切りは実行の完了を待つ間だけ呼ぶ(完了したら上限の登録を取り消す)ため、実行中かと世代は確かめない。
export function expireSignOut(flow: SessionEndFlow): SignOutStep {
  return {
    state: { running: false, generation: flow.generation + 1 },
    result: { kind: "failed", failure: UNREACHABLE },
  };
}

// ページ全体を置き換える先を返す(置き換えないときはnull)。状態は変えない。
// 同じ喪失が重ねて届いても、同じ場所から同じ先を作るので、同じ置き換えになる。
// サインアウトの実行中は置き換えない(サインアウトの判定に委ねる)。
export function leave(
  flow: SessionEndFlow,
  destination: string,
): string | null {
  return flow.running ? null : destination;
}
