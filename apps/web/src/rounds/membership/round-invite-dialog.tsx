"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useOperation } from "@/action";
import {
  type InviteCode,
  InviteDialog,
  useInviteFailureText,
} from "@/invitation";
import { NameFirst } from "@/profile";
import { roundInvitePath } from "@/routes";
import { useFetchResult } from "@/ui";
import { ROUND_INVITE_PERIODS } from "./invite-periods";
import { type CodeOutcome, codeFailureOf } from "./member-outcome";
import { useMembership } from "./membership-context";

// ラウンドの招待のダイアログ(所有者だけが開く)。開くたびに招待コードを読む。発行にはユーザー名が要るので、開く前に`NameFirst`が決めさせる。
export function RoundInviteDialog({
  roundId,
  onClose,
}: {
  roundId: string;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <NameFirst description={t("nameSetupForInvite")} onCancel={onClose}>
      <InviteContent roundId={roundId} onClose={onClose} />
    </NameFirst>
  );
}

function InviteContent({
  roundId,
  onClose,
}: {
  roundId: string;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  const membership = useMembership();
  const fetched = useFetchResult(
    () => membership.loadCode(roundId),
    membership.whenOnline,
  );
  // 操作の応答から決めたコード。
  const [updated, setUpdated] = useState<{ data: InviteCode | null } | null>(
    null,
  );
  const { pending, failure, run } = useOperation<true, string>();
  const failureText = useInviteFailureText();
  const code = updated ? { status: "ok" as const, ...updated } : fetched.view;
  const retry = useCallback(() => {
    setUpdated(null);
    fetched.retry();
  }, [fetched.retry]);

  async function change(
    operation: "issue" | "invalidate",
    send: () => Promise<CodeOutcome>,
  ) {
    const outcome = await run(true, send, (sent) => {
      const failed = codeFailureOf(sent);
      return failed && failureText(operation, failed);
    });
    if (outcome?.code) setUpdated(outcome.code);
  }

  return (
    <InviteDialog
      title={t("invite")}
      description={t("inviteNote")}
      shareText={t("inviteShareText")}
      view={code}
      periods={ROUND_INVITE_PERIODS}
      onRetry={retry}
      pathOf={roundInvitePath}
      busy={pending !== null}
      failure={failure}
      // ラウンドの選択肢に無期限は無いので、秒数はnullにならない。
      onIssue={(seconds) =>
        void change("issue", () =>
          membership.issueCode(roundId, seconds as number),
        )
      }
      onDelete={() =>
        void change("invalidate", () => membership.deleteCode(roundId))
      }
      onClose={onClose}
    />
  );
}
