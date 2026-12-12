"use client";

import { useOperation } from "@/action";
import { useFetchResult, useMountedRef } from "@/ui";
import {
  type MemberFailure,
  type MemberOutcome,
  memberFailureOf,
} from "./member-outcome";
import { useMembership } from "./membership-context";

// 処理中の操作。番号の変更は、対象の所有者と選んだ番号を持つ。
type PendingMemberOperation =
  | { operation: "leave" }
  | { operation: "setNumber"; userId: string; shooterNumber: number | null };

// 通信が要る操作の、処理中の状態と、示す失敗。外れる操作の失敗は確認のダイアログの中に、ほかは重ねたダイアログで示す。
// 外れた後は、画面が渡した動き(移動か確認を閉じる)に任せるため、処理中のままにする。
function useMemberOperation() {
  const { run, setFailure, ...operation } = useOperation<
    PendingMemberOperation,
    MemberFailure
  >();
  return {
    ...operation,
    clearFailure: () => setFailure(null),
    async run(
      next: PendingMemberOperation,
      send: () => Promise<MemberOutcome>,
    ): Promise<MemberOutcome | undefined> {
      const outcome = await run(
        next,
        send,
        (sent) => memberFailureOf(next.operation, sent),
        ({ write }) =>
          next.operation === "leave" &&
          write.status === "ok" &&
          write.data.applied,
      );
      return outcome;
    },
  };
}

// ラウンドから外れる操作と、その処理中の状態と、示す失敗。
// `onLeft`は、外れた後の動き(詳細なら遷移元への移動、カードなら確認を閉じて一覧に留まる)で、外れる手順の(2)で呼ぶ。この部品を使う画面を離れた後は呼ばない。
export function useRoundLeave(roundId: string, onLeft: () => void) {
  const membership = useMembership();
  const mounted = useMountedRef();
  const { run, ...operation } = useMemberOperation();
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

// 所有者のダイアログのラウンド取得と、通信が要る操作。
// 失敗は、新しい操作を始めるときと、ダイアログを閉じるとき(この部品が取り除かれるとき)に消す。
// 操作の後のラウンドの取り直しは待たない。操作の応答で操作を解き、取り直しは裏で行い、失敗しても操作の失敗にしない。
export function useRoundMembers(roundId: string) {
  const membership = useMembership();
  // 開いたときの取り直し。結果は表示せず、届いた内容は画面の状態に反映される。
  useFetchResult(() => membership.load(roundId), membership.whenOnline);
  const { run, ...operation } = useMemberOperation();

  return {
    ...operation,
    setNumber: (userId: string, shooterNumber: number | null) =>
      run({ operation: "setNumber", userId, shooterNumber }, () =>
        membership.setNumber(roundId, userId, shooterNumber),
      ),
  };
}

export type RoundMembersModel = ReturnType<typeof useRoundMembers>;
