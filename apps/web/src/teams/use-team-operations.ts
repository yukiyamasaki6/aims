"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useOperation } from "@/action";
import type { TeamFailure, TeamOperation, TeamResult } from "./team";

// 操作の失敗の文言を、失敗した操作と失敗の種類から決める。
export function useFailureText() {
  const t = useTranslations("teams");
  return (operation: TeamOperation, failure: TeamFailure) => {
    if (failure === "offline") return t("offline");
    if (failure === "no-match") return t("noMatchFailure");
    const isSoleAdmin =
      failure === "sole-admin" &&
      (operation === "leaveTeam" || operation === "changeMemberRole");
    return isSoleAdmin
      ? t(`soleAdminFailure.${operation}`)
      : t(`operationFailure.${operation}`);
  };
}

// 失敗の文言と、出す場所。場所は、ダイアログ(`dialog`。確認の後の失敗と、確認の無い操作の失敗)、追加の画面の加入(`join`)・作成(`create`)の区画、画面の先頭(`top`。チームの名前の変更)のどれか。
export type FailurePlace = "top" | "dialog" | "join" | "create";
// `status`は、操作の結果の種類。直接の拒否など、結果の無い失敗には付けない。
export type OperationFailure = {
  text: string;
  place: FailurePlace;
  status?: TeamFailure;
};

// 画面の操作の状態。開いているダイアログ、失敗、処理中を持つ。同じ画面の操作は重ねて送らず、画面を離れた後に届いた結果は使わない(`useOperation`)。
// 失敗は、次の操作を始めるときと、ダイアログを開く・閉じるときに消す。
export function useTeamOperations<Dialog>(reload?: () => void) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const operation = useOperation<TeamOperation, OperationFailure>();
  const { failure, setFailure } = operation;
  const textOf = useFailureText();

  // `leave`は画面を移る操作の移り方で、成功したときは読み直さずに移り、移るまで処理中のままにする(処理中は、操作の部品を押せない)。
  // ほかの成功と全ての失敗の後は、`reload`があれば画面のデータを読み直す。`place`は失敗の文言を出す場所(省略時は画面の先頭)。
  async function run<T>(
    name: TeamOperation,
    send: () => Promise<TeamResult<T>>,
    leave?: (data: T) => void,
    place: FailurePlace = "top",
  ) {
    const result = await operation.run(
      name,
      send,
      (sent) =>
        sent.status === "ok"
          ? null
          : { text: textOf(name, sent.status), place, status: sent.status },
      (sent) => sent.status === "ok" && leave !== undefined,
    );
    if (result === undefined) return;
    if (result.status === "ok") {
      setDialog(null);
      if (leave) return leave(result.data);
    }
    reload?.();
  }

  // `failureText`を渡すと、開くと同時にダイアログの中の失敗にする(管理者が自分1人のときの直接の拒否)。送らず、読み直さない。
  const openDialog = (next: Dialog, failureText?: string) => {
    setFailure(
      failureText === undefined ? null : { text: failureText, place: "dialog" },
    );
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
