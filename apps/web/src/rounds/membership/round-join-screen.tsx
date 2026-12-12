"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense } from "react";
import {
  JoinBody,
  JoinFlow,
  normalizeInviteCode,
  TargetRow,
} from "@/invitation";
import { NameRequired } from "@/profile";
import { INVITE_PARAM, ROUNDS_PATH, roundPath } from "@/routes";
import {
  AppLink,
  BACK_CONTROL_CLASS,
  BackIcon,
  ScreenFrame,
  useAppFollow,
} from "@/shell";
import { buttonVariants, cn, RowList } from "@/ui";
import type { RoundInvitation } from "./member-queries";
import { useMembership } from "./membership-context";

// 参加の前に示す、ラウンドの名前、日付、所有者の名前。
function RoundTarget({ round }: { round: RoundInvitation }) {
  const t = useTranslations("rounds");
  return (
    <div className="flex flex-col gap-4">
      <RowList>
        <TargetRow label={t("roundName")}>
          {round.name || (
            <span className="text-muted-foreground">{t("joinNoName")}</span>
          )}
        </TargetRow>
        <TargetRow label={t("joinTargetDate")}>{round.date}</TargetRow>
        <TargetRow label={t("joinTargetOwners")}>
          {round.ownerNames.join(t("historyOwnerSeparator"))}
        </TargetRow>
      </RowList>
      <p className="text-balance text-center text-muted-foreground text-sm">
        {t("joinNote")}
      </p>
    </div>
  );
}

// 招待のURLのコードのラウンドを確かめて参加する。ユーザー名が無ければ、先に名前を決める。
function RoundJoin() {
  const t = useTranslations("rounds");
  const membership = useMembership();
  const follow = useAppFollow();
  const code = normalizeInviteCode(useSearchParams().get(INVITE_PARAM) ?? "");
  return (
    <NameRequired description={t("nameSetupForJoin")}>
      <JoinFlow
        key={code}
        code={code}
        lookup={membership.lookupInvite}
        join={membership.join}
        whenOnline={membership.whenOnline}
        // 戻る操作で参加の画面に戻らないように、置き換えて移る。
        onJoined={(roundId) =>
          follow?.(roundPath(roundId, undefined, true), true)
        }
        exit={
          <AppLink
            href={ROUNDS_PATH}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {t("toHome")}
          </AppLink>
        }
      >
        {(round) => <RoundTarget round={round} />}
      </JoinFlow>
    </NameRequired>
  );
}

export function RoundJoinScreen() {
  const t = useTranslations("rounds");
  return (
    <ScreenFrame
      leading={
        <AppLink href={ROUNDS_PATH} className={BACK_CONTROL_CLASS}>
          <BackIcon />
          <span className="sr-only">{t("back")}</span>
        </AppLink>
      }
      title={t("joinRound")}
    >
      <JoinBody>
        {/* URLのクエリは、静的な枠の描画では読めない。 */}
        <Suspense>
          <RoundJoin />
        </Suspense>
      </JoinBody>
    </ScreenFrame>
  );
}
