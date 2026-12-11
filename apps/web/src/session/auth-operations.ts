// 認証の操作の約束(型)と、誤りの型。実装は認証のSDKを知る`browser-authenticator.ts`の1つで、手続き(セッション、アカウントの手続き)は使う操作だけの型で受け取る。
import type { SignedInReader } from "@/action";
import type { AccountSummary } from "./account-summary";

// 認証の失敗の種類。サインイン(新規登録を含む)、メールアドレス変更、サインアウト、アカウント削除が使う。
// 利用者向けの文言は持たない。文言は、画面が種類ごとにキーで読む。種類を作るのは、認証サービスとDB関数のエラーを写す実装(拒否の種類、other)である。
// google_auth_failed: Googleでの認証(サインイン、追加)の開始・交換・戻りの失敗。google_unlink_failed: Googleの解除の失敗。google_link_taken: 追加するGoogleアカウントが別のアカウントで使われている。この3つは、手続きが作る。取り消しは、失敗の種類を作らない。
// soleTeamAdmin: 管理者が自分1人のチームがあるため、アカウントを削除できない。DB関数の拒否を写す。
// google_only_address: 「メールで続ける」のアドレスが、Googleの手段にだけ残るアドレスだった(認証サービスの`user_already_exists`)。認証の実装が写す。
// offline は、送信の前に端末のオフラインを判定した種類で、手続きだけが作る(送信していないため、認証サービスの応答からは作らない)。unreachable は、送信したが認証サービスに届かなかった種類で、届かなかったことを表す語はこれだけである。
export type AuthFailureKind =
  | "offline"
  | "unreachable"
  | "code_expired"
  | "rate_limited"
  | "captcha_failed"
  | "email_exists"
  | "same_email"
  | "google_auth_failed"
  | "google_unlink_failed"
  | "google_only_address"
  | "google_link_taken"
  | "soleTeamAdmin"
  | "other";

// 届かなかった、サインインしていない、認識している理由で拒否された、それ以外(認証サービスの文言は出さない)のどれか。
export type AuthFailure = { readonly kind: AuthFailureKind };

export const UNREACHABLE = { kind: "unreachable" } as const;

// 認証サービスへの頼みごとの結果。どの頼みごとも、この2つのどれかで返る(例外は投げない)。
// - accepted: 応答があり、受け付けられた。
// - failed: 成功ではなかった。拒否(応答があった)も、通信の断も、接続を得られない場合も含む。種類はfailureが持つ。
export type CallResult =
  | { readonly kind: "accepted" }
  | { readonly kind: "failed"; readonly failure: AuthFailure };

type Failed = Extract<CallResult, { kind: "failed" }>;

// 失敗として扱うときの値。受け付けられたらnull、失敗ならその失敗。
export function failureOf(result: CallResult): AuthFailure | null {
  return result.kind === "accepted" ? null : result.failure;
}

// サインインの変化の通知。端末の識別情報の記録、セッションの見張りが使う。
// signed-in: 利用者がいる(サインイン、起動時のセッションの復元)。signed-out: 利用者が消えた。
// summary: サインインの応答の利用者のアカウントの概要(メールアドレス、行に示すGoogleの手段)。起動時の復元ではnull(保存したセッションの利用者は古いことがあるため、記録を変えない)。
// 利用者がいないままの出来事(セッションが無い起動時、パスワードの再設定の途中など)と、トークンの更新は通知しない。
// トークンの更新を通知しないことで、取得の認証の拒否が起こす強制更新が、記録の取得を始め直さない。
export type SignInChange =
  | {
      readonly kind: "signed-in";
      readonly userId: string;
      readonly summary: AccountSummary | null;
    }
  | { readonly kind: "signed-out" };

// サインインの変化の購読。購読を解除する関数を返す。
// 例外: 接続を得られないときは同期に投げる(環境変数は本番で必ずあり、欠落は起動の不備である)。手続きは扱わない。
export type SignInChanges = {
  subscribe(listener: (change: SignInChange) => void): () => void;
};

