"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import type { AccountSummary } from "@/session";
import { BlockingConfirmDialog, BusyButton, RowContent } from "@/ui";
import type { GoogleReturn } from "./google-return";
import type { LinkGoogle } from "./link-google";
import {
  initialLinkGoogleFlow,
  type LinkGoogleFlow,
  linkGoogleReducer,
} from "./link-google-flow";
import { useAuthTexts } from "./use-auth-texts";
import { usePageRestore } from "./use-page-restore";
import { useScreenView } from "./use-screen-view";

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
  const { state, view } = useScreenView(
    linkGoogleReducer,
    initialLinkGoogleFlow,
  );
  const t = useTranslations("auth");
  const tSettings = useTranslations("settings");
  const { dispatch } = view;
  const adding = state.pending === "adding";
  // 行を開いたとき1回だけ、戻りの処理か読み直しを行う。
  // biome-ignore lint/correctness/useExhaustiveDependencies: マウント時に1回だけ呼ぶ(戻りは取り出すと消える)。
  useEffect(() => {
    void linkGoogle.load(view, takeReturn());
  }, []);
  usePageRestore(() => dispatch({ type: "restored" }));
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
            ? () => void linkGoogle.start(view)
            : () => dispatch({ type: "confirmRequested" })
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
      <RowMessage flow={state} />
      <BlockingConfirmDialog
        open={state.confirming}
        onOpenChange={(open) => {
          if (!open) dispatch({ type: "confirmCancelled" });
        }}
        description={t("linkGoogleConfirm")}
        confirmLabel={t("linkGoogleRemove")}
        onConfirm={() =>
          google && void linkGoogle.remove({ identityId: google.id }, view)
        }
        busy={state.pending === "removing"}
        error={null}
        nested
      />
    </>
  );
}

// 失敗の理由。行のボタンの外の下に足し、操作の範囲に含めない。知らせ(成功、取り消し)は出さない。
function RowMessage({ flow }: { flow: LinkGoogleFlow }) {
  const texts = useAuthTexts();
  const message = texts.failure(flow.error);
  if (!message) return null;
  return <p className="px-3 pb-2 text-destructive text-sm">{message}</p>;
}
