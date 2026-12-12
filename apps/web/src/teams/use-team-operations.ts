"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useOperation } from "@/action";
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

// 画面の操作の状態。開いているダイアログ、失敗の文言、処理中を持つ。同じ画面の操作は重ねて送らず、画面を離れた後に届いた結果は使わない(`useOperation`)。
// 失敗は、次の操作を始めるときと、ダイアログを開く・閉じるときに消す。
export function useTeamOperations<Dialog>(reload: () => void) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const operation = useOperation<TeamOperation, string>();
  const { failure, setFailure } = operation;
  const textOf = useFailureText();

  // `leave`は画面を移る操作の移り方で、成功したときは読み直さずに移り、移るまで処理中のままにする(処理中は、操作の部品を押せない)。
  // ほかの成功と全ての失敗の後は、画面のデータを読み直す。
  async function run<T>(
    name: TeamOperation,
    send: () => Promise<TeamResult<T>>,
    leave?: (data: T) => void,
  ) {
    const result = await operation.run(
      name,
      send,
      (sent) => (sent.status === "ok" ? null : textOf(name, sent.status)),
      (sent) => sent.status === "ok" && leave !== undefined,
    );
    if (result === undefined) return;
    if (result.status === "ok") {
      setDialog(null);
      if (leave) return leave(result.data);
    }
    reload();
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