// セッションが認証サービスに頼むこと。認証状態の変化の購読と、サインインの状態の読み取りに、この端末のサインアウトを足す。
// 読み取り(readSession)は、確かめられないとき(通信失敗、接続を得られない、呼び出しが投げた)はunknownを返し、例外は投げない。refreshが真なら、保存先のセッションの更新を強制して確かめる。
export type SessionAuthenticator = SignInChanges &
  SignedInReader & {
    // この端末のサインインだけを終える。認証サービスでセッションの失効が受け付けられたときだけ、保存先のセッションを削除する。受け付けられなかったときは保存先に触らず失敗を返す。
    signOutHere(): Promise<CallResult>;
    // 保存先のセッションを、認証サービスの応答に関わらず削除する。アカウント削除の完了用(削除済みの利用者のセッションを端末から消す)。
    discardHere(): Promise<CallResult>;
  };

export type CodeVerification = { readonly kind: "verified" } | Failed;

// メールの認証コードの送付と確認。
export type EmailOtpAuthenticator = {
  sendCode(request: {
    email: string;
    captchaToken: string;
    shouldCreateUser: boolean;
  }): Promise<CallResult>;
  verifyCode(request: {
    email: string;
    code: string;
  }): Promise<CodeVerification>;
};

export type CurrentAccountResult =
  | {
      readonly kind: "current";
      readonly userId: string;
      readonly email: string;
    }
  | Failed;

// アカウント削除が頼むこと。コードの送付と確認に、削除の対象(今の利用者のIDとメールアドレス)の読み取りを足す。
export type DeleteAccountAuthenticator = EmailOtpAuthenticator & {
  readCurrentAccount(): Promise<CurrentAccountResult>;
};

export type EmailChangeRequestResult =
  | { readonly kind: "accepted"; readonly currentEmail: string }
  | Failed;

// partial: 一方だけの確認が済んだ。completed: 両方が済み、変更が完了した。
export type EmailChangeConfirmResult =
  | { readonly kind: "partial" }
  | { readonly kind: "completed" }
  | Failed;

// 認証サービスに、サインイン済みの利用者のメールアドレスを、現在と新しいメールアドレスの2つの認証コードで変更させる。
// 例外は投げず、結果は値で返す。二重の確認は認証サービスが行う。
export type ChangeEmailAuthenticator = {
  // 変更を要求する。受け付けられたときは、応答の現在のメールアドレスを持つ。
  requestEmailChange(request: {
    newEmail: string;
  }): Promise<EmailChangeRequestResult>;
  // 欄のコードを、その欄のメールアドレスを付けて確認する。
  confirmEmailChange(request: {
    email: string;
    code: string;
  }): Promise<EmailChangeConfirmResult>;
  // 認証コードを再送する。emailは現在のメールアドレスで、両方のアドレスへ新しいコードが届く。
  resendEmailChangeCode(request: {
    email: string;
    captchaToken: string;
  }): Promise<CallResult>;
};

// startGoogleSignIn: Googleの画面へ移す(移った後は結果を受け取らない)。失敗(検証子を保存できないなど)は値で返す。returnPathは今のオリジンからの戻り先。
// exchangeGoogleCode: 戻りの`code`をセッションに交換する。成功のSIGNED_INが端末の識別情報と手段を書く。
export type GoogleSignInAuthenticator = {
  startGoogleSignIn(request: { returnPath: string }): Promise<CallResult>;
  exchangeGoogleCode(code: string): Promise<CallResult>;
};

// startGoogleLink: Googleアカウントの追加の画面へ移す。
// readAccount: 現在の利用者を認証サービスから読み直す(読めないときはnull)。unlinkGoogle: Googleの手段(identityId)を解除し、解除できたか(既に無いときを含む)を返す。
// 失敗の理由は、画面が区別しないため返さない。
export type LinkGoogleAuthenticator = {
  startGoogleLink(request: { returnPath: string }): Promise<CallResult>;
  readAccount(): Promise<AccountSummary | null>;
  unlinkGoogle(identityId: string): Promise<boolean>;
};

// 利用者のセッションで認証サービスに触る、全ての操作。
export type Authenticator = SessionAuthenticator &
  DeleteAccountAuthenticator &
  ChangeEmailAuthenticator &
  GoogleSignInAuthenticator &
  LinkGoogleAuthenticator;
