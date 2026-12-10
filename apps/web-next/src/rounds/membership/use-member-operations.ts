"use client";

import { useEffect, useState } from "react";
import { createOperationGate } from "@/action";
import { useFetchResult, useMountedRef } from "@/ui";
import {
  isRefreshFailed,
  type MemberFailure,
  type MemberOutcome,
  memberFailureOf,
} from "./member-outcome";
import { useMembership } from "./membership-context";

// 処理中の操作。番号の変更は、対象の所有者と選んだ番号を持つ。
type PendingMemberOperation =
  | { operation: "addOwner" }
  | { operation: "cancelAddition" }
  | { operation: "leave" }
  | { operation: "setNumber"; userId: string; shooterNumber: number | null };

const FETCH_ERROR = { status: "error" } as const;

// 追加を取り消せる所有者。開いたときの取得の結果を、所有者を増減した後に取り直した結果で置き換える。取得し直すと、取得の結果に戻す。
function useCancellableIds(loaded: string[]) {
  const [updated, setUpdated] = useState<string[] | null>(null);
  return {
    ids: updated ?? loaded,
    update({ cancellableIds }: MemberOutcome) {
      if (cancellableIds) setUpdated(cancellableIds);
    },
    reset: () => setUpdated(null),
  };
}

// 通信が要る操作の、処理中の状態と、示す失敗。
// 結果が出る前の操作は重ねて送らない(同期で判定するので、続けて押されても重ならない)。画面を離れた後に届いた結果は、表示に使わない。
function useMemberOperation(onOutcome: (outcome: MemberOutcome) => void) {
  const [pending, setPending] = useState<PendingMemberOperation | null>(null);
  // 示す失敗。外れる操作は確認のダイアログの中に、ほかは重ねたダイアログで示す。
  const [failure, setFailure] = useState<MemberFailure | null>(null);
  const [gate] = useState(createOperationGate);
  useEffect(() => () => gate.leave(), [gate]);

  async function run(
    next: PendingMemberOperation,
    send: () => Promise<MemberOutcome>,
  ): Promise<void> {
    const gated = await gate.run(() => {
      setPending(next);
      setFailure(null);
      return send();
    });
    if (gated.status !== "done") return;
    const outcome = gated.result;
    onOutcome(outcome);
    setFailure(memberFailureOf(next.operation, outcome));
    // 外れた後は、画面が渡した動き(移動か確認を閉じる)に任せるため、処理中のままにする。
    const left =
      next.operation === "leave" &&
      outcome.write.status === "ok" &&
      outcome.write.data.applied;
    if (!left) setPending(null);
  }

  return {
    pending,
    failure,
    clearFailure: () => setFailure(null),
    run,
  };
}

// ラウンドから外れる操作と、その処理中の状態と、示す失敗。
// `onLeft`は、外れた後の動き(詳細なら遷移元への移動、カードなら確認を閉じて一覧に留まる)で、外れる手順の(2)で呼ぶ。この部品を使う画面を離れた後は呼ばない。
export function useRoundLeave(roundId: string, onLeft: () => void) {
  const membership = useMembership();
  const mounted = useMountedRef();
  const { run, ...operation } = useMemberOperation(() => {});
  return {
    ...operation,
    leave: () =>
      run({ operation: "leave" }, () =>
        membership.leave(roundId, () => {
          if (mounted.current) onLeft();
        }),
      ),
  };
}

// 所有者のダイアログの、チームのメンバーと追加を取り消せる所有者の取得と、通信が要る操作。
// 失敗は、新しい操作を始めるときと、ダイアログを閉じるとき(この部品が取り除かれるとき)に消す。
// 操作の後のラウンドの取り直しに失敗したら(`stale`)、取得し直せるまで、射手の表とラウンド共有の一覧を取得の表示(失敗と再試行)にする(R-E5)。再試行は開いたときと同じ取得である。
export function useRoundMembers(roundId: string) {
  const membership = useMembership();
  const [stale, setStale] = useState(false);
  const fetched = useFetchResult(async () => {
    const result = await membership.load(roundId);
    if (result.status === "ok") setStale(false);
    return result;
  }, membership.whenOnline);
  const view =
    stale && fetched.view.status === "ok" ? FETCH_ERROR : fetched.view;
  const cancellable = useCancellableIds(
    view.status === "ok" ? view.data.cancellableIds : [],
  );
  const { run, ...operation } = useMemberOperation((outcome) => {
    cancellable.update(outcome);
    if (isRefreshFailed(outcome)) setStale(true);
  });

  return {
    view,
    stale,
    retry: () => {
      cancellable.reset();
      fetched.retry();
    },
    ...operation,
    cancellableIds: cancellable.ids,
    addOwner: (userId: string) =>
      run({ operation: "addOwner" }, () =>
        membership.addOwner(roundId, userId),
      ),
    // 取り消せるかは、サーバーがその時点で判定する(S-18)。
    cancelAddition: (userId: string) =>
      run({ operation: "cancelAddition" }, () =>
        membership.cancelAddition(roundId, userId),
      ),
    setNumber: (userId: string, shooterNumber: number | null) =>
      run({ operation: "setNumber", userId, shooterNumber }, () =>
        membership.setNumber(roundId, userId, shooterNumber),
      ),
  };
}

export type RoundMembersModel = ReturnType<typeof useRoundMembers>;
