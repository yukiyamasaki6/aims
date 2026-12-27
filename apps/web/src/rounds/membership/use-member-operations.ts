"use client";

import { useEffect, useState } from "react";
import { useOperation } from "@/ui";
import { type MemberFailure, memberFailureOf } from "./member-outcome";
import type { AfterLeave } from "./membership";
import { useMembership } from "./membership-context";

// ラウンドから外れる操作と、その処理中の状態と、示す失敗。
// `onLeft`は、外れた後の動き(詳細なら複製先か遷移元への移動、カードなら確認を閉じて一覧に留まる)で、外れる手順の中で呼び、終わるまで待つ。
// 外れた後は、その動きに任せるため、処理中のままにする。
export function useRoundLeave(roundId: string, onLeft: AfterLeave) {
  const membership = useMembership();
  const { pending, failure, run } = useOperation<"leave", MemberFailure>();
  return {
    pending,
    failure,
    leave: (keep: boolean) =>
      run(
        "leave",
        () => membership.leave(roundId, keep, onLeft),
        (sent) => memberFailureOf("leave", sent),
        (sent) => sent.status === "ok" && sent.data.applied,
      ),
  };
}

// 所有者のダイアログのラウンド取得と、通信が要る操作。
// 操作はほかの操作を止めず、失敗を届いた順に足す。失敗は、示したダイアログか所有者のダイアログを閉じると消える。
// 操作の後のラウンドの取り直しは待たない。取り直しは裏で行い、失敗しても操作の失敗にしない。
export function useRoundMembers(roundId: string) {
  const membership = useMembership();
  // 開いたときの取り直し(オフラインなら復帰で1回)。結果は表示せず、届いた内容は画面の状態に反映される。
  useEffect(
    () => membership.whenOnline(() => membership.load(roundId)),
    [membership, roundId],
  );
  const [failures, setFailures] = useState<MemberFailure[]>([]);

  return {
    failures,
    clearFailures: () => setFailures([]),
    async setNumber(userId: string, shooterNumber: number | null) {
      const sent = await membership.setNumber(roundId, userId, shooterNumber);
      const failure = memberFailureOf("setNumber", sent);
      if (failure) setFailures((all) => [...all, failure]);
      return sent;
    },
  };
}

export type RoundMembersModel = ReturnType<typeof useRoundMembers>;
