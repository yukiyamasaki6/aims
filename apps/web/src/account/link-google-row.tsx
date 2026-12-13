"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { AccountSummary, AuthFailureKind } from "@/session";
import {
  BlockingConfirmDialog,
  BusyButton,
  RowContent,
  useOperation,
} from "@/ui";
import type { GoogleReturn } from "./google-return";
import type { LinkGoogle } from "./link-google";
import { useAuthTexts } from "./use-auth-texts";

// 設定の「Google認証」の行。行全体が「追加」か「解除」のボタン(行の名、Googleのメールアドレス、操作の文言)で、解除の確認と、行の下の失敗の理由を持つ。
// google: 端末のアカウントの概要の記録の、行に示すGoogleの手段(結び付いていなければnull)。
// takeReturn: 入口が読み込み時に読んだ追加の戻りを取り出す(2回目からはnull)。
// マウント時に、戻りの処理か、オンラインのときの読み直しを行う。
export function LinkGoogleRow({
  linkGoogle,
  google,
  takeReturn,
}: {
  linkGoogle: LinkGoogle;
  google: AccountSummary["google"];
  takeReturn: () => GoogleReturn | null;
}) {
  const operation = useOperation<"adding" | "removing", AuthFailureKind>();
  const [confirming, setConfirming] = useState(false);
  const t = useTranslations("auth");
  const tSettings = useTranslations("settings");
  const texts = useAuthTexts();
  const adding = operation.pending === "adding";

  // 行を開いたとき1回だけ、戻りの処理か読み直しを行う。
  // biome-ignore lint/correctness/useExhaustiveDependencies: マウント時に1回だけ呼ぶ(戻りは取り出すと消える)。
  useEffect(() => {
    const googleReturn = takeReturn();
    if (googleReturn === null) void linkGoogle.refresh();
    else
      void operation.run(
        "adding",
        () => linkGoogle.handleReturn(googleReturn),
        (failure) => failure,
      );
  }, []);

  function add() {
    // 成功では、Googleの画面へ移るまで処理中を保つ(bfcacheで戻ったときは`useOperation`が解く)。
    void operation.run(
      "adding",
      linkGoogle.start,
      (failure) => failure,
      (failure) => failure === null,
    );
  }

  async function remove(identityId: string) {
    const failure = await operation.run(
      "removing",
      () => linkGoogle.remove({ identityId }),
      (failed) => failed,
    );
    // 失敗では確認を開いたままにし、確認のボタンの下に示す。
    if (failure === null) setConfirming(false);
  }

  function changeConfirming(open: boolean) {
    // 確認を閉じるとき、確認の失敗を行の下へ残さない。
    if (!open) operation.setFailure(null);
    setConfirming(open);
  }

  const message = texts.failure(operation.failure);
  return (
    <>
      <BusyButton
        type="button"
        variant="ghost"
        size="row"
        busy={adding}
        spinner={false}
        onClick={
          google === null
            ? add
            : () => {
                operation.setFailure(null);
                setConfirming(true);
              }
        }
      >
        <RowContent
          name={tSettings("googleRow")}
          value={google?.email ?? ""}
          action={
            <>
              {adding && <Loader2 className="size-3.5 animate-spin" />}
              {google === null ? t("linkGoogleAdd") : t("linkGoogleRemove")}
            </>
          }
        />
      </BusyButton>
      {/* 失敗の理由。行のボタンの外の下に足し、操作の範囲に含めない。知らせ(成功、取り消し)は出さない。 */}
      {message && !confirming && (
        <p className="px-3 pb-2 text-destructive text-sm">{message}</p>
      )}
      <BlockingConfirmDialog
        open={confirming}
        onOpenChange={changeConfirming}
        description={t("linkGoogleConfirm")}
        confirmLabel={t("linkGoogleRemove")}
        onConfirm={() => google && void remove(google.id)}
        busy={operation.pending === "removing"}
        error={message}
        nested
      />
    </>
  );
}
