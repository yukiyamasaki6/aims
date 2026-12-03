"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMountedRef } from "@/hooks/use-mounted-ref";
import type { TeamFailure, TeamOperation, TeamResult } from "../domain/team";

// 画面のデータの読み込み。`result`は読み込み中はnull。`load`は再描画で参照が変わらないものを渡す。
export function useTeamData<T>(load: () => Promise<TeamResult<T>>) {
  const [result, setResult] = useState<TeamResult<T> | null>(null);
  const latest = useRef(0);
  // 一度読み込めた後の読み直しは、表示を保ったまま行い、成功したときだけ差し替える。
  const reload = useCallback(() => {
    latest.current += 1;
    const run = latest.current;
    void load().then((next) => {
      if (run !== latest.current) return;
      setResult((current) =>
        current?.status === "ok" && next.status !== "ok" ? current : next,
      );
    });
  }, [load]);
  useEffect(reload, [reload]);
  const retry = () => {
    setResult(null);
    reload();
  };
  return { result, retry, reload };
}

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

// 失敗の文言と、出す場所。場所は、ダイアログ(`dialog`。確認の後の失敗と、確認の無い操作の失敗)、追加の画面の加入(`join`)・作成(`create`)の入力欄の下、画面の先頭(`top`)のどれか。
export type FailurePlace = "top" | "dialog" | "join" | "create";
// `status`は、操作の結果の種類。直接の拒否など、結果の無い失敗には付けない。
export type OperationFailure = {
  text: string;
  place: FailurePlace;
  status?: TeamFailure;
};

// 画面の操作の状態。開いているダイアログ、失敗、処理中を持つ。
// 失敗は、次の操作を始めるときと、ダイアログを開く・閉じるときに消す。
export function useTeamOperations<Dialog>(reload?: () => void) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [failure, setFailure] = useState<OperationFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useMountedRef();
  const textOf = useFailureText();

  // `leave`は画面を移る操作の移り方で、成功したときは読み直さずに移り、移るまで処理中のままにする。ほかの成功と全ての失敗の後は、`reload`があれば画面のデータを読み直す。`place`は失敗の文言を出す場所(省略時は画面の先頭)。
  async function run<T>(
    operation: TeamOperation,
    send: () => Promise<TeamResult<T>>,
    leave?: (data: T) => void,
    place: FailurePlace = "top",
  ) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const result = await send();
    if (!mounted.current) return;
    if (result.status === "ok") {
      setDialog(null);
      if (leave) return leave(result.data);
    } else {
      setFailure({
        text: textOf(operation, result.status),
        place,
        status: result.status,
      });
    }
    setBusy(false);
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

  return { dialog, failure, busy, run, openDialog, closeDialog };
}
