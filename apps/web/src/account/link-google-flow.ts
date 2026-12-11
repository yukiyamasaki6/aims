import type { AuthFailureKind } from "@/session";
import type { Start } from "./flow";

// 設定の「Google認証」の行の流れ。操作中(追加、解除)と確認中の排他、開始の判定(実行中 → オフライン)、失敗の種類を守る集約。
// チェックのトークンを持たない(OAuthと解除は認証サービスのチェックの対象外)。行に示すGoogleの手段は持たず、端末のアカウントの概要の記録から読む。

export type LinkGoogleFlow = {
  // adding: Googleの画面への移動中、または戻りの処理中。removing: 解除中。
  readonly pending: "adding" | "removing" | null;
  // 解除の確認ダイアログを開いている。
  readonly confirming: boolean;
  readonly error: AuthFailureKind | null;
};

export const initialLinkGoogleFlow: LinkGoogleFlow = {
  pending: null,
  confirming: false,
  error: null,
};

// 追加の開始の命令。判定の順序は、実行中 → オフライン。
// 実行中なら開始しない。オフラインなら、通信せず、オフラインを示す。開始では以前のエラーを消す。
export function beginAddGoogle(
  flow: LinkGoogleFlow,
  input: { offline: boolean },
): Start<LinkGoogleFlow, true> {
  if (flow.pending !== null) {
    return { state: flow, request: null };
  }
  if (input.offline) {
    return {
      state: { ...flow, error: "offline" },
      request: null,
    };
  }
  return {
    state: { ...flow, pending: "adding", error: null },
    request: true,
  };
}

// 戻りの処理の開始(行を開いた直後で、実行中の操作は無い)。
export function beginGoogleLinkReturn(
  flow: LinkGoogleFlow,
): Start<LinkGoogleFlow, true> {
  return {
    state: { ...flow, pending: "adding", error: null },
    request: true,
  };
}

// 解除の開始の命令(確認の後)。判定の順序は、実行中 → オフライン。オフラインでは、確認を閉じてオフラインを示す。
export function beginRemoveGoogle(
  flow: LinkGoogleFlow,
  input: { offline: boolean },
): Start<LinkGoogleFlow, true> {
  if (flow.pending !== null) {
    return { state: flow, request: null };
  }
  if (input.offline) {
    return {
      state: { ...flow, confirming: false, error: "offline" },
      request: null,
    };
  }
  return {
    state: { ...flow, pending: "removing", error: null },
    request: true,
  };
}

// 画面で起きた事実。開始の命令は含まない(begin*)。
// confirmRequested: 「解除」の押下。実行中でないときだけ確認を開く。confirmCancelled: 確認を閉じた(解除中は閉じない)。
// finished: 操作の終わり。失敗の種類を反映し、実行中と確認を解く。
// restored: bfcacheで戻り、移る前の追加の実行中が復元された。実行中を解く。
export type LinkGoogleEvent =
  | { type: "confirmRequested" }
  | { type: "confirmCancelled" }
  | { type: "finished"; failure: AuthFailureKind | null }
  | { type: "restored" };

export function linkGoogleReducer(
  flow: LinkGoogleFlow,
  event: LinkGoogleEvent,
): LinkGoogleFlow {
  switch (event.type) {
    case "confirmRequested":
      return flow.pending === null
        ? { ...flow, confirming: true, error: null }
        : flow;
    case "confirmCancelled":
      return flow.pending === "removing"
        ? flow
        : { ...flow, confirming: false };
    case "finished":
      return {
        ...flow,
        pending: null,
        confirming: false,
        error: event.failure,
      };
    case "restored":
      return flow.pending === "adding" ? { ...flow, pending: null } : flow;
  }
}
