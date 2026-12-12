"use client";

import { useTranslations } from "next-intl";
import { Button, Dialog, DialogContent, DialogTitle } from "@/ui";
import type { RoundOwner } from "../rules";
import { ShooterBoard } from "./shooter-board";
import {
  type RoundMembersModel,
  useRoundMembers,
} from "./use-member-operations";

type RoundMembersProps = {
  roundId: string;
  owners: RoundOwner[];
};

// 射手を登録の中身の高さは、見出し32pxと射手の4行(各40px)の合計にする。
const REGISTER_CLASS = "flex h-48 flex-col gap-2";

// 所有者のダイアログ(射手を登録)。開くたびに本体を作り直し、ラウンドを取り直す。開閉の状態は、開く画面(詳細)が持つ。
// `owners`は、開いている画面が表示しているラウンドの所有者で、操作の後の取り直しで変わると、画面が渡し直す。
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
  return (
    <div className="flex flex-col gap-2">
      <div className={REGISTER_CLASS}>
        <DialogTitle className="sr-only">{t("membersTitle")}</DialogTitle>
        <ShooterBoard model={model} owners={owners} />
      </div>
      {/* 失敗は、このダイアログに重ねて示す。 */}
      <MembersFailure model={model} />
    </div>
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
