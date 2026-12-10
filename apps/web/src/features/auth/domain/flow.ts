import type { AuthCodeError } from "./auth-code";
import type { AuthFailureKind } from "./auth-failure";
import type { CaptchaError } from "./captcha-token";
import type { EmailError } from "./email-address";

// 操作の流れ(集約)が共通に使う型。各操作の集約が、同じ形の命令の結果を返す。

// コード欄の誤りの種類。required: 未入力。expiredOrInvalid: 認証サービスが誤りまたは期限切れとした。
type CodeFieldError = AuthCodeError | "expiredOrInvalid";

// 欄ごとの入力の誤りの種類。欄の名前ごとに、その欄で起きる誤りの種類が決まる。
export type FieldErrorKinds = {
  email: EmailError;
  code: CodeFieldError;
  currentCode: CodeFieldError;
  newCode: CodeFieldError;
  captcha: CaptchaError;
};

// 欄ごとのエラー。キーは欄の名前、値は誤りの種類。
export type FieldErrors<Field extends keyof FieldErrorKinds> = {
  readonly [F in Field]?: FieldErrorKinds[F];
};

// 操作の開始の結果。命令を受けた後の状態(state)と、認証サービスへ頼む内容(request)を持つ。
// - 開始する: 実行中の状態と、request。
// - 開始しない(request が null): 実行中のときは、状態は受けたまま(副作用なし)。入力に不備があるときは、不備を示す状態(error・fieldErrors)。
export type Start<State, Request> = {
  readonly state: State;
  readonly request: Request | null;
};

// 開始の後の命令の結果。新しい状態と、命令の結果。
export type Step<State, Result> = {
  readonly state: State;
  readonly result: Result;
};

// メール確認コードを送り、確かめる操作の集約が共有する状態。
// pending: 実行中の操作。awaitingCheck: チェック未完了のまま押された操作が、トークンを待っている(実行中のまま)。
export type OperationFlow = {
  readonly captchaToken: string | null;
  readonly pending: string | null;
  readonly awaitingCheck: boolean;
  readonly fieldErrors: object;
  readonly error: AuthFailureKind | null;
};

// 入力の検証の結果。不備があれば欄ごとのエラー、無ければ認証サービスへ頼む内容。
export type Checked<Errors, Request> =
  | { readonly ok: false; readonly fieldErrors: Errors }
  | { readonly ok: true; readonly request: Request };

// 操作の開始の規則。判定の順序は、実行中(待ち以外) → 入力の判定 → オフラインの判定 → チェックの判定(チェックを要する操作だけ)。
// - 実行中の操作が無いか、同じ操作がチェックを待っているときだけ開始できる。待ちの間は、トークンが無い再押下では何も変えず、トークンが届いた後の開始は通常の開始と同じに進む。
// - 入力の不備は、検査できる全てを示す。入力に不備が無くオフラインなら、通信もトークンの消費もせず、オフラインを示す(チェックの状態によらず、待たない)。
// - 入力に不備もオフラインも無いとき、チェックが完了(または不要)なら操作を実行中にして依頼を返し、未完了なら依頼を返さず、操作を実行中の待ちにする。
// - 開始では以前のエラーを消す。実行中の間はエラーを持たない。
function begin<F extends OperationFlow, Request>(
  flow: F,
  operation: NonNullable<F["pending"]>,
  offline: boolean,
  waiting: boolean,
  check: () => Checked<F["fieldErrors"], Request>,
): Start<F, Request> {
  const resuming = flow.awaitingCheck && flow.pending === operation;
  if (flow.pending !== null && (!resuming || waiting)) {
    return { state: flow, request: null };
  }
  const idle = { ...flow, pending: null, awaitingCheck: false };
  const checked = check();
  if (!checked.ok) {
    return {
      state: { ...idle, error: null, fieldErrors: checked.fieldErrors },
      request: null,
    };
  }
  if (offline) {
    return {
      state: { ...idle, error: "offline", fieldErrors: {} },
      request: null,
    };
  }
  const running = { ...idle, error: null, fieldErrors: {}, pending: operation };
  return waiting
    ? { state: { ...running, awaitingCheck: true }, request: null }
    : { state: running, request: checked.request };
}

// チェックを要しない操作(確認、メールアドレス変更の要求)の開始。
export function beginOperation<F extends OperationFlow, Request>(
  flow: F,
  operation: NonNullable<F["pending"]>,
  offline: boolean,
  check: () => Checked<F["fieldErrors"], Request>,
): Start<F, Request> {
  return begin(flow, operation, offline, false, check);
}

// チェックを要する操作(コードの送付と再送)の開始。依頼には、完了したチェックのトークンを付ける。
export function beginCheckedOperation<F extends OperationFlow, Request>(
  flow: F,
  operation: NonNullable<F["pending"]>,
  offline: boolean,
  check: () => Checked<F["fieldErrors"], Request>,
): Start<F, Request & { captchaToken: string }> {
  const token = flow.captchaToken;
  const started = begin(flow, operation, offline, token === null, check);
  return {
    state: started.state,
    request:
      started.request && token !== null
        ? { ...started.request, captchaToken: token }
        : null,
  };
}
