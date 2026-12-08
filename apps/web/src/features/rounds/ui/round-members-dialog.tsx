"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { FetchState } from "@/components/fetch-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="round-members-dialog">
        <RoundMembersBody {...props} />
      </DialogContent>
    </Dialog>
  );
}

function RoundMembersBody({ roundId, owners }: RoundMembersProps) {
  const t = useTranslations("rounds");
  const model = useRoundMembers(roundId);
  const [sharing, setSharing] = useState(false);
  // ラウンド共有で選んだチーム。閉じて開き直しても保つ。undefinedは選んでいない。
  const [teamId, setTeamId] = useState<string | null>();
  function changeSharing(next: boolean) {
    model.clearFailure();
    setSharing(next);
  }
  return (
    <div className="flex flex-col gap-2">
      <div className={REGISTER_CLASS}>
        <DialogTitle className="sr-only">{t("membersTitle")}</DialogTitle>
        {model.stale ? (
          <FetchState
            view={{ status: "error" }}
            onRetry={model.retry}
            loading={null}
          />
        ) : (
          <ShooterBoard
            model={model}
            owners={owners}
            onAdd={() => changeSharing(true)}
          />
        )}
      </div>
      {/* 失敗は、一番上にあるダイアログに重ねて示す。 */}
      {!sharing && <MembersFailure model={model} />}
      <ShareDialog open={sharing} onOpenChange={changeSharing}>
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
function ShareDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent nested data-testid="round-share-dialog">
        <div className="flex flex-col gap-2">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

// 操作の失敗を、重ねたダイアログで示す。
function MembersFailure({ model }: { model: RoundMembersModel }) {
  const t = useTranslations("rounds");
  const { failure, clearFailure } = model;
  return (
    // 開くのは失敗を示すときだけなので、開閉の知らせは閉じることである。
    <Dialog open={failure !== null} onOpenChange={clearFailure}>
      <DialogContent nested>
        <div className="flex flex-col gap-4">
          <p className="text-sm" role="alert">
            {failure && t(`membersFailure.${failure}`)}
          </p>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={clearFailure}>
              {t("membersClose")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
