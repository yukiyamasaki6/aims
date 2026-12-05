"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { isCancelRefusal } from "../domain/round-members";
import type { RoundOwner } from "../domain/scorecard-types";
import { ShareSettings } from "./round-share-settings";
import { ShooterBoard } from "./shooter-board";
import { type RoundMembersModel, useRoundMembers } from "./use-round-members";

type RoundMembersProps = {
  roundId: string;
  owners: RoundOwner[];
};

// 射手を登録の中身の高さは、見出し32pxと射手の4行(各40px)の合計にする。
// 画面が低くダイアログの上限(85vh)に収まらないときは、上下の余白と枠線の34pxを引いた高さに縮め、ダイアログ全体でなく列の中でスクロールする。
const REGISTER_CLASS = "flex h-48 max-h-[calc(85vh-34px)] flex-col gap-2";
// ラウンド共有の中身の高さは、画面の高さの段階ごとの整数pxである。入らない分は、中でスクロールする。
const SHARE_CLASS =
  "flex h-[202px] flex-col gap-2 [@media(min-height:400px)]:h-[300px] [@media(min-height:512px)]:h-[398px] [@media(min-height:640px)]:h-[496px]";

// 所有者のダイアログの開閉。入口(共有のボタン、射手の選択欄の「射手を登録」)で1つのダイアログを開く。
export function useMembersDialog() {
  const [open, setOpen] = useState(false);
  return { open, openDialog: () => setOpen(true), onOpenChange: setOpen };
}

// 所有者のダイアログ(射手を登録)。開くたびに本体を作り直し、ラウンドとチームのメンバーを取り直す。
export function RoundMembersDialog({
  open,
  onOpenChange,
  ...props
}: RoundMembersProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // タグのドラッグ中は、Escはドラッグの中止だけにし、矢印キーはドラッグの移動に届ける(共通のダイアログ部品は、矢印キーの伝播を止める)。
  const draggingRef = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (draggingRef.current && details.reason === "escape-key") {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        data-testid="round-members-dialog"
        onKeyDown={(event) => {
          if (draggingRef.current) event.preventBaseUIHandler();
        }}
      >
        <RoundMembersBody {...props} draggingRef={draggingRef} />
      </DialogContent>
    </Dialog>
  );
}

function RoundMembersBody({
  roundId,
  owners,
  draggingRef,
}: RoundMembersProps & { draggingRef: RefObject<boolean> }) {
  const t = useTranslations("rounds");
  const model = useRoundMembers(roundId);
  const [sharing, setSharing] = useState(false);
  // ラウンド共有で選んだチーム。閉じて開き直しても保つ。undefinedは選んでいない。
  const [teamId, setTeamId] = useState<string | null>();
  const addRef = useRef<HTMLButtonElement>(null);
  function changeSharing(next: boolean) {
    model.clearFailure();
    setSharing(next);
  }
  return (
    <div className="flex flex-col gap-2">
      <div className={REGISTER_CLASS}>
        <DialogTitle className="sr-only">{t("membersTitle")}</DialogTitle>
        <ShooterBoard
          model={model}
          owners={owners}
          draggingRef={draggingRef}
          addRef={addRef}
          onAdd={() => changeSharing(true)}
        />
      </div>
      {/* 失敗は、上にあるダイアログで示す。 */}
      {!sharing && <MembersFailure model={model} />}
      <ShareDialog open={sharing} onOpenChange={changeSharing} addRef={addRef}>
        <div className={SHARE_CLASS}>
          <ShareSettings
            model={model}
            owners={owners}
            teamId={teamId}
            onTeamChange={setTeamId}
          />
        </div>
        <MembersFailure model={model} />
      </ShareDialog>
    </div>
  );
}

// 射手を登録に重ねて開くラウンド共有のダイアログ。背景かEscで閉じると射手を登録に戻る。
// 開いたらダイアログ自身へ(app/open-focus)、閉じたら「追加」へフォーカスを移す。
function ShareDialog({
  open,
  onOpenChange,
  addRef,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  addRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        nested
        data-testid="round-share-dialog"
        finalFocus={addRef}
      >
        <div className="flex flex-col gap-2">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

// 追加を取り消せない理由はダイアログの下部に、確認の無い操作のほかの失敗は重ねたダイアログで示す。
function MembersFailure({ model }: { model: RoundMembersModel }) {
  const t = useTranslations("rounds");
  const { failure, clearFailure } = model;
  const refused = failure !== null && isCancelRefusal(failure);
  return (
    <>
      {/* 理由は、次にタグを置くとき、次の操作を始めるとき、ラウンド共有の開閉と、ダイアログを閉じるときに消す。ドラッグの始まりでは消さない(ダイアログの高さが変わり、置き先が動くため)。 */}
      {refused && (
        <p
          // 低い画面でダイアログからはみ出す場合も、理由が見える位置までスクロールする。
          ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}
          role="alert"
          className="text-center text-destructive text-sm"
        >
          {t(`membersFailure.${failure}`)}
        </p>
      )}
      {/* 番号の変更、共有、共有の取り消しは確認の無い操作のため、失敗はダイアログで示す。 */}
      <Dialog
        open={failure !== null && !refused}
        onOpenChange={(next) => {
          if (!next) clearFailure();
        }}
      >
        <DialogContent nested>
          <div className="flex flex-col gap-4">
            <p className="text-sm" role="alert">
              {failure && !refused && t(`membersFailure.${failure}`)}
            </p>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={clearFailure}>
                {t("membersClose")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
