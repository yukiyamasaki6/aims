"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useOperation } from "@/ui";
import type { TeamFailure, TeamOperation, TeamResult } from "./team";

// 操作の失敗の文言を、失敗した操作と失敗の種類から決める。
export function useFailureText() {
  const t = useTranslations("teams");
  const shared = useTranslations("shared");
  return (operation: TeamOperation, failure: TeamFailure) => {
    if (failure === "offline") return shared("offline");
    const isSoleAdmin =
      failure === "sole-admin" &&
      (operation === "leaveTeam" || operation === "changeMemberRole");
    return isSoleAdmin
      ? t(`soleAdminFailure.${operation}`)
      : t(`operationFailure.${operation}`);
  };
}

// 画面の操作の状態。開いているダイアログ、失敗の文言、処理中を持つ。処理中は操作の部品を押せない(`useOperation`)。
// 失敗は、次の操作を始めるときと、ダイアログを開く・閉じるときに消す。
export function useTeamOperations<Dialog>(reload: () => void) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const operation = useOperation<TeamOperation, string>();
  const { failure, setFailure } = operation;
  const textOf = useFailureText();

  // `leave`は画面を移る操作の移り方で、移ったら真を返す。移るまでと移った後は処理中のままにし(処理中は、操作の部品を押せない)、読み直さない。
  // 移らなかった成功、ほかの成功と全ての失敗の後は、画面のデータを読み直す。
  async function run<T>(
    name: TeamOperation,
    send: () => Promise<TeamResult<T>>,
    leave?: (data: T) => Promise<boolean>,
  ) {
    const { result, moved } = await operation.run(
      name,
      async () => {
        const result = await send();
        const moved =
          result.status === "ok" &&
          leave !== undefined &&
          (await leave(result.data));
        return { result, moved };
      },
      ({ result }) =>
        result.status === "ok" ? null : textOf(name, result.status),
      ({ moved }) => moved,
    );
    if (result.status === "ok") setDialog(null);
    if (!moved) reload();
  }

  // `failureText`を渡すと、開くと同時にダイアログの中の失敗にする(管理者が自分1人のときの直接の拒否)。送らず、読み直さない。
  const openDialog = (next: Dialog, failureText?: string) => {
    setFailure(failureText ?? null);
    setDialog(next);
  };
  const closeDialog = () => {
    setFailure(null);
    setDialog(null);
  };

  return {
    dialog,
    failure,
    busy: operation.pending !== null,
    run,
    openDialog,
    closeDialog,
  };
}
