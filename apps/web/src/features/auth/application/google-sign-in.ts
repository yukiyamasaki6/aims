import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { SIGN_IN_PATH } from "@/routes";
import type { AuthFailure } from "../domain/auth-failure";
import { destinationOf } from "../domain/auth-routes";
import { googleReturnOf, withoutGoogleReturn } from "../domain/google-return";
import {
  beginGoogleReturn,
  beginGoogleSignIn,
  type GoogleSignInEvent,
  type GoogleSignInFlow,
} from "../domain/google-sign-in-flow";
import { type CallResult, failureOf } from "./call-result";
import type { ScreenView } from "./screen-view";

// 認証サービスにGoogleでのサインインを頼む。例外は投げず、結果は値で返す。
// startGoogleSignIn: Googleの画面へ移す(移った後は結果を受け取らない)。失敗(検証子を保存できないなど)は値で返す。returnPathは今のオリジンからの戻り先。
// exchangeGoogleCode: 戻りの`code`をセッションに交換する。成功のSIGNED_INが端末の識別情報と手段を書く。
export type GoogleSignInAuthenticator = {
  startGoogleSignIn(request: { returnPath: string }): Promise<CallResult>;
  exchangeGoogleCode(code: string): Promise<CallResult>;
};

type GoogleSignInView = ScreenView<GoogleSignInFlow, GoogleSignInEvent>;

// サインインとサインアップが共有する、Googleでの認証の手続き。
export type GoogleSignIn = {
  // 押下。オフラインなら示して留まり、そうでなければGoogleの画面へ移す。
  start(input: { returnPath: string }, view: GoogleSignInView): Promise<void>;
  // サインイン画面の読み込み後に1回呼ぶ。今のURLが戻りなら、戻りを外し、`code`を交換して遷移するか、理由を示す。
  // destination: 遷移元の値(検証していない値で、無ければnull)。検証は経路の規則で行う。search: 今のURLのクエリ(`location.search`の形)。
  resume(
    input: { destination: string | null; search: string },
    view: GoogleSignInView,
  ): Promise<void>;
};

// 開始・交換・戻りの失敗は、理由によらず同じ種類で示す。
const GOOGLE_AUTH_FAILED: AuthFailure = { kind: "google_auth_failed" };

export function createGoogleSignIn({
  authenticator,
  pageNavigation,
  connectivity,
}: {
  authenticator: GoogleSignInAuthenticator;
  pageNavigation: Pick<PageNavigation, "replace" | "loadReplacing">;
  connectivity: Pick<Connectivity, "isOffline">;
}): GoogleSignIn {
  function show(view: GoogleSignInView, failure: AuthFailure) {
    view.dispatch({ type: "failed", failure });
  }

  return {
    async start(input, view) {
      // 送信の直前に1回だけ読む(購読しない)。判定は集約が行う。
      const offline = connectivity.isOffline();
      if (!view.begin((flow) => beginGoogleSignIn(flow, { offline }))) return;
      // 成功では、SDKがGoogleの画面へ移す。実行中は解除しない(移る前の再押下で、確認用の値が別の開始のものに置き換わるため)。bfcacheで戻ったときは画面が解く。
      const failure = failureOf(
        await authenticator.startGoogleSignIn({ returnPath: input.returnPath }),
      );
      if (failure) show(view, GOOGLE_AUTH_FAILED);
    },
    async resume(input, view) {
      const googleReturn = googleReturnOf(input.search);
      if (googleReturn === null) return;
      // 再読み込みで同じ戻りを繰り返さないよう、先に戻りを外す(ハッシュも外す)。
      pageNavigation.replace(SIGN_IN_PATH + withoutGoogleReturn(input.search));
      // 取り消し・拒否は、何も示さない(失敗の種類も作らない)。
      if (googleReturn.kind === "cancelled") return;
      // 追加専用の戻り(taken)はサインインでは起こらないため、その他の失敗と同じに扱う。
      if (googleReturn.kind === "failed" || googleReturn.kind === "taken") {
        show(view, GOOGLE_AUTH_FAILED);
        return;
      }
      view.begin(beginGoogleReturn);
      const failure = failureOf(
        await authenticator.exchangeGoogleCode(googleReturn.code),
      );
      // 画面を離れた後は、表示も遷移もしない。
      if (!view.isMounted()) return;
      if (failure) {
        view.dispatch({ type: "failed", failure: GOOGLE_AUTH_FAILED });
        return;
      }
      // 成功時は実行中を解除しない。遷移が終わるまでの再押下を防ぐため。
      pageNavigation.loadReplacing(destinationOf(input.destination));
    },
  };
}
