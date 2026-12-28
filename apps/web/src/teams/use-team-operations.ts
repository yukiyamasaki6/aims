"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useHeldChanges, useOperation } from "@/ui";
import {
  type MemberChange,
  type TeamFailure,
  type TeamOperation,
  type TeamResult,
  type TeamView,
  teamWithChange,
} from "./team";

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

// 画面の操作の状態と、送ったメンバーへの変更を読み込んだ値(`loaded`)に重ねた`view`。
// 確認ダイアログの操作は、開いているダイアログ、失敗の文言、処理中を持つ。処理中は操作の部品を押せない(`useOperation`)。失敗は、次の操作を始めるときと、ダイアログを開く・閉じるときに消す。
// 確認の無い操作は、ほかの操作を止めず、失敗を`notices`に届いた順に足す。
export function useTeamOperations<Dialog>(
  loaded: TeamView | null,
  reload: () => void,
) {
  const { changes, hold } = useHeldChanges<MemberChange>(loaded);
  const [notices, setNotices] = useState<string[]>([]);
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
    if (result.status === "ok") {
      setDialog(null);
      if (leave) return leave(result.data);
    }
    reload();
  }

  const notify = (text: string) => setNotices((all) => [...all, text]);

  // 送った時点で`view`に反映し、効かなければ戻す。
  // 効いた変更は次に届く読み直しで外れるので、読み直しを始めてから結果を返す。
  const changeMember = (
    name: TeamOperation,
    change: MemberChange,
    send: () => Promise<TeamResult>,
  ) =>
    hold(change, async () => {
      const { status } = await send();
      if (status !== "ok") notify(textOf(name, status));
      reload();
      return status === "ok";
    });

  const openDialog = (next: Dialog) => {
    setFailure(null);
    setDialog(next);
  };
  const closeDialog = () => {
    setFailure(null);
    setDialog(null);
  };

  return {
    view: loaded && {
      ...loaded,
      team: changes.reduce(teamWithChange, loaded.team),
    },
    notices,
    notify,
    clearNotices: () => setNotices([]),
    changeMember,
    dialog,
    failure,
    busy: operation.pending !== null,
    run,
    openDialog,
    closeDialog,
  };
}
