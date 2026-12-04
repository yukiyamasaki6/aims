"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { isCancelRefusal } from "../domain/round-members";
import type { RoundOwner } from "../domain/scorecard-types";
import { ShareSettings } from "./round-share-settings";
import { ShooterBoard } from "./shooter-board";
import { useRoundMembers } from "./use-round-members";

type RoundMembersProps = {
  roundId: string;
  owners: RoundOwner[];
};

// 所有者のダイアログの画面。射手を登録と、共有設定。
type Screen = "register" | "share";

// どちらの画面も同じ高さで、画面の高さの段階ごとの整数pxである。中身が入らない分は、画面の中でスクロールする。
const SCREEN_CLASS =
  "flex h-[202px] flex-col gap-2 [@media(min-height:400px)]:h-[300px] [@media(min-height:512px)]:h-[398px] [@media(min-height:640px)]:h-[496px]";

// 所有者のダイアログの開閉。入口(共有のボタン、射手の選択欄の「射手を登録」)で1つのダイアログを開く。
export function useMembersDialog() {
  const [open, setOpen] = useState(false);
  return { open, openDialog: () => setOpen(true), onOpenChange: setOpen };
}

// 所有者のダイアログ。開くたびに本体を作り直して射手を登録の画面にし、ラウンドとチームのメンバーを取り直す。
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

// 画面を切り替えるボタンは切り替えると消えるため、切り替えた先の対になるボタンへフォーカスを移す。開いた直後は移さない(app/open-focus)。
function useScreen(onSwitch: () => void) {
  const [screen, setScreen] = useState<Screen>("register");
  const switched = useRef(false);
  // 同じ関数を保ち、ボタンが現れたときだけ呼ばれるようにする。
  const focusOnSwitch = useCallback((node: HTMLElement | null) => {
    if (switched.current) node?.focus();
  }, []);
  return {
    screen,
    focusOnSwitch,
    show(next: Screen) {
      switched.current = true;
      onSwitch();
      setScreen(next);
    },
  };
}

function RoundMembersBody({
  roundId,
  owners,
  draggingRef,
}: RoundMembersProps & { draggingRef: RefObject<boolean> }) {
  const t = useTranslations("rounds");
  const model = useRoundMembers(roundId);
  const { failure, clearFailure } = model;
  const { screen, focusOnSwitch, show } = useScreen(clearFailure);
  // 共有設定で選んだチーム。画面を切り替えても保つ。undefinedは選んでいない。
  const [teamId, setTeamId] = useState<string | null>();
  // 追加を取り消せない理由はダイアログの下部に、確認の無い操作のほかの失敗はダイアログで示す。
  const refused = failure !== null && isCancelRefusal(failure);
  return (
    <div className="flex flex-col gap-2">
      <div className={SCREEN_CLASS}>
        {screen === "register" ? (
          <>
            <div className="flex h-8 shrink-0 items-center">
              <DialogTitle className="font-semibold">
                {t("membersTitle")}
              </DialogTitle>
            </div>
            <ShooterBoard
              model={model}
              owners={owners}
              draggingRef={draggingRef}
              addRef={focusOnSwitch}
              onAdd={() => show("share")}
            />
          </>
        ) : (
          <ShareSettings
            model={model}
            owners={owners}
            teamId={teamId}
            onTeamChange={setTeamId}
            backRef={focusOnSwitch}
            onBack={() => show("register")}
          />
        )}
      </div>
      {/* 理由は、次にタグを置くとき、次の操作を始めるとき、画面の切り替えと、ダイアログを閉じるときに消す。ドラッグの始まりでは消さない(ダイアログの高さが変わり、置き先が動くため)。 */}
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
    </div>
  );
}
