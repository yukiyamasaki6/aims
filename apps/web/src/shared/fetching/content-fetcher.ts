import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import {
  commFailure,
  type FetchFailure,
  fetchResultOf,
  type QueryOutcome,
} from "./fetch-result";
import { withinFetchTimeout } from "./time-limit";

type Session = { userId: string };

// 取得が頼む、サインインの状態の読み出し。認証の機能の読み手(SessionReader)がこの形を満たす。
// 確かめられないときはunknownを返し、例外は投げない。refreshが真なら、セッションの更新を強制して確かめる。
type SessionCheck = {
  readSession(options?: {
    refresh?: boolean;
  }): Promise<
    | { status: "authenticated"; userId: string }
    | { status: "unauthenticated" }
    | { status: "unknown" }
  >;
};

// 取得の結果。成功には、取得に使ったセッションの利用者を添える。
type ContentFetcherResult<T> =
  | { status: "ok"; data: T; userId: string }
  | FetchFailure;

export type ContentFetcher = {
  fetchContent<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentFetcherResult<T>>;
};

// 認証を確かめた取得と取り直し、時間制限。
export function createContentFetcher(deps: {
  sessionReader: SessionCheck;
  connectivity: Connectivity;
  clock: Clock;
}): ContentFetcher {
  const { sessionReader, connectivity, clock } = deps;

  function failureOfComm(): FetchFailure {
    return commFailure(connectivity.isOffline());
  }

  // サインインの状態を確かめる。認証済みでなければ、取得の結果をfailureで返す。
  // 未認証も通常の失敗にする。サインインの画面へ移すのはセッションの見張りである。
  async function confirmSession(
    opts: { refresh?: boolean } = {},
  ): Promise<{ session: Session } | { failure: FetchFailure }> {
    const reading = await sessionReader.readSession(opts);
    if (reading.status === "unknown") return { failure: failureOfComm() };
    if (reading.status === "unauthenticated") {
      return { failure: { status: "error" } };
    }
    return { session: { userId: reading.userId } };
  }

  // 確かめたセッションでクエリし、runの中では読み直さない。
  // 認証の拒否が返ったら、更新を強制してセッションを確かめ、認証済みなら新しいセッションで1回だけ取り直す。
  async function load<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentFetcherResult<T>> {
    if (connectivity.isOffline()) return { status: "offline" };
    let confirmed = await confirmSession();
    if ("failure" in confirmed) return confirmed.failure;
    try {
      let outcome = await run(confirmed.session);
      if (outcome.status === "auth-rejected") {
        confirmed = await confirmSession({ refresh: true });
        if ("failure" in confirmed) return confirmed.failure;
        outcome = await run(confirmed.session);
      }
      const result = fetchResultOf(outcome, connectivity.isOffline());
      if (result.status !== "ok") return result;
      return { ...result, userId: confirmed.session.userId };
    } catch {
      return failureOfComm();
    }
  }

  // FETCH_TIMEOUT_MSで打ち切り、超えたら原因を断定せずに失敗にする(遅れて届いた結果は捨てる)。
  function fetchContent<T>(
    run: (session: Session) => PromiseLike<QueryOutcome<T>>,
  ): Promise<ContentFetcherResult<T>> {
    return withinFetchTimeout(clock, connectivity, load(run));
  }

  return { fetchContent };
}
