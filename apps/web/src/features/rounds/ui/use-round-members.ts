import { useRef, useState } from "react";
import { useFetchResult } from "@/hooks/use-fetch-result";
import { useMountedRef } from "@/hooks/use-mounted-ref";
import {
  isRefreshFailed,
  type RoundMemberFailure,
  type RoundMemberOutcome,
  roundMemberFailureOf,
} from "../domain/round-members";
import { useRoundProcedures } from "./rounds-context";
import { useRoundOrigin } from "./use-round-origin";

// 処理中の操作。番号の変更は対象の所有者と選んだ番号を持つ。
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
    update({ cancellableIds }: RoundMemberOutcome) {
      if (cancellableIds) setUpdated(cancellableIds);
    },
    reset: () => setUpdated(null),
  };
}

// 通信を要する操作の、処理中の状態と、示す失敗。
function useMemberOperation(onOutcome: (outcome: RoundMemberOutcome) => void) {
  const [pending, setPending] = useState<PendingMemberOperation | null>(null);
  // 示す失敗。ラウンドから抜けるは確認のダイアログの中に、追加を取り消せない理由は所有者のダイアログの下部に、ほかはダイアログで示す。
  const [failure, setFailure] = useState<RoundMemberFailure | null>(null);
  const mountedRef = useMountedRef();

  // 処理中は新しい操作を受けない。戻り値は、示す失敗なしに終わったか。
  async function run(
    next: PendingMemberOperation,
    send: () => Promise<RoundMemberOutcome>,
  ): Promise<boolean> {
    if (pending) return false;
    setPending(next);
    setFailure(null);
    const outcome = await send();
    if (!mountedRef.current) return false;
    onOutcome(outcome);
    const { operation } = next;
    const kind = roundMemberFailureOf(operation, outcome);
    setFailure(kind);
    // 抜けた後は遷移元へ移るか確認を閉じるため、処理中のままにする。
    const left =
      operation === "leave" &&
      outcome.write.status === "ok" &&
      outcome.write.data.applied;
    if (!left) setPending(null);
    return kind === null;
  }

  return {
    pending,
    failure,
    clearFailure: () => setFailure(null),
    run,
    isMounted: () => mountedRef.current,
  };
}

// ラウンドから抜ける操作と、その処理中の状態と、示す失敗。
// `onLeft`を渡すと(一覧のカード)移らず、示す失敗なしに終わったときに呼ぶ。渡さなければ(詳細)、抜けたら遷移元へ移る。
export function useRoundLeave(roundId: string, onLeft?: () => void) {
  const { members } = useRoundProcedures();
  const origin = useRoundOrigin();
  // 抜ける操作は、追加を取り消せる所有者を取り直さない。
  const { run, isMounted, ...operation } = useMemberOperation(() => {});
  return {
    ...operation,
    leave: async () => {
      const done = await run({ operation: "leave" }, () =>
        onLeft
          ? members.leaveInPlace(roundId)
          : members.leave(roundId, origin, isMounted),
      );
      if (done) onLeft?.();
    },
  };
}

// 所有者のダイアログの、チームのメンバーと追加を取り消せる所有者の取得と、通信を要する操作。
// 失敗は、新しい操作を始めるときと、ダイアログを閉じるとき(この部品がアンマウントされるとき)に消す。
// 操作の後のラウンドの取り直しに失敗したら(`stale`)、取得し直せるまで、射手の表とラウンド共有の一覧を取得の表示(失敗、再試行中)にする。再試行は開いたときと同じ取得である。
// 取り直しの失敗より前に始めた取得(開いた直後の取得)は、成功しても失敗の表示を解かない。
export function useRoundMembers(roundId: string) {
  const { members, whenOnline } = useRoundProcedures();
  const [stale, setStale] = useState(false);
  // 取り直しに失敗した回数。取得の開始時と終了時で比べ、間に失敗があったかを知る。
  const staleCount = useRef(0);
  const fetched = useFetchResult(async () => {
    const before = staleCount.current;
    const result = await members.load(roundId);
    if (result.status === "ok" && staleCount.current === before) {
      setStale(false);
    }
    return result;
  }, whenOnline);
  const view =
    stale && fetched.view.status === "ok" ? FETCH_ERROR : fetched.view;
  const cancellable = useCancellableIds(
    view.status === "ok" ? view.data.cancellableIds : [],
  );
  const { run, ...operation } = useMemberOperation((outcome) => {
    cancellable.update(outcome);
    if (!isRefreshFailed(outcome)) return;
    staleCount.current += 1;
    setStale(true);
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
      run({ operation: "addOwner" }, () => members.addOwner(roundId, userId)),
    // 取り消せるかはサーバーが判定する。
    cancelAddition: (userId: string) =>
      run({ operation: "cancelAddition" }, () =>
        members.cancelAddition(roundId, userId),
      ),
    setNumber: (userId: string, shooterNumber: number | null) =>
      run({ operation: "setNumber", userId, shooterNumber }, () =>
        members.setNumber(roundId, userId, shooterNumber),
      ),
  };
}

export type RoundMembersModel = ReturnType<typeof useRoundMembers>;
